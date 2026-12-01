import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { resolveAppDirectories } from './paths.js';
import { execFileAsync } from './process.js';
import { resolveDestinationTarget } from './destinations.js';
import { sanitizeSlug } from './paths.js';
import type { AppConfig, CloudPullJobConfig, CloudPullProvider } from './types.js';


export interface CloudPullRunResult {
  jobId: string;
  jobName: string;
  provider: CloudPullProvider;
  success: boolean;
  targetPath?: string;
  versionArchivePath?: string;
  reauthRequired?: boolean;
  output: string;
  error?: string;
}

export async function findRcloneExecutable(configured?: string): Promise<string | null> {
  const candidates = [configured?.trim(), 'rclone', path.join(resolveAppDirectories().stateDir, 'tools', process.platform === 'win32' ? 'rclone.exe' : 'rclone')].filter((v): v is string => Boolean(v));
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['version'], { timeout: 5000 });
      return bin;
    } catch {
      // next
    }
  }
  return null;
}

export async function listRcloneRemotes(configured?: string): Promise<string[]> {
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
    case 'icloud':
      return {
        supportLevel: 'experimental',
        summary: 'Experimental rclone iclouddrive pull — Apple periodically expires 2FA cookies (Backup Bridge alerts when re-auth is needed).',
      };
    case 'nordlocker':
      return {
        supportLevel: 'local-folder-only',
        summary: 'NordLocker has no public cloud API by zero-knowledge design — pulls from an unlocked local NordLocker folder on Windows.',
      };
  }
}

/**
 * Streams a Cloud Drive directly onto an External Hard Drive (or Local/NAS destination)
 * WITHOUT mirroring onto `C:`, using `--backup-dir` so cloud deletions never destroy local history!
 */
export async function runCloudPullJob(
  job: CloudPullJobConfig,
  config: AppConfig,
  options?: { dryRun?: boolean }
): Promise<CloudPullRunResult> {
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
  if (!resolved.available || !resolved.backupBridgeRoot) {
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
  const targetRoot = path.join(resolved.backupBridgeRoot, 'Cloud-Pull', sub, 'current');
  const versionsDir = path.join(resolved.backupBridgeRoot, 'Cloud-Pull', sub, 'versions', stamp);
  await fsp.mkdir(targetRoot, { recursive: true });

  // Special case: NordLocker local unlocked folder copy (no public API)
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
    const rclone = await findRcloneExecutable(config.machine.rclonePath);
    if (!rclone) {
      return {
        jobId: job.id,
        jobName: job.name,
        provider: job.provider,
        success: false,
        output: '',
        error: 'Install rclone to perform versioned incremental pulls from NordLocker.',
      };
    }
    const args = ['sync', localSrc, targetRoot, '--stats-one-line', '-v'];
    if (job.versionDeletedFiles) args.push('--backup-dir', versionsDir);
    if (options?.dryRun) args.push('--dry-run');
    try {
      const { stdout, stderr } = await execFileAsync(rclone, args, { timeout: 6 * 60 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 });
      return {
        jobId: job.id,
        jobName: job.name,
        provider: job.provider,
        success: true,
        targetPath: targetRoot,
        versionArchivePath: job.versionDeletedFiles ? versionsDir : undefined,
        output: [stdout, stderr].filter(Boolean).join('\n'),
      };
    } catch (err) {
      return {
        jobId: job.id,
        jobName: job.name,
        provider: job.provider,
        success: false,
        targetPath: targetRoot,
        output: '',
        error: err instanceof Error ? err.message : String(err),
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
      error: 'rclone is not installed. Install rclone (https://rclone.org) and run `rclone config` once to authorize cloud pull.',
    };
  }

  const remote = job.rcloneRemote.endsWith(':') ? job.rcloneRemote : `${job.rcloneRemote}:`;
  const sourceSpec = job.remoteSubpath ? `${remote}${job.remoteSubpath.replace(/^\/+/, '')}` : remote;
  const args = ['sync', sourceSpec, targetRoot, '--transfers', '4', '--checkers', '8', '--stats-one-line', '-v'];
  if (job.versionDeletedFiles) args.push('--backup-dir', versionsDir);
  if (job.bandwidthLimit) args.push('--bwlimit', job.bandwidthLimit);
  if (job.provider === 'google-drive') {
    args.push('--drive-export-formats', 'docx,xlsx,pptx,pdf');
  }
  if (options?.dryRun) args.push('--dry-run');

  try {
    const { stdout, stderr } = await execFileAsync(rclone, args, {
      timeout: 6 * 60 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: true,
      targetPath: targetRoot,
      versionArchivePath: job.versionDeletedFiles ? versionsDir : undefined,
      output: [stdout, stderr].filter(Boolean).join('\n'),
    };
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    const combined = `${e.message ?? ''}\n${e.stderr ?? ''}`;
    const reauthRequired = /token.*expired|2fa|authentication|login|invalid_grant|trust token/i.test(combined);
    return {
      jobId: job.id,
      jobName: job.name,
      provider: job.provider,
      success: false,
      targetPath: targetRoot,
      reauthRequired,
      output: combined,
      error: reauthRequired
        ? `${job.provider} authentication expired — run \`rclone config reconnect ${remote}\` to refresh.`
        : e.message ?? 'rclone cloud pull failed.',
    };
  }
}
