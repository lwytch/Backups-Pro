import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Archive,
  BookOpen,
  CalendarClock,
  Cloud,
  CloudDownload,
  Command,
  Download,
  FolderGit2,
  GitPullRequest,
  LayoutDashboard,
  Moon,
  RotateCcw,
  Settings,
  Sun,
  Terminal,
} from 'lucide-react';
import type { AppConfig, LiveRunState, SoftwareStatus } from '@backup-bridge/core';
import { BackupBridgeLogo } from './components/BrandLogos';
import { CommandPalette, type PaletteAction } from './components/CommandPalette';
import { LogDrawer } from './components/LogDrawer';
import { ToastContainer } from './components/ToastContainer';
import { SoftwareStatusPane } from './components/SoftwareStatusPane';
import { BackupsPage } from './pages/BackupsPage';
import { CloudPullPage } from './pages/CloudPullPage';
import { ConfigSyncPage } from './pages/ConfigSyncPage';
import { DashboardPage } from './pages/DashboardPage';
import { DestinationsPage } from './pages/DestinationsPage';
import { HelpPage } from './pages/HelpPage';
import { RestorePage } from './pages/RestorePage';
import { SetupPage } from './pages/SetupPage';
import { SoftwarePage } from './pages/SoftwarePage';
import { SchedulesPage } from './pages/SchedulesPage';
import { SourcesPage } from './pages/SourcesPage';
import type { BootstrapPayload, UiToast } from './types/bridge';

type TabId =
  | 'dashboard'
  | 'backups'
  | 'restore'
  | 'sources'
  | 'destinations'
  | 'cloud-pull'
  | 'schedules'
  | 'config-sync'
  | 'setup'
  | 'software'
  | 'help';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: 'backups', label: 'Backups', icon: <Archive className="h-4 w-4" /> },
  { id: 'restore', label: 'Restore', icon: <RotateCcw className="h-4 w-4" /> },
  { id: 'sources', label: 'Sources & Git', icon: <FolderGit2 className="h-4 w-4" /> },
  { id: 'destinations', label: 'Destinations', icon: <Cloud className="h-4 w-4" /> },
  { id: 'cloud-pull', label: 'Cloud Pull', icon: <CloudDownload className="h-4 w-4" /> },
  { id: 'schedules', label: 'Automatic jobs', icon: <CalendarClock className="h-4 w-4" /> },
  { id: 'config-sync', label: 'Config Sync', icon: <GitPullRequest className="h-4 w-4" /> },
  { id: 'setup', label: 'Setup', icon: <Settings className="h-4 w-4" /> },
  { id: 'software', label: 'Software & Security', icon: <Download className="h-4 w-4" /> },
  { id: 'help', label: 'Help & Guide', icon: <BookOpen className="h-4 w-4" /> },
];

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>('dashboard');
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<UiToast[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try { return localStorage.getItem('backup-bridge-theme') === 'light' ? 'light' : 'dark'; }
    catch { return 'dark'; }
  });
  const [restoreArchivePath, setRestoreArchivePath] = useState<string | undefined>(undefined);

  const pushToast = useCallback(
    (title: string, body: string, severity: UiToast['severity'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-4), { id, title, body, severity, ts: new Date().toISOString() }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 7000);
    },
    []
  );

  const refresh = useCallback(async () => {
    if (!window.backupBridge) {
      setError(
        'Backup Bridge is a local desktop application (not a browser website). Launch it with `npm start` or `npm run dev:desktop`, or open Backup Bridge from your Start menu / system tray.'
      );
      return;
    }
    try {
      const payload = await window.backupBridge.getBootstrap();
      setData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const html = document.documentElement;
    if (theme === 'light') {
      html.classList.add('light');
      html.classList.remove('dark');
    } else {
      html.classList.add('dark');
      html.classList.remove('light');
    }
    try { localStorage.setItem('backup-bridge-theme', theme); } catch { /* Storage may be unavailable. */ }
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!window.backupBridge) return;
    const u1 = window.backupBridge.onLiveState((state: LiveRunState) => {
      setData((prev) => (prev ? { ...prev, liveState: state } : prev));
    });
    const u2 = window.backupBridge.onToast((t) => {
      pushToast(t.title, t.body, (t.severity as UiToast['severity']) || 'info');
    });
    const u3 = window.backupBridge.onCatalogUpdated(() => {
      void refresh();
    });
    const u4 = window.backupBridge.onDriveAttached(() => {
      void refresh();
    });
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [pushToast, refresh]);

  const handleSaveConfig = useCallback(
    async (next: AppConfig) => {
      if (!window.backupBridge) return;
      try {
        const res = await window.backupBridge.saveConfig(next);
        const persisted = res?.config ?? next;
        setData((prev) => (prev ? { ...prev, config: persisted } : prev));
      } catch (err) {
        pushToast('Configuration Rejected', err instanceof Error ? err.message : String(err), 'error');
        throw err;
      }
    },
    [pushToast]
  );

  const handleRunBackup = useCallback(
    async (opts?: boolean | { sourceGroupIds?: string[]; force?: boolean; backupModeOverride?: 'full' | 'differential' }) => {
      if (!window.backupBridge) return;
      const runOpts = typeof opts === 'boolean' ? { force: opts } : (opts ?? {});
      try {
        await window.backupBridge.runBackup(runOpts);
        await refresh();
      } catch (err) {
        pushToast('Backup Failed', err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [pushToast, refresh]
  );

  const handleDryRun = useCallback(async () => {
    if (!window.backupBridge) return;
    try {
      const res = await window.backupBridge.runBackup({ dryRun: true });
      const totalFiles = (res.dryRunPreviews ?? []).reduce((s, p) => s + p.fileCount, 0);
      const totalRepos = (res.dryRunPreviews ?? []).reduce((s, p) => s + p.gitRepoCount, 0);
      const excludedDirs = (res.dryRunPreviews ?? []).reduce((s, p) => s + (p.excludedDirCount ?? 0), 0);
      const diffGroups = (res.dryRunPreviews ?? []).filter((p) => p.backupMode === 'differential');
      const diffNote =
        diffGroups.length > 0
          ? ` · Diff: ${diffGroups.reduce((s, p) => s + (p.diffChangedFiles ?? 0), 0).toLocaleString()} changed file(s)`
          : '';
      pushToast(
        'Dry Run Passed ✓',
        `Ready to snapshot ${totalFiles.toLocaleString()} file(s) across ${totalRepos} Git repo(s)${diffNote}${excludedDirs > 0 ? ` (${excludedDirs} rebuildable build/dep folders excluded)` : ''}.`,
        'success'
      );
      await refresh();
    } catch (err) {
      pushToast('Dry Run Failed', err instanceof Error ? err.message : String(err), 'error');
    }
  }, [pushToast, refresh]);

  useEffect(() => window.backupBridge?.onTriggerDryRun(() => void handleDryRun()), [handleDryRun]);

  const handleVerifyArchive = useCallback(
    async (archivePath: string) => {
      if (!window.backupBridge) return;
      try {
        const res = await window.backupBridge.verifyArchive(archivePath);
        pushToast('Cryptographic Verification Passed ✓', res.details, 'success');
      } catch (err) {
        pushToast('Verification Failed', err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [pushToast]
  );

  const resumePending = useCallback(async () => {
    if (!window.backupBridge) return;
    try {
      const result = await window.backupBridge.resumePendingDelivery();
      pushToast('Pending deliveries', `Resumed ${result.resumed}. Remaining: ${result.remaining}.`, result.warnings.length ? 'warning' : 'success');
      await refresh();
    } catch (error) {
      pushToast('Delivery failed', error instanceof Error ? error.message : String(error), 'error');
    }
  }, [pushToast, refresh]);

  const reconcileDrives = useCallback(async () => {
    if (!window.backupBridge) return;
    try {
      const res = await window.backupBridge.reconcileBackups(false);
      await refresh();
      const parts = [
        `Checked ${res.checkedCopies} cop${res.checkedCopies === 1 ? 'y' : 'ies'} across ${res.checkedDestinations.length} attached drive(s)`,
      ];
      if (res.markedRemoved > 0) parts.push(`${res.markedRemoved} marked removed`);
      if (res.restoredSynced > 0) parts.push(`${res.restoredSynced} found again`);
      if (res.skippedOfflineDestinations.length > 0) {
        parts.push(`${res.skippedOfflineDestinations.length} offline drive(s) preserved`);
      }
      pushToast('Catalog Synced with Drives ✓', `${parts.join(' · ')}.`, res.markedRemoved > 0 ? 'warning' : 'success');
    } catch (error) {
      pushToast('Drive Sync Failed', error instanceof Error ? error.message : String(error), 'error');
    }
  }, [pushToast, refresh]);

  const toggleTheme = useCallback(() => {
    setTheme((value) => {
      const next = value === 'dark' ? 'light' : 'dark';
      pushToast('Theme Switched', `Switched appearance to ${next === 'dark' ? 'Dark' : 'Light'} mode.`, 'info');
      return next;
    });
  }, [pushToast]);

  const handleToolStatus = (software: SoftwareStatus[]) => {
    setData(previous => previous ? { ...previous, tools: {
      ...previous.tools,
      software,
      gitBin: software.find(tool => tool.id === 'git')?.executable ?? null,
      sevenZipBin: software.find(tool => tool.id === 'sevenZip')?.executable ?? null,
      resticBin: software.find(tool => tool.id === 'restic')?.executable ?? null,
      rcloneBin: software.find(tool => tool.id === 'rclone')?.executable ?? null,
    } } : previous);
  };

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const runDisabled = !data || data.liveState.active;
    const runHint = !data ? 'Loading configuration' : data.liveState.active ? 'Another run is active' : undefined;
    return [
      { id: 'run', label: 'Back Up Now', category: 'Action', disabled: runDisabled, hint: runHint ?? 'Uses each group default', run: () => void handleRunBackup(false) },
      { id: 'full', label: 'Run Full Backup', category: 'Action', disabled: runDisabled, hint: runHint ?? 'All selected files', run: () => void handleRunBackup({ backupModeOverride: 'full' }) },
      { id: 'diff', label: 'Run Differential Backup', category: 'Action', disabled: runDisabled, hint: runHint ?? 'Changes since Base Full', run: () => void handleRunBackup({ backupModeOverride: 'differential' }) },
      { id: 'force', label: 'Force New Snapshot', category: 'Action', disabled: runDisabled, hint: runHint ?? 'Ignore unchanged detection', run: () => void handleRunBackup(true) },
      { id: 'dry', label: 'Preview Backup Selection', category: 'Action', disabled: runDisabled, hint: runHint ?? 'Files, exclusions and destinations', run: () => void handleDryRun() },
      { id: 'reconcile', label: 'Sync Backups with Attached Drives', category: 'Action', disabled: runDisabled, hint: runHint ?? 'Reconcile deleted files on mounted drives', run: () => void reconcileDrives() },
      { id: 'resume', label: 'Resume Pending Deliveries', category: 'Action', disabled: runDisabled || !data?.pendingDeliveries.length, hint: runHint ?? `${data?.pendingDeliveries.length ?? 0} pending`, run: () => void resumePending() },
      {
        id: 'refresh',
        label: 'Refresh Dashboard and Software Status',
        category: 'Action',
        run: () => void refresh().then(() => pushToast('Refreshed ✓', 'Reloaded catalog, drives, schedules, and tool status.', 'info')),
      },
      { id: 'approvals', label: 'Review Pending Approvals and Staging', category: 'Navigate', run: () => setTab('dashboard') },
      { id: 'logs', label: 'Toggle Terminal Log History', category: 'View', run: () => setLogsOpen(value => !value) },
      { id: 'theme', label: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`, category: 'View', run: toggleTheme },
      ...NAV_ITEMS.map(item => ({ id: 'nav-' + item.id, label: 'Open ' + item.label, category: 'Navigate', run: () => setTab(item.id) })),
    ];
  }, [data, handleDryRun, handleRunBackup, pushToast, reconcileDrives, refresh, resumePending, theme, toggleTheme]);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="h-12 border-b border-slate-800/80 px-4 flex items-center justify-between shrink-0 bg-bb-surface/90">
        <div className="flex items-center gap-2.5">
          <BackupBridgeLogo className="h-7 w-7" />
          <span className="font-semibold tracking-tight text-sm">Backup Bridge</span>
        </div>

        <div className="flex items-center gap-2.5 min-w-0">
          {data?.liveState.active && (
            <button
              onClick={() => setLogsOpen(true)}
              className="rounded-md border border-sky-500/45 bg-sky-500/15 hover:bg-sky-500/25 px-2.5 py-1 text-[11px] font-mono text-bb-info flex items-center gap-1.5 max-w-md truncate"
              title="Open live log drawer to trace this running job"
            >
              <Activity className="h-3.5 w-3.5 text-bb-info animate-pulse shrink-0" />
              <span className="truncate">
                {data.liveState.trigger === 'scheduled-os' ? 'Scheduled' : 'Running'} · {data.liveState.stage}: {data.liveState.message}
              </span>
              <Terminal className="h-3 w-3 text-bb-info shrink-0" />
            </button>
          )}
          <button
            onClick={() => setPaletteOpen(true)}
            className="rounded-md border border-slate-800 bg-slate-900/70 hover:border-slate-700 px-3 py-1 text-xs font-mono text-slate-400 flex items-center gap-2"
          >
            <Command className="h-3 w-3 text-bb-info" />
            <span>Command Palette</span>
            <kbd className="text-[10px] text-slate-500">Ctrl+K</kbd>
          </button>
          <button
            onClick={toggleTheme}
            className="rounded-md border border-slate-800 p-1.5 text-slate-400 hover:text-bb-info"
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Main Split: Left Nav Rail + Content */}
      <div className="flex-1 flex min-h-0">
        <aside className="w-52 border-r border-slate-800/80 p-2.5 flex flex-col justify-between gap-3 overflow-y-auto shrink-0 bg-bb-canvas">
          <nav className="space-y-1 shrink-0">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-sky-500/15 text-bb-info border border-sky-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          {data && (
            <SoftwareStatusPane config={data.config} tools={data.tools} onOpen={() => setTab('software')} />
          )}
        </aside>

        <main className="flex-1 overflow-y-auto p-6">
          {error ? (
            <div className="bb-card border-rose-500/40 p-6 max-w-xl mx-auto mt-10 space-y-2">
              <div className="text-sm font-semibold text-bb-danger">Open Backup Bridge in the Desktop App</div>
              <p className="text-xs font-mono text-slate-300">{error}</p>
            </div>
          ) : !data ? (
            <div className="flex h-full items-center justify-center text-xs font-mono text-slate-500">
              Loading Backup Bridge catalog &amp; OS diagnostics...
            </div>
          ) : (
            <>
              {tab === 'dashboard' && (
                <DashboardPage
                  data={data}
                  onRunBackup={handleRunBackup}
                  onDryRun={handleDryRun}
                  onRefresh={refresh}
                  onNavigate={(t) => setTab(t as TabId)}
                  onOpenLogs={() => setLogsOpen(true)}
                  onToast={pushToast}
                />
              )}
              {tab === 'backups' && (
                <BackupsPage
                  snapshots={data.snapshots}
                  runs={data.runs}
                  onVerifyArchive={handleVerifyArchive}
                  onStartRestore={(arch) => {
                    setRestoreArchivePath(arch);
                    setTab('restore');
                  }}
                  onRefresh={refresh}
                  onToast={pushToast}
                />
              )}
              {tab === 'restore' && (
                <RestorePage
                  initialRestoreArchive={restoreArchivePath}
                  onNavigate={(t) => setTab(t as TabId)}
                  onToast={pushToast}
                />
              )}
              {tab === 'sources' && (
                <SourcesPage
                  config={data.config}
                  liveActive={data.liveState.active}
                  onSaveConfig={handleSaveConfig}
                  onRunGroup={(groupId, mode) => void handleRunBackup({ sourceGroupIds: [groupId], backupModeOverride: mode })}
                  onToast={pushToast}
                />
              )}
              {tab === 'destinations' && (
                <DestinationsPage
                  config={data.config}
                  externalDrives={data.externalDrives}
                  onSaveConfig={handleSaveConfig}
                  onRefresh={refresh}
                  onNavigate={(t) => setTab(t as TabId)}
                  onToast={pushToast}
                />
              )}
              {tab === 'cloud-pull' && (
                <CloudPullPage
                  config={data.config}
                  rcloneAvailable={Boolean(data.tools.rcloneBin)}
                  rcloneAudit={data.rcloneAudit}
                  onSaveConfig={handleSaveConfig}
                  onNavigate={(t) => setTab(t as TabId)}
                  onToast={pushToast}
                />
              )}
              {tab === 'schedules' && (
                <SchedulesPage
                  config={data.config}
                  liveState={data.liveState}
                  runs={data.runs}
                  externalSchedules={data.externalSchedules}
                  onRefresh={refresh}
                  onNavigate={(t) => setTab(t as TabId)}
                  onOpenLogs={() => setLogsOpen(true)}
                  onToast={pushToast}
                />
              )}
              {tab === 'config-sync' && (
                <ConfigSyncPage
                  config={data.config}
                  passStatus={data.passStatus}
                  onSaveConfig={handleSaveConfig}
                  onRefresh={refresh}
                  onNavigate={(t) => setTab(t as TabId)}
                  onToast={pushToast}
                />
              )}
              {tab === 'setup' && (
                <SetupPage
                  config={data.config}
                  passStatus={data.passStatus}
                  freeStagingBytes={data.freeStagingBytes}
                  stagingDir={data.dirs.stagingDir}
                  onSaveConfig={handleSaveConfig}
                  onRefresh={refresh}
                  onNavigate={(t) => setTab(t as TabId)}
                  onToast={pushToast}
                />
              )}
              {tab === 'software' && (
                <SoftwarePage config={data.config} onSaveConfig={handleSaveConfig} onToolStatus={handleToolStatus} />
              )}
              {tab === 'help' && <HelpPage config={data.config} dirs={data.dirs} />}
            </>
          )}
        </main>
      </div>

      {/* Collapsible Terminal Log Drawer */}
      <LogDrawer open={logsOpen} onToggle={() => setLogsOpen((v) => !v)}
        runLog={data?.liveState.logFile} recentLogs={data?.recentLogs ?? []} />

      {/* Command Palette & Stacked Toasts */}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} actions={paletteActions} />
      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
    </div>
  );
};
