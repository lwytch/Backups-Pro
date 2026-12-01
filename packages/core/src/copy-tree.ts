import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { isPathInside, toLongPath } from './paths.js';
import type { ScannedItem } from './scanner.js';

/** Materialize the scanner's exact, parent-first selection in a new empty directory. */
export async function copyScannedTree(
  items: ScannedItem[],
  root: string,
  onProgress?: (files: number) => Promise<void>,
): Promise<void> {
  let files = 0;
  let nextReport = Date.now() + 2000;
  for (const item of items) {
    const target = path.resolve(root, item.relPath);
    if (target === root || !isPathInside(target, root)) throw new Error('Invalid scanned path.');
    const dest = toLongPath(target);
    if (item.kind === 'dir') {
      await fsp.mkdir(dest);
    } else if (item.kind === 'symlink') {
      const link = await fsp.readlink(toLongPath(item.absPath));
      if (link !== item.linkTarget) throw new Error(`Source link changed during backup: ${item.relPath}`);
      await fsp.symlink(link, dest);
    } else {
      const source = toLongPath(item.absPath);
      if (!(await fsp.lstat(source)).isFile())
        throw new Error(`Source file changed during backup: ${item.relPath}`);
      await fsp.copyFile(source, dest, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
      await fsp.utimes(dest, new Date(item.mtimeMs), new Date(item.mtimeMs));
      files++;
    }
    if (onProgress && Date.now() >= nextReport) {
      await onProgress(files);
      nextReport = Date.now() + 2000;
    }
  }
}
