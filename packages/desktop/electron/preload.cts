import { contextBridge, ipcRenderer } from 'electron';

const api = {
  getBootstrap: () => ipcRenderer.invoke('bb:get-bootstrap'),
  saveConfig: (config: unknown) => ipcRenderer.invoke('bb:save-config', config),
  runBackup: (opts?: {
    sourceGroupIds?: string[];
    force?: boolean;
    dryRun?: boolean;
    previewSchedule?: unknown;
    formatOverride?: string;
    backupModeOverride?: 'full' | 'differential';
    destinationIdsOverride?: string[];
  }) => ipcRenderer.invoke('bb:run-backup', opts ?? {}),
  detectDestinations: () => ipcRenderer.invoke('bb:detect-destinations'),
  registerDrive: (mountPoint: string, friendlyName: string) =>
    ipcRenderer.invoke('bb:register-drive', { mountPoint, friendlyName }),
  scanReposHealth: (runFsck = false) => ipcRenderer.invoke('bb:scan-repos-health', runFsck),
  listSubfolders: (rootDir: string) => ipcRenderer.invoke('bb:list-subfolders', rootDir),
  pickDirectory: (title?: string) => ipcRenderer.invoke('bb:pick-directory', title),
  pickFile: (title?: string) => ipcRenderer.invoke('bb:pick-file', title),
  setPassphrase: (passphrase: string) => ipcRenderer.invoke('bb:set-passphrase', passphrase),
  evaluatePassphrase: (passphrase: string) => ipcRenderer.invoke('bb:evaluate-passphrase', passphrase),
  generateRecoveryKit: () => ipcRenderer.invoke('bb:generate-recovery-kit'),
  verifyArchive: (archivePath: string) => ipcRenderer.invoke('bb:verify-archive', archivePath),
  listArchiveContents: (archivePath: string) => ipcRenderer.invoke('bb:list-archive-contents', archivePath),
  restoreArchive: (payload: {
    archivePath: string;
    destinationDir: string;
    onlyPrefix?: string;
    forceNonEmpty?: boolean;
  }) => ipcRenderer.invoke('bb:restore-archive', payload),
  software: (updates: boolean) => ipcRenderer.invoke('bb:software', updates),
  updateSoftware: (id: string, mode: 'install' | 'update') =>
    ipcRenderer.invoke('bb:software-update', { id, mode }),
  openSoftwareDownload: (id: string) => ipcRenderer.invoke('bb:software-download', id),
  openExternal: (id: 'buyMeACoffee') => ipcRenderer.invoke('bb:open-external', id),
  startup: (enabled?: boolean) => ipcRenderer.invoke('bb:startup', enabled),
  testToast: () => ipcRenderer.invoke('bb:test-toast'),
  syncSchedules: (schedules?: unknown) => ipcRenderer.invoke('bb:sync-schedules', schedules),
  inspectSchedules: () => ipcRenderer.invoke('bb:inspect-schedules'),
  testSchedule: (scheduleId: string) => ipcRenderer.invoke('bb:test-schedule', scheduleId),
  removeLegacySchedules: () => ipcRenderer.invoke('bb:remove-legacy-schedules'),
  configGitSync: (direction: 'push' | 'pull', applyProfile = false) =>
    ipcRenderer.invoke('bb:config-git-sync', direction, applyProfile),
  listVaultRevisions: (dirPath: string) => ipcRenderer.invoke('bb:list-vault-revisions', dirPath),
  restoreVaultConfig: (filePath: string, applyToDisk = true) =>
    ipcRenderer.invoke('bb:restore-vault-config', { filePath, applyToDisk }),
  cloudPullRemotes: () => ipcRenderer.invoke('bb:cloud-pull-remotes'),
  cloudPullRun: (jobId: string, dryRun = false) => ipcRenderer.invoke('bb:cloud-pull-run', { jobId, dryRun }),
  rcloneAudit: () => ipcRenderer.invoke('bb:rclone-audit'),
  listPendingDeliveries: () => ipcRenderer.invoke('bb:pending-deliveries'),
  resumePendingDelivery: (checkpointId?: string) => ipcRenderer.invoke('bb:resume-pending-delivery', checkpointId),
  discardPendingDelivery: (checkpointId: string) => ipcRenderer.invoke('bb:discard-pending-delivery', checkpointId),
  inspectStaging: (measureSizes = false) => ipcRenderer.invoke('bb:inspect-staging', measureSizes),
  clearStaging: (targetPath: string) => ipcRenderer.invoke('bb:clear-staging', targetPath),
  clearAllStaging: () => ipcRenderer.invoke('bb:clear-all-staging'),
  approvePending: (approvalId: string) => ipcRenderer.invoke('bb:approve-pending', approvalId),
  discardPending: (approvalId: string, clearStaging = true) =>
    ipcRenderer.invoke('bb:discard-pending', { approvalId, clearStaging }),
  reconcileBackups: (purge = false) => ipcRenderer.invoke('bb:reconcile-backups', { purge }),
  purgeRemovedBackups: () => ipcRenderer.invoke('bb:purge-removed-backups'),
  deleteSnapshotRecord: (snapshotId: string) => ipcRenderer.invoke('bb:delete-snapshot-record', snapshotId),
  applyRetention: (destinationId: string, dryRun = false) =>
    ipcRenderer.invoke('bb:apply-retention', { destinationId, dryRun }),
  readLog: (logPath: string) => ipcRenderer.invoke('bb:read-log', logPath),
  listLogs: () => ipcRenderer.invoke('bb:list-logs'),
  readLogPage: (logPath: string, options?: { before?: number; after?: number; limit?: number }) => ipcRenderer.invoke('bb:read-log-page', logPath, options),
  openPath: (targetPath: string) => ipcRenderer.invoke('bb:open-path', targetPath),
  getWindowState: () => ipcRenderer.invoke('bb:window-get-state'),
  minimizeWindow: () => ipcRenderer.invoke('bb:window-minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('bb:window-toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('bb:window-close'),
  setWindowTheme: (theme: 'dark' | 'light') => ipcRenderer.invoke('bb:window-set-theme', theme),
  onWindowState: (cb: (state: unknown) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: unknown) => cb(state);
    ipcRenderer.on('bb:window-state', handler);
    return () => ipcRenderer.removeListener('bb:window-state', handler);
  },
  onLiveState: (cb: (state: unknown) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: unknown) => cb(state);
    ipcRenderer.on('bb:live-state', handler);
    return () => ipcRenderer.removeListener('bb:live-state', handler);
  },
  onToast: (cb: (toast: { title: string; body: string; severity: string; ts: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, toast: { title: string; body: string; severity: string; ts: string }) =>
      cb(toast);
    ipcRenderer.on('bb:toast', handler);
    return () => ipcRenderer.removeListener('bb:toast', handler);
  },
  onCatalogUpdated: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('bb:catalog-updated', handler);
    return () => ipcRenderer.removeListener('bb:catalog-updated', handler);
  },
  onDriveAttached: (cb: (drive: unknown) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, drive: unknown) => cb(drive);
    ipcRenderer.on('bb:drive-attached', handler);
    return () => ipcRenderer.removeListener('bb:drive-attached', handler);
  },
  onTriggerDryRun: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('bb:trigger-dry-run', handler);
    return () => ipcRenderer.removeListener('bb:trigger-dry-run', handler);
  },
};

contextBridge.exposeInMainWorld('backupsPro', api);
