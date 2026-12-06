#!/usr/bin/env node
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import {
  BackupCatalog,
  applyRetentionNowForDestination,
  approvePendingApproval,
  clearAllStaging,
  clearStagingItem,
  collectFleetStatusesFromDestinations,
  detectAvailableDestinations,
  discardPendingApproval,
  discoverGitRepos,
  executeBackupRun,
  executeSafeRestore,
  expandUserPath,
  findGitExecutable,
  findRcloneExecutable,
  findResticExecutable,
  findSevenZipExecutable,
  formatBytes,
  generateEmergencyRecoveryKit,
  getAvailableDiskBytes,
  getPassphraseStatus,
  inspectExternalSchedules,
  inspectGitRepoHealth,
  inspectStagingData,
  listConfigVaultRevisions,
  listMountedVolumes,
  listPendingApprovals,
  listPendingDeliveries,
  listRcloneAuditEntries,
  listRcloneRemotes,
  loadAppConfig,
  loadMasterPassphrase,
  pullConfigFromPrivateGitRepo,
  pushConfigToPrivateGitRepo,
  readLiveRunState,
  reconcileCatalogWithAttachedDrives,
  registerExternalDrive,
  removeLegacySchedules,
  resolveAppDirectories,
  resolveRegisteredExternalDrives,
  restoreConfigFromBbcfgFile,
  resumePendingDelivery,
  runCloudPullJob,
  saveAppConfig,
  saveMasterPassphrase,
  syncSchedulesToOs,
  triggerOsScheduleNow,
  verifyEncryptedArchiveStream,
} from '@backup-bridge/core';
import type { BackupFormat, BackupMode } from '@backup-bridge/core';
import { formatRelativeAge, renderTable } from './format.js';

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1]!.startsWith('--')) {
    return args[idx + 1];
  }
  return undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

async function promptHiddenLine(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error('Interactive terminal required (or pass --from-file <path>).');
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(label, (ans) => {
      rl.close();
      resolve(ans);
    });
  });
}

function printHelp(): void {
  console.log(`
Backup Bridge CLI (Headless Cross-Platform Engine)

Usage:
  backup-bridge run [--groups id1,id2] [--format <fmt>] [--mode full|differential] [--destinations d1,d2] [--force] [--scheduled] [--schedule-id <id>]
  backup-bridge dry-run [--groups id1,id2] [--format <fmt>] [--mode full|differential]
  backup-bridge resume [--id <checkpointId>]
  backup-bridge approvals list | approve <id> | discard <id> [--keep-staging]
  backup-bridge staging list [--sizes] | clear [--all | --path <path>]
  backup-bridge status [--json]
  backup-bridge backups list [--machine <name>] [--limit <n>] [--json] | sync [--purge] | prune [--dest <id>] [--dry-run]
  backup-bridge restore --archive <path> --dest <empty-dir> [--only <prefix>] [--force]
  backup-bridge verify --archive <path>
  backup-bridge passphrase set [--from-file <path>] | status | recovery-kit [--out <file>]
  backup-bridge drives list | register <mountRoot> --name "<Friendly Name>"
  backup-bridge destinations detect | list
  backup-bridge repos health [--fsck]
  backup-bridge schedule inspect | sync | test <scheduleId> | remove-legacy
  backup-bridge config show | sync --push | sync --pull [--apply] | restore --from <bbcfg> [--apply]
  backup-bridge fleet [--json]
  backup-bridge cloud-pull run [--job <id>] [--dry-run] | remotes | audit
  backup-bridge doctor
`.trim());
}

export async function runCli(argv: string[]): Promise<number> {
  const [cmd, sub, ...rest] = argv;
  const allArgs = argv.slice(1);
  const jsonMode = hasFlag(allArgs, '--json');

  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp();
    return 0;
  }

  switch (cmd) {
    case 'run':
    case 'dry-run': {
      const dryRun = cmd === 'dry-run' || hasFlag(allArgs, '--dry-run');
      const groupsRaw = getFlag(allArgs, '--groups') ?? getFlag(allArgs, '--group');
      let sourceGroupIds = groupsRaw ? groupsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const destsRaw = getFlag(allArgs, '--destinations') ?? getFlag(allArgs, '--dest');
      const destinationIdsOverride = destsRaw ? destsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const formatOverride = getFlag(allArgs, '--format') as BackupFormat | undefined;
      const modeRaw = getFlag(allArgs, '--mode');
      const backupModeOverride: BackupMode | undefined =
        modeRaw === 'full' || modeRaw === 'differential' ? modeRaw : undefined;
      const scheduled = hasFlag(allArgs, '--scheduled');
      const force = hasFlag(allArgs, '--force');
      const scheduleId = getFlag(allArgs, '--schedule-id');

      if (scheduled && scheduleId) {
        const job = (await loadAppConfig()).profile.schedules.find(s => s.id === scheduleId);
        if (!job?.enabled) {
          console.log(`Scheduled job ${scheduleId} is paused or removed. Skipped.`);
          return 0;
        }
        sourceGroupIds = job.sourceGroupIds;
      }
      const result = await executeBackupRun({
        trigger: scheduled ? 'scheduled-os' : 'manual-cli',
        sourceGroupIds,
        dryRun,
        force,
        scheduleId,
        formatOverride,
        backupModeOverride,
        destinationIdsOverride,
        onProgress: (state) => {
          if (!jsonMode) {
            process.stderr.write(`[${String(state.percent).padStart(3, ' ')}%] [${state.stage}] ${state.message}\n`);
          }
        },
      });

      if (jsonMode) {
        console.log(JSON.stringify(result, null, 2));
        return 0;
      }

      if (dryRun && result.dryRunPreviews) {
        console.log('\nSource and Destination Preview:');
        for (const p of result.dryRunPreviews) {
          console.log(`\n  Group: ${p.sourceGroupName} (${p.sourceGroupId}) · ${p.effectiveFormat ?? 'default'} [${(p.backupMode ?? 'full').toUpperCase()}]`);
          console.log(`  Sources: ${p.sourcePaths.join(', ')}`);
          if (p.selection) {
            console.log(`  File selection: ${p.selection.mode}`);
            console.log(`  Folder exclusion rules: ${p.selection.excludeDirectories.join(', ') || 'none'}`);
            console.log(`  Filename exclusion rules: ${p.selection.excludeFileNames.join(', ') || 'none'}`);
          }
          console.log(
            `  Files: ${p.fileCount} | Dirs: ${p.directoryCount} | Repos: ${p.gitRepoCount} | Size: ${formatBytes(p.totalBytes)}`
          );
          if (p.backupMode === 'differential' && p.diffChangedFiles !== undefined) {
            console.log(
              `  Differential vs ${p.baseArchiveFile ?? 'base'}: ${p.diffChangedFiles} changed/new file(s), ${p.diffDeletedFiles ?? 0} deleted (${formatBytes(p.diffBytes ?? 0)} to pack)`
            );
          }
          if (p.excludedDirCount > 0 || p.excludedFileCount > 0) {
            console.log(
              `  Excluded: ${p.excludedDirCount} folder tree(s), ${p.excludedFileCount} individual file/link entries (e.g. ${p.excludedSampleDirs.slice(0, 5).join(', ') || 'none'})`
            );
          }
          console.log(`  Unchanged since last verified: ${p.unchangedSinceLast ? 'YES (would skip)' : 'NO'}`);
          if (p.runningIdes.length > 0) console.log(`  Running IDEs: ${p.runningIdes.join(', ')}`);
          if (p.activeLockedRepos.length > 0) {
            console.log(`  WARNING Active Git Locks: ${p.activeLockedRepos.map((r) => r.repoPath).join(', ')}`);
          }
          for (const d of p.destinations) {
            console.log(`  -> ${d.name} (${d.type}): ${d.available ? `READY (${d.targetDir})` : `OFFLINE (${d.reason})`}`);
          }
        }
        return 0;
      }

      console.log(`\nStatus:  ${result.run.status.toUpperCase()}`);
      console.log(`Summary: ${result.run.summary}`);
      if (result.run.warnings.length > 0) {
        console.log('Warnings:');
        for (const w of result.run.warnings) console.log(`  ! ${w}`);
      }
      return result.run.status === 'failed' ? 1 : 0;
    }

    case 'resume': {
      const checkpointId = getFlag(allArgs, '--id');
      const res = await resumePendingDelivery(checkpointId);
      if (jsonMode) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`Resumed deliveries: ${res.resumed} | Remaining pending checkpoints: ${res.remaining}`);
      if (res.syncedDestinations.length > 0) console.log(`Delivered to: ${res.syncedDestinations.join(', ')}`);
      for (const w of res.warnings) console.log(`  ! ${w}`);
      return res.remaining > 0 && res.resumed === 0 ? 1 : 0;
    }

    case 'status': {
      const config = await loadAppConfig();
      const catalog = new BackupCatalog();
      try {
        const snaps = catalog.listSnapshots({ machineName: config.machine.machineName, limit: 10 });
        const latest = snaps[0];
        const compliance = catalog.evaluate321Compliance();
        const passStatus = await getPassphraseStatus();
        const liveState = await readLiveRunState(catalog);
        const payload = {
          machine: config.machine.machineName,
          os: config.machine.os,
          passphrase: passStatus,
          compliance321: compliance,
          latestSnapshot: latest ?? null,
          liveState,
        };
        if (jsonMode) {
          console.log(JSON.stringify(payload, null, 2));
          return 0;
        }
        console.log(`Machine:       ${config.machine.machineName} (${config.machine.os})`);
        console.log(`Backup state:  ${liveState.stage} — ${liveState.message}`);
        console.log(`Passphrase:    ${passStatus.configured ? `Configured (${passStatus.backend}, keyId=${passStatus.keyIdShort})` : 'NOT CONFIGURED'}`);
        console.log(`3-2-1 Health:  ${compliance.compliant ? 'COMPLIANT' : 'ATTENTION'} — ${compliance.details}`);
        if (!latest) {
          console.log('Last Backup:   None recorded yet. Run `backup-bridge run`.');
          return 4;
        }
        const ageHours = (Date.now() - new Date(latest.createdAt).getTime()) / 3600_000;
        console.log(`Last Backup:   ${latest.createdAt} (${formatRelativeAge(latest.createdAt)})`);
        console.log(`Source Group:  ${latest.sourceGroupName} (${latest.fileCount} files, ${latest.gitRepoCount} repos, ${formatBytes(latest.archiveBytes)})`);
        console.log(`Verification:  ${latest.verification} | git fsck: ${latest.gitFsck}`);
        console.log(`Copies:        ${latest.copies.map((c) => `${c.destinationName}[${c.status}]`).join(', ') || 'none'}`);
        if (ageHours > config.profile.staleAfterHours) {
          console.log(`WARNING: Last backup is older than ${config.profile.staleAfterHours} hours!`);
          return 4;
        }
        return 0;
      } finally {
        catalog.close();
      }
    }

    case 'backups': {
      const catalog = new BackupCatalog();
      try {
        if (sub === 'sync' || sub === 'reconcile') {
          const config = await loadAppConfig();
          const purge = hasFlag(allArgs, '--purge');
          const res = await reconcileCatalogWithAttachedDrives(config, catalog, { purgeMissingFromCatalog: purge });
          if (jsonMode) {
            console.log(JSON.stringify(res, null, 2));
            return 0;
          }
          console.log(
            `Checked ${res.checkedDestinations.length} attached destination(s) (${res.checkedCopies} copies): marked ${res.markedRemoved} removed, restored ${res.restoredSynced} synced.`
          );
          if (res.skippedOfflineDestinations.length > 0) {
            console.log(`Skipped offline/detached (history preserved): ${res.skippedOfflineDestinations.join(', ')}`);
          }
          if (purge) {
            console.log(`Purged ${res.purgedSnapshots} orphaned snapshot record(s) from local catalog.`);
          }
          return 0;
        }
        if (sub === 'prune' || sub === 'retention') {
          const config = await loadAppConfig();
          const destFilter = getFlag(allArgs, '--dest');
          const dryRun = hasFlag(allArgs, '--dry-run');
          const targetDests = destFilter
            ? config.profile.destinations.filter((d) => d.id === destFilter || d.name.toLowerCase() === destFilter.toLowerCase())
            : config.profile.destinations.filter((d) => d.enabled);
          const results = [];
          for (const d of targetDests) {
            try {
              const r = await applyRetentionNowForDestination(config, catalog, d.id, { dryRun });
              results.push(r);
              if (!jsonMode) {
                console.log(
                  `${d.name}: ${dryRun ? 'would prune' : 'pruned'} ${r.prunedCount} backup(s) (${formatBytes(r.bytesFreed)}), kept ${r.keptCount}${r.protectedBaseCount > 0 ? ` (${r.protectedBaseCount} Base Full protected)` : ''}.`
                );
              }
            } catch (err) {
              if (!jsonMode) {
                console.log(`${d.name}: skipped (${err instanceof Error ? err.message : String(err)})`);
              }
            }
          }
          if (jsonMode) console.log(JSON.stringify(results, null, 2));
          return 0;
        }
        const machine = getFlag(allArgs, '--machine');
        const limit = parseInt(getFlag(allArgs, '--limit') ?? '25', 10) || 25;
        const snaps = catalog.listSnapshots({ machineName: machine, limit });
        if (jsonMode) {
          console.log(JSON.stringify(snaps, null, 2));
          return 0;
        }
        if (snaps.length === 0) {
          console.log('No backups recorded in catalog yet.');
          return 0;
        }
        const rows = snaps.map((s) => [
          s.createdAt.slice(0, 19).replace('T', ' '),
          `${s.machineName} [${s.os}]`,
          s.originVolumeLabel ?? s.originVolumeId,
          s.sourceGroupName,
          formatBytes(s.archiveBytes),
          `${s.format} [${(s.backupMode ?? 'full').toUpperCase()}]`,
          s.copies.map((c) => `${c.destinationName}:${c.status}`).join(', '),
        ]);
        console.log(renderTable(['Created', 'Origin Machine', 'Origin Drive', 'Source Group', 'Size', 'Method', 'Stored On'], rows));
        return 0;
      } finally {
        catalog.close();
      }
    }

    case 'restore': {
      const archive = getFlag(allArgs, '--archive');
      const dest = getFlag(allArgs, '--dest');
      const only = getFlag(allArgs, '--only');
      const force = hasFlag(allArgs, '--force');
      if (!archive || !dest) {
        console.error('Usage: backup-bridge restore --archive <path> --dest <empty-folder> [--only <prefix>]');
        return 2;
      }
      const res = await executeSafeRestore({
        archivePath: archive,
        destinationDir: dest,
        onlyPrefix: only,
        forceNonEmpty: force,
      });
      console.log(`Restore complete -> ${res.destination}`);
      console.log(`Manifest verified: ${res.manifestChecked ? 'YES' : 'NO'} | Git repos checked: ${res.gitReposChecked}`);
      for (const w of res.warnings) console.log(`Warning: ${w}`);
      return 0;
    }

    case 'verify': {
      const archive = getFlag(allArgs, '--archive') ?? sub;
      if (!archive) {
        console.error('Usage: backup-bridge verify --archive <path>');
        return 2;
      }
      const cred = await loadMasterPassphrase();
      if (!cred) throw new Error('Master passphrase not configured.');
      const config = await loadAppConfig();
      const res = await verifyEncryptedArchiveStream(expandUserPath(archive), cred.passphrase, config.machine.sevenZipPath);
      console.log(`VERIFIED: ${res.details}`);
      return 0;
    }

    case 'passphrase': {
      if (sub === 'status') {
        const st = await getPassphraseStatus();
        console.log(jsonMode ? JSON.stringify(st, null, 2) : `Configured: ${st.configured} | Backend: ${st.backend} | Key ID: ${st.keyIdShort ?? 'n/a'}`);
        return st.configured ? 0 : 4;
      }
      if (sub === 'set') {
        const fromFile = getFlag(allArgs, '--from-file');
        let pass: string;
        if (fromFile) {
          pass = (await fsp.readFile(expandUserPath(fromFile), 'utf8')).replace(/[\r\n]+$/, '');
        } else {
          const p1 = await promptHiddenLine('Enter master passphrase (12+ chars, 16+ recommended): ');
          const p2 = await promptHiddenLine('Confirm master passphrase: ');
          if (p1 !== p2) throw new Error('Passphrases did not match.');
          pass = p1;
        }
        const saved = await saveMasterPassphrase(pass);
        console.log(`Passphrase saved (${saved.backend}). Key ID: ${saved.keyIdShort}`);
        console.log('Store this passphrase offline — if lost, backups cannot be decrypted.');
        return 0;
      }
      if (sub === 'recovery-kit') {
        const st = await getPassphraseStatus();
        if (!st.configured || !st.keyIdHex) throw new Error('Set a passphrase first.');
        const config = await loadAppConfig();
        const kit = generateEmergencyRecoveryKit({ keyIdHex: st.keyIdHex, machineName: config.machine.machineName });
        const out = getFlag(allArgs, '--out');
        if (out) {
          await fsp.writeFile(expandUserPath(out), kit, 'utf8');
          console.log(`Saved Offline Emergency Recovery Kit -> ${expandUserPath(out)}`);
        } else {
          console.log(kit);
        }
        return 0;
      }
      console.error('Usage: backup-bridge passphrase set | status | recovery-kit [--out <file>]');
      return 2;
    }

    case 'drives': {
      const config = await loadAppConfig();
      if (sub === 'register') {
        const mount = rest[0];
        const name = getFlag(allArgs, '--name') ?? 'External Backup Drive';
        if (!mount) {
          console.error('Usage: backup-bridge drives register <mountRoot> --name "<Friendly Name>"');
          return 2;
        }
        const entry = await registerExternalDrive(mount, name);
        config.profile.externalDrives = [
          ...config.profile.externalDrives.filter((d) => d.driveId !== entry.driveId),
          entry,
        ];
        if (!config.profile.destinations.some((d) => d.driveId === entry.driveId)) {
          config.profile.destinations.push({
            id: `dest-ext-${entry.driveId.slice(0, 8)}`,
            name: entry.friendlyName,
            type: 'external-drive',
            enabled: true,
            required: false,
            subpath: 'Backup-Bridge',
            driveId: entry.driveId,
            retention: { mode: 'gfs', daily: 7, weekly: 4, monthly: 6 },
            splitVolumeMb: (entry.filesystem ?? '').toUpperCase().includes('FAT') ? 3500 : 0,
            encryptionOverride: 'inherit',
            autoCatchUpOnAttach: true,
          });
        }
        await saveAppConfig(config);
        console.log(`Registered External Drive "${entry.friendlyName}" (driveId=${entry.driveId}, mount=${entry.lastMountPoint})`);
        return 0;
      }

      const volumes = await listMountedVolumes();
      const resolved = await resolveRegisteredExternalDrives(config.profile.externalDrives, volumes);
      if (jsonMode) {
        console.log(JSON.stringify({ registered: resolved, mounted: volumes }, null, 2));
        return 0;
      }
      console.log('Registered External Drives:');
      if (resolved.length === 0) {
        console.log('  (none registered — use `backup-bridge drives register <P:\\> --name "External Backup Drive"`)');
      } else {
        console.log(
          renderTable(
            ['Friendly Name', 'Status', 'Mount', 'FS', 'Free / Total', 'Drive ID'],
            resolved.map((r) => [
              r.registry.friendlyName,
              r.connected ? 'CONNECTED' : 'DETACHED',
              r.currentRootPath ?? r.registry.lastMountPoint ?? '-',
              r.registry.filesystem ?? '-',
              `${formatBytes(r.registry.freeBytes ?? 0)} / ${formatBytes(r.registry.sizeBytes ?? 0)}`,
              r.registry.driveId.slice(0, 8),
            ])
          )
        );
      }
      return 0;
    }

    case 'destinations': {
      if (sub === 'detect') {
        const detected = await detectAvailableDestinations();
        if (jsonMode) {
          console.log(JSON.stringify(detected, null, 2));
          return 0;
        }
        console.log(
          renderTable(
            ['Provider', 'Suggested Name', 'Status', 'Path', 'Notes'],
            detected.map((d) => [d.type, d.suggestedName, d.locked ? 'LOCKED' : d.available ? 'READY' : 'OFFLINE', d.rootPath, d.notes ?? ''])
          )
        );
        return 0;
      }
      const config = await loadAppConfig();
      console.log(jsonMode ? JSON.stringify(config.profile.destinations, null, 2) : renderTable(['ID', 'Name', 'Type', 'Enabled', 'Subpath'], config.profile.destinations.map((d) => [d.id, d.name, d.type, String(d.enabled), d.subpath])));
      return 0;
    }

    case 'repos': {
      const config = await loadAppConfig();
      const gitBin = await findGitExecutable(config.machine.gitPath);
      if (!gitBin) throw new Error('Git executable not found.');
      const roots = Object.values(config.machine.sourceBindings).flat().map(expandUserPath);
      const repos = await discoverGitRepos(roots);
      const runFsck = hasFlag(allArgs, '--fsck');
      const health = [];
      for (const r of repos) {
        health.push(await inspectGitRepoHealth(r, gitBin, { runFsck }));
      }
      if (jsonMode) {
        console.log(JSON.stringify(health, null, 2));
        return 0;
      }
      if (health.length === 0) {
        console.log('No Git repositories discovered under configured source bindings.');
        return 0;
      }
      console.log(
        renderTable(
          ['Repository', 'Branch', 'Dirty', 'Unpushed', 'Locks/Ops', 'fsck'],
          health.map((h) => [
            h.repoName,
            h.branch,
            String(h.dirtyCount + h.untrackedCount),
            String(h.unpushedCount),
            [...h.activeLocks, ...h.inProgressOps].join(',') || 'clean',
            h.fsckStatus ?? '-',
          ])
        )
      );
      return 0;
    }

    case 'schedule': {
      const config = await loadAppConfig();
      const cliEntry = path.resolve(import.meta.dirname, 'index.js');
      if (sub === 'inspect' || !sub) {
        const items = await inspectExternalSchedules(cliEntry);
        if (jsonMode) {
          console.log(JSON.stringify(items, null, 2));
          return 0;
        }
        if (items.length === 0) {
          console.log('No Backup Bridge or legacy scheduled tasks found in OS scheduler.');
          return 0;
        }
        console.log(
          renderTable(
            ['Task Name', 'Engine', 'State', 'Next Run', 'Last Result', 'Health'],
            items.map((i) => [
              i.taskName,
              i.engine,
              i.state,
              i.nextRunAt?.slice(0, 19) ?? '-',
              i.lastResult ?? '-',
              i.healthy ? 'OK' : i.issues.join('; '),
            ])
          )
        );
        return 0;
      }
      if (sub === 'sync') {
        const res = await syncSchedulesToOs(config.profile.schedules, cliEntry);
        console.log(`Synced ${res.synced.length} schedule(s) via ${res.engine}: ${res.synced.join(', ')}`);
        for (const n of res.notes) console.log(`  - ${n}`);
        return 0;
      }
      if (sub === 'test') {
        const id = rest[0] ?? config.profile.schedules[0]?.id;
        if (!id) throw new Error('Specify a schedule ID to test.');
        const res = await triggerOsScheduleNow(id);
        console.log(`Triggered OS schedule "${res.taskName}" — check live status or logs for completion.`);
        return 0;
      }
      if (sub === 'remove-legacy') {
        const res = await removeLegacySchedules();
        console.log(`Removed legacy scheduled task(s): ${res.removed.join(', ')}`);
        return 0;
      }
      return 2;
    }

    case 'config': {
      const config = await loadAppConfig();
      if (sub === 'show' || !sub) {
        const dirs = resolveAppDirectories(config.machine.stagingPath);
        console.log(jsonMode ? JSON.stringify({ dirs, config }, null, 2) : `Config Dir: ${dirs.configDir}\nState Dir:  ${dirs.stateDir}\nMachine:    ${config.machine.machineName} (${config.machine.machineId})`);
        return 0;
      }
      if (sub === 'sync') {
        const cred = await loadMasterPassphrase();
        if (!cred) throw new Error('Master passphrase required for encrypted config sync.');
        if (hasFlag(allArgs, '--push')) {
          const res = await pushConfigToPrivateGitRepo(config, cred.passphrase, undefined, { force: hasFlag(allArgs, '--force') });
          console.log(res.message);
          return 0;
        }
        if (hasFlag(allArgs, '--pull')) {
          const res = await pullConfigFromPrivateGitRepo(config, cred.passphrase, { applyFleetProfile: hasFlag(allArgs, '--apply') });
          console.log(res.message);
          return 0;
        }
      }
      if (sub === 'restore') {
        const from = getFlag(allArgs, '--from');
        if (!from) throw new Error('Usage: backup-bridge config restore --from <path-to-bbcfg-or-folder> [--apply]');
        const cred = await loadMasterPassphrase();
        if (!cred) throw new Error('Master passphrase required to decrypt .bbcfg.');
        let targetFile = expandUserPath(from);
        const stat = await fsp.stat(targetFile);
        if (stat.isDirectory()) {
          const revs = await listConfigVaultRevisions(targetFile);
          const latest = revs.find((r) => r.fileName === 'fleet-profile.latest.bbcfg') ?? revs[0];
          if (!latest) throw new Error(`No .bbcfg snapshots found under ${targetFile}`);
          targetFile = latest.filePath;
        }
        const bundle = await restoreConfigFromBbcfgFile(targetFile, cred.passphrase, { applyToDisk: hasFlag(allArgs, '--apply') });
        console.log(`Decrypted ${bundle.kind} from ${bundle.machineName} (saved ${bundle.savedAt}). Applied: ${hasFlag(allArgs, '--apply')}`);
        return 0;
      }
      return 2;
    }

    case 'fleet': {
      const config = await loadAppConfig();
      const catalog = new BackupCatalog();
      try {
        const cred = await loadMasterPassphrase();
        const externalSchedules = await inspectExternalSchedules(path.resolve(import.meta.dirname, 'index.js')).catch(() => []);
        const fleet = await collectFleetStatusesFromDestinations(config, catalog, cred?.passphrase, {
          externalSchedules,
          pullGitRepo: config.profile.configSync.gitRepo.enabled,
        });
        if (jsonMode) {
          console.log(JSON.stringify(fleet, null, 2));
          return 0;
        }
        console.log(
          renderTable(
            ['Machine', 'OS', 'Status', 'Last Backup', 'Scheduled Jobs', 'Snapshots', 'Key ID', 'Via'],
            fleet.map((f) => {
              const scheds = f.schedules ?? [];
              const enabledScheds = scheds.filter((s) => s.enabled);
              const healthyScheds = enabledScheds.filter((s) => s.healthy);
              const schedSummary =
                enabledScheds.length === 0 ? '-' : `${healthyScheds.length}/${enabledScheds.length} OK`;
              return [
                f.machineName,
                f.os,
                f.lastRunStatus,
                formatRelativeAge(f.lastSuccessfulBackupAt),
                schedSummary,
                String(f.totalSnapshots),
                f.keyId ?? '-',
                f.discoveredVia ?? '-',
              ];
            })
          )
        );
        return 0;
      } finally {
        catalog.close();
      }
    }

    case 'cloud-pull': {
      const config = await loadAppConfig();
      if (sub === 'audit') {
        const entries = await listRcloneAuditEntries(30);
        if (jsonMode) {
          console.log(JSON.stringify(entries, null, 2));
          return 0;
        }
        if (entries.length === 0) {
          console.log('No rclone activity recorded.');
          return 0;
        }
        console.log(
          renderTable(
            ['Time', 'Job', 'Status', 'Mode', 'Source -> Target'],
            entries.map((e) => [
              e.ts.slice(0, 19).replace('T', ' '),
              e.jobName,
              e.status.toUpperCase(),
              e.dryRun ? 'dry-run' : 'pull',
              `${e.sourceSpec} -> ${e.targetPath || '-'}`,
            ])
          )
        );
        return 0;
      }
      if (sub === 'remotes') {
        if (!config.profile.toolSecurity?.allowRclone) {
          console.log('rclone is disabled by Tool Security settings (enable allowRclone in config or Desktop GUI -> Software & Security).');
          return 0;
        }
        const remotes = await listRcloneRemotes(config.machine.rclonePath, true);
        console.log(remotes.length ? remotes.join('\n') : 'No rclone remotes configured (run `rclone config`).');
        return 0;
      }
      if (sub === 'run') {
        const jobId = getFlag(allArgs, '--job');
        const dry = hasFlag(allArgs, '--dry-run');
        const jobs = config.profile.cloudPullJobs.filter((j) => j.enabled && (!jobId || j.id === jobId));
        if (jobs.length === 0) {
          console.log('No enabled Cloud Pull jobs configured.');
          return 0;
        }
        let failures = 0;
        for (const job of jobs) {
          const res = await runCloudPullJob(job, config, { dryRun: dry });
          console.log(`[${res.success ? 'OK' : 'FAIL'}] ${res.jobName} (${res.provider}) -> ${res.targetPath ?? res.error}`);
          if (!res.success) failures++;
        }
        return failures > 0 ? 1 : 0;
      }
      return 2;
    }

    case 'approvals': {
      const config = await loadAppConfig();
      if (!sub || sub === 'list') {
        const approvals = await listPendingApprovals(config.machine.stagingPath);
        if (jsonMode) {
          console.log(JSON.stringify(approvals, null, 2));
          return 0;
        }
        if (approvals.length === 0) {
          console.log('No pending live-change approvals.');
          return 0;
        }
        console.log(
          renderTable(
            ['ID', 'Kind', 'Group', 'Destination', 'Changed Files', 'Created'],
            approvals.map((a) => [
              a.id,
              a.kind,
              a.sourceGroupName,
              a.destinationName,
              String(a.liveChangedFiles.length),
              formatRelativeAge(a.createdAt),
            ]),
          ),
        );
        for (const a of approvals) {
          console.log(`\n${a.id} (${a.sourceGroupName} -> ${a.destinationName}): ${a.reason}`);
          for (const f of a.liveChangedFiles.slice(0, 10)) {
            console.log(`  - ${f.relPath}`);
          }
        }
        return 0;
      }
      if (sub === 'approve') {
        const id = rest[0] ?? getFlag(allArgs, '--id');
        if (!id) throw new Error('Usage: backup-bridge approvals approve <id>');
        const res = await approvePendingApproval(id, async (msg) => console.log(`[approve] ${msg}`));
        console.log(res.message);
        return 0;
      }
      if (sub === 'discard') {
        const id = rest[0] ?? getFlag(allArgs, '--id');
        if (!id) throw new Error('Usage: backup-bridge approvals discard <id> [--keep-staging]');
        const res = await discardPendingApproval(id, !hasFlag(allArgs, '--keep-staging'));
        console.log(res.message);
        return 0;
      }
      return 2;
    }

    case 'staging': {
      const config = await loadAppConfig();
      if (!sub || sub === 'list') {
        const items = await inspectStagingData(config, { measureSizes: hasFlag(allArgs, '--sizes') });
        if (jsonMode) {
          console.log(JSON.stringify(items, null, 2));
          return 0;
        }
        if (items.length === 0) {
          console.log('No leftover staging data found.');
          return 0;
        }
        console.log(
          renderTable(
            ['Kind', 'Label', 'Size', 'Files', 'Modified', 'Path'],
            items.map((it) => [
              it.kind,
              it.label,
              it.sizeBytes !== undefined ? formatBytes(it.sizeBytes) : '(run with --sizes)',
              it.fileCount !== undefined ? String(it.fileCount) : '-',
              formatRelativeAge(it.modifiedAt),
              it.path,
            ]),
          ),
        );
        return 0;
      }
      if (sub === 'clear') {
        if (hasFlag(allArgs, '--all')) {
          const res = await clearAllStaging(config);
          console.log(`Cleared ${res.cleared} staging item(s).`);
          for (const e of res.errors) console.error(`WARN: ${e}`);
          return res.errors.length > 0 ? 1 : 0;
        }
        const target = getFlag(allArgs, '--path') ?? rest[0];
        if (!target) throw new Error('Usage: backup-bridge staging clear --all | --path <staging-path>');
        const res = await clearStagingItem(config, target);
        console.log(`Cleared ${res.kind}: ${res.removedPath}`);
        return 0;
      }
      return 2;
    }

    case 'doctor': {
      const config = await loadAppConfig();
      const dirs = resolveAppDirectories(config.machine.stagingPath);
      const [pass, git, sevenZip, restic, rclone, freeStaging, detected, schedules, pending, approvals] = await Promise.all([
        getPassphraseStatus(),
        findGitExecutable(config.machine.gitPath),
        findSevenZipExecutable(config.machine.sevenZipPath),
        findResticExecutable(config.machine.resticPath),
        findRcloneExecutable(config.machine.rclonePath),
        getAvailableDiskBytes(dirs.stagingDir),
        detectAvailableDestinations(),
        inspectExternalSchedules(),
        listPendingDeliveries(),
        listPendingApprovals(config.machine.stagingPath),
      ]);
      const report = {
        node: process.version,
        os: config.machine.os,
        configDir: dirs.configDir,
        stateDir: dirs.stateDir,
        stagingDir: dirs.stagingDir,
        stagingFreeBytes: freeStaging,
        passphrase: pass,
        tools: { git, sevenZip, restic, rclone },
        toolSecurity: config.profile.toolSecurity,
        liveChangePolicy: config.profile.liveChangePolicy,
        maxLiveChangedFiles: config.profile.maxLiveChangedFiles,
        detectedDestinations: detected.length,
        osSchedules: schedules.length,
        pendingDeliveries: pending.length,
        pendingApprovals: approvals.length,
      };
      if (jsonMode) {
        console.log(JSON.stringify(report, null, 2));
        return 0;
      }
      console.log('Backup Bridge Environment Diagnostics');
      console.log('-------------------------------------');
      console.log(`Node.js:      ${process.version}`);
      console.log(`Config Dir:   ${dirs.configDir}`);
      console.log(`State Dir:    ${dirs.stateDir}`);
      console.log(`Staging Dir:  ${dirs.stagingDir} (${freeStaging !== null ? `${formatBytes(freeStaging)} free` : 'unknown'})`);
      console.log(`Passphrase:   ${pass.configured ? `SET (${pass.backend}, keyId=${pass.keyIdShort})` : 'NOT SET'}`);
      console.log(`Git:          ${git ?? 'missing'}`);
      console.log(`7-Zip:        ${sevenZip ?? 'optional (not found)'}`);
      console.log(`Restic:       ${restic ?? 'optional (not found)'} [${config.profile.toolSecurity?.allowRestic ? 'ENABLED' : 'DISABLED by policy'}]`);
      console.log(`Rclone:       ${rclone ?? 'optional (not found)'} [${config.profile.toolSecurity?.allowRclone ? 'ENABLED' : 'DISABLED by policy'}]`);
      console.log(`Live Policy:  ${config.profile.liveChangePolicy} (max ${config.profile.maxLiveChangedFiles} live-changed files)`);
      console.log(`Destinations: ${detected.length} auto-detected on this machine`);
      console.log(`OS Schedules: ${schedules.length} task(s) detected`);
      console.log(`Pending Jobs: ${pending.length} resumable delivery checkpoint(s), ${approvals.length} pending approval(s)`);
      return 0;
    }

    default:
      console.error(`Unknown command: ${cmd}`);
      printHelp();
      return 2;
  }
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectEntry) {
  runCli(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
