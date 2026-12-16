import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { copyScannedTree, normalizeSymlinkTarget } from './copy-tree.js';
import { sha256File } from './crypto.js';
import { applyRetentionInDirectory, type ResolvedDestinationTarget } from './destinations.js';
import { DIFF_META_FILENAME, type DiffArchiveMetadata } from './diff.js';
import { atomicMoveWithRetry, formatBytes, getAvailableDiskBytes, isPathInside, sanitizeSlug, toLongPath, writeFileAtomic } from './paths.js';
import { formatRetentionPolicy } from './retention.js';
import { scanSourceRoots, type TreeScanResult } from './scanner.js';
import { savePendingApproval } from './staging.js';
import type {
  AppConfig,
  BackupCoverage,
  LiveChangedFileDetail,
  PendingApprovalRecord,
  RetentionPolicy,
  SnapshotRecord,
  SourceGroupConfig,
} from './types.js';

export async function reconcileLiveChangedFilesInDir(
  resumeDir: string,
  liveChangedFiles: LiveChangedFileDetail[],
  onProgress?: (message: string) => Promise<void>,
): Promise<{ reconciled: number; deletedFromSource: number }> {
  let reconciled = 0;
  let deletedFromSource = 0;
  for (const lc of liveChangedFiles) {
    const destFile = path.resolve(resumeDir, lc.relPath);
    if (!isPathInside(destFile, resumeDir)) {
      throw new Error(`Invalid live-changed file path: ${lc.relPath}`);
    }
    const longSrc = toLongPath(lc.absPath);
    const longDest = toLongPath(destFile);
    await onProgress?.(`Re-verifying live-changed file: ${lc.relPath}`);
    const srcStat = await fs.lstat(longSrc).catch(() => null);
    if (!srcStat || !srcStat.isFile()) {
      await fs.chmod(longDest, 0o666).catch(() => {});
      await fs.rm(longDest, { force: true }).catch(() => {});
      deletedFromSource++;
      continue;
    }
    const liveSha = await sha256File(longSrc);
    const currentDestSha = await sha256File(longDest).catch(() => '');
    if (currentDestSha !== liveSha) {
      await fs.mkdir(toLongPath(path.dirname(destFile)), { recursive: true });
      await fs.chmod(longDest, 0o666).catch(() => {});
      await fs.rm(longDest, { force: true }).catch(() => {});
      await fs.copyFile(longSrc, longDest);
      await fs.utimes(longDest, new Date(srcStat.mtimeMs), new Date(srcStat.mtimeMs)).catch(() => {});
      const afterDestSha = await sha256File(longDest);
      const afterLiveSha = await sha256File(longSrc);
      if (afterDestSha !== afterLiveSha) {
        throw new Error(
          `File "${lc.relPath}" kept changing or failed SHA-256 verification after re-copy (dest=${afterDestSha.slice(0, 12)} vs live=${afterLiveSha.slice(0, 12)}).`,
        );
      }
    }
    reconciled++;
  }
  return { reconciled, deletedFromSource };
}

async function canonicalPath(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || path.dirname(target) === target) throw error;
    // Refuse a dangling link; its eventual target could be outside the destination.
    if (
      await fs.lstat(target).then(
        (s) => s.isSymbolicLink(),
        () => false,
      )
    )
      throw new Error('Invalid destination link.');
    return path.join(await canonicalPath(path.dirname(target)), path.basename(target));
  }
}

export async function checkPlainDestination(
  target: ResolvedDestinationTarget,
  sources: string[],
  clouds: string[],
) {
  const dest = target.destination;
  if (
    !['external-drive', 'local-folder', 'nas'].includes(dest.type) ||
    dest.encryptionOverride === 'force-on' ||
    (dest.formatOverride && dest.formatOverride !== 'plain-copy')
  ) {
    throw new Error(
      `Plain copies require a local, USB or NAS destination that permits unencrypted files: ${dest.name}`,
    );
  }
  if (!target.available || !target.targetDir || !target.rootPath) return;
  const folder = await canonicalPath(target.targetDir);
  if (!isPathInside(folder, await canonicalPath(target.rootPath)))
    throw new Error('Copy folder escapes the destination root.');
  for (const excluded of [...sources, ...clouds]) {
    if (isPathInside(folder, await canonicalPath(excluded)))
      throw new Error('Plain copy destination is inside a source or desktop cloud sync folder.');
  }
}

export interface PlainCopyDiskEstimate {
  logicalBytes: number;
  allocatedBytes: number;
  allocationUnitSize: number;
  inflationRatio: number;
  fileCount: number;
  dirCount: number;
}

/**
 * Estimates actual "Size on Disk" for a plain-copy tree on a target volume's cluster size.
 * Crucial on exFAT external drives formatted with 128 KB–1 MB allocation units, where
 * tens of thousands of tiny source/git/node_modules files can expand 20x–256x on disk!
 */
export function estimatePlainCopyDiskBytes(
  items: TreeScanResult['items'],
  allocationUnitSize: number,
  filesystem = '',
): PlainCopyDiskEstimate {
  const cluster = Math.max(512, Math.floor(allocationUnitSize || 4096));
  const isNtfs = filesystem.toUpperCase() === 'NTFS';
  let logicalBytes = 0;
  let allocatedBytes = 0;
  let fileCount = 0;
  let dirCount = 0;

  for (const item of items) {
    if (item.kind === 'file') {
      fileCount++;
      logicalBytes += item.size;
      if (item.size === 0) continue;
      // NTFS stores small files (~<=700 B) resident inside the MFT record with zero cluster slack
      if (isNtfs && item.size <= 700) {
        allocatedBytes += item.size;
      } else {
        allocatedBytes += Math.ceil(item.size / cluster) * cluster;
      }
    } else if (item.kind === 'dir') {
      dirCount++;
      // Non-NTFS filesystems (exFAT/FAT32) allocate at least 1 cluster per directory table
      if (!isNtfs) allocatedBytes += cluster;
    }
  }

  const inflationRatio = logicalBytes > 0 ? allocatedBytes / logicalBytes : 1;
  return { logicalBytes, allocatedBytes, allocationUnitSize: cluster, inflationRatio, fileCount, dirCount };
}

export interface PlainCopyDiffContext {
  baseSnapshotId: string;
  baseArchiveFile: string;
  addedCount: number;
  modifiedCount: number;
  deletedPaths: string[];
  fullContentSha256: string;
}

export async function copyPlainSnapshot(params: {
  config: AppConfig;
  group: SourceGroupConfig;
  roots: string[];
  targets: ResolvedDestinationTarget[];
  scan: TreeScanResult;
  coverage?: BackupCoverage;
  runId: string;
  warnings: string[];
  diffContext?: PlainCopyDiffContext;
  retentionByDestId?: Map<string, RetentionPolicy>;
  onPruned?: (destinationId: string, prunedStems: string[], bytesFreed: number, policySummary: string) => void;
  onProgress: (message: string) => Promise<void>;
}): Promise<{ snapshot: SnapshotRecord; pendingApprovals: PendingApprovalRecord[] }> {
  const { config, group, roots, targets, scan, runId, warnings, diffContext, retentionByDestId, onPruned, onProgress } = params;
  const pendingApprovals: PendingApprovalRecord[] = [];
  const policy = config.profile.liveChangePolicy ?? 'ask-approval';
  const maxLive = Math.max(0, config.profile.maxLiveChangedFiles ?? 25);
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const folderPrefix = diffContext ? 'diff' : 'files';
  const folderName = `${folderPrefix}-${createdAt.replace(/[:.]/g, '-')}-${id.slice(0, 8)}`;
  const snapshot: SnapshotRecord = {
    coverage: params.coverage,
    id,
    runId,
    createdAt,
    machineId: config.machine.machineId,
    machineName: config.machine.machineName,
    os: config.machine.os,
    originVolumeId: path.parse(roots[0]!).root,
    originPaths: roots,
    sourceGroupId: group.id,
    sourceGroupName: group.name,
    format: 'plain-copy',
    backupMode: diffContext ? 'differential' : 'full',
    baseSnapshotId: diffContext?.baseSnapshotId,
    baseArchiveFile: diffContext?.baseArchiveFile,
    changedFileCount: diffContext ? diffContext.addedCount + diffContext.modifiedCount : undefined,
    deletedFileCount: diffContext ? diffContext.deletedPaths.length : undefined,
    encryption: 'none',
    keyId: '',
    archiveFile: folderName,
    splitParts: [],
    archiveBytes: scan.totalBytes,
    archiveSha256: '',
    contentSha256: diffContext ? diffContext.fullContentSha256 : scan.contentSha256,
    fileCount: scan.fileCount,
    directoryCount: scan.directoryCount,
    symlinkCount: scan.symlinkCount,
    totalBytes: scan.totalBytes,
    gitRepoCount: scan.gitRepoRelPaths.length,
    gitFsck: 'skipped',
    verification: 'passed-full',
    copies: [],
    status: 'success',
  };
  for (const target of targets) {
    const dest = target.destination;
    const copy: SnapshotRecord['copies'][number] = {
      id: `${id}:${dest.id}`,
      snapshotId: id,
      destinationId: dest.id,
      destinationName: dest.name,
      destinationType: dest.type,
      driveId: dest.driveId,
      relativePath: '',
      status: 'offline-pending',
      updatedAt: createdAt,
    };
    snapshot.copies.push(copy);
    try {
      if (!target.available || !target.targetDir)
        throw new Error(target.reasonIfUnavailable || 'Destination offline');
      await fs.mkdir(target.targetDir, { recursive: true });
      const resumeDir = path.join(target.targetDir, `.bb-resume-${sanitizeSlug(group.id, 'group', 24)}`);
      const resuming = fsSync.existsSync(resumeDir);
      const effectivePolicy = retentionByDestId?.get(dest.id) ?? dest.retention;
      let destClusterSize = 4096;
      try {
        destClusterSize = Number(fsSync.statfsSync(target.targetDir).bsize) || 4096;
      } catch {
        destClusterSize = 4096;
      }
      const destFsHint =
        config.profile.externalDrives?.find((d) => d.driveId === dest.driveId)?.filesystem ?? '';
      const diskEst = estimatePlainCopyDiskBytes(scan.items, destClusterSize, destFsHint);
      const requiredBytes = Math.max(scan.totalBytes, diskEst.allocatedBytes);

      if (destClusterSize >= 65536 && diskEst.inflationRatio >= 1.5 && diskEst.allocatedBytes - scan.totalBytes >= 50 * 1024 * 1024) {
        warnings.push(
          `${dest.name}: Large filesystem cluster size (${formatBytes(destClusterSize)}${destFsHint ? ` ${destFsHint}` : ''}) inflates this plain copy of ${diskEst.fileCount.toLocaleString()} files from ${formatBytes(scan.totalBytes)} logical to ~${formatBytes(diskEst.allocatedBytes)} on disk (${diskEst.inflationRatio.toFixed(1)}x)! Fix: switch this destination to compressed .tar.zst.bbx archive, enable Development Excludes (skips node_modules/.venv/target), or reformat the drive with 4 KB NTFS / smaller clusters.`
        );
      }

      let free = await getAvailableDiskBytes(target.targetDir);
      if (!resuming && free !== null && free < requiredBytes && effectivePolicy.mode !== 'forever') {
        // Safely pre-prune ONLY snapshots strictly exceeding the configured retention policy
        // (never drops below policy minimum or below 1 complete verified backup!).
        const prePrune = await applyRetentionInDirectory(target.targetDir, effectivePolicy).catch(() => null);
        if (prePrune && prePrune.prunedStems.length > 0) {
          onPruned?.(dest.id, prePrune.prunedStems, prePrune.bytesFreed, formatRetentionPolicy(effectivePolicy));
          await onProgress(
            `Freed ${formatBytes(prePrune.bytesFreed)} on ${dest.name} by pruning ${prePrune.prunedStems.length} excess backup(s) beyond retention policy.`
          );
          free = await getAvailableDiskBytes(target.targetDir);
        }
      }
      if (!resuming && free !== null && free < requiredBytes) {
        throw new Error(
          `Insufficient free space on ${dest.name} (${formatBytes(free)} free, ~${formatBytes(requiredBytes)} needed on disk for ${formatBytes(scan.totalBytes)} logical at ${formatBytes(destClusterSize)} cluster size). Enable Development Excludes, switch to compressed .tar.zst.bbx archive, or free space on the drive.`
        );
      }
      await fs.mkdir(resumeDir, { recursive: true });
      await fs.rm(path.join(resumeDir, DIFF_META_FILENAME), { force: true }).catch(() => {});
      const destPath = path.join(target.targetDir, folderName);
      await onProgress(
        resuming
          ? `Resuming plain copy (${scan.fileCount} files) to ${dest.name}`
          : `Copying ${scan.fileCount} files to ${dest.name}`,
      );
      const copyRes = await copyScannedTree(
        scan.items,
        resumeDir,
        (files, reused) =>
          onProgress(
            reused && reused > 0
              ? `Copied ${files}/${scan.fileCount} files (${reused} resumed) to ${dest.name}`
              : `Copied ${files}/${scan.fileCount} files to ${dest.name}`,
          ),
        { resume: resuming },
      );
      if (copyRes.reusedFiles > 0) {
        await onProgress(`Reused ${copyRes.reusedFiles} unchanged files from interrupted run on ${dest.name}`);
      }
      const verified = await scanSourceRoots([resumeDir], {
        useExcludes: false,
        excludeDirectories: [],
        excludeFileNames: [],
        onProgress: (files) => onProgress(`Verified ${files}/${scan.fileCount} files on ${dest.name}`),
      });
      const skippedSymlinkMap = new Map(copyRes.skippedSymlinks.map((s) => [s.relPath, s]));
      const needsDetailedCheck =
        verified.unreadable.length > 0 ||
        verified.contentSha256 !== scan.contentSha256;
      if (needsDetailedCheck) {
        const verifiedByPath = new Map(verified.items.map((item) => [item.relPath, item]));
        let missing = 0;
        let unexplainedChanged = 0;
        const liveChangedFiles: LiveChangedFileDetail[] = [];
        const examples: string[] = [];
        for (const item of scan.items) {
          const copied = verifiedByPath.get(item.relPath);
          verifiedByPath.delete(item.relPath);
          if (item.kind === 'symlink' && skippedSymlinkMap.has(item.relPath) && !copied) {
            continue;
          }
          if (!copied) {
            missing++;
            if (examples.length < 6) examples.push(`Missing: ${item.relPath}`);
          } else if (
            copied.kind !== item.kind ||
            copied.sha256 !== item.sha256 ||
            (item.kind === 'symlink' &&
              normalizeSymlinkTarget(copied.linkTarget ?? '') !== normalizeSymlinkTarget(item.linkTarget ?? ''))
          ) {
            if (item.kind === 'file' && copied.kind === 'file') {
              const liveSha = await sha256File(toLongPath(item.absPath)).catch(() => null);
              if (liveSha && liveSha !== item.sha256) {
                liveChangedFiles.push({
                  relPath: item.relPath,
                  absPath: item.absPath,
                  scanSha256: item.sha256 ?? '',
                  copiedSha256: copied.sha256 ?? '',
                  liveSha256: liveSha,
                });
                if (examples.length < 6) {
                  examples.push(`Changed (modified live on disk): ${item.relPath}`);
                }
                continue;
              }
            }
            unexplainedChanged++;
            if (examples.length < 6) {
              examples.push(`Changed (unexpected mismatch): ${item.relPath}`);
            }
          }
        }
        for (const extra of verifiedByPath.keys()) {
          if (examples.length >= 6) break;
          examples.push(`Extra: ${extra}`);
        }

        const onlyLiveChanges =
          missing === 0 &&
          unexplainedChanged === 0 &&
          verifiedByPath.size === 0 &&
          verified.unreadable.length === 0 &&
          liveChangedFiles.length > 0;

        if (onlyLiveChanges) {
          const samplePaths = liveChangedFiles.slice(0, 4).map((f) => f.relPath).join(', ');
          if (policy === 'reconcile' && liveChangedFiles.length <= maxLive) {
            await onProgress(
              `Reconciling ${liveChangedFiles.length} live-changed file(s) on ${dest.name}...`,
            );
            await reconcileLiveChangedFilesInDir(resumeDir, liveChangedFiles, onProgress);
            warnings.push(
              `${dest.name}: Automatically reconciled and SHA-256 verified ${liveChangedFiles.length} file(s) modified live during backup (${samplePaths}).`,
            );
            snapshot.status = 'warning';
          } else if (policy === 'ask-approval' || (policy === 'reconcile' && liveChangedFiles.length > maxLive)) {
            const approvalId = `appr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
            const reason =
              policy === 'reconcile'
                ? `${liveChangedFiles.length} file(s) changed live during backup — exceeds your auto-reconcile limit of ${maxLive}. Zero missing, zero extra, zero corruption.`
                : `${liveChangedFiles.length} file(s) changed live during backup (${samplePaths}). Zero missing, zero extra, zero corruption — review and approve to publish without re-copying.`;
            const approval: PendingApprovalRecord = {
              id: approvalId,
              createdAt: new Date().toISOString(),
              kind: 'plain-copy',
              runId,
              sourceGroupId: group.id,
              sourceGroupName: group.name,
              destinationId: dest.id,
              destinationName: dest.name,
              resumeDir,
              targetDir: target.targetDir,
              folderName,
              totalFiles: scan.fileCount,
              totalBytes: scan.totalBytes,
              skippedSymlinkCount: copyRes.skippedSymlinks.length,
              skippedSymlinkSamples: copyRes.skippedSymlinks.slice(0, 4).map((s) => s.relPath),
              reason,
              liveChangedFiles,
              snapshot: {
                ...snapshot,
                copies: [
                  {
                    ...copy,
                    mountPath: target.targetDir,
                    relativePath: folderName,
                    verifiedSha256: verified.contentSha256,
                    status: 'synced',
                  },
                ],
                status: 'warning',
              },
            };
            await savePendingApproval(approval, config.machine.stagingPath);
            pendingApprovals.push(approval);
            copy.status = 'offline-pending';
            copy.errorMessage = `Awaiting approval (${liveChangedFiles.length} live-changed file(s))`;
            warnings.push(
              `${dest.name}: Awaiting approval — ${liveChangedFiles.length} file(s) changed live during copy (${samplePaths}); 0 missing, 0 extra, 0 corruption. Open Dashboard → Pending Approvals to publish in seconds or clear staging.`,
            );
            snapshot.status = 'warning';
            continue;
          } else {
            throw new Error(
              `Copied folder failed content verification (0 missing, ${liveChangedFiles.length} live-changed, 0 extra, 0 unreadable; strict live-change policy). Examples: ${examples.join(' | ')}`,
            );
          }
        } else if (missing > 0 || unexplainedChanged > 0 || verifiedByPath.size > 0 || verified.unreadable.length > 0) {
          const liveHint =
            liveChangedFiles.length > 0
              ? ` (${liveChangedFiles.length} file(s) also changed live on disk while copying.)`
              : '';
          // Keep resumeDir on disk so the next run can resume or the user can clear staging cleanly
          throw new Error(
            `Copied folder failed content verification (${missing} missing, ${unexplainedChanged + liveChangedFiles.length} changed, ${verifiedByPath.size} extra, ${verified.unreadable.length} unreadable).${liveHint} Examples: ${examples.join(' | ')}`,
          );
        }
      }
      if (diffContext) {
        const diffMeta: DiffArchiveMetadata = {
          schemaVersion: 1,
          backupMode: 'differential',
          baseSnapshotId: diffContext.baseSnapshotId,
          baseArchiveFile: diffContext.baseArchiveFile,
          sourceGroupId: group.id,
          sourceGroupName: group.name,
          createdAt,
          addedCount: diffContext.addedCount,
          modifiedCount: diffContext.modifiedCount,
          deletedPaths: diffContext.deletedPaths,
        };
        await writeFileAtomic(path.join(resumeDir, DIFF_META_FILENAME), `${JSON.stringify(diffMeta, null, 2)}\n`);
      }
      await atomicMoveWithRetry(resumeDir, destPath, 8);
      copy.mountPath = target.targetDir;
      copy.relativePath = folderName;
      copy.verifiedSha256 = verified.contentSha256;
      copy.status = 'synced';
      // Apply retention policy ONLY after the new verified plain copy is published!
      const postPrune = await applyRetentionInDirectory(target.targetDir, effectivePolicy).catch(() => null);
      if (postPrune && postPrune.prunedStems.length > 0) {
        onPruned?.(dest.id, postPrune.prunedStems, postPrune.bytesFreed, formatRetentionPolicy(effectivePolicy));
      }
      if (copyRes.skippedSymlinks.length > 0) {
        const sample = copyRes.skippedSymlinks.slice(0, 3).map((s) => s.relPath).join(', ');
        warnings.push(
          `${dest.name}: Destination filesystem does not support symlinks/junctions (common on exFAT/FAT32 drives) — skipped ${copyRes.skippedSymlinks.length} link(s) (${sample}); all ${scan.fileCount.toLocaleString()} regular files copied and SHA-256 verified 100%. (Encrypted .tar.zst.bbx archives preserve symlinks on exFAT.)`,
        );
        snapshot.status = 'warning';
      }
    } catch (err) {
      copy.errorMessage = err instanceof Error ? err.message : String(err);
      if (target.available) copy.status = 'failed';
      warnings.push(`${dest.name}: ${copy.errorMessage}`);
      snapshot.status = 'warning';
    }
  }
  if (!snapshot.copies.some((c) => c.status === 'synced') && pendingApprovals.length === 0)
    throw new Error(`No plain file copy completed. ${warnings.join(' ')}`);
  return { snapshot, pendingApprovals };
}
