import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  assertFormatAllowedForDestination,
  createEncryptedArchive,
  createEncryptedGitBundleArchive,
  extractEncryptedArchive,
  runResticBackup,
  verifyEncryptedArchiveStream,
} from './archive.js';
import { BackupCatalog, RunLogger, readLiveRunState, writeLiveRunState } from './catalog.js';
import { loadAppConfig } from './config.js';
import { pushConfigToPrivateGitRepo, syncConfigToDestinationVault } from './config-vault.js';
import { loadMasterPassphrase } from './credentials.js';
import { computeKeyIdHex } from './crypto.js';
import {
  applyRetentionInDirectory,
  copyVerifiedToDestination,
  detectAvailableDestinations,
  resolveDestinationTarget,
  waitForDestinationReady,
} from './destinations.js';
import { listMountedVolumes, resolveOriginVolumeInfo } from './drives.js';
import {
  buildLocalFleetStatus,
  indexRemoteMachineManifests,
  writeFleetHeartbeatToDestination,
} from './fleet.js';
import {
  discoverGitRepos,
  findGitExecutable,
  runGitFsckTree,
  waitForGitLocksToClear,
} from './git-inspector.js';
import { dispatchBackupAlerts } from './notifications.js';
import {
  ensureAppDirectories,
  expandUserPath,
  formatBytes,
  getAvailableDiskBytes,
  isPathInside,
  resolveAppDirectories,
  sanitizeSlug,
  writeFileAtomic,
} from './paths.js';
import { checkPlainDestination, copyPlainSnapshot } from './plain-copy.js';
import { scanSourceRoots } from './scanner.js';
import type {
  AppConfig,
  BackupRunRecord,
  DestinationCopyRecord,
  LiveRunState,
  RunStatus,
  RunTrigger,
  SafeManifest,
  SnapshotRecord,
  SourceGroupConfig,
} from './types.js';

export interface BackupRunOptions {
  trigger?: RunTrigger;
  sourceGroupIds?: string[];
  dryRun?: boolean;
  force?: boolean;
  scheduleId?: string;
  onProgress?: (state: LiveRunState) => void;
}

export interface DryRunGroupPreview {
  sourceGroupId: string;
  sourceGroupName: string;
  sourcePaths: string[];
  fileCount: number;
  directoryCount: number;
  symlinkCount: number;
  totalBytes: number;
  gitRepoCount: number;
  unreadableCount: number;
  activeLockedRepos: Array<{ repoPath: string; activeLocks: string[]; inProgressOps: string[] }>;
  runningIdes: string[];
  unchangedSinceLast: boolean;
  destinations: Array<{
    id: string;
    name: string;
    type: string;
    available: boolean;
    targetDir?: string;
    reason?: string;
  }>;
}

export interface BackupExecutionResult {
  run: BackupRunRecord;
  snapshots: SnapshotRecord[];
  dryRunPreviews?: DryRunGroupPreview[];
}

function buildArchiveTimestamp(withSeconds = false): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const time = withSeconds ? `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` : `${p(d.getHours())}${p(d.getMinutes())}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${time}`;
}

function isSameLocalDate(iso: string): boolean {
  const a = new Date(iso);
  const b = new Date();
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function applyLowPriorityIfRequested(config: AppConfig): void {
  if (config.profile.cpuPriority === 'below-normal') {
    try {
      os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // ignore if unsupported
    }
  }
}

/**
 * Main Backup Bridge Orchestrator (Archive-Once Fan-Out-Many).
 * Used identically by the headless CLI, OS Scheduler tasks, and Desktop GUI!
 */
export async function executeBackupRun(options: BackupRunOptions = {}): Promise<BackupExecutionResult> {
  const config = await loadAppConfig();
  const dirs = resolveAppDirectories(config.machine.stagingPath);
  await ensureAppDirectories(dirs);
  applyLowPriorityIfRequested(config);

  const trigger: RunTrigger = options.trigger ?? 'manual-cli';
  const dryRun = Boolean(options.dryRun);
  const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const logger = new RunLogger(dryRun ? 'dry-run' : 'backup');
  const catalog = new BackupCatalog(dirs.catalogDbPath);

  let currentStage: LiveRunState['stage'] = 'preflight';
  const emitProgress = async (
    stage: LiveRunState['stage'],
    percent: number,
    message: string,
    warnings: string[] = [],
    sourceGroupName?: string
  ): Promise<void> => {
    currentStage = stage;
    const state: LiveRunState = {
      scheduleId: options.scheduleId,
      active: stage !== 'idle' && stage !== 'done' && stage !== 'error',
      logFile: logger.logPath,
      runId,
      pid: process.pid,
      startedAt,
      trigger,
      stage,
      sourceGroupName,
      percent,
      message,
      updatedAt: new Date().toISOString(),
      warnings,
    };
    await writeLiveRunState(state);
    logger.log(stage === 'error' ? 'ERROR' : 'INFO', message, { stage, percent });
    options.onProgress?.(state);
  };

  const startedAt = new Date().toISOString();
  const runWarnings: string[] = [];
  const createdSnapshots: SnapshotRecord[] = [];
  const heartbeatDestinations = new Set<string>();
  const dryRunPreviews: DryRunGroupPreview[] = [];

  const targetGroups: SourceGroupConfig[] = config.profile.sourceGroups.filter((g) => {
    if (!g.enabled) return false;
    if (options.sourceGroupIds && options.sourceGroupIds.length > 0) {
      return options.sourceGroupIds.includes(g.id);
    }
    return true;
  });

  const runRecord: BackupRunRecord = {
    id: runId,
    startedAt,
    trigger,
    status: 'running',
    machineId: config.machine.machineId,
    machineName: config.machine.machineName,
    sourceGroupIds: targetGroups.map((g) => g.id),
    scheduleId: options.scheduleId,
    summary: 'Starting backup run...',
    warnings: runWarnings,
    logFile: logger.logPath,
  };

  let passphrase = '';
  let keyIdHex = '';

  try {
    if (!catalog.acquireRunLock(dirs.lockDir)) {
      throw new Error('Another Backup Bridge backup or preview is already running.');
    }
  } catch (error) {
    catalog.close();
    throw error;
  }
  try {
    await readLiveRunState(catalog);
    if (!dryRun) catalog.upsertRun(runRecord);
    await emitProgress('preflight', 5, 'Running pre-flight checks...');
    if (!dryRun && config.profile.notifications.toastOnStart) {
      const job = config.profile.schedules.find(s => s.id === options.scheduleId);
      await dispatchBackupAlerts({ settings: config.profile.notifications, severity: 'info', machineName: config.machine.machineName,
        title: 'Backup Bridge started', body: job?.name ?? 'Manual backup', logPath: logger.logPath });
    }
    logger.log('INFO', `Backup run started (${trigger}, dryRun=${dryRun}) on ${config.machine.machineName}`);

    if (targetGroups.length === 0) {
      throw new Error('No enabled source groups are configured. Add at least one source folder in Sources.');
    }

    if (!dryRun) {
      const cred = await loadMasterPassphrase();
      if (!cred && targetGroups.some(g => g.format !== 'plain-copy')) {
        throw new Error('Master passphrase is not configured on this machine. Run `backup-bridge passphrase set` or configure in Settings.');
      }
      if (cred) {
        passphrase = cred.passphrase;
        keyIdHex = computeKeyIdHex(passphrase);
        logger.addSecretToRedact(passphrase);
      }
    }

    const gitBin = await findGitExecutable(config.machine.gitPath);
    const mountedVolumes = await listMountedVolumes();

    for (let gIdx = 0; gIdx < targetGroups.length; gIdx++) {
      const group = targetGroups[gIdx]!;
      const boundPaths = (config.machine.sourceBindings[group.id] ?? [])
        .map((p) => expandUserPath(p))
        .filter((p) => p.length > 0);

      if (boundPaths.length === 0) {
        const msg = `Source group "${group.name}" has no local paths bound on ${config.machine.machineName} — skipped.`;
        runWarnings.push(msg);
        logger.log('WARN', msg);
        continue;
      }

      // Guard against state/staging recursion inside source folders (crucial if the app checkout lives inside a backed-up folder)
      for (const srcPath of boundPaths) {
        if (isPathInside(dirs.stateDir, srcPath) || isPathInside(dirs.stagingDir, srcPath)) {
          throw new Error(`Staging/state directory must NEVER live inside source folder "${srcPath}".`);
        }
      }

      // Optional schedule skip-if-already-backed-up-today
      const sched = options.scheduleId
        ? config.profile.schedules.find((s) => s.id === options.scheduleId)
        : undefined;
      const latestSnap = catalog.getLatestSnapshotForGroup(group.id, config.machine.machineId);
      if (!dryRun && !options.force && sched?.skipIfAlreadyBackedUpToday && latestSnap?.format === group.format && isSameLocalDate(latestSnap.createdAt)) {
        const hasSyncedCopy = latestSnap.copies.some((c) => c.status === 'synced');
        if (hasSyncedCopy) {
          logger.log('INFO', `Source group "${group.name}" already has a verified snapshot today — skipping.`);
          continue;
        }
      }

      const groupDestinations = config.profile.destinations.filter(
        (d) => d.enabled && (group.destinationIds.length === 0 || group.destinationIds.includes(d.id))
      );

      // Resolve destinations (waiting briefly for cloud drives like G:\ after logon)
      const resolvedDests = [];
      for (const dest of groupDestinations) {
        const formatForDest = dest.formatOverride ?? group.format ?? config.profile.defaultFormat;
        const resolved = dryRun
          ? await resolveDestinationTarget(dest, config, group.name, mountedVolumes)
          : await waitForDestinationReady(dest, config, group.name, trigger === 'scheduled-os' ? 45 : 0);

        // Enforce destination/source containment & format guardrails
        if (resolved.available && resolved.targetDir) {
          for (const srcPath of boundPaths) {
            if (isPathInside(resolved.targetDir, srcPath)) {
              throw new Error(`Destination "${dest.name}" (${resolved.targetDir}) must not be inside source "${srcPath}".`);
            }
          }
        }
        if (group.format !== 'plain-copy') heartbeatDestinations.add(dest.id);
        resolvedDests.push({ dest, resolved, formatForDest });
      }

      if (group.format === 'plain-copy') {
        if (!resolvedDests.length) throw new Error('Choose a local, USB or NAS destination for plain file copies.');
        const cloudRoots = (await detectAvailableDestinations(mountedVolumes))
          .filter(d => !['local-folder', 'nas', 'external-drive'].includes(d.type)).map(d => d.rootPath);
        for (const dest of config.profile.destinations) {
          const bound = config.machine.destinationBindings[dest.id];
          if (bound && !['local-folder', 'nas', 'external-drive'].includes(dest.type)) cloudRoots.push(expandUserPath(bound));
        }
        for (const { resolved } of resolvedDests) await checkPlainDestination(resolved, boundPaths, cloudRoots);
      } else if (group.format === 'restic' && !resolvedDests.length) {
        throw new Error('Choose a local, USB or NAS destination for a restic repository.');
      } else if (resolvedDests.some(d => d.formatForDest === 'plain-copy')) {
        throw new Error('Select plain file copies explicitly on the source group.');
      }

      // 1. Pre-flight Git lock & IDE check
      await emitProgress('git-check', 15, `Inspecting Git activity in ${group.name}...`, runWarnings, group.name);
      const discoveredRepos = await discoverGitRepos(boundPaths);
      const lockCheck = await waitForGitLocksToClear(
        discoveredRepos,
        dryRun ? 0 : config.profile.gitLockWaitSeconds
      );

      if (lockCheck.runningIdes.length > 0 && discoveredRepos.length > 0) {
        logger.log('INFO', `Active IDE process(es) detected: ${lockCheck.runningIdes.join(', ')}`);
      }
      if (lockCheck.clearedAfterWait) {
        const msg = `Transient Git lock in "${group.name}" cleared after ${lockCheck.waitedSeconds}s wait.`;
        runWarnings.push(msg);
        logger.log('INFO', msg);
      } else if (lockCheck.lockedRepos.length > 0) {
        const names = lockCheck.lockedRepos.map((r) => `${path.basename(r.repoPath)} (${[...r.activeLocks, ...r.inProgressOps].join(', ')})`).join('; ');
        const msg = `Active Git lock/operation detected in "${group.name}": ${names}`;
        if (!dryRun && config.profile.gitLockBehavior === 'retry-then-fail') {
          throw new Error(`${msg}. Close active Git operations and retry.`);
        }
        runWarnings.push(msg);
        logger.log('WARN', msg);
      }

      // 2. Scan source tree & compute content SHA-256
      await emitProgress('scanning', 25, `Scanning files in ${group.name}...`, runWarnings, group.name);
      const excludeDirs = [...config.profile.defaultExcludeDirectories, ...group.excludeDirectories];
      const excludeFiles = [...config.profile.defaultExcludeFileNames, ...group.excludeFileNames];
      const scan = await scanSourceRoots(boundPaths, {
        useExcludes: true,
        excludeDirectories: excludeDirs,
        excludeFileNames: excludeFiles,
        computeHashes: true,
        onProgress: (files, bytes, folder) => emitProgress('scanning', 25,
          `Scanned ${files.toLocaleString()} files · ${formatBytes(bytes)} read · ${folder}`, runWarnings, group.name),
      });

      if (scan.unreadable.length > 0) {
        for (const u of scan.unreadable.slice(0, 20)) {
          logger.log('ERROR', `Unreadable entry: ${u.relPath} — ${u.reason}`);
        }
        if (!dryRun && config.profile.failOnUnreadable) {
          throw new Error(`${scan.unreadable.length} unreadable/locked file(s) in "${group.name}". See log for exact paths.`);
        }
        runWarnings.push(`${scan.unreadable.length} unreadable file(s) skipped in "${group.name}".`);
      }

      if (scan.fileCount === 0 && scan.symlinkCount === 0) {
        const msg = `Source group "${group.name}" had 0 files after exclusions — skipped.`;
        runWarnings.push(msg);
        logger.log('WARN', msg);
        continue;
      }

      const unchangedSinceLast = Boolean(
        latestSnap &&
          latestSnap.format === group.format && latestSnap.contentSha256 === scan.contentSha256 &&
          latestSnap.copies.some((c) => c.status === 'synced')
      );

      if (dryRun) {
        dryRunPreviews.push({
          sourceGroupId: group.id,
          sourceGroupName: group.name,
          sourcePaths: boundPaths,
          fileCount: scan.fileCount,
          directoryCount: scan.directoryCount,
          symlinkCount: scan.symlinkCount,
          totalBytes: scan.totalBytes,
          gitRepoCount: scan.gitRepoRelPaths.length,
          unreadableCount: scan.unreadable.length,
          activeLockedRepos: lockCheck.lockedRepos,
          runningIdes: lockCheck.runningIdes,
          unchangedSinceLast,
          destinations: resolvedDests.map(({ dest, resolved }) => ({
            id: dest.id,
            name: dest.name,
            type: dest.type,
            available: resolved.available,
            targetDir: resolved.targetDir,
            reason: resolved.reasonIfUnavailable,
          })),
        });
        continue;
      }

      // Smart Skip-If-Unchanged (unless --force or an attached destination is missing this snapshot)
      const allAttachedHaveLatest =
        unchangedSinceLast &&
        resolvedDests.every(
          ({ dest, resolved }) =>
            !resolved.available ||
            latestSnap!.copies.some((c) => c.destinationId === dest.id && c.status === 'synced')
        );

      if (config.profile.skipIfUnchanged && !options.force && allAttachedHaveLatest) {
        logger.log('INFO', `Source group "${group.name}" unchanged since last verified snapshot (${scan.contentSha256.slice(0, 12)}) — skipped.`);
        continue;
      }

      if (group.format === 'plain-copy') {
        const snapshot = await copyPlainSnapshot({ config, group, roots: boundPaths, targets: resolvedDests.map(d => d.resolved),
          scan, runId, warnings: runWarnings, onProgress: message => emitProgress('distributing', 80, message, runWarnings, group.name) });
        const missing = groupDestinations.filter(dest => dest.required &&
          !snapshot.copies.some(copy => copy.destinationId === dest.id && copy.status === 'synced'));
        if (missing.length) snapshot.status = 'partial';
        catalog.insertSnapshot(snapshot);
        createdSnapshots.push(snapshot);
        if (missing.length) throw new Error('Required plain copy failed: ' + missing.map(dest => dest.name).join(', ') + '. ' + runWarnings.join(' '));
        continue;
      }

      // Validate cloud-sync format guardrails against actual Git repo presence
      for (const { dest, formatForDest } of resolvedDests) {
        assertFormatAllowedForDestination(formatForDest, dest.type, scan.gitRepoRelPaths.length > 0);
      }

      // Check available staging disk space (especially critical on low-space C: SSDs!)
      const lastFullVerify = catalog.getLastFullVerificationDate(group.id);
      const daysSinceFullVerify = lastFullVerify
        ? (Date.now() - new Date(lastFullVerify).getTime()) / (86400 * 1000)
        : Infinity;
      const shouldDoFullExtractVerify =
        group.backupPreset === 'thorough' || config.profile.verificationMode === 'paranoid' ||
        daysSinceFullVerify >= (config.profile.fullVerifyIntervalDays || 7);

      const freeStaging = await getAvailableDiskBytes(dirs.stagingDir);
      const isSevenZip = group.format === '7z-bbx' || group.format === '7z-aes256';
      const neededFactor = isSevenZip || shouldDoFullExtractVerify ? 2.1 : 2;
      const neededBytes = Math.ceil(scan.totalBytes * neededFactor);
      if (resolvedDests.some(d => d.formatForDest !== 'restic') && freeStaging !== null && freeStaging < neededBytes) {
        throw new Error(
          `Insufficient free space on staging disk (${formatBytes(freeStaging)} free, ~${formatBytes(neededBytes)} needed for "${group.name}"). Choose a larger staging drive or select plain file copies for a local, USB or NAS destination.`
        );
      }

      // Build archive ONCE in private staging (Archive-Once Fan-Out-Many)
      const primaryFormat = group.format || config.profile.defaultFormat;
      const workDir = path.join(dirs.stagingDir, `work-${crypto.randomUUID()}`);
      await fsp.mkdir(workDir, { recursive: true });

      const originVol = await resolveOriginVolumeInfo(boundPaths[0]!, mountedVolumes);
      const stamp = buildArchiveTimestamp(true);
      const archiveBaseName = `bb_${sanitizeSlug(config.machine.machineName, 'machine', 24)}_${sanitizeSlug(group.name, 'group', 24)}_${stamp}`;

      // Check if ANY attached destination requires split volumes (e.g. iCloud 500MB or FAT32 3500MB)
      const requestedSplits = resolvedDests
        .filter(({ resolved }) => resolved.available)
        .map(({ dest, resolved }) => (resolved.isFat32 ? Math.min(dest.splitVolumeMb || 3500, 3500) : dest.splitVolumeMb || 0))
        .filter((mb) => mb > 0);
      const effectiveSplitMb = requestedSplits.length > 0 ? Math.min(...requestedSplits) : 0;

      const copies: DestinationCopyRecord[] = [];
      let snapId = `snap-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

      try {
        // Handle Restic destinations separately if configured on External Drives / Local / NAS
        const resticTargets = resolvedDests.filter(({ formatForDest }) => formatForDest === 'restic');
        const archiveTargets = resolvedDests.filter(({ formatForDest }) => formatForDest !== 'restic');

        if (archiveTargets.length > 0 || resticTargets.length === 0) {
          await emitProgress('archiving', 45, `Archiving & encrypting ${group.name} (${primaryFormat})...`, runWarnings, group.name);
          const created = await createEncryptedArchive({
            format: primaryFormat === 'restic' ? 'tar-zst-bbx' : primaryFormat,
            items: scan.items,
            roots: boundPaths,
            workDir,
            archiveBaseName,
            onProgress: (message) => emitProgress('archiving', 45, message, runWarnings, group.name),
            passphrase,
            compressionLevel: group.backupPreset === 'fast' ? 1 : group.backupPreset === 'balanced' ? 5 : config.profile.compressionLevel,
            splitVolumeMb: effectiveSplitMb,
            sevenZipPath: config.machine.sevenZipPath,
          });

          // Verification (Balanced cryptographic stream vs. Paranoid full extract + hash + git fsck)
          await emitProgress('verifying', 65, `Verifying ${path.basename(created.primaryArchivePath)}...`, runWarnings, group.name);
          let gitFsckState: SnapshotRecord['gitFsck'] = 'skipped';
          let verificationKind: SnapshotRecord['verification'] = 'passed-stream';

          if (shouldDoFullExtractVerify) {
            const available = await getAvailableDiskBytes(dirs.stagingDir);
            const extractionBytes = isSevenZip ? scan.totalBytes : 2 * scan.totalBytes;
            const needed = extractionBytes + (primaryFormat === '7z-aes256' ? 0 : created.archiveBytes);
            if (available !== null && available < needed) throw new Error(`Verification needs ${formatBytes(needed)} of free staging space; ${formatBytes(available)} available. Choose a larger staging drive.`);
            const restoreDir = path.join(workDir, 'verify-extract');
            await emitProgress('verifying', 65, 'Extracting a temporary copy for verification', runWarnings, group.name);
            await extractEncryptedArchive({
              archivePath: created.primaryArchivePath,
              destDir: restoreDir,
              onProgress: percent => emitProgress('verifying', 65, `7-Zip verification extraction · ${percent}%`, runWarnings, group.name),
              passphrase,
              workDir: path.join(workDir, 'verify-work'),
              sevenZipPath: config.machine.sevenZipPath,
            });
            const restoredScan = await scanSourceRoots([restoreDir], {
              useExcludes: false,
              excludeDirectories: [],
              excludeFileNames: [],
              computeHashes: true,
              onProgress: (files, bytes) => emitProgress('verifying', 70,
                `Checked ${files.toLocaleString()} restored files · ${formatBytes(bytes)} read`, runWarnings, group.name),
            });
            if (restoredScan.contentSha256 !== scan.contentSha256) {
              const restoredByPath = new Map(restoredScan.items.map(item => [item.relPath, item]));
              let missing = 0, changed = 0;
              const examples: string[] = [];
              for (const item of scan.items) {
                const copy = restoredByPath.get(item.relPath);
                if (!copy) { missing++; if (examples.length < 8) examples.push('Missing: ' + item.relPath); }
                else if (copy.kind !== item.kind || copy.sha256 !== item.sha256 || copy.linkTarget !== item.linkTarget) {
                  changed++; if (examples.length < 8) examples.push('Changed: ' + item.relPath);
                }
                restoredByPath.delete(item.relPath);
              }
              for (const name of restoredByPath.keys()) { if (examples.length >= 8) break; examples.push('Extra: ' + name); }
              logger.log('ERROR', `Restored tree differs: ${missing} missing, ${changed} changed, ${restoredByPath.size} extra entries. ${examples.join(' | ')}`);
              throw new Error(
                `Archive verification failed for "${group.name}": restored content hash mismatch (${restoredScan.fileCount} vs ${scan.fileCount} files). Nothing was uploaded.`
              );
            }
            if (config.profile.requireGitFsck && scan.gitRepoRelPaths.length > 0) {
              if (!gitBin) {
                throw new Error('Git is required to verify repository history (`requireGitFsck=true`).');
              }
              await emitProgress('verifying', 75, `Checking Git integrity in ${scan.gitRepoRelPaths.length} restored repositories`, runWarnings, group.name);
              const restoreFsck = await runGitFsckTree(restoreDir, scan.gitRepoRelPaths, gitBin);
              const damagedRepos = Object.entries(restoreFsck).filter(([, r]) => r.code !== 0);
              if (damagedRepos.length > 0) {
                // Compare against live source to distinguish pre-existing repo damage vs archive corruption
                let allAlreadyDamaged = true;
                for (const [rel] of damagedRepos) {
                  const srcBase = boundPaths.length === 1 ? boundPaths[0]! : path.dirname(boundPaths[0]!);
                  const srcCheck = await runGitFsckTree(srcBase, [rel], gitBin);
                  if (srcCheck[rel]?.code === 0) allAlreadyDamaged = false;
                }
                if (!allAlreadyDamaged) {
                  throw new Error(`git fsck failed on restored copy for "${group.name}". Nothing was uploaded.`);
                }
                gitFsckState = 'source-already-damaged';
                runWarnings.push(`At least one Git repo in "${group.name}" was already damaged before backup (snapshot matches source).`);
              } else {
                gitFsckState = 'passed';
              }
            }
            await fsp.rm(restoreDir, { recursive: true, force: true }).catch(() => {});
            verificationKind = 'passed-full';
          } else {
            await verifyEncryptedArchiveStream(created.primaryArchivePath, passphrase, config.machine.sevenZipPath);
            verificationKind = 'passed-stream';
          }

          // Optional Git Bundle supplement
          if (group.includeGitBundleSupplement && discoveredRepos.length > 0 && gitBin) {
            await createEncryptedGitBundleArchive({
              repoPaths: discoveredRepos,
              workDir,
              archiveBaseName: `${archiveBaseName}_bundles`,
              passphrase,
              gitBin,
            }).catch((err) => {
              runWarnings.push(`Git bundle supplement skipped: ${err instanceof Error ? err.message : String(err)}`);
            });
          }

          // Build privacy-safe manifest (ZERO filenames, ZERO local paths!)
          const primaryLeaf = path.basename(created.primaryArchivePath);
          const manifestStem = primaryLeaf
            .replace(/\.part\d{3}$/, '')
            .replace(/\.(tar\.zst\.bbx|tar\.gz\.bbx|7z\.bbx|bundle\.bbx|7z)$/, '');
          const manifestName = `${manifestStem}.manifest.json`;
          const manifestPath = path.join(workDir, manifestName);

          const safeManifest: SafeManifest = {
            schemaVersion: 2,
            createdAt: new Date().toISOString(),
            machineId: config.machine.machineId,
            machineName: config.machine.machineName,
            os: config.machine.os,
            originVolumeId: originVol.originVolumeId,
            sourceGroupId: group.id,
            sourceGroupName: group.name,
            archiveFile: primaryLeaf,
            splitParts: created.outputFiles.map((f) => path.basename(f)),
            archiveBytes: created.archiveBytes,
            archiveSha256: created.archiveSha256,
            format: primaryFormat === 'restic' ? 'tar-zst-bbx' : primaryFormat,
            encryption: created.encryptionLabel,
            keyId: (created.keyIdHex || keyIdHex).slice(0, 8),
            fileCount: scan.fileCount,
            directoryCount: scan.directoryCount,
            symlinkCount: scan.symlinkCount,
            totalBytes: scan.totalBytes,
            contentSha256: scan.contentSha256,
            fileSha256: scan.fileSha256,
            gitRepoCount: scan.gitRepoRelPaths.length,
            gitFsck: gitFsckState,
            unreadableCount: scan.unreadable.length,
            verification: verificationKind,
          };
          await writeFileAtomic(manifestPath, `${JSON.stringify(safeManifest, null, 2)}\n`);

          // Distribute verified archive to all archive destinations
          await emitProgress('distributing', 80, `Delivering ${primaryLeaf} to ${archiveTargets.length} destination(s)...`, runWarnings, group.name);
          let syncedCount = 0;

          for (const { dest, resolved } of archiveTargets) {
            const copyId = `${snapId}:${dest.id}`;
            if (!resolved.available || !resolved.targetDir || !resolved.backupBridgeRoot) {
              const reason = resolved.reasonIfUnavailable ?? 'Destination offline';
              if (dest.required) {
                throw new Error(`Required destination "${dest.name}" unavailable: ${reason}`);
              }
              runWarnings.push(`${dest.name}: ${reason}`);
              copies.push({
                id: copyId,
                snapshotId: snapId,
                destinationId: dest.id,
                destinationName: dest.name,
                destinationType: dest.type,
                driveId: dest.driveId,
                relativePath: path.posix.join(sanitizeSlug(config.machine.machineName), sanitizeSlug(group.name), primaryLeaf),
                status: 'offline-pending',
                errorMessage: reason,
                updatedAt: new Date().toISOString(),
              });
              continue;
            }

            try {
              let verifiedSha = '';
              await emitProgress('distributing', 80, `Copying and verifying the archive on ${dest.name}`, runWarnings, group.name);
              for (const partPath of created.outputFiles) {
                const res = await copyVerifiedToDestination(partPath, resolved.targetDir, path.basename(partPath));
                if (!verifiedSha) verifiedSha = res.sha256;
              }
              await copyVerifiedToDestination(manifestPath, resolved.targetDir, manifestName);

              // Apply per-destination retention (Count or GFS) ONLY after new verified snapshot is delivered!
              await applyRetentionInDirectory(resolved.targetDir, dest.retention);

              // Write Encrypted Config Vault (Channel A) + conflict-free _fleet heartbeat
              if (config.profile.configSync.syncToDestinations) {
                await syncConfigToDestinationVault(resolved.backupBridgeRoot, config, passphrase).catch(() => {});
              }

              // Index other machines' manifests on this shared cloud/external drive
              await indexRemoteMachineManifests(
                resolved.backupBridgeRoot,
                dest.id,
                dest.name,
                dest.type,
                config.machine.machineId,
                catalog,
                dest.driveId
              ).catch(() => {});

              syncedCount++;
              copies.push({
                id: copyId,
                snapshotId: snapId,
                destinationId: dest.id,
                destinationName: dest.name,
                destinationType: dest.type,
                driveId: dest.driveId,
                mountPath: resolved.rootPath,
                relativePath: path.posix.join(sanitizeSlug(config.machine.machineName), sanitizeSlug(group.name), primaryLeaf),
                status: 'synced',
                verifiedSha256: verifiedSha,
                updatedAt: new Date().toISOString(),
              });
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              runWarnings.push(`Delivery failed to ${dest.name}: ${errMsg}`);
              logger.log('ERROR', `Delivery failed to ${dest.name}: ${errMsg}`);
              copies.push({
                id: copyId,
                snapshotId: snapId,
                destinationId: dest.id,
                destinationName: dest.name,
                destinationType: dest.type,
                driveId: dest.driveId,
                mountPath: resolved.rootPath,
                relativePath: path.posix.join(sanitizeSlug(config.machine.machineName), sanitizeSlug(group.name), primaryLeaf),
                status: 'failed',
                errorMessage: errMsg,
                updatedAt: new Date().toISOString(),
              });
            }
          }

          // If ZERO destinations succeeded, preserve verified encrypted archive in local outbox
          if (archiveTargets.length > 0 && syncedCount === 0) {
            for (const partPath of created.outputFiles) {
              await copyVerifiedToDestination(partPath, dirs.outboxDir, path.basename(partPath)).catch(() => {});
            }
            await copyVerifiedToDestination(manifestPath, dirs.outboxDir, manifestName).catch(() => {});
            runWarnings.push(`No destinations were reachable; encrypted archive preserved in local outbox (${dirs.outboxDir}).`);
          }

          const snapStatus: RunStatus =
            syncedCount === 0 && archiveTargets.length > 0
              ? 'partial'
              : runWarnings.length > 0
                ? 'warning'
                : 'success';

          const snap: SnapshotRecord = {
            id: snapId,
            runId,
            createdAt: safeManifest.createdAt,
            machineId: config.machine.machineId,
            machineName: config.machine.machineName,
            os: config.machine.os,
            originVolumeId: originVol.originVolumeId,
            originVolumeLabel: originVol.originVolumeLabel,
            originPaths: boundPaths,
            sourceGroupId: group.id,
            sourceGroupName: group.name,
            format: safeManifest.format,
            encryption: safeManifest.encryption,
            keyId: safeManifest.keyId,
            archiveFile: primaryLeaf,
            splitParts: safeManifest.splitParts,
            archiveBytes: created.archiveBytes,
            archiveSha256: created.archiveSha256,
            contentSha256: scan.contentSha256,
            fileCount: scan.fileCount,
            directoryCount: scan.directoryCount,
            symlinkCount: scan.symlinkCount,
            totalBytes: scan.totalBytes,
            gitRepoCount: scan.gitRepoRelPaths.length,
            gitFsck: gitFsckState,
            verification: verificationKind,
            status: snapStatus,
            copies,
          };
          catalog.insertSnapshot(snap);
          createdSnapshots.push(snap);
        }

        // Handle Restic targets (External HDD / Local / NAS only)
        for (const { dest, resolved } of resticTargets) {
          if (!resolved.available || !resolved.targetDir) {
            runWarnings.push(`${dest.name}: ${resolved.reasonIfUnavailable ?? 'Offline'}`);
            continue;
          }
          const repoDir = path.join(resolved.targetDir, 'restic-repo');
          await emitProgress('archiving', 45, `Restic is backing up to ${dest.name}`, runWarnings, group.name);
          const restic = await runResticBackup({
            repoDir,
            sourcePaths: boundPaths,
            excludeDirs,
            excludeFiles,
            passphrase,
            tags: [config.machine.machineName, group.id],
            destType: dest.type,
            resticPath: config.machine.resticPath,
          });
          const storedAt = new Date().toISOString();
          const recordId = crypto.randomUUID();
          const snap: SnapshotRecord = {
            id: recordId, runId, createdAt: storedAt, machineId: config.machine.machineId, machineName: config.machine.machineName,
            os: config.machine.os, originPaths: boundPaths, originVolumeId: originVol.originVolumeId, originVolumeLabel: originVol.originVolumeLabel,
            sourceGroupId: group.id, sourceGroupName: group.name, format: 'restic', encryption: 'restic', keyId: keyIdHex.slice(0,8),
            archiveFile: restic.snapshotId, splitParts: [], archiveBytes: 0, archiveSha256: '', contentSha256: scan.contentSha256,
            fileCount: scan.fileCount, directoryCount: scan.directoryCount, symlinkCount: scan.symlinkCount, totalBytes: scan.totalBytes,
            gitRepoCount: scan.gitRepoRelPaths.length, gitFsck: 'skipped', verification: 'restic-metadata', status: 'success',
            copies: [{ id: recordId+':'+dest.id, snapshotId: recordId, destinationId: dest.id, destinationName: dest.name,
              destinationType: dest.type, driveId: dest.driveId, mountPath: resolved.targetDir, relativePath: 'restic-repo', status: 'synced', updatedAt: storedAt }],
          };
          catalog.insertSnapshot(snap);
          createdSnapshots.push(snap);
          logger.log('INFO', `Restic snapshot ${restic.snapshotId} recorded on ${dest.name}`);
        }
      } finally {
        await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    if (dryRun) {
      runRecord.status = 'success';
      runRecord.finishedAt = new Date().toISOString();
      runRecord.summary = `Dry run completed for ${dryRunPreviews.length} source group(s).`;
      await emitProgress('done', 100, runRecord.summary, runWarnings);
      return { run: runRecord, snapshots: [], dryRunPreviews };
    }

    // Write conflict-free Fleet Heartbeats + optional Private Config Git Repo encrypt-on-push
    await emitProgress('config-sync', 92, 'Updating fleet heartbeats and encrypted config vault...', runWarnings);
    const localFleet = buildLocalFleetStatus(config, catalog, keyIdHex);
    catalog.upsertFleetStatus(localFleet);

    for (const dest of config.profile.destinations.filter((d) => heartbeatDestinations.has(d.id))) {
      const target = await resolveDestinationTarget(dest, config, 'fleet', mountedVolumes);
      if (target.available && target.backupBridgeRoot) {
        await writeFleetHeartbeatToDestination(target.backupBridgeRoot, localFleet, {
          encrypt: false,
        }).catch(() => {});
      }
    }

    if (passphrase && config.profile.configSync.gitRepo.enabled && config.profile.configSync.gitRepo.autoPushAfterBackup) {
      await pushConfigToPrivateGitRepo(config, passphrase, localFleet).catch((err) => {
        runWarnings.push(`Private config Git repo sync skipped: ${err instanceof Error ? err.message : String(err)}`);
      });
    }

    const finalStatus: RunStatus =
      createdSnapshots.length === 0 && runWarnings.length === 0
        ? 'unchanged'
        : runWarnings.length > 0
          ? 'warning'
          : 'success';

    const totalSize = createdSnapshots.reduce((sum, s) => sum + s.archiveBytes, 0);
    const syncedDestNames = [
      ...new Set(createdSnapshots.flatMap((s) => s.copies.filter((c) => c.status === 'synced').map((c) => c.destinationName))),
    ];
    const summary =
      finalStatus === 'unchanged'
        ? 'All source groups are already up to date (no changes detected).'
        : `Backed up ${createdSnapshots.length} group(s) (${formatBytes(totalSize)}) → ${syncedDestNames.join(', ') || 'Outbox'}.`;

    runRecord.status = finalStatus;
    runRecord.finishedAt = new Date().toISOString();
    runRecord.summary = summary;
    runRecord.warnings = runWarnings;
    catalog.upsertRun(runRecord);
    logger.log('INFO', summary);

    await emitProgress('done', 100, summary, runWarnings);

    await dispatchBackupAlerts({
      settings: config.profile.notifications,
      severity: finalStatus === 'warning' ? 'warning' : 'success',
      machineName: config.machine.machineName,
      title:
        finalStatus === 'warning'
          ? 'Backup Bridge — Complete (With Warnings)'
          : 'Backup Bridge — Backup Complete ✓',
      body: finalStatus === 'warning' ? `${summary} (${runWarnings[0]})` : summary,
      logPath: logger.logPath,
    });

    return { run: runRecord, snapshots: createdSnapshots };
  } catch (err) {
    const errMsg = `Stopped during ${currentStage}: ${err instanceof Error ? err.message : String(err)}`;
    await emitProgress('error', 100, errMsg, runWarnings);
    runRecord.status = 'failed';
    runRecord.finishedAt = new Date().toISOString();
    runRecord.error = errMsg;
    runRecord.summary = `Backup failed: ${errMsg}`;
    runRecord.warnings = runWarnings;
    if (!dryRun) {
      catalog.upsertRun(runRecord);
      await dispatchBackupAlerts({
        settings: config.profile.notifications,
        severity: 'error',
        machineName: config.machine.machineName,
        title: 'Backup Bridge — Backup Failed',
        body: errMsg,
        logPath: logger.logPath,
      });
    }
    throw err;
  } finally {
    passphrase = '';
    try {
      catalog.releaseRunLock(dirs.lockDir);
    } finally {
      catalog.close();
    }
  }
}

export interface RestoreExecutionResult {
  destination: string;
  manifestChecked: boolean;
  gitReposChecked: number;
  warnings: string[];
}

/**
 * Safely decrypts, extracts (full or selective single-repo), checks manifest SHA-256 hashes,
 * and runs `git fsck` on restored repositories. Never overwrites live source folders.
 */
export async function executeSafeRestore(params: {
  archivePath: string;
  destinationDir: string;
  passphrase?: string;
  onlyPrefix?: string;
  forceNonEmpty?: boolean;
}): Promise<RestoreExecutionResult> {
  const config = await loadAppConfig();
  const dirs = resolveAppDirectories(config.machine.stagingPath);
  await ensureAppDirectories(dirs);

  const destAbs = expandUserPath(params.destinationDir);
  const liveSources = Object.values(config.machine.sourceBindings).flat().map(expandUserPath);
  for (const livePath of liveSources) {
    if (livePath && isPathInside(destAbs, livePath)) {
      throw new Error(
        `Refusing to restore directly inside live source folder "${livePath}". Choose a new destination folder first.`
      );
    }
  }

  if (fs.existsSync(destAbs)) {
    const existing = await fsp.readdir(destAbs);
    if (existing.length > 0 && !params.forceNonEmpty) {
      throw new Error(`Destination folder "${destAbs}" is not empty. Choose an empty folder or pass --force.`);
    }
  }

  const pass = params.passphrase ?? (await loadMasterPassphrase())?.passphrase;
  if (!pass) {
    throw new Error('Passphrase is required to restore an encrypted snapshot.');
  }

  const workDir = path.join(dirs.stagingDir, `restore-${crypto.randomUUID()}`);
  const warnings: string[] = [];

  try {
    await extractEncryptedArchive({
      archivePath: expandUserPath(params.archivePath),
      destDir: destAbs,
      passphrase: pass,
      workDir,
      onlyPrefix: params.onlyPrefix,
      sevenZipPath: config.machine.sevenZipPath,
      liveSourcePathsToProtect: liveSources,
    });

    const restoredScan = await scanSourceRoots([destAbs], {
      useExcludes: false,
      excludeDirectories: [],
      excludeFileNames: [],
      computeHashes: true,
    });

    // Check companion .manifest.json when performing a full restore
    let manifestChecked = false;
    const archLeaf = path.basename(params.archivePath);
    const manifestStem = archLeaf
      .replace(/\.part\d{3}$/, '')
      .replace(/\.(tar\.zst\.bbx|tar\.gz\.bbx|7z\.bbx|bundle\.bbx|7z|tar\.aes)$/, '');
    const manifestFile = path.join(path.dirname(params.archivePath), `${manifestStem}.manifest.json`);

    if (!params.onlyPrefix && fs.existsSync(manifestFile)) {
      const manifest = JSON.parse(await fsp.readFile(manifestFile, 'utf8')) as SafeManifest;
      if (manifest.contentSha256 && restoredScan.contentSha256 !== manifest.contentSha256) {
        throw new Error('Restored content SHA-256 does not match the archive manifest.');
      }
      manifestChecked = true;
    } else if (!params.onlyPrefix) {
      warnings.push('No companion .manifest.json found next to archive — skipped manifest comparison.');
    }

    let gitReposChecked = 0;
    if (restoredScan.gitRepoRelPaths.length > 0) {
      const gitBin = await findGitExecutable(config.machine.gitPath);
      if (gitBin) {
        const fsck = await runGitFsckTree(destAbs, restoredScan.gitRepoRelPaths, gitBin);
        gitReposChecked = restoredScan.gitRepoRelPaths.length;
        const bad = Object.entries(fsck).filter(([, r]) => r.code !== 0);
        if (bad.length > 0) {
          throw new Error(`git fsck reported corruption in restored repo(s): ${bad.map(([k]) => k).join(', ')}`);
        }
      } else {
        warnings.push('Git executable not found — skipped post-restore git fsck.');
      }
    }

    return { destination: destAbs, manifestChecked, gitReposChecked, warnings };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
