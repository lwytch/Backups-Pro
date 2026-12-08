import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { expandUserPath, getLinuxExtraBinDirs, resolveAppDirectories, resolveCommandAbsolutePath } from './paths.js';
import { execFileAsync } from './process.js';
import zlib from 'node:zlib';
import {
  BBX_MAGIC,
  decryptLegacyGpbkFile,
  decryptOrVerifyFileStream,
  encryptFileStream,
  PayloadCodec,
  sha256File,
} from './crypto.js';
import { copyScannedTree, type SkippedSymlink } from './copy-tree.js';
import { formatBytes, isPathInside, toLongPath } from './paths.js';
import type { ScannedItem } from './scanner.js';
import { removeDirForceWindowsSafe } from './staging.js';
import { createPaxTarFile, extractPaxTarFile, listPaxTarFile, type TarListItem } from './tar.js';
import type { BackupFormat, DestinationType } from './types.js';


async function runSevenZip(
  bin: string, args: string[], options: { cwd?: string; timeout: number }, password?: string,
  onProgress?: (percent: number) => Promise<void>
): Promise<void> {
  if (!password && !onProgress) {
    await execFileAsync(bin, args, options);
    return;
  }
  const flags = args.map(arg => onProgress && arg === '-bsp0' ? '-bsp1' : arg);
  const child = spawn(bin, flags, { ...options, windowsHide: true, stdio: 'pipe' });
  let detail = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { detail = (detail + chunk).slice(-8192); });
  const exited = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`7-Zip stopped (${signal ?? code}). ${detail.trim()}`));
    });
    child.stdin.on('error', (err: NodeJS.ErrnoException) => { if (err.code !== 'EPIPE') reject(err); });
  });
  child.stdin.end(password ? password + '\n' + password + '\n' : undefined, 'utf8');
  const report = async () => {
    let nextReport = 0;
    let tail = '';
    for await (const chunk of child.stdout) {
      const text = tail + chunk.toString();
      const progress = Array.from(text.matchAll(/\b(\d{1,3})%/g)).at(-1);
      tail = text.slice(-3);
      if (progress && onProgress && Date.now() >= nextReport) {
        await onProgress(Number(progress[1]));
        nextReport = Date.now() + 2000;
      }
    }
  };
  try { await Promise.all([exited, report()]); }
  catch (err) { child.kill(); throw err; }
}

const CLOUD_SYNC_DEST_TYPES = new Set<DestinationType>([
  'google-drive',
  'onedrive-personal',
  'onedrive-business',
  'icloud',
  'nordlocker',
  'dropbox',
]);

/**
 * Enforces safety guardrails so mutable chunk stores or live `.git` mirrors are NEVER written
 * into desktop cloud sync folders (which causes sync-conflict corruption).
 */
export function assertFormatAllowedForDestination(
  format: BackupFormat,
  destType: DestinationType,
  containsGitRepos: boolean
): void {
  if (format === 'restic' && CLOUD_SYNC_DEST_TYPES.has(destType)) {
    throw new Error(
      `Blocked unsafe configuration: mutable deduplicated "restic" repositories must NOT be stored inside desktop cloud sync folders (${destType}). Use "tar-zst-bbx" or "7z-bbx" for cloud sync folders, or use "restic" on External USB Drives / Local / NAS.`
    );
  }
  if (format === 'encrypted-mirror' && containsGitRepos && CLOUD_SYNC_DEST_TYPES.has(destType)) {
    throw new Error(
      `Blocked unsafe configuration: mirroring live Git repositories into cloud sync folders (${destType}) risks corrupting .git state. Use immutable snapshots ("tar-zst-bbx" or "7z-bbx").`
    );
  }
}

export async function findSevenZipExecutable(configured?: string): Promise<string | null> {
  const candidates: string[] = [];
  if (configured?.trim()) candidates.push(expandUserPath(configured.trim()));
  if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files\\7-Zip\\7z.exe',
      'C:\\Program Files (x86)\\7-Zip\\7z.exe',
      await resolveCommandAbsolutePath('7z.exe'),
      await resolveCommandAbsolutePath('7z')
    );
  } else {
    candidates.push(
      await resolveCommandAbsolutePath('7zz'),
      await resolveCommandAbsolutePath('7z'),
      ...getLinuxExtraBinDirs().flatMap((dir) => [path.join(dir, '7zz'), path.join(dir, '7z')])
    );
  }
  const seen = new Set<string>();
  for (const bin of candidates) {
    if (!bin || seen.has(bin)) continue;
    seen.add(bin);
    try {
      await execFileAsync(bin, ['i'], { timeout: 5000 });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

export async function findResticExecutable(configured?: string): Promise<string | null> {
  const candidates: string[] = [];
  if (configured?.trim()) candidates.push(expandUserPath(configured.trim()));
  candidates.push(await resolveCommandAbsolutePath('restic'));
  if (process.platform !== 'win32') {
    for (const dir of getLinuxExtraBinDirs()) {
      candidates.push(path.join(dir, 'restic'));
    }
  }
  candidates.push(
    path.join(resolveAppDirectories().stateDir, 'tools', process.platform === 'win32' ? 'restic.exe' : 'restic')
  );
  const seen = new Set<string>();
  for (const bin of candidates) {
    if (!bin || seen.has(bin)) continue;
    seen.add(bin);
    try {
      await execFileAsync(bin, ['version'], { timeout: 5000 });
      return bin;
    } catch {
      // next
    }
  }
  return null;
}

function hasNativeZstd(): boolean {
  return typeof (zlib as unknown as { createZstdCompress?: unknown }).createZstdCompress === 'function';
}

async function compressFile(inputPath: string, outputPath: string, preferZstd: boolean, level: number,
  onProgress?: (message: string) => Promise<void>
): Promise<'zstd' | 'gzip'> {
  const useZstd = preferZstd && hasNativeZstd();
  const z = zlib as unknown as {
    createZstdCompress?: (opts?: { params?: Record<number, number> }) => NodeJS.ReadWriteStream;
    constants: Record<string, number>;
  };
  const compressor = useZstd
    ? z.createZstdCompress!({
        params: { [z.constants.ZSTD_c_compressionLevel ?? 100]: Math.min(19, Math.max(1, level * 2)) },
      })
    : zlib.createGzip({ level: Math.min(9, Math.max(1, level)) });

  const size = (await fsp.stat(inputPath)).size;
  async function* reportInput(source: AsyncIterable<Buffer>) {
    let bytes = 0;
    let nextReport = Date.now() + 2000;
    for await (const chunk of source) {
      bytes += chunk.length;
      if (onProgress && Date.now() >= nextReport) {
        await onProgress(`Compressing · ${formatBytes(bytes)} of ${formatBytes(size)} read`);
        nextReport = Date.now() + 2000;
      }
      yield chunk;
    }
  }
  await pipeline(fs.createReadStream(inputPath), reportInput, compressor, fs.createWriteStream(outputPath));
  return useZstd ? 'zstd' : 'gzip';
}

async function decompressFile(inputPath: string, outputPath: string, codec: 'zstd' | 'gzip'): Promise<void> {
  const z = zlib as unknown as { createZstdDecompress?: () => NodeJS.ReadWriteStream };
  const decompressor = codec === 'zstd' ? z.createZstdDecompress!() : zlib.createGunzip();
  await pipeline(fs.createReadStream(inputPath), decompressor, fs.createWriteStream(outputPath));
}

export function getArchiveExtensionForFormat(format: BackupFormat): string {
  switch (format) {
    case 'tar-zst-bbx':
      return hasNativeZstd() ? 'tar.zst.bbx' : 'tar.gz.bbx';
    case '7z-bbx':
      return '7z.bbx';
    case '7z-aes256':
      return '7z';
    case 'git-bundle-bbx':
      return 'bundle.bbx';
    default:
      return 'tar.zst.bbx';
  }
}

export interface CreatedArchiveResult {
  primaryArchivePath: string;
  outputFiles: string[]; // 1 file normally, or [.part001, .part002, ...] when split
  archiveBytes: number;
  archiveSha256: string;
  encryptionLabel: string;
  keyIdHex: string;
  skippedSymlinks?: SkippedSymlink[];
}

/**
 * Builds and encrypts a snapshot archive inside private local staging.
 * Default modes (`tar-zst-bbx` and `7z-bbx`) NEVER pass passphrases in CLI arguments.
 */
export async function createEncryptedArchive(params: {
  format: BackupFormat;
  items: ScannedItem[];
  roots: string[];
  workDir: string;
  archiveBaseName: string; // without extension
  passphrase: string;
  compressionLevel: number;
  splitVolumeMb?: number;
  sevenZipPath?: string;
  onProgress?: (message: string) => Promise<void>;
}): Promise<CreatedArchiveResult> {
  const { format, items, roots, workDir, archiveBaseName, passphrase, compressionLevel, splitVolumeMb } = params;
  await fsp.mkdir(workDir, { recursive: true });

  if (format === 'tar-zst-bbx') {
    const plainTar = path.join(workDir, 'payload.tar');
    const compressedPath = path.join(workDir, hasNativeZstd() ? 'payload.tar.zst' : 'payload.tar.gz');
    try {
      const totalBytes = items.reduce((sum, item) => sum + item.size, 0);
      await createPaxTarFile(items, plainTar, async (files, bytes) => {
        await params.onProgress?.(`Packed ${files.toLocaleString()} files · ${formatBytes(bytes)} of ${formatBytes(totalBytes)}`);
      });
      await params.onProgress?.(`Compressing ${formatBytes(totalBytes)} of source data`);
      const usedCodec = await compressFile(plainTar, compressedPath, true, compressionLevel, params.onProgress);
      await fsp.rm(plainTar, { force: true });

      const ext = usedCodec === 'zstd' ? 'tar.zst.bbx' : 'tar.gz.bbx';
      const destBase = path.join(workDir, `${archiveBaseName}.${ext}`);
      await params.onProgress?.('Encrypting the compressed archive');
      const enc = await encryptFileStream(compressedPath, destBase, passphrase, {
        onProgress: (bytes, total) => params.onProgress?.(`Encrypting · ${formatBytes(bytes)} of ${formatBytes(total)}`),
        magic: BBX_MAGIC,
        codec: usedCodec === 'zstd' ? PayloadCodec.TAR_ZSTD : PayloadCodec.TAR_GZIP,
        splitVolumeMb,
      });
      await fsp.rm(compressedPath, { force: true });

      return {
        primaryArchivePath: enc.outputFiles[0]!,
        outputFiles: enc.outputFiles,
        archiveBytes: enc.totalBytes,
        archiveSha256: enc.sha256,
        encryptionLabel: `aead-aes256-gcm-scrypt-${usedCodec}`,
        keyIdHex: enc.keyIdHex,
      };
    } finally {
      await fsp.rm(plainTar, { force: true }).catch(() => {});
      await fsp.rm(compressedPath, { force: true }).catch(() => {});
    }
  }

  if (format === '7z-bbx' || format === '7z-aes256') {
    const sevenZip = await findSevenZipExecutable(params.sevenZipPath);
    if (!sevenZip) {
      throw new Error('7-Zip executable not found. Install 7-Zip or switch format to "tar-zst-bbx" (zero external dependencies).');
    }

    // 7-Zip recursively enumerates directory arguments. Give it a tree containing
    // only scanned members so excluded descendants can never enter the archive.
    const stagingTree = await fsp.mkdtemp(path.join(workDir, '7z-input-'));
    const inner7z = path.join(workDir, format === '7z-bbx' ? 'plain.7z' : `${archiveBaseName}.7z`);
    const args = ['a', '-t7z', `-mx=${compressionLevel}`, '-snl', '-y', '-bso0', '-bsp0'];
    if (format === '7z-aes256') {
      // A bare -p prompts for the secret on standard input.
      args.push('-mhe=on', '-p');
      if (splitVolumeMb && splitVolumeMb > 0) args.push(`-v${splitVolumeMb}m`);
    }
    args.push(`-w${workDir}`, inner7z, '.');

    try {
      const stagedCopy = await copyScannedTree(items, stagingTree, async (files) => {
        await params.onProgress?.(`Preparing 7-Zip input · ${files.toLocaleString()} files copied`);
      });
      await params.onProgress?.('Compressing the scanned files with 7-Zip');
      await runSevenZip(sevenZip, args, { cwd: stagingTree, timeout: 4 * 60 * 60 * 1000 },
        format === '7z-aes256' ? passphrase : undefined, async percent => params.onProgress?.(`7-Zip compression · ${percent}%`));
      await removeDirForceWindowsSafe(stagingTree);

      if (format === '7z-bbx') {
        const destBase = path.join(workDir, `${archiveBaseName}.7z.bbx`);
        const enc = await encryptFileStream(inner7z, destBase, passphrase, {
          magic: BBX_MAGIC,
          codec: PayloadCodec.SEVEN_ZIP,
          splitVolumeMb,
        });
        await fsp.rm(inner7z, { force: true });
        return {
          primaryArchivePath: enc.outputFiles[0]!,
          outputFiles: enc.outputFiles,
          archiveBytes: enc.totalBytes,
          archiveSha256: enc.sha256,
          encryptionLabel: '7z-aead-aes256-gcm-scrypt',
          keyIdHex: enc.keyIdHex,
          skippedSymlinks: stagedCopy.skippedSymlinks,
        };
      }

      // Raw 7z-aes256 (possibly split .7z.001)
      const dirFiles = await fsp.readdir(workDir);
      const baseLeaf = path.basename(inner7z);
      const parts = dirFiles
        .filter((name) => name === baseLeaf || name.startsWith(`${baseLeaf}.`))
        .sort()
        .map((name) => path.join(workDir, name));
      let totalBytes = 0;
      for (const p of parts) totalBytes += (await fsp.stat(p)).size;
      const sha = await sha256File(parts[0]!);

      return {
        primaryArchivePath: parts[0]!,
        outputFiles: parts,
        archiveBytes: totalBytes,
        archiveSha256: sha,
        encryptionLabel: '7z-aes256-mhe',
        keyIdHex: '',
        skippedSymlinks: stagedCopy.skippedSymlinks,
      };
    } finally {
      if (format === '7z-bbx') await fsp.rm(inner7z, { force: true }).catch(() => {});
      await removeDirForceWindowsSafe(stagingTree).catch(() => {});
    }
  }

  throw new Error(`createEncryptedArchive does not directly build format "${format}" (use dedicated engine).`);
}

/**
 * Creates a crash-consistent encrypted `git bundle --all` supplement archive for every repo.
 * Note: Git bundles capture committed refs only (NOT uncommitted working-tree files or ignored .env files).
 */
export async function createEncryptedGitBundleArchive(params: {
  repoPaths: string[];
  workDir: string;
  archiveBaseName: string;
  passphrase: string;
  gitBin: string;
}): Promise<CreatedArchiveResult> {
  const bundleStage = path.join(params.workDir, 'git-bundles');
  await fsp.mkdir(bundleStage, { recursive: true });
  const entries: ScannedItem[] = [];

  for (let i = 0; i < params.repoPaths.length; i++) {
    const repo = params.repoPaths[i]!;
    const slug = `${path.basename(repo)}-${i + 1}.bundle`;
    const bundlePath = path.join(bundleStage, slug);
    try {
      await execFileAsync(params.gitBin, ['-C', repo, '-c', 'safe.directory=*', 'bundle', 'create', bundlePath, '--all'], {
        timeout: 120_000,
      });
      const stat = await fsp.stat(bundlePath);
      entries.push({
        rootIndex: 0,
        relPath: slug,
        absPath: bundlePath,
        kind: 'file',
        size: stat.size,
        mode: 0o644,
        mtimeMs: stat.mtimeMs,
      });
    } catch {
      // Empty repos without commits cannot produce a git bundle; skip cleanly
    }
  }

  const plainTar = path.join(params.workDir, 'bundles.tar');
  await createPaxTarFile(entries, plainTar);
  const destBase = path.join(params.workDir, `${params.archiveBaseName}.bundle.bbx`);
  const enc = await encryptFileStream(plainTar, destBase, params.passphrase, {
    magic: BBX_MAGIC,
    codec: PayloadCodec.GIT_BUNDLE,
  });
  await fsp.rm(plainTar, { force: true }).catch(() => {});
  await fsp.rm(bundleStage, { recursive: true, force: true }).catch(() => {});

  return {
    primaryArchivePath: enc.outputFiles[0]!,
    outputFiles: enc.outputFiles,
    archiveBytes: enc.totalBytes,
    archiveSha256: enc.sha256,
    encryptionLabel: 'git-bundle-aead-aes256-gcm',
    keyIdHex: enc.keyIdHex,
  };
}

/**
 * Runs a deduplicated incremental `restic` backup onto an External Hard Drive or Local/NAS folder.
 * Passes password ONLY via `RESTIC_PASSWORD` environment variable (never CLI args).
 */
export async function runResticBackup(params: {
  repoDir: string;
  sourcePaths: string[];
  excludeDirs: string[];
  excludeFiles: string[];
  passphrase: string;
  tags: string[];
  destType: DestinationType;
  resticPath?: string;
  allowRestic?: boolean;
}): Promise<{ snapshotId: string; summaryOutput: string }> {
  if (params.allowRestic === false) {
    throw new Error(
      'Restic is currently disabled by Tool Security settings. Enable "Allow restic deduplicated repositories" in Software & Security to run restic backups.'
    );
  }
  assertFormatAllowedForDestination('restic', params.destType, true);
  const restic = await findResticExecutable(params.resticPath);
  if (!restic) {
    throw new Error('Restic is not installed. Install restic or switch this destination to "tar-zst-bbx".');
  }

  const env = { ...process.env, RESTIC_PASSWORD: params.passphrase, RESTIC_REPOSITORY: params.repoDir };
  if (!fs.existsSync(path.join(params.repoDir, 'config'))) {
    await fsp.mkdir(params.repoDir, { recursive: true });
    await execFileAsync(restic, ['init'], { env, timeout: 60_000 });
  }

  const args = ['backup', '--json'];
  for (const tag of params.tags) args.push('--tag', tag);
  for (const ex of [...params.excludeDirs, ...params.excludeFiles]) {
    if (ex.toLowerCase() !== '.git') args.push('--exclude', ex);
  }
  args.push('--', ...params.sourcePaths);

  const { stdout } = await execFileAsync(restic, args, { env, timeout: 4 * 60 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 });
  let snapshotId = '';
  for (const line of stdout.trim().split(/\r?\n/).reverse()) {
    try {
      const obj = JSON.parse(line) as { message_type?: string; snapshot_id?: string };
      if (obj.message_type === 'summary' && obj.snapshot_id) {
        snapshotId = obj.snapshot_id;
        break;
      }
    } catch {
      // skip
    }
  }
  if (!snapshotId) throw new Error('Restic finished without reporting a snapshot ID.');
  await execFileAsync(restic, ['cat', 'snapshot', snapshotId], { env, timeout: 60_000 });
  return { snapshotId, summaryOutput: stdout };
}

/**
 * Verifies an encrypted archive cryptographically WITHOUT writing plaintext to disk (Balanced mode).
 */
export async function verifyEncryptedArchiveStream(
  archivePath: string,
  passphrase: string,
  sevenZipPath?: string
): Promise<{ verified: boolean; details: string; keyIdHex?: string }> {
  const lower = archivePath.toLowerCase();
  if (lower.endsWith('.bbx') || /\.bbx\.part\d{3}$/.test(lower)) {
    const res = await decryptOrVerifyFileStream(archivePath, null, passphrase);
    return {
      verified: true,
      details: `AEAD stream authenticated (${res.plaintextBytes} bytes verified, zero tampering, keyId=${res.header.keyIdHex.slice(0, 8)})`,
      keyIdHex: res.header.keyIdHex,
    };
  }
  if (lower.endsWith('.7z') || /\.7z\.\d{3}$/.test(lower)) {
    const sevenZip = await findSevenZipExecutable(sevenZipPath);
    if (!sevenZip) throw new Error('7-Zip is required to test .7z archives.');
    await runSevenZip(sevenZip, ['t', '-y', archivePath], { timeout: 60 * 60 * 1000 }, passphrase);
    return { verified: true, details: '7-Zip archive test (CRC + AES decryption) passed.' };
  }
  throw new Error(`Unsupported archive type for stream verification: ${path.basename(archivePath)}`);
}

/**
 * Lists files inside an encrypted `.tar.zst.bbx` / `.tar.gz.bbx` archive so the GUI Restore Wizard
 * can offer selective single-repo or single-file restoration.
 */
export async function listEncryptedArchiveContents(
  archivePath: string,
  passphrase: string,
  workDir: string
): Promise<TarListItem[]> {
  await fsp.mkdir(workDir, { recursive: true });
  const compressed = path.join(workDir, 'list-payload.bin');
  const plainTar = path.join(workDir, 'list-payload.tar');
  try {
    const res = await decryptOrVerifyFileStream(archivePath, compressed, passphrase);
    if (res.header.codec === PayloadCodec.TAR_ZSTD || res.header.codec === PayloadCodec.TAR_GZIP) {
      await decompressFile(compressed, plainTar, res.header.codec === PayloadCodec.TAR_ZSTD ? 'zstd' : 'gzip');
      return await listPaxTarFile(plainTar);
    }
    if (res.header.codec === PayloadCodec.GIT_BUNDLE) {
      return await listPaxTarFile(compressed);
    }
    throw new Error('Archive listing is supported for PAX tar (.tar.zst.bbx / .tar.gz.bbx / .bundle.bbx) snapshots.');
  } finally {
    await fsp.rm(compressed, { force: true }).catch(() => {});
    await fsp.rm(plainTar, { force: true }).catch(() => {});
  }
}

/**
 * Extracts ANY Backups Pro archive (`.tar.zst.bbx`, `.tar.gz.bbx`, `.7z.bbx`, `.7z`, `.bundle.bbx`)
 * OR legacy `backup-scripts` archive (`.tar.aes` GPBK v1) into a safe destination folder.
 */
export async function extractEncryptedArchive(params: {
  archivePath: string;
  destDir: string;
  passphrase: string;
  workDir: string;
  onlyPrefix?: string;
  sevenZipPath?: string;
  liveSourcePathsToProtect?: string[];
  onProgress?: (percent: number) => Promise<void>;
  onSkippedSymlink?: (info: { path: string; linkTarget: string; reason: string }) => void;
}): Promise<void> {
  const { archivePath, destDir, passphrase, workDir, onlyPrefix, sevenZipPath, liveSourcePathsToProtect, onSkippedSymlink } = params;

  for (const livePath of liveSourcePathsToProtect ?? []) {
    if (livePath && isPathInside(destDir, livePath)) {
      throw new Error(
        `Refusing to restore directly inside live source folder "${livePath}". Choose a new destination folder first.`
      );
    }
  }

  await fsp.mkdir(workDir, { recursive: true });
  await fsp.mkdir(toLongPath(destDir), { recursive: true });
  const lower = archivePath.toLowerCase();

  if (lower.endsWith('.bbx') || /\.bbx\.part\d{3}$/.test(lower)) {
    const decFile = path.join(workDir, 'decrypted.payload');
    const plainTar = path.join(workDir, 'decrypted.tar');
    try {
      const res = await decryptOrVerifyFileStream(archivePath, decFile, passphrase);
      if (res.header.codec === PayloadCodec.TAR_ZSTD || res.header.codec === PayloadCodec.TAR_GZIP) {
        await decompressFile(decFile, plainTar, res.header.codec === PayloadCodec.TAR_ZSTD ? 'zstd' : 'gzip');
        await extractPaxTarFile(plainTar, destDir, { onlyPrefix, onSkippedSymlink });
        return;
      }
      if (res.header.codec === PayloadCodec.GIT_BUNDLE) {
        await extractPaxTarFile(decFile, destDir, { onlyPrefix, onSkippedSymlink });
        return;
      }
      if (res.header.codec === PayloadCodec.SEVEN_ZIP) {
        const sevenZip = await findSevenZipExecutable(sevenZipPath);
        if (!sevenZip) throw new Error('7-Zip is required to extract .7z.bbx archives.');
        const args = ['x', `-o${destDir}`, '-snl', '-y', '-bso0', '-bsp0', decFile];
        if (onlyPrefix) args.push(onlyPrefix, `${onlyPrefix}/*`);
        await runSevenZip(sevenZip, args, { timeout: 4 * 60 * 60 * 1000 }, undefined, params.onProgress);
        return;
      }
      throw new Error(`Unsupported payload codec ${res.header.codec} in .bbx archive.`);
    } finally {
      await fsp.rm(decFile, { force: true }).catch(() => {});
      await fsp.rm(plainTar, { force: true }).catch(() => {});
    }
  }

  if (lower.endsWith('.7z') || /\.7z\.\d{3}$/.test(lower)) {
    const sevenZip = await findSevenZipExecutable(sevenZipPath);
    if (!sevenZip) throw new Error('7-Zip is required to extract .7z archives.');
    const args = ['x', `-o${destDir}`, '-snl', '-y', '-bso0', '-bsp0', archivePath];
    if (onlyPrefix) args.push(onlyPrefix, `${onlyPrefix}/*`);
    await runSevenZip(sevenZip, args, { timeout: 4 * 60 * 60 * 1000 }, passphrase, params.onProgress);
    return;
  }

  if (lower.endsWith('.tar.aes')) {
    // Legacy backup-scripts GPBK v1 compatibility!
    const plainTar = path.join(workDir, 'legacy.tar');
    try {
      await decryptLegacyGpbkFile(archivePath, plainTar, passphrase);
      await extractPaxTarFile(plainTar, destDir, { onlyPrefix });
      return;
    } finally {
      await fsp.rm(plainTar, { force: true }).catch(() => {});
    }
  }

  throw new Error(`Unknown archive format: ${path.basename(archivePath)}`);
}
