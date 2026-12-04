import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BackupCatalog, executeBackupRun, loadAppConfig, saveAppConfig } from '../index.js';

test('scheduled plain copies include all files by default and selection changes invalidate daily skips', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-source-coverage-'));
  const keys = [
    'BACKUP_BRIDGE_HOME',
    'BACKUP_BRIDGE_PASSPHRASE',
    'BACKUP_BRIDGE_FORCE_KEYFILE',
    'BACKUP_BRIDGE_DISABLE_TOASTS',
    'BACKUP_BRIDGE_DESKTOP',
  ];
  const previous = keys.map((key) => process.env[key]);
  try {
    process.env.BACKUP_BRIDGE_HOME = path.join(tmp, 'home');
    process.env.BACKUP_BRIDGE_FORCE_KEYFILE = '1';
    process.env.BACKUP_BRIDGE_DISABLE_TOASTS = '1';
    process.env.BACKUP_BRIDGE_DESKTOP = path.join(tmp, 'desktop');
    delete process.env.BACKUP_BRIDGE_PASSPHRASE;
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
    const group = config.profile.sourceGroups[0]!;
    // Older groups have no exclusion preference. A job may choose plain copy
    // while the group's manual method remains an encrypted archive.
    delete group.useDefaultExcludes;
    const job = config.profile.schedules[0]!;
    job.formatOverride = 'plain-copy';
    job.skipIfAlreadyBackedUpToday = true;
    config.machine.sourceBindings = { [group.id]: [source] };
    config.machine.destinationBindings = { local: destination };
    config.profile.destinations = [
      {
        id: 'local',
        name: 'Local copy',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'Backup-Bridge',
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
