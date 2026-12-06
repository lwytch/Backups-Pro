#!/usr/bin/env node
/**
 * Standalone Zero-Dependency Offline Decryptor for Backups Pro AEAD files (.bbx & .bbcfg).
 *
 * Works on any Windows, Linux, or macOS machine with Node.js >= 20 installed — even without
 * installing Backups Pro or any npm packages.
 *
 * Usage:
 *   node scripts/decrypt-bbx.mjs <input.bbx|input.bbcfg|input.bbx.part001> <output-file>
 *   Passphrase is read securely from stdin prompt (or BACKUPS_PRO_PASSPHRASE env var).
 *
 * Binary Envelope Format (Version 1):
 *   Bytes  0..3   : Magic "BBX1" (archive) or "BBCF" (config bundle)
 *   Byte   4      : Format version (1)
 *   Byte   5      : KDF ID (1 = scrypt N=65536 r=8 p=1, 2 = argon2id m=65536 t=3 p=1)
 *   Byte   6      : Payload codec (0 = raw, 1 = tar+zstd, 2 = tar+gzip, 3 = 7z, 4 = git-bundle, 5 = json)
 *   Byte   7      : Reserved flags (0)
 *   Bytes  8..11  : Chunk plaintext size (uint32 BE, default 65536)
 *   Bytes 12..27  : 16-byte random KDF salt
 *   Bytes 28..39  : 12-byte random base IV (chunk i uses baseIV XOR uint32BE(i) in last 4 bytes)
 *   Bytes 40..47  : 8-byte key fingerprint ID (first 8 bytes of HKDF-SHA256(key, "backup-bridge-key-id"))
 *   Remaining     : Sequence of chunks:
 *                     [4-byte uint32 BE ciphertext length] [ciphertext] [16-byte GCM auth tag]
 *                   Final chunk has length = 0 followed by 16-byte GCM tag over AAD="END" (truncation protection!)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const HEADER_LEN = 48;
const TAG_LEN = 16;

function deriveKey(passphrase, kdfId, salt) {
  const passBuf = Buffer.from(passphrase, 'utf8');
  if (kdfId === 1) {
    return crypto.scryptSync(passBuf, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  }
  if (kdfId === 2) {
    if (typeof crypto.argon2Sync !== 'function') {
      throw new Error('This file uses Argon2id; please run with Node.js >= 24.7 or Backups Pro.');
    }
    return Buffer.from(
      crypto.argon2Sync('argon2id', {
        message: passBuf,
        nonce: salt,
        parallelism: 1,
        tagLength: 32,
        memory: 65536,
        passes: 3,
      })
    );
  }
  throw new Error(`Unsupported KDF ID: ${kdfId}`);
}

function computeKeyId(passphrase) {
  const key = crypto.hkdfSync(
    'sha256',
    Buffer.from(passphrase, 'utf8'),
    Buffer.from('backup-bridge-key-id-salt-v1', 'utf8'),
    Buffer.from('backup-bridge-key-id-info-v1', 'utf8'),
    8
  );
  return Buffer.from(key);
}

function chunkNonce(baseIv, index) {
  const iv = Buffer.from(baseIv);
  const tail = iv.readUInt32BE(8);
  iv.writeUInt32BE((tail ^ index) >>> 0, 8);
  return iv;
}

function resolveSplitParts(inputPath) {
  if (/\.part\d{3}$/.test(inputPath)) {
    const prefix = inputPath.replace(/\.part\d{3}$/, '');
    const dir = path.dirname(inputPath);
    const basePrefix = path.basename(prefix);
    const entries = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith(`${basePrefix}.part`) && /\.part\d{3}$/.test(name))
      .sort();
    return entries.map((name) => path.join(dir, name));
  }
  return [inputPath];
}

function decryptFile(inputPath, outputPath, passphrase) {
  const parts = resolveSplitParts(inputPath);
  const fullData = Buffer.concat(parts.map((p) => fs.readFileSync(p)));
  if (fullData.length < HEADER_LEN + 4 + TAG_LEN) {
    throw new Error('File is too small to be a valid Backups Pro encrypted file.');
  }

  const header = fullData.subarray(0, HEADER_LEN);
  const magic = header.subarray(0, 4).toString('ascii');
  if (magic !== 'BBX1' && magic !== 'BBCF') {
    throw new Error(`Invalid file header "${magic}". Expected BBX1 or BBCF.`);
  }
  const version = header.readUInt8(4);
  if (version !== 1) throw new Error(`Unsupported envelope version: ${version}`);

  const kdfId = header.readUInt8(5);
  const salt = header.subarray(12, 28);
  const baseIv = header.subarray(28, 40);
  const expectedKeyId = header.subarray(40, 48);
  const actualKeyId = computeKeyId(passphrase);

  if (!crypto.timingSafeEqual(expectedKeyId, actualKeyId)) {
    throw new Error(
      `Passphrase mismatch: file expects Key ID ${expectedKeyId.toString('hex').slice(0, 8)}, ` +
        `provided passphrase has Key ID ${actualKeyId.toString('hex').slice(0, 8)}.`
    );
  }

  const key = deriveKey(passphrase, kdfId, salt);
  const out = fs.openSync(outputPath, 'w');
  let offset = HEADER_LEN;
  let chunkIndex = 0;
  let sawEndMarker = false;

  try {
    while (offset < fullData.length) {
      if (offset + 4 > fullData.length) throw new Error('Truncated chunk header.');
      const len = fullData.readUInt32BE(offset);
      offset += 4;
      if (offset + len + TAG_LEN > fullData.length) throw new Error('Truncated chunk payload.');

      const cipherSlice = fullData.subarray(offset, offset + len);
      offset += len;
      const tag = fullData.subarray(offset, offset + TAG_LEN);
      offset += TAG_LEN;

      const iv = chunkNonce(baseIv, chunkIndex);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      if (len === 0) {
        decipher.setAAD(Buffer.concat([header, Buffer.from('END', 'ascii')]));
        decipher.setAuthTag(tag);
        decipher.final();
        sawEndMarker = true;
        break;
      }

      const idxBuf = Buffer.alloc(4);
      idxBuf.writeUInt32BE(chunkIndex, 0);
      decipher.setAAD(Buffer.concat([header, idxBuf]));
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(cipherSlice), decipher.final()]);
      fs.writeSync(out, plain);
      chunkIndex++;
    }
    if (!sawEndMarker || offset !== fullData.length) {
      throw new Error('Encrypted stream is truncated or has unexpected trailing bytes.');
    }
  } finally {
    fs.closeSync(out);
    key.fill(0);
  }
}

async function promptPassphrase() {
  if (process.env.BACKUPS_PRO_PASSPHRASE || process.env.BACKUP_BRIDGE_PASSPHRASE) {
    return process.env.BACKUPS_PRO_PASSPHRASE || process.env.BACKUP_BRIDGE_PASSPHRASE;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question('Enter Backups Pro passphrase: ', (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const [inputPath, outputPath] = process.argv.slice(2);
  if (!inputPath || !outputPath) {
    console.error('Usage: node scripts/decrypt-bbx.mjs <input.bbx|input.bbcfg> <output-file>');
    process.exit(2);
  }
  const pass = await promptPassphrase();
  if (!pass) {
    console.error('Passphrase cannot be empty.');
    process.exit(2);
  }
  decryptFile(inputPath, outputPath, pass);
  console.log(`Decrypted successfully -> ${outputPath}`);
}

main().catch((err) => {
  console.error(`Decryption failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
