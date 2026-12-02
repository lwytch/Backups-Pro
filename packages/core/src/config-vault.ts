import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileAsync } from './process.js';
import {
  computeMachineHashForSync,
  computeProfileHashForSync,
  saveMachineConfig,
  saveProfileConfig,
} from './config.js';
import {
  BBCF_MAGIC,
  decryptBuffer,
  encryptBuffer,
  isEncryptedEnvelopeBuffer,
  PayloadCodec,
} from './crypto.js';
import {
  ensureAppDirectories,
  resolveAppDirectories,
  sanitizeSlug,
  writeFileAtomic,
} from './paths.js';
import type { AppConfig, FleetMachineStatus, MachineConfig, ProfileConfig } from './types.js';


export interface ConfigVaultBundle {
  kind: 'fleet-profile' | 'machine-bindings' | 'fleet-status';
  schemaVersion: 2;
  savedAt: string;
  machineId: string;
  machineName: string;
  profile?: ProfileConfig;
  machine?: MachineConfig;
  fleetStatus?: FleetMachineStatus;
}

export interface DiscoveredConfigRevision {
  filePath: string;
  fileName: string;
  kind: 'fleet-profile' | 'machine-bindings';
  modifiedAt: string;
  sizeBytes: number;
}

function formatStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function encryptConfigBundle(bundle: ConfigVaultBundle, passphrase: string): Buffer {
  const json = Buffer.from(JSON.stringify(bundle), 'utf8');
  return encryptBuffer(json, passphrase, {
    magic: BBCF_MAGIC,
    codec: PayloadCodec.JSON,
  });
}

export function decryptConfigBundle(ciphertext: Buffer, passphrase: string): ConfigVaultBundle {
  const { plaintext } = decryptBuffer(ciphertext, passphrase, BBCF_MAGIC);
  return JSON.parse(plaintext.toString('utf8')) as ConfigVaultBundle;
}

function isoTime(ts?: string): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mergeByKey<T>(
  localItems: T[],
  incomingItems: T[],
  getKey: (item: T) => string,
  tombstonePrefix: string,
  deletedIds: Record<string, string>,
  localDefaultTs: number,
  incomingDefaultTs: number,
  getItemTs: (item: T) => number,
  preferLocalOnTie = false
): T[] {
  const map = new Map<string, { item: T; ts: number }>();

  for (const item of localItems) {
    const key = getKey(item);
    const ts = getItemTs(item) || localDefaultTs;
    map.set(key, { item, ts });
  }

  for (const item of incomingItems) {
    const key = getKey(item);
    const ts = getItemTs(item) || incomingDefaultTs;
    const existing = map.get(key);
    const incomingWins = !existing || (preferLocalOnTie ? ts > existing.ts : ts >= existing.ts);
    if (incomingWins) {
      map.set(key, { item, ts });
    }
  }

  const out: T[] = [];
  for (const [key, entry] of map.entries()) {
    const deletedAt = isoTime(deletedIds[`${tombstonePrefix}:${key}`]);
    if (deletedAt > 0 && deletedAt >= entry.ts) continue;
    out.push(entry.item);
  }
  return out;
}

/**
 * Conflict-free multi-machine profile merge.
 * Combines sourceGroups, destinations, schedules, cloudPullJobs, and externalDrives by stable ID
 * using timestamps & deletion tombstones so concurrent edits from Windows and Linux machines
 * never overwrite each other. Machine-local bindings (`machine.json`) stay strictly per-machine,
 * and local `toolSecurity` kill-switches (allowRclone/allowRestic) are never silently unlocked by a remote pull.
 */
export function mergeProfileConfigs(
  local: ProfileConfig,
  incoming: ProfileConfig,
  options?: { preferLocalOnTie?: boolean }
): ProfileConfig {
  const preferLocalOnTie = Boolean(options?.preferLocalOnTie);
  const localTs = isoTime(local.updatedAt);
  const incomingTs = isoTime(incoming.updatedAt);
  const incomingIsNewer = preferLocalOnTie ? incomingTs > localTs : incomingTs >= localTs;

  const deletedIds: Record<string, string> = { ...(local.deletedIds ?? {}) };
  for (const [k, ts] of Object.entries(incoming.deletedIds ?? {})) {
    if (!deletedIds[k] || isoTime(ts) > isoTime(deletedIds[k])) {
      deletedIds[k] = ts;
    }
  }

  const sourceGroups = mergeByKey(
    local.sourceGroups,
    incoming.sourceGroups,
    (g) => g.id,
    'group',
    deletedIds,
    localTs,
    incomingTs,
    (g) => isoTime(g.updatedAt),
    preferLocalOnTie
  );
  const destinations = mergeByKey(
    local.destinations,
    incoming.destinations,
    (d) => d.id,
    'dest',
    deletedIds,
    localTs,
    incomingTs,
    (d) => isoTime(d.updatedAt),
    preferLocalOnTie
  );
  const schedules = mergeByKey(
    local.schedules,
    incoming.schedules,
    (s) => s.id,
    'sched',
    deletedIds,
    localTs,
    incomingTs,
    (s) => isoTime(s.updatedAt),
    preferLocalOnTie
  );
  const cloudPullJobs = mergeByKey(
    local.cloudPullJobs,
    incoming.cloudPullJobs,
    (j) => j.id,
    'pull',
    deletedIds,
    localTs,
    incomingTs,
    (j) => isoTime(j.updatedAt),
    preferLocalOnTie
  );
  const externalDrives = mergeByKey(
    local.externalDrives,
    incoming.externalDrives,
    (d) => d.driveId,
    'drive',
    deletedIds,
    localTs,
    incomingTs,
    (d) => isoTime(d.lastSeenAt ?? d.registeredAt),
    preferLocalOnTie
  );

  const defaultExcludeDirectories = [...new Set([...local.defaultExcludeDirectories, ...incoming.defaultExcludeDirectories])];
  const defaultExcludeFileNames = [...new Set([...local.defaultExcludeFileNames, ...incoming.defaultExcludeFileNames])];
  const base = incomingIsNewer ? incoming : local;

  return {
    ...base,
    updatedAt: new Date(Math.max(localTs, incomingTs, Date.now())).toISOString(),
    deletedIds,
    // Keep this machine's local tool security gates intact so another machine cannot silently unlock rclone/restic here.
    toolSecurity: local.toolSecurity ?? {
      allowRclone: false,
      allowRestic: false,
      rcloneReadOnlyPullOnly: true,
    },
    defaultExcludeDirectories,
    defaultExcludeFileNames,
    sourceGroups,
    destinations,
    schedules,
    cloudPullJobs,
    externalDrives,
  };
}

/**
 * Channel A: Writes AEAD-encrypted config snapshots (.bbcfg) into `<destBackupBridgeRoot>/_config/`.
 * Retains `.latest.bbcfg` plus the last `keepRevisions` timestamped copies for safe rollback.
 */
export async function syncConfigToDestinationVault(
  destBackupBridgeRoot: string,
  config: AppConfig,
  passphrase: string
): Promise<{ writtenFiles: string[] }> {
  const configRoot = path.join(destBackupBridgeRoot, '_config');
  const machinesDir = path.join(configRoot, 'machines');
  await fsp.mkdir(machinesDir, { recursive: true });

  const now = new Date();
  const stamp = formatStamp(now);
  const machineSlug = `${sanitizeSlug(config.machine.machineName, 'machine', 24)}_${config.machine.machineId.slice(0, 8)}`;

  const profileBundle: ConfigVaultBundle = {
    kind: 'fleet-profile',
    schemaVersion: 2,
    savedAt: now.toISOString(),
    machineId: config.machine.machineId,
    machineName: config.machine.machineName,
    profile: config.profile,
  };
  const machineBundle: ConfigVaultBundle = {
    kind: 'machine-bindings',
    schemaVersion: 2,
    savedAt: now.toISOString(),
    machineId: config.machine.machineId,
    machineName: config.machine.machineName,
    machine: config.machine,
  };

  const profileEnc = encryptConfigBundle(profileBundle, passphrase);
  const machineEnc = encryptConfigBundle(machineBundle, passphrase);

  const profileLatest = path.join(configRoot, 'fleet-profile.latest.bbcfg');
  const profileRev = path.join(configRoot, `fleet-profile.${stamp}.bbcfg`);
  const machineLatest = path.join(machinesDir, `${machineSlug}.latest.bbcfg`);
  const machineRev = path.join(machinesDir, `${machineSlug}.${stamp}.bbcfg`);

  await writeFileAtomic(profileLatest, profileEnc);
  await writeFileAtomic(profileRev, profileEnc);
  await writeFileAtomic(machineLatest, machineEnc);
  await writeFileAtomic(machineRev, machineEnc);

  const keep = Math.max(1, config.profile.configSync.keepRevisions || 5);
  await pruneRevisions(configRoot, /^fleet-profile\.\d{4}-\d{2}-\d{2}_\d{6}\.bbcfg$/, keep);
  await pruneRevisions(machinesDir, new RegExp(`^${escapeRegExp(machineSlug)}\\.\\d{4}-\\d{2}-\\d{2}_\\d{6}\\.bbcfg$`), keep);

  return { writtenFiles: [profileLatest, profileRev, machineLatest, machineRev] };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function pruneRevisions(dir: string, pattern: RegExp, keep: number): Promise<void> {
  if (!fs.existsSync(dir)) return;
  const matches = (await fsp.readdir(dir)).filter((name) => pattern.test(name)).sort().reverse();
  for (const stale of matches.slice(keep)) {
    await fsp.rm(path.join(dir, stale), { force: true }).catch(() => {});
  }
}

export async function listConfigVaultRevisions(vaultDirOrRoot: string): Promise<DiscoveredConfigRevision[]> {
  const candidates = [
    path.join(vaultDirOrRoot, '_config'),
    path.join(vaultDirOrRoot, 'Backup-Bridge', '_config'),
    path.join(vaultDirOrRoot, 'config'),
    vaultDirOrRoot,
  ];
  const configDir = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isDirectory());
  if (!configDir) return [];

  const found: DiscoveredConfigRevision[] = [];
  const scanDir = async (dir: string, defaultKind: 'fleet-profile' | 'machine-bindings'): Promise<void> => {
    if (!fs.existsSync(dir)) return;
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.bbcfg')) continue;
      const full = path.join(dir, entry.name);
      const stat = await fsp.stat(full);
      found.push({
        filePath: full,
        fileName: entry.name,
        kind: entry.name.startsWith('fleet-profile') ? 'fleet-profile' : defaultKind,
        modifiedAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
      });
    }
  };

  await scanDir(configDir, 'fleet-profile');
  await scanDir(path.join(configDir, 'machines'), 'machine-bindings');
  return found.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
}

export async function restoreConfigFromBbcfgFile(
  bbcfgPath: string,
  passphrase: string,
  options?: { applyToDisk?: boolean }
): Promise<ConfigVaultBundle> {
  const raw = await fsp.readFile(bbcfgPath);
  const bundle = decryptConfigBundle(raw, passphrase);
  if (options?.applyToDisk) {
    if (bundle.profile) await saveProfileConfig(bundle.profile);
    if (bundle.machine) await saveMachineConfig(bundle.machine);
  }
  return bundle;
}

/**
 * Channel B: Optional Private Config & Fleet Git Repo with Automatic Encrypt-on-Push / Decrypt-on-Pull.
 *
 * Security Invariants:
 *  - Plaintext JSON NEVER touches the `config-repo` Git working tree.
 *  - Canonical plaintext hash dedup prevents noisy commits when config hasn't changed.
 *  - Pre-push ciphertext guard asserts EVERY staged `.bbcfg` file starts with the `BBCF` magic header
 *    and refuses to push if any unexpected plaintext file is present.
 */
export interface GitConfigSyncResult {
  action: 'pushed' | 'skipped-unchanged' | 'pulled' | 'disabled';
  committedFiles: string[];
  pulledProfileUpdated?: boolean;
  discoveredFleetStatuses: FleetMachineStatus[];
  message: string;
}

const SAFE_ROOT_META_FILES = new Set([
  'README.md',
  '.gitignore',
  '.gitattributes',
  'LICENSE',
  'LICENSE.md',
  'LICENSE.txt',
]);

async function runGit(cwd: string, args: string[], gitBin = 'git'): Promise<string> {
  try {
    const { stdout } = await execFileAsync(gitBin, args, { cwd, timeout: 60_000 });
    return stdout.trim();
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = [e.stderr, e.stdout].filter(Boolean).join('\n').trim() || e.message || String(err);
    throw new Error(`git ${args[0] ?? 'command'} failed: ${detail}`);
  }
}

function normalizeGitRemoteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return pathToFileURL(trimmed).href;
  }
  return trimmed;
}

async function ensureConfigGitRepoCloned(remoteUrl: string, repoDir: string, gitBin = 'git'): Promise<void> {
  const normalizedUrl = normalizeGitRemoteUrl(remoteUrl);
  if (fs.existsSync(path.join(repoDir, '.git'))) {
    const currentRemote = await runGit(repoDir, ['remote', 'get-url', 'origin'], gitBin).catch(() => '');
    if (currentRemote !== normalizedUrl) {
      if (currentRemote) {
        await runGit(repoDir, ['remote', 'set-url', 'origin', normalizedUrl], gitBin);
      } else {
        await runGit(repoDir, ['remote', 'add', 'origin', normalizedUrl], gitBin);
      }
    }
    return;
  }

  await fsp.mkdir(path.dirname(repoDir), { recursive: true });
  try {
    await execFileAsync(gitBin, ['clone', normalizedUrl, repoDir], { timeout: 60_000 });
  } catch {
    // Handle empty newly-created remote repository cleanly
    await fsp.mkdir(repoDir, { recursive: true });
    await runGit(repoDir, ['init', '-b', 'main'], gitBin);
    await runGit(repoDir, ['remote', 'add', 'origin', normalizedUrl], gitBin);
  }
}

async function assertRepoContainsOnlyCiphertextOrSafeMeta(repoDir: string): Promise<void> {
  const walk = async (dir: string): Promise<string[]> => {
    const results: string[] = [];
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) results.push(...(await walk(full)));
      else if (entry.isFile()) results.push(full);
    }
    return results;
  };

  const files = await walk(repoDir);
  for (const full of files) {
    const rel = path.relative(repoDir, full).replace(/\\/g, '/');
    if (SAFE_ROOT_META_FILES.has(rel)) continue;
    if (rel.startsWith('fleet/') && rel.endsWith('.status.json')) continue;
    if (!rel.endsWith('.bbcfg')) {
      throw new Error(`Pre-push guard blocked unexpected plaintext file in config-repo: ${rel}`);
    }
    const buf = await fsp.readFile(full);
    if (!isEncryptedEnvelopeBuffer(buf) || buf.subarray(0, 4).toString('ascii') !== BBCF_MAGIC) {
      throw new Error(`Pre-push guard blocked non-BBCF encrypted file in config-repo: ${rel}`);
    }
  }
}

export async function pushConfigToPrivateGitRepo(
  config: AppConfig,
  passphrase: string,
  fleetStatus?: FleetMachineStatus,
  options?: { force?: boolean; repoDirOverride?: string; skipNetworkPush?: boolean }
): Promise<GitConfigSyncResult> {
  if (!config.profile.configSync.gitRepo.enabled || !config.machine.configGitRemoteUrl.trim()) {
    return {
      action: 'disabled',
      committedFiles: [],
      discoveredFleetStatuses: [],
      message: 'Private Config Git Repo sync is disabled or remote URL is empty.',
    };
  }

  const dirs = resolveAppDirectories(config.machine.stagingPath);
  await ensureAppDirectories(dirs);
  const repoDir = options?.repoDirOverride ?? dirs.configRepoDir;
  const gitBin = config.machine.gitPath || 'git';

  await ensureConfigGitRepoCloned(config.machine.configGitRemoteUrl.trim(), repoDir, gitBin);

  // Conflict-free sync: fetch remote first and reset to origin/main before writing encrypted files,
  // merging remote fleet-profile.bbcfg into local profile so binary .bbcfg files NEVER conflict in Git!
  const syncWithRemoteBeforeWrite = async (): Promise<void> => {
    if (options?.skipNetworkPush) return;
    await runGit(repoDir, ['fetch', 'origin', 'main'], gitBin).catch(() => {});
    const hasRemoteMain = await runGit(repoDir, ['rev-parse', '--verify', 'origin/main'], gitBin)
      .then(() => true)
      .catch(() => false);
    if (hasRemoteMain) {
      await runGit(repoDir, ['checkout', '-B', 'main', 'origin/main'], gitBin).catch(async () => {
        await runGit(repoDir, ['reset', '--hard', 'origin/main'], gitBin).catch(() => {});
      });
    }
  };

  await syncWithRemoteBeforeWrite();

  // Merge remote profile into local profile before encrypting so concurrent multi-machine edits combine cleanly
  const remoteProfileFile = path.join(repoDir, 'config', 'fleet-profile.bbcfg');
  if (fs.existsSync(remoteProfileFile)) {
    try {
      const remoteBundle = decryptConfigBundle(await fsp.readFile(remoteProfileFile), passphrase);
      if (remoteBundle.profile) {
        const remoteHash = computeProfileHashForSync(remoteBundle.profile);
        const localHashBefore = computeProfileHashForSync(config.profile);
        if (remoteHash !== localHashBefore && remoteHash !== config.machine.lastSyncedProfileHash) {
          config.profile = mergeProfileConfigs(config.profile, remoteBundle.profile, { preferLocalOnTie: true });
          await saveProfileConfig(config.profile, { preserveUpdatedAt: true });
        }
      }
    } catch {
      // Remote profile unreadable with current key; proceed carefully
    }
  }

  const profileHash = computeProfileHashForSync(config.profile);
  const machineHash = computeMachineHashForSync(config.machine);
  const profileChanged = options?.force || profileHash !== config.machine.lastSyncedProfileHash;
  const machineChanged = options?.force || machineHash !== config.machine.lastSyncedMachineHash;

  if (!profileChanged && !machineChanged && !fleetStatus) {
    return {
      action: 'skipped-unchanged',
      committedFiles: [],
      discoveredFleetStatuses: [],
      message: 'Config unchanged since last encrypted push — skipped to avoid noisy commits.',
    };
  }

  const writeAndCommit = async (): Promise<string[]> => {
    const configDir = path.join(repoDir, 'config');
    const machinesDir = path.join(configDir, 'machines');
    const fleetDir = path.join(repoDir, 'fleet');
    await fsp.mkdir(machinesDir, { recursive: true });
    await fsp.mkdir(fleetDir, { recursive: true });

    const now = new Date().toISOString();
    const machineSlug = `${sanitizeSlug(config.machine.machineName, 'machine', 24)}_${config.machine.machineId.slice(0, 8)}`;
    const filesWritten: string[] = [];

    if (profileChanged) {
      const enc = encryptConfigBundle(
        {
          kind: 'fleet-profile',
          schemaVersion: 2,
          savedAt: now,
          machineId: config.machine.machineId,
          machineName: config.machine.machineName,
          profile: config.profile,
        },
        passphrase
      );
      await writeFileAtomic(path.join(configDir, 'fleet-profile.bbcfg'), enc);
      filesWritten.push('config/fleet-profile.bbcfg');
    }

    if (machineChanged) {
      const enc = encryptConfigBundle(
        {
          kind: 'machine-bindings',
          schemaVersion: 2,
          savedAt: now,
          machineId: config.machine.machineId,
          machineName: config.machine.machineName,
          machine: config.machine,
        },
        passphrase
      );
      await writeFileAtomic(path.join(machinesDir, `${machineSlug}.bbcfg`), enc);
      filesWritten.push(`config/machines/${machineSlug}.bbcfg`);
    }

    if (fleetStatus) {
      if (config.profile.configSync.gitRepo.encryptFleetStatus) {
        const enc = encryptConfigBundle(
          {
            kind: 'fleet-status',
            schemaVersion: 2,
            savedAt: now,
            machineId: config.machine.machineId,
            machineName: config.machine.machineName,
            fleetStatus,
          },
          passphrase
        );
        await writeFileAtomic(path.join(fleetDir, `${machineSlug}.status.bbcfg`), enc);
        await fsp.rm(path.join(fleetDir, `${machineSlug}.status.json`), { force: true }).catch(() => {});
        filesWritten.push(`fleet/${machineSlug}.status.bbcfg`);
      } else {
        await writeFileAtomic(path.join(fleetDir, `${machineSlug}.status.json`), `${JSON.stringify(fleetStatus, null, 2)}\n`);
        filesWritten.push(`fleet/${machineSlug}.status.json`);
      }
    }

    // Hard security gate before git add/commit/push
    await assertRepoContainsOnlyCiphertextOrSafeMeta(repoDir);

    await runGit(repoDir, ['add', '-A'], gitBin);
    const statusOut = await runGit(repoDir, ['status', '--porcelain'], gitBin);
    if (!statusOut) return [];

    await runGit(
      repoDir,
      [
        '-c',
        'user.name=Backup Bridge Sync',
        '-c',
        'user.email=backup-bridge@users.noreply.github.com',
        'commit',
        '-m',
        `chore(sync): encrypted update from ${config.machine.machineName}`,
      ],
      gitBin
    );
    return filesWritten;
  };

  let committedFiles = await writeAndCommit();
  if (committedFiles.length === 0) {
    return {
      action: 'skipped-unchanged',
      committedFiles: [],
      discoveredFleetStatuses: [],
      message: 'No repository diff after encryption.',
    };
  }

  if (!options?.skipNetworkPush) {
    try {
      await runGit(repoDir, ['push', '-u', 'origin', 'HEAD:main'], gitBin);
    } catch {
      // Another machine pushed concurrently — fetch, re-merge decrypted profile, re-encrypt, and retry once
      await syncWithRemoteBeforeWrite();
      if (fs.existsSync(remoteProfileFile)) {
        try {
          const latestRemote = decryptConfigBundle(await fsp.readFile(remoteProfileFile), passphrase);
          if (latestRemote.profile) {
            config.profile = mergeProfileConfigs(config.profile, latestRemote.profile, { preferLocalOnTie: true });
            await saveProfileConfig(config.profile, { preserveUpdatedAt: true });
          }
        } catch {
          // ignore
        }
      }
      committedFiles = await writeAndCommit();
      if (committedFiles.length > 0) {
        await runGit(repoDir, ['push', '-u', 'origin', 'HEAD:main'], gitBin);
      }
    }
  }

  config.machine.lastSyncedProfileHash = computeProfileHashForSync(config.profile);
  config.machine.lastSyncedMachineHash = machineHash;
  await saveMachineConfig(config.machine);

  return {
    action: 'pushed',
    committedFiles,
    discoveredFleetStatuses: [],
    message: options?.skipNetworkPush
      ? `Encrypted and committed ${committedFiles.length} file(s) locally (offline push deferred).`
      : `Encrypted and pushed ${committedFiles.length} file(s) to private config repo.`,
  };
}

export async function pullConfigFromPrivateGitRepo(
  config: AppConfig,
  passphrase: string,
  options?: { applyFleetProfile?: boolean; repoDirOverride?: string; skipNetworkPull?: boolean }
): Promise<GitConfigSyncResult> {
  if (!config.profile.configSync.gitRepo.enabled || !config.machine.configGitRemoteUrl.trim()) {
    return {
      action: 'disabled',
      committedFiles: [],
      discoveredFleetStatuses: [],
      message: 'Private Config Git Repo sync is disabled.',
    };
  }

  const dirs = resolveAppDirectories(config.machine.stagingPath);
  await ensureAppDirectories(dirs);
  const repoDir = options?.repoDirOverride ?? dirs.configRepoDir;
  const gitBin = config.machine.gitPath || 'git';

  if (!options?.skipNetworkPull) {
    await ensureConfigGitRepoCloned(config.machine.configGitRemoteUrl.trim(), repoDir, gitBin);
    await runGit(repoDir, ['fetch', 'origin', 'main'], gitBin).catch(() => {});
    const hasRemoteMain = await runGit(repoDir, ['rev-parse', '--verify', 'origin/main'], gitBin)
      .then(() => true)
      .catch(() => false);
    if (hasRemoteMain) {
      await runGit(repoDir, ['checkout', '-B', 'main', 'origin/main'], gitBin).catch(() => {});
    }
  }

  let pulledProfileUpdated = false;
  const profileFile = path.join(repoDir, 'config', 'fleet-profile.bbcfg');
  if (options?.applyFleetProfile && fs.existsSync(profileFile)) {
    const bundle = decryptConfigBundle(await fsp.readFile(profileFile), passphrase);
    if (bundle.profile) {
      const localHashBefore = computeProfileHashForSync(config.profile);
      const merged = mergeProfileConfigs(config.profile, bundle.profile);
      const mergedHash = computeProfileHashForSync(merged);
      if (mergedHash !== localHashBefore) {
        await saveProfileConfig(merged, { preserveUpdatedAt: true });
        config.profile = merged;
        config.machine.lastSyncedProfileHash = mergedHash;
        await saveMachineConfig(config.machine);
        pulledProfileUpdated = true;
      }
    }
  }

  const discoveredFleetStatuses: FleetMachineStatus[] = [];
  const fleetDir = path.join(repoDir, 'fleet');
  if (fs.existsSync(fleetDir)) {
    for (const entry of await fsp.readdir(fleetDir)) {
      const full = path.join(fleetDir, entry);
      try {
        if (entry.endsWith('.status.bbcfg')) {
          const bundle = decryptConfigBundle(await fsp.readFile(full), passphrase);
          if (bundle.fleetStatus) {
            discoveredFleetStatuses.push({ ...bundle.fleetStatus, discoveredVia: 'Private Config Git Repo (Encrypted)' });
          }
        } else if (entry.endsWith('.status.json')) {
          const parsed = JSON.parse(await fsp.readFile(full, 'utf8')) as FleetMachineStatus;
          discoveredFleetStatuses.push({ ...parsed, discoveredVia: 'Private Config Git Repo' });
        }
      } catch {
        // Ignore entries encrypted with a different passphrase or corrupted
      }
    }
  }

  return {
    action: 'pulled',
    committedFiles: [],
    pulledProfileUpdated,
    discoveredFleetStatuses,
    message: `Pulled private config repo (${discoveredFleetStatuses.length} fleet status record(s)).`,
  };
}
