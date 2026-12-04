import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { sha256File } from './crypto.js';
import { sanitizeSlug, toLongPath } from './paths.js';
import type { TarInputEntry } from './tar.js';

export interface ScannedItem extends TarInputEntry {
  rootIndex: number;
  sha256?: string;
}

export interface TreeScanResult {
  items: ScannedItem[];
  unreadable: Array<{ relPath: string; reason: string }>;
  gitRepoRelPaths: string[];
  rootPrefixes: string[];
  excludedDirCount: number;
  excludedFileCount: number;
  excludedSampleDirs: string[];
  excludedSampleFiles: string[];
  fileCount: number;
  directoryCount: number;
  symlinkCount: number;
  totalBytes: number;
  contentSha256: string;
  fileSha256: string[];
  manifestLines: string[];
}

export function matchesExcludedName(name: string, patterns: string[]): boolean {
  const lower = name.toLowerCase();
  for (const raw of patterns) {
    const pat = raw.trim().toLowerCase();
    if (!pat) continue;
    if (pat.startsWith('*.')) {
      if (lower.endsWith(pat.slice(1))) return true;
    } else if (lower === pat) {
      return true;
    }
  }
  return false;
}

/**
 * Scans one or more source root folders into a unified normalized archive tree.
 * When a SourceGroup binds multiple folders, each root is mounted under its sanitized top-level name
 * (deduplicated if two roots share the same basename) so restores never collide.
 * `.git` directories and `.git` pointer files (worktrees/submodules) are NEVER excluded.
 */
export async function scanSourceRoots(
  roots: string[],
  options: {
    useExcludes: boolean;
    excludeDirectories: string[];
    excludeFileNames: string[];
    computeHashes?: boolean;
    onProgress?: (files: number, bytesRead: number, folder: string) => Promise<void>;
  }
): Promise<TreeScanResult> {
  const items: ScannedItem[] = [];
  const unreadable: Array<{ relPath: string; reason: string }> = [];
  const gitRepoSet = new Set<string>();
  const rootPrefixes: string[] = [];
  let excludedDirCount = 0;
  let excludedFileCount = 0;
  const excludedSampleDirs: string[] = [];
  const excludedSampleFiles: string[] = [];
  const singleRoot = roots.length === 1;
  const usedPrefixes = new Set<string>();

  const computeHashes = options.computeHashes ?? true;
  let scannedFiles = 0;
  let scannedBytes = 0;
  let currentFolder = '';
  let nextReport = Date.now() + 2000;
  const countBytes = (bytes: number) => {
    scannedBytes += bytes;
    if (Date.now() >= nextReport) {
      nextReport = Date.now() + 2000;
      return options.onProgress?.(scannedFiles, scannedBytes, currentFolder);
    }
  };

  for (let rootIndex = 0; rootIndex < roots.length; rootIndex++) {
    const rawRoot = path.resolve(roots[rootIndex]!);
    const rootLabel = `Folder ${rootIndex + 1}/${roots.length} · ${path.basename(rawRoot) || rawRoot}`;
    currentFolder = rootLabel;
    await options.onProgress?.(scannedFiles, scannedBytes, currentFolder);
    if (!fs.existsSync(toLongPath(rawRoot))) {
      throw new Error(`Source folder does not exist: ${rawRoot}`);
    }

    let rootPrefix = '';
    if (!singleRoot) {
      const base = sanitizeSlug(path.basename(rawRoot), `root-${rootIndex + 1}`, 48);
      let candidate = base;
      let suffix = 2;
      while (usedPrefixes.has(candidate.toLowerCase())) {
        candidate = `${base}-${suffix++}`;
      }
      usedPrefixes.add(candidate.toLowerCase());
      rootPrefix = candidate;
      const rootStat = await fsp.lstat(toLongPath(rawRoot));
      items.push({
        rootIndex,
        relPath: rootPrefix,
        absPath: rawRoot,
        kind: 'dir',
        size: 0,
        mode: rootStat.mode & 0o7777,
        mtimeMs: rootStat.mtimeMs,
      });
    }
    rootPrefixes.push(rootPrefix);

    // Check if the root itself is a Git repo
    if (fs.existsSync(toLongPath(path.join(rawRoot, '.git')))) {
      gitRepoSet.add(rootPrefix || '.');
    }

    const stack: Array<{ absDir: string; relDir: string; inDotGit: boolean }> = [
      { absDir: rawRoot, relDir: rootPrefix, inDotGit: false },
    ];

    while (stack.length > 0) {
      const current = stack.pop()!;
      if (options.onProgress) {
        const subfolder = path.relative(rawRoot, current.absDir);
        currentFolder = subfolder ? `${rootLabel}${path.sep}${subfolder}` : rootLabel;
        await countBytes(0);
      }
      let entries: fs.Dirent[];
      try {
        entries = await fsp.readdir(toLongPath(current.absDir), { withFileTypes: true });
      } catch (err) {
        unreadable.push({
          relPath: current.relDir || '.',
          reason: err instanceof Error ? err.message : String(err),
        });
        continue;
      }

      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

      for (const entry of entries) {
        if (/[\r\n\t]/.test(entry.name)) {
          unreadable.push({
            relPath: current.relDir ? `${current.relDir}/${entry.name}` : entry.name,
            reason: 'Filename contains tab or newline control characters.',
          });
          continue;
        }

        const absPath = path.join(current.absDir, entry.name);
        const relPath = current.relDir ? `${current.relDir}/${entry.name}` : entry.name;
        const isDotGit = entry.name.toLowerCase() === '.git';

        let stat: fs.Stats;
        try {
          stat = await fsp.lstat(toLongPath(absPath));
        } catch (err) {
          unreadable.push({ relPath, reason: err instanceof Error ? err.message : String(err) });
          continue;
        }

        if (stat.isSymbolicLink()) {
          if (options.useExcludes && !current.inDotGit && !isDotGit && matchesExcludedName(entry.name, options.excludeFileNames)) {
            excludedFileCount++;
            if (excludedSampleFiles.length < 15) excludedSampleFiles.push(relPath);
            continue;
          }
          try {
            const linkTarget = await fsp.readlink(toLongPath(absPath));
            items.push({
              rootIndex,
              relPath,
              absPath,
              kind: 'symlink',
              size: 0,
              mode: stat.mode & 0o7777,
              mtimeMs: stat.mtimeMs,
              linkTarget,
            });
          } catch (err) {
            unreadable.push({ relPath, reason: err instanceof Error ? err.message : String(err) });
          }
          continue;
        }

        if (stat.isDirectory()) {
          if (isDotGit) {
            gitRepoSet.add(current.relDir || '.');
          } else if (options.useExcludes && !current.inDotGit && matchesExcludedName(entry.name, options.excludeDirectories)) {
            excludedDirCount++;
            if (excludedSampleDirs.length < 15) excludedSampleDirs.push(relPath);
            continue;
          }
          items.push({
            rootIndex,
            relPath,
            absPath,
            kind: 'dir',
            size: 0,
            mode: stat.mode & 0o7777,
            mtimeMs: stat.mtimeMs,
          });
          stack.push({ absDir: absPath, relDir: relPath, inDotGit: current.inDotGit || isDotGit });
          continue;
        }

        if (stat.isFile()) {
          if (isDotGit) {
            // Git worktree or submodule pointer file!
            gitRepoSet.add(current.relDir || '.');
          } else if (options.useExcludes && !current.inDotGit && matchesExcludedName(entry.name, options.excludeFileNames)) {
            excludedFileCount++;
            if (excludedSampleFiles.length < 15) excludedSampleFiles.push(relPath);
            continue;
          }

          let fileHash: string | undefined;
          if (computeHashes) {
            try {
              fileHash = await sha256File(toLongPath(absPath), options.onProgress ? countBytes : undefined);
            } catch (err) {
              unreadable.push({ relPath, reason: err instanceof Error ? err.message : String(err) });
              continue;
            }
          }

          scannedFiles++;
          if (!computeHashes) await countBytes(stat.size);
          items.push({
            rootIndex,
            relPath,
            absPath,
            kind: 'file',
            size: stat.size,
            mode: stat.mode & 0o7777,
            mtimeMs: stat.mtimeMs,
            sha256: fileHash,
          });
          continue;
        }
        unreadable.push({
          relPath,
          reason: 'Unsupported filesystem entry type. Only regular files, folders and symbolic links can be backed up.',
        });
      }
    }
  }

  items.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

  let fileCount = 0;
  let directoryCount = 0;
  let symlinkCount = 0;
  let totalBytes = 0;
  const fileSha256: string[] = [];
  const manifestLines: string[] = [];
  const contentHash = crypto.createHash('sha256');

  for (const item of items) {
    if (item.kind === 'dir') {
      directoryCount++;
      const line = `D\t${item.relPath}`;
      manifestLines.push(line);
      contentHash.update(`${line}\n`);
    } else if (item.kind === 'symlink') {
      symlinkCount++;
      const line = `L\t${item.relPath}\t${item.linkTarget ?? ''}`;
      manifestLines.push(line);
      contentHash.update(`${line}\n`);
    } else {
      fileCount++;
      totalBytes += item.size;
      if (item.sha256) fileSha256.push(item.sha256);
      const line = `F\t${item.relPath}\t${item.size}\t${item.sha256 ?? ''}`;
      manifestLines.push(line);
      contentHash.update(`${line}\n`);
    }
  }

  // Sort hashes independently so safe manifests never reveal ordering or filenames
  fileSha256.sort();
  await options.onProgress?.(fileCount, totalBytes, 'Scan complete');

  return {
    items,
    unreadable,
    gitRepoRelPaths: [...gitRepoSet].sort(),
    rootPrefixes,
    excludedDirCount,
    excludedFileCount,
    excludedSampleDirs,
    excludedSampleFiles,
    fileCount,
    directoryCount,
    symlinkCount,
    totalBytes,
    contentSha256: contentHash.digest('hex'),
    fileSha256,
    manifestLines,
  };
}
