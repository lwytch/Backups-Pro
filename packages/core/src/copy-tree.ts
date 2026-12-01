import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { isPathInside, toLongPath } from './paths.js';
import type { ScannedItem } from './scanner.js';

export interface SkippedSymlink {
  relPath: string;
  linkTarget: string;
  reason: string;
}

export interface CopyTreeResult {
  copiedFiles: number;
  reusedFiles: number;
  skippedSymlinks: SkippedSymlink[];
}

const UNSUPPORTED_SYMLINK_CODES = new Set([
  'EISDIR',
  'EPERM',
  'ENOTSUP',
  'EOPNOTSUPP',
  'EINVAL',
  'ENOSYS',
  'EROFS',
  'EXDEV',
  'EACCES',
]);

/**
 * Normalizes symlink target strings for cross-platform verification comparisons.
 * Windows NTFS directory junctions may report a trailing backslash on `readlink`.
 */
export function normalizeSymlinkTarget(target: string): string {
  if (process.platform === 'win32' && target.length > 3 && target.endsWith('\\')) {
    return target.slice(0, -1);
  }
  return target;
}

/**
 * Attempts to materialize a symlink or Windows directory junction at `destPath`.
 * On Windows, prefers `'junction'` for directory targets (which works on NTFS without Admin/Developer Mode).
 * When the destination filesystem does not support symlinks (e.g. exFAT/FAT32 external SSDs or restricted Windows permissions),
 * returns `{ created: false, reason }` instead of crashing the entire backup.
 */
export async function tryCreateSymlink(
  linkTarget: string,
  destPath: string,
  sourceAbsPath?: string,
): Promise<{ created: boolean; reason?: string }> {
  const tryLink = async (type?: 'file' | 'dir' | 'junction'): Promise<void> => {
    if (type) {
      await fsp.symlink(linkTarget, destPath, type);
    } else {
      await fsp.symlink(linkTarget, destPath);
    }
  };

  if (process.platform === 'win32') {
    let targetIsDir = linkTarget.endsWith('\\') || linkTarget.endsWith('/');
    if (!targetIsDir) {
      const probePath = sourceAbsPath
        ? toLongPath(sourceAbsPath)
        : path.isAbsolute(linkTarget)
          ? toLongPath(linkTarget)
          : undefined;
      if (probePath) {
        const st = await fsp.stat(probePath).catch(() => null);
        if (st?.isDirectory()) targetIsDir = true;
      }
    }

    const attempts: Array<'junction' | 'dir' | 'file' | undefined> = targetIsDir
      ? ['junction', 'dir']
      : [undefined, 'junction'];

    let lastErr: NodeJS.ErrnoException | null = null;
    for (const kind of attempts) {
      try {
        await tryLink(kind);
        return { created: true };
      } catch (err) {
        lastErr = err as NodeJS.ErrnoException;
        if (!lastErr.code || !UNSUPPORTED_SYMLINK_CODES.has(lastErr.code)) {
          throw err;
        }
      }
    }
    return {
      created: false,
      reason: `${lastErr?.code ?? 'UNSUPPORTED'}: ${lastErr?.message ?? 'Symlinks unsupported on destination filesystem'}`,
    };
  }

  try {
    await tryLink();
    return { created: true };
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code && UNSUPPORTED_SYMLINK_CODES.has(e.code)) {
      return { created: false, reason: `${e.code}: ${e.message}` };
    }
    throw err;
  }
}

/**
 * Materialize the scanner's exact, parent-first selection in `root`.
 * When `resume` is true, existing destination files whose size and mtime match are reused
 * (avoiding redoing hours of work after an interruption), and stale extra entries in the
 * staging folder are pruned before final full SHA-256 verification.
 */
export async function copyScannedTree(
  items: ScannedItem[],
  root: string,
  onProgress?: (files: number, reused?: number) => Promise<void>,
  options?: { resume?: boolean; allowSkippedSymlinks?: boolean },
): Promise<CopyTreeResult> {
  const resume = Boolean(options?.resume);
  const allowSkippedSymlinks = options?.allowSkippedSymlinks ?? true;
  let files = 0;
  let reused = 0;
  const skippedSymlinks: SkippedSymlink[] = [];
  let nextReport = Date.now() + 2000;

  if (resume) {
    // Prune any leftover files/dirs in the staging dir that are NOT in the current scan
    const expectedPaths = new Set(items.map((i) => i.relPath));
    const pruneDir = async (absDir: string, relPrefix: string): Promise<void> => {
      let entries: fs.Dirent[];
      try {
        entries = await fsp.readdir(toLongPath(absDir), { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const full = path.join(absDir, entry.name);
        if (!expectedPaths.has(rel)) {
          await fsp.chmod(toLongPath(full), 0o666).catch(() => {});
          await fsp.rm(toLongPath(full), { recursive: true, force: true }).catch(() => {});
        } else if (entry.isDirectory()) {
          await pruneDir(full, rel);
        }
      }
    };
    await pruneDir(root, '');
  }

  for (const item of items) {
    const target = path.resolve(root, item.relPath);
    if (target === root || !isPathInside(target, root)) throw new Error('Invalid scanned path.');
    const dest = toLongPath(target);
    if (item.kind === 'dir') {
      await fsp.mkdir(dest, { recursive: true });
    } else if (item.kind === 'symlink') {
      const link = await fsp.readlink(toLongPath(item.absPath));
      if (normalizeSymlinkTarget(link) !== normalizeSymlinkTarget(item.linkTarget ?? '')) {
        throw new Error(`Source link changed during backup: ${item.relPath}`);
      }
      if (resume) {
        const existingTarget = await fsp.readlink(dest).catch(() => null);
        if (existingTarget && normalizeSymlinkTarget(existingTarget) === normalizeSymlinkTarget(link)) {
          reused++;
          continue;
        }
        await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
      }
      const created = await tryCreateSymlink(link, dest, item.absPath);
      if (!created.created) {
        if (!allowSkippedSymlinks) {
          throw new Error(`Failed to create symlink ${item.relPath}: ${created.reason}`);
        }
        skippedSymlinks.push({
          relPath: item.relPath,
          linkTarget: link,
          reason: created.reason ?? 'Destination filesystem does not support symlinks',
        });
      }
    } else {
      const source = toLongPath(item.absPath);
      if (!(await fsp.lstat(source)).isFile())
        throw new Error(`Source file changed during backup: ${item.relPath}`);
      if (resume) {
        const existing = await fsp.lstat(dest).catch(() => null);
        if (
          existing?.isFile() &&
          existing.size === item.size &&
          Math.abs(existing.mtimeMs - item.mtimeMs) <= 2500
        ) {
          reused++;
          files++;
          if (onProgress && Date.now() >= nextReport) {
            await onProgress(files, reused);
            nextReport = Date.now() + 2000;
          }
          continue;
        }
        if (existing) {
          await fsp.chmod(dest, 0o666).catch(() => {});
          await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
        }
      }
      await fsp.copyFile(source, dest, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
      await fsp.utimes(dest, new Date(item.mtimeMs), new Date(item.mtimeMs)).catch(() => {});
      files++;
    }
    if (onProgress && Date.now() >= nextReport) {
      await onProgress(files, reused);
      nextReport = Date.now() + 2000;
    }
  }
  return { copiedFiles: files - reused, reusedFiles: reused, skippedSymlinks };
}
