import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/**
 * Backup Bridge Native AEAD Envelope (v1):
 *   Bytes  0..3   : Magic "BBX1" (backup archive) or "BBCF" (encrypted config/fleet bundle)
 *   Byte   4      : Version = 1
 *   Byte   5      : KDF ID (1 = scrypt N=65536 r=8 p=1 [universal Node/Electron], 2 = argon2id)
 *   Byte   6      : Payload Codec (0 = raw, 1 = tar+zstd, 2 = tar+gzip, 3 = 7z, 4 = git-bundle, 5 = json)
 *   Byte   7      : Reserved flags (0)
 *   Bytes  8..11  : Chunk plaintext size (uint32 BE, default 65536)
 *   Bytes 12..27  : 16-byte random salt
 *   Bytes 28..39  : 12-byte random base IV
 *   Bytes 40..47  : 8-byte key fingerprint ID (HKDF-SHA256)
 *   Remaining     : Authenticated 64 KB chunks:
 *                     [4-byte uint32 BE len] [ciphertext] [16-byte GCM tag]
 *                   Final chunk: [uint32 BE 0] + [16-byte GCM tag with AAD = header || "END"]
 */

export const BBX_MAGIC = 'BBX1';
export const BBCF_MAGIC = 'BBCF';
export const ENVELOPE_VERSION = 1;
export const HEADER_LEN = 48;
export const TAG_LEN = 16;
export const DEFAULT_CHUNK_SIZE = 64 * 1024;

export const KdfId = {
  SCRYPT: 1,
  ARGON2ID: 2,
} as const;

export const PayloadCodec = {
  RAW: 0,
  TAR_ZSTD: 1,
  TAR_GZIP: 2,
  SEVEN_ZIP: 3,
  GIT_BUNDLE: 4,
  JSON: 5,
} as const;

export type PayloadCodecId = (typeof PayloadCodec)[keyof typeof PayloadCodec];
export type EnvelopeMagic = typeof BBX_MAGIC | typeof BBCF_MAGIC;

export interface EnvelopeHeaderInfo {
  magic: EnvelopeMagic;
  version: number;
  kdfId: number;
  codec: PayloadCodecId;
  chunkSize: number;
  keyIdHex: string;
}

export interface PassphraseStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too Short' | 'Weak' | 'Fair' | 'Strong' | 'Excellent';
  valid: boolean;
  feedback: string[];
}

export function evaluatePassphraseStrength(passphrase: string): PassphraseStrength {
  const feedback: string[] = [];
  if (passphrase.length < 12) {
    return {
      score: 0,
      label: 'Too Short',
      valid: false,
      feedback: ['Use at least 12 characters (16+ recommended for cloud backups).'],
    };
  }
  let points = 1;
  if (passphrase.length >= 16) points++;
  if (passphrase.length >= 22) points++;
  const classes = [
    /[a-z]/.test(passphrase),
    /[A-Z]/.test(passphrase),
    /[0-9]/.test(passphrase),
    /[^A-Za-z0-9]/.test(passphrase),
  ].filter(Boolean).length;
  if (classes >= 3) points++;
  if (passphrase.length < 16) feedback.push('16+ characters strongly recommended against offline cracking.');
  if (classes < 3) feedback.push('Mix uppercase, lowercase, digits, or symbols (or use a 5-word Diceware phrase).');

  const score = Math.min(4, Math.max(1, points)) as 1 | 2 | 3 | 4;
  const labels = ['Too Short', 'Weak', 'Fair', 'Strong', 'Excellent'] as const;
  return {
    score,
    label: labels[score],
    valid: true,
    feedback,
  };
}

/**
 * Computes a deterministic 8-byte (16-hex) non-reversible Key Fingerprint ID from the passphrase.
 * Used to detect passphrase mismatches across PC / Laptop / Linux without leaking the passphrase.
 */
export function computeKeyIdBytes(passphrase: string): Buffer {
  const raw = crypto.hkdfSync(
    'sha256',
    Buffer.from(passphrase, 'utf8'),
    Buffer.from('backup-bridge-key-id-salt-v1', 'utf8'),
    Buffer.from('backup-bridge-key-id-info-v1', 'utf8'),
    8
  );
  return Buffer.from(raw);
}

export function computeKeyIdHex(passphrase: string): string {
  return computeKeyIdBytes(passphrase).toString('hex');
}

function deriveEncryptionKey(passphrase: string, kdfId: number, salt: Buffer): Buffer {
  const passBuf = Buffer.from(passphrase, 'utf8');
  if (kdfId === KdfId.SCRYPT) {
    return crypto.scryptSync(passBuf, salt, 32, {
      N: 65536,
      r: 8,
      p: 1,
      maxmem: 128 * 1024 * 1024,
    });
  }
  if (kdfId === KdfId.ARGON2ID) {
    const argon2Fn = (crypto as unknown as {
      argon2Sync?: (
        algo: string,
        opts: {
          message: Buffer;
          nonce: Buffer;
          parallelism: number;
          tagLength: number;
          memory: number;
          passes: number;
        }
      ) => Uint8Array;
    }).argon2Sync;
    if (typeof argon2Fn !== 'function') {
      throw new Error('Argon2id is unavailable in this Node.js runtime; use scrypt or Node >= 24.7.');
    }
    return Buffer.from(
      argon2Fn('argon2id', {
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

function buildChunkNonce(baseIv: Buffer, index: number): Buffer {
  const iv = Buffer.from(baseIv);
  const tail = iv.readUInt32BE(8);
  iv.writeUInt32BE((tail ^ index) >>> 0, 8);
  return iv;
}

function buildHeader(
  magic: EnvelopeMagic,
  kdfId: number,
  codec: PayloadCodecId,
  chunkSize: number,
  salt: Buffer,
  baseIv: Buffer,
  keyId: Buffer
): Buffer {
  const header = Buffer.alloc(HEADER_LEN);
  header.write(magic, 0, 4, 'ascii');
  header.writeUInt8(ENVELOPE_VERSION, 4);
  header.writeUInt8(kdfId, 5);
  header.writeUInt8(codec, 6);
  header.writeUInt8(0, 7);
  header.writeUInt32BE(chunkSize, 8);
  salt.copy(header, 12);
  baseIv.copy(header, 28);
  keyId.copy(header, 40);
  return header;
}

export function parseEnvelopeHeader(buf: Buffer): EnvelopeHeaderInfo {
  if (buf.length < HEADER_LEN) {
    throw new Error('Buffer too small to contain Backup Bridge encrypted header.');
  }
  const magic = buf.subarray(0, 4).toString('ascii');
  if (magic !== BBX_MAGIC && magic !== BBCF_MAGIC) {
    throw new Error(`Invalid magic header "${magic}". Expected BBX1 or BBCF.`);
  }
  const version = buf.readUInt8(4);
  if (version !== ENVELOPE_VERSION) {
    throw new Error(`Unsupported envelope version ${version}.`);
  }
  return {
    magic,
    version,
    kdfId: buf.readUInt8(5),
    codec: buf.readUInt8(6) as PayloadCodecId,
    chunkSize: buf.readUInt32BE(8),
    keyIdHex: buf.subarray(40, 48).toString('hex'),
  };
}

export function isEncryptedEnvelopeBuffer(buf: Buffer): boolean {
  if (buf.length < HEADER_LEN) return false;
  const magic = buf.subarray(0, 4).toString('ascii');
  return (magic === BBX_MAGIC || magic === BBCF_MAGIC) && buf.readUInt8(4) === ENVELOPE_VERSION;
}

/**
 * Encrypts an in-memory buffer into a Backup Bridge AEAD envelope (used for .bbcfg config bundles).
 */
export function encryptBuffer(
  plaintext: Buffer,
  passphrase: string,
  options?: { magic?: EnvelopeMagic; codec?: PayloadCodecId; kdfId?: number }
): Buffer {
  const magic = options?.magic ?? BBCF_MAGIC;
  const codec = options?.codec ?? PayloadCodec.JSON;
  const kdfId = options?.kdfId ?? KdfId.SCRYPT;
  const chunkSize = DEFAULT_CHUNK_SIZE;
  const salt = crypto.randomBytes(16);
  const baseIv = crypto.randomBytes(12);
  const keyId = computeKeyIdBytes(passphrase);
  const header = buildHeader(magic, kdfId, codec, chunkSize, salt, baseIv, keyId);
  const key = deriveEncryptionKey(passphrase, kdfId, salt);

  const chunks: Buffer[] = [header];
  try {
    let offset = 0;
    let index = 0;
    while (offset < plaintext.length) {
      const slice = plaintext.subarray(offset, Math.min(offset + chunkSize, plaintext.length));
      const iv = buildChunkNonce(baseIv, index);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const idxBuf = Buffer.alloc(4);
      idxBuf.writeUInt32BE(index, 0);
      cipher.setAAD(Buffer.concat([header, idxBuf]));
      const enc = Buffer.concat([cipher.update(slice), cipher.final()]);
      const tag = cipher.getAuthTag();
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeUInt32BE(enc.length, 0);
      chunks.push(lenBuf, enc, tag);
      offset += slice.length;
      index++;
    }
    // Authenticated END sentinel prevents silent truncation attacks
    const endIv = buildChunkNonce(baseIv, index);
    const endCipher = crypto.createCipheriv('aes-256-gcm', key, endIv);
    endCipher.setAAD(Buffer.concat([header, Buffer.from('END', 'ascii')]));
    endCipher.final();
    const endTag = endCipher.getAuthTag();
    const zeroLen = Buffer.alloc(4, 0);
    chunks.push(zeroLen, endTag);
    return Buffer.concat(chunks);
  } finally {
    key.fill(0);
  }
}

export function decryptBuffer(
  ciphertext: Buffer,
  passphrase: string,
  expectedMagic?: EnvelopeMagic
): { plaintext: Buffer; header: EnvelopeHeaderInfo } {
  const headerInfo = parseEnvelopeHeader(ciphertext);
  if (expectedMagic && headerInfo.magic !== expectedMagic) {
    throw new Error(`Expected ${expectedMagic} envelope, found ${headerInfo.magic}.`);
  }
  const header = ciphertext.subarray(0, HEADER_LEN);
  const salt = header.subarray(12, 28);
  const baseIv = header.subarray(28, 40);
  const expectedKeyId = header.subarray(40, 48);
  const actualKeyId = computeKeyIdBytes(passphrase);

  if (!crypto.timingSafeEqual(expectedKeyId, actualKeyId)) {
    throw new Error(
      `Passphrase mismatch: file expects Key ID ${headerInfo.keyIdHex.slice(0, 8)}, ` +
        `this machine's passphrase has Key ID ${actualKeyId.toString('hex').slice(0, 8)}.`
    );
  }

  const key = deriveEncryptionKey(passphrase, headerInfo.kdfId, salt);
  const out: Buffer[] = [];
  let offset = HEADER_LEN;
  let index = 0;
  let sawEnd = false;

  try {
    while (offset < ciphertext.length) {
      if (offset + 4 > ciphertext.length) throw new Error('Encrypted payload truncated at chunk length.');
      const len = ciphertext.readUInt32BE(offset);
      offset += 4;
      if (offset + len + TAG_LEN > ciphertext.length) {
        throw new Error('Encrypted payload truncated inside chunk.');
      }
      const encSlice = ciphertext.subarray(offset, offset + len);
      offset += len;
      const tag = ciphertext.subarray(offset, offset + TAG_LEN);
      offset += TAG_LEN;

      const iv = buildChunkNonce(baseIv, index);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      if (len === 0) {
        decipher.setAAD(Buffer.concat([header, Buffer.from('END', 'ascii')]));
        decipher.setAuthTag(tag);
        decipher.final();
        sawEnd = true;
        break;
      }
      const idxBuf = Buffer.alloc(4);
      idxBuf.writeUInt32BE(index, 0);
      decipher.setAAD(Buffer.concat([header, idxBuf]));
      decipher.setAuthTag(tag);
      out.push(decipher.update(encSlice), decipher.final());
      index++;
    }
    if (!sawEnd || offset !== ciphertext.length) {
      throw new Error('Encrypted stream missing authenticated END marker or has trailing garbage.');
    }
    return { plaintext: Buffer.concat(out), header: headerInfo };
  } finally {
    key.fill(0);
  }
}

/**
 * Streaming file encryption into AEAD .bbx envelope (optionally split into N-MB parts for iCloud/FAT32).
 * Zero plaintext is written outside private staging; zero passphrases ever touch CLI args.
 */
export async function encryptFileStream(
  sourceFile: string,
  destBasePath: string,
  passphrase: string,
  options?: {
    magic?: EnvelopeMagic;
    codec?: PayloadCodecId;
    kdfId?: number;
    splitVolumeMb?: number;
    onProgress?: (bytes: number, total: number) => void | Promise<void>;
  }
): Promise<{ outputFiles: string[]; totalBytes: number; sha256: string; keyIdHex: string }> {
  const magic = options?.magic ?? BBX_MAGIC;
  const codec = options?.codec ?? PayloadCodec.TAR_ZSTD;
  const kdfId = options?.kdfId ?? KdfId.SCRYPT;
  const splitBytes =
    options?.splitVolumeMb && options.splitVolumeMb > 0
      ? Math.max(1024, Math.floor(options.splitVolumeMb * 1024 * 1024))
      : 0;
  const chunkSize = DEFAULT_CHUNK_SIZE;

  const salt = crypto.randomBytes(16);
  const baseIv = crypto.randomBytes(12);
  const keyId = computeKeyIdBytes(passphrase);
  const header = buildHeader(magic, kdfId, codec, chunkSize, salt, baseIv, keyId);
  const key = deriveEncryptionKey(passphrase, kdfId, salt);

  const overallSha = crypto.createHash('sha256');
  const outputFiles: string[] = [];
  let totalWritten = 0;
  let partIdx = 1;
  let partWritten = 0;
  let currentFd: number | null = null;

  const openNextPart = (): void => {
    if (currentFd !== null) fs.closeSync(currentFd);
    const outPath = splitBytes > 0 ? `${destBasePath}.part${String(partIdx).padStart(3, '0')}` : destBasePath;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    currentFd = fs.openSync(outPath, 'w');
    outputFiles.push(outPath);
    partIdx++;
    partWritten = 0;
  };

  const writeEncryptedBytes = (buf: Buffer): void => {
    overallSha.update(buf);
    if (currentFd === null) openNextPart();
    if (splitBytes === 0) {
      fs.writeSync(currentFd!, buf);
      totalWritten += buf.length;
      return;
    }
    let off = 0;
    while (off < buf.length) {
      if (partWritten >= splitBytes) openNextPart();
      const space = splitBytes - partWritten;
      const take = Math.min(space, buf.length - off);
      fs.writeSync(currentFd!, buf, off, take);
      off += take;
      partWritten += take;
      totalWritten += take;
    }
  };

  const inFd = fs.openSync(sourceFile, 'r');
  try {
    const sourceSize = fs.fstatSync(inFd).size;
    let bytesRead = 0;
    let nextReport = Date.now() + 2000;
    writeEncryptedBytes(header);
    const readBuf = Buffer.alloc(chunkSize);
    let index = 0;
    while (true) {
      const n = fs.readSync(inFd, readBuf, 0, chunkSize, null);
      if (n === 0) break;
      const plainSlice = readBuf.subarray(0, n);
      const iv = buildChunkNonce(baseIv, index);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const idxBuf = Buffer.alloc(4);
      idxBuf.writeUInt32BE(index, 0);
      cipher.setAAD(Buffer.concat([header, idxBuf]));
      const enc = Buffer.concat([cipher.update(plainSlice), cipher.final()]);
      const tag = cipher.getAuthTag();
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeUInt32BE(enc.length, 0);
      writeEncryptedBytes(lenBuf);
      writeEncryptedBytes(enc);
      writeEncryptedBytes(tag);
      bytesRead += n;
      if (options?.onProgress && Date.now() >= nextReport) {
        await options.onProgress(bytesRead, sourceSize);
        nextReport = Date.now() + 2000;
      }
      index++;
    }
    const endIv = buildChunkNonce(baseIv, index);
    const endCipher = crypto.createCipheriv('aes-256-gcm', key, endIv);
    endCipher.setAAD(Buffer.concat([header, Buffer.from('END', 'ascii')]));
    endCipher.final();
    const endTag = endCipher.getAuthTag();
    writeEncryptedBytes(Buffer.alloc(4, 0));
    writeEncryptedBytes(endTag);

    return {
      outputFiles,
      totalBytes: totalWritten,
      sha256: overallSha.digest('hex'),
      keyIdHex: keyId.toString('hex'),
    };
  } finally {
    fs.closeSync(inFd);
    if (currentFd !== null) fs.closeSync(currentFd);
    key.fill(0);
  }
}

export function resolveSplitVolumePaths(archivePath: string): string[] {
  if (/\.part\d{3}$/.test(archivePath)) {
    const prefix = archivePath.replace(/\.part\d{3}$/, '');
    const dir = path.dirname(archivePath);
    const basePrefix = path.basename(prefix);
    const parts = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith(`${basePrefix}.part`) && /\.part\d{3}$/.test(name))
      .sort();
    return parts.map((name) => path.join(dir, name));
  }
  const part1 = `${archivePath}.part001`;
  if (!fs.existsSync(archivePath) && fs.existsSync(part1)) {
    return resolveSplitVolumePaths(part1);
  }
  return [archivePath];
}

class MultiFileReader {
  private files: string[];
  private fileIdx = 0;
  private fd: number | null = null;
  private buffer: Buffer = Buffer.alloc(0);

  constructor(files: string[]) {
    this.files = files;
  }

  readExact(n: number): Buffer | null {
    while (this.buffer.length < n) {
      const chunk = this.readRawChunk(Math.max(64 * 1024, n - this.buffer.length));
      if (chunk === null) {
        if (this.buffer.length === 0) return null;
        throw new Error('Unexpected end of encrypted stream.');
      }
      this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    }
    const out = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    return out;
  }

  hasMoreData(): boolean {
    if (this.buffer.length > 0) return true;
    const probe = this.readRawChunk(1);
    if (probe === null) return false;
    this.buffer = probe;
    return true;
  }

  private readRawChunk(size: number): Buffer | null {
    while (this.fileIdx < this.files.length) {
      if (this.fd === null) {
        this.fd = fs.openSync(this.files[this.fileIdx]!, 'r');
      }
      const buf = Buffer.alloc(size);
      const n = fs.readSync(this.fd, buf, 0, size, null);
      if (n > 0) return buf.subarray(0, n);
      fs.closeSync(this.fd);
      this.fd = null;
      this.fileIdx++;
    }
    return null;
  }

  close(): void {
    if (this.fd !== null) {
      fs.closeSync(this.fd);
      this.fd = null;
    }
  }
}

/**
 * Streaming AEAD decryption or verification (pass destFile = null to verify integrity without writing plaintext!).
 */
export async function decryptOrVerifyFileStream(
  archivePath: string,
  destFile: string | null,
  passphrase: string
): Promise<{ header: EnvelopeHeaderInfo; plaintextBytes: number; plaintextSha256: string }> {
  const parts = resolveSplitVolumePaths(archivePath);
  const reader = new MultiFileReader(parts);
  let outFd: number | null = null;
  let key: Buffer | null = null;

  try {
    const headerBuf = reader.readExact(HEADER_LEN);
    if (!headerBuf) throw new Error('Archive is empty.');
    const headerInfo = parseEnvelopeHeader(headerBuf);
    const salt = headerBuf.subarray(12, 28);
    const baseIv = headerBuf.subarray(28, 40);
    const expectedKeyId = headerBuf.subarray(40, 48);
    const actualKeyId = computeKeyIdBytes(passphrase);

    if (!crypto.timingSafeEqual(expectedKeyId, actualKeyId)) {
      throw new Error(
        `Passphrase mismatch: archive expects Key ID ${headerInfo.keyIdHex.slice(0, 8)}, ` +
          `provided passphrase has Key ID ${actualKeyId.toString('hex').slice(0, 8)}.`
      );
    }

    key = deriveEncryptionKey(passphrase, headerInfo.kdfId, salt);
    if (destFile) {
      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      outFd = fs.openSync(destFile, 'w');
    }

    const plainSha = crypto.createHash('sha256');
    let plaintextBytes = 0;
    let index = 0;
    let sawEnd = false;

    while (true) {
      const lenBuf = reader.readExact(4);
      if (!lenBuf) break;
      const len = lenBuf.readUInt32BE(0);
      const encSlice = len > 0 ? reader.readExact(len) : Buffer.alloc(0);
      const tag = reader.readExact(TAG_LEN);
      if (!encSlice || !tag) throw new Error('Encrypted archive ended unexpectedly.');

      const iv = buildChunkNonce(baseIv, index);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      if (len === 0) {
        decipher.setAAD(Buffer.concat([headerBuf, Buffer.from('END', 'ascii')]));
        decipher.setAuthTag(tag);
        decipher.final();
        sawEnd = true;
        break;
      }

      const idxBuf = Buffer.alloc(4);
      idxBuf.writeUInt32BE(index, 0);
      decipher.setAAD(Buffer.concat([headerBuf, idxBuf]));
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(encSlice), decipher.final()]);
      plainSha.update(plain);
      plaintextBytes += plain.length;
      if (outFd !== null) fs.writeSync(outFd, plain);
      index++;
    }

    if (!sawEnd || reader.hasMoreData()) {
      throw new Error('Encrypted archive failed truncation check (missing END tag or trailing bytes).');
    }

    return {
      header: headerInfo,
      plaintextBytes,
      plaintextSha256: plainSha.digest('hex'),
    };
  } finally {
    reader.close();
    if (outFd !== null) fs.closeSync(outFd);
    if (key) key.fill(0);
  }
}

/**
 * Legacy compatibility decryptor for `backup-scripts` GPBK v1 `.tar.aes` files:
 *   0..3   "GPBK", 4: version 1, 5..20: 16B salt, 21..36: 16B IV, 37..-32: AES-256-CBC PKCS7, -32..: HMAC-SHA256
 *   KDF: PBKDF2-HMAC-SHA256, 200000 iterations, 64B (32B AES key + 32B HMAC key).
 */
export async function decryptLegacyGpbkFile(
  sourceFile: string,
  destFile: string,
  passphrase: string
): Promise<void> {
  const stat = await fsp.stat(sourceFile);
  const LEGACY_HEADER = 37;
  const LEGACY_MAC = 32;
  if (stat.size < LEGACY_HEADER + LEGACY_MAC) {
    throw new Error('Legacy .tar.aes archive is too small.');
  }
  const raw = await fsp.readFile(sourceFile);
  const header = raw.subarray(0, LEGACY_HEADER);
  if (header.subarray(0, 4).toString('ascii') !== 'GPBK' || header.readUInt8(4) !== 1) {
    throw new Error('Not a valid legacy GPBK v1 .tar.aes archive.');
  }
  const salt = header.subarray(5, 21);
  const iv = header.subarray(21, 37);
  const cipherData = raw.subarray(LEGACY_HEADER, raw.length - LEGACY_MAC);
  const expectedMac = raw.subarray(raw.length - LEGACY_MAC);

  const keys = crypto.pbkdf2Sync(Buffer.from(passphrase, 'utf8'), salt, 200000, 64, 'sha256');
  const aesKey = keys.subarray(0, 32);
  const macKey = keys.subarray(32, 64);

  try {
    const hmac = crypto.createHmac('sha256', macKey);
    hmac.update(header);
    hmac.update(cipherData);
    const actualMac = hmac.digest();
    if (!crypto.timingSafeEqual(expectedMac, actualMac)) {
      throw new Error('Wrong passphrase or damaged legacy .tar.aes archive.');
    }
    const decipher = crypto.createDecipheriv('aes-256-cbc', aesKey, iv);
    const plain = Buffer.concat([decipher.update(cipherData), decipher.final()]);
    await fsp.mkdir(path.dirname(destFile), { recursive: true });
    await fsp.writeFile(destFile, plain);
  } finally {
    keys.fill(0);
  }
}

export async function sha256File(filePath: string, onRead?: (bytes: number) => void | Promise<void>): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
    const report = onRead?.(chunk.length);
    if (report) await report;
  }
  return hash.digest('hex');
}

export function sha256Buffer(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function generateEmergencyRecoveryKit(params: {
  keyIdHex: string;
  machineName: string;
  createdAt?: string;
}): string {
  const date = params.createdAt ?? new Date().toISOString();
  return [
    '====================================================================',
    '               BACKUP BRIDGE — OFFLINE RECOVERY KIT                 ',
    '====================================================================',
    '',
    `Generated:      ${date}`,
    `Machine:        ${params.machineName}`,
    `Key ID:         ${params.keyIdHex.slice(0, 8)} (full: ${params.keyIdHex})`,
    'Encryption:     AES-256-GCM (64 KB authenticated chunks) + scrypt',
    '',
    'IMPORTANT: Write your passphrase below BY HAND and store this page',
    'offline (safe / fireproof folder / password manager).',
    'NEVER save your plaintext passphrase in Git or inside Cloud Drives.',
    '',
    '  Passphrase:   ________________________________________________',
    '',
    '  Passphrase',
    '  Hint (opt.):  ________________________________________________',
    '',
    '--------------------------------------------------------------------',
    'HOW TO RESTORE WITHOUT BACKUP BRIDGE INSTALLED (Node.js >= 20)',
    '--------------------------------------------------------------------',
    '1. Copy your encrypted archive (*.tar.zst.bbx or *.7z.bbx) locally.',
    '2. Decrypt using the zero-dependency script shipped with Backup Bridge:',
    '     node scripts/decrypt-bbx.mjs backup.tar.zst.bbx restored.tar.zst',
    '3. Extract the decrypted archive into a NEW folder:',
    '     tar --zstd -xf restored.tar.zst -C ./restored-projects',
    '   (Or open restored.7z in 7-Zip if using 7-Zip mode.)',
    '',
    'HOW TO RESTORE WITH BACKUP BRIDGE',
    '  backup-bridge restore --archive <path> --dest <new-empty-folder>',
    '====================================================================',
    '',
  ].join('\n');
}
