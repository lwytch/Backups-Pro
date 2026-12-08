import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { BackupRunRecord, SnapshotRecord } from '@backups-pro/core';
import { OsLogo, ProviderLogo } from '../components/BrandLogos';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';
import { formatBackupMethod, formatBytesUi, formatTimeAgo } from '../types/bridge';

function hasLiveCopy(s: SnapshotRecord): boolean {
  return s.copies.some((c) => c.status === 'synced' || c.status === 'offline-pending' || c.status === 'queued-outbox');
}

export const BackupsPage: React.FC<{
  snapshots: SnapshotRecord[];
  runs?: BackupRunRecord[];
  onVerifyArchive: (archivePath: string) => void;
  onStartRestore: (archivePath: string) => void;
  onRefresh?: () => Promise<void>;
  onToast?: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ snapshots, runs = [], onVerifyArchive, onStartRestore, onRefresh, onToast }) => {
  const [search, setSearch] = useState('');
  const [machineFilter, setMachineFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | 'full' | 'differential'>('ALL');
  const [hideRemoved, setHideRemoved] = useState(true);
  const [syncBusy, setSyncBusy] = useState(false);
  const [selected, setSelected] = useState<SnapshotRecord | null>(snapshots[0] ?? null);

  const removedOnlyCount = useMemo(() => snapshots.filter((s) => !hasLiveCopy(s)).length, [snapshots]);

  const handleSyncWithDrives = async () => {
    if (!window.backupsPro) return;
    setSyncBusy(true);
    try {
      const res = await window.backupsPro.reconcileBackups(false);
      await onRefresh?.();
      const offlineNote =
        res.skippedOfflineDestinations.length > 0
          ? ` Skipped offline/detached: ${res.skippedOfflineDestinations.join(', ')} (history preserved).`
          : '';
      onToast?.(
        'Catalog Synced With Attached Drives ✓',
        `Checked ${res.checkedDestinations.length} attached drive(s) (${res.checkedCopies} copies): marked ${res.markedRemoved} removed, restored ${res.restoredSynced} synced.${offlineNote}`,
        res.markedRemoved > 0 ? 'info' : 'success'
      );
    } catch (err) {
      onToast?.('Drive Sync Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSyncBusy(false);
    }
  };

  const handlePurgeRemoved = async () => {
    if (!window.backupsPro) return;
    setSyncBusy(true);
    try {
      const res = await window.backupsPro.purgeRemovedBackups();
      await onRefresh?.();
      onToast?.(
        'Removed History Purged ✓',
        `Cleared ${res.deletedSnapshots} removed/pruned snapshot record(s) from the local catalog (no files on any drive were touched).`,
        'info'
      );
    } catch (err) {
      onToast?.('Purge Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleDeleteOneRecord = async (snapshotId: string) => {
    if (!window.backupsPro) return;
    setSyncBusy(true);
    try {
      const res = await window.backupsPro.deleteSnapshotRecord(snapshotId);
      await onRefresh?.();
      if (res.deleted) {
        onToast?.('History Entry Removed', 'Cleared removed snapshot from the local catalog.', 'info');
      }
    } catch (err) {
      onToast?.('Could Not Remove Entry', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSyncBusy(false);
    }
  };

  const runsById = useMemo(() => new Map(runs.map((r) => [r.id, r])), [runs]);
  const selectedRun = selected ? runsById.get(selected.runId) : undefined;

  const machines = useMemo(() => [...new Set(snapshots.map((s) => s.machineName))].sort(), [snapshots]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshots.filter((s) => {
      if (hideRemoved && !hasLiveCopy(s)) return false;
      if (machineFilter !== 'ALL' && s.machineName !== machineFilter) return false;
      const mode = s.backupMode ?? 'full';
      if (modeFilter !== 'ALL' && mode !== modeFilter) return false;
      if (!q) return true;
      return `${s.machineName} ${s.sourceGroupName} ${s.archiveFile} ${s.format} ${formatBackupMethod(s.format)} ${mode} ${s.baseArchiveFile ?? ''} ${s.status} ${s.copies.map((c) => `${c.destinationName} ${c.status}`).join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [snapshots, search, machineFilter, modeFilter, hideRemoved]);

  useEffect(() => {
    setSelected((prev) => {
      if (prev && filtered.some((s) => s.id === prev.id)) {
        return filtered.find((s) => s.id === prev.id) ?? null;
      }
      return filtered[0] ?? null;
    });
  }, [filtered]);

  const resolveFirstMountedArchivePath = (snap: SnapshotRecord): string | null => {
    const synced = snap.copies.find((c) => c.status === 'synced' && c.mountPath);
    if (!synced?.mountPath) return null;
    const sep = synced.mountPath.includes('\\') ? '\\' : '/';
    const base = synced.mountPath.replace(/[\\/]+$/, '');
    const rel = synced.relativePath.replace(/\//g, sep);
    if (snap.format === 'plain-copy' || snap.format === 'restic') return base + sep + rel;
    return base.endsWith('Backups-Pro') || base.endsWith('Backup-Bridge') ? `${base}${sep}${rel}` : `${base}${sep}Backups-Pro${sep}${rel}`;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Backups &amp; Provenance Ledger</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Exact visibility of Origin Machine + Origin Drive + Source Group → Stored Destinations across all machines
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            disabled={syncBusy}
            onClick={() => void handleSyncWithDrives()}
            className="rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-2.5 py-1.5 text-xs font-mono text-bb-info inline-flex items-center gap-1.5"
            title="Check currently attached drives and mark any manually deleted backups as REMOVED (detached USB drives are skipped so their history is preserved)"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
            {syncBusy ? 'Syncing...' : 'Sync with Drives'}
          </button>
          {removedOnlyCount > 0 && (
            <>
              <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-xs font-mono text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hideRemoved}
                  onChange={(e) => setHideRemoved(e.target.checked)}
                />
                <span>Hide removed ({removedOnlyCount})</span>
              </label>
              <button
                disabled={syncBusy}
                onClick={() => void handlePurgeRemoved()}
                className="rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 px-2.5 py-1.5 text-xs font-mono text-bb-danger inline-flex items-center gap-1"
                title="Remove history entries that have zero copies left on any drive (never deletes any files on disk)"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Purge Removed ({removedOnlyCount})
              </button>
            </>
          )}
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter archive, group, destination..."
              className="rounded-md border border-slate-700 bg-slate-900/80 pl-8 pr-3 py-1.5 text-xs font-mono outline-none focus:border-sky-500 w-56"
            />
          </div>
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as 'ALL' | 'full' | 'differential')}
            className="rounded-md border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 text-xs font-mono"
            title="Filter by Full vs Differential snapshots"
          >
            <option value="ALL">All Modes</option>
            <option value="full">Full Only</option>
            <option value="differential">Differential Only</option>
          </select>
          <select
            value={machineFilter}
            onChange={(e) => setMachineFilter(e.target.value)}
            className="rounded-md border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 text-xs font-mono"
          >
            <option value="ALL">All Machines ({machines.length})</option>
            {machines.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Table */}
        <div className="xl:col-span-2 bb-card overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-xs font-mono text-slate-500">
              No snapshots match the current filter. Run a backup from the Dashboard to populate the ledger.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900/70 text-[11px] font-mono text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3.5 py-2.5">Origin (Machine · Drive · Source)</th>
                    <th className="px-3.5 py-2.5">
                      <span className="inline-flex items-center gap-1">
                        Method &amp; Mode
                        <InfoTip text="Format used (Native AEAD, 7-Zip AEAD, Plain File Copy) plus whether the snapshot is a standalone FULL baseline or a changed-files-only DIFF." />
                      </span>
                    </th>
                    <th className="px-3.5 py-2.5">Stored On</th>
                    <th className="px-3.5 py-2.5">
                      <span className="inline-flex items-center gap-1">
                        Status &amp; Proofs
                        <InfoTip text="FULL ✓ = full extract & SHA-256 verification passed; STREAM ✓ = cryptographic AEAD stream verified; fsck ✓ = git fsck passed on every repo." align="right" />
                      </span>
                    </th>
                    <th className="px-3.5 py-2.5 text-right">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filtered.map((s) => {
                    const isSel = selected?.id === s.id;
                    const linkedRun = runsById.get(s.runId);
                    const hasWarn = s.status === 'warning' || s.status === 'partial' || Boolean(linkedRun?.warnings.length);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => setSelected(s)}
                        className={`cursor-pointer transition-colors ${
                          isSel ? 'bg-sky-500/12' : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-3.5 py-3">
                          <div className="flex items-center gap-2">
                            <OsLogo os={s.os} className="h-4 w-4 shrink-0" />
                            <span className="font-mono font-semibold">{s.machineName}</span>
                            <ArrowRight className="h-3 w-3 text-slate-500" />
                            <span className="font-medium text-bb-info">{s.sourceGroupName}</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                            {s.originVolumeLabel ?? `vol:${s.originVolumeId}`} · {formatTimeAgo(s.createdAt)} · {s.gitRepoCount} repos
                          </div>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge
                              label={formatBackupMethod(s.format)}
                              tone={s.format === 'plain-copy' ? 'amber' : 'violet'}
                              dot={false}
                            />
                            <StatusBadge
                              label={s.backupMode === 'differential' ? 'DIFF' : 'FULL'}
                              tone={s.backupMode === 'differential' ? 'sky' : 'slate'}
                              dot={false}
                            />
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {s.copies.map((c) => {
                              const isGone = c.status === 'removed' || c.status === 'pruned';
                              return (
                                <span
                                  key={c.id}
                                  title={
                                    c.status === 'pruned'
                                      ? `Pruned by retention policy${c.errorMessage ? ` (${c.errorMessage})` : ''}`
                                      : c.status === 'removed'
                                        ? `Removed from drive${c.errorMessage ? ` (${c.errorMessage})` : ''}`
                                        : c.status === 'offline-pending'
                                          ? 'Destination offline or pending delivery'
                                          : `Verified copy on ${c.destinationName}`
                                  }
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono ${
                                    c.status === 'synced'
                                      ? 'border-emerald-500/30 bg-emerald-500/10 text-bb-success'
                                      : c.status === 'offline-pending'
                                        ? 'border-amber-500/30 bg-amber-500/10 text-bb-warning'
                                        : isGone
                                          ? 'border-slate-700/80 bg-slate-800/40 text-slate-500 line-through'
                                          : 'border-rose-500/30 bg-rose-500/10 text-bb-danger'
                                  }`}
                                >
                                  <ProviderLogo type={c.destinationType} className="h-3.5 w-3.5" connected={c.status === 'synced'} />
                                  {c.destinationName}
                                  {isGone && <span className="no-underline text-[9px] uppercase">({c.status})</span>}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {s.status === 'failed' ? (
                              <StatusBadge label="FAILED" tone="rose" dot={false} />
                            ) : hasWarn ? (
                              <StatusBadge label={s.status === 'partial' ? 'PARTIAL' : 'WARNING'} tone="amber" dot={false} />
                            ) : null}
                            <StatusBadge label={s.verification === 'restic-metadata' ? 'RESTIC ID ✓' : s.verification === 'passed-full' ? 'FULL ✓' : 'STREAM ✓'} tone="emerald" dot={false} />
                            {s.gitFsck === 'passed' && <StatusBadge label="fsck ✓" tone="sky" dot={false} />}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono whitespace-nowrap">
                          <div>{formatBytesUi(s.archiveBytes)}</div>
                          <div className="text-[10px] text-slate-500">{s.fileCount.toLocaleString()} files {s.backupMode === 'differential' ? 'in delta' : 'in snapshot'}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Selected Snapshot Inspector */}
        <div className="bb-card p-4 space-y-4">
          {!selected ? (
            <div className="text-xs font-mono text-slate-500 py-8 text-center">Select a snapshot to inspect provenance & hashes.</div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-bb-info">{selected.sourceGroupName}</div>
                  <div className="text-sm font-mono font-semibold break-all mt-0.5">{selected.archiveFile}</div>
                </div>
                <StatusBadge
                  label={selected.status.toUpperCase()}
                  tone={
                    selected.status === 'success'
                      ? 'emerald'
                      : selected.status === 'failed'
                        ? 'rose'
                        : 'amber'
                  }
                />
              </div>

              {(selected.status === 'warning' || selected.status === 'partial' || (selectedRun && selectedRun.warnings.length > 0)) && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 space-y-1">
                  <div className="text-xs font-semibold text-bb-warning flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Warnings recorded for this backup
                  </div>
                  {selectedRun && selectedRun.warnings.length > 0 ? (
                    selectedRun.warnings.map((w, idx) => (
                      <div key={idx} className="text-[11px] text-bb-warning/90 leading-relaxed break-words">
                        • {w}
                      </div>
                    ))
                  ) : (
                    <div className="text-[11px] text-bb-warning/80">
                      Completed with warnings (check Destination Copies below or the run log for details).
                    </div>
                  )}
                </div>
              )}

              <div className="bb-elevated rounded-lg p-3 space-y-1.5 text-[11px] font-mono">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Backup Method</span>
                  <span className="text-bb-info font-semibold text-right">{formatBackupMethod(selected.format)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Backup Mode</span>
                  <span className={selected.backupMode === 'differential' ? 'text-bb-info font-semibold text-right' : 'text-slate-200 text-right'}>
                    {selected.backupMode === 'differential' ? 'Differential (Changed Files Only)' : 'Full Snapshot'}
                  </span>
                </div>
                {selected.backupMode === 'differential' && (
                  <>
                    {selected.baseArchiveFile && (
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400 shrink-0">Base Full</span>
                        <span className="text-slate-300 truncate" title={selected.baseArchiveFile}>
                          {selected.baseArchiveFile}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Delta Summary</span>
                      <span className="text-bb-info text-right">
                        {(selected.changedFileCount ?? selected.fileCount).toLocaleString()} changed/added · {(selected.deletedFileCount ?? 0).toLocaleString()} deleted
                      </span>
                    </div>
                  </>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-400">Origin Machine</span>
                  <span>
                    {selected.machineName} ({selected.os})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Origin Drive</span>
                  <span>{selected.originVolumeLabel ?? selected.originVolumeId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Created</span>
                  <span>{selected.createdAt.slice(0, 19).replace('T', ' ')}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Encryption</span>
                  <span>
                    {selected.encryption === 'none'
                      ? 'None (Unencrypted)'
                      : `${selected.encryption}${selected.keyId ? ` · key:${selected.keyId}` : ''}`}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Verification</span>
                  <span>
                    {selected.verification === 'passed-full'
                      ? 'Full tree SHA-256 verified'
                      : selected.verification === 'passed-stream'
                        ? 'AEAD stream verified'
                        : 'Restic metadata verified'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">{selected.backupMode === 'differential' ? 'Files in delta / Repos' : 'Files in snapshot / Repos'}</span>
                  <span>
                    {selected.fileCount.toLocaleString()} files · {selected.gitRepoCount} repos
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">{selected.format === 'restic' ? 'Source size' : selected.format === 'plain-copy' ? 'Source → Copied' : 'Raw → Compressed'}</span>
                  <span>
                    {selected.format === 'restic' ? formatBytesUi(selected.totalBytes) : `${formatBytesUi(selected.totalBytes)} → ${formatBytesUi(selected.archiveBytes)}`}
                  </span>
                </div>
                <div className="pt-1 border-t border-slate-800">
                  <div className="text-slate-500">{selected.format === 'restic' ? 'Scanned source tree SHA-256' : selected.format === 'plain-copy' ? 'Verified tree SHA-256' : 'Archive SHA-256'}</div>
                  <div className="text-[10px] text-bb-success break-all">{selected.archiveSha256 || selected.contentSha256}</div>
                </div>
              </div>

              <section className="bb-elevated rounded-lg p-3 space-y-2 text-xs">
                <h3 className="font-semibold">Backup coverage</h3>
                {selected.coverage ? <>
                  <p>{selected.coverage.sourceFileCount.toLocaleString()} source files selected · {selected.coverage.sourceDirectoryCount.toLocaleString()} folders · {selected.coverage.sourceSymlinkCount.toLocaleString()} links</p>
                  {selected.backupMode === 'differential' && <p className="text-slate-400">The delta contains changed files. Unchanged files are held in the Base Full snapshot.</p>}
                  <p className={selected.coverage.excludedDirectoryCount || selected.coverage.excludedFileCount || selected.coverage.unreadableCount ? 'text-bb-warning' : 'text-slate-400'}>
                    {selected.coverage.excludedDirectoryCount.toLocaleString()} folder trees excluded, including their contents · {selected.coverage.excludedFileCount.toLocaleString()} individual file/link entries excluded · {selected.coverage.unreadableCount.toLocaleString()} unreadable entries
                  </p>
                  <p className="text-slate-400">Links are recorded as links. Files behind links are included only through separately selected source folders.</p>
                  {(selected.coverage.excludeDirectories.length > 0 || selected.coverage.excludeFileNames.length > 0) && <details>
                    <summary className="cursor-pointer text-bb-info">Exclusion rules and omitted path samples</summary>
                    <p className="mt-2 break-words">Folder names · {selected.coverage.excludeDirectories.join(', ') || 'none'}</p>
                    <p className="break-words">Filenames · {selected.coverage.excludeFileNames.join(', ') || 'none'}</p>
                    {[...selected.coverage.excludedDirectorySamples, ...selected.coverage.excludedFileSamples].map((name) => <div key={name} className="break-all font-mono text-slate-400">{name}</div>)}
                    {selected.coverage.excludedDirectoryCount > 0 && <p className="mt-1 text-bb-warning">Excluded folder counts represent whole trees. Files inside those trees are omitted from the selected file count.</p>}
                  </details>}
                </> : <p className="text-bb-warning">This older snapshot has no recorded coverage report. Its file count covers only the files selected by that run. Check the run log for exclusions before treating it as a complete folder copy.</p>}
              </section>

              <div className="space-y-2">
                <div className="text-xs font-semibold">Destination Copies ({selected.copies.length})</div>
                {selected.copies.map((c) => (
                  <div key={c.id} className="bb-elevated rounded-md p-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <ProviderLogo type={c.destinationType} className="h-4 w-4 shrink-0" connected={c.status === 'synced'} />
                        <div className="min-w-0">
                          <div className="font-medium truncate">{c.destinationName}</div>
                          <div className="text-[10px] font-mono text-slate-400 truncate">{c.relativePath}</div>
                        </div>
                      </div>
                      <StatusBadge
                        label={c.status.toUpperCase()}
                        tone={
                          c.status === 'synced'
                            ? 'emerald'
                            : c.status === 'offline-pending'
                              ? 'amber'
                              : c.status === 'pruned' || c.status === 'removed'
                                ? 'slate'
                                : 'rose'
                        }
                        tooltip={
                          c.status === 'pruned'
                            ? 'Deleted automatically by your retention policy.'
                            : c.status === 'removed'
                              ? 'No longer present on this attached drive (deleted externally).'
                              : undefined
                        }
                      />
                    </div>
                    {c.errorMessage && (
                      <div className="text-[11px] text-bb-warning font-mono break-words">{c.errorMessage}</div>
                    )}
                  </div>
                ))}
              </div>

              {selected.backupMode === 'differential' && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5 text-[11px] text-bb-info/90 leading-relaxed">
                  {selected.format === 'plain-copy'
                    ? 'Differential plain copy: stores only files added or modified since the Base Full folder, plus a .backups-pro-diff.json record of deleted paths.'
                    : 'Auto-merged restore: clicking Restore... automatically extracts the Base Full archive first, overlays this differential snapshot, and applies deletions.'}
                </div>
              )}

              {!hasLiveCopy(selected) && (
                <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-2.5 text-[11px] text-slate-300 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <HardDrive className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    No copies remain on attached drives (pruned or manually removed).
                  </span>
                  <button
                    disabled={syncBusy}
                    onClick={() => void handleDeleteOneRecord(selected.id)}
                    className="rounded border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-0.5 text-[11px] font-mono text-bb-danger disabled:opacity-40"
                  >
                    Remove From History
                  </button>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
                {(() => {
                  const archivePath = resolveFirstMountedArchivePath(selected);
                  if (selected.format === 'plain-copy' || selected.format === 'restic') {
                    return (
                      <button
                        disabled={!archivePath}
                        onClick={() => archivePath && window.backupsPro?.openPath(archivePath)}
                        className="flex-1 rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-3 py-1.5 text-xs font-mono text-bb-info flex items-center justify-center gap-1.5"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        {selected.format === 'restic' ? 'Open restic repository' : 'Open verified folder'}
                      </button>
                    );
                  }
                  return (
                    <>
                      <button
                        disabled={!archivePath}
                        onClick={() => archivePath && onVerifyArchive(archivePath)}
                        className="flex-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 px-3 py-1.5 text-xs font-mono text-bb-success flex items-center justify-center gap-1.5"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Verify AEAD
                      </button>
                      <button
                        disabled={!archivePath}
                        onClick={() => archivePath && onStartRestore(archivePath)}
                        className="flex-1 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-bb-on-accent font-semibold px-3 py-1.5 text-xs flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restore...
                      </button>
                      {archivePath && window.backupsPro && (
                        <button
                          onClick={() => window.backupsPro?.openPath(archivePath.replace(/[\\/][^\\/]+$/, ''))}
                          className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-800"
                          title="Open destination folder"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
              {selected.splitParts.length > 1 && (
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-bb-info">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Split across {selected.splitParts.length} volume parts
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
