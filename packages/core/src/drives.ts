import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileAsync } from './process.js';
import { sha256Buffer } from './crypto.js';
import { writeFileAtomic } from './paths.js';
import type { ExternalDriveRegistryEntry } from './types.js';


export const DRIVE_MARKER_FILENAME = '.backups-pro-drive.json';
export const LEGACY_DRIVE_MARKER_FILENAME = '.backup-bridge-drive.json';

export interface DriveMarkerFile {
  schemaVersion: 2;
  driveId: string;
  friendlyName: string;
  registeredAt: string;
}

export interface MountedVolumeInfo {
  mountPoint: string; // e.g. "P:\" or "/media/user/ExternalDrive"
  label: string;
  driveType: 'removable' | 'fixed' | 'network' | 'unknown';
  filesystem: string;
  totalBytes: number;
  freeBytes: number;
  volumeSerial?: string;
  volumeGuid?: string;
  marker?: DriveMarkerFile;
  isFat32: boolean;
}

export interface ResolvedExternalDrive {
  registry: ExternalDriveRegistryEntry;
  connected: boolean;
  mountedVolume?: MountedVolumeInfo;
  currentRootPath?: string;
  backupRoot?: string;
  isFat32: boolean;
}

export async function readDriveMarker(mountPoint: string): Promise<DriveMarkerFile | undefined> {
  const candidates = [
    path.join(mountPoint, 'Backups-Pro', DRIVE_MARKER_FILENAME),
    path.join(mountPoint, 'Backups-Pro', LEGACY_DRIVE_MARKER_FILENAME),
    path.join(mountPoint, 'Backup-Bridge', LEGACY_DRIVE_MARKER_FILENAME),
    path.join(mountPoint, 'Backup-Bridge', DRIVE_MARKER_FILENAME),
    path.join(mountPoint, DRIVE_MARKER_FILENAME),
    path.join(mountPoint, LEGACY_DRIVE_MARKER_FILENAME),
  ];
  for (const file of candidates) {
    try {
      const raw = await fsp.readFile(file, 'utf8');
      const parsed = JSON.parse(raw) as DriveMarkerFile;
      if (parsed.driveId && parsed.friendlyName) return parsed;
    } catch {
      // not found or unreadable
    }
  }
  return undefined;
}

/**
 * Lists currently mounted volumes across Windows and Linux using non-destructive read-only queries.
 */
export async function listMountedVolumes(): Promise<MountedVolumeInfo[]> {
  const volumes: MountedVolumeInfo[] = [];

  if (process.platform === 'win32') {
    const psScript = `
      $drives = [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady }
      $out = foreach ($d in $drives) {
        $serial = ''
        try {
          $volOut = cmd /c "vol $($d.Name.TrimEnd('\\'))" 2>$null | Out-String
          if ($volOut -match '([0-9A-Fa-f]{4}-[0-9A-Fa-f]{4})') { $serial = $Matches[1].ToUpper() }
        } catch {}
        [PSCustomObject]@{
          mountPoint = $d.Name
          label = [string]$d.VolumeLabel
          driveType = [string]$d.DriveType
          filesystem = [string]$d.DriveFormat
          totalBytes = [int64]$d.TotalSize
          freeBytes = [int64]$d.AvailableFreeSpace
          volumeSerial = $serial
        }
      }
      $out | ConvertTo-Json -Compress
    `;
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 }
      );
      const trimmed = stdout.trim();
      if (trimmed) {
        const parsed = JSON.parse(trimmed) as Array<Record<string, unknown>> | Record<string, unknown>;
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        for (const row of rows) {
          const mountPoint = String(row.mountPoint ?? '');
          if (!mountPoint) continue;
          const rawType = String(row.driveType ?? '').toLowerCase();
          const driveType: MountedVolumeInfo['driveType'] =
            rawType === 'removable'
              ? 'removable'
              : rawType === 'fixed'
                ? 'fixed'
                : rawType === 'network'
                  ? 'network'
                  : 'unknown';
          const fsName = String(row.filesystem ?? '');
          const marker = await readDriveMarker(mountPoint);
          volumes.push({
            mountPoint,
            label: String(row.label ?? ''),
            driveType,
            filesystem: fsName,
            totalBytes: Number(row.totalBytes ?? 0),
            freeBytes: Number(row.freeBytes ?? 0),
            volumeSerial: row.volumeSerial ? String(row.volumeSerial) : undefined,
            marker,
            isFat32: fsName.toUpperCase().includes('FAT'),
          });
        }
      }
    } catch {
      // Fallback: basic C..Z scan
      for (let code = 67; code <= 90; code++) {
        const root = `${String.fromCharCode(code)}:\\`;
        if (fs.existsSync(root)) {
          const marker = await readDriveMarker(root);
          volumes.push({
            mountPoint: root,
            label: '',
            driveType: 'unknown',
            filesystem: '',
            totalBytes: 0,
            freeBytes: 0,
            marker,
            isFat32: false,
          });
        }
      }
    }
    return volumes;
  }

  // Linux / macOS
  try {
    const { stdout } = await execFileAsync('lsblk', ['-J', '-b', '-o', 'NAME,LABEL,UUID,FSTYPE,SIZE,MOUNTPOINT,RM,TRAN'], {
      timeout: 8000,
    });
    const parsed = JSON.parse(stdout) as { blockdevices?: Array<Record<string, unknown>> };
    const visit = async (dev: Record<string, unknown>, parentTran = '', parentRm = false): Promise<void> => {
      const mp = dev.mountpoint ? String(dev.mountpoint) : '';
      const tran = String(dev.tran ?? parentTran ?? '').toLowerCase();
      const rm = Boolean(dev.rm) || parentRm;
      if (mp && mp !== '[SWAP]') {
        const fsName = String(dev.fstype ?? '');
        const isRemovable =
          rm || tran === 'usb' || mp.startsWith('/media/') || mp.startsWith('/run/media/');
        let freeBytes = 0;
        let totalBytes = Number(dev.size ?? 0);
        try {
          const s = await fsp.statfs(mp);
          freeBytes = Number(s.bavail) * Number(s.bsize);
          totalBytes = Number(s.blocks) * Number(s.bsize);
        } catch {
          // ignore
        }
        const marker = await readDriveMarker(mp);
        volumes.push({
          mountPoint: mp,
          label: String(dev.label ?? path.basename(mp)),
          driveType: isRemovable ? 'removable' : 'fixed',
          filesystem: fsName,
          totalBytes,
          freeBytes,
          volumeSerial: dev.uuid ? String(dev.uuid) : undefined,
          volumeGuid: dev.uuid ? String(dev.uuid) : undefined,
          marker,
          isFat32: fsName.toLowerCase().includes('fat'),
        });
      }
      const children = dev.children as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(children)) {
        for (const c of children) await visit(c, tran, rm);
      }
    };
    for (const d of parsed.blockdevices ?? []) await visit(d);
  } catch {
    // Fallback to root mount
    const marker = await readDriveMarker('/');
    volumes.push({
      mountPoint: '/',
      label: 'root',
      driveType: 'fixed',
      filesystem: 'ext4',
      totalBytes: 0,
      freeBytes: 0,
      marker,
      isFat32: false,
    });
  }

  return volumes;
}

/**
 * Registers an external hard drive with a 3-tier identity:
 *  1) Volume Serial / UUID
 *  2) Anchor marker `<DriveRoot>/Backups-Pro/.backups-pro-drive.json`
 *  3) Friendly nickname + volume label
 * Never deletes or alters existing files on the drive.
 */
export async function registerExternalDrive(
  mountPoint: string,
  friendlyName: string
): Promise<ExternalDriveRegistryEntry> {
  const normalizedMount = path.resolve(mountPoint);
  if (!fs.existsSync(normalizedMount)) {
    throw new Error(`Drive mount point does not exist or is not attached: ${normalizedMount}`);
  }

  const volumes = await listMountedVolumes();
  const vol = volumes.find((v) => path.resolve(v.mountPoint).toLowerCase() === normalizedMount.toLowerCase());
  const existingMarker = await readDriveMarker(normalizedMount);

  const now = new Date().toISOString();
  const driveId = existingMarker?.driveId ?? crypto.randomUUID();
  const marker: DriveMarkerFile = {
    schemaVersion: 2,
    driveId,
    friendlyName: friendlyName.trim() || vol?.label || 'External Drive',
    registeredAt: existingMarker?.registeredAt ?? now,
  };

  const markerPath = path.join(normalizedMount, 'Backups-Pro', DRIVE_MARKER_FILENAME);
  await writeFileAtomic(markerPath, `${JSON.stringify(marker, null, 2)}\n`);

  return {
    driveId,
    friendlyName: marker.friendlyName,
    volumeSerial: vol?.volumeSerial,
    volumeGuid: vol?.volumeGuid,
    filesystem: vol?.filesystem,
    sizeBytes: vol?.totalBytes,
    freeBytes: vol?.freeBytes,
    lastMountPoint: normalizedMount,
    lastSeenAt: now,
    registeredAt: marker.registeredAt,
  };
}

/**
 * Resolves all registered external drives against currently attached volumes, immune to drive-letter swaps.
 */
export async function resolveRegisteredExternalDrives(
  registry: ExternalDriveRegistryEntry[],
  mountedVolumes?: MountedVolumeInfo[]
): Promise<ResolvedExternalDrive[]> {
  const volumes = mountedVolumes ?? (await listMountedVolumes());

  return registry.map((entry) => {
    // Tier 1: Exact marker file driveId match (strongest, survives re-lettering across machines)
    let matched = volumes.find((v) => v.marker?.driveId === entry.driveId);
    // Tier 2: Volume GUID or Serial match
    if (!matched && (entry.volumeGuid || entry.volumeSerial)) {
      matched = volumes.find(
        (v) =>
          (entry.volumeGuid && v.volumeGuid && v.volumeGuid === entry.volumeGuid) ||
          (entry.volumeSerial && v.volumeSerial && v.volumeSerial.toUpperCase() === entry.volumeSerial.toUpperCase())
      );
    }
    // Tier 3: Last mount point + matching label fallback (e.g. inside synthetic tests)
    if (!matched && entry.lastMountPoint && fs.existsSync(entry.lastMountPoint)) {
      const markerAtLast =
        fs.existsSync(path.join(entry.lastMountPoint, 'Backups-Pro', DRIVE_MARKER_FILENAME)) ||
        fs.existsSync(path.join(entry.lastMountPoint, 'Backup-Bridge', LEGACY_DRIVE_MARKER_FILENAME)) ||
        fs.existsSync(path.join(entry.lastMountPoint, 'Backup-Bridge', DRIVE_MARKER_FILENAME));
      if (markerAtLast) {
        matched = {
          mountPoint: entry.lastMountPoint,
          label: entry.friendlyName,
          driveType: 'removable',
          filesystem: entry.filesystem ?? 'NTFS',
          totalBytes: entry.sizeBytes ?? 0,
          freeBytes: entry.freeBytes ?? 0,
          volumeSerial: entry.volumeSerial,
          isFat32: (entry.filesystem ?? '').toUpperCase().includes('FAT'),
        };
      }
    }

    if (matched) {
      return {
        registry: {
          ...entry,
          lastMountPoint: matched.mountPoint,
          lastSeenAt: new Date().toISOString(),
          filesystem: matched.filesystem || entry.filesystem,
          sizeBytes: matched.totalBytes || entry.sizeBytes,
          freeBytes: matched.freeBytes || entry.freeBytes,
          volumeSerial: matched.volumeSerial || entry.volumeSerial,
        },
        connected: true,
        mountedVolume: matched,
        currentRootPath: matched.mountPoint,
        backupRoot: path.join(matched.mountPoint, 'Backups-Pro'),
        isFat32: matched.isFat32,
      };
    }

    return {
      registry: entry,
      connected: false,
      isFat32: (entry.filesystem ?? '').toUpperCase().includes('FAT'),
    };
  });
}

/**
 * Identifies the Origin Volume (drive letter/mount, label, opaque volume ID) for a source path.
 */
export async function resolveOriginVolumeInfo(
  sourcePath: string,
  mountedVolumes?: MountedVolumeInfo[]
): Promise<{ originVolumeId: string; originVolumeLabel: string; mountPoint: string }> {
  const abs = path.resolve(sourcePath);
  const volumes = mountedVolumes ?? (await listMountedVolumes());

  // Match longest mountPoint prefix
  const sorted = [...volumes].sort((a, b) => b.mountPoint.length - a.mountPoint.length);
  const matched = sorted.find((v) => {
    const mp = path.resolve(v.mountPoint);
    if (process.platform === 'win32') {
      return abs.toLowerCase().startsWith(mp.toLowerCase());
    }
    return abs === mp || abs.startsWith(mp.endsWith('/') ? mp : `${mp}/`);
  });

  if (matched) {
    const rawId = matched.volumeGuid || matched.volumeSerial || `${matched.mountPoint}:${matched.label}`;
    const opaqueId = sha256Buffer(`origin-vol:${rawId}`).slice(0, 12);
    const label = matched.label ? `${matched.mountPoint} (${matched.label})` : matched.mountPoint;
    return { originVolumeId: opaqueId, originVolumeLabel: label, mountPoint: matched.mountPoint };
  }

  const root = path.parse(abs).root || '/';
  return {
    originVolumeId: sha256Buffer(`origin-vol:${root}`).slice(0, 12),
    originVolumeLabel: root,
    mountPoint: root,
  };
}
