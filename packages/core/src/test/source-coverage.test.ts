import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BackupCatalog, executeBackupRun, loadAppConfig, saveAppConfig, type AppConfig } from '../index.js';
import { validateSchedule } from '../scheduler.js';

test('scheduled plain copies include all files by default and selection changes invalidate daily skips', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-source-coverage-'));
  const keys = [
    'BACKUPS_PRO_HOME',
    'BACKUPS_PRO_PASSPHRASE',
    'BACKUPS_PRO_FORCE_KEYFILE',
    'BACKUPS_PRO_DISABLE_TOASTS',
    'BACKUPS_PRO_DESKTOP',
  ];
  const previous = keys.map((key) => process.env[key]);
  try {
    process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
    process.env.BACKUPS_PRO_FORCE_KEYFILE = '1';
    process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';
    process.env.BACKUPS_PRO_DESKTOP = path.join(tmp, 'desktop');
    delete process.env.BACKUPS_PRO_PASSPHRASE;
    const source = path.join(tmp, 'source');
    const destination = path.join(tmp, 'destination');
    await fs.mkdir(destination);
    const members = [
      'normal.txt',
      '.hidden',
      'build/notes.txt',
      'bin/important.dat',
      'dist/data.txt',
      'target/keep.txt',
      'node_modules/custom.txt',
      'Thumbs.db',
    ];
    for (const [index, name] of members.entries()) {
      await fs.mkdir(path.dirname(path.join(source, name)), { recursive: true });
      await fs.writeFile(path.join(source, name), `content-${index}`);
    }
    const config = await loadAppConfig();
    const group: AppConfig['profile']['sourceGroups'][number] = {
      id: 'test-group',
      name: 'Test Projects',
      enabled: true,
      format: 'tar-zst-bbx',
      includeGitHealth: true,
      excludeDirectories: [],
      excludeFileNames: [],
      destinationIds: [],
    };
    config.profile.sourceGroups = [group];
    // Older groups have no exclusion preference. A job may choose plain copy
    // while the group's manual method remains an encrypted archive.
    delete group.useDefaultExcludes;
    const job: AppConfig['profile']['schedules'][number] = {
      id: 'sched-test',
      name: 'Test Plain Job',
      enabled: true,
      cadence: 'daily',
      time: '01:30',
      catchUpOnLogon: true,
      catchUpOnUnlock: false,
      skipIfAlreadyBackedUpToday: true,
      sourceGroupIds: [group.id],
      formatOverride: 'plain-copy',
      maxRuntimeHours: 6,
    };
    config.profile.schedules = [job];
    config.machine.sourceBindings = { [group.id]: [source] };
    config.machine.destinationBindings = { local: destination };
    config.profile.destinations = [
      {
        id: 'local',
        name: 'Local copy',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'Backups-Pro',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    await saveAppConfig(config);
    const options = { trigger: 'scheduled-os' as const, scheduleId: job.id };
    const first = (await executeBackupRun(options)).snapshots[0]!;
    assert.equal(first.fileCount, members.length);
    assert.equal(first.status, 'success');
    assert.equal(first.coverage?.useDefaultExcludes, false);
    assert.equal(first.coverage?.sourceFileCount, members.length);
    assert.equal(first.coverage?.excludedDirectoryCount, 0);
    const copied = path.join(first.copies[0]!.mountPath!, first.copies[0]!.relativePath);
    for (const [index, name] of members.entries()) {
      assert.equal(await fs.readFile(path.join(copied, name), 'utf8'), `content-${index}`);
    }

    group.useDefaultExcludes = true;
    await saveAppConfig(config);
    const filtered = (await executeBackupRun(options)).snapshots[0]!;
    assert.equal(filtered.fileCount, 2);
    assert.equal(filtered.coverage?.excludedDirectoryCount, 5);
    assert.equal(filtered.coverage?.excludedFileCount, 1);
    assert.deepEqual(filtered.coverage?.excludedFileSamples, ['Thumbs.db']);
    assert.equal(filtered.status, 'warning');

    group.useDefaultExcludes = false;
    await saveAppConfig(config);
    const corrected = (await executeBackupRun(options)).snapshots[0]!;
    assert.equal(corrected.fileCount, members.length);
    assert.equal(corrected.coverage?.sourceFileCount, members.length);

    // A pre-upgrade success record cannot prove that the current selection was
    // used and must not short-circuit the scan on its first corrected run.
    const catalog = new BackupCatalog();
    try {
      catalog.insertSnapshot({ ...corrected, coverage: undefined });
    } finally {
      catalog.close();
    }
    assert.equal((await executeBackupRun(options)).snapshots[0]!.fileCount, members.length);
  } finally {
    keys.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('manual and automatic file selections agree, including unsaved job previews and explicit job overrides', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-selection-parity-'));
  const keys = [
    'BACKUPS_PRO_HOME',
    'BACKUPS_PRO_FORCE_KEYFILE',
    'BACKUPS_PRO_DISABLE_TOASTS',
    'BACKUPS_PRO_PASSPHRASE',
    'BACKUPS_PRO_DESKTOP',
  ];
  const previous = keys.map((key) => process.env[key]);
  try {
    process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
    process.env.BACKUPS_PRO_FORCE_KEYFILE = '1';
    process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';
    process.env.BACKUPS_PRO_DESKTOP = path.join(tmp, 'desktop');
    delete process.env.BACKUPS_PRO_PASSPHRASE;
    const source = path.join(tmp, 'source');
    const otherSource = path.join(tmp, 'other-source');
    const destination = path.join(tmp, 'destination');
    await fs.mkdir(otherSource);
    await fs.mkdir(destination);
    await fs.writeFile(path.join(otherSource, 'other.txt'), 'different group');
    const members = [
      'normal.txt',
      'requirements.txt',
      '.venv/local/custom.py',
      'node_modules/custom.js',
      'build/notes.txt',
      'bin/asset.dat',
      'scratch/work.txt',
      'temporary.tmp',
      '[draft].txt',
    ];
    for (const name of members) {
      await fs.mkdir(path.dirname(path.join(source, name)), { recursive: true });
      await fs.writeFile(path.join(source, name), name);
    }
    const config = await loadAppConfig();
    const group: AppConfig['profile']['sourceGroups'][number] = {
      id: 'test-group',
      name: 'Test Projects',
      enabled: true,
      format: 'plain-copy',
      fileSelection: 'custom',
      useDefaultExcludes: true, // The explicit selector takes priority over a legacy checkbox.
      includeGitHealth: true,
      excludeDirectories: ['scratch'],
      excludeFileNames: ['*.tmp'],
      destinationIds: [],
    };
    config.profile.sourceGroups = [group, { ...group, id: 'other', name: 'Other group' }];
    config.machine.sourceBindings = { [group.id]: [source], other: [otherSource] };
    config.machine.destinationBindings = { local: destination };
    config.profile.destinations = [
      {
        id: 'local',
        name: 'Temporary destination',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'Backups-Pro',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    const job: AppConfig['profile']['schedules'][number] = {
      id: 'sched-parity',
      name: 'Parity Job',
      enabled: true,
      cadence: 'daily',
      time: '01:30',
      catchUpOnLogon: true,
      catchUpOnUnlock: false,
      skipIfAlreadyBackedUpToday: false,
      sourceGroupIds: [group.id],
      fileSelectionOverride: 'inherit',
      maxRuntimeHours: 6,
    };
    config.profile.schedules = [job];
    await saveAppConfig(config);

    const manual = await executeBackupRun({ dryRun: true, sourceGroupIds: [group.id] });
    const automatic = await executeBackupRun({ dryRun: true, scheduleId: job.id });
    const preview = await executeBackupRun({ dryRun: true, previewSchedule: job });
    assert.deepEqual(automatic.dryRunPreviews, manual.dryRunPreviews);
    assert.deepEqual(preview.dryRunPreviews, manual.dryRunPreviews);
    assert.equal(preview.dryRunPreviews![0]!.fileCount, 7);
    assert.equal(preview.dryRunPreviews!.length, 1);

    const manualCopy = (await executeBackupRun({ sourceGroupIds: [group.id], force: true })).snapshots[0]!;
    const automaticCopy = (
      await executeBackupRun({ trigger: 'scheduled-os', scheduleId: job.id, force: true })
    ).snapshots[0]!;
    assert.equal(manualCopy.contentSha256, automaticCopy.contentSha256);
    assert.equal(manualCopy.fileCount, automaticCopy.fileCount);
    assert.equal(manualCopy.fileCount, 7);
    for (const copy of [manualCopy, automaticCopy]) {
      const folder = path.join(copy.copies[0]!.mountPath!, copy.archiveFile);
      assert.equal(await fs.readFile(path.join(folder, 'requirements.txt'), 'utf8'), 'requirements.txt');
      assert.equal(await fs.readFile(path.join(folder, 'bin', 'asset.dat'), 'utf8'), 'bin/asset.dat');
      assert.equal(
        await fs.readFile(path.join(folder, '.venv', 'local', 'custom.py'), 'utf8'),
        '.venv/local/custom.py',
      );
    }

    const savedJobs = (await loadAppConfig()).profile.schedules;
    const all = { ...job, fileSelectionOverride: 'all' as const, excludeDirectoriesOverride: ['scratch'] };
    const allPreview = await executeBackupRun({ dryRun: true, previewSchedule: all });
    assert.equal(allPreview.dryRunPreviews![0]!.fileCount, members.length);
    assert.deepEqual(allPreview.dryRunPreviews![0]!.selection?.excludeDirectories, []);
    const development = {
      ...job,
      fileSelectionOverride: 'development' as const,
      excludeDirectoriesOverride: ['scratch'],
      excludeFileNamesOverride: ['*.tmp'],
    };
    const devPreview = await executeBackupRun({ dryRun: true, previewSchedule: development });
    assert.equal(devPreview.dryRunPreviews![0]!.fileCount, 3);
    assert.ok(devPreview.dryRunPreviews![0]!.selection?.excludeDirectories.includes('node_modules'));
    const custom = {
      ...job,
      fileSelectionOverride: 'custom' as const,
      excludeDirectoriesOverride: ['build'],
      excludeFileNamesOverride: ['*.txt'],
    };
    const customPreview = await executeBackupRun({ dryRun: true, previewSchedule: custom });
    assert.equal(customPreview.dryRunPreviews![0]!.fileCount, 4);
    assert.deepEqual(customPreview.dryRunPreviews![0]!.selection?.excludeDirectories, ['build']);
    assert.deepEqual((await loadAppConfig()).profile.schedules, savedJobs);
    await assert.rejects(executeBackupRun({ previewSchedule: all }), /only be used for a preview/);
    assert.throws(
      () => validateSchedule({ ...job, fileSelectionOverride: 'unsupported' as 'all' }),
      /file selection/,
    );
    assert.throws(
      () => validateSchedule({ ...custom, excludeDirectoriesOverride: ['**\/build'] }),
      /recursive globs/,
    );
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
