import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createEncryptedArchive,
  executeBackupRun,
  extractEncryptedArchive,
  findSevenZipExecutable,
  loadAppConfig,
  saveAppConfig,
  scanSourceRoots,
  validateSchedule,
  verifyEncryptedArchiveStream,
} from '../index.js';

test('7-Zip restores exactly the scanned members for single and multiple source roots', async (t) => {
  const bin = await findSevenZipExecutable();
  if (!bin) {
    t.skip('7-Zip is optional');
    return;
  }
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-seven-'));
  try {
    const a = path.join(tmp, 'first'),
      b = path.join(tmp, 'second');
    await fs.mkdir(path.join(a, 'nested', 'target'), { recursive: true });
    await fs.mkdir(path.join(a, 'empty'));
    await fs.mkdir(b);
    await fs.writeFile(path.join(a, 'nested', 'keep.txt'), 'keep');
    await fs.writeFile(path.join(a, 'nested', 'target', 'excluded.txt'), 'excluded');
    await fs.writeFile(path.join(b, 'extra.txt'), 'second root');
    const password = 'isolated-seven-zip-regression';
    for (const [i, roots] of [[a], [a, b], [a]].entries()) {
      const source = await scanSourceRoots(roots, {
        useExcludes: true,
        excludeDirectories: ['target'],
        excludeFileNames: [],
      });
      const work = path.join(tmp, 'work-' + i);
      const archive = await createEncryptedArchive({
        format: i === 2 ? '7z-aes256' : '7z-bbx',
        roots,
        items: source.items,
        compressionLevel: 1,
        archiveBaseName: 'snapshot',
        workDir: work,
        passphrase: password,
        sevenZipPath: bin,
      });
      const restored = path.join(tmp, 'restored-' + i);
      await verifyEncryptedArchiveStream(archive.primaryArchivePath, password, bin);
      await extractEncryptedArchive({
        archivePath: archive.primaryArchivePath,
        destDir: restored,
        passphrase: password,
        workDir: work,
        sevenZipPath: bin,
      });
      const check = await scanSourceRoots([restored], {
        useExcludes: false,
        excludeDirectories: [],
        excludeFileNames: [],
      });
      assert.equal(check.contentSha256, source.contentSha256);
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('plain copies publish verified, versioned files with exclusions and reject cloud destinations', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-files-'));
  const keys = [
    'BACKUP_BRIDGE_HOME',
    'BACKUP_BRIDGE_PASSPHRASE',
    'BACKUP_BRIDGE_FORCE_KEYFILE',
    'BACKUP_BRIDGE_DISABLE_TOASTS',
    'BACKUP_BRIDGE_DESKTOP',
  ];
  const previous = keys.map((k) => process.env[k]);
  try {
    process.env.BACKUP_BRIDGE_HOME = path.join(tmp, 'home');
    delete process.env.BACKUP_BRIDGE_PASSPHRASE;
    process.env.BACKUP_BRIDGE_FORCE_KEYFILE = '1';
    process.env.BACKUP_BRIDGE_DISABLE_TOASTS = '1';
    process.env.BACKUP_BRIDGE_DESKTOP = path.join(tmp, 'test-desktop');
    const src = path.join(tmp, 'source'),
      dst = path.join(tmp, 'destination');
    await fs.mkdir(path.join(src, 'target'), { recursive: true });
    await fs.mkdir(dst);
    await fs.writeFile(path.join(src, 'hello.txt'), 'first');
    await fs.writeFile(path.join(src, 'target', 'skip.txt'), 'skip');
    const cfg = await loadAppConfig();
    cfg.profile.sourceGroups[0]!.format = 'plain-copy';
    cfg.machine.sourceBindings = { 'git-projects': [src] };
    cfg.machine.destinationBindings = { local: dst };
    cfg.profile.destinations = [
      {
        id: 'local',
        name: 'Local copy',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'Custom',
        retention: { mode: 'count', keepCount: 1 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    await saveAppConfig(cfg);
    const first = (await executeBackupRun()).snapshots[0]!;
    const firstDir = path.join(first.copies[0]!.mountPath!, first.archiveFile);
    assert.equal(await fs.readFile(path.join(firstDir, 'hello.txt'), 'utf8'), 'first');
    assert.deepEqual(await fs.readdir(firstDir), ['hello.txt']);
    assert.equal(first.encryption, 'none');
    assert.equal(first.copies[0]!.verifiedSha256, first.contentSha256);
    await fs.writeFile(path.join(src, 'hello.txt'), 'second');
    const next = (await executeBackupRun()).snapshots[0]!;
    assert.notEqual(first.archiveFile, next.archiveFile);
    assert.equal(await fs.readFile(path.join(firstDir, 'hello.txt'), 'utf8'), 'first');
    cfg.profile.destinations[0]!.type = 'onedrive-personal';
    await saveAppConfig(cfg);
    await assert.rejects(executeBackupRun({ dryRun: true }), /Plain copies require/);
    assert.throws(
      () => validateSchedule({ ...cfg.profile.schedules[0]!, time: '27:65' }),
      /Invalid automatic job/,
    );
  } finally {
    keys.forEach((k, i) => {
      if (previous[i] === undefined) delete process.env[k];
      else process.env[k] = previous[i];
    });
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
