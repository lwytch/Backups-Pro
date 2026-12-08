import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BBX_MAGIC,
  computeKeyIdHex,
  createPaxTarFile,
  decryptBuffer,
  decryptLegacyGpbkFile,
  decryptOrVerifyFileStream,
  encryptBuffer,
  encryptFileStream,
  evaluatePassphraseStrength,
  extractPaxTarFile,
  listPaxTarFile,
  PayloadCodec,
} from '../index.js';

test('AEAD buffer round-trip, tamper rejection, truncation rejection, and keyId mismatch', () => {
  const pass = 'correct-horse-battery-staple-99!';
  const plain = Buffer.from(JSON.stringify({ secret: 'top-secret-config-data', nested: [1, 2, 3] }), 'utf8');
  const enc = encryptBuffer(plain, pass);

  assert.equal(enc.subarray(0, 4).toString('ascii'), 'BBCF');
  assert.equal(enc.includes(Buffer.from('top-secret-config-data')), false);

  const dec = decryptBuffer(enc, pass);
  assert.deepEqual(dec.plaintext, plain);
  assert.equal(dec.header.keyIdHex, computeKeyIdHex(pass));

  // Wrong passphrase triggers keyId mismatch immediately
  assert.throws(() => decryptBuffer(enc, 'wrong-passphrase-123456'), /Passphrase mismatch/);

  // 1-bit tamper inside ciphertext fails GCM auth tag
  const tampered = Buffer.from(enc);
  tampered[60] = tampered[60]! ^ 0x01;
  assert.throws(() => decryptBuffer(tampered, pass));

  // Truncated buffer fails END sentinel check
  const truncated = enc.subarray(0, enc.length - 10);
  assert.throws(() => decryptBuffer(truncated, pass));
});

test('AEAD split-volume stream encryption, verification, and standalone offline scripts/decrypt-bbx.mjs', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-crypto-test-'));
  try {
    const pass = 'my-super-strong-backup-passphrase-2026!';
    // ~220 KB random payload split into 0.1 MB (102 KB) parts -> 3 split volumes
    const rawData = crypto.randomBytes(220 * 1024);
    const srcFile = path.join(tmp, 'sample.bin');
    await fsp.writeFile(srcFile, rawData);

    const encBase = path.join(tmp, 'archive.tar.zst.bbx');
    const encRes = await encryptFileStream(srcFile, encBase, pass, {
      magic: BBX_MAGIC,
      codec: PayloadCodec.TAR_ZSTD,
      splitVolumeMb: 0.1,
    });
    assert.ok(encRes.outputFiles.length >= 2, 'Expected multiple split volume parts');
    assert.ok(encRes.outputFiles[0]!.endsWith('.part001'));

    // Stream verification without writing plaintext
    const verified = await decryptOrVerifyFileStream(encRes.outputFiles[0]!, null, pass);
    assert.equal(verified.plaintextBytes, rawData.length);

    // Full decrypt via core
    const outCore = path.join(tmp, 'out-core.bin');
    await decryptOrVerifyFileStream(encRes.outputFiles[0]!, outCore, pass);
    assert.deepEqual(await fsp.readFile(outCore), rawData);

    // Offline zero-dependency standalone decrypt script (`scripts/decrypt-bbx.mjs`)
    const decryptScript = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'scripts', 'decrypt-bbx.mjs');
    const outStandalone = path.join(tmp, 'out-standalone.bin');
    execFileSync(process.execPath, [decryptScript, encRes.outputFiles[0]!, outStandalone], {
      env: { ...process.env, BACKUPS_PRO_PASSPHRASE: pass },
    });
    assert.deepEqual(await fsp.readFile(outStandalone), rawData);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('Legacy backup-scripts GPBK v1 .tar.aes decryptor compatibility', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-gpbk-test-'));
  try {
    const pass = 'legacy-passphrase-1234';
    const plain = Buffer.from('legacy backup payload content\n', 'utf8');
    const salt = Buffer.alloc(16, 0x11);
    const iv = Buffer.alloc(16, 0x22);
    const keys = crypto.pbkdf2Sync(Buffer.from(pass, 'utf8'), salt, 200000, 64, 'sha256');
    const aesKey = keys.subarray(0, 32);
    const macKey = keys.subarray(32, 64);

    const header = Buffer.concat([Buffer.from('GPBK', 'ascii'), Buffer.from([1]), salt, iv]);
    const cipher = crypto.createCipheriv('aes-256-cbc', aesKey, iv);
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    const mac = crypto.createHmac('sha256', macKey).update(header).update(enc).digest();
    const legacyPath = path.join(tmp, 'legacy.tar.aes');
    await fsp.writeFile(legacyPath, Buffer.concat([header, enc, mac]));

    const outPath = path.join(tmp, 'restored.tar');
    await decryptLegacyGpbkFile(legacyPath, outPath, pass);
    assert.deepEqual(await fsp.readFile(outPath), plain);

    await assert.rejects(() => decryptLegacyGpbkFile(legacyPath, outPath, 'wrong-legacy-pass'), /Wrong passphrase/);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('Pure-TS PAX tar preserves >120 char paths and supports selective single-repo extraction', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-tar-test-'));
  try {
    const srcRoot = path.join(tmp, 'src');
    const deepRel = 'repo-alpha/very/deep/nested/directory/structure/that/exceeds/one/hundred/characters/in/length/file.txt';
    const otherRel = 'repo-beta/readme.md';
    await fsp.mkdir(path.join(srcRoot, path.dirname(deepRel)), { recursive: true });
    await fsp.mkdir(path.join(srcRoot, path.dirname(otherRel)), { recursive: true });
    await fsp.writeFile(path.join(srcRoot, deepRel), 'deep-content-ok\n', 'utf8');
    await fsp.writeFile(path.join(srcRoot, otherRel), 'beta-content\n', 'utf8');

    const s1 = await fsp.stat(path.join(srcRoot, deepRel));
    const s2 = await fsp.stat(path.join(srcRoot, otherRel));
    const tarPath = path.join(tmp, 'pack.tar');
    await createPaxTarFile(
      [
        { relPath: deepRel, absPath: path.join(srcRoot, deepRel), kind: 'file', size: s1.size, mode: 0o644, mtimeMs: s1.mtimeMs },
        { relPath: otherRel, absPath: path.join(srcRoot, otherRel), kind: 'file', size: s2.size, mode: 0o644, mtimeMs: s2.mtimeMs },
      ],
      tarPath
    );

    const listed = await listPaxTarFile(tarPath);
    assert.equal(listed.length, 2);
    assert.ok(listed.some((l) => l.path === deepRel));

    // Selective extraction of repo-alpha ONLY
    const selectiveDest = path.join(tmp, 'selective');
    await extractPaxTarFile(tarPath, selectiveDest, { onlyPrefix: 'repo-alpha' });
    assert.equal(await fsp.readFile(path.join(selectiveDest, deepRel), 'utf8'), 'deep-content-ok\n');
    assert.equal(fs.existsSync(path.join(selectiveDest, otherRel)), false);

    assert.equal(evaluatePassphraseStrength('short').valid, false);
    assert.equal(evaluatePassphraseStrength('Strong-Passphrase-2026!').valid, true);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('extractPaxTarFile blocks out-of-root symlinks while extracting safe files cleanly', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bb-tar-sec-'));
  try {
    const srcFile = path.join(tmp, 'hello.txt');
    await fsp.writeFile(srcFile, 'safe-data', 'utf8');
    const st = await fsp.stat(srcFile);
    const tarPath = path.join(tmp, 'mixed.tar');
    await createPaxTarFile(
      [
        { relPath: 'project/hello.txt', absPath: srcFile, kind: 'file', size: st.size, mode: 0o644, mtimeMs: st.mtimeMs },
        { relPath: 'project/escape-rel', absPath: srcFile, kind: 'symlink', size: 0, mode: 0o777, mtimeMs: st.mtimeMs, linkTarget: '../../../outside.txt' },
        { relPath: 'project/escape-abs', absPath: srcFile, kind: 'symlink', size: 0, mode: 0o777, mtimeMs: st.mtimeMs, linkTarget: '/etc/passwd' },
      ],
      tarPath
    );

    const skipped: Array<{ path: string; reason: string }> = [];
    const dest = path.join(tmp, 'restore');
    await extractPaxTarFile(tarPath, dest, {
      onSkippedSymlink: (info) => skipped.push({ path: info.path, reason: info.reason }),
    });

    assert.equal(await fsp.readFile(path.join(dest, 'project', 'hello.txt'), 'utf8'), 'safe-data');
    assert.equal(fs.existsSync(path.join(dest, 'project', 'escape-rel')), false);
    assert.equal(fs.existsSync(path.join(dest, 'project', 'escape-abs')), false);
    assert.equal(skipped.length, 2);
    assert.ok(skipped.every((s) => s.reason.includes('escaping restore root')));
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
