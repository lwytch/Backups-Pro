import type {
  AppConfig, SoftwareId, SoftwareStatus, SoftwareUpdateResult, ScheduleConfig,
  AppDirectories,
  BackupExecutionResult,
  BackupRunRecord,
  CatalogReconcileResult,
  Compliance321Summary,
  DestinationRetentionApplyResult,
  DetectedDestination,
  ExternalDriveRegistryEntry,
  ExternalScheduleInfo,
  FleetMachineStatus,
  GitRepoHealth,
  LiveRunState,
  LogPage,
  LogPageOptions,
  PassphraseStatus,
  PassphraseStrength,
  PendingApprovalRecord,
  PendingDeliveryCheckpoint,
  RcloneAuditEntry,
  ResolvedExternalDrive,
  SnapshotRecord,
  StagingItemInfo,
  TarListItem,
} from '@backups-pro/core';

export interface BootstrapPayload {
  config: AppConfig;
  dirs: AppDirectories;
  passStatus: PassphraseStatus;
  liveState: LiveRunState;
  freeStagingBytes: number | null;
  snapshots: SnapshotRecord[];
  runs: BackupRunRecord[];
  compliance: Compliance321Summary;
  externalDrives: ResolvedExternalDrive[];
  fleet: FleetMachineStatus[];
  externalSchedules: ExternalScheduleInfo[];
  pendingDeliveries: PendingDeliveryCheckpoint[];
  pendingApprovals: PendingApprovalRecord[];
  stagingItems: StagingItemInfo[];
  rcloneAudit: RcloneAuditEntry[];
  recentLogs: Array<{ fileName: string; filePath: string; modifiedAt: string; sizeBytes: number }>;
  tools: {
    gitBin: string | null;
    sevenZipBin: string | null;
    resticBin: string | null;
    rcloneBin: string | null;
    nodeVersion: string;
    backupNodeVersion: string | null;
    software: SoftwareStatus[];
  };
}

export interface UiToast {
  id: string;
  title: string;
  body: string;
  severity: 'success' | 'warning' | 'error' | 'info';
  ts: string;
}

export interface WindowChromeState {
  isMaximized: boolean;
  isFullScreen: boolean;
  isFocused: boolean;
  platform: string;
}

export interface BackupsProApi {
  getBootstrap: () => Promise<BootstrapPayload>;
  saveConfig: (config: AppConfig) => Promise<{ ok: boolean; config?: AppConfig }>;
  runBackup: (opts?: {
    sourceGroupIds?: string[];
    force?: boolean;
    dryRun?: boolean;
    previewSchedule?: AppConfig['profile']['schedules'][number];
    formatOverride?: AppConfig['profile']['defaultFormat'];
    backupModeOverride?: 'full' | 'differential';
    destinationIdsOverride?: string[];
  }) => Promise<BackupExecutionResult>;
  detectDestinations: () => Promise<DetectedDestination[]>;
  registerDrive: (mountPoint: string, friendlyName: string) => Promise<ExternalDriveRegistryEntry>;
  scanReposHealth: (runFsck?: boolean) => Promise<{ gitFound: boolean; repos: GitRepoHealth[] }>;
  listSubfolders: (rootDir: string) => Promise<Array<{ name: string; fullPath: string }>>;
  pickDirectory: (title?: string) => Promise<string | null>;
  pickFile: (title?: string) => Promise<string | null>;
  setPassphrase: (passphrase: string) => Promise<PassphraseStatus>;
  evaluatePassphrase: (passphrase: string) => Promise<PassphraseStrength>;
  generateRecoveryKit: () => Promise<string>;
  verifyArchive: (archivePath: string) => Promise<{ verified: boolean; details: string; keyIdHex?: string }>;
  listArchiveContents: (archivePath: string) => Promise<TarListItem[]>;
  restoreArchive: (payload: {
    archivePath: string;
    destinationDir: string;
    onlyPrefix?: string;
    forceNonEmpty?: boolean;
  }) => Promise<{ destination: string; manifestChecked: boolean; gitReposChecked: number; warnings: string[] }>;
  software: (updates: boolean) => Promise<SoftwareStatus[]>;
  updateSoftware: (id: SoftwareId, mode: 'install' | 'update') => Promise<SoftwareUpdateResult>;
  openSoftwareDownload: (id: SoftwareId) => Promise<void>;
  openExternal: (id: 'buyMeACoffee') => Promise<void>;
  startup: (enabled?: boolean) => Promise<boolean>;
  testToast: () => Promise<{ ok: boolean }>;
  syncSchedules: (schedules?: ScheduleConfig[]) => Promise<{ synced: string[]; engine: string; notes: string[]; schedules: ScheduleConfig[] }>;
  inspectSchedules: () => Promise<ExternalScheduleInfo[]>;
  testSchedule: (scheduleId: string) => Promise<{ started: boolean; taskName: string }>;
  removeLegacySchedules: () => Promise<{ removed: string[] }>;
  configGitSync: (direction: 'push' | 'pull', applyProfile?: boolean) => Promise<{ action: string; message: string }>;
  listVaultRevisions: (dirPath: string) => Promise<Array<{ filePath: string; fileName: string; kind: string; modifiedAt: string; sizeBytes: number }>>;
  restoreVaultConfig: (filePath: string, applyToDisk?: boolean) => Promise<{ kind: string; machineName: string; savedAt: string }>;
  cloudPullRemotes: () => Promise<string[]>;
  cloudPullRun: (jobId: string, dryRun?: boolean) => Promise<{ success: boolean; targetPath?: string; error?: string; output: string; commandPreview?: string; blockedByPolicy?: boolean }>;
  rcloneAudit: () => Promise<RcloneAuditEntry[]>;
  listPendingDeliveries: () => Promise<PendingDeliveryCheckpoint[]>;
  resumePendingDelivery: (checkpointId?: string) => Promise<{ resumed: number; remaining: number; syncedDestinations: string[]; warnings: string[] }>;
  discardPendingDelivery: (checkpointId: string) => Promise<{ ok: boolean }>;
  inspectStaging: (measureSizes?: boolean) => Promise<StagingItemInfo[]>;
  clearStaging: (targetPath: string) => Promise<{ removedPath: string; kind: StagingItemInfo['kind'] }>;
  clearAllStaging: () => Promise<{ cleared: number; errors: string[] }>;
  approvePending: (approvalId: string) => Promise<{ ok: boolean; message: string; snapshot: SnapshotRecord; warnings: string[] }>;
  discardPending: (approvalId: string, clearStaging?: boolean) => Promise<{ ok: boolean; message: string }>;
  reconcileBackups: (purge?: boolean) => Promise<CatalogReconcileResult>;
  purgeRemovedBackups: () => Promise<{ deletedSnapshots: number }>;
  deleteSnapshotRecord: (snapshotId: string) => Promise<{ deleted: boolean }>;
  applyRetention: (destinationId: string, dryRun?: boolean) => Promise<DestinationRetentionApplyResult>;
  readLog: (logPath: string) => Promise<Array<{ ts: string; level: string; message: string }>>;
  listLogs: () => Promise<BootstrapPayload['recentLogs']>;
  readLogPage: (logPath: string, options?: LogPageOptions) => Promise<LogPage>;
  openPath: (targetPath: string) => Promise<void>;
  getWindowState: () => Promise<WindowChromeState>;
  minimizeWindow: () => Promise<void>;
  toggleMaximizeWindow: () => Promise<boolean>;
  closeWindow: () => Promise<void>;
  setWindowTheme: (theme: 'dark' | 'light') => Promise<void>;
  onWindowState: (cb: (state: WindowChromeState) => void) => () => void;
  onLiveState: (cb: (state: LiveRunState) => void) => () => void;
  onToast: (cb: (toast: { title: string; body: string; severity: string; ts: string }) => void) => () => void;
  onCatalogUpdated: (cb: () => void) => () => void;
  onDriveAttached: (cb: (drive: ResolvedExternalDrive) => void) => () => void;
  onTriggerDryRun: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    backupsPro?: BackupsProApi;
  }
}

export function formatBytesUi(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatBackupMethod(format?: string): string {
  switch (format) {
    case 'tar-zst-bbx':
      return 'Native AEAD (.tar.zst.bbx)';
    case '7z-bbx':
      return '7-Zip AEAD (.7z.bbx)';
    case '7z-aes256':
      return 'Classic 7-Zip AES-256 (.7z)';
    case 'plain-copy':
      return 'Plain File Copy (Unencrypted)';
    case 'restic':
      return 'Restic Encrypted Repo';
    case 'git-bundle-bbx':
      return 'Encrypted Git Bundle (.bundle.bbx)';
    default:
      return format || 'Unknown';
  }
}

export function formatTimeAgo(iso?: string): string {
  if (!iso) return 'Never';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'Just now';
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}
