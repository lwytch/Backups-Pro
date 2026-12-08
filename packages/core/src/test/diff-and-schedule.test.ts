import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  DIFF_META_FILENAME,
  applyRetentionInDirectory,
  decodeWindowsTaskResult,
  executeBackupRun,
  executeSafeRestore,
  findGitExecutable,
  loadAppConfig,
  saveAppConfig,
  validateSchedule,
  type DiffArchiveMetadata,
  type ScheduleConfig,
} from '../index.js';

const execFileAsync = promisify(execFile);

function snapshotEnv(keys: string[]): Array<string | undefined> {
  return keys.map((k) => process.env[k]);
}

function restoreEnv(keys: string[], prev: Array<string | undefined>): void {
  keys.forEach((k, i) => {
    if (prev[i] === undefined) delete process.env[k];
    else process.env[k] = prev[i];
  });
}

test('differential encrypted backup packs only delta and executeSafeRestore auto-merges Base Full + Diff + deletions', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-diff-enc-'));
  const keys = [
    'BACKUPS_PRO_HOME',
    'BACKUPS_PRO_PASSPHRASE',
    'BACKUPS_PRO_FORCE_KEYFILE',
    'BACKUPS_PRO_DISABLE_TOASTS',
    'BACKUPS_PRO_DESKTOP',
  ];
  const prev = snapshotEnv(keys);
  try {
    process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
    process.env.BACKUPS_PRO_PASSPHRASE = 'diff-test-passphrase-2026!';
    process.env.BACKUPS_PRO_FORCE_KEYFILE = '1';
    process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';
    process.env.BACKUPS_PRO_DESKTOP = path.join(tmp, 'desktop');

    const src = path.join(tmp, 'source');
    const dst = path.join(tmp, 'destination');
    const restoreDir = path.join(tmp, 'restored');
    await fs.mkdir(path.join(src, 'sub'), { recursive: true });
    await fs.mkdir(dst, { recursive: true });

    await fs.writeFile(path.join(src, 'keep.txt'), 'unchanged-content-123456');
    await fs.writeFile(path.join(src, 'change.txt'), 'version-1');
    await fs.writeFile(path.join(src, 'remove.txt'), 'will-be-deleted');
    await fs.writeFile(path.join(src, 'sub', 'nested-remove.txt'), 'nested-deleted');

    // Optional real git repo inside source so restore also verifies git fsck across merged base + diff
    const gitBin = await findGitExecutable();
    const repoDir = path.join(src, 'sample-repo');
    if (gitBin) {
      await fs.mkdir(repoDir, { recursive: true });
      await execFileAsync(gitBin, ['init'], { cwd: repoDir });
      await execFileAsync(gitBin, ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
      await execFileAsync(gitBin, ['config', 'user.name', 'Test'], { cwd: repoDir });
      await fs.writeFile(path.join(repoDir, 'README.md'), 'v1\n');
      await execFileAsync(gitBin, ['add', '.'], { cwd: repoDir });
      await execFileAsync(gitBin, ['commit', '-m', 'init'], { cwd: repoDir });
    }

    const cfg = await loadAppConfig();
    cfg.profile.sourceGroups = [
      {
        id: 'git-projects',
        name: 'Git Projects',
        enabled: true,
        format: 'tar-zst-bbx',
        backupMode: 'differential',
        fullBackupIntervalDays: 7,
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: ['local'],
      },
    ];
    cfg.profile.verificationMode = 'balanced';
    cfg.machine.sourceBindings = { 'git-projects': [src] };
    cfg.machine.destinationBindings = { local: dst };
    cfg.profile.destinations = [
      {
        id: 'local',
        name: 'Local Vault',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'Backups-Pro',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    await saveAppConfig(cfg);

    // Run 1: No Base Full exists yet -> automatically creates Base Full
    const run1 = await executeBackupRun();
    assert.equal(run1.snapshots.length, 1);
    const fullSnap = run1.snapshots[0]!;
    assert.equal(fullSnap.backupMode, 'full');
    assert.ok(!fullSnap.archiveFile.includes('_diff'));

    // Run with zero changes -> smart skip (unchanged)
    const unchangedRun = await executeBackupRun();
    assert.equal(unchangedRun.snapshots.length, 0);
    assert.equal(unchangedRun.run.status, 'unchanged');

    // Mutate source: modify 1 file, add 1 file, delete 2 files, commit in git repo
    await fs.writeFile(path.join(src, 'change.txt'), 'version-2-updated');
    await fs.writeFile(path.join(src, 'added.txt'), 'brand-new-file');
    await fs.rm(path.join(src, 'remove.txt'));
    await fs.rm(path.join(src, 'sub', 'nested-remove.txt'));
    if (gitBin) {
      await fs.writeFile(path.join(repoDir, 'README.md'), 'v2\n');
      await execFileAsync(gitBin, ['add', '.'], { cwd: repoDir });
      await execFileAsync(gitBin, ['commit', '-m', 'update'], { cwd: repoDir });
    }

    // Run 2: Differential snapshot against fullSnap
    const run2 = await executeBackupRun();
    assert.equal(run2.snapshots.length, 1);
    const diffSnap = run2.snapshots[0]!;
    assert.equal(diffSnap.backupMode, 'differential');
    assert.equal(diffSnap.baseSnapshotId, fullSnap.id);
    assert.equal(diffSnap.baseArchiveFile, fullSnap.archiveFile);
    assert.ok(diffSnap.archiveFile.includes('_diff'));
    assert.ok((diffSnap.changedFileCount ?? 0) >= 2);
    assert.ok((diffSnap.deletedFileCount ?? 0) >= 2);

    // Resolve delivered differential archive path on destination
    const syncedCopy = diffSnap.copies.find((c) => c.status === 'synced' && c.mountPath);
    assert.ok(syncedCopy?.mountPath);
    const diffArchivePath = path.join(syncedCopy.mountPath, 'Backups-Pro', syncedCopy.relativePath);

    // Restore differential snapshot -> must auto-merge Base Full + Diff + Deletions!
    const restored = await executeSafeRestore({
      archivePath: diffArchivePath,
      destinationDir: restoreDir,
    });
    assert.equal(restored.manifestChecked, true);
    if (gitBin) {
      assert.equal(restored.gitReposChecked, 1);
      assert.equal(await fs.readFile(path.join(restoreDir, 'sample-repo', 'README.md'), 'utf8'), 'v2\n');
    }
    assert.equal(await fs.readFile(path.join(restoreDir, 'keep.txt'), 'utf8'), 'unchanged-content-123456');
    assert.equal(await fs.readFile(path.join(restoreDir, 'change.txt'), 'utf8'), 'version-2-updated');
    assert.equal(await fs.readFile(path.join(restoreDir, 'added.txt'), 'utf8'), 'brand-new-file');
    await assert.rejects(fs.access(path.join(restoreDir, 'remove.txt')));
    await assert.rejects(fs.access(path.join(restoreDir, 'sub', 'nested-remove.txt')));
    await assert.rejects(fs.access(path.join(restoreDir, DIFF_META_FILENAME)));
  } finally {
    restoreEnv(keys, prev);
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyRetentionInDirectory protects Base Full archives referenced by kept Differential snapshots', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-diff-ret-'));
  try {
    const oldFull = 'bb_HOST_Grp_2026-11-30_020000';
    const baseFull = 'bb_HOST_Grp_2026-12-01_020000';
    const diff1 = 'bb_HOST_Grp_2026-12-02_020000_diff';
    const diff2 = 'bb_HOST_Grp_2026-12-03_020000_diff';

    await fs.writeFile(path.join(tmp, `${oldFull}.tar.zst.bbx`), 'old');
    await fs.writeFile(
      path.join(tmp, `${oldFull}.manifest.json`),
      JSON.stringify({ backupMode: 'full', archiveFile: `${oldFull}.tar.zst.bbx` })
    );
    await fs.writeFile(path.join(tmp, `${baseFull}.tar.zst.bbx`), 'base');
    await fs.writeFile(
      path.join(tmp, `${baseFull}.manifest.json`),
      JSON.stringify({ backupMode: 'full', archiveFile: `${baseFull}.tar.zst.bbx` })
    );
    await fs.writeFile(path.join(tmp, `${diff1}.tar.zst.bbx`), 'd1');
    await fs.writeFile(
      path.join(tmp, `${diff1}.manifest.json`),
      JSON.stringify({ backupMode: 'differential', baseArchiveFile: `${baseFull}.tar.zst.bbx` })
    );
    await fs.writeFile(path.join(tmp, `${diff2}.tar.zst.bbx`), 'd2');
    await fs.writeFile(
      path.join(tmp, `${diff2}.manifest.json`),
      JSON.stringify({ backupMode: 'differential', baseArchiveFile: `${baseFull}.tar.zst.bbx` })
    );

    const { prunedFiles } = await applyRetentionInDirectory(tmp, { mode: 'count', keepCount: 2 });
    const remaining = (await fs.readdir(tmp)).sort();

    // oldFull MUST be pruned, while baseFull MUST be protected because kept diff1 & diff2 depend on it!
    assert.ok(prunedFiles.includes(`${oldFull}.tar.zst.bbx`));
    assert.ok(prunedFiles.includes(`${oldFull}.manifest.json`));
    assert.ok(!prunedFiles.includes(`${baseFull}.tar.zst.bbx`));
    assert.ok(remaining.includes(`${baseFull}.tar.zst.bbx`));
    assert.ok(remaining.includes(`${diff1}.tar.zst.bbx`));
    assert.ok(remaining.includes(`${diff2}.tar.zst.bbx`));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('schedule overrides control format, differential mode, and target destinations for plain-copy jobs', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-sched-ovr-'));
  const keys = [
    'BACKUPS_PRO_HOME',
    'BACKUPS_PRO_PASSPHRASE',
    'BACKUPS_PRO_FORCE_KEYFILE',
    'BACKUPS_PRO_DISABLE_TOASTS',
    'BACKUPS_PRO_DESKTOP',
  ];
  const prev = snapshotEnv(keys);
  try {
    process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
    delete process.env.BACKUPS_PRO_PASSPHRASE;
    process.env.BACKUPS_PRO_FORCE_KEYFILE = '1';
    process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';
    process.env.BACKUPS_PRO_DESKTOP = path.join(tmp, 'desktop');

    const src = path.join(tmp, 'source');
    const dstA = path.join(tmp, 'dest-a');
    const dstB = path.join(tmp, 'dest-b');
    await fs.mkdir(src, { recursive: true });
    await fs.mkdir(dstA, { recursive: true });
    await fs.mkdir(dstB, { recursive: true });
    await fs.writeFile(path.join(src, 'unchanged.txt'), 'same');
    await fs.writeFile(path.join(src, 'edit-me.txt'), 'before');
    await fs.writeFile(path.join(src, 'delete-me.txt'), 'gone');

    const cfg = await loadAppConfig();
    // Group defaults to encrypted tar-zst-bbx + full + both destinations
    cfg.profile.sourceGroups = [
      {
        id: 'git-projects',
        name: 'Git Projects',
        enabled: true,
        format: 'tar-zst-bbx',
        backupMode: 'full',
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: ['dest-a', 'dest-b'],
      },
    ];
    cfg.machine.sourceBindings = { 'git-projects': [src] };
    cfg.machine.destinationBindings = { 'dest-a': dstA, 'dest-b': dstB };
    cfg.profile.destinations = [
      {
        id: 'dest-a',
        name: 'Drive A',
        type: 'local-folder',
        enabled: true,
        required: false,
        subpath: 'A',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
      {
        id: 'dest-b',
        name: 'Drive B',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'B',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    const overrideSchedule: ScheduleConfig = {
      id: 'sched-plain-diff',
      name: 'Nightly Plain Diff to Drive B',
      enabled: true,
      cadence: 'daily',
      time: '02:30',
      catchUpOnLogon: true,
      catchUpOnUnlock: false,
      skipIfAlreadyBackedUpToday: false,
      sourceGroupIds: ['git-projects'],
      formatOverride: 'plain-copy',
      backupModeOverride: 'differential',
      destinationIdsOverride: ['dest-b'],
      maxRuntimeHours: 4,
    };
    validateSchedule(overrideSchedule);
    assert.throws(
      () => validateSchedule({ ...overrideSchedule, backupModeOverride: 'bogus' as 'full' }),
      /Invalid automatic job/
    );
    assert.throws(
      () => validateSchedule({ ...overrideSchedule, formatOverride: 'invalid' as 'plain-copy' }),
      /Invalid automatic job/
    );

    cfg.profile.schedules = [overrideSchedule];
    await saveAppConfig(cfg);

    // Run 1 via scheduleId: overrides tar-zst-bbx -> plain-copy (so zero passphrase needed!), only copies to dest-b, falls back to full baseline
    const run1 = await executeBackupRun({ scheduleId: 'sched-plain-diff' });
    assert.equal(run1.snapshots.length, 1);
    const snap1 = run1.snapshots[0]!;
    assert.equal(snap1.format, 'plain-copy');
    assert.equal(snap1.backupMode, 'full');
    assert.deepEqual(
      snap1.copies.map((c) => c.destinationId),
      ['dest-b']
    );
    assert.deepEqual(await fs.readdir(dstA), []);

    // Mutate source and run schedule again -> Differential plain-copy folder (`diff-*`) on dest-b ONLY
    await fs.writeFile(path.join(src, 'edit-me.txt'), 'after');
    await fs.rm(path.join(src, 'delete-me.txt'));
    const run2 = await executeBackupRun({ scheduleId: 'sched-plain-diff' });
    assert.equal(run2.snapshots.length, 1);
    const snap2 = run2.snapshots[0]!;
    assert.equal(snap2.format, 'plain-copy');
    assert.equal(snap2.backupMode, 'differential');
    assert.ok(snap2.archiveFile.startsWith('diff-'));
    assert.equal(snap2.changedFileCount, 1);
    assert.equal(snap2.deletedFileCount, 1);

    const diffDir = path.join(snap2.copies[0]!.mountPath!, snap2.archiveFile);
    const diffEntries = (await fs.readdir(diffDir)).sort();
    assert.deepEqual(diffEntries, [DIFF_META_FILENAME, 'edit-me.txt']);
    assert.equal(await fs.readFile(path.join(diffDir, 'edit-me.txt'), 'utf8'), 'after');
    const diffMeta = JSON.parse(await fs.readFile(path.join(diffDir, DIFF_META_FILENAME), 'utf8')) as DiffArchiveMetadata;
    assert.deepEqual(diffMeta.deletedPaths, ['delete-me.txt']);
    assert.equal(diffMeta.baseSnapshotId, snap1.id);
    assert.deepEqual(await fs.readdir(dstA), []);
  } finally {
    restoreEnv(keys, prev);
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('weekly-full-daily-diff runs Full on configured Full day, Diff on other days, and decodes Windows task results', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-weekly-diff-'));
  const keys = [
    'BACKUPS_PRO_HOME',
    'BACKUPS_PRO_PASSPHRASE',
    'BACKUPS_PRO_FORCE_KEYFILE',
    'BACKUPS_PRO_DISABLE_TOASTS',
    'BACKUPS_PRO_DESKTOP',
  ];
  const prev = snapshotEnv(keys);
  try {
    process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
    delete process.env.BACKUPS_PRO_PASSPHRASE;
    process.env.BACKUPS_PRO_FORCE_KEYFILE = '1';
    process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';
    process.env.BACKUPS_PRO_DESKTOP = path.join(tmp, 'desktop');

    assert.equal(decodeWindowsTaskResult('0x0'), 'Success (0x0)');
    assert.equal(decodeWindowsTaskResult('0x41303'), 'Not run yet (0x41303)');
    assert.equal(decodeWindowsTaskResult('0x41301'), 'Currently running (0x41301)');

    const src = path.join(tmp, 'source');
    const dst = path.join(tmp, 'dest');
    await fs.mkdir(src, { recursive: true });
    await fs.mkdir(dst, { recursive: true });
    await fs.writeFile(path.join(src, 'a.txt'), 'day1');
    await fs.writeFile(path.join(src, 'b.txt'), 'steady');

    const cfg = await loadAppConfig();
    cfg.profile.sourceGroups = [
      {
        id: 'git-projects',
        name: 'Git Projects',
        enabled: true,
        format: 'plain-copy',
        backupMode: 'full',
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: ['local'],
      },
    ];
    cfg.machine.sourceBindings = { 'git-projects': [src] };
    cfg.machine.destinationBindings = { local: dst };
    cfg.profile.destinations = [
      {
        id: 'local',
        name: 'Local USB',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'Backups',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    const weeklyDiffSched: ScheduleConfig = {
      id: 'sched-week-diff',
      name: 'Sunday Full + Mon-Sat Diff',
      enabled: true,
      cadence: 'daily',
      time: '02:00',
      fullBackupDayOfWeek: 0, // Sunday
      catchUpOnLogon: true,
      catchUpOnUnlock: false,
      skipIfAlreadyBackedUpToday: false,
      sourceGroupIds: ['git-projects'],
      formatOverride: 'plain-copy',
      backupModeOverride: 'weekly-full-daily-diff',
      maxRuntimeHours: 4,
    };
    validateSchedule(weeklyDiffSched);
    assert.throws(
      () => validateSchedule({ ...weeklyDiffSched, fullBackupDayOfWeek: 9 }),
      /Invalid automatic job/
    );

    cfg.profile.schedules = [weeklyDiffSched];
    await saveAppConfig(cfg);

    // Sunday (2026-12-06 is a Sunday, getDay() === 0) -> MUST run FULL
    const sunday = new Date(2026, 11, 6, 2, 0, 0);
    assert.equal(sunday.getDay(), 0);
    const sunRun = await executeBackupRun({ scheduleId: 'sched-week-diff', now: sunday });
    assert.equal(sunRun.snapshots.length, 1);
    assert.equal(sunRun.snapshots[0]!.backupMode, 'full');

    // Monday (2026-12-07 is a Monday, getDay() === 1) -> after modifying 1 file, MUST run DIFFERENTIAL
    await fs.writeFile(path.join(src, 'a.txt'), 'day2-modified');
    const monday = new Date(2026, 11, 7, 2, 0, 0);
    assert.equal(monday.getDay(), 1);
    const monRun = await executeBackupRun({ scheduleId: 'sched-week-diff', now: monday });
    assert.equal(monRun.snapshots.length, 1);
    assert.equal(monRun.snapshots[0]!.backupMode, 'differential');
    assert.equal(monRun.snapshots[0]!.baseSnapshotId, sunRun.snapshots[0]!.id);
    assert.equal(monRun.snapshots[0]!.changedFileCount, 1);
  } finally {
    restoreEnv(keys, prev);
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
