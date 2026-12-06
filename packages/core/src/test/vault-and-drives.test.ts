import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertFormatAllowedForDestination,
  createDefaultMachineConfig,
  createDefaultProfileConfig,
  listConfigVaultRevisions,
  pullConfigFromPrivateGitRepo,
  pushConfigToPrivateGitRepo,
  registerExternalDrive,
  resolveRegisteredExternalDrives,
  restoreConfigFromBbcfgFile,
  selectSnapshotsToPrune,
  syncConfigToDestinationVault,
  type AppConfig,
  type FleetMachineStatus,
  type MountedVolumeInfo,
  type SnapshotFileEntry,
} from '../index.js';

test('Channel A Destination Config Vault encrypts, prunes revisions, and restores cleanly', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-vault-a-'));
  const prevHome = process.env.BACKUP_BRIDGE_HOME;
  process.env.BACKUP_BRIDGE_HOME = path.join(tmp, 'home');
  try {
    const pass = 'vault-passphrase-super-secret-2026';
    const config: AppConfig = {
      profile: { ...createDefaultProfileConfig(), configSync: { syncToDestinations: true, keepRevisions: 2, gitRepo: { enabled: false, encryptFleetStatus: true, autoPushOnConfigChange: true, autoPushAfterBackup: true, autoPullOnStart: true } } },
      machine: { ...createDefaultMachineConfig(), machineName: 'WIN-DESKTOP' },
    };
    const destRoot = path.join(tmp, 'cloud', 'Backup-Bridge');
    await syncConfigToDestinationVault(destRoot, config, pass);

    const revisions = await listConfigVaultRevisions(destRoot);
    assert.ok(revisions.length >= 2);
    const latestProfile = revisions.find((r) => r.fileName === 'fleet-profile.latest.bbcfg');
    assert.ok(latestProfile);

    // Ensure ciphertext contains zero plaintext markers
    const raw = await fsp.readFile(latestProfile.filePath);
    assert.equal(raw.subarray(0, 4).toString('ascii'), 'BBCF');
    assert.equal(raw.includes(Buffer.from('WIN-DESKTOP')), false);

    const restored = await restoreConfigFromBbcfgFile(latestProfile.filePath, pass, { applyToDisk: false });
    assert.equal(restored.kind, 'fleet-profile');
    assert.equal(restored.profile?.defaultFormat, 'tar-zst-bbx');
  } finally {
    if (prevHome === undefined) delete process.env.BACKUP_BRIDGE_HOME;
    else process.env.BACKUP_BRIDGE_HOME = prevHome;
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('Channel B Private Config Git Repo auto encrypts on push, deduplicates unchanged config, and decrypts on pull across machines', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-vault-git-'));
  const prevHome = process.env.BACKUP_BRIDGE_HOME;
  process.env.BACKUP_BRIDGE_HOME = path.join(tmp, 'home-a');
  try {
    const bareRemote = path.join(tmp, 'private-config.git');
    await fsp.mkdir(bareRemote, { recursive: true });
    execFileSync('git', ['init', '--bare', '-b', 'main', bareRemote]);

    const pass = 'shared-fleet-master-passphrase-2026!';
    const configA: AppConfig = {
      profile: {
        ...createDefaultProfileConfig(),
        staleAfterHours: 24,
        configSync: {
          syncToDestinations: true,
          keepRevisions: 5,
          gitRepo: {
            enabled: true,
            encryptFleetStatus: true,
            autoPushOnConfigChange: true,
            autoPushAfterBackup: true,
            autoPullOnStart: true,
          },
        },
      },
      machine: {
        ...createDefaultMachineConfig(),
        machineName: 'DESKTOP-WIN',
        configGitRemoteUrl: bareRemote,
      },
    };

    const fleetA: FleetMachineStatus = {
      schemaVersion: 2,
      machineId: configA.machine.machineId,
      machineName: 'DESKTOP-WIN',
      os: 'windows',
      updatedAt: new Date().toISOString(),
      lastRunStatus: 'success',
      lastSuccessfulBackupAt: new Date().toISOString(),
      totalSnapshots: 5,
      totalBackupBytes: 123456,
      staleAfterHours: 24,
      destinations: [],
      warnings: [],
    };

    const repoDirA = path.join(tmp, 'clone-a');
    let usedOfflineTransport = false;
    let push1;
    try {
      push1 = await pushConfigToPrivateGitRepo(configA, pass, fleetA, { repoDirOverride: repoDirA });
    } catch (err) {
      // Windows AppContainer sandboxes block MSYS2 sh.exe used by local `git push`;
      // fall back to offline commit + git bundle transfer to still verify 100% of crypto, dedup & pull.
      if (!String(err).includes('NtCreateDirectoryObject')) throw err;
      usedOfflineTransport = true;
      await fsp.rm(repoDirA, { recursive: true, force: true });
      await fsp.mkdir(repoDirA, { recursive: true });
      execFileSync('git', ['init', '-b', 'main', repoDirA]);
      execFileSync('git', ['remote', 'add', 'origin', bareRemote], { cwd: repoDirA });
      push1 = await pushConfigToPrivateGitRepo(configA, pass, fleetA, {
        repoDirOverride: repoDirA,
        skipNetworkPush: true,
      });
    }
    assert.equal(push1.action, 'pushed');
    assert.ok(push1.committedFiles.includes('config/fleet-profile.bbcfg'));
    assert.ok(push1.committedFiles.some((f) => f.endsWith('.status.bbcfg')));

    // Confirm ZERO plaintext JSON exists in clone-a working tree
    const filesInRepoA = [
      path.join(repoDirA, 'config', 'fleet-profile.bbcfg'),
      ...fs.readdirSync(path.join(repoDirA, 'fleet')).map((f) => path.join(repoDirA, 'fleet', f)),
    ];
    for (const file of filesInRepoA) {
      const buf = await fsp.readFile(file);
      assert.equal(buf.subarray(0, 4).toString('ascii'), 'BBCF');
      assert.equal(buf.includes(Buffer.from('DESKTOP-WIN')), false);
    }

    // Second push with unchanged config & no new fleet status must skip (no noisy commits!)
    const push2 = await pushConfigToPrivateGitRepo(configA, pass, undefined, {
      repoDirOverride: repoDirA,
      skipNetworkPush: usedOfflineTransport,
    });
    assert.equal(push2.action, 'skipped-unchanged');

    // Machine B (Linux MacBook) pulls & decrypts automatically!
    process.env.BACKUP_BRIDGE_HOME = path.join(tmp, 'home-b');
    const configB: AppConfig = {
      profile: {
        ...createDefaultProfileConfig(),
        staleAfterHours: 36,
        configSync: configA.profile.configSync,
      },
      machine: {
        ...createDefaultMachineConfig(),
        machineName: 'MACBOOK-LINUX',
        os: 'linux',
        configGitRemoteUrl: bareRemote,
      },
    };
    const repoDirB = path.join(tmp, 'clone-b');
    if (usedOfflineTransport) {
      const bundleFile = path.join(tmp, 'sync.bundle');
      execFileSync('git', ['bundle', 'create', bundleFile, '--all'], { cwd: repoDirA });
      execFileSync('git', ['clone', bundleFile, repoDirB]);
    }
    const pullRes = await pullConfigFromPrivateGitRepo(configB, pass, {
      applyFleetProfile: true,
      repoDirOverride: repoDirB,
      skipNetworkPull: usedOfflineTransport,
    });
    assert.equal(pullRes.action, 'pulled');
    assert.equal(pullRes.pulledProfileUpdated, true);
    assert.equal(configB.profile.staleAfterHours, 24);
    assert.equal(pullRes.discoveredFleetStatuses.length, 1);
    assert.equal(pullRes.discoveredFleetStatuses[0]?.machineName, 'DESKTOP-WIN');

    // GitHub / GitHub Desktop boilerplate (.gitattributes, LICENSE) must be allowed,
    // while unexpected plaintext files (like secrets.json) MUST still be blocked!
    await fsp.writeFile(path.join(repoDirA, '.gitattributes'), '* text=auto\n');
    await fsp.writeFile(path.join(repoDirA, 'LICENSE'), 'MIT\n');
    const pushWithGitAttr = await pushConfigToPrivateGitRepo(configA, pass, fleetA, {
      force: true,
      repoDirOverride: repoDirA,
      skipNetworkPush: usedOfflineTransport,
    });
    assert.equal(pushWithGitAttr.action, 'pushed');

    await fsp.writeFile(path.join(repoDirA, 'leaked.json'), '{"secret":true}\n');
    await assert.rejects(
      pushConfigToPrivateGitRepo(configA, pass, fleetA, {
        force: true,
        repoDirOverride: repoDirA,
        skipNetworkPush: usedOfflineTransport,
      }),
      /Pre-push guard blocked unexpected plaintext file/
    );
  } finally {
    if (prevHome === undefined) delete process.env.BACKUP_BRIDGE_HOME;
    else process.env.BACKUP_BRIDGE_HOME = prevHome;
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('3-tier External Drive identity survives drive-letter reassignment and detects detached drives', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-drive-id-'));
  try {
    const driveMount = path.join(tmp, 'SimDriveP');
    await fsp.mkdir(driveMount, { recursive: true });
    const entry = await registerExternalDrive(driveMount, 'External Backup Drive 5TB');
    assert.ok(entry.driveId);

    // Simulate drive moved to a totally different mount letter (E:\) carrying the same marker!
    const marker = JSON.parse(
      await fsp.readFile(path.join(driveMount, 'Backup-Bridge', '.backup-bridge-drive.json'), 'utf8')
    );
    const simulatedSwappedVolumes: MountedVolumeInfo[] = [
      {
        mountPoint: 'E:\\',
        label: 'External Backup Drive',
        driveType: 'removable',
        filesystem: 'NTFS',
        totalBytes: 5_000_000_000_000,
        freeBytes: 4_000_000_000_000,
        volumeSerial: 'ABCD-1234',
        marker,
        isFat32: false,
      },
    ];

    const resolvedAttached = await resolveRegisteredExternalDrives([entry], simulatedSwappedVolumes);
    assert.equal(resolvedAttached[0]?.connected, true);
    assert.equal(resolvedAttached[0]?.currentRootPath, 'E:\\');
    assert.equal(resolvedAttached[0]?.backupBridgeRoot, path.join('E:\\', 'Backup-Bridge'));

    // Simulate drive unplugged (no matching volume & original mount deleted)
    await fsp.rm(driveMount, { recursive: true, force: true });
    const resolvedDetached = await resolveRegisteredExternalDrives([entry], []);
    assert.equal(resolvedDetached[0]?.connected, false);
    assert.equal(resolvedDetached[0]?.registry.friendlyName, 'External Backup Drive 5TB');
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('GFS Retention Policy & Cloud-Sync Format Guardrails', () => {
  const mkEntry = (iso: string): SnapshotFileEntry => ({
    stem: `bb_host_grp_${iso}`,
    timestamp: new Date(iso),
    files: [`bb_host_grp_${iso}.tar.zst.bbx`],
  });

  const entries: SnapshotFileEntry[] = [
    mkEntry('2026-11-30T01:30:00Z'),
    mkEntry('2026-11-29T01:30:00Z'),
    mkEntry('2026-11-28T01:30:00Z'),
    mkEntry('2026-11-20T01:30:00Z'),
    mkEntry('2026-10-15T01:30:00Z'),
    mkEntry('2026-09-10T01:30:00Z'),
  ];

  // Count policy keep 2 -> prunes 4
  const prunedCount = selectSnapshotsToPrune(entries, { mode: 'count', keepCount: 2 });
  assert.equal(prunedCount.length, 4);

  // GFS 2 daily / 1 weekly / 2 monthly -> preserves Nov 30, Nov 29 (daily), Oct 15 (2nd month), prunes older
  const prunedGfs = selectSnapshotsToPrune(entries, { mode: 'gfs', daily: 2, weekly: 1, monthly: 2 });
  assert.ok(prunedGfs.some((p) => p.stem.includes('2026-09-10')));
  assert.ok(!prunedGfs.some((p) => p.stem.includes('2026-11-30')));

  // Cloud-sync guardrails
  assert.throws(() => assertFormatAllowedForDestination('restic', 'google-drive', true), /Blocked unsafe/);
  assert.throws(() => assertFormatAllowedForDestination('restic', 'onedrive-personal', true), /Blocked unsafe/);
  assert.throws(() => assertFormatAllowedForDestination('encrypted-mirror', 'icloud', true), /Blocked unsafe/);
  assert.doesNotThrow(() => assertFormatAllowedForDestination('restic', 'external-drive', true));
  assert.doesNotThrow(() => assertFormatAllowedForDestination('tar-zst-bbx', 'google-drive', true));
});
