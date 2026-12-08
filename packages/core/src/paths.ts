import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PlatformOS } from './types.js';

export interface AppDirectories {
  configDir: string;
  stateDir: string;
  logsDir: string;
  stagingDir: string;
  outboxDir: string;
  pendingDeliveriesDir: string;
  pendingApprovalsDir: string;
  baselinesDir: string;
  rcloneAuditLogPath: string;
  configRepoDir: string;
  catalogDbPath: string;
  liveStatePath: string;
  lockDir: string;
  profilePath: string;
  machinePath: string;
}

export function getPlatformOS(): PlatformOS {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'darwin';
  return 'linux';
}

/**
 * Returns OS-native directories strictly OUTSIDE any Git repository.
 * Can be overridden with `BACKUPS_PRO_HOME` (or legacy `BACKUP_BRIDGE_HOME` for tests/migration).
 */
export function resolveAppDirectories(customStagingPath?: string): AppDirectories {
  const overrideHome = process.env.BACKUPS_PRO_HOME || process.env.BACKUP_BRIDGE_HOME;
  let configDir: string;
  let stateDir: string;

  if (overrideHome) {
    configDir = path.join(path.resolve(overrideHome), 'config');
    stateDir = path.join(path.resolve(overrideHome), 'state');
  } else if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    configDir = path.join(appData, 'BackupsPro');
    stateDir = path.join(localAppData, 'BackupsPro');
  } else {
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    const xdgState = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
    configDir = path.join(xdgConfig, 'backups-pro');
    stateDir = path.join(xdgState, 'backups-pro');
  }

  const stagingDir = customStagingPath?.trim()
    ? expandUserPath(customStagingPath.trim())
    : path.join(stateDir, 'staging');

  return {
    configDir,
    stateDir,
    logsDir: path.join(stateDir, 'logs'),
    stagingDir,
    outboxDir: path.join(stateDir, 'outbox'),
    pendingDeliveriesDir: path.join(stateDir, 'pending'),
    pendingApprovalsDir: path.join(stateDir, 'pending-approvals'),
    baselinesDir: path.join(stateDir, 'baselines'),
    rcloneAuditLogPath: path.join(stateDir, 'logs', 'rclone-audit.jsonl'),
    configRepoDir: path.join(stateDir, 'config-repo'),
    catalogDbPath: path.join(stateDir, 'catalog.db'),
    liveStatePath: path.join(stateDir, 'run-state.json'),
    lockDir: path.join(stateDir, 'lock.d'),
    profilePath: path.join(configDir, 'profile.json'),
    machinePath: path.join(configDir, 'machine.json'),
  };
}

export async function ensureAppDirectories(dirs: AppDirectories): Promise<void> {
  const targets = [
    dirs.configDir,
    dirs.stateDir,
    dirs.logsDir,
    dirs.stagingDir,
    dirs.outboxDir,
    dirs.pendingDeliveriesDir,
    dirs.pendingApprovalsDir,
    dirs.baselinesDir,
  ];
  for (const dir of targets) {
    await fsp.mkdir(dir, { recursive: true });
    if (process.platform !== 'win32') {
      await fsp.chmod(dir, 0o700).catch(() => {});
    }
  }
}

export function expandUserPath(raw: string): string {
  if (!raw) return '';
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return path.resolve(raw);
}

/**
 * Adds Windows `\\?\` extended-length prefix when path approaches MAX_PATH (260).
 */
export function toLongPath(targetPath: string): string {
  if (!targetPath || process.platform !== 'win32') return targetPath;
  if (targetPath.startsWith('\\\\?\\')) return targetPath;
  const full = path.resolve(targetPath);
  if (full.length < 240) return full;
  if (full.startsWith('\\\\')) {
    return `\\\\?\\UNC\\${full.slice(2)}`;
  }
  return `\\\\?\\${full}`;
}

export function stripLongPathPrefix(targetPath: string): string {
  if (targetPath.startsWith('\\\\?\\UNC\\')) return `\\\\${targetPath.slice(8)}`;
  if (targetPath.startsWith('\\\\?\\')) return targetPath.slice(4);
  return targetPath;
}

export function isPathInside(child: string, parent: string): boolean {
  const c = path.resolve(stripLongPathPrefix(child)).replace(/[\\/]+$/, '');
  const p = path.resolve(stripLongPathPrefix(parent)).replace(/[\\/]+$/, '');
  if (process.platform === 'win32') {
    const cl = c.toLowerCase();
    const pl = p.toLowerCase();
    return cl === pl || cl.startsWith(`${pl}${path.sep}`);
  }
  return c === p || c.startsWith(`${p}${path.sep}`);
}

export function sanitizeSlug(raw: string, fallback = 'item', maxLen = 40): string {
  const clean = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, maxLen);
  return clean || fallback;
}

export function getDesktopDirectory(): string {
  if (process.env.BACKUPS_PRO_DESKTOP) return process.env.BACKUPS_PRO_DESKTOP;
  if (process.env.BACKUP_BRIDGE_DESKTOP) return process.env.BACKUP_BRIDGE_DESKTOP;
  return path.join(os.homedir(), 'Desktop');
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Retries rename / move operations against transient Windows Defender / cloud sync EBUSY/EPERM locks.
 */
export async function atomicMoveWithRetry(src: string, dst: string, maxAttempts = 6): Promise<void> {
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fsp.rename(toLongPath(src), toLongPath(dst));
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EXDEV' || code === 'EOPNOTSUPP' || code === 'ENOSYS') {
        await fsp.copyFile(toLongPath(src), toLongPath(dst));
        await fsp.unlink(toLongPath(src)).catch(() => {});
        return;
      }
      lastError = err;
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        await sleep(250 * attempt);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export function getLinuxExtraBinDirs(): string[] {
  if (process.platform === 'win32') return [];
  const home = os.homedir();
  return [...new Set([
    path.join(home, '.local', 'bin'),
    path.join(home, 'bin'),
    '/usr/local/bin',
    '/usr/bin',
    '/snap/bin',
    '/opt/homebrew/bin',
  ])];
}

/**
 * Resolves a bare command name (e.g. `rclone`, `restic`, `7z`, `git`) to its concrete absolute path
 * on disk across PATH plus common Linux user/system binary directories (so GUI launches and
 * `fs.access(W_OK)` writability checks work accurately even when desktop launchers trim PATH).
 */
export async function resolveCommandAbsolutePath(bin: string): Promise<string> {
  const trimmed = bin.trim();
  if (!trimmed) return trimmed;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.startsWith('~')) {
    return expandUserPath(trimmed);
  }

  const pathDirs = (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
  const searchDirs = [...new Set([...pathDirs, ...getLinuxExtraBinDirs()])];

  if (process.platform === 'win32') {
    const hasExt = /\.(exe|cmd|bat|com)$/i.test(trimmed);
    const suffixes = hasExt ? [''] : ['.exe', '.cmd', '.bat', ''];
    for (const dir of searchDirs) {
      for (const ext of suffixes) {
        const candidate = path.join(dir, `${trimmed}${ext}`);
        try {
          const st = await fsp.stat(candidate);
          if (st.isFile()) return candidate;
        } catch {
          // continue
        }
      }
    }
    return trimmed;
  }

  for (const dir of searchDirs) {
    const candidate = path.join(dir, trimmed);
    try {
      const st = await fsp.stat(candidate);
      if (st.isFile() && (st.mode & 0o111) !== 0) {
        return candidate;
      }
    } catch {
      // continue
    }
  }
  return trimmed;
}

export async function writeFileAtomic(filePath: string, content: string | Buffer, mode?: number): Promise<void> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, content);
  if (mode !== undefined && process.platform !== 'win32') {
    await fsp.chmod(tmp, mode).catch(() => {});
  }
  await atomicMoveWithRetry(tmp, filePath);
}

export async function getAvailableDiskBytes(targetDir: string): Promise<number | null> {
  try {
    let probe = path.resolve(targetDir);
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    const stat = await fsp.statfs(probe);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return null;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

/**
 * Recursively removes a directory, clearing Windows read-only attributes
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
