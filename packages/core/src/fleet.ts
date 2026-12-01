import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { BackupCatalog } from './catalog.js';
import {
  decryptConfigBundle,
  encryptConfigBundle,
  pullConfigFromPrivateGitRepo,
} from './config-vault.js';
import { resolveDestinationTarget } from './destinations.js';
import { resolveAppDirectories, sanitizeSlug, writeFileAtomic } from './paths.js';
import type {
  AppConfig,
  ExternalScheduleInfo,
  FleetMachineStatus,
  FleetScheduleSummary,
  SafeManifest,
  SnapshotRecord,
} from './types.js';

/**
 * Builds this machine's privacy-safe Fleet Heartbeat summary (never leaks repo names or local paths).
 * Includes per-machine scheduled job statuses so every machine's automatic runs are visible from one panel.
 */
export function buildLocalFleetStatus(
  config: AppConfig,
  catalog: BackupCatalog,
  keyIdHex?: string,
  externalSchedules?: ExternalScheduleInfo[]
): FleetMachineStatus {
  const runs = catalog.listRuns(50);
  const snaps = catalog.listSnapshots({ machineName: config.machine.machineName, limit: 200 });
  const latestSuccess = snaps.find((s) => s.status === 'success' || s.status === 'warning');
  const totalBytes = snaps.reduce((sum, s) => sum + s.archiveBytes, 0);

  const destinations = config.profile.destinations.map((dest) => {
    const stats = catalog.getDestinationStats(dest.id);
    const hasPending = stats.pendingCount > 0;
    return {
      id: dest.id,
      name: dest.name,
      type: dest.type,
      status: !dest.enabled
        ? ('offline' as const)
        : hasPending
          ? ('warning' as const)
          : stats.lastSyncedAt
            ? ('healthy' as const)
            : ('warning' as const),
      lastSyncedAt: stats.lastSyncedAt,
      snapshotCount: stats.snapshotCount,
    };
  });

  const osTasks = externalSchedules ?? [];
  const schedules: FleetScheduleSummary[] = config.profile.schedules.map((job) => {
    const slug = sanitizeSlug(job.id, 'default', 32);
    const osTask = osTasks.find(
      (t) =>
        t.taskName === `BackupBridge-${slug}` ||
        t.taskName === `backup-bridge-${slug}.timer` ||
        t.id === `cron:${job.id}`
    );
    const latestRun = runs.find((r) => r.scheduleId === job.id);
    const issues = [...(osTask?.issues ?? [])];
    if (job.enabled && !osTask) {
      issues.push('Enabled in profile but not registered in OS scheduler.');
    }
    if (latestRun?.status === 'failed') {
      issues.push(latestRun.error || latestRun.summary || 'Latest scheduled run failed.');
    }
    const healthy = job.enabled ? Boolean(osTask?.healthy && latestRun?.status !== 'failed') : true;
    return {
      id: job.id,
      name: job.name,
      enabled: job.enabled,
      registered: Boolean(osTask),
      engine: osTask?.engine,
      state: osTask ? osTask.state : job.enabled ? 'Not registered' : 'Paused',
      nextRunAt: osTask?.nextRunAt,
      lastRunAt: latestRun?.startedAt ?? osTask?.lastRunAt,
      lastResult: osTask?.lastResult,
      lastRunStatus: latestRun?.status,
      lastRunSummary: latestRun?.summary,
      healthy,
      issues,
    };
  });

  const nextScheduledAt = schedules
    .map((s) => s.nextRunAt)
    .filter((v): v is string => Boolean(v))
    .sort()[0];

  const warnings: string[] = [];
  if (latestSuccess) {
    const ageHours = (Date.now() - new Date(latestSuccess.createdAt).getTime()) / 3600_000;
    if (ageHours > config.profile.staleAfterHours) {
      warnings.push(`Last backup is ${Math.round(ageHours)}h old (threshold: ${config.profile.staleAfterHours}h).`);
    }
  } else {
    warnings.push('No successful backup recorded yet on this machine.');
  }
  const unhealthySchedules = schedules.filter((s) => s.enabled && !s.healthy);
  if (unhealthySchedules.length > 0) {
    warnings.push(`${unhealthySchedules.length} scheduled job(s) need attention.`);
  }

  return {
    schemaVersion: 2,
    machineId: config.machine.machineId,
    machineName: config.machine.machineName,
    os: config.machine.os,
    updatedAt: new Date().toISOString(),
    lastRunStatus: runs[0]?.status ?? 'warning',
    lastRunSummary: runs[0]?.summary,
    lastSuccessfulBackupAt: latestSuccess?.createdAt,
    nextScheduledAt,
    totalSnapshots: snaps.length,
    totalBackupBytes: totalBytes,
    keyId: keyIdHex?.slice(0, 8),
    staleAfterHours: config.profile.staleAfterHours,
    destinations,
    schedules,
    warnings,
    discoveredVia: 'This Machine (Local)',
  };
}

/**
 * Writes ONLY this machine's namespaced heartbeat inside `<DestBackupBridgeRoot>/_fleet/`.
 * Conflict-free across segregated Windows & Linux machines.
 */
export async function writeFleetHeartbeatToDestination(
  destBackupBridgeRoot: string,
  status: FleetMachineStatus,
  options?: { encrypt?: boolean; passphrase?: string }
): Promise<string> {
  const fleetDir = path.join(destBackupBridgeRoot, '_fleet');
  await fsp.mkdir(fleetDir, { recursive: true });
  const slug = `${sanitizeSlug(status.machineName, 'machine', 24)}_${status.machineId.slice(0, 8)}`;

  if (options?.encrypt && options.passphrase) {
    const enc = encryptConfigBundle(
      {
        kind: 'fleet-status',
        schemaVersion: 2,
        savedAt: status.updatedAt,
        machineId: status.machineId,
        machineName: status.machineName,
        fleetStatus: status,
      },
      options.passphrase
    );
    const outPath = path.join(fleetDir, `${slug}.status.bbcfg`);
    await writeFileAtomic(outPath, enc);
    return outPath;
  }

  const outPath = path.join(fleetDir, `${slug}.status.json`);
  await writeFileAtomic(outPath, `${JSON.stringify(status, null, 2)}\n`);
  return outPath;
}

/**
 * Scans `_fleet/` across all reachable cloud folders, plugged-in external drives, AND
 * the Private Config Git Repo (`fleet/`) to aggregate backup + scheduled job status
 * for ALL machines across Windows and Linux without needing a LAN!
 */
export async function collectFleetStatusesFromDestinations(
  config: AppConfig,
  catalog: BackupCatalog,
  passphrase?: string,
  options?: { externalSchedules?: ExternalScheduleInfo[]; pullGitRepo?: boolean; keyIdHex?: string }
): Promise<FleetMachineStatus[]> {
  const merged = new Map<string, FleetMachineStatus>();

  const consider = (status: FleetMachineStatus): void => {
    const existing = merged.get(status.machineId);
    if (!existing || status.updatedAt > existing.updatedAt) {
      merged.set(status.machineId, status);
    }
  };

  // Start with cached fleet entries + fresh local status (including local OS schedule health!)
  for (const cached of catalog.listFleetStatuses()) {
    consider(cached);
  }
  const local = buildLocalFleetStatus(config, catalog, options?.keyIdHex, options?.externalSchedules);
  consider(local);
  catalog.upsertFleetStatus(local);

  // Pull/read from Private Config Git Repo (if enabled) so machines on different clouds/networks share status!
  if (config.profile.configSync.gitRepo.enabled && config.machine.configGitRemoteUrl.trim() && passphrase) {
    try {
      const pullRes = await pullConfigFromPrivateGitRepo(config, passphrase, {
        applyFleetProfile: false,
        skipNetworkPull: !options?.pullGitRepo,
      });
      for (const remoteStatus of pullRes.discoveredFleetStatuses) {
        if (remoteStatus.machineId && remoteStatus.machineId !== config.machine.machineId) {
          consider(remoteStatus);
          catalog.upsertFleetStatus(remoteStatus);
        }
      }
    } catch {
      // Fall back cleanly to locally cloned fleet directory if offline
      const dirs = resolveAppDirectories(config.machine.stagingPath);
      const localGitFleetDir = path.join(dirs.configRepoDir, 'fleet');
      if (fs.existsSync(localGitFleetDir)) {
        for (const fileName of await fsp.readdir(localGitFleetDir).catch(() => [])) {
          const full = path.join(localGitFleetDir, fileName);
          try {
            if (fileName.endsWith('.status.bbcfg')) {
              const bundle = decryptConfigBundle(await fsp.readFile(full), passphrase);
              if (bundle.fleetStatus?.machineId && bundle.fleetStatus.machineId !== config.machine.machineId) {
                const st = { ...bundle.fleetStatus, discoveredVia: 'Private Config Git Repo (Cached)' };
                consider(st);
                catalog.upsertFleetStatus(st);
              }
            } else if (fileName.endsWith('.status.json')) {
              const parsed = JSON.parse(await fsp.readFile(full, 'utf8')) as FleetMachineStatus;
              if (parsed.machineId && parsed.machineId !== config.machine.machineId) {
                const st = { ...parsed, discoveredVia: 'Private Config Git Repo (Cached)' };
                consider(st);
                catalog.upsertFleetStatus(st);
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }
  }

  for (const dest of config.profile.destinations) {
    const target = await resolveDestinationTarget(dest, config, 'probe');
    if (!target.available || !target.backupBridgeRoot) continue;
    const fleetDir = path.join(target.backupBridgeRoot, '_fleet');
    if (!fs.existsSync(fleetDir)) continue;

    try {
      for (const fileName of await fsp.readdir(fleetDir)) {
        const full = path.join(fleetDir, fileName);
        try {
          if (fileName.endsWith('.status.json')) {
            const parsed = JSON.parse(await fsp.readFile(full, 'utf8')) as FleetMachineStatus;
            if (parsed.machineId) {
              consider({ ...parsed, discoveredVia: dest.name });
              catalog.upsertFleetStatus({ ...parsed, discoveredVia: dest.name });
            }
          } else if (fileName.endsWith('.status.bbcfg') && passphrase) {
            const bundle = decryptConfigBundle(await fsp.readFile(full), passphrase);
            if (bundle.fleetStatus?.machineId) {
              consider({ ...bundle.fleetStatus, discoveredVia: `${dest.name} (Encrypted)` });
              catalog.upsertFleetStatus({ ...bundle.fleetStatus, discoveredVia: `${dest.name} (Encrypted)` });
            }
          }
        } catch {
          // skip unreadable or foreign-key heartbeat
        }
      }
    } catch {
      // ignore inaccessible destination
    }
  }

  return [...merged.values()].sort((a, b) => a.machineName.localeCompare(b.machineName));
}

/**
 * Indexes tiny `.manifest.json` files from OTHER machines on shared clouds or plugged-in external
 * drives so the Backups Ledger shows cross-machine provenance (never reading/hydrating archives!).
 */
export async function indexRemoteMachineManifests(
  destBackupBridgeRoot: string,
  destId: string,
  destName: string,
  destType: SnapshotRecord['copies'][number]['destinationType'],
  localMachineId: string,
  catalog: BackupCatalog,
  driveId?: string
): Promise<number> {
  if (!fs.existsSync(destBackupBridgeRoot)) return 0;
  let imported = 0;

  for (const machineEntry of await fsp.readdir(destBackupBridgeRoot, { withFileTypes: true })) {
    if (!machineEntry.isDirectory() || machineEntry.name.startsWith('_') || machineEntry.name === 'Cloud-Pull') {
      continue;
    }
    const machineDir = path.join(destBackupBridgeRoot, machineEntry.name);
    for (const groupEntry of await fsp.readdir(machineDir, { withFileTypes: true })) {
      if (!groupEntry.isDirectory()) continue;
      const groupDir = path.join(machineDir, groupEntry.name);
      for (const fileName of await fsp.readdir(groupDir)) {
        if (!fileName.endsWith('.manifest.json')) continue;
        try {
          const manifest = JSON.parse(
            await fsp.readFile(path.join(groupDir, fileName), 'utf8')
          ) as SafeManifest;
          if (!manifest.machineId || manifest.machineId === localMachineId) continue;

          const snapId = `remote-${manifest.machineId.slice(0, 8)}-${manifest.archiveSha256.slice(0, 16)}`;
          const relPath = path.posix.join(machineEntry.name, groupEntry.name, manifest.archiveFile);
          catalog.insertSnapshot({
            id: snapId,
            runId: `remote-run-${manifest.createdAt}`,
            createdAt: manifest.createdAt,
            machineId: manifest.machineId,
            machineName: manifest.machineName,
            os: manifest.os,
            originVolumeId: manifest.originVolumeId,
            originPaths: [],
            sourceGroupId: manifest.sourceGroupId,
            sourceGroupName: manifest.sourceGroupName,
            format: manifest.format,
            encryption: manifest.encryption,
            keyId: manifest.keyId,
            archiveFile: manifest.archiveFile,
            splitParts: manifest.splitParts ?? [],
            archiveBytes: manifest.archiveBytes,
            archiveSha256: manifest.archiveSha256,
            contentSha256: manifest.contentSha256,
            fileCount: manifest.fileCount,
            directoryCount: manifest.directoryCount,
            symlinkCount: manifest.symlinkCount,
            totalBytes: manifest.totalBytes,
            gitRepoCount: manifest.gitRepoCount,
            gitFsck: manifest.gitFsck,
            verification: manifest.verification,
            status: 'success',
            copies: [
              {
                id: `${snapId}:${destId}`,
                snapshotId: snapId,
                destinationId: destId,
                destinationName: destName,
                destinationType: destType,
                driveId,
                mountPath: destBackupBridgeRoot,
                relativePath: relPath,
                status: 'synced',
                verifiedSha256: manifest.archiveSha256,
                updatedAt: manifest.createdAt,
              },
            ],
          });
          imported++;
        } catch {
          // skip invalid manifest
        }
      }
    }
  }

  return imported;
}
