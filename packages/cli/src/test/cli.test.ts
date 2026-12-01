import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadAppConfig, saveAppConfig } from '@backup-bridge/core';
import { runCli } from '../index.js';

test('Headless CLI runs passphrase, dry-run, backup, status, backups list, fleet, and doctor cleanly', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-cli-test-'));
  const prevHome = process.env.BACKUP_BRIDGE_HOME;
  const prevToasts = process.env.BACKUP_BRIDGE_DISABLE_TOASTS;
  const prevForceKey = process.env.BACKUP_BRIDGE_FORCE_KEYFILE;

  process.env.BACKUP_BRIDGE_HOME = path.join(tmp, 'home');
  process.env.BACKUP_BRIDGE_DISABLE_TOASTS = '1';
  process.env.BACKUP_BRIDGE_FORCE_KEYFILE = '1';

  try {
    assert.equal(await runCli(['--help']), 0);

    // Set passphrase via file
    const passFile = path.join(tmp, 'pass.txt');
    await fsp.writeFile(passFile, 'cli-integration-passphrase-2026!', 'utf8');
    assert.equal(await runCli(['passphrase', 'set', '--from-file', passFile]), 0);
    assert.equal(await runCli(['passphrase', 'status', '--json']), 0);

    // Prepare isolated source + destination
    const srcDir = path.join(tmp, 'src');
    const dstDir = path.join(tmp, 'dst');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(dstDir, { recursive: true });
    await fsp.writeFile(path.join(srcDir, 'hello.txt'), 'hello backup bridge\n', 'utf8');

    const cfg = await loadAppConfig();
    cfg.machine.sourceBindings = { 'git-projects': [srcDir] };
    cfg.machine.destinationBindings = { 'dest-local': dstDir };
    cfg.profile.destinations = [
      {
        id: 'dest-local',
        name: 'Local Test Dest',
        type: 'local-folder',
        enabled: true,
        required: false,
        subpath: 'Backup-Bridge',
        retention: { mode: 'count', keepCount: 3 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    cfg.profile.sourceGroups[0]!.destinationIds = ['dest-local'];
    await saveAppConfig(cfg);

    assert.equal(await runCli(['dry-run', '--json']), 0);
    assert.equal(await runCli(['run', '--json']), 0);
    assert.equal(await runCli(['status', '--json']), 0);
    assert.equal(await runCli(['backups', 'list', '--json']), 0);
    assert.equal(await runCli(['fleet', '--json']), 0);
    assert.equal(await runCli(['doctor', '--json']), 0);
  } finally {
    if (prevHome === undefined) delete process.env.BACKUP_BRIDGE_HOME;
    else process.env.BACKUP_BRIDGE_HOME = prevHome;
    if (prevToasts === undefined) delete process.env.BACKUP_BRIDGE_DISABLE_TOASTS;
    else process.env.BACKUP_BRIDGE_DISABLE_TOASTS = prevToasts;
    if (prevForceKey === undefined) delete process.env.BACKUP_BRIDGE_FORCE_KEYFILE;
    else process.env.BACKUP_BRIDGE_FORCE_KEYFILE = prevForceKey;
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
