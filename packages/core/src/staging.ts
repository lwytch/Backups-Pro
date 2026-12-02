import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BackupCatalog, readLiveRunState } from './catalog.js';
import { resolveDestinationTarget } from './destinations.js';
import {
  ensureAppDirectories,
  isPathInside,
  resolveAppDirectories,
  toLongPath,
  writeFileAtomic,
} from './paths.js';
import type { AppConfig, PendingApprovalRecord, StagingItemInfo } from './types.js';

/**
 * Recursively removes a staging directory, clearing Windows read-only attributes
 * (common inside `.git/objects/` copies) if standard `rm` encounters `EPERM`/`EACCES`.
 */
export async function removeDirForceWindowsSafe(targetPath: string): Promise<void> {
  const longTarget = toLongPath(targetPath);
  try {
    await fsp.rm(longTarget, { recursive: true, force: true });
    return;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'EACCES') throw err;
  }

  const clearReadOnly = async (p: string): Promise<void> => {
    const lp = toLongPath(p);
    const st = await fsp.lstat(lp).catch(() => null);
    if (!st) return;
    if (!st.isSymbolicLink()) {
      await fsp.chmod(lp, st.isDirectory() ? 0o777 : 0o666).catch(() => {});
    }
    if (st.isDirectory()) {
      const entries = await fsp.readdir(lp, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        await clearReadOnly(path.join(p, entry.name));
      }
    }
  };

  await clearReadOnly(targetPath);
  await fsp.rm(longTarget, { recursive: true, force: true });
}

export async function measurePathStats(targetPath: string): Promise<{ sizeBytes: number; fileCount: number }> {
  let sizeBytes = 0;
  let fileCount = 0;
  const stack: string[] = [targetPath];

  while (stack.length > 0) {
    const cur = stack.pop()!;
    const lp = toLongPath(cur);
    const st = await fsp.lstat(lp).catch(() => null);
    if (!st) continue;
    if (st.isSymbolicLink()) {
      fileCount++;
      continue;
    }
    if (st.isFile()) {
      sizeBytes += st.size;
      fileCount++;
      continue;
    }
    if (st.isDirectory()) {
      const entries = await fsp.readdir(lp, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        stack.push(path.join(cur, entry.name));
      }
    }
  }
  return { sizeBytes, fileCount };
}

export async function listPendingApprovals(stagingPath?: string): Promise<PendingApprovalRecord[]> {
  const dirs = resolveAppDirectories(stagingPath);
  if (!fs.existsSync(dirs.pendingApprovalsDir)) return [];
  const results: PendingApprovalRecord[] = [];
  for (const entry of await fsp.readdir(dirs.pendingApprovalsDir, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(
        await fsp.readFile(path.join(dirs.pendingApprovalsDir, entry.name), 'utf8'),
      ) as PendingApprovalRecord;
      if (parsed?.id && parsed?.kind) {
        results.push(parsed);
      }
    } catch {
      // ignore corrupted approval file
    }
  }
  return results.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function savePendingApproval(
  record: PendingApprovalRecord,
  stagingPath?: string,
): Promise<string> {
  const dirs = resolveAppDirectories(stagingPath);
  await ensureAppDirectories(dirs);
  const filePath = path.join(dirs.pendingApprovalsDir, `${record.id}.json`);
  await writeFileAtomic(filePath, `${JSON.stringify(record, null, 2)}\n`, 0o600);
  return filePath;
}

export async function deletePendingApproval(id: string, stagingPath?: string): Promise<void> {
  const dirs = resolveAppDirectories(stagingPath);
  const safeId = path.basename(id);
  await fsp.rm(path.join(dirs.pendingApprovalsDir, `${safeId}.json`), { force: true }).catch(() => {});
}

async function discoverDestinationResumeDirs(config: AppConfig): Promise<
  Array<{ fullPath: string; destinationName: string; label: string; modifiedAt: string }>
> {
  const found: Array<{ fullPath: string; destinationName: string; label: string; modifiedAt: string }> = [];
  const seen = new Set<string>();

  for (const dest of config.profile.destinations) {
    // Never walk desktop cloud sync folders (avoid placeholder hydration)
    if (!['external-drive', 'local-folder', 'nas'].includes(dest.type)) continue;
    const target = await resolveDestinationTarget(dest, config, 'probe');
    if (!target.available || !target.backupBridgeRoot || !fs.existsSync(toLongPath(target.backupBridgeRoot))) {
      continue;
    }
    const root = target.backupBridgeRoot;
    const machineEntries = await fsp.readdir(toLongPath(root), { withFileTypes: true }).catch(() => []);
    for (const mEntry of machineEntries) {
      if (!mEntry.isDirectory() || mEntry.name.startsWith('_')) continue;
      const mDir = path.join(root, mEntry.name);
      const groupEntries = await fsp.readdir(toLongPath(mDir), { withFileTypes: true }).catch(() => []);
      for (const gEntry of groupEntries) {
        if (!gEntry.isDirectory()) continue;
        const gDir = path.join(mDir, gEntry.name);
        if (gEntry.name.startsWith('.bb-resume-')) {
          const norm = path.resolve(gDir);
          if (seen.has(norm)) continue;
          seen.add(norm);
          const st = await fsp.stat(toLongPath(gDir)).catch(() => null);
          found.push({
            fullPath: norm,
            destinationName: dest.name,
            label: `${dest.name} · ${mEntry.name}/${gEntry.name}`,
            modifiedAt: st ? st.mtime.toISOString() : new Date().toISOString(),
          });
          continue;
        }
        const subEntries = await fsp.readdir(toLongPath(gDir), { withFileTypes: true }).catch(() => []);
        for (const sub of subEntries) {
          if (!sub.isDirectory() || !sub.name.startsWith('.bb-resume-')) continue;
          const full = path.resolve(path.join(gDir, sub.name));
          if (seen.has(full)) continue;
          seen.add(full);
          const st = await fsp.stat(toLongPath(full)).catch(() => null);
          found.push({
            fullPath: full,
            destinationName: dest.name,
            label: `${dest.name} · ${gEntry.name} (${sub.name})`,
            modifiedAt: st ? st.mtime.toISOString() : new Date().toISOString(),
          });
        }
      }
    }
  }
  return found;
}

/**
 * Inspects all Backup Bridge staging areas:
 *  - Local staging work folders (`staging/`)
 *  - Reachable Local/USB/NAS destination resume folders (`.bb-resume-*`)
 *  - Pending verified archive deliveries (`pending/`)
 *  - Pending live-change approval records (`pending-approvals/`)
 *
 * Pass `measureSizes: true` for exact byte/file counts; omit during fast UI bootstrap.
 */
export async function inspectStagingData(
  config: AppConfig,
  options?: { measureSizes?: boolean },
): Promise<StagingItemInfo[]> {
  const dirs = resolveAppDirectories(config.machine.stagingPath);
  const measureSizes = Boolean(options?.measureSizes);
  const items: StagingItemInfo[] = [];

  // 1. Local staging directory entries
  if (fs.existsSync(dirs.stagingDir)) {
    for (const entry of await fsp.readdir(dirs.stagingDir, { withFileTypes: true }).catch(() => [])) {
      const full = path.resolve(path.join(dirs.stagingDir, entry.name));
      const st = await fsp.lstat(toLongPath(full)).catch(() => null);
      const stats = measureSizes ? await measurePathStats(full) : undefined;
      items.push({
        id: `local:${entry.name}`,
        kind: 'local-staging',
        label: `Local staging · ${entry.name}`,
        path: full,
        modifiedAt: st ? st.mtime.toISOString() : new Date().toISOString(),
        sizeBytes: stats?.sizeBytes,
        fileCount: stats?.fileCount,
        note: 'Temporary workspace on staging drive (safe to clear when no backup is running).',
      });
    }
  }

  // 2. Destination `.bb-resume-*` staging folders
  const destResumes = await discoverDestinationResumeDirs(config);
  const approvals = await listPendingApprovals(config.machine.stagingPath);
  for (const r of destResumes) {
    const linkedApproval = approvals.find((a) => a.resumeDir && path.resolve(a.resumeDir) === r.fullPath);
    const stats = measureSizes ? await measurePathStats(r.fullPath) : undefined;
    items.push({
      id: `dest-resume:${r.fullPath}`,
      kind: 'destination-resume',
      label: r.label,
      path: r.fullPath,
      destinationName: r.destinationName,
      modifiedAt: r.modifiedAt,
      sizeBytes: stats?.sizeBytes,
      fileCount: stats?.fileCount,
      note: linkedApproval
        ? `Awaiting approval (${linkedApproval.liveChangedFiles.length} live-changed file(s)). Clearing deletes this staged copy.`
        : 'Resumable plain-copy staging folder from an interrupted/failed run.',
    });
  }

  // 3. Pending deliveries (verified archives awaiting offline/failed destination delivery)
  if (fs.existsSync(dirs.pendingDeliveriesDir)) {
    for (const entry of await fsp.readdir(dirs.pendingDeliveriesDir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      const full = path.resolve(path.join(dirs.pendingDeliveriesDir, entry.name));
      const st = await fsp.lstat(toLongPath(full)).catch(() => null);
      const stats = measureSizes ? await measurePathStats(full) : undefined;
      items.push({
        id: `pending-delivery:${entry.name}`,
        kind: 'pending-delivery',
        label: `Pending verified archive · ${entry.name}`,
        path: full,
        modifiedAt: st ? st.mtime.toISOString() : new Date().toISOString(),
        sizeBytes: stats?.sizeBytes,
        fileCount: stats?.fileCount,
        note: 'Verified encrypted archive waiting to finish delivery to remaining destinations.',
      });
    }
  }

  // 4. Pending approvals whose staged data is separate or currently offline
  for (const ap of approvals) {
    const apFile = path.resolve(path.join(dirs.pendingApprovalsDir, `${ap.id}.json`));
    if (ap.kind === 'encrypted-archive' && ap.stagedArchiveDir && fs.existsSync(ap.stagedArchiveDir)) {
      const stats = measureSizes ? await measurePathStats(ap.stagedArchiveDir) : undefined;
      items.push({
        id: `pending-approval:${ap.id}`,
        kind: 'pending-approval',
        label: `Pending approval (archive) · ${ap.sourceGroupName}`,
        path: path.resolve(ap.stagedArchiveDir),
        destinationName: ap.destinationName,
        modifiedAt: ap.createdAt,
        sizeBytes: stats?.sizeBytes,
        fileCount: stats?.fileCount,
        note: `${ap.liveChangedFiles.length} live-changed file(s) awaiting review.`,
      });
    } else if (ap.kind === 'plain-copy' && (!ap.resumeDir || !destResumes.some((r) => r.fullPath === path.resolve(ap.resumeDir!)))) {
      items.push({
        id: `pending-approval:${ap.id}`,
        kind: 'pending-approval',
        label: `Pending approval (drive offline) · ${ap.sourceGroupName}`,
        path: apFile,
        destinationName: ap.destinationName,
        modifiedAt: ap.createdAt,
        note: `${ap.liveChangedFiles.length} live-changed file(s) awaiting review (target drive currently detached).`,
      });
    }
  }

  return items.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
}

async function assertNoActiveBackup(): Promise<void> {
  const catalog = new BackupCatalog();
  try {
    const live = await readLiveRunState(catalog);
    if (live.active) {
      throw new Error('Cannot clear staging while a backup job is actively running. Wait for it to finish first.');
    }
  } finally {
    catalog.close();
  }
}

/**
 * Safely deletes ONE Backup Bridge staging entry after verifying it is strictly a staging artifact
 * (never a live source directory and never a published backup snapshot).
 */
export async function clearStagingItem(
  config: AppConfig,
  targetPath: string,
): Promise<{ removedPath: string; kind: StagingItemInfo['kind'] }> {
  await assertNoActiveBackup();
  const dirs = resolveAppDirectories(config.machine.stagingPath);
  const resolved = path.resolve(targetPath);

  let matchedKind: StagingItemInfo['kind'] | null = null;

  if (isPathInside(resolved, dirs.stagingDir) && resolved !== path.resolve(dirs.stagingDir)) {
    matchedKind = 'local-staging';
  } else if (isPathInside(resolved, dirs.pendingDeliveriesDir) && resolved !== path.resolve(dirs.pendingDeliveriesDir)) {
    matchedKind = 'pending-delivery';
  } else if (isPathInside(resolved, dirs.pendingApprovalsDir) && resolved !== path.resolve(dirs.pendingApprovalsDir)) {
    matchedKind = 'pending-approval';
  } else if (path.basename(resolved).startsWith('.bb-resume-')) {
    // Must reside inside a configured local/USB/NAS destination's Backup-Bridge root!
    for (const dest of config.profile.destinations) {
      if (!['external-drive', 'local-folder', 'nas'].includes(dest.type)) continue;
      const t = await resolveDestinationTarget(dest, config, 'probe');
      if (t.available && t.backupBridgeRoot && isPathInside(resolved, t.backupBridgeRoot)) {
        matchedKind = 'destination-resume';
        break;
      }
    }
  }

  if (!matchedKind) {
    throw new Error(`Refusing to delete non-staging path: ${targetPath}`);
  }

  // Clean up any linked pending approval record pointing to this staged folder
  const approvals = await listPendingApprovals(config.machine.stagingPath);
  for (const ap of approvals) {
    if (
      (ap.resumeDir && path.resolve(ap.resumeDir) === resolved) ||
      (ap.stagedArchiveDir && path.resolve(ap.stagedArchiveDir) === resolved) ||
      path.resolve(path.join(dirs.pendingApprovalsDir, `${ap.id}.json`)) === resolved
    ) {
      await deletePendingApproval(ap.id, config.machine.stagingPath);
    }
  }

  await removeDirForceWindowsSafe(resolved);
  return { removedPath: resolved, kind: matchedKind };
}

/**
 * Clears all leftover staging folders, destination `.bb-resume-*` folders, pending deliveries,
 * and pending approvals cleanly (refuses if a backup is actively running).
 */
export async function clearAllStaging(
  config: AppConfig,
): Promise<{ cleared: number; errors: string[] }> {
  await assertNoActiveBackup();
  const items = await inspectStagingData(config, { measureSizes: false });
  let cleared = 0;
  const errors: string[] = [];

  for (const item of items) {
    try {
      await clearStagingItem(config, item.path);
      cleared++;
    } catch (err) {
      errors.push(`${item.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Also clear any lingering approval JSON files
  const remainingApprovals = await listPendingApprovals(config.machine.stagingPath);
  for (const ap of remainingApprovals) {
    await deletePendingApproval(ap.id, config.machine.stagingPath);
    cleared++;
  }

  return { cleared, errors };
}
