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
  },
  sevenZip: {
    name: '7-Zip',
    description: 'Compresses and opens 7-Zip backups. The native encrypted preset works without it.',
    url: 'https://www.7-zip.org/download.html',
    repo: 'ip7z/7zip',
  },
  rclone: {
    name: 'rclone',
    description:
      'Pulls files from configured cloud remotes such as Google Drive or OneDrive. Use it for cloud-to-local jobs.',
    url: 'https://rclone.org/downloads/',
    repo: 'rclone/rclone',
  },
  restic: {
    name: 'restic',
    description:
      'Stores encrypted, deduplicated snapshots on local, USB or NAS storage. Unchanged data is shared across snapshots.',
    url: 'https://restic.readthedocs.io/en/stable/020_installation.html',
    repo: 'restic/restic',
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
}

function versionParts(version: string): number[] {
  return (version.match(/\d+/g) ?? []).map(Number);
}

export async function checkSoftware(machine: MachineConfig, updates: boolean): Promise<SoftwareStatus[]> {
  const tools = await Promise.all([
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
        const args = id === 'sevenZip' ? ['i'] : id === 'git' ? ['--version'] : ['version'];
        const { stdout } = await execFileAsync(executable, args, { timeout: 5000 });
        result.installed =
          stdout.match(
            /(?:version\s+|rclone v|restic |7-Zip(?: \(\w+\))?\s+)(\d+\.\d+(?:\.\d+)*(?:\.windows\.\d+)?)/i,
          )?.[1] ?? 'Detected';
      }
      if (updates) {
        try {
          const tags = info.repo === 'git/git';
          const response = await fetch(
            `https://api.github.com/repos/${info.repo}/${tags ? 'tags?per_page=100' : 'releases/latest'}`,
            { headers: { 'User-Agent': 'Backup-Bridge' }, signal: AbortSignal.timeout(10000) },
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
