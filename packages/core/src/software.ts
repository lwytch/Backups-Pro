import fs from 'node:fs/promises';
import { execFileAsync } from './process.js';
import { findGitExecutable } from './git-inspector.js';
import { findSevenZipExecutable, findResticExecutable } from './archive.js';
import { findRcloneExecutable } from './cloud-pull.js';
import type { MachineConfig } from './types.js';

export const software = {
  git: {
    name: 'Git',
    description: 'Inspects source repositories and verifies their history after a restore.',
    url: 'https://git-scm.com/downloads',
    repo: process.platform === 'win32' ? 'git-for-windows/git' : 'git/git',
    wingetId: 'Git.Git',
  },
  sevenZip: {
    name: '7-Zip',
    description: 'Compresses and opens 7-Zip backups. The native encrypted preset works without it.',
    url: 'https://www.7-zip.org/download.html',
    repo: 'ip7z/7zip',
    wingetId: '7zip.7zip',
  },
  rclone: {
    name: 'rclone',
    description:
      'Pulls files from configured cloud remotes such as Google Drive or OneDrive. Use it for Cloud Pull jobs (kept disabled until explicitly allowed).',
    url: 'https://rclone.org/downloads/',
    repo: 'rclone/rclone',
    wingetId: 'Rclone.Rclone',
  },
  restic: {
    name: 'restic',
    description:
      'Stores encrypted, deduplicated snapshots on local, USB or NAS storage. Unchanged data is shared across snapshots (kept disabled until explicitly allowed).',
    url: 'https://restic.readthedocs.io/en/stable/020_installation.html',
    repo: 'restic/restic',
    wingetId: 'restic.restic',
  },
} as const;

export type SoftwareId = keyof typeof software;

export interface SoftwareStatus {
  id: SoftwareId;
  name: string;
  description: string;
  installed: string | null;
  executable: string | null;
  latest?: string;
  update?: boolean;
  lookupError?: string;
  canAutoUpdate?: boolean;
  updateMethodLabel?: string;
  updateCommandHint?: string;
}

export interface SoftwareUpdateResult {
  ok: boolean;
  id: SoftwareId;
  message: string;
  output: string;
  status: SoftwareStatus;
}

type LinuxPkgMgr = 'apt' | 'dnf' | 'pacman' | 'zypper' | 'unknown';

async function detectLinuxPkgMgr(): Promise<LinuxPkgMgr> {
  if (process.platform === 'win32') return 'unknown';
  const probes: Array<[LinuxPkgMgr, string]> = [
    ['apt', 'apt-get'],
    ['dnf', 'dnf'],
    ['pacman', 'pacman'],
    ['zypper', 'zypper'],
  ];
  for (const [mgr, bin] of probes) {
    try {
      await execFileAsync(bin, ['--version'], { timeout: 2500 });
      return mgr;
    } catch {
      // try next
    }
  }
  return 'unknown';
}

function getLinuxToolCommand(id: SoftwareId, mode: 'install' | 'update', mgr: LinuxPkgMgr, selfUpdatable: boolean): string {
  if (mode === 'update' && selfUpdatable) {
    if (id === 'rclone') return 'rclone selfupdate';
    if (id === 'restic') return 'restic self-update';
  }
  switch (id) {
    case 'git':
      if (mgr === 'apt') return mode === 'update' ? 'sudo apt-get update && sudo apt-get install -y --only-upgrade git' : 'sudo apt-get update && sudo apt-get install -y git';
      if (mgr === 'dnf') return mode === 'update' ? 'sudo dnf upgrade -y git' : 'sudo dnf install -y git';
      if (mgr === 'pacman') return 'sudo pacman -Syu --needed git';
      if (mgr === 'zypper') return mode === 'update' ? 'sudo zypper update -y git' : 'sudo zypper install -y git';
      return 'Install Git via your Linux package manager (https://git-scm.com/downloads)';
    case 'sevenZip':
      if (mgr === 'apt') return 'sudo apt-get update && (sudo apt-get install -y 7zip || sudo apt-get install -y p7zip-full)';
      if (mgr === 'dnf') return 'sudo dnf install -y p7zip p7zip-plugins';
      if (mgr === 'pacman') return 'sudo pacman -Syu --needed 7zip';
      if (mgr === 'zypper') return 'sudo zypper install -y 7zip';
      return 'Install 7zip or p7zip-full via your Linux package manager';
    case 'rclone':
      if (mgr === 'apt') return mode === 'update' ? 'sudo apt-get update && sudo apt-get install -y --only-upgrade rclone' : 'sudo apt-get update && sudo apt-get install -y rclone';
      if (mgr === 'dnf') return mode === 'update' ? 'sudo dnf upgrade -y rclone' : 'sudo dnf install -y rclone';
      if (mgr === 'pacman') return 'sudo pacman -Syu --needed rclone';
      if (mgr === 'zypper') return mode === 'update' ? 'sudo zypper update -y rclone' : 'sudo zypper install -y rclone';
      return 'curl -fsSL https://rclone.org/install.sh | sudo bash';
    case 'restic':
      if (mgr === 'apt') return mode === 'update' ? 'sudo apt-get update && sudo apt-get install -y --only-upgrade restic' : 'sudo apt-get update && sudo apt-get install -y restic';
      if (mgr === 'dnf') return mode === 'update' ? 'sudo dnf upgrade -y restic' : 'sudo dnf install -y restic';
      if (mgr === 'pacman') return 'sudo pacman -Syu --needed restic';
      if (mgr === 'zypper') return mode === 'update' ? 'sudo zypper update -y restic' : 'sudo zypper install -y restic';
      return 'Install restic via your Linux package manager (https://restic.readthedocs.io/)';
  }
}

function versionParts(version: string): number[] {
  return (version.match(/\d+/g) ?? []).map(Number);
}

export async function readSoftwareVersion(id: SoftwareId, executable: string | null): Promise<string | null> {
  if (!executable) return null;
  const args = id === 'sevenZip' ? ['i'] : id === 'git' ? ['--version'] : ['version'];
  try {
    const { stdout } = await execFileAsync(executable, args, { timeout: 5000 });
    return stdout.match(/(?:version\s+|rclone v|restic |7-Zip(?: \(\w+\))?\s+)(\d+\.\d+(?:\.\d+)*(?:\.windows\.\d+)?)/i)?.[1] ?? 'Detected';
  } catch {
    return null;
  }
}

async function hasWinget(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    await execFileAsync('winget', ['--version'], { timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

async function isFileWritable(filePath: string | null): Promise<boolean> {
  if (!filePath) return false;
  try {
    await fs.access(filePath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export async function checkSoftware(machine: MachineConfig, updates: boolean): Promise<SoftwareStatus[]> {
  const [wingetReady, linuxMgr, ...tools] = await Promise.all([
    hasWinget(),
    detectLinuxPkgMgr(),
    findGitExecutable(machine.gitPath),
    findSevenZipExecutable(machine.sevenZipPath),
    findRcloneExecutable(machine.rclonePath),
    findResticExecutable(machine.resticPath),
  ]);
  return Promise.all(
    (Object.keys(software) as SoftwareId[]).map(async (id, index) => {
      const info = software[id];
      const executable = tools[index] ?? null;
      const result: SoftwareStatus = {
        id,
        name: info.name,
        description: info.description,
        executable,
        installed: null,
      };
      if (executable) {
        result.installed = await readSoftwareVersion(id, executable);
      }

      if (process.platform === 'win32') {
        result.canAutoUpdate = wingetReady;
        result.updateMethodLabel = wingetReady ? 'winget' : undefined;
        result.updateCommandHint = result.installed
          ? `winget upgrade --id ${info.wingetId} --exact`
          : `winget install --id ${info.wingetId} --exact`;
      } else {
        const selfUpdatable =
          (id === 'rclone' || id === 'restic') && Boolean(executable) && (await isFileWritable(executable));
        result.canAutoUpdate = selfUpdatable;
        result.updateMethodLabel = selfUpdatable ? `${id} self-update` : undefined;
        result.updateCommandHint = getLinuxToolCommand(id, result.installed ? 'update' : 'install', linuxMgr, selfUpdatable);
      }

      if (updates) {
        try {
          const tags = info.repo === 'git/git';
          const response = await fetch(
            `https://api.github.com/repos/${info.repo}/${tags ? 'tags?per_page=100' : 'releases/latest'}`,
            { headers: { 'User-Agent': 'Backups-Pro' }, signal: AbortSignal.timeout(10000) },
          );
          if (!response.ok) throw new Error(`Release service returned HTTP ${response.status}`);
          const data = await response.json();
          const latest: string | undefined =
            tags && Array.isArray(data)
              ? data.find((t: { name: string }) => /^v\d+\.\d+\.\d+$/.test(t.name))?.name
              : (data as { tag_name?: string }).tag_name;
          if (!latest || !/\d+\.\d+/.test(latest)) throw new Error('No stable release version found');
          result.latest = latest.replace(/^v/, '');
          if (result.installed && result.installed !== 'Detected') {
            const a = versionParts(result.latest),
              b = versionParts(result.installed);
            const difference = Array.from(
              { length: Math.max(a.length, b.length) },
              (_, n) => (a[n] ?? 0) - (b[n] ?? 0),
            ).find((n) => n !== 0);
            result.update = (difference ?? 0) > 0;
          }
        } catch (e) {
          result.lookupError = e instanceof Error ? e.message : String(e);
        }
      }
      return result;
    }),
  );
}

/**
 * Safely installs or updates an allowlisted external tool without shell interpolation:
 * - Windows: invokes official `winget` using hardcoded exact package IDs.
 * - Linux: invokes `rclone selfupdate` / `restic self-update` when the binary is user-writable,
 *   otherwise returns the detected distro package-manager command (apt/dnf/pacman/zypper).
 * Installing or updating `rclone` or `restic` NEVER changes Backups Pro's security kill-switches.
 */
export async function installOrUpdateSoftware(
  id: SoftwareId,
  mode: 'install' | 'update',
  machine: MachineConfig
): Promise<SoftwareUpdateResult> {
  if (!Object.hasOwn(software, id)) {
    throw new Error(`Unknown software tool "${String(id)}".`);
  }
  const info = software[id];
  const linuxMgr = await detectLinuxPkgMgr();
  let ok = false;
  let message = '';
  let output = '';

  if (process.platform === 'win32') {
    if (!(await hasWinget())) {
      const refreshed = (await checkSoftware(machine, true)).find((s) => s.id === id)!;
      return {
        ok: false,
        id,
        message: 'Windows Package Manager (winget) is not available on this PC. Use Official downloads instead.',
        output: '',
        status: refreshed,
      };
    }
    const action = mode === 'install' ? 'install' : 'upgrade';
    const args = [
      action,
      '--id',
      info.wingetId,
      '--exact',
      '--source',
      'winget',
      '--accept-package-agreements',
      '--accept-source-agreements',
      '--disable-interactivity',
    ];
    try {
      const res = await execFileAsync('winget', args, { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
      output = `${res.stdout}\n${res.stderr}`.trim();
      ok = true;
      message =
        mode === 'install'
          ? `${info.name} installed via winget.`
          : `${info.name} updated via winget.`;
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      output = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim() || (e.message ?? String(err));
      if (/no available upgrade|no applicable update|already installed/i.test(output)) {
        ok = true;
        message = `${info.name} is already up to date in winget.`;
      } else {
        ok = false;
        message = `winget ${action} for ${info.name} did not complete — check output below or use Official downloads.`;
      }
    }
  } else if ((id === 'rclone' || id === 'restic') && mode === 'update') {
    const bin = id === 'rclone' ? await findRcloneExecutable(machine.rclonePath) : await findResticExecutable(machine.resticPath);
    const writable = Boolean(bin) && (await isFileWritable(bin));
    const fallbackCmd = getLinuxToolCommand(id, 'update', linuxMgr, false);
    if (bin && writable) {
      try {
        const arg = id === 'rclone' ? 'selfupdate' : 'self-update';
        const res = await execFileAsync(bin, [arg], { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 });
        output = `${res.stdout}\n${res.stderr}`.trim();
        ok = true;
        message = `${info.name} updated via ${id} ${arg}.`;
      } catch (err) {
        const e = err as { stdout?: string; stderr?: string; message?: string };
        output = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim() || (e.message ?? String(err));
        ok = false;
        message = `Self-update failed for ${info.name}. Run in a terminal: ${fallbackCmd}`;
      }
    } else {
      ok = false;
      message = `On Linux, update system-installed ${info.name} in your terminal: ${fallbackCmd}`;
    }
  } else {
    ok = false;
    const cmd = getLinuxToolCommand(id, mode, linuxMgr, false);
    message = `On Linux, run in your terminal: ${cmd}`;
  }

  const refreshed = (await checkSoftware(machine, true)).find((s) => s.id === id)!;
  return { ok, id, message, output: output.slice(-2000), status: refreshed };
}
