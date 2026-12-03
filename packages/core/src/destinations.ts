import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileAsync } from './process.js';
import { sha256File } from './crypto.js';
import { listMountedVolumes, resolveRegisteredExternalDrives, type MountedVolumeInfo } from './drives.js';
import { atomicMoveWithRetry, expandUserPath, sanitizeSlug, sleep, toLongPath } from './paths.js';
import type {
  AppConfig,
  DestinationConfig,
  DetectedDestination,
  RetentionPolicy,
} from './types.js';


/**
 * Auto-detects locally authenticated desktop cloud sync folders (Google Drive, OneDrive Personal,
 * OneDrive for Business, iCloud Drive, NordLocker, Dropbox) plus attached removable/external drives.
 * Strictly read-only — never modifies or deletes any files on discovered drives.
 */
export async function detectAvailableDestinations(
  mountedVolumes?: MountedVolumeInfo[]
): Promise<DetectedDestination[]> {
  const results: DetectedDestination[] = [];
  const home = os.homedir();
  const seenPaths = new Set<string>();
  const addUnique = (item: DetectedDestination): void => {
    const key = `${item.type}:${path.resolve(item.rootPath).toLowerCase()}`;
    if (seenPaths.has(key)) return;
    seenPaths.add(key);
    results.push(item);
  };

  if (process.platform === 'win32') {
    // 1. Google Drive (DriveFS registry + <Letter>:\My Drive)
    for (let code = 67; code <= 90; code++) {
      const letter = String.fromCharCode(code);
      for (const name of ['My Drive', 'Google Drive']) {
        const candidate = `${letter}:\\${name}`;
        if (fs.existsSync(candidate)) {
          addUnique({
            type: 'google-drive',
            suggestedName: 'Google Drive',
            rootPath: candidate,
            available: true,
            notes: `Mounted via Google Drive for Desktop (${letter}:)`,
          });
        }
      }
    }

    // 2. OneDrive Personal & OneDrive for Business via Registry
    try {
      const psScript = `
        $items = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\OneDrive\\Accounts\\*' -ErrorAction SilentlyContinue
        $out = foreach ($i in $items) {
          if ($i.UserFolder) {
            [PSCustomObject]@{
              key = $i.PSChildName
              folder = [string]$i.UserFolder
              displayName = [string]$i.DisplayName
              business = [int]($i.Business)
            }
          }
        }
        $out | ConvertTo-Json -Compress
      `;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        timeout: 6000,
      });
      if (stdout.trim()) {
        const parsed = JSON.parse(stdout.trim()) as Array<Record<string, unknown>> | Record<string, unknown>;
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        for (const row of rows) {
          const folder = String(row.folder ?? '');
          if (!folder || !fs.existsSync(folder)) continue;
          const isBiz = Number(row.business) === 1 || String(row.key ?? '').toLowerCase().startsWith('business');
          const displayName = String(row.displayName ?? '');
          addUnique({
            type: isBiz ? 'onedrive-business' : 'onedrive-personal',
            suggestedName: isBiz ? (displayName ? `OneDrive Business (${displayName})` : 'OneDrive for Business') : 'OneDrive Personal',
            rootPath: folder,
            available: true,
            accountHint: displayName || undefined,
            notes: 'Files On-Demand safe (Backup Bridge never hydrates historical cloud placeholders).',
          });
        }
      }
    } catch {
      // Fallback home scan below
    }

    // Fallback OneDrive scan in user profile
    try {
      for (const entry of await fsp.readdir(home, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(home, entry.name);
        if (entry.name === 'OneDrive') {
          addUnique({
            type: 'onedrive-personal',
            suggestedName: 'OneDrive Personal',
            rootPath: full,
            available: true,
          });
        } else if (entry.name.startsWith('OneDrive - ')) {
          const org = entry.name.slice('OneDrive - '.length);
          addUnique({
            type: 'onedrive-business',
            suggestedName: `OneDrive Business (${org})`,
            rootPath: full,
            available: true,
            accountHint: org,
          });
        } else if (entry.name === 'iCloudDrive') {
          addUnique({
            type: 'icloud',
            suggestedName: 'iCloud Drive',
            rootPath: full,
            available: true,
            notes: 'Recommended: 500 MB split volumes for maximum iCloud for Windows stability.',
          });
        } else if (entry.name.startsWith('NordLocker')) {
          let accessible = false;
          try {
            await fsp.readdir(full);
            accessible = true;
          } catch {
            accessible = false;
          }
          addUnique({
            type: 'nordlocker',
            suggestedName: 'NordLocker',
            rootPath: full,
            available: accessible,
            locked: !accessible,
            notes: accessible
              ? 'Locker accessible. Backup Bridge encryption stays ON for zero-knowledge portability.'
              : 'NordLocker appears locked — unlock NordLocker to sync backups.',
          });
        } else if (entry.name === 'Dropbox') {
          addUnique({
            type: 'dropbox',
            suggestedName: 'Dropbox',
            rootPath: full,
            available: true,
            notes: 'Uses your local Dropbox desktop sync folder (zero OAuth tokens stored in Backup Bridge).',
          });
        }
      }
    } catch {
      // ignore
    }

    // Dropbox info.json detection on Windows (supports custom drive locations & personal/business accounts)
    for (const infoFile of [
      path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Dropbox', 'info.json'),
      path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Dropbox', 'info.json'),
    ]) {
      try {
        if (!fs.existsSync(infoFile)) continue;
        const parsed = JSON.parse(await fsp.readFile(infoFile, 'utf8')) as Record<string, { path?: string }>;
        for (const [acctKind, acct] of Object.entries(parsed)) {
          if (acct?.path && fs.existsSync(acct.path)) {
            addUnique({
              type: 'dropbox',
              suggestedName: acctKind === 'business' ? 'Dropbox Business' : 'Dropbox',
              rootPath: acct.path,
              available: true,
              accountHint: acctKind,
              notes: 'Detected from local Dropbox desktop app (zero OAuth stored in Backup Bridge).',
            });
          }
        }
      } catch {
        // ignore unreadable info.json
      }
    }
  } else {
    // Linux common mount/sync locations (adjustable by user)
    const linuxHints: Array<{ type: DetectedDestination['type']; name: string; rels: string[]; note: string }> = [
      { type: 'google-drive', name: 'Google Drive', rels: ['GoogleDrive', 'Google Drive', 'My Drive', 'gdrive'], note: 'Linux custom sync folder (Insync, GNOME Online Accounts, or mounted folder)' },
      { type: 'onedrive-personal', name: 'OneDrive Personal', rels: ['OneDrive', 'onedrive'], note: 'Linux OneDrive sync folder (abraunegg/onedrive or custom sync)' },
      { type: 'onedrive-business', name: 'OneDrive Business', rels: ['OneDriveBusiness', 'OneDrive-Business'], note: 'Linux OneDrive Business sync folder' },
      { type: 'dropbox', name: 'Dropbox', rels: ['Dropbox'], note: 'Dropbox Linux desktop sync folder (zero OAuth stored in Backup Bridge)' },
    ];
    for (const hint of linuxHints) {
      for (const rel of hint.rels) {
        const candidate = path.join(home, rel);
        if (fs.existsSync(candidate)) {
          addUnique({
            type: hint.type,
            suggestedName: hint.name,
            rootPath: candidate,
            available: true,
            notes: hint.note,
          });
        }
      }
    }

    // Dropbox info.json detection on Linux (~/.dropbox/info.json)
    const linuxDropboxInfo = path.join(home, '.dropbox', 'info.json');
    try {
      if (fs.existsSync(linuxDropboxInfo)) {
        const parsed = JSON.parse(await fsp.readFile(linuxDropboxInfo, 'utf8')) as Record<string, { path?: string }>;
        for (const [acctKind, acct] of Object.entries(parsed)) {
          if (acct?.path && fs.existsSync(acct.path)) {
            addUnique({
              type: 'dropbox',
              suggestedName: acctKind === 'business' ? 'Dropbox Business' : 'Dropbox',
              rootPath: acct.path,
              available: true,
              accountHint: acctKind,
              notes: 'Detected from local Dropbox Linux desktop app (zero OAuth stored in Backup Bridge).',
            });
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // External / Non-system mounted volumes (excluding C:\ on Windows and / on Linux)
  const volumes = mountedVolumes ?? (await listMountedVolumes());
  for (const vol of volumes) {
    const mp = vol.mountPoint;
    if (process.platform === 'win32' && mp.toUpperCase().startsWith('C:\\')) continue;
    if (process.platform !== 'win32' && (mp === '/' || mp.startsWith('/boot') || mp.startsWith('/snap'))) continue;
    // Skip virtual Google Drive letter already detected as google-drive
    if (results.some((r) => r.type === 'google-drive' && r.rootPath.toLowerCase().startsWith(mp.toLowerCase()))) {
      continue;
    }
    if (vol.totalBytes > 0 || vol.marker) {
      addUnique({
        type: 'external-drive',
        suggestedName: vol.marker?.friendlyName || vol.label || `External Drive (${mp})`,
        rootPath: mp,
        available: true,
        notes: vol.isFat32
          ? `FAT32 volume (${mp}) — split volumes auto-enabled for >4 GB safety.`
          : `${vol.filesystem || 'Volume'} (${mp})`,
        driveInfo: {
          driveId: vol.marker?.driveId ?? '',
          friendlyName: vol.marker?.friendlyName || vol.label || mp,
          volumeSerial: vol.volumeSerial,
          volumeGuid: vol.volumeGuid,
          filesystem: vol.filesystem,
          sizeBytes: vol.totalBytes,
          freeBytes: vol.freeBytes,
          lastMountPoint: mp,
          registeredAt: vol.marker?.registeredAt ?? '',
        },
      });
    }
  }

  return results;
}

export interface ResolvedDestinationTarget {
  destination: DestinationConfig;
  available: boolean;
  locked?: boolean;
  rootPath?: string; // e.g. G:\My Drive or P:\
  backupBridgeRoot?: string; // e.g. G:\My Drive\Backup-Bridge or P:\Backup-Bridge
  targetDir?: string; // <backupBridgeRoot>/<machineName>/<sourceGroupSlug>
  isFat32: boolean;
  reasonIfUnavailable?: string;
}

/**
 * Resolves a configured destination to its live filesystem path on this machine,
 * supporting dynamic USB drive-letter lookup and OS-unavailable cloud providers (e.g. NordLocker on Linux).
 */
export async function resolveDestinationTarget(
  dest: DestinationConfig,
  config: AppConfig,
  sourceGroupName: string,
  mountedVolumes?: MountedVolumeInfo[]
): Promise<ResolvedDestinationTarget> {
  if (!dest.enabled) {
    return { destination: dest, available: false, isFat32: false, reasonIfUnavailable: 'Destination disabled' };
  }

  if (dest.type === 'external-drive') {
    if (!dest.driveId) {
      // Fallback to explicit machine binding path if user configured a raw path
      const bound = config.machine.destinationBindings[dest.id];
      if (bound && fs.existsSync(bound)) {
        const sub = dest.subpath.replace(/^[\\/]+|[\\/]+$/g, '') || 'Backup-Bridge';
        const bbRoot = path.join(expandUserPath(bound), sub);
        return {
          destination: dest,
          available: true,
          rootPath: expandUserPath(bound),
          backupBridgeRoot: bbRoot,
          targetDir: path.join(bbRoot, sanitizeSlug(config.machine.machineName, 'machine'), sanitizeSlug(sourceGroupName, 'group')),
          isFat32: false,
        };
      }
      return { destination: dest, available: false, isFat32: false, reasonIfUnavailable: 'External drive not registered yet.' };
    }

    const resolvedList = await resolveRegisteredExternalDrives(config.profile.externalDrives, mountedVolumes);
    const match = resolvedList.find((r) => r.registry.driveId === dest.driveId);
    if (!match || !match.connected || !match.currentRootPath) {
      return {
        destination: dest,
        available: false,
        isFat32: match?.isFat32 ?? false,
        reasonIfUnavailable: `External drive "${dest.name}" is detached (last seen at ${match?.registry.lastMountPoint ?? 'unknown'}). Catch-up pending.`,
      };
    }

    const sub = dest.subpath.replace(/^[\\/]+|[\\/]+$/g, '') || 'Backup-Bridge';
    const bbRoot = path.join(match.currentRootPath, sub);
    return {
      destination: dest,
      available: true,
      rootPath: match.currentRootPath,
      backupBridgeRoot: bbRoot,
      targetDir: path.join(bbRoot, sanitizeSlug(config.machine.machineName, 'machine'), sanitizeSlug(sourceGroupName, 'group')),
      isFat32: match.isFat32,
    };
  }

  // Cloud / Local / NAS destinations
  let rootPath = config.machine.destinationBindings[dest.id]?.trim();
  if (!rootPath) {
    const detected = await detectAvailableDestinations(mountedVolumes);
    const auto = detected.find((d) => d.type === dest.type && (!dest.accountHint || d.accountHint === dest.accountHint));
    if (auto) rootPath = auto.rootPath;
  }

  if (!rootPath) {
    const linuxCloudMsg =
      process.platform !== 'win32' && (dest.type === 'nordlocker' || dest.type === 'icloud')
        ? `${dest.name} has no native Linux desktop client (unavailable on Linux unless a custom path is bound).`
        : `${dest.name} folder not found on this machine. Configure its path in Destinations.`;
    return { destination: dest, available: false, isFat32: false, reasonIfUnavailable: linuxCloudMsg };
  }

  const expanded = expandUserPath(rootPath);
  if (!fs.existsSync(expanded)) {
    return {
      destination: dest,
      available: false,
      isFat32: false,
      reasonIfUnavailable: `${dest.name} path is currently offline or not mounted: ${expanded}`,
    };
  }

  // NordLocker locked-vault check
  if (dest.type === 'nordlocker') {
    try {
      await fsp.readdir(expanded);
    } catch {
      return {
        destination: dest,
        available: false,
        locked: true,
        isFat32: false,
        reasonIfUnavailable: 'NordLocker vault appears locked — unlock NordLocker to sync backups.',
      };
    }
  }

  const sub = dest.subpath.replace(/^[\\/]+|[\\/]+$/g, '') || 'Backup-Bridge';
  const bbRoot = path.join(expanded, sub);
  return {
    destination: dest,
    available: true,
    rootPath: expanded,
    backupBridgeRoot: bbRoot,
    targetDir: path.join(bbRoot, sanitizeSlug(config.machine.machineName, 'machine'), sanitizeSlug(sourceGroupName, 'group')),
    isFat32: false,
  };
}

/**
 * Waits up to `maxWaitSeconds` for a cloud mount point (e.g. Google Drive G:\ after sign-in) to appear.
 */
export async function waitForDestinationReady(
  dest: DestinationConfig,
  config: AppConfig,
  sourceGroupName: string,
  maxWaitSeconds: number
): Promise<ResolvedDestinationTarget> {
  const start = Date.now();
  let resolved = await resolveDestinationTarget(dest, config, sourceGroupName);
  // Don't sleep for detached USB drives or unavailable Linux cloud apps
  if (resolved.available || dest.type === 'external-drive' || maxWaitSeconds <= 0) {
    return resolved;
  }
  while (!resolved.available && (Date.now() - start) / 1000 < maxWaitSeconds) {
    await sleep(5000);
    resolved = await resolveDestinationTarget(dest, config, sourceGroupName);
  }
  return resolved;
}

/**
 * Copies a verified encrypted file to a destination using `.partial` staging + immediate SHA-256 verification
 * while the newly written file is still hot locally (never hydrating historical OneDrive/iCloud stubs),
 * followed by atomic rename with retry against cloud-client/antivirus locks.
 */
export async function copyVerifiedToDestination(
  sourceFile: string,
  destDir: string,
  destFileName: string
): Promise<{ finalPath: string; sha256: string }> {
  await fsp.mkdir(toLongPath(destDir), { recursive: true });
  const partialPath = path.join(destDir, `${destFileName}.partial`);
  const finalPath = path.join(destDir, destFileName);

  await fsp.rm(toLongPath(partialPath), { force: true }).catch(() => {});
  await fsp.copyFile(toLongPath(sourceFile), toLongPath(partialPath));

  const [srcSha, dstSha, srcStat, dstStat] = await Promise.all([
    sha256File(toLongPath(sourceFile)),
    sha256File(toLongPath(partialPath)),
    fsp.stat(toLongPath(sourceFile)),
    fsp.stat(toLongPath(partialPath)),
  ]);

  if (srcSha !== dstSha || srcStat.size !== dstStat.size) {
    await fsp.rm(toLongPath(partialPath), { force: true }).catch(() => {});
    throw new Error(`Copy verification mismatch for ${destFileName} in ${destDir}`);
  }

  await fsp.rm(toLongPath(finalPath), { force: true }).catch(() => {});
  await atomicMoveWithRetry(partialPath, finalPath, 8);
  return { finalPath, sha256: dstSha };
}

export interface SnapshotFileEntry {
  stem: string; // base timestamped snapshot key without extension / .partNNN
  timestamp: Date;
  files: string[]; // primary archive, split parts, and .manifest.json
}

const SNAPSHOT_STAMP_RE = /_(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})(\d{2})?/;

export function parseSnapshotTimestamp(fileName: string): Date | null {
  const m = SNAPSHOT_STAMP_RE.exec(fileName);
  if (!m) return null;
  const iso = `${m[1]}T${m[2]}:${m[3]}:${m[4] ?? '00'}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getIsoWeekKey(d: Date): string {
  const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Computes which snapshot stems to DELETE according to either simple Count retention
 * or Grandfather-Father-Son (GFS: daily / weekly / monthly) retention.
 * ALWAYS keeps at least the newest snapshot.
 */
export function selectSnapshotsToPrune(entries: SnapshotFileEntry[], policy: RetentionPolicy): SnapshotFileEntry[] {
  const sorted = [...entries].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  if (sorted.length <= 1) return [];

  if (policy.mode === 'count') {
    const keep = Math.max(1, policy.keepCount);
    return sorted.slice(keep);
  }

  // GFS Retention: keep newest `daily` distinct days, `weekly` distinct ISO weeks, `monthly` distinct YYYY-MM months
  const keepSet = new Set<string>();
  const daysSeen = new Set<string>();
  const weeksSeen = new Set<string>();
  const monthsSeen = new Set<string>();

  // Always keep newest
  keepSet.add(sorted[0]!.stem);

  for (const item of sorted) {
    const d = item.timestamp;
    const dayKey = d.toISOString().slice(0, 10);
    const weekKey = getIsoWeekKey(d);
    const monthKey = d.toISOString().slice(0, 7);

    if (daysSeen.size < Math.max(1, policy.daily) && !daysSeen.has(dayKey)) {
      daysSeen.add(dayKey);
      keepSet.add(item.stem);
    }
    if (weeksSeen.size < Math.max(0, policy.weekly) && !weeksSeen.has(weekKey)) {
      weeksSeen.add(weekKey);
      keepSet.add(item.stem);
    }
    if (monthsSeen.size < Math.max(0, policy.monthly) && !monthsSeen.has(monthKey)) {
      monthsSeen.add(monthKey);
      keepSet.add(item.stem);
    }
  }

  return sorted.filter((e) => !keepSet.has(e.stem));
}

function getSnapshotStem(fileName: string): string | null {
  if (!fileName.startsWith('bb_')) return null;
  return fileName
    .replace(/\.manifest\.json$/, '')
    .replace(/\.part\d{3}$/, '')
    .replace(/\.(tar\.zst\.bbx|tar\.gz\.bbx|7z\.bbx|bundle\.bbx|7z|tar\.aes)$/, '');
}

/**
 * Applies retention pruning ONLY to Backup Bridge snapshot files (`bb_*`) inside a destination's
 * machine/group directory AFTER a new verified snapshot has been safely delivered.
 */
export async function applyRetentionInDirectory(
  targetDir: string,
  policy: RetentionPolicy
): Promise<{ prunedFiles: string[] }> {
  if (!fs.existsSync(targetDir)) return { prunedFiles: [] };
  const names = await fsp.readdir(targetDir);
  const grouped = new Map<string, SnapshotFileEntry>();

  for (const name of names) {
    const stem = getSnapshotStem(name);
    if (!stem) continue;
    const ts = parseSnapshotTimestamp(stem);
    if (!ts) continue;
    const existing = grouped.get(stem);
    if (existing) {
      existing.files.push(name);
    } else {
      grouped.set(stem, { stem, timestamp: ts, files: [name] });
    }
  }

  const candidatePrune = selectSnapshotsToPrune([...grouped.values()], policy);
  const pruneStemSet = new Set(candidatePrune.map((e) => e.stem));

  // Protect any Base Full snapshot referenced by a kept Differential snapshot's .manifest.json
  const protectedBaseStems = new Set<string>();
  for (const entry of grouped.values()) {
    if (pruneStemSet.has(entry.stem)) continue;
    const manifestName = entry.files.find((f) => f.endsWith('.manifest.json'));
    if (!manifestName) continue;
    try {
      const parsed = JSON.parse(await fsp.readFile(path.join(targetDir, manifestName), 'utf8')) as {
        backupMode?: string;
        baseArchiveFile?: string;
      };
      if (parsed.backupMode === 'differential' && parsed.baseArchiveFile) {
        const baseStem = getSnapshotStem(parsed.baseArchiveFile);
        if (baseStem) protectedBaseStems.add(baseStem);
      }
    } catch {
      // ignore unreadable manifest
    }
  }

  const toPrune = candidatePrune.filter((e) => !protectedBaseStems.has(e.stem));
  const prunedFiles: string[] = [];
  for (const entry of toPrune) {
    for (const fileName of entry.files) {
      await fsp.rm(path.join(targetDir, fileName), { force: true }).catch(() => {});
      prunedFiles.push(fileName);
    }
  }
  return { prunedFiles };
}
