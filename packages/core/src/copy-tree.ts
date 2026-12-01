import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { isPathInside, toLongPath } from './paths.js';
import type { ScannedItem } from './scanner.js';

export interface CopyTreeResult {
  copiedFiles: number;
  reusedFiles: number;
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
  options?: { resume?: boolean },
): Promise<CopyTreeResult> {
  const resume = Boolean(options?.resume);
  let files = 0;
  let reused = 0;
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
      if (link !== item.linkTarget) throw new Error(`Source link changed during backup: ${item.relPath}`);
      if (resume) {
        const existingTarget = await fsp.readlink(dest).catch(() => null);
        if (existingTarget === link) {
          reused++;
          continue;
        }
        await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
      }
      await fsp.symlink(link, dest);
    } else {
      const source = toLongPath(item.absPath);
      if (!(await fsp.lstat(source)).isFile())
        throw new Error(`Source file changed during backup: ${item.relPath}`);
      if (resume) {
        const existing = await fsp.lstat(dest).catch(() => null);
        if (
          existing?.isFile() &&
          existing.size === item.size &&
          Math.abs(existing.mtimeMs - item.mtimeMs) < 2000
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
          await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
        }
      }
      await fsp.copyFile(source, dest, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
      await fsp.utimes(dest, new Date(item.mtimeMs), new Date(item.mtimeMs));
      files++;
    }
    if (onProgress && Date.now() >= nextReport) {
      await onProgress(files, reused);
      nextReport = Date.now() + 2000;
    }
  }
  return { copiedFiles: files - reused, reusedFiles: reused };
}
