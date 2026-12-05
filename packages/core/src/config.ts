import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import { sha256Buffer } from './crypto.js';
import {
  ensureAppDirectories,
  getPlatformOS,
  resolveAppDirectories,
  sanitizeSlug,
  writeFileAtomic,
} from './paths.js';
import type { AppConfig, MachineConfig, ProfileConfig } from './types.js';
import { validateFileSelection } from './source-selection.js';
import { validateRetentionPolicy } from './retention.js';

export const DEFAULT_EXCLUDE_DIRS: string[] = [
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.parcel-cache',
  'dist',
  'build',
  'target',
  '.gradle',
  '.vs',
  'coverage',
  'htmlcov',
  'bin',
  'obj',
  '.eggs',
  '.svelte-kit',
  '.angular',
  'DerivedData',
  '.terraform',
];

export const DEFAULT_EXCLUDE_FILES: string[] = [
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '*.pyc',
  '*.pyo',
];

export function createDefaultProfileConfig(): ProfileConfig {
  return {
    schemaVersion: 2,
    defaultFormat: 'tar-zst-bbx',
    compressionLevel: 5,
    verificationMode: 'balanced',
    fullVerifyIntervalDays: 7,
    skipIfUnchanged: true,
    requireGitFsck: true,
    failOnUnreadable: true,
    liveChangePolicy: 'ask-approval',
    maxLiveChangedFiles: 25,
    gitLockWaitSeconds: 60,
    gitLockBehavior: 'retry-then-warn',
    staleAfterHours: 36,
    externalDriveStaleDays: 14,
    cpuPriority: 'below-normal',
    maxThreads: Math.max(1, Math.min(4, os.cpus().length)),
    toolSecurity: {
      allowRclone: false,
      allowRestic: false,
      rcloneReadOnlyPullOnly: true,
    },
    notifications: {
      toastOnStart: false,
      desktopNoteOnWarning: true,
      toastOnSuccess: true,
      toastOnWarning: true,
      toastOnFailure: true,
      desktopNoteOnFailure: true,
      desktopNoteOnOverdue: true,
    },
    defaultExcludeDirectories: [...DEFAULT_EXCLUDE_DIRS],
    defaultExcludeFileNames: [...DEFAULT_EXCLUDE_FILES],
    sourceGroups: [
      {
        id: 'git-projects',
        name: 'Git Projects',
        description: 'Primary local Git repositories',
        enabled: true,
        format: 'tar-zst-bbx',
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: [],
      },
    ],
    destinations: [],
    schedules: [
      {
        id: 'sched-nightly',
        name: 'Nightly Encrypted Backup',
        enabled: true,
        cadence: 'daily',
        time: '01:30',
        catchUpOnLogon: true,
        catchUpOnUnlock: true,
        skipIfAlreadyBackedUpToday: true,
        sourceGroupIds: ['git-projects'],
        maxRuntimeHours: 6,
      },
    ],
    configSync: {
      syncToDestinations: true,
      keepRevisions: 5,
      gitRepo: {
        enabled: false,
        encryptFleetStatus: true,
        autoPushOnConfigChange: true,
        autoPushAfterBackup: true,
        autoPullOnStart: true,
      },
    },
    cloudPullJobs: [],
    externalDrives: [],
  };
}

export function createDefaultMachineConfig(): MachineConfig {
  const platform = getPlatformOS();
  const host = sanitizeSlug(os.hostname() || 'workstation', 'workstation', 32);

  return {
    schemaVersion: 2,
    machineId: crypto.randomUUID(),
    machineName: host,
    os: platform,
    stagingPath: '',
    outboxMaxGb: 10,
    sevenZipPath: '',
    gitPath: '',
    rclonePath: '',
    resticPath: '',
    sourceBindings: {
      'git-projects': [],
    },
    destinationBindings: {},
    configGitRemoteUrl: '',
  };
}

function stableSortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSortJson);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = stableSortJson((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(stableSortJson(value));
}

export function computeConfigHash(value: unknown): string {
  return sha256Buffer(canonicalJson(value));
}

export function computeProfileHashForSync(profile: ProfileConfig): string {
  const { updatedAt: _u, ...rest } = profile;
  return computeConfigHash(rest);
}

export function computeMachineHashForSync(machine: MachineConfig): string {
  const { lastSyncedProfileHash: _p, lastSyncedMachineHash: _m, ...rest } = machine;
  return computeConfigHash(rest);
}

export async function loadAppConfig(): Promise<AppConfig> {
  const dirs = resolveAppDirectories();
  await ensureAppDirectories(dirs);

  let profile: ProfileConfig;
  if (fs.existsSync(dirs.profilePath)) {
    const defaults = createDefaultProfileConfig();
    const raw = JSON.parse(await fsp.readFile(dirs.profilePath, 'utf8')) as Partial<ProfileConfig>;
    profile = {
      ...defaults,
      ...raw,
      toolSecurity: {
        ...defaults.toolSecurity,
        ...(raw.toolSecurity ?? {}),
      },
      notifications: {
        ...defaults.notifications,
        ...(raw.notifications ?? {}),
      },
      configSync: {
        ...defaults.configSync,
        ...(raw.configSync ?? {}),
        gitRepo: {
          ...defaults.configSync.gitRepo,
          ...(raw.configSync?.gitRepo ?? {}),
        },
      },
      deletedIds: raw.deletedIds ?? {},
    };
  } else {
    profile = createDefaultProfileConfig();
    await writeFileAtomic(dirs.profilePath, `${JSON.stringify(profile, null, 2)}\n`, 0o600);
  }

  let machine: MachineConfig;
  if (fs.existsSync(dirs.machinePath)) {
    const raw = JSON.parse(await fsp.readFile(dirs.machinePath, 'utf8')) as Partial<MachineConfig>;
    machine = {
      ...createDefaultMachineConfig(),
      ...raw,
      sourceBindings: raw.sourceBindings ?? createDefaultMachineConfig().sourceBindings,
      destinationBindings: raw.destinationBindings ?? {},
    };
  } else {
    machine = createDefaultMachineConfig();
    await writeFileAtomic(dirs.machinePath, `${JSON.stringify(machine, null, 2)}\n`, 0o600);
  }

  return { profile, machine };
}

function stampChangedItems<T extends { id?: string; driveId?: string; updatedAt?: string }>(
  nextItems: T[],
  prevItems: T[] | undefined,
  nowIso: string
): T[] {
  const prevByKey = new Map<string, T>();
  for (const item of prevItems ?? []) {
    const key = item.id ?? item.driveId;
    if (key) prevByKey.set(key, item);
  }
  return nextItems.map((item) => {
    const key = item.id ?? item.driveId;
    const prev = key ? prevByKey.get(key) : undefined;
    if (!prev) {
      return item.updatedAt ? item : { ...item, updatedAt: nowIso };
    }
    const { updatedAt: _n, ...nextRest } = item;
    const { updatedAt: _p, ...prevRest } = prev;
    if (canonicalJson(nextRest) !== canonicalJson(prevRest)) {
      return { ...item, updatedAt: nowIso };
    }
    return item;
  });
}

export async function saveProfileConfig(
  profile: ProfileConfig,
  options?: { preserveUpdatedAt?: boolean }
): Promise<ProfileConfig> {
  const dirs = resolveAppDirectories();
  await ensureAppDirectories(dirs);
  const nowIso = new Date().toISOString();
  let prev: ProfileConfig | undefined;
  if (!options?.preserveUpdatedAt && fs.existsSync(dirs.profilePath)) {
    try {
      prev = JSON.parse(await fsp.readFile(dirs.profilePath, 'utf8')) as ProfileConfig;
    } catch {
      prev = undefined;
    }
  }
  const toSave: ProfileConfig = options?.preserveUpdatedAt
    ? { ...profile, updatedAt: profile.updatedAt ?? nowIso }
    : {
        ...profile,
        updatedAt: nowIso,
        sourceGroups: stampChangedItems(profile.sourceGroups, prev?.sourceGroups, nowIso),
        destinations: stampChangedItems(profile.destinations, prev?.destinations, nowIso),
        schedules: stampChangedItems(profile.schedules, prev?.schedules, nowIso),
        cloudPullJobs: stampChangedItems(profile.cloudPullJobs, prev?.cloudPullJobs, nowIso),
      };
  await writeFileAtomic(dirs.profilePath, `${JSON.stringify(toSave, null, 2)}\n`, 0o600);
  return toSave;
}

export async function saveMachineConfig(machine: MachineConfig): Promise<void> {
  const dirs = resolveAppDirectories(machine.stagingPath);
  await ensureAppDirectories(dirs);
  await writeFileAtomic(dirs.machinePath, `${JSON.stringify(machine, null, 2)}\n`, 0o600);
}

export async function saveAppConfig(config: AppConfig): Promise<AppConfig> {
  const savedProfile = await saveProfileConfig(config.profile);
  await saveMachineConfig(config.machine);
  return { profile: savedProfile, machine: config.machine };
}

export function validateAppConfig(config: AppConfig): string[] {
  const issues: string[] = [];
  if (!config.machine.machineName.trim()) {
    issues.push('Machine name must not be empty.');
  }
  if (config.profile.compressionLevel < 0 || config.profile.compressionLevel > 9) {
    issues.push('compressionLevel must be between 0 and 9.');
  }
  if (!Number.isFinite(config.profile.maxLiveChangedFiles) || config.profile.maxLiveChangedFiles < 0 || config.profile.maxLiveChangedFiles > 5000) {
    issues.push('maxLiveChangedFiles must be between 0 and 5000.');
  }
  for (const sched of config.profile.schedules) {
    issues.push(...validateFileSelection(sched.fileSelectionOverride, sched.excludeDirectoriesOverride, sched.excludeFileNamesOverride, true));
    issues.push(...validateRetentionPolicy(sched.retentionOverride, `Schedule "${sched.name}"`));
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(sched.time)) {
      issues.push(`Schedule "${sched.name}" has invalid HH:MM time "${sched.time}".`);
    }
  }
  for (const group of config.profile.sourceGroups) {
    issues.push(...validateFileSelection(group.fileSelection, group.excludeDirectories, group.excludeFileNames));
    issues.push(...validateRetentionPolicy(group.retentionOverride, `Source group "${group.name}"`));
  }
  for (const dest of config.profile.destinations) {
    issues.push(...validateRetentionPolicy(dest.retention, `Destination "${dest.name}"`));
    if (
      dest.formatOverride === 'restic' &&
      ['google-drive', 'onedrive-personal', 'onedrive-business', 'icloud', 'nordlocker', 'dropbox'].includes(dest.type)
    ) {
      issues.push(
        `Destination "${dest.name}" (${dest.type}) cannot use mutable "restic" format inside a desktop cloud sync folder.`
      );
    }
  }
  return issues;
}
