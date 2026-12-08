import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BackupCatalog,
  createEncryptedArchive,
  executeBackupRun,
  extractEncryptedArchive,
  findSevenZipExecutable,
  loadAppConfig,
  saveAppConfig,
  scanSourceRoots,
  readLogTail,
  validateSchedule,
  verifyEncryptedArchiveStream,
} from '../index.js';
import { normalizeSymlinkTarget, tryCreateSymlink } from '../copy-tree.js';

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
      assert.ok(Array.isArray(archive.skippedSymlinks));
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('plain copies publish verified, versioned files with exclusions and reject cloud destinations', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-files-'));
  const keys = [
    'BACKUPS_PRO_HOME',
    'BACKUPS_PRO_PASSPHRASE',
    'BACKUPS_PRO_FORCE_KEYFILE',
    'BACKUPS_PRO_DISABLE_TOASTS',
    'BACKUPS_PRO_DESKTOP',
  ];
  const previous = keys.map((k) => process.env[k]);
  try {
    process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
    delete process.env.BACKUPS_PRO_PASSPHRASE;
    process.env.BACKUPS_PRO_FORCE_KEYFILE = '1';
    process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';
    process.env.BACKUPS_PRO_DESKTOP = path.join(tmp, 'test-desktop');
    const src = path.join(tmp, 'source'),
      dst = path.join(tmp, 'destination');
    await fs.mkdir(path.join(src, 'target'), { recursive: true });
    await fs.mkdir(dst);
    await fs.writeFile(path.join(src, 'hello.txt'), 'first');
    await fs.writeFile(path.join(src, 'target', 'skip.txt'), 'skip');
    const cfg = await loadAppConfig();
    cfg.profile.sourceGroups = [
      {
        id: 'git-projects',
        name: 'Git Projects',
        enabled: true,
        format: 'plain-copy',
        useDefaultExcludes: true,
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: [],
      },
    ];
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
        retention: { mode: 'count', keepCount: 2 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    await saveAppConfig(cfg);
    const firstRun = await executeBackupRun();
    const first = firstRun.snapshots[0]!;
    const firstDir = path.join(first.copies[0]!.mountPath!, first.archiveFile);
    assert.equal(await fs.readFile(path.join(firstDir, 'hello.txt'), 'utf8'), 'first');
    assert.deepEqual(await fs.readdir(firstDir), ['hello.txt']);
    assert.equal(first.encryption, 'none');
    assert.equal(firstRun.run.status, 'warning');
    assert.equal(first.status, 'warning');
    assert.equal(first.coverage?.excludedDirectoryCount, 1);
    assert.deepEqual(first.coverage?.excludedDirectorySamples, ['target']);
    assert.equal(first.coverage?.sourceFileCount, 1);
    assert.ok(firstRun.run.warnings.some(w => w.includes('including their contents')));
    assert.ok((await readLogTail(firstRun.run.logFile!)).some(line => line.level === 'WARN' && line.message.includes('Exclusions applied')));
    const catalog = new BackupCatalog();
    try {
      assert.deepEqual(catalog.listSnapshots({ limit: 1 })[0]!.coverage, first.coverage);
    } finally {
      catalog.close();
    }
    assert.equal(first.copies[0]!.verifiedSha256, first.contentSha256);
    await fs.writeFile(path.join(src, 'hello.txt'), 'second');
    const next = (await executeBackupRun()).snapshots[0]!;
    assert.notEqual(first.archiveFile, next.archiveFile);
    assert.equal(await fs.readFile(path.join(firstDir, 'hello.txt'), 'utf8'), 'first');
    cfg.profile.destinations[0]!.type = 'onedrive-personal';
    await saveAppConfig(cfg);
    await assert.rejects(executeBackupRun({ dryRun: true }), /Plain copies require/);
    assert.throws(
      () =>
        validateSchedule({
          id: 'sched-invalid',
          name: 'Invalid Time',
          enabled: true,
          cadence: 'daily',
          time: '27:65',
          catchUpOnLogon: true,
          catchUpOnUnlock: false,
          skipIfAlreadyBackedUpToday: true,
          sourceGroupIds: ['git-projects'],
          maxRuntimeHours: 6,
        }),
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

test('tryCreateSymlink handles Windows junctions and unsupported filesystems gracefully without crashing copies', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-symlink-'));
  try {
    const targetDir = path.join(tmp, 'target-dir');
    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(path.join(targetDir, 'file.txt'), 'ok');

    if (process.platform === 'win32') {
      assert.equal(normalizeSymlinkTarget('C:\\Path\\To\\Projects\\cli\\'), 'C:\\Path\\To\\Projects\\cli');
      assert.equal(normalizeSymlinkTarget('C:\\'), 'C:\\');
    } else {
      assert.equal(normalizeSymlinkTarget('/tmp/foo/bar'), '/tmp/foo/bar');
    }

    // Attempt symlink creation: either succeeds cleanly (e.g. Linux / Windows NTFS junction)
    // OR returns { created: false, reason } cleanly when restricted (e.g. exFAT / sandbox) — NEVER throws EISDIR/EPERM!
    const linkDest = path.join(tmp, 'link-out');
    const res = await tryCreateSymlink(targetDir, linkDest, targetDir);
    assert.equal(typeof res.created, 'boolean');
    if (res.created) {
      const readTarget = await fs.readlink(linkDest);
      assert.equal(normalizeSymlinkTarget(readTarget), normalizeSymlinkTarget(targetDir));
    } else {
      assert.ok(res.reason && res.reason.length > 0);
    }

    // Trying to create a symlink over an existing directory returns unsupported gracefully instead of crashing with EISDIR/EEXIST
    const roDir = path.join(tmp, 'existing-dir');
    await fs.mkdir(roDir, { recursive: true });
    if (process.platform !== 'win32') {
      await fs.chmod(roDir, 0o555);
      const denied = await tryCreateSymlink(targetDir, path.join(roDir, 'blocked-link'), targetDir);
      assert.equal(denied.created, false);
      assert.ok(denied.reason?.includes('EACCES') || denied.reason?.includes('EPERM'));
      await fs.chmod(roDir, 0o755);
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
