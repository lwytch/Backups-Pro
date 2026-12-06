import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { BackupCatalog } from './catalog.js';
import { normalizeSymlinkTarget } from './copy-tree.js';
import { ensureAppDirectories, resolveAppDirectories, writeFileAtomic } from './paths.js';
import type { ScannedItem, TreeScanResult } from './scanner.js';
import type { AppConfig, BackupFormat, SnapshotRecord } from './types.js';

export const DIFF_META_FILENAME = '.backups-pro-diff.json';
export const LEGACY_DIFF_META_FILENAME = '.backup-bridge-diff.json';

export interface BaselineItemEntry {
  kind: 'file' | 'dir' | 'symlink';
  size: number;
  mtimeMs: number;
  sha256?: string;
  linkTarget?: string;
}

export interface FullBaselineIndex {
  schemaVersion: 1;
  snapshotId: string;
  archiveFile: string;
  sourceGroupId: string;
  machineId: string;
  format: BackupFormat;
  createdAt: string;
  contentSha256: string;
  fileCount: number;
  totalBytes: number;
  items: Record<string, BaselineItemEntry>;
}

export interface DiffArchiveMetadata {
  schemaVersion: 1;
  backupMode: 'differential';
  baseSnapshotId: string;
  baseArchiveFile: string;
  sourceGroupId: string;
  sourceGroupName: string;
  createdAt: string;
  addedCount: number;
  modifiedCount: number;
  deletedPaths: string[];
}

export interface ComputedDifferential {
  diffScan: TreeScanResult;
  addedCount: number;
  modifiedCount: number;
  unchangedFileCount: number;
  deletedPaths: string[];
}

export async function saveFullBaselineIndex(
  meta: {
    snapshotId: string;
    archiveFile: string;
    sourceGroupId: string;
    machineId: string;
    format: BackupFormat;
    createdAt: string;
    contentSha256: string;
    fileCount: number;
    totalBytes: number;
  },
  items: ScannedItem[],
  stagingPath?: string
): Promise<string> {
  const dirs = resolveAppDirectories(stagingPath);
  await ensureAppDirectories(dirs);

  const map: Record<string, BaselineItemEntry> = {};
  for (const item of items) {
    map[item.relPath] = {
      kind: item.kind,
      size: item.size,
      mtimeMs: item.mtimeMs,
      sha256: item.sha256,
      linkTarget: item.linkTarget,
    };
  }

  const payload: FullBaselineIndex = {
    schemaVersion: 1,
    ...meta,
    items: map,
  };

  const safeId = path.basename(meta.snapshotId);
  const outPath = path.join(dirs.baselinesDir, `${safeId}.json`);
  await writeFileAtomic(outPath, `${JSON.stringify(payload)}\n`, 0o600);

  // Prune old baseline index files (keep latest 6 per group/format)
  try {
    const entries = await fsp.readdir(dirs.baselinesDir, { withFileTypes: true });
    const sameBucket: Array<{ file: string; createdAt: string }> = [];
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.json')) continue;
      const full = path.join(dirs.baselinesDir, e.name);
      try {
        const parsed = JSON.parse(await fsp.readFile(full, 'utf8')) as Partial<FullBaselineIndex>;
        if (parsed.sourceGroupId === meta.sourceGroupId && parsed.format === meta.format) {
          sameBucket.push({ file: full, createdAt: parsed.createdAt ?? '' });
        }
      } catch {
        // ignore
      }
    }
    sameBucket.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    for (const stale of sameBucket.slice(6)) {
      await fsp.rm(stale.file, { force: true }).catch(() => {});
    }
  } catch {
    // non-fatal
  }

  return outPath;
}

export async function loadFullBaselineIndex(
  snapshotId: string,
  stagingPath?: string
): Promise<FullBaselineIndex | null> {
  const dirs = resolveAppDirectories(stagingPath);
  const safeId = path.basename(snapshotId);
  const filePath = path.join(dirs.baselinesDir, `${safeId}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(await fsp.readFile(filePath, 'utf8')) as FullBaselineIndex;
    if (parsed?.schemaVersion === 1 && parsed.items && typeof parsed.items === 'object') {
      return parsed;
    }
  } catch {
    // corrupted baseline file
  }
  return null;
}

export async function findUsableFullBaseline(
  catalog: BackupCatalog,
  config: AppConfig,
  sourceGroupId: string,
  effectiveFormat: BackupFormat,
  maxAgeDays = 7
): Promise<{ snapshot: SnapshotRecord; baseline: FullBaselineIndex } | null> {
  const latestFull = catalog.getLatestFullSnapshotForGroup(
    sourceGroupId,
    config.machine.machineId,
    effectiveFormat
  );
  if (!latestFull) return null;

  if (maxAgeDays > 0) {
    const ageDays = (Date.now() - Date.parse(latestFull.createdAt)) / (86400 * 1000);
    if (Number.isFinite(ageDays) && ageDays > maxAgeDays) {
      return null;
    }
  }

  const baseline = await loadFullBaselineIndex(latestFull.id, config.machine.stagingPath);
  if (!baseline) return null;

  return { snapshot: latestFull, baseline };
}

/**
 * Computes the exact cryptographic differential between `currentScan` and `baseline`.
 * Only added/modified files (plus needed ancestor directories) are packed into the diff tree;
 * deleted paths are listed deepest-first so restore removes deleted files before empty folders.
 */
export function computeDifferentialTree(
  currentScan: TreeScanResult,
  baseline: FullBaselineIndex
): ComputedDifferential {
  const currentByPath = new Map<string, ScannedItem>(currentScan.items.map((i) => [i.relPath, i]));
  const selectedPaths = new Set<string>();
  let addedCount = 0;
  let modifiedCount = 0;
  let unchangedFileCount = 0;

  const includeAncestors = (relPath: string): void => {
    const parts = relPath.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parentRel = parts.slice(0, i).join('/');
      if (currentByPath.has(parentRel)) {
        selectedPaths.add(parentRel);
      }
    }
  };

  for (const item of currentScan.items) {
    const prev = baseline.items[item.relPath];
    if (item.kind === 'file') {
      if (!prev) {
        addedCount++;
        selectedPaths.add(item.relPath);
        includeAncestors(item.relPath);
      } else if (prev.kind !== 'file' || prev.sha256 !== item.sha256) {
        modifiedCount++;
        selectedPaths.add(item.relPath);
        includeAncestors(item.relPath);
      } else {
        unchangedFileCount++;
      }
    } else if (item.kind === 'symlink') {
      if (
        !prev ||
        prev.kind !== 'symlink' ||
        normalizeSymlinkTarget(prev.linkTarget ?? '') !== normalizeSymlinkTarget(item.linkTarget ?? '')
      ) {
        if (!prev) addedCount++;
        else modifiedCount++;
        selectedPaths.add(item.relPath);
        includeAncestors(item.relPath);
      }
    } else if (item.kind === 'dir') {
      if (!prev || prev.kind !== 'dir') {
        selectedPaths.add(item.relPath);
        includeAncestors(item.relPath);
      }
    }
  }

  const deletedPaths: string[] = [];
  for (const prevPath of Object.keys(baseline.items)) {
    if (!currentByPath.has(prevPath)) {
      deletedPaths.push(prevPath);
    }
  }
  // Deepest paths first so files are removed before their parent directories on restore
  deletedPaths.sort((a, b) => {
    const depthDiff = b.split('/').length - a.split('/').length;
    if (depthDiff !== 0) return depthDiff;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  const diffItems = currentScan.items
    .filter((i) => selectedPaths.has(i.relPath))
    .sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

  const diffScan = buildTreeScanFromItems(diffItems, currentScan);

  return {
    diffScan,
    addedCount,
    modifiedCount,
    unchangedFileCount,
    deletedPaths,
  };
}

export function buildTreeScanFromItems(
  items: ScannedItem[],
  sourceMeta?: Partial<TreeScanResult>
): TreeScanResult {
  const sorted = [...items].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  let fileCount = 0;
  let directoryCount = 0;
  let symlinkCount = 0;
  let totalBytes = 0;
  const fileSha256: string[] = [];
  const manifestLines: string[] = [];
  const contentHash = crypto.createHash('sha256');

  for (const item of sorted) {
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

  fileSha256.sort();
  return {
    items: sorted,
    unreadable: sourceMeta?.unreadable ?? [],
    gitRepoRelPaths: sourceMeta?.gitRepoRelPaths ?? [],
    rootPrefixes: sourceMeta?.rootPrefixes ?? [],
    excludedDirCount: sourceMeta?.excludedDirCount ?? 0,
    excludedFileCount: sourceMeta?.excludedFileCount ?? 0,
    excludedSampleDirs: sourceMeta?.excludedSampleDirs ?? [],
    excludedSampleFiles: sourceMeta?.excludedSampleFiles ?? [],
    fileCount,
    directoryCount,
    symlinkCount,
    totalBytes,
    contentSha256: contentHash.digest('hex'),
    fileSha256,
    manifestLines,
  };
}
