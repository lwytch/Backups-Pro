import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { copyScannedTree } from './copy-tree.js';
import type { ResolvedDestinationTarget } from './destinations.js';
import { getAvailableDiskBytes, isPathInside, sanitizeSlug, toLongPath } from './paths.js';
import { scanSourceRoots, type TreeScanResult } from './scanner.js';
import type { AppConfig, SnapshotRecord, SourceGroupConfig } from './types.js';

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

export async function copyPlainSnapshot(params: {
  config: AppConfig;
  group: SourceGroupConfig;
  roots: string[];
  targets: ResolvedDestinationTarget[];
  scan: TreeScanResult;
  runId: string;
  warnings: string[];
  onProgress: (message: string) => Promise<void>;
}): Promise<SnapshotRecord> {
  const { config, group, roots, targets, scan, runId, warnings, onProgress } = params;
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const folderName = `files-${createdAt.replace(/[:.]/g, '-')}-${id.slice(0, 8)}`;
  const snapshot: SnapshotRecord = {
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
    encryption: 'none',
    keyId: '',
    archiveFile: folderName,
    splitParts: [],
    archiveBytes: scan.totalBytes,
    archiveSha256: '',
    contentSha256: scan.contentSha256,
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
      const free = await getAvailableDiskBytes(target.targetDir);
      await fs.mkdir(target.targetDir, { recursive: true });
      const resumeDir = path.join(target.targetDir, `.bb-resume-${sanitizeSlug(group.id, 'group', 24)}`);
      const resuming = fsSync.existsSync(resumeDir);
      if (!resuming && free !== null && free < scan.totalBytes) {
        throw new Error('Insufficient free space on destination');
      }
      await fs.mkdir(resumeDir, { recursive: true });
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
      if (verified.unreadable.length || verified.contentSha256 !== scan.contentSha256) {
        const verifiedByPath = new Map(verified.items.map((item) => [item.relPath, item]));
        let missing = 0;
        let changed = 0;
        let liveModified = 0;
        const examples: string[] = [];
        for (const item of scan.items) {
          const copied = verifiedByPath.get(item.relPath);
          if (!copied) {
            missing++;
            if (examples.length < 6) examples.push(`Missing: ${item.relPath}`);
          } else if (
            copied.kind !== item.kind ||
            copied.sha256 !== item.sha256 ||
            copied.linkTarget !== item.linkTarget
          ) {
            changed++;
            const curStat = await fs.lstat(toLongPath(item.absPath)).catch(() => null);
            const changedLive = curStat && (curStat.size !== item.size || Math.abs(curStat.mtimeMs - item.mtimeMs) > 50);
            if (changedLive) liveModified++;
            if (examples.length < 6) {
              examples.push(`Changed${changedLive ? ' (modified live on disk)' : ''}: ${item.relPath}`);
            }
          }
          verifiedByPath.delete(item.relPath);
        }
        for (const extra of verifiedByPath.keys()) {
          if (examples.length >= 6) break;
          examples.push(`Extra: ${extra}`);
        }
        const liveHint =
          liveModified > 0
            ? ` ${liveModified} file(s) changed live while copying (close active IDEs/GitHub Desktop or retry).`
            : '';
        // Keep resumeDir on disk so the next run can resume instead of starting from zero!
        throw new Error(
          `Copied folder failed content verification (${missing} missing, ${changed} changed, ${verifiedByPath.size} extra, ${verified.unreadable.length} unreadable).${liveHint} Examples: ${examples.join(' | ')}`,
        );
      }
      await fs.rename(resumeDir, destPath);
      copy.mountPath = target.targetDir;
      copy.relativePath = folderName;
      copy.verifiedSha256 = scan.contentSha256;
      copy.status = 'synced';
    } catch (err) {
      copy.errorMessage = err instanceof Error ? err.message : String(err);
      if (target.available) copy.status = 'failed';
      warnings.push(`${dest.name}: ${copy.errorMessage}`);
      snapshot.status = 'warning';
    }
  }
  if (!snapshot.copies.some((c) => c.status === 'synced'))
    throw new Error(`No plain file copy completed. ${warnings.join(' ')}`);
  return snapshot;
}
