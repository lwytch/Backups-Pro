import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BackupCatalog } from './catalog.js';
import { execFileAsync } from './process.js';
import { sha256File } from './crypto.js';
import { DIFF_META_FILENAME, LEGACY_DIFF_META_FILENAME, type DiffArchiveMetadata } from './diff.js';
import { listMountedVolumes, resolveRegisteredExternalDrives, type MountedVolumeInfo } from './drives.js';
import {
  atomicMoveWithRetry,
  expandUserPath,
  measurePathStats,
  removeDirForceWindowsSafe,
  sanitizeSlug,
  sleep,
  toLongPath,
} from './paths.js';
import { formatRetentionPolicy, resolveEffectiveRetention } from './retention.js';
import type {
  AppConfig,
  DestinationConfig,
  DetectedDestination,
  RetentionPolicy,
} from './types.js';


/**
 * Detects GNOME Online Accounts GVFS FUSE mount paths (e.g. `/run/user/1000/gvfs/google-drive:...`
 * or `/run/user/1000/gvfs/onedrive:...`).
 */
export function isGnomeGvfsPath(targetPath: string): boolean {
  const norm = targetPath.replace(/\\/g, '/');
  return /(?:^|\/)gvfs\/[^/]+/i.test(norm);
}

/**
 * Detects GNOME Online Accounts GVFS Google Drive mounts, which expose opaque Drive object IDs
 * as POSIX filenames and do not support reliable filename-based archive writes or atomic renames.
 */
export function isGnomeGvfsGoogleDrivePath(targetPath: string): boolean {
  const norm = targetPath.replace(/\\/g, '/');
  return /(?:^|\/)gvfs\/google-drive:/i.test(norm);
}

function decodeProcMountPath(raw: string): string {
  return raw.replace(/\\([0-7]{3})/g, (_m, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

/**
 * Auto-detects locally authenticated desktop cloud sync folders (Google Drive, OneDrive Personal,
 * OneDrive for Business, iCloud Drive, NordLocker, Dropbox, GNOME Online Accounts GVFS, Linux FUSE
 * mounts) plus attached removable/external drives.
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
            notes: 'Files On-Demand safe (Backups Pro never hydrates historical cloud placeholders).',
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
              ? 'Locker accessible. Backups Pro encryption stays ON for zero-knowledge portability.'
              : 'NordLocker appears locked — unlock NordLocker to sync backups.',
          });
        } else if (entry.name === 'Dropbox') {
          addUnique({
            type: 'dropbox',
            suggestedName: 'Dropbox',
            rootPath: full,
            available: true,
            notes: 'Uses your local Dropbox desktop sync folder (zero OAuth tokens stored in Backups Pro).',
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
              notes: 'Detected from local Dropbox desktop app (zero OAuth stored in Backups Pro).',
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
      { type: 'google-drive', name: 'Google Drive', rels: ['GoogleDrive', 'Google Drive', 'My Drive', 'gdrive'], note: 'Linux local sync folder (Insync, rclone mount, or custom sync)' },
      { type: 'onedrive-personal', name: 'OneDrive Personal', rels: ['OneDrive', 'onedrive'], note: 'Linux OneDrive sync folder (abraunegg/onedrive or custom sync)' },
      { type: 'onedrive-business', name: 'OneDrive Business', rels: ['OneDriveBusiness', 'OneDrive-Business'], note: 'Linux OneDrive Business sync folder' },
      { type: 'dropbox', name: 'Dropbox', rels: ['Dropbox'], note: 'Dropbox Linux desktop sync folder (zero OAuth stored in Backups Pro)' },
      { type: 'local-folder', name: 'Nextcloud', rels: ['Nextcloud'], note: 'Nextcloud Linux desktop sync folder' },
      { type: 'local-folder', name: 'pCloud Drive', rels: ['pCloudDrive'], note: 'pCloud Drive Linux mount/sync folder' },
      { type: 'local-folder', name: 'MEGA Sync', rels: ['MEGAsync', 'MEGA'], note: 'MEGA Linux desktop sync folder' },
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

    // Scan home for OneDrive Business ("OneDrive - <Org>") & Insync account sync folders
    try {
      for (const entry of await fsp.readdir(home, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(home, entry.name);
        if (entry.name.startsWith('OneDrive - ')) {
          const org = entry.name.slice('OneDrive - '.length);
          addUnique({
            type: 'onedrive-business',
            suggestedName: `OneDrive Business (${org})`,
            rootPath: full,
            available: true,
            accountHint: org,
            notes: 'Linux OneDrive Business sync folder',
          });
        } else if (entry.name === 'Insync') {
          for (const acct of await fsp.readdir(full, { withFileTypes: true }).catch(() => [])) {
            if (!acct.isDirectory()) continue;
            const acctDir = path.join(full, acct.name);
            for (const sub of await fsp.readdir(acctDir, { withFileTypes: true }).catch(() => [])) {
              if (!sub.isDirectory()) continue;
              const subLow = sub.name.toLowerCase();
              const subFull = path.join(acctDir, sub.name);
              if (subLow.includes('google drive')) {
                addUnique({
                  type: 'google-drive',
                  suggestedName: `Google Drive (Insync)`,
                  rootPath: subFull,
                  available: true,
                  notes: 'Insync local Google Drive sync folder (POSIX-safe local cache).',
                });
              } else if (subLow.includes('onedrive')) {
                addUnique({
                  type: 'onedrive-personal',
                  suggestedName: `OneDrive (Insync)`,
                  rootPath: subFull,
                  available: true,
                  notes: 'Insync local OneDrive sync folder (POSIX-safe local cache).',
                });
              }
            }
          }
        }
      }
    } catch {
      // ignore home scan errors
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
              notes: 'Detected from local Dropbox Linux desktop app (zero OAuth stored in Backups Pro).',
            });
          }
        }
      }
    } catch {
      // ignore
    }

    // GNOME Online Accounts GVFS mounts ($XDG_RUNTIME_DIR/gvfs or /run/user/<uid>/gvfs)
    const runtimeDir =
      process.env.XDG_RUNTIME_DIR ||
      (typeof process.getuid === 'function' ? `/run/user/${process.getuid()}` : '');
    const gvfsDir = runtimeDir ? path.join(runtimeDir, 'gvfs') : '';
    if (gvfsDir && fs.existsSync(gvfsDir)) {
      try {
        for (const entry of await fsp.readdir(gvfsDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const full = path.join(gvfsDir, entry.name);
          const lower = entry.name.toLowerCase();
          if (lower.startsWith('google-drive:')) {
            addUnique({
              type: 'google-drive',
              suggestedName: 'Google Drive (GNOME Online Accounts)',
              rootPath: full,
              available: false,
              notes:
                'Detected GNOME Online Accounts GVFS mount. GNOME Google Drive uses opaque Drive IDs instead of filenames and breaks atomic archive writes — use Insync, rclone mount (--vfs-cache-mode writes), or Cloud Pull instead.',
            });
          } else if (lower.startsWith('onedrive:')) {
            addUnique({
              type: 'onedrive-personal',
              suggestedName: 'OneDrive (GNOME Online Accounts)',
              rootPath: full,
              available: true,
              notes:
                'Detected GNOME Online Accounts GVFS OneDrive mount (GNOME 46+). Backups Pro uses FUSE-safe writes; for very large multi-GB archives, abraunegg/onedrive or rclone mount (--vfs-cache-mode writes) is fastest.',
            });
          } else if (lower.startsWith('dav:') || lower.startsWith('davs:')) {
            addUnique({
              type: 'local-folder',
              suggestedName: 'WebDAV / Nextcloud (GNOME Online Accounts)',
              rootPath: full,
              available: true,
              notes: 'Detected GNOME Online Accounts GVFS WebDAV mount (Nextcloud / ownCloud).',
            });
          }
        }
      } catch {
        // ignore unreadable gvfs directory
      }
    }

    // Linux FUSE cloud mounts from /proc/mounts (e.g. rclone mount, google-drive-ocamlfuse)
    if (fs.existsSync('/proc/mounts')) {
      try {
        const mountsRaw = await fsp.readFile('/proc/mounts', 'utf8');
        for (const line of mountsRaw.split(/\r?\n/)) {
          const parts = line.split(' ');
          if (parts.length < 3) continue;
          const src = decodeProcMountPath(parts[0] ?? '');
          const mp = decodeProcMountPath(parts[1] ?? '');
          const fsType = (parts[2] ?? '').toLowerCase();
          if (!mp || !fs.existsSync(mp)) continue;
          if (fsType === 'fuse.rclone' || fsType === 'fuse.google-drive-ocamlfuse') {
            const hint = `${src} ${mp}`.toLowerCase();
            const type: DetectedDestination['type'] =
              fsType === 'fuse.google-drive-ocamlfuse' || hint.includes('gdrive') || hint.includes('google')
                ? 'google-drive'
                : hint.includes('onedrive')
                  ? 'onedrive-personal'
                  : hint.includes('dropbox')
                    ? 'dropbox'
                    : 'local-folder';
            const label =
              type === 'google-drive'
                ? 'Google Drive (FUSE Mount)'
                : type === 'onedrive-personal'
                  ? 'OneDrive (FUSE Mount)'
                  : type === 'dropbox'
                    ? 'Dropbox (FUSE Mount)'
                    : `Cloud Mount (${path.basename(mp) || mp})`;
            addUnique({
              type,
              suggestedName: label,
              rootPath: mp,
              available: true,
              notes: `Detected Linux ${fsType} mount (${src}). Use --vfs-cache-mode writes for best archive reliability.`,
            });
          }
        }
      } catch {
        // ignore unreadable /proc/mounts
      }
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
  backupRoot?: string; // e.g. G:\My Drive\Backups-Pro or P:\Backups-Pro
  targetDir?: string; // <backupRoot>/<machineName>/<sourceGroupSlug>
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
        const sub = dest.subpath.replace(/^[\\/]+|[\\/]+$/g, '') || 'Backups-Pro';
        const bbRoot = path.join(expandUserPath(bound), sub);
        return {
          destination: dest,
          available: true,
          rootPath: expandUserPath(bound),
          backupRoot: bbRoot,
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

    const sub = dest.subpath.replace(/^[\\/]+|[\\/]+$/g, '') || 'Backups-Pro';
    const bbRoot = path.join(match.currentRootPath, sub);
    return {
      destination: dest,
      available: true,
      rootPath: match.currentRootPath,
      backupRoot: bbRoot,
      targetDir: path.join(bbRoot, sanitizeSlug(config.machine.machineName, 'machine'), sanitizeSlug(sourceGroupName, 'group')),
      isFat32: match.isFat32,
    };
  }

  // Cloud / Local / NAS destinations
  let rootPath = config.machine.destinationBindings[dest.id]?.trim();
  if (!rootPath) {
    const detected = await detectAvailableDestinations(mountedVolumes);
    const auto = detected.find(
      (d) => d.available && d.type === dest.type && (!dest.accountHint || d.accountHint === dest.accountHint)
    );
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
  if (isGnomeGvfsGoogleDrivePath(expanded)) {
    return {
      destination: dest,
      available: false,
      isFat32: false,
      reasonIfUnavailable:
        'GNOME Online Accounts GVFS Google Drive mounts expose opaque Drive IDs instead of real filenames and break verified archive writes. Bind an Insync folder, an `rclone mount --vfs-cache-mode writes` mount, or use Cloud Pull instead.',
    };
  }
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

  const sub = dest.subpath.replace(/^[\\/]+|[\\/]+$/g, '') || 'Backups-Pro';
  const bbRoot = path.join(expanded, sub);
  return {
    destination: dest,
    available: true,
    rootPath: expanded,
    backupRoot: bbRoot,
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
  if (isGnomeGvfsGoogleDrivePath(destDir)) {
    throw new Error(
      'Cannot write verified archives to a GNOME Online Accounts GVFS Google Drive mount (Google Drive GVFS renames files to opaque Drive IDs). Use Insync or `rclone mount --vfs-cache-mode writes` instead.'
    );
  }
  await fsp.mkdir(toLongPath(destDir), { recursive: true });
  const finalPath = path.join(destDir, destFileName);

  // GNOME GVFS cloud mounts (e.g. GNOME 46+ OneDrive / WebDAV) often reject `.partial` -> final POSIX renames.
  // Write directly to the final path and immediately verify SHA-256 + byte length, removing on mismatch.
  if (isGnomeGvfsPath(destDir)) {
    await fsp.rm(toLongPath(finalPath), { force: true }).catch(() => {});
    await fsp.copyFile(toLongPath(sourceFile), toLongPath(finalPath));
    const [srcSha, dstSha, srcStat, dstStat] = await Promise.all([
      sha256File(toLongPath(sourceFile)),
      sha256File(toLongPath(finalPath)),
      fsp.stat(toLongPath(sourceFile)),
      fsp.stat(toLongPath(finalPath)),
    ]);
    if (srcSha !== dstSha || srcStat.size !== dstStat.size) {
      await fsp.rm(toLongPath(finalPath), { force: true }).catch(() => {});
      throw new Error(`Copy verification mismatch for ${destFileName} in ${destDir}`);
    }
    return { finalPath, sha256: dstSha };
  }

  const partialPath = path.join(destDir, `${destFileName}.partial`);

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
  stem: string; // base timestamped snapshot key without extension / .partNNN, or plain-copy folder name
  timestamp: Date;
  files: string[]; // primary archive, split parts, and .manifest.json (or [folderName] for plain-copy)
  kind?: 'archive' | 'plain-copy';
  sizeBytes?: number;
}

export interface PrunedSnapshotSummary {
  stem: string;
  kind: 'archive' | 'plain-copy';
  files: string[];
  bytesFreed: number;
}

export interface RetentionExecutionResult {
  prunedFiles: string[];
  prunedStems: string[];
  prunedEntries: PrunedSnapshotSummary[];
  keptCount: number;
  protectedBaseCount: number;
  bytesFreed: number;
}

const SNAPSHOT_STAMP_RE = /_(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})(\d{2})?/;
const PLAIN_COPY_STAMP_RE = /^(?:files|diff)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z-/;

export function parseSnapshotTimestamp(fileName: string): Date | null {
  const plainMatch = PLAIN_COPY_STAMP_RE.exec(fileName);
  if (plainMatch) {
    const iso = `${plainMatch[1]}T${plainMatch[2]}:${plainMatch[3]}:${plainMatch[4]}.${plainMatch[5] ?? '000'}Z`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }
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
 * Computes which snapshot stems to DELETE according to Count, GFS (daily / weekly / monthly),
 * Max Age (days), Forever, plus optional maxTotalGb budget.
 * ALWAYS keeps at least the newest snapshot.
 */
export function selectSnapshotsToPrune(
  entries: SnapshotFileEntry[],
  policy: RetentionPolicy,
  now: Date = new Date()
): SnapshotFileEntry[] {
  const sorted = [...entries].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  if (sorted.length <= 1) return [];

  let kept: SnapshotFileEntry[];

  if (policy.mode === 'forever') {
    kept = [...sorted];
  } else if (policy.mode === 'count') {
    const keep = Math.max(1, policy.keepCount);
    kept = sorted.slice(0, keep);
  } else if (policy.mode === 'days') {
    const cutoffMs = now.getTime() - Math.max(1, policy.maxAgeDays) * 86_400_000;
    kept = sorted.filter((item, idx) => idx === 0 || item.timestamp.getTime() >= cutoffMs);
  } else {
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

    kept = sorted.filter((e) => keepSet.has(e.stem));
  }

  // Optional soft storage cap (maxTotalGb): trim oldest kept entries while ALWAYS keeping sorted[0]
  if (policy.maxTotalGb && policy.maxTotalGb > 0 && kept.length > 1) {
    const maxBytes = policy.maxTotalGb * 1024 * 1024 * 1024;
    let totalKeptBytes = kept.reduce((sum, e) => sum + (e.sizeBytes ?? 0), 0);
    while (kept.length > 1 && totalKeptBytes > maxBytes) {
      const oldest = kept.pop()!;
      totalKeptBytes -= oldest.sizeBytes ?? 0;
    }
  }

  const keptStems = new Set(kept.map((e) => e.stem));
  return sorted.filter((e) => !keptStems.has(e.stem));
}

function getSnapshotStem(fileName: string): string | null {
  if (!fileName.startsWith('bb_')) return null;
  return fileName
    .replace(/\.manifest\.json$/, '')
    .replace(/\.part\d{3}$/, '')
    .replace(/\.(tar\.zst\.bbx|tar\.gz\.bbx|7z\.bbx|bundle\.bbx|7z|tar\.aes)$/, '');
}

/**
 * Applies retention pruning to Backups Pro snapshot files (`bb_*`) AND verified plain-copy folders
 * (`files-*`, `diff-*`) inside a destination's machine/group directory.
 * Never touches `.bb-resume-*` staging folders or non-Backups-Pro user data, and ALWAYS protects
 * any Base Full archive or folder referenced by a kept Differential snapshot.
 */
export async function applyRetentionInDirectory(
  targetDir: string,
  policy: RetentionPolicy,
  options?: { dryRun?: boolean; now?: Date; measureSizes?: boolean }
): Promise<RetentionExecutionResult> {
  if (!fs.existsSync(targetDir)) {
    return { prunedFiles: [], prunedStems: [], prunedEntries: [], keptCount: 0, protectedBaseCount: 0, bytesFreed: 0 };
  }
  const dirents = await fsp.readdir(targetDir, { withFileTypes: true });
  const grouped = new Map<string, SnapshotFileEntry>();

  for (const dirent of dirents) {
    const name = dirent.name;
    if (name.startsWith('.bb-resume-')) continue;

    if (dirent.isDirectory() && PLAIN_COPY_STAMP_RE.test(name)) {
      const ts = parseSnapshotTimestamp(name);
      if (!ts) continue;
      grouped.set(name, { stem: name, timestamp: ts, files: [name], kind: 'plain-copy' });
      continue;
    }

    if (!dirent.isDirectory()) {
      const stem = getSnapshotStem(name);
      if (!stem) continue;
      const ts = parseSnapshotTimestamp(stem);
      if (!ts) continue;
      const existing = grouped.get(stem);
      if (existing) {
        existing.files.push(name);
      } else {
        grouped.set(stem, { stem, timestamp: ts, files: [name], kind: 'archive' });
      }
    }
  }

  const needSizes = Boolean((policy.maxTotalGb && policy.maxTotalGb > 0) || options?.dryRun || options?.measureSizes);
  if (needSizes) {
    for (const entry of grouped.values()) {
      if (entry.kind === 'plain-copy') {
        const stats = await measurePathStats(path.join(targetDir, entry.stem)).catch(() => ({ sizeBytes: 0, fileCount: 0 }));
        entry.sizeBytes = stats.sizeBytes;
      } else {
        let sum = 0;
        for (const f of entry.files) {
          const st = await fsp.stat(toLongPath(path.join(targetDir, f))).catch(() => null);
          if (st?.isFile()) sum += st.size;
        }
        entry.sizeBytes = sum;
      }
    }
  }

  const allEntries = [...grouped.values()];
  const candidatePrune = selectSnapshotsToPrune(allEntries, policy, options?.now ?? new Date());
  const pruneStemSet = new Set(candidatePrune.map((e) => e.stem));

  // Protect any Base Full snapshot referenced by a kept Differential snapshot (archive .manifest.json OR plain-copy .backups-pro-diff.json)
  const protectedBaseStems = new Set<string>();
  for (const entry of allEntries) {
    if (pruneStemSet.has(entry.stem)) continue;
    if (entry.kind === 'plain-copy') {
      const diffMetaPath = [
        path.join(targetDir, entry.stem, DIFF_META_FILENAME),
        path.join(targetDir, entry.stem, LEGACY_DIFF_META_FILENAME),
      ].find((p) => fs.existsSync(p));
      if (diffMetaPath) {
        try {
          const parsed = JSON.parse(await fsp.readFile(diffMetaPath, 'utf8')) as Partial<DiffArchiveMetadata>;
          if (parsed.backupMode === 'differential' && parsed.baseArchiveFile) {
            protectedBaseStems.add(parsed.baseArchiveFile);
          }
        } catch {
          // ignore unreadable metadata
        }
      }
      continue;
    }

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

  const protectedMatches = candidatePrune.filter((e) => protectedBaseStems.has(e.stem));
  const toPrune = candidatePrune.filter((e) => !protectedBaseStems.has(e.stem));
  const prunedFiles: string[] = [];
  const prunedStems: string[] = [];
  const prunedEntries: PrunedSnapshotSummary[] = [];
  let bytesFreed = 0;

  for (const entry of toPrune) {
    let entryBytes = entry.sizeBytes ?? 0;
    if (!options?.dryRun) {
      if (entry.kind === 'plain-copy') {
        const fullDir = path.join(targetDir, entry.stem);
        if (!needSizes) {
          const stats = await measurePathStats(fullDir).catch(() => ({ sizeBytes: 0, fileCount: 0 }));
          entryBytes = stats.sizeBytes;
        }
        await removeDirForceWindowsSafe(fullDir).catch(() => {});
        prunedFiles.push(entry.stem);
      } else {
        for (const fileName of entry.files) {
          const fullFile = path.join(targetDir, fileName);
          if (!needSizes) {
            const st = await fsp.stat(toLongPath(fullFile)).catch(() => null);
            if (st?.isFile()) entryBytes += st.size;
          }
          await fsp.rm(toLongPath(fullFile), { force: true }).catch(() => {});
          prunedFiles.push(fileName);
        }
      }
    } else {
      prunedFiles.push(...entry.files);
    }
    prunedStems.push(entry.stem);
    prunedEntries.push({
      stem: entry.stem,
      kind: entry.kind ?? 'archive',
      files: [...entry.files],
      bytesFreed: entryBytes,
    });
    bytesFreed += entryBytes;
  }

  return {
    prunedFiles,
    prunedStems,
    prunedEntries,
    keptCount: allEntries.length - toPrune.length,
    protectedBaseCount: protectedMatches.length,
    bytesFreed,
  };
}

export interface CatalogReconcileResult {
  checkedDestinations: string[];
  skippedOfflineDestinations: string[];
  checkedCopies: number;
  markedRemoved: number;
  restoredSynced: number;
  purgedSnapshots: number;
}

/**
 * Safely reconciles local catalog.db against backups currently present on ATTACHED / MOUNTED destinations.
 * - Strictly skips detached USB drives, locked vaults, and disabled/unmounted destinations so offline history is NEVER wiped.
 * - Uses metadata-only `fs.existsSync` checks (zero file reads — safe with OneDrive Files On-Demand and iCloud placeholders).
 * - Resolves USB drives via current mounted driveId so Windows drive-letter swaps never cause false removals.
 */
export async function reconcileCatalogWithAttachedDrives(
  config: AppConfig,
  catalog: BackupCatalog,
  options?: { purgeMissingFromCatalog?: boolean }
): Promise<CatalogReconcileResult> {
  const mountedVolumes = await listMountedVolumes();
  const availableByDestId = new Map<string, ResolvedDestinationTarget>();
  const checkedDestinations: string[] = [];
  const skippedOfflineDestinations: string[] = [];

  for (const dest of config.profile.destinations) {
    const resolved = await resolveDestinationTarget(dest, config, 'probe', mountedVolumes);
    if (!resolved.available || !resolved.backupRoot || !resolved.rootPath) {
      skippedOfflineDestinations.push(dest.name);
      continue;
    }
    availableByDestId.set(dest.id, resolved);
    checkedDestinations.push(dest.name);
  }

  const snapshots = catalog.listSnapshots({ limit: 5000 });
  let checkedCopies = 0;
  let markedRemoved = 0;
  let restoredSynced = 0;
  const dateStamp = new Date().toISOString().slice(0, 10);

  for (const snap of snapshots) {
    const machineSlug = sanitizeSlug(snap.machineName, 'machine');
    const groupSlug = sanitizeSlug(snap.sourceGroupName, 'group');

    for (const copy of snap.copies) {
      if (copy.status !== 'synced' && copy.status !== 'removed') continue;
      const resolved = availableByDestId.get(copy.destinationId);
      if (!resolved?.backupRoot) continue;

      checkedCopies++;
      const relNorm = copy.relativePath.replace(/[\\/]+/g, path.sep);
      const candidates: string[] = [];

      if (snap.format === 'plain-copy') {
        candidates.push(path.join(resolved.backupRoot, machineSlug, groupSlug, relNorm));
        if (copy.mountPath && resolved.destination.type !== 'external-drive') {
          candidates.push(path.join(copy.mountPath, relNorm));
        }
      } else if (snap.format === 'restic') {
        candidates.push(path.join(resolved.backupRoot, machineSlug, groupSlug, relNorm));
        if (copy.mountPath && resolved.destination.type !== 'external-drive') {
          candidates.push(path.join(copy.mountPath, relNorm));
        }
      } else {
        candidates.push(path.join(resolved.backupRoot, relNorm));
        if (copy.mountPath && resolved.destination.type !== 'external-drive') {
          const base = copy.mountPath.replace(/[\\/]+$/, '');
          const subpathClean = resolved.destination.subpath.replace(/^[\\/]+|[\\/]+$/g, '') || 'Backups-Pro';
          candidates.push(
            base.endsWith(subpathClean) ? path.join(base, relNorm) : path.join(base, subpathClean, relNorm)
          );
        }
      }

      const existsOnDrive = candidates.some((p) => fs.existsSync(toLongPath(p)));

      if (copy.status === 'synced' && !existsOnDrive) {
        catalog.markCopyStatus(copy.id, 'removed', `No longer present on ${resolved.destination.name} (synced ${dateStamp})`);
        markedRemoved++;
      } else if (copy.status === 'removed' && existsOnDrive) {
        catalog.markCopyStatus(copy.id, 'synced', undefined);
        restoredSynced++;
      }
    }
  }

  let purgedSnapshots = 0;
  if (options?.purgeMissingFromCatalog) {
    purgedSnapshots = catalog.purgeOrphanedSnapshots().deletedSnapshots;
  }

  return {
    checkedDestinations,
    skippedOfflineDestinations,
    checkedCopies,
    markedRemoved,
    restoredSynced,
    purgedSnapshots,
  };
}

export interface DestinationRetentionApplyResult {
  destinationId: string;
  destinationName: string;
  dryRun: boolean;
  prunedCount: number;
  keptCount: number;
  protectedBaseCount: number;
  bytesFreed: number;
  catalogUpdated: number;
  groups: Array<{
    groupName: string;
    policySummary: string;
    prunedStems: string[];
    keptCount: number;
    protectedBaseCount: number;
    bytesFreed: number;
  }>;
}

/**
 * Previews or applies retention policies immediately on a currently attached destination
 * across this machine's backup group directories (both encrypted archives and plain-copy folders).
 */
export async function applyRetentionNowForDestination(
  config: AppConfig,
  catalog: BackupCatalog,
  destinationId: string,
  options?: { dryRun?: boolean }
): Promise<DestinationRetentionApplyResult> {
  const dest = config.profile.destinations.find((d) => d.id === destinationId);
  if (!dest) throw new Error(`Destination "${destinationId}" not found.`);

  const mountedVolumes = await listMountedVolumes();
  const resolved = await resolveDestinationTarget(dest, config, 'probe', mountedVolumes);
  if (!resolved.available || !resolved.backupRoot) {
    throw new Error(resolved.reasonIfUnavailable ?? `Destination "${dest.name}" is currently offline or detached.`);
  }

  const machineSlug = sanitizeSlug(config.machine.machineName, 'machine');
  const machineDir = path.join(resolved.backupRoot, machineSlug);
  const dryRun = Boolean(options?.dryRun);

  let prunedCount = 0;
  let keptCount = 0;
  let protectedBaseCount = 0;
  let bytesFreed = 0;
  let catalogUpdated = 0;
  const groups: DestinationRetentionApplyResult['groups'] = [];

  if (fs.existsSync(machineDir)) {
    const subdirs = await fsp.readdir(machineDir, { withFileTypes: true });
    for (const sub of subdirs) {
      if (!sub.isDirectory()) continue;
      const matchedGroup = config.profile.sourceGroups.find(
        (g) => sanitizeSlug(g.name, 'group').toLowerCase() === sub.name.toLowerCase()
      );
      const effective = resolveEffectiveRetention(dest, matchedGroup);
      const groupDir = path.join(machineDir, sub.name);
      const res = await applyRetentionInDirectory(groupDir, effective.policy, { dryRun, measureSizes: true });

      if (!dryRun && res.prunedStems.length > 0) {
        catalogUpdated += catalog.markPrunedCopiesInCatalog(
          dest.id,
          res.prunedStems,
          'pruned',
          `Pruned by ${formatRetentionPolicy(effective.policy)}`
        );
      }

      prunedCount += res.prunedStems.length;
      keptCount += res.keptCount;
      protectedBaseCount += res.protectedBaseCount;
      bytesFreed += res.bytesFreed;
      groups.push({
        groupName: matchedGroup?.name ?? sub.name,
        policySummary: formatRetentionPolicy(effective.policy),
        prunedStems: res.prunedStems,
        keptCount: res.keptCount,
        protectedBaseCount: res.protectedBaseCount,
        bytesFreed: res.bytesFreed,
      });
    }
  }

  return {
    destinationId: dest.id,
    destinationName: dest.name,
    dryRun,
    prunedCount,
    keptCount,
    protectedBaseCount,
    bytesFreed,
    catalogUpdated,
    groups,
  };
}
