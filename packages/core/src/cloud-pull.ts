import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  ensureAppDirectories,
  expandUserPath,
  getLinuxExtraBinDirs,
  isPathInside,
  resolveAppDirectories,
  resolveCommandAbsolutePath,
  sanitizeSlug,
} from './paths.js';
import { execFileAsync } from './process.js';
import { resolveDestinationTarget } from './destinations.js';
import type { AppConfig, CloudPullJobConfig, CloudPullProvider, RcloneAuditEntry } from './types.js';

export interface CloudPullRunResult {
  jobId: string;
  jobName: string;
  provider: CloudPullProvider;
  success: boolean;
  targetPath?: string;
  versionArchivePath?: string;
  reauthRequired?: boolean;
  blockedByPolicy?: boolean;
  commandPreview?: string;
  output: string;
  error?: string;
}

export async function appendRcloneAudit(entry: RcloneAuditEntry): Promise<void> {
  const dirs = resolveAppDirectories();
  await ensureAppDirectories(dirs);
  await fsp.appendFile(dirs.rcloneAuditLogPath, `${JSON.stringify(entry)}\n`, 'utf8').catch(() => {});
}

export async function listRcloneAuditEntries(limit = 50): Promise<RcloneAuditEntry[]> {
  const dirs = resolveAppDirectories();
  if (!fs.existsSync(dirs.rcloneAuditLogPath)) return [];
  try {
    const raw = await fsp.readFile(dirs.rcloneAuditLogPath, 'utf8');
    const lines = raw.trim().split(/\r?\n/).filter(Boolean).slice(-limit).reverse();
    const out: RcloneAuditEntry[] = [];
    for (const line of lines) {
      try {
        out.push(JSON.parse(line) as RcloneAuditEntry);
      } catch {
        // skip malformed audit line
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function findRcloneExecutable(configured?: string): Promise<string | null> {
  const candidates: string[] = [];
  if (configured?.trim()) candidates.push(expandUserPath(configured.trim()));
  candidates.push(await resolveCommandAbsolutePath('rclone'));
  if (process.platform !== 'win32') {
    for (const dir of getLinuxExtraBinDirs()) {
      candidates.push(path.join(dir, 'rclone'));
    }
  }
  candidates.push(
    path.join(resolveAppDirectories().stateDir, 'tools', process.platform === 'win32' ? 'rclone.exe' : 'rclone')
  );
  const seen = new Set<string>();
  for (const bin of candidates) {
    if (!bin || seen.has(bin)) continue;
    seen.add(bin);
    try {
      await execFileAsync(bin, ['version'], { timeout: 5000 });
      return bin;
    } catch {
      // next
    }
  }
  return null;
}

export async function listRcloneRemotes(configured?: string, allowRclone = true): Promise<string[]> {
  if (!allowRclone) return [];
  const bin = await findRcloneExecutable(configured);
  if (!bin) return [];
  try {
    const { stdout } = await execFileAsync(bin, ['listremotes'], { timeout: 8000 });
    return stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function getCloudPullProviderGuidance(provider: CloudPullProvider): {
  supportLevel: 'excellent' | 'experimental' | 'local-folder-only';
  summary: string;
} {
  switch (provider) {
    case 'google-drive':
      return {
        supportLevel: 'excellent',
        summary: 'Full rclone API pull straight to External HDD (exports Google Docs/Sheets cleanly, zero C: mirroring).',
      };
    case 'onedrive-personal':
      return {
        supportLevel: 'excellent',
        summary: 'Full rclone API pull straight to External HDD with versioned --backup-dir protection.',
      };
    case 'onedrive-business':
      return {
        supportLevel: 'excellent',
        summary: 'Full rclone OneDrive Business / SharePoint pull (requires tenant app consent once via `rclone config`).',
      };
    case 'dropbox':
      return {
        supportLevel: 'excellent',
        summary: 'Full rclone Dropbox API pull straight to External HDD with versioned --backup-dir protection (zero C: mirroring).',
      };
    case 'icloud':
      return {
        supportLevel: 'experimental',
        summary: 'Experimental rclone iclouddrive pull — Apple periodically expires 2FA cookies (Backups Pro alerts when re-auth is needed).',
      };
    case 'nordlocker':
      return {
        supportLevel: 'local-folder-only',
        summary: 'NordLocker has no public cloud API by zero-knowledge design — pulls from an unlocked local NordLocker folder on Windows.',
      };
  }
}

const RCLONE_BWLIMIT_RE = /^[0-9]+(?:\.[0-9]+)?(?:[kKmMgGtT]|[bB])?(?::[0-9]+(?:\.[0-9]+)?(?:[kKmMgGtT]|[bB])?)?$/;

export function validateCloudPullJobInputs(job: CloudPullJobConfig): string | null {
  if (job.provider !== 'nordlocker') {
    const rawRemote = job.rcloneRemote.trim();
    if (!rawRemote) return 'rclone remote name cannot be empty (e.g. gdrive:).';
    if (rawRemote.startsWith('-') || /[\r\n\0]/.test(rawRemote)) {
      return 'Invalid rclone remote name: must not start with "-" or contain control characters.';
    }
    if (job.remoteSubpath) {
      const sub = job.remoteSubpath.trim();
      if (sub.startsWith('-') || /[\r\n\0]/.test(sub)) {
        return 'Invalid remote subpath: must not start with "-" or contain control characters.';
      }
    }
  } else if (job.localSourceOverride && (job.localSourceOverride.trim().startsWith('-') || /[\r\n\0]/.test(job.localSourceOverride))) {
    return 'Invalid local source path for NordLocker pull.';
  }
  if (job.bandwidthLimit && !RCLONE_BWLIMIT_RE.test(job.bandwidthLimit.trim())) {
    return `Invalid rclone bandwidth limit "${job.bandwidthLimit}" (examples: 10M, 500k, 20M:5M).`;
  }
  return null;
}

export function buildCloudPullCommandPreview(
  job: CloudPullJobConfig,
  targetRoot: string,
  versionsDir: string,
  dryRun = false
): { sourceSpec: string; args: string[]; preview: string } {
  if (job.provider === 'nordlocker') {
    const localSrc = job.localSourceOverride?.trim() || '<unlocked-nordlocker-folder>';
    const args = ['sync', '--stats-one-line', '-v'];
    if (job.versionDeletedFiles) args.push('--backup-dir', versionsDir);
    if (dryRun) args.push('--dry-run');
    args.push('--', localSrc, targetRoot);
    return { sourceSpec: localSrc, args, preview: `rclone ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}` };
  }
  const remoteTrimmed = job.rcloneRemote.trim();
  const remote = remoteTrimmed.endsWith(':') ? remoteTrimmed : `${remoteTrimmed}:`;
  const sourceSpec = job.remoteSubpath ? `${remote}${job.remoteSubpath.trim().replace(/^\/+/, '')}` : remote;
  const args = ['sync', '--transfers', '4', '--checkers', '8', '--stats-one-line', '-v'];
  if (job.versionDeletedFiles) args.push('--backup-dir', versionsDir);
  if (job.bandwidthLimit?.trim()) args.push('--bwlimit', job.bandwidthLimit.trim());
  if (job.provider === 'google-drive') {
    args.push('--drive-export-formats', 'docx,xlsx,pptx,pdf');
  }
  if (dryRun) args.push('--dry-run');
  args.push('--', sourceSpec, targetRoot);
  return { sourceSpec, args, preview: `rclone ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}` };
}

/**
 * Streams a Cloud Drive directly onto an External Hard Drive (or Local/NAS destination)
 * WITHOUT mirroring onto `C:`, using `--backup-dir` so cloud deletions never destroy local history.
 * Strictly gated by `config.profile.toolSecurity.allowRclone` (disabled by default) and
 * restricted to ONE-WAY Cloud -> Local pull only, with full command audit logging.
 */
export async function runCloudPullJob(
  job: CloudPullJobConfig,
  config: AppConfig,
  options?: { dryRun?: boolean }
): Promise<CloudPullRunResult> {
  const dryRun = Boolean(options?.dryRun);
  const allowRclone = Boolean(config.profile.toolSecurity?.allowRclone);
  if (!allowRclone) {
    const error =
      'rclone is currently disabled by your Tool Security settings. Enable "Allow rclone Cloud-to-Local Pull" in Software & Security only when needed, then disable it again afterwards.';
    await appendRcloneAudit({
      ts: new Date().toISOString(),
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      direction: 'cloud-to-local-pull',
      dryRun,
      command: 'rclone',
      args: [],
      sourceSpec: job.rcloneRemote,
      targetPath: '',
      status: 'blocked',
      error,
    });
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: false,
      blockedByPolicy: true,
      output: '',
      error,
    };
  }

  const inputError = validateCloudPullJobInputs(job);
  if (inputError) {
    await appendRcloneAudit({
      ts: new Date().toISOString(),
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      direction: 'cloud-to-local-pull',
      dryRun,
      command: 'rclone',
      args: [],
      sourceSpec: job.rcloneRemote,
      targetPath: '',
      status: 'blocked',
      error: inputError,
    });
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: false,
      blockedByPolicy: true,
      output: '',
      error: inputError,
    };
  }

  const targetDest = config.profile.destinations.find((d) => d.id === job.targetDestinationId);
  if (!targetDest) {
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: false,
      output: '',
      error: `Target destination "${job.targetDestinationId}" not found.`,
    };
  }

  const resolved = await resolveDestinationTarget(targetDest, config, 'Cloud-Pull');
  if (!resolved.available || !resolved.backupRoot) {
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: false,
      output: '',
      error: resolved.reasonIfUnavailable ?? 'Target external drive is detached or unavailable.',
    };
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
  const sub = sanitizeSlug(job.targetSubfolder || job.provider, job.provider);
  const pullBase = path.join(resolved.backupRoot, 'Cloud-Pull');
  const targetRoot = path.join(pullBase, sub, 'current');
  const versionsDir = path.join(pullBase, sub, 'versions', stamp);
  if (!isPathInside(targetRoot, pullBase)) {
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: false,
      output: '',
      error: 'Blocked: Cloud Pull target escapes Backups-Pro/Cloud-Pull directory.',
    };
  }
  await fsp.mkdir(targetRoot, { recursive: true });

  // Safety guard: reject remote target paths — Backups Pro NEVER uses rclone to push local files to a cloud remote
  if (config.profile.toolSecurity?.rcloneReadOnlyPullOnly !== false) {
    if (job.provider !== 'nordlocker' && !job.rcloneRemote.includes(':')) {
      // normalize below, but also ensure source is a remote name, not a local path being pushed
      if (/^[A-Za-z]:[\\/]/.test(job.rcloneRemote.trim()) || job.rcloneRemote.trim().startsWith('/')) {
        const error = 'Blocked by Read-Only Pull policy: rclone source must be a cloud remote (e.g. gdrive:), never a local folder upload.';
        await appendRcloneAudit({
          ts: new Date().toISOString(),
          jobId: job.id,
          jobName: job.name,
          provider: job.provider,
          direction: 'cloud-to-local-pull',
          dryRun,
          command: 'rclone',
          args: [],
          sourceSpec: job.rcloneRemote,
          targetPath: targetRoot,
          status: 'blocked',
          error,
        });
        return {
          jobId: job.id,
          jobName: job.name,
          provider: job.provider,
          success: false,
          blockedByPolicy: true,
          output: '',
          error,
        };
      }
    }
  }

  if (job.provider === 'nordlocker') {
    const localSrc = job.localSourceOverride?.trim();
    if (!localSrc || !fs.existsSync(localSrc)) {
      return {
        jobId: job.id,
        jobName: job.name,
        provider: job.provider,
        success: false,
        output: '',
        error: 'NordLocker has no public API. Unlock NordLocker on Windows and configure `localSourceOverride` to pull locally.',
      };
    }
  }

  const rclone = await findRcloneExecutable(config.machine.rclonePath);
  if (!rclone) {
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: false,
      output: '',
      error: 'rclone is not installed. Install rclone (https://rclone.org/downloads/) and run `rclone config` once to authorize cloud pull.',
    };
  }

  const { sourceSpec, args, preview } = buildCloudPullCommandPreview(job, targetRoot, versionsDir, dryRun);
  const startedMs = Date.now();
  await appendRcloneAudit({
    ts: new Date().toISOString(),
    jobId: job.id,
    jobName: job.name,
    provider: job.provider,
    direction: 'cloud-to-local-pull',
    dryRun,
    command: rclone,
    args,
    sourceSpec,
    targetPath: targetRoot,
    status: 'started',
  });

  try {
    const { stdout, stderr } = await execFileAsync(rclone, args, {
      timeout: 6 * 60 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const output = [stdout, stderr].filter(Boolean).join('\n');
    const summaryLine = output.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 400);
    await appendRcloneAudit({
      ts: new Date().toISOString(),
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      direction: 'cloud-to-local-pull',
      dryRun,
      command: rclone,
      args,
      sourceSpec,
      targetPath: targetRoot,
      status: 'succeeded',
      durationMs: Date.now() - startedMs,
      summary: summaryLine || (dryRun ? 'Dry run completed' : 'Cloud pull completed'),
    });
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: true,
      targetPath: targetRoot,
      versionArchivePath: job.versionDeletedFiles ? versionsDir : undefined,
      commandPreview: preview,
      output,
    };
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    const combined = `${e.message ?? ''}\n${e.stderr ?? ''}`;
    const reauthRequired = /token.*expired|2fa|authentication|login|invalid_grant|trust token/i.test(combined);
    const errorMsg = reauthRequired
      ? `${job.provider} authentication expired — run \`rclone config reconnect ${sourceSpec.split(':')[0]}:\` to refresh.`
      : e.message ?? 'rclone cloud pull failed.';
    await appendRcloneAudit({
      ts: new Date().toISOString(),
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      direction: 'cloud-to-local-pull',
      dryRun,
      command: rclone,
      args,
      sourceSpec,
      targetPath: targetRoot,
      status: 'failed',
      durationMs: Date.now() - startedMs,
      error: errorMsg.slice(0, 400),
    });
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: false,
      targetPath: targetRoot,
      reauthRequired,
      commandPreview: preview,
      output: combined,
      error: errorMsg,
    };
  }
}
