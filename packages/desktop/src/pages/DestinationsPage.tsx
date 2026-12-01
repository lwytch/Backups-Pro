import React, { useState } from 'react';
import {
  CloudDownload,
  FolderSearch,
  HardDrive,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  AppConfig,
  CloudPullProvider,
  DestinationConfig,
  DestinationType,
  DetectedDestination,
  RcloneAuditEntry,
  ResolvedExternalDrive,
} from '@backup-bridge/core';
import { ProviderLogo } from '../components/BrandLogos';
import { StatusBadge } from '../components/StatusBadge';
import { formatBytesUi, formatTimeAgo } from '../types/bridge';

const CLOUD_TEMPLATES: Array<{ type: DestinationType; name: string; defaultSplitMb: number; hint: string }> = [
  { type: 'google-drive', name: 'Google Drive', defaultSplitMb: 0, hint: 'Auto-detects Google Drive for Desktop (e.g. G:\\My Drive) or Linux custom sync folder' },
  { type: 'onedrive-personal', name: 'OneDrive Personal', defaultSplitMb: 0, hint: 'Files On-Demand safe — never hydrates old archives' },
  { type: 'onedrive-business', name: 'OneDrive for Business', defaultSplitMb: 0, hint: 'Supports multi-tenant business sync folders' },
  { type: 'dropbox', name: 'Dropbox', defaultSplitMb: 0, hint: 'Auto-detects Windows & Linux Dropbox desktop folders (zero OAuth stored in Backup Bridge)' },
  { type: 'icloud', name: 'iCloud Drive', defaultSplitMb: 500, hint: '500 MB split volumes recommended for iCloud reliability' },
  { type: 'nordlocker', name: 'NordLocker', defaultSplitMb: 0, hint: 'Detects locked vault; keeps Backup Bridge encryption ON' },
  { type: 'local-folder', name: 'Custom Local / NAS', defaultSplitMb: 0, hint: 'Any local folder, SMB share, or Linux mount point' },
];

export const DestinationsPage: React.FC<{
  config: AppConfig;
  externalDrives: ResolvedExternalDrive[];
  rcloneAvailable: boolean;
  rcloneAudit: RcloneAuditEntry[];
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ config, externalDrives, rcloneAvailable, rcloneAudit, onSaveConfig, onRefresh, onToast }) => {
  const [detected, setDetected] = useState<DetectedDestination[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [driveNickname, setDriveNickname] = useState('');
  const [pullName, setPullName] = useState('Google Drive -> External HDD');
  const [pullProvider, setPullProvider] = useState<CloudPullProvider>('google-drive');
  const [pullRemote, setPullRemote] = useState('gdrive:');
  const [pullTargetDest, setPullTargetDest] = useState(
    config.profile.destinations.find((d) => d.type === 'external-drive')?.id ?? ''
  );

  const runDetect = async () => {
    if (!window.backupBridge) return;
    setDetecting(true);
    try {
      const items = await window.backupBridge.detectDestinations();
      setDetected(items);
      onToast('Auto-Detect Complete', `Found ${items.length} cloud folder(s) / mounted drive(s) on this device.`, 'info');
    } finally {
      setDetecting(false);
    }
  };

  const addDestination = async (type: DestinationType, name: string, rootPath?: string, splitMb = 0) => {
    const id = `dest-${type}-${Date.now().toString(36).slice(-4)}`;
    const nowIso = new Date().toISOString();
    const newDest: DestinationConfig = {
      id,
      name,
      type,
      enabled: true,
      required: false,
      subpath: 'Backup-Bridge',
      retention:
        type === 'external-drive'
          ? { mode: 'gfs', daily: 7, weekly: 4, monthly: 6 }
          : { mode: 'count', keepCount: 7 },
      splitVolumeMb: splitMb,
      encryptionOverride: 'inherit',
      updatedAt: nowIso,
    };
    const next: AppConfig = {
      profile: {
        ...config.profile,
        updatedAt: nowIso,
        destinations: [...config.profile.destinations, newDest],
      },
      machine: {
        ...config.machine,
        destinationBindings: rootPath
          ? { ...config.machine.destinationBindings, [id]: rootPath }
          : config.machine.destinationBindings,
      },
    };
    await onSaveConfig(next);
    onToast('Destination Added', `${name} added to your Backup Bridge targets.`, 'success');
  };

  const registerExternalUsbDrive = async (mountOverride?: string, nameOverride?: string) => {
    if (!window.backupBridge) return;
    const mount = mountOverride ?? (await window.backupBridge.pickDirectory('Select External Hard Drive Root (e.g. P:\\)'));
    if (!mount) return;
    const friendly = (nameOverride ?? driveNickname).trim() || `External Drive (${mount})`;
    const entry = await window.backupBridge.registerDrive(mount, friendly);
    setDriveNickname('');
    await onRefresh();
    onToast(
      'External Drive Registered',
      `"${entry.friendlyName}" anchored with driveId ${entry.driveId.slice(0, 8)} (immune to drive-letter changes).`,
      'success'
    );
  };

  const updateDest = async (id: string, patch: Partial<DestinationConfig>, pathBinding?: string) => {
    const nowIso = new Date().toISOString();
    const next: AppConfig = {
      profile: {
        ...config.profile,
        updatedAt: nowIso,
        destinations: config.profile.destinations.map((d) => (d.id === id ? { ...d, ...patch, updatedAt: nowIso } : d)),
      },
      machine:
        pathBinding !== undefined
          ? {
              ...config.machine,
              destinationBindings: { ...config.machine.destinationBindings, [id]: pathBinding },
            }
          : config.machine,
    };
    await onSaveConfig(next);
  };

  const deleteDest = async (id: string) => {
    const nowIso = new Date().toISOString();
    const bindings = { ...config.machine.destinationBindings };
    delete bindings[id];
    const next: AppConfig = {
      profile: {
        ...config.profile,
        updatedAt: nowIso,
        deletedIds: { ...(config.profile.deletedIds ?? {}), [`dest:${id}`]: nowIso },
        destinations: config.profile.destinations.filter((d) => d.id !== id),
      },
      machine: { ...config.machine, destinationBindings: bindings },
    };
    await onSaveConfig(next);
  };

  const addCloudPullJob = async () => {
    if (!pullTargetDest) {
      onToast('Select External Target', 'Register an External Hard Drive or Local destination first.', 'warning');
      return;
    }
    const next: AppConfig = {
      ...config,
      profile: {
        ...config.profile,
        cloudPullJobs: [
          ...config.profile.cloudPullJobs,
          {
            id: `pull-${Date.now().toString(36)}`,
            name: pullName.trim() || `${pullProvider} Pull`,
            enabled: true,
            provider: pullProvider,
            rcloneRemote: pullRemote.trim() || `${pullProvider}:`,
            remoteSubpath: '',
            targetDestinationId: pullTargetDest,
            targetSubfolder: pullProvider,
            versionDeletedFiles: true,
            encryptAtRest: false,
          },
        ],
      },
    };
    await onSaveConfig(next);
    onToast('Cloud Pull Job Added', 'Streams straight to external drive with --backup-dir versioning (zero C: mirroring).', 'success');
  };

  const runPullJob = async (jobId: string, dryRun = false) => {
    if (!window.backupBridge) return;
    const res = await window.backupBridge.cloudPullRun(jobId, dryRun);
    if (!res.success) {
      onToast('Cloud Pull Failed', res.error ?? 'Check rclone setup.', 'error');
    } else {
      onToast(dryRun ? 'Cloud Pull Dry Run OK' : 'Cloud Pull Synced ✓', res.targetPath ?? 'Completed', 'success');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Destinations, Cloud Drives & USB Registry</h1>
          <p className="text-xs text-slate-400">
            Zero-OAuth local sync adapters for already-authenticated cloud apps + 3-tier USB drive identity (survives drive-letter swaps)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void runDetect()}
            disabled={detecting}
            className="rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold px-3 py-1.5 text-xs flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${detecting ? 'animate-spin' : ''}`} />
            Auto-Detect Cloud & Drives
          </button>
          <button
            onClick={() => void registerExternalUsbDrive()}
            className="rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-mono text-emerald-300 flex items-center gap-1.5"
          >
            <HardDrive className="h-3.5 w-3.5" />
            Register USB Drive
          </button>
        </div>
      </div>

      {/* Auto-Detected Providers Panel */}
      {detected.length > 0 && (
        <div className="bb-card border-sky-500/40 p-4 space-y-3">
          <div className="text-xs font-semibold text-sky-300">Auto-Detected on {config.machine.machineName}</div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {detected.map((d, idx) => (
              <div key={idx} className="bb-elevated rounded-lg p-3 flex flex-col justify-between gap-2.5">
                <div className="flex items-start gap-2.5">
                  <ProviderLogo type={d.type} className="h-6 w-6 shrink-0 mt-0.5" connected={d.available && !d.locked} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{d.suggestedName}</div>
                    <div className="text-[10px] font-mono text-slate-400 truncate">{d.rootPath}</div>
                    {d.notes && <div className="text-[10px] text-slate-400 mt-1">{d.notes}</div>}
                  </div>
                </div>
                <button
                  onClick={() =>
                    d.type === 'external-drive'
                      ? void registerExternalUsbDrive(d.rootPath, d.suggestedName)
                      : void addDestination(d.type, d.suggestedName, d.rootPath, d.type === 'icloud' ? 500 : 0)
                  }
                  className="rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 py-1 text-[11px] font-mono text-sky-300"
                >
                  + Add {d.type === 'external-drive' ? '& Anchor USB Drive' : 'Destination'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quick Add Cloud Provider Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {CLOUD_TEMPLATES.map((tpl) => (
          <button
            key={tpl.type}
            onClick={() => void addDestination(tpl.type, tpl.name, undefined, tpl.defaultSplitMb)}
            title={tpl.hint}
            className="bb-card hover:border-sky-500/50 p-3 flex flex-col items-center gap-2 text-center transition-colors"
          >
            <ProviderLogo type={tpl.type} className="h-7 w-7" />
            <div className="text-[11px] font-medium leading-tight">{tpl.name}</div>
            <span className="text-[10px] font-mono text-sky-400">+ Add</span>
          </button>
        ))}
      </div>

      {/* Configured Destinations Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {config.profile.destinations.map((dest) => {
          const ext = dest.driveId ? externalDrives.find((e) => e.registry.driveId === dest.driveId) : undefined;
          const isExternal = dest.type === 'external-drive';
          const connected = isExternal ? Boolean(ext?.connected) : true;
          const usedPct =
            ext?.registry.sizeBytes && ext.registry.freeBytes !== undefined
              ? Math.round(((ext.registry.sizeBytes - ext.registry.freeBytes) / ext.registry.sizeBytes) * 100)
              : null;

          return (
            <div key={dest.id} className="bb-card p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <ProviderLogo type={dest.type} connected={connected} className="h-8 w-8 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold truncate">{dest.name}</span>
                      <StatusBadge
                        label={
                          !dest.enabled
                            ? 'DISABLED'
                            : isExternal
                              ? connected
                                ? `MOUNTED ${ext?.currentRootPath ?? ''}`
                                : 'DETACHED'
                              : dest.type.toUpperCase()
                        }
                        tone={!dest.enabled ? 'slate' : connected ? 'emerald' : 'amber'}
                      />
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                      {isExternal
                        ? `driveId:${dest.driveId?.slice(0, 8) ?? 'unset'} · Last seen ${formatTimeAgo(ext?.registry.lastSeenAt)}`
                        : `Subpath: ${dest.subpath} · Retention: ${
                            dest.retention.mode === 'gfs'
                              ? `GFS ${dest.retention.daily}d/${dest.retention.weekly}w/${dest.retention.monthly}m`
                              : `Keep ${dest.retention.keepCount}`
                          }`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => void updateDest(dest.id, { enabled: !dest.enabled })}
                    className={`rounded border px-2 py-0.5 text-[11px] font-mono ${
                      dest.enabled
                        ? 'border-emerald-500/40 text-emerald-300'
                        : 'border-slate-700 text-slate-500'
                    }`}
                  >
                    {dest.enabled ? 'ON' : 'OFF'}
                  </button>
                  <button
                    onClick={() => void deleteDest(dest.id)}
                    className="p-1 text-slate-500 hover:text-rose-400"
                    title="Remove destination"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Capacity bar for External Drives */}
              {isExternal && usedPct !== null && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-mono text-slate-400">
                    <span>{ext?.registry.filesystem ?? 'Volume'} Capacity</span>
                    <span>
                      {formatBytesUi(ext?.registry.freeBytes)} free of {formatBytesUi(ext?.registry.sizeBytes)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div className="h-full bg-emerald-400" style={{ width: `${usedPct}%` }} />
                  </div>
                </div>
              )}

              {/* Adjustable Path & Subpath */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {!isExternal && (
                  <div className="space-y-1">
                    <label className="text-[10px] font-mono text-slate-400">
                      Local Root Path ({config.machine.machineName})
                    </label>
                    <div className="flex gap-1">
                      <input
                        value={config.machine.destinationBindings[dest.id] ?? ''}
                        onChange={(e) => void updateDest(dest.id, {}, e.target.value)}
                        placeholder="Auto-detect"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono"
                      />
                      <button
                        onClick={async () => {
                          const picked = await window.backupBridge?.pickDirectory(`Choose ${dest.name} Folder`);
                          if (picked) void updateDest(dest.id, {}, picked);
                        }}
                        className="rounded border border-slate-700 px-2 hover:bg-slate-800"
                        title="Browse folder"
                      >
                        <FolderSearch className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-[10px] font-mono text-slate-400">Backup Folder Subpath</label>
                  <input
                    value={dest.subpath}
                    onChange={(e) => void updateDest(dest.id, { subpath: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono text-slate-400">Split Volume Size (MB, 0=single)</label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={dest.splitVolumeMb}
                    onChange={(e) => void updateDest(dest.id, { splitVolumeMb: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono text-slate-400">Retention Policy</label>
                  <select
                    value={dest.retention.mode}
                    onChange={(e) =>
                      void updateDest(dest.id, {
                        retention:
                          e.target.value === 'gfs'
                            ? { mode: 'gfs', daily: 7, weekly: 4, monthly: 6 }
                            : { mode: 'count', keepCount: 7 },
                      })
                    }
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono"
                  >
                    <option value="count">Simple Count (Keep 7)</option>
                    <option value="gfs">GFS (7 daily / 4 weekly / 6 monthly)</option>
                  </select>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Cloud-to-Local Pull Section (rclone streaming straight to External Drive — Zero C: Mirroring!) */}
      <div className="bb-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <CloudDownload className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold">Cloud-to-Local Pull (Zero C: Mirroring · Opt-In Audited rclone)</h2>
              <p className="text-[11px] text-slate-400">
                Streams Google Drive, OneDrive, Dropbox, or iCloud straight from the cloud API over TLS to an External HDD via `rclone` with `--backup-dir` versioning (never syncs through `C:` and never runs automatically unless you invoke or schedule it).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge
              label={config.profile.toolSecurity.allowRclone ? 'rclone ENABLED' : 'rclone DISABLED (Safe)'}
              tone={config.profile.toolSecurity.allowRclone ? 'amber' : 'emerald'}
            />
            <StatusBadge label={rcloneAvailable ? 'Binary Found' : 'Not Installed'} tone={rcloneAvailable ? 'sky' : 'slate'} dot={false} />
          </div>
        </div>

        {/* Security Kill-Switch right here so user can toggle rclone on ONLY when needed */}
        <div className="bb-elevated rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.profile.toolSecurity.allowRclone}
              onChange={(e) =>
                void onSaveConfig({
                  ...config,
                  profile: {
                    ...config.profile,
                    toolSecurity: { ...config.profile.toolSecurity, allowRclone: e.target.checked },
                  },
                })
              }
            />
            <span>
              <strong>Allow rclone execution on {config.machine.machineName}</strong> (strictly one-way Cloud → Local pull only; keep OFF unless actively pulling)
            </span>
          </label>
          <span className="text-[10px] font-mono text-slate-400">
            Every command is recorded in local logs/rclone-audit.jsonl
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <input
            value={pullName}
            onChange={(e) => setPullName(e.target.value)}
            placeholder="Job name"
            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
          />
          <select
            value={pullProvider}
            onChange={(e) => setPullProvider(e.target.value as CloudPullProvider)}
            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
          >
            <option value="google-drive">Google Drive (A+ rclone)</option>
            <option value="onedrive-personal">OneDrive Personal (A+ rclone)</option>
            <option value="onedrive-business">OneDrive Business (A+ rclone)</option>
            <option value="dropbox">Dropbox (A+ rclone)</option>
            <option value="icloud">iCloud Drive (Experimental 2FA)</option>
            <option value="nordlocker">NordLocker (Unlocked Local Only)</option>
          </select>
          <input
            value={pullRemote}
            onChange={(e) => setPullRemote(e.target.value)}
            placeholder="rclone remote (e.g. gdrive:)"
            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
          />
          <select
            value={pullTargetDest}
            onChange={(e) => setPullTargetDest(e.target.value)}
            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
          >
            <option value="">Target External / Local...</option>
            {config.profile.destinations
              .filter((d) => d.type === 'external-drive' || d.type === 'local-folder' || d.type === 'nas')
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
          <button
            onClick={() => void addCloudPullJob()}
            className="rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold px-3 py-1.5 text-xs flex items-center justify-center gap-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Pull Job
          </button>
        </div>

        {config.profile.cloudPullJobs.length > 0 && (
          <div className="space-y-2">
            {config.profile.cloudPullJobs.map((job) => {
              const remoteClean = job.rcloneRemote.endsWith(':') ? job.rcloneRemote : `${job.rcloneRemote}:`;
              const cmdPreview = `rclone sync ${remoteClean}${job.remoteSubpath || ''} <ExternalDrive>/Backup-Bridge/Cloud-Pull/${job.targetSubfolder}/current --transfers 4 --checkers 8${job.versionDeletedFiles ? ' --backup-dir .../versions/<stamp>' : ''}`;
              return (
                <div key={job.id} className="bb-elevated rounded-lg p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <ProviderLogo type={job.provider} className="h-5 w-5" />
                      <div>
                        <div className="font-semibold">{job.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {job.rcloneRemote} → Backup-Bridge/Cloud-Pull/{job.targetSubfolder} (versioned={String(job.versionDeletedFiles)})
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        disabled={!config.profile.toolSecurity.allowRclone}
                        onClick={() => void runPullJob(job.id, true)}
                        className="rounded border border-slate-700 px-2.5 py-1 text-[11px] font-mono hover:bg-slate-800 disabled:opacity-40"
                      >
                        Dry Run
                      </button>
                      <button
                        disabled={!config.profile.toolSecurity.allowRclone}
                        onClick={() => void runPullJob(job.id, false)}
                        className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-mono text-sky-300 hover:bg-sky-500/20 disabled:opacity-40 flex items-center gap-1"
                      >
                        <Play className="h-3 w-3" /> Pull Now
                      </button>
                    </div>
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 bg-slate-950/60 rounded px-2 py-1 break-all">
                    Exact command: {cmdPreview}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Recent rclone Activity Audit Log */}
        <details className="bb-elevated rounded-lg p-3 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-300">
            rclone Activity Audit Log ({rcloneAudit.length} recent record(s))
          </summary>
          {rcloneAudit.length === 0 ? (
            <p className="mt-2 text-[11px] font-mono text-slate-500">
              No rclone invocations recorded on this machine.
            </p>
          ) : (
            <div className="mt-2 space-y-1.5 max-h-48 overflow-y-auto font-mono text-[10px]">
              {rcloneAudit.map((entry, idx) => (
                <div key={idx} className="border-b border-slate-800/80 pb-1.5 space-y-0.5">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="text-slate-200">
                      [{entry.status.toUpperCase()}] {entry.jobName} ({entry.dryRun ? 'dry-run' : 'pull'})
                    </span>
                    <span className="text-slate-500">{entry.ts.slice(0, 19).replace('T', ' ')}</span>
                  </div>
                  <div className="text-slate-400 break-all">
                    {entry.command} {entry.args.join(' ')}
                  </div>
                  {(entry.error || entry.summary) && (
                    <div className={entry.error ? 'text-rose-300' : 'text-emerald-300'}>
                      {entry.error || entry.summary}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </details>
      </div>
    </div>
  );
};
