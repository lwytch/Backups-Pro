import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileAsync } from './process.js';
import { expandUserPath, getLinuxExtraBinDirs, isPathInside, resolveCommandAbsolutePath, sleep, toLongPath } from './paths.js';
import type { GitRepoHealth } from './types.js';


const KNOWN_IDE_PROCESSES = [
  'code',
  'code - insiders',
  'cursor',
  'antigravity',
  'githubdesktop',
  'devenv',
  'rider64',
  'idea64',
  'webstorm64',
  'pycharm64',
  'goland64',
  'windsurf',
];

export async function findGitExecutable(configured?: string): Promise<string | null> {
  const candidates: string[] = [];
  if (configured?.trim()) candidates.push(expandUserPath(configured.trim()));
  const fromPath = await resolveCommandAbsolutePath('git');
  candidates.push(fromPath);
  if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files\\Git\\cmd\\git.exe',
      'C:\\Program Files (x86)\\Git\\cmd\\git.exe'
    );
  } else {
    for (const dir of getLinuxExtraBinDirs()) {
      candidates.push(path.join(dir, 'git'));
    }
  }
  const seen = new Set<string>();
  for (const bin of candidates) {
    if (!bin || seen.has(bin)) continue;
    seen.add(bin);
    try {
      await execFileAsync(bin, ['--version'], { timeout: 5000 });
      return bin;
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function runGitReadOnly(
  repoPath: string,
  args: string[],
  gitBin: string,
  options?: { timeoutMs?: number; maxBufferBytes?: number }
): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean; durationMs: number }> {
  const started = Date.now();
  const timeout = options?.timeoutMs ?? 60_000;
  const maxBuffer = options?.maxBufferBytes ?? 4 * 1024 * 1024;
  try {
    const { stdout, stderr } = await execFileAsync(
      gitBin,
      ['-C', repoPath, '-c', 'safe.directory=*', '-c', 'core.longpaths=true', ...args],
      { timeout, maxBuffer }
    );
    return { code: 0, stdout: stdout.trim(), stderr: stderr.trim(), timedOut: false, durationMs: Date.now() - started };
  } catch (err) {
    const e = err as { code?: number | string; killed?: boolean; signal?: string; stdout?: string; stderr?: string; message?: string };
    const timedOut = Boolean(e.killed && (e.signal === 'SIGTERM' || e.signal === 'SIGKILL')) || /timed out/i.test(String(e.message ?? ''));
    const stderrText = String(e.stderr ?? '').trim() || (timedOut ? `Timed out after ${Math.round(timeout / 1000)}s` : String(e.message ?? '').trim());
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: String(e.stdout ?? '').trim(),
      stderr: stderrText,
      timedOut,
      durationMs: Date.now() - started,
    };
  }
}

/**
 * Resolves the actual `.git` directory for both normal repos (`.git/` directory) and worktrees/submodules (`.git` pointer file).
 */
export async function resolveDotGitDir(repoPath: string): Promise<{ gitDir: string; isWorktree: boolean } | null> {
  const dotGit = path.join(repoPath, '.git');
  try {
    const stat = await fsp.lstat(toLongPath(dotGit));
    if (stat.isDirectory()) return { gitDir: dotGit, isWorktree: false };
    if (stat.isFile()) {
      const content = (await fsp.readFile(toLongPath(dotGit), 'utf8')).trim();
      const match = /^gitdir:\s*(.+)$/i.exec(content);
      if (match?.[1]) {
        const resolved = path.resolve(repoPath, match[1].trim());
        return { gitDir: resolved, isWorktree: true };
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Scans a repository's `.git` directory for active Git lock files and in-progress operations.
 */
export async function inspectGitActivity(repoPath: string): Promise<{ activeLocks: string[]; inProgressOps: string[] }> {
  const resolved = await resolveDotGitDir(repoPath);
  if (!resolved) return { activeLocks: [], inProgressOps: [] };

  const activeLocks: string[] = [];
  const inProgressOps: string[] = [];
  const { gitDir } = resolved;

  const lockNames = ['index.lock', 'HEAD.lock', 'shallow.lock', 'packed-refs.lock', 'config.lock'];
  for (const name of lockNames) {
    if (fs.existsSync(toLongPath(path.join(gitDir, name)))) {
      activeLocks.push(name);
    }
  }

  // Check refs/**/*.lock recursively (shallow bounded check)
  const refsDir = path.join(gitDir, 'refs');
  if (fs.existsSync(toLongPath(refsDir))) {
    const stack = [refsDir];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      try {
        for (const entry of await fsp.readdir(toLongPath(dir), { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (entry.name.endsWith('.lock')) {
            activeLocks.push(path.relative(gitDir, full).replace(/\\/g, '/'));
          }
        }
      } catch {
        // ignore unreadable refs subfolder
      }
    }
  }

  const opMarkers: Array<[string, string]> = [
    ['MERGE_HEAD', 'merge'],
    ['REBASE_HEAD', 'rebase'],
    ['rebase-merge', 'rebase'],
    ['rebase-apply', 'rebase/am'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['REVERT_HEAD', 'revert'],
    ['BISECT_LOG', 'bisect'],
  ];
  for (const [marker, label] of opMarkers) {
    if (fs.existsSync(toLongPath(path.join(gitDir, marker))) && !inProgressOps.includes(label)) {
      inProgressOps.push(label);
    }
  }

  return { activeLocks, inProgressOps };
}

/**
 * Detects whether known IDE processes are currently running on this workstation.
 */
export async function detectRunningIdes(): Promise<string[]> {
  if (process.env.BACKUPS_PRO_SKIP_IDE_SCAN === '1') return [];
  try {
    if (process.platform === 'win32') {
      // Native signed tasklist.exe (zero powershell.exe Get-Process LOLBin heuristic!)
      const { stdout } = await execFileAsync('tasklist.exe', ['/FO', 'CSV', '/NH'], { timeout: 5000 });
      const running = stdout
        .split(/\r?\n/)
        .map((line) => {
          const m = line.match(/^"([^"]+)"/);
          return m ? m[1]!.toLowerCase().replace(/\.exe$/i, '') : '';
        })
        .filter(Boolean);
      return KNOWN_IDE_PROCESSES.filter((ide) => running.includes(ide));
    }
    const { stdout } = await execFileAsync('ps', ['-eo', 'comm='], { timeout: 5000 });
    const running = stdout
      .split(/\r?\n/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return KNOWN_IDE_PROCESSES.filter((ide) => running.some((p) => p.includes(ide)));
  } catch {
    return [];
  }
}

/**
 * Discovers all Git repositories recursively inside the supplied root directories.
 * Strictly READ-ONLY.
 */
export async function discoverGitRepos(roots: string[], maxDepth = 4): Promise<string[]> {
  const repos: string[] = [];
  const skip = new Set(['node_modules', '.venv', 'venv', 'dist', 'build', 'target', '.git', '.cache', 'vendor']);

  for (const root of roots) {
    const absRoot = path.resolve(root);
    if (!fs.existsSync(toLongPath(absRoot))) continue;
    const queue: Array<{ dir: string; depth: number }> = [{ dir: absRoot, depth: 0 }];

    while (queue.length > 0) {
      const { dir, depth } = queue.shift()!;
      if (fs.existsSync(toLongPath(path.join(dir, '.git')))) {
        repos.push(dir);
        continue;
      }
      if (depth >= maxDepth) continue;
      try {
        for (const entry of await fsp.readdir(toLongPath(dir), { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          if (skip.has(entry.name.toLowerCase())) continue;
          queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
      } catch {
        // skip inaccessible directory
      }
    }
  }
  return repos.sort();
}

export async function inspectGitRepoHealth(
  repoPath: string,
  gitBin: string,
  options?: { runFsck?: boolean; runningIdes?: string[] }
): Promise<GitRepoHealth> {
  const dotGit = await resolveDotGitDir(repoPath);
  const { activeLocks, inProgressOps } = await inspectGitActivity(repoPath);
  const branchRes = await runGitReadOnly(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'], gitBin);
  const branch = branchRes.code === 0 ? branchRes.stdout : '(unborn)';

  const statusRes = await runGitReadOnly(repoPath, ['status', '--porcelain'], gitBin);
  let dirtyCount = 0;
  let untrackedCount = 0;
  if (statusRes.code === 0 && statusRes.stdout) {
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      if (line.startsWith('??')) untrackedCount++;
      else if (line.trim()) dirtyCount++;
    }
  }

  let unpushedCount = 0;
  const aheadRes = await runGitReadOnly(repoPath, ['rev-list', '--count', '@{u}..HEAD'], gitBin);
  if (aheadRes.code === 0) {
    unpushedCount = parseInt(aheadRes.stdout, 10) || 0;
  }

  const remoteRes = await runGitReadOnly(repoPath, ['remote', 'get-url', 'origin'], gitBin);
  const remoteUrl = remoteRes.code === 0 ? remoteRes.stdout : undefined;

  let fsckStatus: GitRepoHealth['fsckStatus'] = 'unchecked';
  if (options?.runFsck) {
    const revCount = await runGitReadOnly(repoPath, ['rev-list', '--all', '--count'], gitBin);
    if (revCount.code === 0 && revCount.stdout === '0') {
      fsckStatus = 'empty';
    } else {
      const fsckRes = await runGitReadOnly(repoPath, ['fsck', '--no-dangling', '--no-progress'], gitBin);
      fsckStatus = fsckRes.code === 0 ? 'ok' : 'damaged';
    }
  }

  return {
    repoPath,
    repoName: path.basename(repoPath),
    isWorktree: dotGit?.isWorktree ?? false,
    isBare: false,
    branch,
    dirtyCount,
    untrackedCount,
    unpushedCount,
    remoteUrl,
    activeLocks,
    inProgressOps,
    fsckStatus,
    ideOpenHints: options?.runningIdes ?? [],
  };
}

export interface GitLockPreFlightResult {
  clearedAfterWait: boolean;
  waitedSeconds: number;
  lockedRepos: Array<{ repoPath: string; activeLocks: string[]; inProgressOps: string[] }>;
  runningIdes: string[];
}

/**
 * Pre-flight Git lock check with automatic exponential backoff wait so transient IDE
 * background `git fetch` / `git status` index locks clear cleanly before snapshotting.
 */
export async function waitForGitLocksToClear(
  repoPaths: string[],
  maxWaitSeconds: number
): Promise<GitLockPreFlightResult> {
  const runningIdes = await detectRunningIdes();
  const start = Date.now();
  let waitedSeconds = 0;

  const checkAll = async () => {
    const locked: Array<{ repoPath: string; activeLocks: string[]; inProgressOps: string[] }> = [];
    for (const repoPath of repoPaths) {
      const act = await inspectGitActivity(repoPath);
      if (act.activeLocks.length > 0 || act.inProgressOps.length > 0) {
        locked.push({ repoPath, ...act });
      }
    }
    return locked;
  };

  let locked = await checkAll();
  if (locked.length === 0) {
    return { clearedAfterWait: false, waitedSeconds: 0, lockedRepos: [], runningIdes };
  }

  let delayMs = 1500;
  while (locked.length > 0 && (Date.now() - start) / 1000 < maxWaitSeconds) {
    await sleep(Math.min(delayMs, Math.max(500, maxWaitSeconds * 1000 - (Date.now() - start))));
    delayMs = Math.min(delayMs * 1.5, 6000);
    locked = await checkAll();
  }

  waitedSeconds = Math.round((Date.now() - start) / 1000);
  return {
    clearedAfterWait: locked.length === 0,
    waitedSeconds,
    lockedRepos: locked,
    runningIdes,
  };
}

export interface GitFsckRepoResult {
  code: number;
  output: string;
  timedOut: boolean;
  durationMs: number;
  externalWorktreeTarget?: string;
}

export async function runGitFsckTree(
  rootDir: string,
  repoRelPaths: string[],
  gitBin: string,
  options?: {
    timeoutMs?: number;
    onRepoProgress?: (index: number, total: number, repoRelPath: string) => Promise<void> | void;
  }
): Promise<Record<string, GitFsckRepoResult>> {
  const results: Record<string, GitFsckRepoResult> = {};
  const fsckTimeout = options?.timeoutMs ?? 300_000;
  const total = repoRelPaths.length;

  for (let i = 0; i < total; i++) {
    const rel = repoRelPaths[i]!;
    await options?.onRepoProgress?.(i + 1, total, rel);
    const repoAbs = rel === '.' ? rootDir : path.join(rootDir, ...rel.split('/'));
    const dotGitPath = path.join(repoAbs, '.git');
    if (!fs.existsSync(toLongPath(dotGitPath))) {
      results[rel] = {
        code: 1,
        output: 'Missing .git directory/file in restored copy',
        timedOut: false,
        durationMs: 0,
      };
      continue;
    }

    // Handle external Git worktree / submodule pointer files whose gitdir lies outside the restored tree
    const resolvedDotGit = await resolveDotGitDir(repoAbs);
    if (resolvedDotGit?.isWorktree && !isPathInside(resolvedDotGit.gitDir, rootDir)) {
      results[rel] = {
        code: 0,
        output: `Skipped fsck for external worktree/submodule pointer (gitdir: ${resolvedDotGit.gitDir})`,
        timedOut: false,
        durationMs: 0,
        externalWorktreeTarget: resolvedDotGit.gitDir,
      };
      continue;
    }

    const revCount = await runGitReadOnly(repoAbs, ['rev-list', '--all', '--count'], gitBin, {
      timeoutMs: 60_000,
    });
    if (revCount.code === 0 && revCount.stdout === '0') {
      results[rel] = { code: 0, output: 'empty repository', timedOut: false, durationMs: revCount.durationMs };
      continue;
    }
    const res = await runGitReadOnly(repoAbs, ['fsck', '--no-dangling', '--no-progress'], gitBin, {
      timeoutMs: fsckTimeout,
      maxBufferBytes: 16 * 1024 * 1024,
    });
    results[rel] = {
      code: res.code,
      output: [res.stdout, res.stderr].filter(Boolean).join('\n'),
      timedOut: res.timedOut,
      durationMs: res.durationMs,
    };
  }
  return results;
}
