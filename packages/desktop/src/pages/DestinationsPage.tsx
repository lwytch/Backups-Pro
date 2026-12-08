import React, { useState } from 'react';
import {
  CloudDownload,
  FolderSearch,
  HardDrive,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  AppConfig,
  DestinationConfig,
  DestinationRetentionApplyResult,
  DestinationType,
  DetectedDestination,
  ResolvedExternalDrive,
} from '@backups-pro/core';
import { formatRetentionPolicy } from '@backups-pro/core/retention';
import { ProviderLogo } from '../components/BrandLogos';
import { InfoTip } from '../components/InfoTip';
import { RetentionPolicyControl } from '../components/RetentionPolicyControl';
import { StatusBadge } from '../components/StatusBadge';
import { formatBytesUi, formatTimeAgo } from '../types/bridge';

const CLOUD_TEMPLATES: Array<{ type: DestinationType; name: string; defaultSplitMb: number; hint: string }> = [
  { type: 'google-drive', name: 'Google Drive', defaultSplitMb: 0, hint: 'Auto-detects Google Drive for Desktop (e.g. G:\\My Drive) or Linux custom sync folder' },
  { type: 'onedrive-personal', name: 'OneDrive Personal', defaultSplitMb: 0, hint: 'Files On-Demand safe — never hydrates old archives' },
  { type: 'onedrive-business', name: 'OneDrive for Business', defaultSplitMb: 0, hint: 'Supports multi-tenant business sync folders' },
  { type: 'dropbox', name: 'Dropbox', defaultSplitMb: 0, hint: 'Auto-detects Windows & Linux Dropbox desktop folders (zero OAuth stored in Backups Pro)' },
  { type: 'icloud', name: 'iCloud Drive', defaultSplitMb: 500, hint: '500 MB split volumes recommended for iCloud reliability' },
  { type: 'nordlocker', name: 'NordLocker', defaultSplitMb: 0, hint: 'Detects locked vault; keeps Backups Pro encryption ON' },
  { type: 'local-folder', name: 'Custom Local / NAS', defaultSplitMb: 0, hint: 'Any local folder, SMB share, or Linux mount point' },
];

export const DestinationsPage: React.FC<{
  config: AppConfig;
  externalDrives: ResolvedExternalDrive[];
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNavigate?: (tab: string) => void;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ config, externalDrives, onSaveConfig, onRefresh, onNavigate, onToast }) => {
  const [detected, setDetected] = useState<DetectedDestination[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [driveNickname, setDriveNickname] = useState('');
  const [retentionBusyId, setRetentionBusyId] = useState<string | null>(null);
  const [retentionPreviews, setRetentionPreviews] = useState<Record<string, DestinationRetentionApplyResult>>({});

  const previewOrApplyRetention = async (destId: string, dryRun: boolean) => {
    if (!window.backupsPro) return;
    setRetentionBusyId(destId);
    try {
      const res = await window.backupsPro.applyRetention(destId, dryRun);
      if (dryRun) {
        setRetentionPreviews((prev) => ({ ...prev, [destId]: res }));
      } else {
        setRetentionPreviews((prev) => {
          const next = { ...prev };
          delete next[destId];
          return next;
        });
        await onRefresh();
        onToast(
          res.prunedCount > 0 ? 'Retention Applied ✓' : 'Already Within Retention Policy',
          res.prunedCount > 0
            ? `Pruned ${res.prunedCount} old backup(s) on ${res.destinationName}, freeing ${formatBytesUi(res.bytesFreed)} (${res.keptCount} kept${res.protectedBaseCount > 0 ? `, ${res.protectedBaseCount} Base Full protected` : ''}).`
            : `${res.destinationName} has ${res.keptCount} backup(s), all within retention policy.`,
          'success'
        );
      }
    } catch (err) {
      onToast('Retention Check Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRetentionBusyId(null);
    }
  };

  const runDetect = async () => {
    if (!window.backupsPro) return;
    setDetecting(true);
    try {
      const items = await window.backupsPro.detectDestinations();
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
      subpath: 'Backups-Pro',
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
    onToast('Destination Added', `${name} added to your Backups Pro targets.`, 'success');
  };

  const registerExternalUsbDrive = async (mountOverride?: string, nameOverride?: string) => {
    if (!window.backupsPro) return;
    const mount = mountOverride ?? (await window.backupsPro.pickDirectory('Select External Hard Drive Root (e.g. P:\\)'));
    if (!mount) return;
    const friendly = (nameOverride ?? driveNickname).trim() || `External Drive (${mount})`;
    const entry = await window.backupsPro.registerDrive(mount, friendly);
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
    const destName = config.profile.destinations.find((d) => d.id === id)?.name ?? id;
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
    onToast('Destination Removed', `Removed "${destName}" from Backups Pro (existing backups on the drive were not deleted).`, 'info');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Outbound Destinations &amp; USB Drives</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Where backups from this PC are written — Zero-OAuth cloud sync folders + 3-tier USB drive identity (immune to drive-letter changes)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void runDetect()}
            disabled={detecting}
            className="rounded-md bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-3 py-1.5 text-xs flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${detecting ? 'animate-spin' : ''}`} />
            Auto-Detect Cloud &amp; Drives
          </button>
          <button
            onClick={() => void registerExternalUsbDrive()}
            className="rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-mono text-bb-success flex items-center gap-1.5"
          >
            <HardDrive className="h-3.5 w-3.5" />
            Register USB Drive
          </button>
        </div>
      </div>

      {/* Auto-Detected Providers Panel */}
      {detected.length > 0 && (
        <div className="bb-card border-sky-500/40 p-4 space-y-3">
          <div className="text-xs font-semibold text-bb-info">Auto-Detected on {config.machine.machineName}</div>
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
                {d.available ? (
                  <button
                    onClick={() =>
                      d.type === 'external-drive'
                        ? void registerExternalUsbDrive(d.rootPath, d.suggestedName)
                        : void addDestination(d.type, d.suggestedName, d.rootPath, d.type === 'icloud' ? 500 : 0)
                    }
                    className="rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 py-1 text-[11px] font-mono text-bb-info"
                  >
                    + Add {d.type === 'external-drive' ? '& Anchor USB Drive' : 'Destination'}
                  </button>
                ) : (
                  <div className="rounded border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[10px] font-mono text-bb-warning text-center">
                    Not recommended for direct archive writes — see note above
                  </div>
                )}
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
            <span className="text-[10px] font-mono text-bb-info">+ Add</span>
          </button>
        ))}
      </div>

      {/* Configured Destinations Cards */}
      {config.profile.destinations.length === 0 ? (
        <div className="bb-card p-6 text-center space-y-1.5">
          <div className="text-sm font-semibold text-slate-200">No destinations configured yet</div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Click <strong>Auto-Detect Cloud &amp; Drives</strong> or <strong>Register USB Drive</strong> above, or pick a cloud provider tile to set up where encrypted snapshots are saved.
          </p>
        </div>
      ) : (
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
                    <div className="flex items-center gap-2 flex-wrap">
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
                        tooltip={
                          !dest.enabled
                            ? 'This destination is turned OFF and will be skipped during backups.'
                            : isExternal && !connected
                              ? 'This USB drive is currently unplugged. Backups Pro remembers its identity and will recognize it on any drive letter when reconnected.'
                              : 'Destination is active and ready to receive verified backups.'
                        }
                      />
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                      {isExternal
                        ? `driveId:${dest.driveId?.slice(0, 8) ?? 'unset'} · Last seen ${formatTimeAgo(ext?.registry.lastSeenAt)} · ${formatRetentionPolicy(dest.retention)}`
                        : `Subpath: ${dest.subpath} · ${formatRetentionPolicy(dest.retention)}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      const nextEnabled = !dest.enabled;
                      void updateDest(dest.id, { enabled: nextEnabled }).then(() =>
                        onToast(
                          nextEnabled ? 'Destination Enabled ✓' : 'Destination Paused',
                          `"${dest.name}" is now ${nextEnabled ? 'ON and active for backups' : 'OFF (paused)'}.`,
                          nextEnabled ? 'success' : 'info'
                        )
                      );
                    }}
                    title={dest.enabled ? 'Turn destination OFF (pause backups to this target)' : 'Turn destination ON'}
                    className={`rounded border px-2 py-0.5 text-[11px] font-mono ${
                      dest.enabled
                        ? 'border-emerald-500/40 text-bb-success'
                        : 'border-slate-700 text-slate-500'
                    }`}
                  >
                    {dest.enabled ? 'ON' : 'OFF'}
                  </button>
                  <button
                    onClick={() => void deleteDest(dest.id)}
                    className="p-1 text-slate-500 hover:text-bb-danger"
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

              {/* Adjustable Path, Subpath, Split Size & Retention */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {!isExternal && (
                  <div className="space-y-1">
                    <label className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                      <span>Local Root Path ({config.machine.machineName})</span>
                      <InfoTip text="Stored locally in machine.json so each Windows or Linux PC can point to its own local sync folder mount path." />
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
                          const picked = await window.backupsPro?.pickDirectory(`Choose ${dest.name} Folder`);
                          if (picked) {
                            await updateDest(dest.id, {}, picked);
                            onToast('Destination Folder Updated ✓', `${dest.name} bound to ${picked}.`, 'success');
                          }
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
                  <label className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                    <span>Backup Folder Subpath</span>
                    <InfoTip text="Subfolder created inside this drive or cloud root where Backups Pro places machine folders and encrypted snapshots." />
                  </label>
                  <input
                    value={dest.subpath}
                    onChange={(e) => void updateDest(dest.id, { subpath: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                    <span>Split Volume Size (MB, 0=single)</span>
                    <InfoTip text="Splits large encrypted archives into smaller numbered parts (.part001, .part002). Recommended: 500 MB for iCloud Drive, 0 (single file) for NTFS/exFAT USB drives." />
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={dest.splitVolumeMb}
                    onChange={(e) => void updateDest(dest.id, { splitVolumeMb: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono"
                  />
                </div>
              </div>

              {/* Editable Retention Policy + Preview & Prune Now */}
              <RetentionPolicyControl
                value={dest.retention}
                onChange={(next) => {
                  if (!next) return;
                  setRetentionPreviews((prev) => {
                    const copy = { ...prev };
                    delete copy[dest.id];
                    return copy;
                  });
                  void updateDest(dest.id, { retention: next }).then(() =>
                    onToast('Retention Policy Saved ✓', `${dest.name}: ${formatRetentionPolicy(next)}.`, 'success')
                  );
                }}
              />

              {dest.enabled && connected && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <button
                      disabled={retentionBusyId !== null}
                      onClick={() => void previewOrApplyRetention(dest.id, true)}
                      className="rounded border border-slate-700 px-2.5 py-1 text-[11px] font-mono text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                    >
                      {retentionBusyId === dest.id ? 'Checking drive...' : 'Preview Retention Cleanup'}
                    </button>
                    <span className="text-[10px] font-mono text-slate-400">
                      Preview shows exact backups to prune before deleting anything
                    </span>
                  </div>

                  {retentionPreviews[dest.id] && (() => {
                    const prev = retentionPreviews[dest.id]!;
                    return (
                      <div
                        className={`rounded-lg border p-2.5 text-xs space-y-2 ${
                          prev.prunedCount > 0
                            ? 'border-amber-500/40 bg-amber-500/10'
                            : 'border-emerald-500/35 bg-emerald-500/10'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className={prev.prunedCount > 0 ? 'text-bb-warning font-medium' : 'text-bb-success font-medium'}>
                            {prev.prunedCount > 0
                              ? `Will prune ${prev.prunedCount} old backup(s) (${formatBytesUi(prev.bytesFreed)} freed) · keeping ${prev.keptCount}${prev.protectedBaseCount > 0 ? ` (${prev.protectedBaseCount} Base Full protected)` : ''}`
                              : `Already within policy ✓ (${prev.keptCount} backup(s) kept on this drive)`}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {prev.prunedCount > 0 && (
                              <button
                                disabled={retentionBusyId !== null}
                                onClick={() => void previewOrApplyRetention(dest.id, false)}
                                className="rounded bg-amber-400 hover:bg-amber-300 text-bb-on-accent font-semibold px-2.5 py-1 text-[11px] disabled:opacity-40"
                              >
                                Prune {prev.prunedCount} Now
                              </button>
                            )}
                            <button
                              onClick={() =>
                                setRetentionPreviews((p) => {
                                  const next = { ...p };
                                  delete next[dest.id];
                                  return next;
                                })
                              }
                              className="rounded border border-slate-700 px-2 py-1 text-[11px] font-mono text-slate-300 hover:bg-slate-800"
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                        {prev.groups.some((g) => g.prunedStems.length > 0) && (
                          <div className="space-y-1 font-mono text-[10px] text-slate-300">
                            {prev.groups
                              .filter((g) => g.prunedStems.length > 0)
                              .map((g) => (
                                <div key={g.groupName}>
                                  <span className="text-slate-400">{g.groupName} ({g.policySummary}):</span>{' '}
                                  {g.prunedStems.slice(0, 4).join(', ')}
                                  {g.prunedStems.length > 4 ? ` (+${g.prunedStems.length - 4} more)` : ''}
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          );
        })}
      </div>
      )}

      {/* Subtle Pointer to Dedicated Cloud Pull Page */}
      {onNavigate && (
        <div className="bb-elevated rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-slate-300">
            <CloudDownload className="h-4 w-4 text-bb-info shrink-0" />
            <span>
              Looking to pull files <strong>from</strong> Google Drive / OneDrive / Dropbox straight onto an external hard drive? Cloud-to-Local Pull now has its own dedicated page.
            </span>
          </div>
          <button
            onClick={() => onNavigate('cloud-pull')}
            className="rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1 text-xs font-mono text-bb-info shrink-0"
          >
            Open Cloud Pull →
          </button>
        </div>
      )}
    </div>
  );
};
