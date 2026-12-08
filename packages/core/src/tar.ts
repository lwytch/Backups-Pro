import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { tryCreateSymlink } from './copy-tree.js';
import { isPathInside, toLongPath } from './paths.js';

/**
 * Pure TypeScript PAX / USTAR tar packer & unpacker.
 * Guarantees identical cross-platform behavior on Windows and Linux with:
 *  - Unlimited path lengths (PAX `path` extended header)
 *  - Unlimited symlink target lengths (PAX `linkpath` extended header)
 *  - Exact POSIX permission mode & mtime preservation
 *  - Table-of-contents listing and selective single-repo / prefix extraction
 */

export interface TarInputEntry {
  relPath: string; // POSIX forward-slash relative path
  absPath: string;
  kind: 'file' | 'dir' | 'symlink';
  size: number;
  mode: number;
  mtimeMs: number;
  linkTarget?: string;
}

export interface TarListItem {
  path: string;
  kind: 'file' | 'dir' | 'symlink';
  size: number;
  mode: number;
  mtimeMs: number;
  linkTarget?: string;
}

const BLOCK_SIZE = 512;

function encodePaxRecord(key: string, value: string): Buffer {
  const payload = ` ${key}=${value}\n`;
  const payloadBytes = Buffer.byteLength(payload, 'utf8');
  let len = payloadBytes + String(payloadBytes).length;
  while (String(len).length + payloadBytes !== len) {
    len = String(len).length + payloadBytes;
  }
  return Buffer.from(`${len}${payload}`, 'utf8');
}

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const oct = Math.max(0, Math.floor(value)).toString(8);
  const padded = oct.padStart(length - 1, '0').slice(-(length - 1));
  buf.write(padded, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function buildHeaderBlock(params: {
  name: string;
  mode: number;
  size: number;
  mtimeSec: number;
  typeflag: string;
  linkname?: string;
}): Buffer {
  const header = Buffer.alloc(BLOCK_SIZE, 0);
  const nameBytes = Buffer.from(params.name, 'utf8');
  nameBytes.copy(header, 0, 0, Math.min(100, nameBytes.length));
  writeOctal(header, 100, 8, params.mode & 0o7777);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, params.size);
  writeOctal(header, 136, 12, params.mtimeSec);
  // Checksum field filled with spaces before calculation
  header.fill(0x20, 148, 156);
  header.write(params.typeflag, 156, 1, 'ascii');
  if (params.linkname) {
    const linkBytes = Buffer.from(params.linkname, 'utf8');
    linkBytes.copy(header, 157, 0, Math.min(100, linkBytes.length));
  }
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');

  let checksum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) {
    checksum += header[i]!;
  }
  const chkStr = checksum.toString(8).padStart(6, '0');
  header.write(chkStr, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function padToBlock(size: number): number {
  const rem = size % BLOCK_SIZE;
  return rem === 0 ? 0 : BLOCK_SIZE - rem;
}

export async function createPaxTarFile(
  entries: TarInputEntry[],
  outputTarPath: string,
  onProgress?: (files: number, bytes: number) => Promise<void>
): Promise<void> {
  await fsp.mkdir(path.dirname(outputTarPath), { recursive: true });
  const outFd = fs.openSync(outputTarPath, 'w');
  const zeroBlock = Buffer.alloc(BLOCK_SIZE, 0);
  const buf = Buffer.alloc(64 * 1024);
  let files = 0;
  let bytes = 0;
  let nextReport = Date.now() + 2000;

  try {
    const sorted = [...entries].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

    for (const entry of sorted) {
      const normalized = entry.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      const tarName = entry.kind === 'dir' && !normalized.endsWith('/') ? `${normalized}/` : normalized;
      const paxRecords: Buffer[] = [];

      if (Buffer.byteLength(tarName, 'utf8') > 99 || /[^\x20-\x7e]/.test(tarName)) {
        paxRecords.push(encodePaxRecord('path', tarName));
      }
      if (entry.linkTarget && (Buffer.byteLength(entry.linkTarget, 'utf8') > 99 || /[^\x20-\x7e]/.test(entry.linkTarget))) {
        paxRecords.push(encodePaxRecord('linkpath', entry.linkTarget));
      }
      if (entry.size > 0o77777777777) {
        paxRecords.push(encodePaxRecord('size', String(entry.size)));
      }

      if (paxRecords.length > 0) {
        const paxData = Buffer.concat(paxRecords);
        const paxHeader = buildHeaderBlock({
          name: `PaxHeaders/${path.posix.basename(tarName).slice(0, 70)}`,
          mode: 0o644,
          size: paxData.length,
          mtimeSec: Math.floor(entry.mtimeMs / 1000),
          typeflag: 'x',
        });
        fs.writeSync(outFd, paxHeader);
        fs.writeSync(outFd, paxData);
        const pad = padToBlock(paxData.length);
        if (pad > 0) fs.writeSync(outFd, zeroBlock.subarray(0, pad));
      }

      const typeflag = entry.kind === 'dir' ? '5' : entry.kind === 'symlink' ? '2' : '0';
      const header = buildHeaderBlock({
        name: tarName,
        mode: entry.mode || (entry.kind === 'dir' ? 0o755 : 0o644),
        size: entry.kind === 'file' ? entry.size : 0,
        mtimeSec: Math.floor(entry.mtimeMs / 1000),
        typeflag,
        linkname: entry.kind === 'symlink' ? entry.linkTarget : undefined,
      });
      fs.writeSync(outFd, header);

      if (entry.kind === 'file' && entry.size > 0) {
        const inFd = fs.openSync(toLongPath(entry.absPath), 'r');
        try {
          let remaining = entry.size;
          while (remaining > 0) {
            const n = fs.readSync(inFd, buf, 0, Math.min(buf.length, remaining), null);
            if (n <= 0) {
              throw new Error(`Source file shrank while archiving: ${entry.relPath}`);
            }
            fs.writeSync(outFd, buf, 0, n);
            remaining -= n;
            bytes += n;
            if (onProgress && Date.now() >= nextReport) {
              await onProgress(files, bytes);
              nextReport = Date.now() + 2000;
            }
          }
        } finally {
          fs.closeSync(inFd);
        }
        const pad = padToBlock(entry.size);
        if (pad > 0) fs.writeSync(outFd, zeroBlock.subarray(0, pad));
      }
      if (entry.kind === 'file') files++;
    }

    // Two 512-byte zero blocks terminate a tar archive
    fs.writeSync(outFd, zeroBlock);
    fs.writeSync(outFd, zeroBlock);
    await onProgress?.(files, bytes);
  } finally {
    fs.closeSync(outFd);
  }
}

function readCString(buf: Buffer, offset: number, len: number): string {
  const slice = buf.subarray(offset, offset + len);
  const zero = slice.indexOf(0);
  return (zero === -1 ? slice : slice.subarray(0, zero)).toString('utf8');
}

function parseOctal(buf: Buffer, offset: number, len: number): number {
  const raw = readCString(buf, offset, len).trim();
  if (!raw) return 0;
  return parseInt(raw, 8);
}

function parsePaxData(buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let pos = 0;
  while (pos < buf.length) {
    const spaceIdx = buf.indexOf(0x20, pos);
    if (spaceIdx === -1) break;
    const len = parseInt(buf.subarray(pos, spaceIdx).toString('ascii'), 10);
    if (!Number.isFinite(len) || len <= 0 || pos + len > buf.length) break;
    const record = buf.subarray(spaceIdx + 1, pos + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq !== -1) {
      out[record.slice(0, eq)] = record.slice(eq + 1);
    }
    pos += len;
  }
  return out;
}

function isZeroBlock(buf: Buffer): boolean {
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0) return false;
  }
  return true;
}

function assertSafeExtractPath(destRoot: string, entryRelPath: string): string {
  const cleaned = entryRelPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = cleaned.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.some((s) => s === '..')) {
    throw new Error(`Refusing unsafe path traversal in archive entry: ${entryRelPath}`);
  }
  const destAbs = path.resolve(destRoot, ...segments);
  const rootAbs = path.resolve(destRoot);
  const rel = path.relative(rootAbs, destAbs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Archive entry escapes destination root: ${entryRelPath}`);
  }
  return destAbs;
}

/**
 * Ensures no intermediate path component inside `destRoot` is a symbolic link
 * so archive entries cannot follow an earlier symlink outside the restore root.
 */
async function assertNoSymlinkAncestors(destRoot: string, targetAbs: string): Promise<void> {
  const rootAbs = path.resolve(destRoot);
  const rel = path.relative(rootAbs, path.resolve(targetAbs));
  if (!rel || rel === '.') return;
  const parts = rel.split(path.sep).filter(Boolean);
  let cur = rootAbs;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = path.join(cur, parts[i]!);
    const st = await fsp.lstat(toLongPath(cur)).catch(() => null);
    if (!st) break;
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing archive extraction through symlinked parent directory: ${parts.slice(0, i + 1).join('/')}`);
    }
  }
}

function isSymlinkTargetInsideRoot(destRoot: string, linkAbsPath: string, linkTarget: string): boolean {
  if (!linkTarget || path.isAbsolute(linkTarget) || /^[A-Za-z]:[\\/]/.test(linkTarget) || linkTarget.startsWith('\\\\')) {
    return false;
  }
  const resolved = path.resolve(path.dirname(linkAbsPath), linkTarget);
  return isPathInside(resolved, destRoot);
}

export async function listPaxTarFile(tarPath: string): Promise<TarListItem[]> {
  const items: TarListItem[] = [];
  const fd = fs.openSync(tarPath, 'r');
  const headerBuf = Buffer.alloc(BLOCK_SIZE);
  let pendingPax: Record<string, string> = {};

  try {
    let pos = 0;
    const stat = fs.fstatSync(fd);
    while (pos + BLOCK_SIZE <= stat.size) {
      fs.readSync(fd, headerBuf, 0, BLOCK_SIZE, pos);
      pos += BLOCK_SIZE;
      if (isZeroBlock(headerBuf)) continue;

      const typeflag = String.fromCharCode(headerBuf[156]!);
      const rawName = readCString(headerBuf, 0, 100);
      const prefix = readCString(headerBuf, 345, 155);
      const fullRawName = prefix ? `${prefix}/${rawName}` : rawName;
      const mode = parseOctal(headerBuf, 100, 8);
      const rawSize = parseOctal(headerBuf, 124, 12);
      const mtimeSec = parseOctal(headerBuf, 136, 12);
      const rawLink = readCString(headerBuf, 157, 100);

      const size = pendingPax.size ? parseInt(pendingPax.size, 10) : rawSize;
      const entryPath = (pendingPax.path ?? fullRawName).replace(/\/+$/, '');
      const linkTarget = pendingPax.linkpath ?? rawLink;

      if (typeflag === 'x' || typeflag === 'g') {
        const paxBuf = Buffer.alloc(rawSize);
        if (rawSize > 0) fs.readSync(fd, paxBuf, 0, rawSize, pos);
        if (typeflag === 'x') pendingPax = parsePaxData(paxBuf);
        pos += rawSize + padToBlock(rawSize);
        continue;
      }

      pendingPax = {};
      if (entryPath) {
        const kind = typeflag === '5' ? 'dir' : typeflag === '2' ? 'symlink' : 'file';
        items.push({
          path: entryPath,
          kind,
          size: kind === 'file' ? size : 0,
          mode,
          mtimeMs: mtimeSec * 1000,
          linkTarget: kind === 'symlink' ? linkTarget : undefined,
        });
      }
      pos += size + padToBlock(size);
    }
  } finally {
    fs.closeSync(fd);
  }
  return items;
}

export async function extractPaxTarFile(
  tarPath: string,
  destDir: string,
  options?: {
    onlyPrefix?: string;
    onSkippedSymlink?: (info: { path: string; linkTarget: string; reason: string }) => void;
  }
): Promise<TarListItem[]> {
  await fsp.mkdir(destDir, { recursive: true });
  const extracted: TarListItem[] = [];
  const onlyPrefix = options?.onlyPrefix
    ? options.onlyPrefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    : undefined;

  const fd = fs.openSync(tarPath, 'r');
  const headerBuf = Buffer.alloc(BLOCK_SIZE);
  let pendingPax: Record<string, string> = {};

  try {
    let pos = 0;
    const stat = fs.fstatSync(fd);
    while (pos + BLOCK_SIZE <= stat.size) {
      fs.readSync(fd, headerBuf, 0, BLOCK_SIZE, pos);
      pos += BLOCK_SIZE;
      if (isZeroBlock(headerBuf)) continue;

      const typeflag = String.fromCharCode(headerBuf[156]!);
      const rawName = readCString(headerBuf, 0, 100);
      const prefix = readCString(headerBuf, 345, 155);
      const fullRawName = prefix ? `${prefix}/${rawName}` : rawName;
      const mode = parseOctal(headerBuf, 100, 8);
      const rawSize = parseOctal(headerBuf, 124, 12);
      const mtimeSec = parseOctal(headerBuf, 136, 12);
      const rawLink = readCString(headerBuf, 157, 100);

      if (typeflag === 'x' || typeflag === 'g') {
        const paxBuf = Buffer.alloc(rawSize);
        if (rawSize > 0) fs.readSync(fd, paxBuf, 0, rawSize, pos);
        if (typeflag === 'x') pendingPax = parsePaxData(paxBuf);
        pos += rawSize + padToBlock(rawSize);
        continue;
      }

      const size = pendingPax.size ? parseInt(pendingPax.size, 10) : rawSize;
      const entryPath = (pendingPax.path ?? fullRawName).replace(/\/+$/, '');
      const linkTarget = pendingPax.linkpath ?? rawLink;
      pendingPax = {};

      const nextPos = pos + size + padToBlock(size);

      if (!entryPath) {
        pos = nextPos;
        continue;
      }

      if (onlyPrefix && entryPath !== onlyPrefix && !entryPath.startsWith(`${onlyPrefix}/`)) {
        pos = nextPos;
        continue;
      }

      const targetAbs = assertSafeExtractPath(destDir, entryPath);
      await assertNoSymlinkAncestors(destDir, targetAbs);
      const kind = typeflag === '5' ? 'dir' : typeflag === '2' ? 'symlink' : 'file';

      if (kind === 'dir') {
        await fsp.mkdir(toLongPath(targetAbs), { recursive: true });
        if (process.platform !== 'win32' && mode) {
          await fsp.chmod(targetAbs, mode).catch(() => {});
        }
      } else if (kind === 'symlink') {
        if (!isSymlinkTargetInsideRoot(destDir, targetAbs, linkTarget)) {
          options?.onSkippedSymlink?.({
            path: entryPath,
            linkTarget,
            reason: 'Blocked symlink target escaping restore root',
          });
        } else {
          await fsp.mkdir(toLongPath(path.dirname(targetAbs)), { recursive: true });
          await fsp.rm(toLongPath(targetAbs), { recursive: true, force: true }).catch(() => {});
          const linkRes = await tryCreateSymlink(linkTarget, toLongPath(targetAbs));
          if (!linkRes.created) {
            options?.onSkippedSymlink?.({
              path: entryPath,
              linkTarget,
              reason: linkRes.reason ?? 'Filesystem does not support symlinks',
            });
          }
        }
      } else {
        await fsp.mkdir(toLongPath(path.dirname(targetAbs)), { recursive: true });
        const existingTarget = await fsp.lstat(toLongPath(targetAbs)).catch(() => null);
        if (existingTarget?.isSymbolicLink()) {
          await fsp.unlink(toLongPath(targetAbs));
        }
        const outFd = fs.openSync(toLongPath(targetAbs), 'w');
        try {
          const copyBuf = Buffer.alloc(64 * 1024);
          let remaining = size;
          let readPos = pos;
          while (remaining > 0) {
            const n = fs.readSync(fd, copyBuf, 0, Math.min(copyBuf.length, remaining), readPos);
            if (n <= 0) throw new Error(`Truncated tar entry: ${entryPath}`);
            fs.writeSync(outFd, copyBuf, 0, n);
            remaining -= n;
            readPos += n;
          }
        } finally {
          fs.closeSync(outFd);
        }
        if (process.platform !== 'win32' && mode) {
          await fsp.chmod(targetAbs, mode).catch(() => {});
        }
        const mtime = new Date(mtimeSec * 1000);
        await fsp.utimes(toLongPath(targetAbs), mtime, mtime).catch(() => {});
      }

      extracted.push({
        path: entryPath,
        kind,
        size: kind === 'file' ? size : 0,
        mode,
        mtimeMs: mtimeSec * 1000,
        linkTarget: kind === 'symlink' ? linkTarget : undefined,
      });

      pos = nextPos;
    }
  } finally {
    fs.closeSync(fd);
  }
  return extracted;
}
