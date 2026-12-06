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
import { normalizeSymlinkTarget } from './copy-tree.js';
import { loadMasterPassphrase } from './credentials.js';
import { computeKeyIdHex, sha256File } from './crypto.js';
import {
  applyRetentionInDirectory,
  copyVerifiedToDestination,
  detectAvailableDestinations,
  resolveDestinationTarget,
  waitForDestinationReady,
} from './destinations.js';
import {
  buildTreeScanFromItems,
  computeDifferentialTree,
  DIFF_META_FILENAME,
  LEGACY_DIFF_META_FILENAME,
  findUsableFullBaseline,
  saveFullBaselineIndex,
  type ComputedDifferential,
  type DiffArchiveMetadata,
} from './diff.js';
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
  atomicMoveWithRetry,
  ensureAppDirectories,
  expandUserPath,
  formatBytes,
  getAvailableDiskBytes,
  isPathInside,
  resolveAppDirectories,
  sanitizeSlug,
  toLongPath,
  writeFileAtomic,
} from './paths.js';
import { checkPlainDestination, copyPlainSnapshot, reconcileLiveChangedFilesInDir } from './plain-copy.js';
import { formatRetentionPolicy, resolveEffectiveRetention } from './retention.js';
import { scanSourceRoots } from './scanner.js';
import { resolveSourceSelection, validateFileSelection } from './source-selection.js';
import { inspectExternalSchedules, validateSchedule } from './scheduler.js';
import {
  clearStagingItem,
  deletePendingApproval,
  listPendingApprovals,
  removeDirForceWindowsSafe,
  savePendingApproval,
} from './staging.js';
import type {
  AppConfig,
  BackupCoverage,
  BackupFormat,
  BackupMode,
  BackupRunRecord,
  DestinationCopyRecord,
  LiveChangedFileDetail,
  LiveRunState,
  PendingApprovalRecord,
  PendingDeliveryCheckpoint,
  RunStatus,
  RunTrigger,
  SafeManifest,
  ScheduleConfig,
  SnapshotRecord,
  SourceGroupConfig,
} from './types.js';

export interface BackupRunOptions {
  trigger?: RunTrigger;
  sourceGroupIds?: string[];
  dryRun?: boolean;
  force?: boolean;
  scheduleId?: string;
  previewSchedule?: ScheduleConfig;
  formatOverride?: BackupFormat;
  backupModeOverride?: BackupMode;
  destinationIdsOverride?: string[];
  now?: Date;
  onProgress?: (state: LiveRunState) => void;
  shouldSuppressOsToast?: () => boolean;
}

export interface DryRunGroupPreview {
  selection?: ReturnType<typeof resolveSourceSelection>;
  sourceGroupId: string;
  sourceGroupName: string;
  sourcePaths: string[];
  effectiveFormat?: BackupFormat;
  backupMode?: BackupMode;
  baseArchiveFile?: string;
  diffChangedFiles?: number;
  diffDeletedFiles?: number;
  diffBytes?: number;
  fileCount: number;
  directoryCount: number;
  symlinkCount: number;
  totalBytes: number;
  excludedDirCount: number;
  excludedFileCount: number;
  excludedSampleDirs: string[];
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
  pendingApprovals?: PendingApprovalRecord[];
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
 * Main Backups Pro Orchestrator (Archive-Once Fan-Out-Many).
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
  const createdApprovals: PendingApprovalRecord[] = [];
  const heartbeatDestinations = new Set<string>();
  const dryRunPreviews: DryRunGroupPreview[] = [];

  const activeSchedule = options.previewSchedule ?? (options.scheduleId
    ? config.profile.schedules.find((schedule) => schedule.id === options.scheduleId)
    : undefined);
  const groupIds = options.sourceGroupIds ?? activeSchedule?.sourceGroupIds;

  const targetGroups: SourceGroupConfig[] = config.profile.sourceGroups.filter((g) => {
    if (!g.enabled) return false;
    if (groupIds && groupIds.length > 0) {
      return groupIds.includes(g.id);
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
      throw new Error('Another Backups Pro backup or preview is already running.');
    }
  } catch (error) {
    catalog.close();
    throw error;
  }
  try {
    await readLiveRunState(catalog);
    if (options.previewSchedule) {
      if (!dryRun) throw new Error('Unsaved job settings can only be used for a preview.');
      validateSchedule(options.previewSchedule);
    }
    if (!dryRun) catalog.upsertRun(runRecord);
    await emitProgress('preflight', 5, 'Running pre-flight checks...');
    if (!dryRun && config.profile.notifications.toastOnStart && !options.shouldSuppressOsToast?.()) {
      const job = config.profile.schedules.find(s => s.id === options.scheduleId);
      await dispatchBackupAlerts({ settings: config.profile.notifications, severity: 'info', machineName: config.machine.machineName,
        title: 'Backups Pro started', body: job?.name ?? 'Manual backup', logPath: logger.logPath });
    }
    logger.log('INFO', `Backup run started (${trigger}, dryRun=${dryRun}) on ${config.machine.machineName}`);

    if (targetGroups.length === 0) {
      throw new Error('No enabled source groups are configured. Add at least one source folder in Sources.');
    }

    const resolveEffectiveFormat = (group: SourceGroupConfig): BackupFormat => {
      if (options.formatOverride) return options.formatOverride;
      if (activeSchedule?.formatOverride && activeSchedule.formatOverride !== 'inherit') {
        return activeSchedule.formatOverride;
      }
      return group.format || config.profile.defaultFormat;
    };

    const runDate = options.now ?? new Date();
    const resolveRequestedMode = (group: SourceGroupConfig): { mode: BackupMode; intervalDays: number; note?: string } => {
      const groupInterval = group.fullBackupIntervalDays ?? 7;
      if (options.backupModeOverride) {
        return { mode: options.backupModeOverride, intervalDays: groupInterval };
      }
      if (activeSchedule?.backupModeOverride === 'weekly-full-daily-diff') {
        const fullDay = activeSchedule.fullBackupDayOfWeek ?? 0;
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        if (runDate.getDay() === fullDay) {
          return {
            mode: 'full',
            intervalDays: 7,
            note: `Weekly Full + Daily Diff schedule: today is ${dayNames[fullDay]} — running scheduled weekly Full baseline.`,
          };
        }
        return {
          mode: 'differential',
          intervalDays: 7,
          note: `Weekly Full + Daily Diff schedule: running Differential (weekly Full is scheduled for ${dayNames[fullDay]}; auto-promotes to Full if baseline is >7 days old).`,
        };
      }
      if (activeSchedule?.backupModeOverride && activeSchedule.backupModeOverride !== 'inherit') {
        return { mode: activeSchedule.backupModeOverride, intervalDays: groupInterval };
      }
      return { mode: group.backupMode ?? 'full', intervalDays: groupInterval };
    };

    const resolveEffectiveDestIds = (group: SourceGroupConfig): string[] => {
      if (options.destinationIdsOverride && options.destinationIdsOverride.length > 0) {
        return options.destinationIdsOverride;
      }
      if (activeSchedule?.destinationIdsOverride && activeSchedule.destinationIdsOverride.length > 0) {
        return activeSchedule.destinationIdsOverride;
      }
      return group.destinationIds;
    };

    if (!dryRun) {
      const cred = await loadMasterPassphrase();
      if (!cred && targetGroups.some((g) => resolveEffectiveFormat(g) !== 'plain-copy')) {
        throw new Error('Master passphrase is not configured on this machine. Run `backups-pro passphrase set` or configure in Setup.');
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
      const effectiveFormat = resolveEffectiveFormat(group);
      const modePlan = resolveRequestedMode(group);
      const requestedMode = modePlan.mode;
      if (modePlan.note) {
        logger.log('INFO', modePlan.note);
      }
      const effectiveDestIds = resolveEffectiveDestIds(group);
      const selection = resolveSourceSelection(config.profile, group, effectiveFormat, activeSchedule);
      const { excludeDirectories: excludeDirs, excludeFileNames: excludeFiles } = selection;
      const selectionIssues = validateFileSelection(selection.mode, excludeDirs, excludeFiles);
      if (selectionIssues.length) throw new Error(`Invalid file selection for "${group.name}": ${selectionIssues.join(' ')}`);
      const boundPaths = (config.machine.sourceBindings[group.id] ?? [])
        .map((p) => expandUserPath(p))
        .filter((p) => p.length > 0);

      if (boundPaths.length === 0) {
        const msg = `Source group "${group.name}" has no local paths bound on ${config.machine.machineName} — skipped.`;
        runWarnings.push(msg);
        logger.log('WARN', msg);
        continue;
      }

      // Guard against state/staging recursion inside source folders (crucial if the Backups Pro checkout lives inside a backed-up folder)
      for (const srcPath of boundPaths) {
        if (isPathInside(dirs.stateDir, srcPath) || isPathInside(dirs.stagingDir, srcPath)) {
          throw new Error(`Staging/state directory must NEVER live inside source folder "${srcPath}".`);
        }
      }

      // Optional schedule skip-if-already-backed-up-today
      // Never skip a scheduled Full baseline if today's earlier snapshot was only a Differential!
      const sched = activeSchedule;
      const latestSnap = catalog.getLatestSnapshotForGroup(group.id, config.machine.machineId);
      const sameModeOrHigher =
        requestedMode !== 'full' || (latestSnap?.backupMode ?? 'full') === 'full';
      const sameSelection = Boolean(latestSnap?.coverage &&
        JSON.stringify(latestSnap.originPaths) === JSON.stringify(boundPaths) &&
        latestSnap.coverage.useDefaultExcludes === selection.useDefaultExcludes &&
        JSON.stringify(latestSnap.coverage.excludeDirectories) === JSON.stringify(excludeDirs) &&
        JSON.stringify(latestSnap.coverage.excludeFileNames) === JSON.stringify(excludeFiles));
      if (
        !dryRun &&
        !options.force &&
        sched?.skipIfAlreadyBackedUpToday &&
        sameSelection &&
        latestSnap?.format === effectiveFormat &&
        sameModeOrHigher &&
        isSameLocalDate(latestSnap.createdAt)
      ) {
        const hasSyncedCopy = latestSnap.copies.some((c) => c.status === 'synced');
        if (hasSyncedCopy) {
          logger.log('INFO', `Source group "${group.name}" already has a verified snapshot today — skipping.`);
          continue;
        }
      }

      const groupDestinations = config.profile.destinations.filter(
        (d) => d.enabled && (effectiveDestIds.length === 0 || effectiveDestIds.includes(d.id))
      );

      // Resolve destinations (waiting briefly for cloud drives like G:\ after logon)
      const resolvedDests = [];
      for (const dest of groupDestinations) {
        const formatForDest = dest.formatOverride ?? effectiveFormat;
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
        if (effectiveFormat !== 'plain-copy') heartbeatDestinations.add(dest.id);
        resolvedDests.push({ dest, resolved, formatForDest });
      }

      if (effectiveFormat === 'plain-copy') {
        if (!resolvedDests.length) throw new Error('Choose a local, USB or NAS destination for plain file copies.');
        const cloudRoots = (await detectAvailableDestinations(mountedVolumes))
          .filter(d => !['local-folder', 'nas', 'external-drive'].includes(d.type)).map(d => d.rootPath);
        for (const dest of config.profile.destinations) {
          const bound = config.machine.destinationBindings[dest.id];
          if (bound && !['local-folder', 'nas', 'external-drive'].includes(dest.type)) cloudRoots.push(expandUserPath(bound));
        }
        for (const { resolved } of resolvedDests) await checkPlainDestination(resolved, boundPaths, cloudRoots);
      } else if (effectiveFormat === 'restic' && !resolvedDests.length) {
        throw new Error('Choose a local, USB or NAS destination for a restic repository.');
      } else if (resolvedDests.some(d => d.formatForDest === 'plain-copy')) {
        throw new Error('Select plain file copies explicitly on the source group or schedule.');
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
      logger.log('INFO', `Source selection for "${group.name}": ${selection.useDefaultExcludes ? 'development exclusions enabled' : 'development exclusions disabled'}. Folder rules: ${excludeDirs.join(', ') || 'none'}. File rules: ${excludeFiles.join(', ') || 'none'}.`);
      const scan = await scanSourceRoots(boundPaths, {
        useExcludes: excludeDirs.length > 0 || excludeFiles.length > 0,
        excludeDirectories: excludeDirs,
        excludeFileNames: excludeFiles,
        computeHashes: true,
        onProgress: (files, bytes, folder) => emitProgress('scanning', 25,
          `Scanned ${files.toLocaleString()} files · ${formatBytes(bytes)} read · ${folder}`, runWarnings, group.name),
      });
      if (scan.excludedDirCount > 0 || scan.excludedFileCount > 0) {
        const message = `Exclusions applied for "${group.name}": omitted ${scan.excludedDirCount} folder tree(s), including their contents, and ${scan.excludedFileCount} individual file/link entries. Selected ${scan.fileCount.toLocaleString()} files. Samples: ${[...scan.excludedSampleDirs, ...(scan.excludedSampleFiles ?? [])].slice(0, 12).join(', ')}.`;
        runWarnings.push(message);
        logger.log('WARN', message);
      }
      const coverage: BackupCoverage = {
        scannedAt: new Date().toISOString(),
        ...selection,
        sourceFileCount: scan.fileCount,
        sourceDirectoryCount: scan.directoryCount,
        sourceSymlinkCount: scan.symlinkCount,
        sourceBytes: scan.totalBytes,
        excludedDirectoryCount: scan.excludedDirCount,
        excludedFileCount: scan.excludedFileCount,
        excludedDirectorySamples: scan.excludedSampleDirs,
        excludedFileSamples: scan.excludedSampleFiles ?? [],
        unreadableCount: scan.unreadable.length,
      };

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

      // Differential mode resolution: compare against the latest verified Full baseline for this group+format
      let actualBackupMode: BackupMode = 'full';
      let baseSnapshot: SnapshotRecord | null = null;
      let diffResult: ComputedDifferential | null = null;

      if (requestedMode === 'differential' && effectiveFormat !== 'restic') {
        const usableBase = await findUsableFullBaseline(
          catalog,
          config,
          group.id,
          effectiveFormat,
          modePlan.intervalDays
        );
        if (!usableBase) {
          logger.log(
            'INFO',
            `Differential requested for "${group.name}" (${effectiveFormat}), but no recent Full baseline exists — creating a fresh Full baseline snapshot first.`
          );
        } else {
          diffResult = computeDifferentialTree(scan, usableBase.baseline);
          actualBackupMode = 'differential';
          baseSnapshot = usableBase.snapshot;
          logger.log(
            'INFO',
            `Differential computed for "${group.name}" against ${usableBase.snapshot.archiveFile}: ${diffResult.addedCount} added, ${diffResult.modifiedCount} modified, ${diffResult.deletedPaths.length} deleted (${formatBytes(diffResult.diffScan.totalBytes)} changed out of ${formatBytes(scan.totalBytes)}; ${diffResult.unchangedFileCount.toLocaleString()} unchanged skipped).`
          );
        }
      }

      const unchangedSinceLast = Boolean(
        latestSnap &&
          sameSelection && latestSnap.format === effectiveFormat &&
          latestSnap.contentSha256 === scan.contentSha256 &&
          latestSnap.copies.some((c) => c.status === 'synced')
      );

      if (dryRun) {
        dryRunPreviews.push({
          selection,
          sourceGroupId: group.id,
          sourceGroupName: group.name,
          sourcePaths: boundPaths,
          effectiveFormat,
          backupMode: actualBackupMode,
          baseArchiveFile: baseSnapshot?.archiveFile,
          diffChangedFiles: diffResult ? diffResult.addedCount + diffResult.modifiedCount : undefined,
          diffDeletedFiles: diffResult ? diffResult.deletedPaths.length : undefined,
          diffBytes: diffResult ? diffResult.diffScan.totalBytes : undefined,
          fileCount: scan.fileCount,
          directoryCount: scan.directoryCount,
          symlinkCount: scan.symlinkCount,
          totalBytes: scan.totalBytes,
          excludedDirCount: scan.excludedDirCount,
          excludedFileCount: scan.excludedFileCount,
          excludedSampleDirs: scan.excludedSampleDirs,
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

      if (
        actualBackupMode === 'differential' &&
        diffResult &&
        diffResult.addedCount === 0 &&
        diffResult.modifiedCount === 0 &&
        diffResult.deletedPaths.length === 0 &&
        !options.force
      ) {
        logger.log('INFO', `Source group "${group.name}" has 0 changes since Full baseline (${baseSnapshot?.archiveFile}) — skipped.`);
        continue;
      }

      if (config.profile.skipIfUnchanged && !options.force && allAttachedHaveLatest) {
        logger.log('INFO', `Source group "${group.name}" unchanged since last verified snapshot (${scan.contentSha256.slice(0, 12)}) — skipped.`);
        continue;
      }

      const retentionByDestId = new Map(
        resolvedDests.map(({ dest }) => [dest.id, resolveEffectiveRetention(dest, group, activeSchedule).policy])
      );

      if (effectiveFormat === 'plain-copy') {
        const plainScanToCopy = actualBackupMode === 'differential' && diffResult ? diffResult.diffScan : scan;
        const { snapshot, pendingApprovals } = await copyPlainSnapshot({
          config,
          group,
          roots: boundPaths,
          targets: resolvedDests.map((d) => d.resolved),
          scan: plainScanToCopy,
          coverage,
          runId,
          warnings: runWarnings,
          retentionByDestId,
          onPruned: (destId, prunedStems, bytesFreed, policySummary) => {
            catalog.markPrunedCopiesInCatalog(destId, prunedStems, 'pruned', `Pruned by ${policySummary}`);
            logger.log(
              'INFO',
              `Retention (${policySummary}) pruned ${prunedStems.length} old plain-copy snapshot(s) (${formatBytes(bytesFreed)} freed).`
            );
          },
          diffContext:
            actualBackupMode === 'differential' && diffResult && baseSnapshot
              ? {
                  baseSnapshotId: baseSnapshot.id,
                  baseArchiveFile: baseSnapshot.archiveFile,
                  addedCount: diffResult.addedCount,
                  modifiedCount: diffResult.modifiedCount,
                  deletedPaths: diffResult.deletedPaths,
                  fullContentSha256: scan.contentSha256,
                }
              : undefined,
          onProgress: (message) => emitProgress('distributing', 80, message, runWarnings, group.name),
        });
        createdApprovals.push(...pendingApprovals);
        if (runWarnings.length && snapshot.status === 'success') snapshot.status = 'warning';
        const missing = groupDestinations.filter(dest => dest.required &&
          !snapshot.copies.some(copy => copy.destinationId === dest.id && copy.status === 'synced') &&
          !pendingApprovals.some(ap => ap.destinationId === dest.id));
        if (missing.length) snapshot.status = 'partial';
        if (snapshot.copies.some(copy => copy.status === 'synced')) {
          catalog.insertSnapshot(snapshot);
          createdSnapshots.push(snapshot);
          if (actualBackupMode === 'full') {
            await saveFullBaselineIndex(
              {
                snapshotId: snapshot.id,
                archiveFile: snapshot.archiveFile,
                sourceGroupId: group.id,
                machineId: config.machine.machineId,
                format: 'plain-copy',
                createdAt: snapshot.createdAt,
                contentSha256: scan.contentSha256,
                fileCount: scan.fileCount,
                totalBytes: scan.totalBytes,
              },
              scan.items,
              config.machine.stagingPath
            ).catch(() => {});
          }
        }
        if (missing.length) throw new Error('Required plain copy failed: ' + missing.map(dest => dest.name).join(', ') + '. ' + runWarnings.join(' '));
        continue;
      }

      // Validate cloud-sync format guardrails against actual Git repo presence
      for (const { dest, formatForDest } of resolvedDests) {
        assertFormatAllowedForDestination(formatForDest, dest.type, scan.gitRepoRelPaths.length > 0);
      }

      // Build archive ONCE in private staging (Archive-Once Fan-Out-Many).
      // Use compact staging directory names to preserve Windows MAX_PATH headroom during verification.
      const primaryFormat = effectiveFormat || config.profile.defaultFormat;
      const workDir = path.join(dirs.stagingDir, `w-${crypto.randomBytes(4).toString('hex')}`);
      await fsp.mkdir(workDir, { recursive: true });

      // Prepare effective items to pack: full scan OR differential items + encrypted `.backups-pro-diff.json` metadata
      let packScan = scan;
      if (actualBackupMode === 'differential' && diffResult && baseSnapshot) {
        const diffMetaPath = path.join(workDir, DIFF_META_FILENAME);
        const diffMetaPayload: DiffArchiveMetadata = {
          schemaVersion: 1,
          backupMode: 'differential',
          baseSnapshotId: baseSnapshot.id,
          baseArchiveFile: baseSnapshot.archiveFile,
          sourceGroupId: group.id,
          sourceGroupName: group.name,
          createdAt: new Date().toISOString(),
          addedCount: diffResult.addedCount,
          modifiedCount: diffResult.modifiedCount,
          deletedPaths: diffResult.deletedPaths,
        };
        await writeFileAtomic(diffMetaPath, `${JSON.stringify(diffMetaPayload, null, 2)}\n`);
        const metaStat = await fsp.stat(diffMetaPath);
        const metaSha = await sha256File(diffMetaPath);
        packScan = buildTreeScanFromItems(
          [
            ...diffResult.diffScan.items,
            {
              rootIndex: 0,
              relPath: DIFF_META_FILENAME,
              absPath: diffMetaPath,
              kind: 'file',
              size: metaStat.size,
              mode: 0o644,
              mtimeMs: metaStat.mtimeMs,
              sha256: metaSha,
            },
          ],
          diffResult.diffScan
        );
      }

      // Check available staging disk space (especially critical on low-space C: SSDs!)
      const lastFullVerify = catalog.getLastFullVerificationDate(group.id);
      const daysSinceFullVerify = lastFullVerify
        ? (Date.now() - new Date(lastFullVerify).getTime()) / (86400 * 1000)
        : Infinity;
      const shouldDoFullExtractVerify =
        actualBackupMode === 'differential' ||
        group.backupPreset === 'thorough' ||
        config.profile.verificationMode === 'paranoid' ||
        daysSinceFullVerify >= (config.profile.fullVerifyIntervalDays || 7);

      let freeStaging = await getAvailableDiskBytes(dirs.stagingDir);
      const isSevenZip = primaryFormat === '7z-bbx' || primaryFormat === '7z-aes256';
      const neededFactor = isSevenZip || shouldDoFullExtractVerify ? 2.1 : 2;
      const neededBytes = Math.ceil(packScan.totalBytes * neededFactor);
      if (resolvedDests.some(d => d.formatForDest !== 'restic') && freeStaging !== null && freeStaging < neededBytes) {
        // If staging lives on the same drive/volume as an attached destination that already holds
        // excess backups strictly beyond retention, safely pre-prune ONLY excess backups first!
        const stagingRoot = path.parse(path.resolve(dirs.stagingDir)).root.toLowerCase();
        for (const { dest, resolved } of resolvedDests) {
          if (!resolved.available || !resolved.targetDir) continue;
          if (path.parse(path.resolve(resolved.targetDir)).root.toLowerCase() !== stagingRoot) continue;
          const effPolicy = retentionByDestId.get(dest.id) ?? dest.retention;
          if (effPolicy.mode === 'forever') continue;
          const prePrune = await applyRetentionInDirectory(resolved.targetDir, effPolicy).catch(() => null);
          if (prePrune && prePrune.prunedStems.length > 0) {
            const summary = formatRetentionPolicy(effPolicy);
            catalog.markPrunedCopiesInCatalog(dest.id, prePrune.prunedStems, 'pruned', `Pre-pruned by ${summary}`);
            logger.log(
              'INFO',
              `Pre-pruned ${prePrune.prunedStems.length} excess snapshot(s) on ${dest.name} (${formatBytes(prePrune.bytesFreed)} freed) before staging.`
            );
          }
        }
        freeStaging = await getAvailableDiskBytes(dirs.stagingDir);
      }
      if (resolvedDests.some(d => d.formatForDest !== 'restic') && freeStaging !== null && freeStaging < neededBytes) {
        await removeDirForceWindowsSafe(workDir).catch(() => {});
        throw new Error(
          `Insufficient free space on staging disk (${formatBytes(freeStaging)} free, ~${formatBytes(neededBytes)} needed for "${group.name}"). Lower retention limits on drives sharing this volume, apply retention in Destinations, or choose a larger staging drive.`
        );
      }

      const originVol = await resolveOriginVolumeInfo(boundPaths[0]!, mountedVolumes);
      const stamp = buildArchiveTimestamp(true);
      const modeSuffix = actualBackupMode === 'differential' ? '_diff' : '';
      const archiveBaseName = `bb_${sanitizeSlug(config.machine.machineName, 'machine', 24)}_${sanitizeSlug(group.name, 'group', 24)}_${stamp}${modeSuffix}`;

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
          await emitProgress(
            'archiving',
            45,
            actualBackupMode === 'differential'
              ? `Archiving differential (${packScan.fileCount.toLocaleString()} changed file(s), ${formatBytes(packScan.totalBytes)}) · ${group.name} (${primaryFormat})...`
              : `Archiving & encrypting ${group.name} (${primaryFormat})...`,
            runWarnings,
            group.name
          );
          const created = await createEncryptedArchive({
            format: primaryFormat === 'restic' ? 'tar-zst-bbx' : primaryFormat,
            items: packScan.items,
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
          let archivePendingApprovalFiles: LiveChangedFileDetail[] = [];
          let archivePendingApprovalReason = '';
          let verifiedArchiveContentSha = packScan.contentSha256;

          if (shouldDoFullExtractVerify) {
            const available = await getAvailableDiskBytes(dirs.stagingDir);
            const extractionBytes = isSevenZip ? packScan.totalBytes : 2 * packScan.totalBytes;
            const needed = extractionBytes + (primaryFormat === '7z-aes256' ? 0 : created.archiveBytes);
            if (available !== null && available < needed) throw new Error(`Verification needs ${formatBytes(needed)} of free staging space; ${formatBytes(available)} available. Choose a larger staging drive.`);
            const restoreDir = path.join(workDir, 'v');
            const skippedExtractedSymlinks = new Map<string, string>();
            await emitProgress('verifying', 65, 'Extracting a temporary copy for verification', runWarnings, group.name);
            await extractEncryptedArchive({
              archivePath: created.primaryArchivePath,
              destDir: restoreDir,
              onProgress: percent => emitProgress('verifying', 65, `7-Zip verification extraction · ${percent}%`, runWarnings, group.name),
              onSkippedSymlink: (info) => skippedExtractedSymlinks.set(info.path, info.linkTarget),
              passphrase,
              workDir: path.join(workDir, 'vw'),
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
            if (restoredScan.contentSha256 !== packScan.contentSha256) {
              const stagedSkippedSymlinks = new Map((created.skippedSymlinks ?? []).map((s) => [s.relPath, s]));
              const restoredByPath = new Map(restoredScan.items.map(item => [item.relPath, item]));
              let missing = 0, unexplainedChanged = 0;
              const liveChangedFiles: LiveChangedFileDetail[] = [];
              const sevenZipSkippedSymlinks: string[] = [];
              const examples: string[] = [];
              for (const item of packScan.items) {
                const copy = restoredByPath.get(item.relPath);
                restoredByPath.delete(item.relPath);
                if (item.kind === 'symlink') {
                  if (!copy && stagedSkippedSymlinks.has(item.relPath)) {
                    // Staging filesystem (e.g. exFAT) could not materialize this symlink before 7-Zip packed it.
                    sevenZipSkippedSymlinks.push(item.relPath);
                    continue;
                  }
                  if (!copy) {
                    const archivedTarget = skippedExtractedSymlinks.get(item.relPath);
                    if (
                      archivedTarget !== undefined &&
                      normalizeSymlinkTarget(archivedTarget) === normalizeSymlinkTarget(item.linkTarget ?? '')
                    ) {
                      continue;
                    }
                  }
                  if (isSevenZip && process.platform === 'win32' && (!copy || copy.kind === 'dir')) {
                    // On Windows, 7-Zip stores NTFS directory junctions as empty directories (Attributes=DL)
                    // or skips creating symlinks without Administrator elevation.
                    sevenZipSkippedSymlinks.push(item.relPath);
                    continue;
                  }
                }
                if (!copy) {
                  missing++;
                  if (examples.length < 8) examples.push('Missing: ' + item.relPath);
                } else if (
                  copy.kind !== item.kind ||
                  copy.sha256 !== item.sha256 ||
                  (item.kind === 'symlink' &&
                    normalizeSymlinkTarget(copy.linkTarget ?? '') !== normalizeSymlinkTarget(item.linkTarget ?? ''))
                ) {
                  if (item.kind === 'file' && copy.kind === 'file') {
                    const liveSha = await sha256File(toLongPath(item.absPath)).catch(() => null);
                    // Only treat as clean live update if the archived copy matches the exact current live disk SHA-256!
                    if (liveSha && liveSha !== item.sha256 && copy.sha256 === liveSha) {
                      liveChangedFiles.push({
                        relPath: item.relPath,
                        absPath: item.absPath,
                        scanSha256: item.sha256 ?? '',
                        copiedSha256: copy.sha256 ?? '',
                        liveSha256: liveSha,
                      });
                      if (examples.length < 8) {
                        examples.push(`Changed (matched current live disk): ${item.relPath}`);
                      }
                      continue;
                    }
                  }
                  unexplainedChanged++;
                  if (examples.length < 8) {
                    examples.push(`Changed: ${item.relPath}`);
                  }
                }
              }
              for (const name of restoredByPath.keys()) { if (examples.length >= 8) break; examples.push('Extra: ' + name); }
              const onlyLiveChanges =
                missing === 0 &&
                unexplainedChanged === 0 &&
                restoredByPath.size === 0 &&
                liveChangedFiles.length > 0;

              if (onlyLiveChanges) {
                const policy = config.profile.liveChangePolicy ?? 'ask-approval';
                const maxLive = Math.max(0, config.profile.maxLiveChangedFiles ?? 25);
                const samplePaths = liveChangedFiles.slice(0, 4).map((f) => f.relPath).join(', ');
                verifiedArchiveContentSha = restoredScan.contentSha256;
                if (policy === 'reconcile' && liveChangedFiles.length <= maxLive) {
                  const msg = `Archive captured ${liveChangedFiles.length} file(s) modified live during backup matching current disk SHA-256 (${samplePaths}).`;
                  runWarnings.push(msg);
                  logger.log('WARN', msg);
                } else if (policy === 'ask-approval' || (policy === 'reconcile' && liveChangedFiles.length > maxLive)) {
                  archivePendingApprovalFiles = liveChangedFiles;
                  archivePendingApprovalReason =
                    policy === 'reconcile'
                      ? `${liveChangedFiles.length} file(s) changed live during backup — exceeds your auto-reconcile limit of ${maxLive}. Restored files match current live disk SHA-256 with zero corruption.`
                      : `${liveChangedFiles.length} file(s) changed live during backup (${samplePaths}). Restored files match current live disk SHA-256 with zero corruption — approve to upload/deliver without re-packing.`;
                } else {
                  logger.log('ERROR', `Restored tree differs (strict live-change policy): ${liveChangedFiles.length} live-changed file(s). ${examples.join(' | ')}`);
                  throw new Error(
                    `Archive verification failed for "${group.name}" (strict live-change policy): ${liveChangedFiles.length} file(s) changed live while packing. Examples: ${examples.slice(0, 4).join('; ')}. Nothing was uploaded.`
                  );
                }
              } else if (missing > 0 || unexplainedChanged > 0 || restoredByPath.size > 0) {
                const ideHint = liveChangedFiles.length > 0
                  ? ` ${liveChangedFiles.length} file(s) also changed on disk while the backup ran (open IDE, build watcher, or GitHub Desktop).`
                  : '';
                logger.log('ERROR', `Restored tree differs: ${missing} missing, ${unexplainedChanged + liveChangedFiles.length} changed (${liveChangedFiles.length} live-matched), ${restoredByPath.size} extra entries. ${examples.join(' | ')}`);
                throw new Error(
                  `Archive verification failed for "${group.name}": ${missing} missing, ${unexplainedChanged + liveChangedFiles.length} changed, ${restoredByPath.size} extra (${restoredScan.fileCount} vs ${packScan.fileCount} files).${ideHint} Examples: ${examples.slice(0, 4).join('; ')}. Nothing was uploaded.`
                );
              }
              if (sevenZipSkippedSymlinks.length > 0) {
                verifiedArchiveContentSha = restoredScan.contentSha256;
                const sample = sevenZipSkippedSymlinks.slice(0, 3).join(', ');
                const msg = `7-Zip / staging drive (${dirs.stagingDir}) could not preserve ${sevenZipSkippedSymlinks.length} symlink/junction(s) (${sample}); all ${packScan.fileCount.toLocaleString()} regular files passed 100% SHA-256 verification. (Tip: Native AEAD .tar.zst.bbx preserves symlinks even when staging is on an exFAT drive.)`;
                runWarnings.push(msg);
                logger.log('WARN', msg);
              }
              if (skippedExtractedSymlinks.size > 0) {
                logger.log(
                  'INFO',
                  `Verified ${skippedExtractedSymlinks.size} symlink header(s) directly from decrypted archive stream (local staging filesystem denied materializing them).`,
                );
              }
            }
            if (actualBackupMode === 'full' && config.profile.requireGitFsck && scan.gitRepoRelPaths.length > 0) {
              if (!gitBin) {
                throw new Error('Git is required to verify repository history (`requireGitFsck=true`).');
              }
              await emitProgress('verifying', 75, `Checking Git integrity in ${scan.gitRepoRelPaths.length} restored repositories`, runWarnings, group.name);
              const restoreFsck = await runGitFsckTree(restoreDir, scan.gitRepoRelPaths, gitBin, {
                onRepoProgress: (idx, total, rel) =>
                  emitProgress('verifying', 75, `Checking Git integrity (${idx}/${total}): ${rel}`, runWarnings, group.name),
              });
              const externalWorktrees = Object.entries(restoreFsck).filter(([, r]) => r.externalWorktreeTarget);
              if (externalWorktrees.length > 0) {
                const msg = `Skipped git fsck on ${externalWorktrees.length} external worktree/submodule pointer(s): ${externalWorktrees.map(([rel]) => rel).join(', ')}`;
                runWarnings.push(msg);
                logger.log('WARN', msg);
              }
              const damagedRepos = Object.entries(restoreFsck).filter(([, r]) => r.code !== 0);
              if (damagedRepos.length > 0) {
                // Map each restored relPath accurately back to its true live source directory (even with multiple bound roots)
                const resolveLiveRepo = (rel: string): { baseDir: string; subRel: string } => {
                  if (boundPaths.length === 1) return { baseDir: boundPaths[0]!, subRel: rel };
                  for (let rIdx = 0; rIdx < scan.rootPrefixes.length; rIdx++) {
                    const prefix = scan.rootPrefixes[rIdx]!;
                    if (rel === prefix) return { baseDir: boundPaths[rIdx]!, subRel: '.' };
                    if (rel.startsWith(`${prefix}/`)) {
                      return { baseDir: boundPaths[rIdx]!, subRel: rel.slice(prefix.length + 1) };
                    }
                  }
                  return { baseDir: boundPaths[0]!, subRel: rel };
                };

                let allAlreadyDamaged = true;
                const failureSummaries: string[] = [];
                for (const [rel, restoredRes] of damagedRepos) {
                  const { baseDir, subRel } = resolveLiveRepo(rel);
                  const srcCheckMap = await runGitFsckTree(baseDir, [subRel], gitBin);
                  const srcRes = srcCheckMap[subRel];
                  const firstDetail = (restoredRes.output || 'unknown error').split(/\r?\n/).find((l) => l.trim()) ?? 'unknown error';
                  logger.log('ERROR', `git fsck failure in repo "${rel}"`, {
                    repo: rel,
                    restoredExitCode: restoredRes.code,
                    restoredTimedOut: restoredRes.timedOut,
                    restoredDurationMs: restoredRes.durationMs,
                    restoredOutput: restoredRes.output.slice(0, 1500),
                    liveSourceExitCode: srcRes?.code,
                    liveSourceOutput: srcRes?.output?.slice(0, 500),
                  });
                  if (!srcRes || srcRes.code === 0) {
                    allAlreadyDamaged = false;
                    const reason = restoredRes.timedOut
                      ? `timed out after ${Math.round(restoredRes.durationMs / 1000)}s`
                      : firstDetail.slice(0, 180);
                    failureSummaries.push(`${rel} (${reason})`);
                  }
                }
                if (!allAlreadyDamaged) {
                  throw new Error(
                    `git fsck failed on ${failureSummaries.length} restored repo(s) in "${group.name}": ${failureSummaries.slice(0, 5).join('; ')}. Check the run log for full git fsck diagnostics. Nothing was uploaded.`
                  );
                }
                gitFsckState = 'source-already-damaged';
                const repoList = damagedRepos.map(([rel]) => rel).slice(0, 5).join(', ');
                const msg = `Pre-existing Git repo damage detected in source (${repoList}) — restored copy matches source byte-for-byte.`;
                runWarnings.push(msg);
                logger.log('WARN', msg);
              } else {
                gitFsckState = 'passed';
              }
            }
            await removeDirForceWindowsSafe(restoreDir).catch(() => {});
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
            backupMode: actualBackupMode,
            baseSnapshotId: baseSnapshot?.id,
            baseArchiveFile: baseSnapshot?.archiveFile,
            changedFileCount: diffResult ? diffResult.addedCount + diffResult.modifiedCount : undefined,
            deletedFileCount: diffResult ? diffResult.deletedPaths.length : undefined,
            encryption: created.encryptionLabel,
            keyId: (created.keyIdHex || keyIdHex).slice(0, 8),
            fileCount: packScan.fileCount,
            directoryCount: packScan.directoryCount,
            symlinkCount: packScan.symlinkCount,
            totalBytes: packScan.totalBytes,
            contentSha256: verifiedArchiveContentSha,
            fileSha256: packScan.fileSha256,
            gitRepoCount: scan.gitRepoRelPaths.length,
            gitFsck: gitFsckState,
            unreadableCount: scan.unreadable.length,
            verification: verificationKind,
          };
          await writeFileAtomic(manifestPath, `${JSON.stringify(safeManifest, null, 2)}\n`);

          if (archivePendingApprovalFiles.length > 0) {
            const approvalId = `appr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
            const stagedDir = path.join(dirs.pendingApprovalsDir, `staged-${approvalId}`);
            await fsp.mkdir(stagedDir, { recursive: true });
            const savedParts: string[] = [];
            for (const partPath of created.outputFiles) {
              const res = await copyVerifiedToDestination(partPath, stagedDir, path.basename(partPath));
              savedParts.push(res.finalPath);
            }
            const savedManifest = await copyVerifiedToDestination(manifestPath, stagedDir, manifestName);
            const destNames = archiveTargets.map((t) => t.dest.name).join(', ') || 'Configured destinations';
            const approval: PendingApprovalRecord = {
              id: approvalId,
              createdAt: safeManifest.createdAt,
              kind: 'encrypted-archive',
              runId,
              sourceGroupId: group.id,
              sourceGroupName: group.name,
              destinationName: destNames,
              stagedArchiveDir: stagedDir,
              archiveFiles: savedParts,
              manifestFile: savedManifest.finalPath,
              destinationIds: archiveTargets.map((t) => t.dest.id),
              totalFiles: scan.fileCount,
              totalBytes: scan.totalBytes,
              skippedSymlinkCount: 0,
              reason: archivePendingApprovalReason,
              liveChangedFiles: archivePendingApprovalFiles,
              snapshot: {
                coverage,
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
                contentSha256: verifiedArchiveContentSha,
                fileCount: scan.fileCount,
                directoryCount: scan.directoryCount,
                symlinkCount: scan.symlinkCount,
                totalBytes: scan.totalBytes,
                gitRepoCount: scan.gitRepoRelPaths.length,
                gitFsck: gitFsckState,
                verification: verificationKind,
                status: 'warning',
                copies: [],
              },
            };
            await savePendingApproval(approval, config.machine.stagingPath);
            createdApprovals.push(approval);
            const msg = `Awaiting approval for "${group.name}": ${archivePendingApprovalFiles.length} live-changed file(s) matched current disk SHA-256 (0 corruption). Open Dashboard → Pending Approvals to deliver or clear staging.`;
            runWarnings.push(msg);
            logger.log('WARN', msg);
            continue;
          }

          // Distribute verified archive to all archive destinations
          await emitProgress('distributing', 80, `Delivering ${primaryLeaf} to ${archiveTargets.length} destination(s)...`, runWarnings, group.name);
          let syncedCount = 0;

          for (const { dest, resolved } of archiveTargets) {
            const copyId = `${snapId}:${dest.id}`;
            if (!resolved.available || !resolved.targetDir || !resolved.backupRoot) {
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

              // Apply effective retention (Job -> Group -> Destination) ONLY after new verified snapshot is delivered!
              const effPolicy = retentionByDestId.get(dest.id) ?? dest.retention;
              const retentionRes = await applyRetentionInDirectory(resolved.targetDir, effPolicy);
              if (retentionRes.prunedStems.length > 0) {
                const summary = formatRetentionPolicy(effPolicy);
                catalog.markPrunedCopiesInCatalog(dest.id, retentionRes.prunedStems, 'pruned', `Pruned by ${summary}`);
                logger.log(
                  'INFO',
                  `Retention (${summary}) pruned ${retentionRes.prunedStems.length} old snapshot(s) on ${dest.name} (${formatBytes(retentionRes.bytesFreed)} freed).`
                );
              }

              // Write Encrypted Config Vault (Channel A) + conflict-free _fleet heartbeat
              if (config.profile.configSync.syncToDestinations) {
                await syncConfigToDestinationVault(resolved.backupRoot, config, passphrase).catch(() => {});
              }

              // Index other machines' manifests on this shared cloud/external drive
              await indexRemoteMachineManifests(
                resolved.backupRoot,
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

          // If ANY archive target failed or was offline, preserve a resumable pending-delivery checkpoint
          // so the user can resume copying the already-verified archive WITHOUT re-scanning or re-encrypting!
          const pendingDestIds = copies
            .filter((c) => c.status === 'failed' || c.status === 'offline-pending')
            .map((c) => c.destinationId);
          const completedDestIds = copies.filter((c) => c.status === 'synced').map((c) => c.destinationId);

          if (archiveTargets.length > 0 && pendingDestIds.length > 0) {
            const checkpointDir = path.join(dirs.pendingDeliveriesDir, snapId);
            await fsp.mkdir(checkpointDir, { recursive: true });
            const savedParts: string[] = [];
            for (const partPath of created.outputFiles) {
              const res = await copyVerifiedToDestination(partPath, checkpointDir, path.basename(partPath)).catch(() => null);
              if (res) savedParts.push(res.finalPath);
            }
            const savedManifest = await copyVerifiedToDestination(manifestPath, checkpointDir, manifestName).catch(() => null);
            if (savedParts.length === created.outputFiles.length && savedManifest) {
              const checkpoint: PendingDeliveryCheckpoint = {
                id: snapId,
                snapshotId: snapId,
                runId,
                createdAt: safeManifest.createdAt,
                sourceGroupId: group.id,
                sourceGroupName: group.name,
                archiveFiles: savedParts,
                manifestFile: savedManifest.finalPath,
                pendingDestinationIds: pendingDestIds,
                completedDestinationIds: completedDestIds,
                snapshot: {
                  coverage,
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
                  status: syncedCount === 0 ? 'partial' : 'warning',
                  copies,
                },
              };
              await writeFileAtomic(
                path.join(dirs.pendingDeliveriesDir, `${snapId}.json`),
                `${JSON.stringify(checkpoint, null, 2)}\n`
              );
              runWarnings.push(
                `Verified archive preserved for resume (${pendingDestIds.length} destination(s) pending — click Resume Pending Delivery when target is ready).`
              );
            }
          }

          // If ZERO destinations succeeded, preserve verified encrypted archive in local outbox as well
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
            coverage,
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
            backupMode: actualBackupMode,
            baseSnapshotId: baseSnapshot?.id,
            baseArchiveFile: baseSnapshot?.archiveFile,
            changedFileCount: diffResult ? diffResult.addedCount + diffResult.modifiedCount : undefined,
            deletedFileCount: diffResult ? diffResult.deletedPaths.length : undefined,
            encryption: safeManifest.encryption,
            keyId: safeManifest.keyId,
            archiveFile: primaryLeaf,
            splitParts: safeManifest.splitParts,
            archiveBytes: created.archiveBytes,
            archiveSha256: created.archiveSha256,
            contentSha256: actualBackupMode === 'differential' ? scan.contentSha256 : verifiedArchiveContentSha,
            fileCount: actualBackupMode === 'differential' ? packScan.fileCount : scan.fileCount,
            directoryCount: actualBackupMode === 'differential' ? packScan.directoryCount : scan.directoryCount,
            symlinkCount: actualBackupMode === 'differential' ? packScan.symlinkCount : scan.symlinkCount,
            totalBytes: actualBackupMode === 'differential' ? packScan.totalBytes : scan.totalBytes,
            gitRepoCount: scan.gitRepoRelPaths.length,
            gitFsck: gitFsckState,
            verification: verificationKind,
            status: snapStatus,
            copies,
          };
          catalog.insertSnapshot(snap);
          createdSnapshots.push(snap);
          if (actualBackupMode === 'full' && syncedCount > 0) {
            await saveFullBaselineIndex(
              {
                snapshotId: snap.id,
                archiveFile: snap.archiveFile,
                sourceGroupId: group.id,
                machineId: config.machine.machineId,
                format: snap.format,
                createdAt: snap.createdAt,
                contentSha256: scan.contentSha256,
                fileCount: scan.fileCount,
                totalBytes: scan.totalBytes,
              },
              scan.items,
              config.machine.stagingPath
            ).catch(() => {});
          }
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
            allowRestic: config.profile.toolSecurity?.allowRestic,
          });
          const storedAt = new Date().toISOString();
          const recordId = crypto.randomUUID();
          const snap: SnapshotRecord = {
            coverage,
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
        await removeDirForceWindowsSafe(workDir).catch(() => {});
      }
    }

    if (dryRun) {
      runRecord.status = 'success';
      runRecord.finishedAt = new Date().toISOString();
      runRecord.summary = `Dry run completed for ${dryRunPreviews.length} source group(s).`;
      await emitProgress('done', 100, runRecord.summary, runWarnings);
      return { run: runRecord, snapshots: [], dryRunPreviews };
    }

    // Write conflict-free Fleet Heartbeats (including per-machine OS schedules) + optional Private Config Git Repo encrypt-on-push
    await emitProgress('config-sync', 92, 'Updating fleet heartbeats and encrypted config vault...', runWarnings);
    const externalSchedules = await inspectExternalSchedules().catch(() => []);
    const localFleet = buildLocalFleetStatus(config, catalog, keyIdHex, externalSchedules);
    catalog.upsertFleetStatus(localFleet);

    for (const dest of config.profile.destinations.filter((d) => heartbeatDestinations.has(d.id))) {
      const target = await resolveDestinationTarget(dest, config, 'fleet', mountedVolumes);
      if (target.available && target.backupRoot) {
        await writeFleetHeartbeatToDestination(target.backupRoot, localFleet, {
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
    const totalPendingChanged = createdApprovals.reduce((sum, a) => sum + a.liveChangedFiles.length, 0);
    const summary =
      finalStatus === 'unchanged'
        ? 'All source groups are already up to date (no changes detected).'
        : createdApprovals.length > 0 && createdSnapshots.length === 0
          ? `Approval needed for ${createdApprovals.length} backup(s) (${totalPendingChanged} live-changed file(s)). Open Dashboard → Pending Approvals to publish or clear staging.`
          : `Backed up ${createdSnapshots.length} group(s) (${formatBytes(totalSize)}) → ${syncedDestNames.join(', ') || 'Outbox'}${createdApprovals.length > 0 ? ` (+ ${createdApprovals.length} awaiting approval)` : ''}.`;

    runRecord.status = finalStatus;
    runRecord.finishedAt = new Date().toISOString();
    runRecord.summary = summary;
    runRecord.warnings = runWarnings;
    catalog.upsertRun(runRecord);
    logger.log('INFO', summary);

    await emitProgress('done', 100, summary, runWarnings);

    if (!options.shouldSuppressOsToast?.()) {
      await dispatchBackupAlerts({
        settings: config.profile.notifications,
        severity: finalStatus === 'warning' ? 'warning' : 'success',
        machineName: config.machine.machineName,
        title:
          createdApprovals.length > 0
            ? 'Backups Pro — Approval Needed'
            : finalStatus === 'warning'
              ? 'Backups Pro — Complete (With Warnings)'
              : 'Backups Pro — Backup Complete ✓',
        body: finalStatus === 'warning' ? `${summary}${createdApprovals.length === 0 && runWarnings[0] ? ` (${runWarnings[0]})` : ''}` : summary,
        logPath: logger.logPath,
      });
    }

    return { run: runRecord, snapshots: createdSnapshots, pendingApprovals: createdApprovals };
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
      if (!options.shouldSuppressOsToast?.()) {
        await dispatchBackupAlerts({
          settings: config.profile.notifications,
          severity: 'error',
          machineName: config.machine.machineName,
          title: 'Backups Pro — Backup Failed',
          body: errMsg,
          logPath: logger.logPath,
        });
      }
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

export async function listPendingDeliveries(): Promise<PendingDeliveryCheckpoint[]> {
  const dirs = resolveAppDirectories();
  if (!fs.existsSync(dirs.pendingDeliveriesDir)) return [];
  const out: PendingDeliveryCheckpoint[] = [];
  for (const name of await fsp.readdir(dirs.pendingDeliveriesDir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(
        await fsp.readFile(path.join(dirs.pendingDeliveriesDir, name), 'utf8')
      ) as PendingDeliveryCheckpoint;
      if (parsed.id && parsed.archiveFiles.every((f) => fs.existsSync(f))) {
        out.push(parsed);
      }
    } catch {
      // ignore corrupted checkpoint metadata
    }
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function discardPendingDelivery(checkpointId: string): Promise<void> {
  const dirs = resolveAppDirectories();
  const safeId = path.basename(checkpointId);
  await fsp.rm(path.join(dirs.pendingDeliveriesDir, `${safeId}.json`), { force: true }).catch(() => {});
  await fsp.rm(path.join(dirs.pendingDeliveriesDir, safeId), { recursive: true, force: true }).catch(() => {});
}

/**
 * Resumes copying an already-verified encrypted archive to remaining pending/failed destinations
 * without re-scanning, re-compressing, or re-verifying from scratch.
 */
export async function resumePendingDelivery(checkpointId?: string): Promise<{
  resumed: number;
  remaining: number;
  syncedDestinations: string[];
  warnings: string[];
}> {
  const pending = await listPendingDeliveries();
  const targets = checkpointId ? pending.filter((p) => p.id === checkpointId) : pending;
  if (targets.length === 0) {
    return { resumed: 0, remaining: 0, syncedDestinations: [], warnings: ['No pending deliveries found.'] };
  }

  const config = await loadAppConfig();
  const dirs = resolveAppDirectories(config.machine.stagingPath);
  const catalog = new BackupCatalog(dirs.catalogDbPath);
  const cred = await loadMasterPassphrase();
  const mountedVolumes = await listMountedVolumes();
  const syncedDestinations: string[] = [];
  const warnings: string[] = [];
  let resumed = 0;

  try {
    for (const cp of targets) {
      const stillPending: string[] = [];
      for (const destId of cp.pendingDestinationIds) {
        const dest = config.profile.destinations.find((d) => d.id === destId);
        if (!dest || !dest.enabled) continue;
        const resolved = await resolveDestinationTarget(dest, config, cp.sourceGroupName, mountedVolumes);
        if (!resolved.available || !resolved.targetDir || !resolved.backupRoot) {
          stillPending.push(destId);
          warnings.push(`${dest.name}: ${resolved.reasonIfUnavailable ?? 'still offline'}`);
          continue;
        }
        try {
          let verifiedSha = '';
          for (const partPath of cp.archiveFiles) {
            const res = await copyVerifiedToDestination(partPath, resolved.targetDir, path.basename(partPath));
            if (!verifiedSha) verifiedSha = res.sha256;
          }
          if (fs.existsSync(cp.manifestFile)) {
            await copyVerifiedToDestination(cp.manifestFile, resolved.targetDir, path.basename(cp.manifestFile));
          }
          await applyRetentionInDirectory(resolved.targetDir, dest.retention);
          if (cred && config.profile.configSync.syncToDestinations) {
            await syncConfigToDestinationVault(resolved.backupRoot, config, cred.passphrase).catch(() => {});
          }
          catalog.upsertDestinationCopy({
            id: `${cp.snapshotId}:${dest.id}`,
            snapshotId: cp.snapshotId,
            destinationId: dest.id,
            destinationName: dest.name,
            destinationType: dest.type,
            driveId: dest.driveId,
            mountPath: resolved.rootPath,
            relativePath: path.posix.join(
              sanitizeSlug(config.machine.machineName),
              sanitizeSlug(cp.sourceGroupName),
              path.basename(cp.archiveFiles[0]!)
            ),
            status: 'synced',
            verifiedSha256: verifiedSha,
            updatedAt: new Date().toISOString(),
          });
          syncedDestinations.push(dest.name);
          cp.completedDestinationIds.push(destId);
          resumed++;
        } catch (err) {
          stillPending.push(destId);
          warnings.push(`${dest.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (stillPending.length === 0) {
        await discardPendingDelivery(cp.id);
      } else {
        cp.pendingDestinationIds = stillPending;
        await writeFileAtomic(
          path.join(dirs.pendingDeliveriesDir, `${cp.id}.json`),
          `${JSON.stringify(cp, null, 2)}\n`
        );
      }
    }
    const remaining = (await listPendingDeliveries()).length;
    return { resumed, remaining, syncedDestinations, warnings };
  } finally {
    catalog.close();
  }
}

/**
 * Approves a pending live-change approval record:
 *  - Plain copy: re-copies & SHA-256 verifies ONLY the live-changed files inside `.bb-resume-*`,
 *    atomically publishes the folder, records the snapshot, and updates fleet status in seconds.
 *  - Encrypted archive: delivers the already-verified staged archive to configured destinations.
 */
export async function approvePendingApproval(
  approvalId: string,
  onProgress?: (message: string) => Promise<void>,
): Promise<{ ok: boolean; message: string; snapshot: SnapshotRecord; warnings: string[] }> {
  const config = await loadAppConfig();
  const dirs = resolveAppDirectories(config.machine.stagingPath);
  const approvals = await listPendingApprovals(config.machine.stagingPath);
  const approval = approvals.find((a) => a.id === approvalId);
  if (!approval) {
    throw new Error(`Pending approval "${approvalId}" not found.`);
  }

  const catalog = new BackupCatalog(dirs.catalogDbPath);
  const warnings: string[] = [];
  try {
    const live = await readLiveRunState(catalog);
    if (live.active) {
      throw new Error('Cannot approve while another backup job is actively running.');
    }

    if (approval.kind === 'plain-copy') {
      if (!approval.resumeDir || !approval.targetDir || !approval.folderName) {
        throw new Error('Pending plain-copy approval is missing resume folder details.');
      }
      if (!fs.existsSync(toLongPath(approval.resumeDir))) {
        throw new Error(
          `Staged folder "${approval.resumeDir}" is not reachable (plug in "${approval.destinationName}" or discard this approval).`,
        );
      }

      const rec = await reconcileLiveChangedFilesInDir(approval.resumeDir, approval.liveChangedFiles, onProgress);
      const destPath = path.join(approval.targetDir, approval.folderName);
      await onProgress?.(`Publishing verified backup folder to ${approval.destinationName}...`);
      await atomicMoveWithRetry(approval.resumeDir, destPath, 8);
      if (approval.destinationId) {
        const dest = config.profile.destinations.find((d) => d.id === approval.destinationId);
        const grp = config.profile.sourceGroups.find((g) => g.id === approval.sourceGroupId);
        if (dest) {
          const eff = resolveEffectiveRetention(dest, grp).policy;
          const retRes = await applyRetentionInDirectory(approval.targetDir, eff).catch(() => null);
          if (retRes && retRes.prunedStems.length > 0) {
            catalog.markPrunedCopiesInCatalog(dest.id, retRes.prunedStems, 'pruned', `Pruned by ${formatRetentionPolicy(eff)}`);
          }
        }
      }

      const nowIso = new Date().toISOString();
      const snapshot: SnapshotRecord = {
        ...approval.snapshot,
        createdAt: nowIso,
        status: 'warning',
        copies: approval.snapshot.copies.map((c) => ({
          ...c,
          status: 'synced',
          errorMessage: undefined,
          updatedAt: nowIso,
        })),
      };
      catalog.insertSnapshot(snapshot);
      const summary = `Approved & published "${approval.sourceGroupName}" to ${approval.destinationName} (re-verified ${rec.reconciled} live-changed file(s)${rec.deletedFromSource > 0 ? `, pruned ${rec.deletedFromSource} deleted` : ''}).`;
      warnings.push(summary);
      if (approval.skippedSymlinkCount > 0) {
        warnings.push(
          `Skipped ${approval.skippedSymlinkCount} filesystem-unsupported symlink(s) on ${approval.destinationName}.`,
        );
      }
      catalog.upsertRun({
        id: `approve-${Date.now()}`,
        startedAt: nowIso,
        finishedAt: nowIso,
        trigger: 'manual-gui',
        status: 'warning',
        machineId: config.machine.machineId,
        machineName: config.machine.machineName,
        sourceGroupIds: [approval.sourceGroupId],
        summary,
        warnings,
      });
      await deletePendingApproval(approval.id, config.machine.stagingPath);

      const extScheds = await inspectExternalSchedules().catch(() => []);
      const cred = await loadMasterPassphrase();
      const keyIdHex = cred ? computeKeyIdHex(cred.passphrase) : '';
      const localFleet = buildLocalFleetStatus(config, catalog, keyIdHex, extScheds);
      catalog.upsertFleetStatus(localFleet);
      if (cred && config.profile.configSync.gitRepo.enabled && config.profile.configSync.gitRepo.autoPushAfterBackup) {
        await pushConfigToPrivateGitRepo(config, cred.passphrase, localFleet).catch(() => {});
      }

      return { ok: true, message: summary, snapshot, warnings };
    }

    // Encrypted archive pending approval
    if (!approval.stagedArchiveDir || !approval.archiveFiles?.length || !approval.manifestFile) {
      throw new Error('Pending encrypted-archive approval is missing staged files.');
    }
    for (const f of [...approval.archiveFiles, approval.manifestFile]) {
      if (!fs.existsSync(f)) {
        throw new Error(`Staged archive file missing: ${path.basename(f)}. Discard this approval and re-run backup.`);
      }
    }

    const cred = await loadMasterPassphrase();
    const mountedVolumes = await listMountedVolumes();
    const destIds = approval.destinationIds ?? [];
    const copies: DestinationCopyRecord[] = [];
    const syncedNames: string[] = [];
    const pendingDestIds: string[] = [];

    for (const destId of destIds) {
      const dest = config.profile.destinations.find((d) => d.id === destId);
      if (!dest || !dest.enabled) continue;
      const resolved = await resolveDestinationTarget(dest, config, approval.sourceGroupName, mountedVolumes);
      if (!resolved.available || !resolved.targetDir || !resolved.backupRoot) {
        pendingDestIds.push(destId);
        warnings.push(`${dest.name}: ${resolved.reasonIfUnavailable ?? 'Offline'}`);
        copies.push({
          id: `${approval.snapshot.id}:${dest.id}`,
          snapshotId: approval.snapshot.id,
          destinationId: dest.id,
          destinationName: dest.name,
          destinationType: dest.type,
          driveId: dest.driveId,
          relativePath: '',
          status: 'offline-pending',
          errorMessage: resolved.reasonIfUnavailable,
          updatedAt: new Date().toISOString(),
        });
        continue;
      }
      try {
        await onProgress?.(`Delivering approved archive to ${dest.name}...`);
        let verifiedSha = '';
        for (const partPath of approval.archiveFiles) {
          const res = await copyVerifiedToDestination(partPath, resolved.targetDir, path.basename(partPath));
          if (!verifiedSha) verifiedSha = res.sha256;
        }
        await copyVerifiedToDestination(approval.manifestFile, resolved.targetDir, path.basename(approval.manifestFile));
        const grp = config.profile.sourceGroups.find((g) => g.id === approval.sourceGroupId);
        const effPolicy = resolveEffectiveRetention(dest, grp).policy;
        const retRes = await applyRetentionInDirectory(resolved.targetDir, effPolicy);
        if (retRes.prunedStems.length > 0) {
          catalog.markPrunedCopiesInCatalog(dest.id, retRes.prunedStems, 'pruned', `Pruned by ${formatRetentionPolicy(effPolicy)}`);
        }
        if (cred && config.profile.configSync.syncToDestinations) {
          await syncConfigToDestinationVault(resolved.backupRoot, config, cred.passphrase).catch(() => {});
        }
        syncedNames.push(dest.name);
        copies.push({
          id: `${approval.snapshot.id}:${dest.id}`,
          snapshotId: approval.snapshot.id,
          destinationId: dest.id,
          destinationName: dest.name,
          destinationType: dest.type,
          driveId: dest.driveId,
          mountPath: resolved.rootPath,
          relativePath: path.posix.join(
            sanitizeSlug(config.machine.machineName),
            sanitizeSlug(approval.sourceGroupName),
            path.basename(approval.archiveFiles[0]!),
          ),
          status: 'synced',
          verifiedSha256: verifiedSha,
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        pendingDestIds.push(destId);
        const errMsg = err instanceof Error ? err.message : String(err);
        warnings.push(`${dest.name}: ${errMsg}`);
        copies.push({
          id: `${approval.snapshot.id}:${dest.id}`,
          snapshotId: approval.snapshot.id,
          destinationId: dest.id,
          destinationName: dest.name,
          destinationType: dest.type,
          driveId: dest.driveId,
          relativePath: '',
          status: 'failed',
          errorMessage: errMsg,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const nowIso = new Date().toISOString();
    const snapshot: SnapshotRecord = {
      ...approval.snapshot,
      createdAt: nowIso,
      status: pendingDestIds.length > 0 ? 'partial' : 'warning',
      copies,
    };
    catalog.insertSnapshot(snapshot);

    if (pendingDestIds.length > 0) {
      const checkpointDir = path.join(dirs.pendingDeliveriesDir, snapshot.id);
      await fsp.mkdir(checkpointDir, { recursive: true });
      const savedParts: string[] = [];
      for (const partPath of approval.archiveFiles) {
        const res = await copyVerifiedToDestination(partPath, checkpointDir, path.basename(partPath));
        savedParts.push(res.finalPath);
      }
      const savedManifest = await copyVerifiedToDestination(
        approval.manifestFile,
        checkpointDir,
        path.basename(approval.manifestFile),
      );
      const cp: PendingDeliveryCheckpoint = {
        id: snapshot.id,
        snapshotId: snapshot.id,
        runId: approval.runId,
        createdAt: nowIso,
        sourceGroupId: approval.sourceGroupId,
        sourceGroupName: approval.sourceGroupName,
        archiveFiles: savedParts,
        manifestFile: savedManifest.finalPath,
        pendingDestinationIds: pendingDestIds,
        completedDestinationIds: copies.filter((c) => c.status === 'synced').map((c) => c.destinationId),
        snapshot,
      };
      await writeFileAtomic(path.join(dirs.pendingDeliveriesDir, `${snapshot.id}.json`), `${JSON.stringify(cp, null, 2)}\n`);
    }

    await removeDirForceWindowsSafe(approval.stagedArchiveDir).catch(() => {});
    await deletePendingApproval(approval.id, config.machine.stagingPath);

    const summary = `Approved & delivered "${approval.sourceGroupName}" → ${syncedNames.join(', ') || 'Pending delivery'}${pendingDestIds.length > 0 ? ` (${pendingDestIds.length} still pending)` : ''}.`;
    catalog.upsertRun({
      id: `approve-${Date.now()}`,
      startedAt: nowIso,
      finishedAt: nowIso,
      trigger: 'manual-gui',
      status: 'warning',
      machineId: config.machine.machineId,
      machineName: config.machine.machineName,
      sourceGroupIds: [approval.sourceGroupId],
      summary,
      warnings,
    });
    return { ok: true, message: summary, snapshot, warnings };
  } finally {
    catalog.close();
  }
}

export async function discardPendingApproval(
  approvalId: string,
  clearStaging = true,
): Promise<{ ok: boolean; message: string }> {
  const config = await loadAppConfig();
  const approvals = await listPendingApprovals(config.machine.stagingPath);
  const approval = approvals.find((a) => a.id === approvalId);
  if (!approval) {
    await deletePendingApproval(approvalId, config.machine.stagingPath);
    return { ok: true, message: 'Approval already cleared.' };
  }

  let clearedPath: string | null = null;
  if (clearStaging) {
    const stagedTarget = approval.kind === 'plain-copy' ? approval.resumeDir : approval.stagedArchiveDir;
    if (stagedTarget && fs.existsSync(toLongPath(stagedTarget))) {
      await clearStagingItem(config, stagedTarget);
      clearedPath = stagedTarget;
    }
  }
  await deletePendingApproval(approval.id, config.machine.stagingPath);
  return {
    ok: true,
    message: clearedPath
      ? `Discarded approval and cleared staged data (${path.basename(clearedPath)}).`
      : 'Discarded pending approval.',
  };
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
  const skippedRestoreSymlinks: string[] = [];

  try {
    const resolvedArchive = expandUserPath(params.archivePath);
    const archLeaf = path.basename(resolvedArchive);
    const manifestStem = archLeaf
      .replace(/\.part\d{3}$/, '')
      .replace(/\.(tar\.zst\.bbx|tar\.gz\.bbx|7z\.bbx|bundle\.bbx|7z|tar\.aes)$/, '');
    const manifestFile = path.join(path.dirname(resolvedArchive), `${manifestStem}.manifest.json`);

    let parsedManifest: SafeManifest | null = null;
    if (fs.existsSync(manifestFile)) {
      try {
        parsedManifest = JSON.parse(await fsp.readFile(manifestFile, 'utf8')) as SafeManifest;
      } catch {
        parsedManifest = null;
      }
    }

    let mergedDifferential = false;
    if (parsedManifest?.backupMode === 'differential' && parsedManifest.baseArchiveFile) {
      let baseArchivePath = path.join(path.dirname(resolvedArchive), parsedManifest.baseArchiveFile);
      if (!fs.existsSync(baseArchivePath) && parsedManifest.baseSnapshotId) {
        const lookupCatalog = new BackupCatalog(dirs.catalogDbPath);
        try {
          const baseSnap = lookupCatalog
            .listSnapshots({ sourceGroupId: parsedManifest.sourceGroupId, limit: 100 })
            .find((s) => s.id === parsedManifest!.baseSnapshotId);
          for (const c of baseSnap?.copies ?? []) {
            if (c.status !== 'synced' || !c.mountPath) continue;
            const candidateA = path.join(c.mountPath, c.relativePath);
            const candidateB = path.join(c.mountPath, 'Backups-Pro', c.relativePath);
            const candidateLegacy = path.join(c.mountPath, 'Backup-Bridge', c.relativePath);
            if (fs.existsSync(candidateA)) {
              baseArchivePath = candidateA;
              break;
            }
            if (fs.existsSync(candidateB)) {
              baseArchivePath = candidateB;
              break;
            }
            if (fs.existsSync(candidateLegacy)) {
              baseArchivePath = candidateLegacy;
              break;
            }
          }
        } finally {
          lookupCatalog.close();
        }
      }
      if (!fs.existsSync(baseArchivePath)) {
        throw new Error(
          `Cannot restore differential snapshot without its Base Full archive "${parsedManifest.baseArchiveFile}". Place the Base Full archive in the same folder or connect the drive holding it.`
        );
      }

      // Step 1: Extract Base Full archive first
      await extractEncryptedArchive({
        archivePath: baseArchivePath,
        destDir: destAbs,
        passphrase: pass,
        workDir: path.join(workDir, 'base'),
        onlyPrefix: params.onlyPrefix,
        sevenZipPath: config.machine.sevenZipPath,
        liveSourcePathsToProtect: liveSources,
        onSkippedSymlink: (info) => skippedRestoreSymlinks.push(info.path),
      });

      // Step 2: Overlay Differential archive on top
      await extractEncryptedArchive({
        archivePath: resolvedArchive,
        destDir: destAbs,
        passphrase: pass,
        workDir: path.join(workDir, 'diff'),
        onlyPrefix: params.onlyPrefix,
        sevenZipPath: config.machine.sevenZipPath,
        liveSourcePathsToProtect: liveSources,
        onSkippedSymlink: (info) => skippedRestoreSymlinks.push(info.path),
      });

      // Step 3: Apply recorded deletions safely inside destAbs and remove internal diff metadata file
      const diffMetaOnDisk = [
        path.join(destAbs, DIFF_META_FILENAME),
        path.join(destAbs, LEGACY_DIFF_META_FILENAME),
      ].find((p) => fs.existsSync(p));
      let appliedDeletes = 0;
      if (diffMetaOnDisk) {
        try {
          const diffMeta = JSON.parse(await fsp.readFile(diffMetaOnDisk, 'utf8')) as DiffArchiveMetadata;
          for (const delRel of diffMeta.deletedPaths ?? []) {
            if (params.onlyPrefix && delRel !== params.onlyPrefix && !delRel.startsWith(`${params.onlyPrefix}/`)) {
              continue;
            }
            const targetDel = path.resolve(destAbs, delRel);
            if (targetDel !== path.resolve(destAbs) && isPathInside(targetDel, destAbs)) {
              await removeDirForceWindowsSafe(targetDel).catch(() => {});
              appliedDeletes++;
            }
          }
        } catch {
          // ignore corrupted meta
        }
        await fsp.rm(diffMetaOnDisk, { force: true }).catch(() => {});
      }
      mergedDifferential = true;
      warnings.push(
        `Merged Base Full (${parsedManifest.baseArchiveFile}) + Differential (${archLeaf}) and applied ${appliedDeletes} deletion(s).`
      );
    } else {
      await extractEncryptedArchive({
        archivePath: resolvedArchive,
        destDir: destAbs,
        passphrase: pass,
        workDir,
        onlyPrefix: params.onlyPrefix,
        sevenZipPath: config.machine.sevenZipPath,
        liveSourcePathsToProtect: liveSources,
        onSkippedSymlink: (info) => skippedRestoreSymlinks.push(info.path),
      });
    }

    const restoredScan = await scanSourceRoots([destAbs], {
      useExcludes: false,
      excludeDirectories: [],
      excludeFileNames: [],
      computeHashes: true,
    });

    // Check companion .manifest.json when performing a full (non-differential) restore
    let manifestChecked = false;
    if (!params.onlyPrefix && !mergedDifferential && parsedManifest) {
      const manifest = parsedManifest;
      if (manifest.contentSha256 && restoredScan.contentSha256 !== manifest.contentSha256) {
        const allFileHashesMatch =
          Array.isArray(manifest.fileSha256) &&
          manifest.fileSha256.length === restoredScan.fileSha256.length &&
          manifest.fileSha256.every((h, idx) => h === restoredScan.fileSha256[idx]);
        if (allFileHashesMatch && (skippedRestoreSymlinks.length > 0 || manifest.symlinkCount > 0)) {
          warnings.push(
            `All ${restoredScan.fileCount.toLocaleString()} regular files passed 100% SHA-256 manifest verification (${skippedRestoreSymlinks.length || manifest.symlinkCount} symlink(s) could not be materialized on this destination filesystem).`
          );
        } else {
          throw new Error('Restored content SHA-256 does not match the archive manifest.');
        }
      }
      manifestChecked = true;
    } else if (!params.onlyPrefix && mergedDifferential) {
      manifestChecked = true;
    } else if (!params.onlyPrefix) {
      warnings.push('No companion .manifest.json found next to archive — skipped manifest comparison.');
    }

    if (skippedRestoreSymlinks.length > 0 && !warnings.some((w) => w.includes('symlink'))) {
      warnings.push(
        `Destination filesystem skipped ${skippedRestoreSymlinks.length} symlink(s) (${skippedRestoreSymlinks.slice(0, 3).join(', ')}).`
      );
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
    await removeDirForceWindowsSafe(workDir).catch(() => {});
  }
}
