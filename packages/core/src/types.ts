export type PlatformOS = 'windows' | 'linux' | 'darwin';

export type BackupFormat =
  | 'tar-zst-bbx'
  | '7z-bbx'
  | '7z-aes256'
  | 'restic'
  | 'plain-copy'
  | 'encrypted-mirror'
  | 'git-bundle-bbx';

export type BackupMode = 'full' | 'differential';
export type FileSelectionMode = 'all' | 'development' | 'custom';

export type VerificationMode = 'balanced' | 'paranoid';

export type GitLockBehavior = 'retry-then-fail' | 'retry-then-warn' | 'retry-then-skip';

export type DestinationType =
  | 'google-drive'
  | 'onedrive-personal'
  | 'onedrive-business'
  | 'icloud'
  | 'nordlocker'
  | 'dropbox'
  | 'external-drive'
  | 'local-folder'
  | 'nas';

export type RetentionPolicy =
  | {
      mode: 'count';
      keepCount: number;
      maxTotalGb?: number;
    }
  | {
      mode: 'gfs';
      daily: number;
      weekly: number;
      monthly: number;
      maxTotalGb?: number;
    }
  | {
      mode: 'days';
      maxAgeDays: number;
      maxTotalGb?: number;
    }
  | {
      mode: 'forever';
      maxTotalGb?: number;
    };

export interface NotificationSettings {
  toastOnStart?: boolean;
  desktopNoteOnWarning?: boolean;
  toastOnSuccess: boolean;
  toastOnWarning: boolean;
  toastOnFailure: boolean;
  desktopNoteOnFailure: boolean;
  desktopNoteOnOverdue: boolean;
}

export interface SourceGroupConfig {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  format: BackupFormat;
  backupMode?: BackupMode;
  fullBackupIntervalDays?: number;
  backupPreset?: 'inherit' | 'fast' | 'balanced' | 'thorough';
  includeGitHealth: boolean;
  fileSelection?: FileSelectionMode;
  useDefaultExcludes?: boolean; // Unset uses the effective format default; plain copies include all files.
  excludeDirectories: string[];
  excludeFileNames: string[];
  destinationIds: string[];
  retentionOverride?: RetentionPolicy;
  includeGitBundleSupplement?: boolean;
  updatedAt?: string;
}

export interface DestinationConfig {
  id: string;
  name: string;
  type: DestinationType;
  enabled: boolean;
  required: boolean;
  subpath: string;
  retention: RetentionPolicy;
  splitVolumeMb: number;
  encryptionOverride: 'inherit' | 'force-on';
  driveId?: string;
  accountHint?: string;
  autoCatchUpOnAttach?: boolean;
  formatOverride?: BackupFormat;
  updatedAt?: string;
}

export type ScheduleBackupStrategy = 'inherit' | 'full' | 'differential' | 'weekly-full-daily-diff';

export interface ScheduleConfig {
  id: string;
  name: string;
  enabled: boolean;
  cadence: 'daily' | 'weekly';
  time: string; // HH:MM 24h
  dayOfWeek?: number; // 0 (Sun) - 6 (Sat) for weekly
  fullBackupDayOfWeek?: number; // 0 (Sun) - 6 (Sat) for weekly-full-daily-diff
  catchUpOnLogon: boolean;
  catchUpOnUnlock: boolean;
  skipIfAlreadyBackedUpToday: boolean;
  sourceGroupIds: string[];
  formatOverride?: BackupFormat | 'inherit';
  backupModeOverride?: ScheduleBackupStrategy;
  destinationIdsOverride?: string[];
  retentionOverride?: RetentionPolicy;
  fileSelectionOverride?: FileSelectionMode | 'inherit';
  excludeDirectoriesOverride?: string[];
  excludeFileNamesOverride?: string[];
  maxRuntimeHours: number;
  updatedAt?: string;
}

export interface ConfigGitSyncSettings {
  enabled: boolean;
  encryptFleetStatus: boolean;
  autoPushOnConfigChange: boolean;
  autoPushAfterBackup: boolean;
  autoPullOnStart: boolean;
}

export interface ConfigSyncSettings {
  syncToDestinations: boolean;
  keepRevisions: number;
  gitRepo: ConfigGitSyncSettings;
}

export type CloudPullProvider =
  | 'google-drive'
  | 'onedrive-personal'
  | 'onedrive-business'
  | 'dropbox'
  | 'icloud'
  | 'nordlocker';

export interface ToolSecurityConfig {
  allowRclone: boolean;
  allowRestic: boolean;
  rcloneReadOnlyPullOnly: boolean;
}

export interface RcloneAuditEntry {
  ts: string;
  jobId: string;
  jobName: string;
  provider: CloudPullProvider;
  direction: 'cloud-to-local-pull';
  dryRun: boolean;
  command: string;
  args: string[];
  sourceSpec: string;
  targetPath: string;
  status: 'started' | 'succeeded' | 'failed' | 'blocked';
  durationMs?: number;
  summary?: string;
  error?: string;
}

export interface CloudPullJobConfig {
  id: string;
  name: string;
  enabled: boolean;
  provider: CloudPullProvider;
  rcloneRemote: string; // e.g. "gdrive:" or "onedrive-biz:"
  remoteSubpath: string;
  targetDestinationId: string; // external-drive or local-folder
  targetSubfolder: string; // under Backup-Bridge/Cloud-Pull/
  versionDeletedFiles: boolean; // --backup-dir
  encryptAtRest: boolean;
  bandwidthLimit?: string; // e.g. "10M"
  localSourceOverride?: string; // for NordLocker unlocked local pull on Windows
  updatedAt?: string;
}

export interface ExternalDriveRegistryEntry {
  driveId: string;
  friendlyName: string;
  volumeSerial?: string;
  volumeGuid?: string;
  filesystem?: string;
  sizeBytes?: number;
  freeBytes?: number;
  lastMountPoint?: string;
  lastSeenAt?: string;
  registeredAt: string;
  lastBackupAt?: string;
  snapshotCount?: number;
}

export type LiveChangePolicy = 'ask-approval' | 'reconcile' | 'strict';

export interface ProfileConfig {
  schemaVersion: number;
  updatedAt?: string;
  deletedIds?: Record<string, string>;
  defaultFormat: BackupFormat;
  compressionLevel: number;
  verificationMode: VerificationMode;
  fullVerifyIntervalDays: number;
  skipIfUnchanged: boolean;
  requireGitFsck: boolean;
  failOnUnreadable: boolean;
  liveChangePolicy: LiveChangePolicy;
  maxLiveChangedFiles: number;
  gitLockWaitSeconds: number;
  gitLockBehavior: GitLockBehavior;
  staleAfterHours: number;
  externalDriveStaleDays: number;
  cpuPriority: 'normal' | 'below-normal';
  maxThreads: number;
  toolSecurity: ToolSecurityConfig;
  notifications: NotificationSettings;
  defaultExcludeDirectories: string[];
  defaultExcludeFileNames: string[];
  sourceGroups: SourceGroupConfig[];
  destinations: DestinationConfig[];
  schedules: ScheduleConfig[];
  configSync: ConfigSyncSettings;
  cloudPullJobs: CloudPullJobConfig[];
  externalDrives: ExternalDriveRegistryEntry[];
}

export interface MachineConfig {
  schemaVersion: number;
  machineId: string;
  machineName: string;
  os: PlatformOS;
  stagingPath: string;
  outboxMaxGb: number;
  sevenZipPath: string;
  gitPath: string;
  rclonePath: string;
  resticPath: string;
  sourceBindings: Record<string, string[]>; // sourceGroupId -> local paths
  destinationBindings: Record<string, string>; // destinationId -> root path
  configGitRemoteUrl: string;
  lastSyncedProfileHash?: string;
  lastSyncedMachineHash?: string;
}

export interface AppConfig {
  profile: ProfileConfig;
  machine: MachineConfig;
}

export interface SafeManifest {
  schemaVersion: 2;
  createdAt: string;
  machineId: string;
  machineName: string;
  os: PlatformOS;
  originVolumeId: string;
  sourceGroupId: string;
  sourceGroupName: string;
  archiveFile: string;
  splitParts: string[];
  archiveBytes: number;
  archiveSha256: string;
  format: BackupFormat;
  backupMode?: BackupMode;
  baseSnapshotId?: string;
  baseArchiveFile?: string;
  changedFileCount?: number;
  deletedFileCount?: number;
  encryption: string;
  keyId: string;
  fileCount: number;
  directoryCount: number;
  symlinkCount: number;
  totalBytes: number;
  contentSha256: string;
  fileSha256: string[];
  gitRepoCount: number;
  gitFsck: 'passed' | 'source-already-damaged' | 'skipped';
  unreadableCount: number;
  verification: 'passed-full' | 'passed-stream';
}

export type RunTrigger = 'manual-gui' | 'manual-cli' | 'scheduled-os' | 'catchup-logon' | 'catchup-unlock' | 'usb-attach' | 'tray-watchdog';

export type RunStatus = 'running' | 'success' | 'warning' | 'partial' | 'failed' | 'unchanged';

export interface DestinationCopyRecord {
  id: string;
  snapshotId: string;
  destinationId: string;
  destinationName: string;
  destinationType: DestinationType;
  driveId?: string;
  mountPath?: string;
  relativePath: string;
  status: 'synced' | 'offline-pending' | 'queued-outbox' | 'failed' | 'pruned' | 'removed';
  verifiedSha256?: string;
  errorMessage?: string;
  updatedAt: string;
}

/** Local-only scan coverage. Relative source paths must never enter public manifests. */
export interface BackupCoverage {
  scannedAt: string;
  useDefaultExcludes: boolean;
  excludeDirectories: string[];
  excludeFileNames: string[];
  sourceFileCount: number;
  sourceDirectoryCount: number;
  sourceSymlinkCount: number;
  sourceBytes: number;
  excludedDirectoryCount: number;
  excludedFileCount: number;
  excludedDirectorySamples: string[];
  excludedFileSamples: string[];
  unreadableCount: number;
}

export interface SnapshotRecord {
  coverage?: BackupCoverage;
  id: string;
  runId: string;
  createdAt: string;
  machineId: string;
  machineName: string;
  os: PlatformOS;
  originVolumeId: string;
  originVolumeLabel?: string;
  originPaths: string[]; // local-only (never exported in plaintext)
  sourceGroupId: string;
  sourceGroupName: string;
  format: BackupFormat;
  backupMode?: BackupMode;
  baseSnapshotId?: string;
  baseArchiveFile?: string;
  changedFileCount?: number;
  deletedFileCount?: number;
  encryption: string;
  keyId: string;
  archiveFile: string;
  splitParts: string[];
  archiveBytes: number;
  archiveSha256: string;
  contentSha256: string;
  fileCount: number;
  directoryCount: number;
  symlinkCount: number;
  totalBytes: number;
  gitRepoCount: number;
  gitFsck: 'passed' | 'source-already-damaged' | 'skipped';
  verification: 'passed-full' | 'passed-stream' | 'restic-metadata';
  status: RunStatus;
  copies: DestinationCopyRecord[];
}

export interface BackupRunRecord {
  scheduleId?: string;
  id: string;
  startedAt: string;
  finishedAt?: string;
  trigger: RunTrigger;
  status: RunStatus;
  machineId: string;
  machineName: string;
  sourceGroupIds: string[];
  summary: string;
  warnings: string[];
  error?: string;
  logFile?: string;
}

export interface LiveRunState {
  scheduleId?: string;
  interrupted?: boolean;
  active: boolean;
  logFile?: string;
  runId?: string;
  pid?: number;
  startedAt?: string;
  trigger?: RunTrigger;
  stage: 'idle' | 'preflight' | 'scanning' | 'git-check' | 'archiving' | 'encrypting' | 'verifying' | 'distributing' | 'config-sync' | 'done' | 'error';
  sourceGroupName?: string;
  percent: number;
  message: string;
  updatedAt: string;
  warnings: string[];
}

export interface GitRepoHealth {
  repoPath: string;
  repoName: string;
  isWorktree: boolean;
  isBare: boolean;
  branch: string;
  dirtyCount: number;
  untrackedCount: number;
  unpushedCount: number;
  remoteUrl?: string;
  activeLocks: string[];
  inProgressOps: string[];
  fsckStatus?: 'ok' | 'damaged' | 'empty' | 'unchecked';
  ideOpenHints: string[];
}

export interface DetectedDestination {
  type: DestinationType;
  suggestedName: string;
  rootPath: string;
  available: boolean;
  locked?: boolean;
  accountHint?: string;
  driveInfo?: ExternalDriveRegistryEntry;
  notes?: string;
}

export interface ExternalScheduleInfo {
  id: string;
  os: PlatformOS;
  engine: 'windows-task-scheduler' | 'systemd-user' | 'cron';
  taskName: string;
  isManagedByBackupBridge: boolean;
  isLegacyTask: boolean;
  enabled: boolean;
  state: string;
  nextRunAt?: string;
  lastRunAt?: string;
  lastResult?: string;
  lastResultLabel?: string;
  triggerSummary?: string;
  silentBackground?: boolean;
  commandLine?: string;
  healthy: boolean;
  issues: string[];
}

export interface FleetScheduleSummary {
  id: string;
  name: string;
  enabled: boolean;
  registered: boolean;
  engine?: ExternalScheduleInfo['engine'];
  state: string;
  nextRunAt?: string;
  lastRunAt?: string;
  lastResult?: string;
  lastRunStatus?: RunStatus;
  lastRunSummary?: string;
  healthy: boolean;
  issues: string[];
}

export interface PendingDeliveryCheckpoint {
  id: string;
  snapshotId: string;
  runId: string;
  createdAt: string;
  sourceGroupId: string;
  sourceGroupName: string;
  archiveFiles: string[];
  manifestFile: string;
  pendingDestinationIds: string[];
  completedDestinationIds: string[];
  snapshot: SnapshotRecord;
}

export interface LiveChangedFileDetail {
  relPath: string;
  absPath: string;
  scanSha256: string;
  copiedSha256: string;
  liveSha256: string;
}

export interface PendingApprovalRecord {
  id: string;
  createdAt: string;
  kind: 'plain-copy' | 'encrypted-archive';
  runId: string;
  sourceGroupId: string;
  sourceGroupName: string;
  destinationId?: string;
  destinationName: string;
  resumeDir?: string;
  targetDir?: string;
  folderName?: string;
  stagedArchiveDir?: string;
  archiveFiles?: string[];
  manifestFile?: string;
  destinationIds?: string[];
  totalFiles: number;
  totalBytes: number;
  skippedSymlinkCount: number;
  skippedSymlinkSamples?: string[];
  reason: string;
  liveChangedFiles: LiveChangedFileDetail[];
  snapshot: SnapshotRecord;
}

export interface StagingItemInfo {
  id: string;
  kind: 'local-staging' | 'destination-resume' | 'pending-delivery' | 'pending-approval';
  label: string;
  path: string;
  destinationName?: string;
  modifiedAt: string;
  sizeBytes?: number;
  fileCount?: number;
  note?: string;
}

export interface FleetMachineStatus {
  schemaVersion: 2;
  machineId: string;
  machineName: string;
  os: PlatformOS;
  updatedAt: string;
  lastRunStatus: RunStatus;
  lastRunSummary?: string;
  lastSuccessfulBackupAt?: string;
  nextScheduledAt?: string;
  totalSnapshots: number;
  totalBackupBytes: number;
  keyId?: string;
  staleAfterHours: number;
  destinations: Array<{
    id: string;
    name: string;
    type: DestinationType;
    status: 'healthy' | 'offline' | 'warning' | 'error';
    lastSyncedAt?: string;
    snapshotCount: number;
  }>;
  schedules?: FleetScheduleSummary[];
  warnings: string[];
  discoveredVia?: string;
}

export interface GroupCompliance321Summary {
  sourceGroupId: string;
  sourceGroupName: string;
  enabled: boolean;
  compliant: boolean;
  totalCopies: number;
  mediaTypes: string[];
  hasOffsiteCopy: boolean;
  latestSnapshotAt?: string;
  latestBackupMode?: BackupMode;
  latestFormat?: BackupFormat;
  latestFileCount?: number;
  latestTotalBytes?: number;
  details: string;
}

export interface Compliance321Summary {
  compliant: boolean;
  totalCopies: number;
  mediaTypes: string[];
  hasOffsiteCopy: boolean;
  details: string;
  compliantGroupCount?: number;
  totalEnabledGroups?: number;
  groups?: GroupCompliance321Summary[];
}
