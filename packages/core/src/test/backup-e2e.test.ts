import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BackupCatalog,
  collectFleetStatusesFromDestinations,
  executeBackupRun,
  executeSafeRestore,
  inspectGitActivity,
  loadAppConfig,
  readLiveRunState,
  readLogTail,
  resolveAppDirectories,
  saveAppConfig,
  writeFleetHeartbeatToDestination,
  writeLiveRunState,
} from '../index.js';

test('End-to-end Backups Pro run: encrypt, git fsck, privacy check, detached drive handling, smart skip, lock detection, fleet sync, and safe restore', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-e2e-'));
  const prevHome = process.env.BACKUPS_PRO_HOME;
  const prevPass = process.env.BACKUPS_PRO_PASSPHRASE;
  const prevToasts = process.env.BACKUPS_PRO_DISABLE_TOASTS;

  process.env.BACKUPS_PRO_HOME = path.join(tmp, 'bb-home');
  process.env.BACKUPS_PRO_PASSPHRASE = 'e2e-strong-master-passphrase-2026!';
  process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';

  try {
    // 1. Create a real Git repo with hidden secret file & excluded node_modules
    const projectsRoot = path.join(tmp, 'src-projects');
    const repoDir = path.join(projectsRoot, 'alpha-service');
    await fsp.mkdir(path.join(repoDir, 'src'), { recursive: true });
    await fsp.mkdir(path.join(repoDir, 'node_modules', 'dummy-pkg'), { recursive: true });

    const secretFilename = 'confidential-blueprint-99.txt';
    const secretContent = 'TOP-SECRET-CONTENT-MARKER-88412';
    await fsp.writeFile(path.join(repoDir, 'src', secretFilename), `${secretContent}\n`, 'utf8');
    await fsp.writeFile(path.join(repoDir, '.secret'), 'hidden-env-value\n', 'utf8');
    await fsp.writeFile(path.join(repoDir, 'node_modules', 'dummy-pkg', 'index.js'), 'module.exports = 1;\n', 'utf8');

    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
    execFileSync('git', ['add', 'src'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'initial commit'], { cwd: repoDir });

    // 2. Verify active Git lock detection
    const lockFile = path.join(repoDir, '.git', 'index.lock');
    await fsp.writeFile(lockFile, '', 'utf8');
    const actLocked = await inspectGitActivity(repoDir);
    assert.ok(actLocked.activeLocks.includes('index.lock'));
    await fsp.rm(lockFile, { force: true });

    // 3. Configure Backups Pro with 1 reachable cloud folder + 1 detached external USB drive
    const cloudDir = path.join(tmp, 'sim-gdrive');
    await fsp.mkdir(cloudDir, { recursive: true });

    const config = await loadAppConfig();
    config.machine.machineName = 'TEST-WIN-PC';
    config.machine.sourceBindings = { 'git-projects': [projectsRoot] };
    config.machine.destinationBindings = { 'dest-cloud': cloudDir };
    config.profile.verificationMode = 'paranoid'; // exercises full extract + SHA-256 + git fsck!
    config.profile.destinations = [
      {
        id: 'dest-cloud',
        name: 'Simulated Google Drive',
        type: 'google-drive',
        enabled: true,
        required: false,
        subpath: 'Backups-Pro',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
      {
        id: 'dest-usb-offline',
        name: 'Offline External Drive',
        type: 'external-drive',
        enabled: true,
        required: false,
        subpath: 'Backups-Pro',
        driveId: 'deadbeef-0000-4000-8000-000000000001',
        retention: { mode: 'gfs', daily: 7, weekly: 4, monthly: 6 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    config.profile.externalDrives = [
      {
        driveId: 'deadbeef-0000-4000-8000-000000000001',
        friendlyName: 'Offline External Drive',
        registeredAt: new Date().toISOString(),
      },
    ];
    config.profile.sourceGroups = [
      {
        id: 'git-projects',
        name: 'Git Projects',
        enabled: true,
        format: 'tar-zst-bbx',
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: ['dest-cloud', 'dest-usb-offline'],
      },
    ];
    await saveAppConfig(config);

    // 4. Execute real backup run
    const progress: string[] = [];
    const res1 = await executeBackupRun({ trigger: 'manual-cli', onProgress: (s) => progress.push(s.message) });
    assert.ok(progress.some((line) => /^Scanned \d+ files/.test(line)));
    assert.ok(progress.some((line) => line.includes('Folder 1/1')));
    assert.ok(progress.some((line) => /^Packed \d+ files/.test(line)));
    const log = await readLogTail(res1.run.logFile!);
    assert.ok(log.some((line) => line.message.includes('Folder 1/1')));
    assert.ok(log.some((line) => line.message.startsWith('Encrypting')));
    assert.equal(res1.snapshots.length, 1);
    const snap = res1.snapshots[0]!;
    assert.equal(snap.verification, 'passed-full');
    assert.equal(snap.gitFsck, 'passed');
    assert.equal(snap.gitRepoCount, 1);
    assert.equal(snap.copies.find((c) => c.destinationId === 'dest-cloud')?.status, 'synced');
    assert.equal(snap.copies.find((c) => c.destinationId === 'dest-usb-offline')?.status, 'offline-pending');

    // 5. Privacy guarantee: ZERO secret filenames or contents leaked into Cloud folder (manifest OR ciphertext!)
    const destGroupDir = path.join(cloudDir, 'Backups-Pro', 'TEST-WIN-PC', 'Git-Projects');
    const destFiles = await fsp.readdir(destGroupDir);
    const archiveLeaf = destFiles.find((f) => f.endsWith('.bbx'));
    const manifestLeaf = destFiles.find((f) => f.endsWith('.manifest.json'));
    assert.ok(archiveLeaf, 'Encrypted .bbx archive missing in destination');
    assert.ok(manifestLeaf, 'Safe .manifest.json missing in destination');

    const manifestText = await fsp.readFile(path.join(destGroupDir, manifestLeaf), 'utf8');
    assert.equal(manifestText.includes(secretFilename), false);
    assert.equal(manifestText.includes(secretContent), false);
    assert.equal(manifestText.includes('node_modules'), false);

    const archiveRaw = await fsp.readFile(path.join(destGroupDir, archiveLeaf));
    assert.equal(archiveRaw.includes(Buffer.from(secretContent)), false);
    assert.equal(archiveRaw.includes(Buffer.from(secretFilename)), false);

    // 6. Smart Skip-If-Unchanged: second run with no edits produces 0 new snapshots
    const res2 = await executeBackupRun({ trigger: 'manual-cli' });
    assert.equal(res2.snapshots.length, 0);

    // 7. 3-Machine Fleet aggregation: inject a simulated Linux MacBook heartbeat into _fleet/
    await writeFleetHeartbeatToDestination(path.join(cloudDir, 'Backups-Pro'), {
      schemaVersion: 2,
      machineId: 'linux-macbook-uuid-0001',
      machineName: 'MACBOOK-LINUX',
      os: 'linux',
      updatedAt: new Date().toISOString(),
      lastRunStatus: 'success',
      lastSuccessfulBackupAt: new Date().toISOString(),
      totalSnapshots: 3,
      totalBackupBytes: 42000,
      staleAfterHours: 36,
      destinations: [],
      warnings: [],
    });

    const catalog = new BackupCatalog();
    try {
      const dirs = resolveAppDirectories();
      assert.equal(catalog.acquireRunLock(dirs.lockDir), true);
      try {
        await assert.rejects(executeBackupRun({ dryRun: true }), /already running/);
      } finally {
        catalog.releaseRunLock(dirs.lockDir);
      }

      const deadPid = Number(execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }));
      const runId = 'interrupted-test-run';
      catalog.upsertRun({ ...res1.run, id: runId, status: 'running', finishedAt: undefined });
      await writeLiveRunState({ active: true, runId, pid: deadPid, stage: 'archiving', percent: 45,
        message: 'Packing', updatedAt: new Date().toISOString(), warnings: [] });
      await fsp.mkdir(dirs.lockDir);
      await fsp.writeFile(path.join(dirs.lockDir, 'pid'), String(deadPid));
      const interrupted = await readLiveRunState(catalog);
      assert.equal(interrupted.active, false);
      assert.equal(interrupted.stage, 'error');
      assert.match(interrupted.message, /stopped during archiving/);
      assert.equal(catalog.listRuns().find((run) => run.id === runId)?.status, 'failed');
      assert.equal(JSON.parse(await fsp.readFile(dirs.liveStatePath, 'utf8')).active, false);
      assert.equal(fs.existsSync(dirs.lockDir), false);

      const fleet = await collectFleetStatusesFromDestinations(config, catalog);
      assert.ok(fleet.some((m) => m.machineName === 'TEST-WIN-PC'));
      assert.ok(fleet.some((m) => m.machineName === 'MACBOOK-LINUX' && m.os === 'linux'));
    } finally {
      catalog.close();
    }

    // 8. Safe Restore: refuses overwriting live source; succeeds into clean new folder & preserves .secret
    const archiveFull = path.join(destGroupDir, archiveLeaf);
    await assert.rejects(
      () => executeSafeRestore({ archivePath: archiveFull, destinationDir: projectsRoot }),
      /Refusing to restore directly inside live source/
    );

    const restoredDir = path.join(tmp, 'restored-clean');
    const restoreRes = await executeSafeRestore({ archivePath: archiveFull, destinationDir: restoredDir });
    assert.equal(restoreRes.manifestChecked, true);
    assert.equal(restoreRes.gitReposChecked, 1);
    assert.equal(
      await fsp.readFile(path.join(restoredDir, 'alpha-service', 'src', secretFilename), 'utf8'),
      `${secretContent}\n`
    );
    assert.equal(await fsp.readFile(path.join(restoredDir, 'alpha-service', '.secret'), 'utf8'), 'hidden-env-value\n');
    assert.equal(fs.existsSync(path.join(restoredDir, 'alpha-service', 'node_modules')), false);
  } finally {
    if (prevHome === undefined) delete process.env.BACKUPS_PRO_HOME;
    else process.env.BACKUPS_PRO_HOME = prevHome;
    if (prevPass === undefined) delete process.env.BACKUPS_PRO_PASSPHRASE;
    else process.env.BACKUPS_PRO_PASSPHRASE = prevPass;
    if (prevToasts === undefined) delete process.env.BACKUPS_PRO_DISABLE_TOASTS;
    else process.env.BACKUPS_PRO_DISABLE_TOASTS = prevToasts;
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
