import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FolderOpen,
  HardDrive,
  Layers,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  TestTube2,
  Trash2,
} from 'lucide-react';
import type { StagingItemInfo } from '@backups-pro/core';
import { OsLogo, ProviderLogo } from '../components/BrandLogos';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';
import { formatBackupMethod, formatBytesUi, formatTimeAgo, type BootstrapPayload } from '../types/bridge';

export const DashboardPage: React.FC<{
  data: BootstrapPayload;
  onRunBackup: (opts?: boolean | { sourceGroupIds?: string[]; force?: boolean; backupModeOverride?: 'full' | 'differential' }) => void;
  onDryRun: () => void;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
  onOpenLogs?: () => void;
  onToast?: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ data, onRunBackup, onDryRun, onRefresh, onNavigate, onOpenLogs, onToast }) => {
  const {
    config,
    liveState,
    passStatus,
    compliance,
    snapshots,
    runs,
    externalDrives,
    fleet,
    externalSchedules,
    freeStagingBytes,
    pendingDeliveries,
    pendingApprovals,
    stagingItems,
  } = data;

  const [measuredStaging, setMeasuredStaging] = useState<StagingItemInfo[]>(stagingItems);
  const [stagingBusy, setStagingBusy] = useState(false);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [expandedApprovalId, setExpandedApprovalId] = useState<string | null>(null);

  useEffect(() => {
    setMeasuredStaging(stagingItems);
  }, [stagingItems]);

  const measureStagingSizes = async () => {
    if (!window.backupsPro) return;
    setStagingBusy(true);
    try {
      const items = await window.backupsPro.inspectStaging(true);
      setMeasuredStaging(items);
      onToast?.(
        'Staging Scan Complete',
        items.length === 0
          ? 'Staging folder and connected drives have zero leftover temporary folders.'
          : `Measured ${items.length} staging/resume item(s).`,
        'info'
      );
    } catch (err) {
      onToast?.('Staging Inspection Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setStagingBusy(false);
    }
  };

  const handleClearOneStaging = async (item: StagingItemInfo) => {
    if (!window.backupsPro) return;
    setStagingBusy(true);
    try {
      await window.backupsPro.clearStaging(item.path);
      onToast?.('Staging Item Cleared ✓', `Removed ${item.label}.`, 'success');
      onRefresh();
    } catch (err) {
      onToast?.('Could Not Clear Staging', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setStagingBusy(false);
    }
  };

  const handleClearAllStaging = async () => {
    if (!window.backupsPro) return;
    setStagingBusy(true);
    try {
      const res = await window.backupsPro.clearAllStaging();
      onToast?.(
        'Staging Cleared ✓',
        `Cleared ${res.cleared} temporary staging item(s)${res.errors.length ? ` (${res.errors.length} error(s))` : ''}.`,
        res.errors.length ? 'warning' : 'success'
      );
      onRefresh();
    } catch (err) {
      onToast?.('Could Not Clear Staging', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setStagingBusy(false);
    }
  };

  const handleApprovePending = async (approvalId: string) => {
    if (!window.backupsPro) return;
    setApprovalBusyId(approvalId);
    try {
      const res = await window.backupsPro.approvePending(approvalId);
      onToast?.('Approved & Published ✓', res.message, 'success');
      onRefresh();
    } catch (err) {
      onToast?.('Approval Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleDiscardPending = async (approvalId: string, clearStaging = true) => {
    if (!window.backupsPro) return;
    setApprovalBusyId(approvalId);
    try {
      const res = await window.backupsPro.discardPending(approvalId, clearStaging);
      onToast?.('Pending Job Cleared', res.message, 'info');
      onRefresh();
    } catch (err) {
      onToast?.('Discard Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setApprovalBusyId(null);
    }
  };

  const requiresKey = config.profile.sourceGroups.some(g => g.enabled && g.format !== 'plain-copy');
  const missingKey = requiresKey && !passStatus.configured;
  const activeSnapshots = snapshots.filter((s) =>
    s.copies.some((c) => c.status === 'synced' || c.status === 'offline-pending' || c.status === 'queued-outbox')
  );
  const removedOnlyCount = snapshots.length - activeSnapshots.length;
  const totalLiveArchiveBytes = activeSnapshots.reduce((sum, s) => sum + (s.archiveBytes || s.totalBytes || 0), 0);
  const latest = activeSnapshots[0];
  const fullSnapshotsCount = activeSnapshots.filter((s) => (s.backupMode ?? 'full') === 'full').length;
  const diffSnapshotsCount = activeSnapshots.filter((s) => s.backupMode === 'differential').length;
  const latestFull = activeSnapshots.find((s) => (s.backupMode ?? 'full') === 'full');
  const diffsSinceLatestFull = latestFull
    ? activeSnapshots.filter((s) => s.backupMode === 'differential' && s.baseSnapshotId === latestFull.id).length
    : 0;
  const groupComplianceList = compliance.groups ?? [];
  const enabledGroupCount = compliance.totalEnabledGroups ?? config.profile.sourceGroups.filter((g) => g.enabled).length;
  const compliantGroupCount = compliance.compliantGroupCount ?? (compliance.compliant ? enabledGroupCount : 0);
  const hasLegacyTask = externalSchedules.some((s) => s.isLegacyTask);
  const attentionTasks = externalSchedules.filter((s) => s.isManagedByBackupsPro && !s.healthy && !s.isLegacyTask);
  const lowStaging = freeStagingBytes !== null && freeStagingBytes < 25 * 1024 * 1024 * 1024;

  const latestRun = runs[0];
  const latestHasWarnings = Boolean(
    latestRun && (latestRun.status === 'warning' || latestRun.status === 'partial') && latestRun.warnings.length > 0
  );
  const overallHealthy =
    !missingKey &&
    Boolean(latest) &&
    latest.status !== 'failed' &&
    latest.status !== 'warning' &&
    latest.status !== 'partial' &&
    !latestHasWarnings &&
    liveState.stage !== 'error' &&
    !hasLegacyTask &&
    attentionTasks.length === 0;

  return (
    <div className="space-y-5">
      {/* Top Health Hero + Primary Actions */}
      <div className="bb-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`mt-0.5 rounded-lg p-2.5 border ${
                missingKey
                  ? 'bg-rose-500/12 border-rose-500/30 text-bb-danger'
                  : overallHealthy
                    ? 'bg-emerald-500/12 border-emerald-500/30 text-bb-success'
                    : 'bg-amber-500/12 border-amber-500/30 text-bb-warning'
              }`}
            >
              {overallHealthy ? <ShieldCheck className="h-6 w-6" /> : <AlertTriangle className="h-6 w-6" />}
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-lg font-semibold tracking-tight">
                  {missingKey
                    ? 'Master Passphrase Required'
                    : overallHealthy
                      ? 'Latest Backup Verified'
                      : latestHasWarnings || latest?.status === 'warning'
                        ? 'Latest Backup Complete (With Warnings)'
                        : 'Action Needed — Check Setup or Warnings'}
                </h1>
                <StatusBadge
                  label={passStatus.configured ? `KEY ${passStatus.keyIdShort}` : (requiresKey ? 'NO KEY' : 'PLAIN COPY')}
                  tone={passStatus.configured ? 'emerald' : 'rose'}
                />
                <StatusBadge label={`${config.machine.machineName} (${config.machine.os})`} tone="sky" dot={false} />
                {latest && (
                  <StatusBadge
                    label={latest.backupMode === 'differential' ? 'DIFF' : 'FULL'}
                    tone={latest.backupMode === 'differential' ? 'violet' : 'slate'}
                    dot={false}
                    tooltip={
                      latest.backupMode === 'differential'
                        ? `Differential snapshot against Base Full ${latest.baseArchiveFile ?? ''} (${latest.changedFileCount ?? latest.fileCount} changed/added, ${latest.deletedFileCount ?? 0} deleted).`
                        : 'Complete self-contained Full snapshot (serves as Base Full for subsequent Differentials).'
                    }
                  />
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {latest
                  ? `Last snapshot ${formatTimeAgo(latest.createdAt)} · ${latest.backupMode === 'differential' ? `Differential (${(latest.changedFileCount ?? latest.fileCount).toLocaleString()} changed · ${latest.deletedFileCount ?? 0} deleted)` : `Full (${latest.fileCount.toLocaleString()} files)`} · ${latest.gitRepoCount} Git repos · ${formatBytesUi(latest.archiveBytes)} · ${formatBackupMethod(latest.format)}`
                  : 'No snapshots created on this machine yet. Configure a passphrase & destination, then run a Dry Run.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                onRefresh();
                onToast?.('Dashboard Refreshed', 'Reloaded live catalog, attached drives, fleet status, and schedules.', 'info');
              }}
              title="Reload catalog, drive status, OS schedules, and multi-machine fleet status"
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-800/80 flex items-center gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              onClick={onDryRun}
              disabled={liveState.active}
              title="Simulate a backup without writing any files — previews file counts, exclusions, Git health, and destinations"
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-800/80 disabled:opacity-50 flex items-center gap-1.5"
            >
              <TestTube2 className="h-3.5 w-3.5 text-bb-info" />
              Dry Run
            </button>
            <button
              onClick={() => onRunBackup({ backupModeOverride: 'differential' })}
              disabled={liveState.active || missingKey}
              title="Back up only files added or modified since the last Full snapshot (automatically runs Full if no baseline exists)"
              className="rounded-md border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-bb-accent font-semibold px-3 py-1.5 text-xs disabled:opacity-50 flex items-center gap-1.5"
            >
              <Layers className="h-3.5 w-3.5 text-bb-accent" />
              Diff Backup
            </button>
            <button
              onClick={() => onRunBackup(false)}
              disabled={liveState.active || missingKey}
              title="Run all enabled Source Groups now using each group's configured method, mode, and destinations"
              className="rounded-md bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-3.5 py-1.5 text-xs disabled:opacity-50 flex items-center gap-1.5 shadow-lg shadow-sky-500/20"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {liveState.active ? 'Running...' : 'Back Up Now'}
            </button>
          </div>
        </div>

        {latestHasWarnings && latestRun && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 space-y-1">
            <div className="text-xs font-semibold text-bb-warning flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Why the latest run ({latestRun.startedAt.slice(0, 19).replace('T', ' ')}) has a warning:
            </div>
            {latestRun.warnings.map((w, idx) => (
              <div key={idx} className="text-[11px] text-bb-warning/90 leading-relaxed break-words">
                • {w}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Proactive Alerts Strip (Low Staging Disk / OS Task Attention / Legacy Task / Missing Key) */}
      {(lowStaging || hasLegacyTask || attentionTasks.length > 0 || missingKey) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {missingKey && (
            <div className="bb-card border-rose-500/40 p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-bb-danger">Passphrase not configured</div>
                <div className="text-slate-400 mt-0.5">Set your offline master passphrase before creating encrypted backups.</div>
              </div>
              <button
                onClick={() => onNavigate('setup')}
                className="rounded border border-rose-500/40 px-2.5 py-1 text-xs font-mono text-bb-danger hover:bg-rose-500/15"
              >
                Open Setup
              </button>
            </div>
          )}
          {attentionTasks.length > 0 && (
            <div className="bb-card border-amber-500/40 p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs min-w-0">
                <div className="font-semibold text-bb-warning">
                  {attentionTasks.length} Automatic Job(s) Need Attention
                </div>
                <div className="text-slate-400 mt-0.5 break-words">
                  {attentionTasks[0]!.issues[0] ?? 'Check Automatic jobs and click Save & apply jobs.'}
                </div>
              </div>
              <button
                onClick={() => onNavigate('schedules')}
                className="rounded border border-amber-500/40 px-2.5 py-1 text-xs font-mono text-bb-warning hover:bg-amber-500/15 shrink-0"
              >
                Fix in Jobs
              </button>
            </div>
          )}
          {lowStaging && (
            <div className="bb-card border-amber-500/40 p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-bb-warning">
                  Staging drive low ({formatBytesUi(freeStagingBytes)} free)
                </div>
                <div className="text-slate-400 mt-0.5 font-mono truncate max-w-md">{data.dirs.stagingDir}</div>
              </div>
              <button
                onClick={() => onNavigate('setup')}
                className="rounded border border-amber-500/40 px-2.5 py-1 text-xs font-mono text-bb-warning hover:bg-amber-500/15"
              >
                Change Staging
              </button>
            </div>
          )}
          {hasLegacyTask && (
            <div className="bb-card border-amber-500/40 p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-bb-warning">Legacy `GitProjectsSnapshotBackup` task detected</div>
                <div className="text-slate-400 mt-0.5">Remove the old schedule so it does not run alongside Backups Pro.</div>
              </div>
              <button
                onClick={() => onNavigate('schedules')}
                className="rounded border border-amber-500/40 px-2.5 py-1 text-xs font-mono text-bb-warning hover:bg-amber-500/15"
              >
                Inspect Schedules
              </button>
            </div>
          )}
        </div>
      )}

      {/* Live Run Progress Card (Visible even when triggered headlessly by Task Scheduler / systemd!) */}
      {liveState.stage === 'error' && (
        <div role="alert" className="bb-card border-rose-500/40 p-4 text-sm text-bb-danger">{liveState.message}</div>
      )}
      {liveState.active && (
        <div className="bb-card border-sky-500/50 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-mono">
              <Activity className="h-4 w-4 text-bb-info animate-pulse" />
              <span className="font-semibold text-bb-info uppercase">{liveState.stage}</span>
              {liveState.sourceGroupName && <span className="text-slate-400">· {liveState.sourceGroupName}</span>}
              <StatusBadge label={liveState.trigger ?? 'active'} tone="sky" dot={false} />
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-slate-400">Updated {new Date(liveState.updatedAt).toLocaleTimeString()}</span>
              {onOpenLogs && (
                <button
                  onClick={onOpenLogs}
                  className="rounded border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-2.5 py-1 text-[11px] font-mono text-bb-info flex items-center gap-1"
                >
                  <Terminal className="h-3 w-3" />
                  Watch Live Log
                </button>
              )}
            </div>
          </div>
          <div className="break-words text-sm font-mono">{liveState.message}</div>
          <div className="text-xs text-slate-400">{liveState.scheduleId ? (config.profile.schedules.find(s => s.id === liveState.scheduleId)?.name ?? liveState.scheduleId) : 'Manual or background run'}
            {liveState.startedAt && ` · Running for ${Math.max(0,Math.floor((Date.now()-Date.parse(liveState.startedAt))/60000))} min`}</div>
          {liveState.warnings.length > 0 && <p className="text-xs text-bb-warning">{liveState.warnings.at(-1)}</p>}
        </div>
      )}

      {/* KPI Row: 3-2-1 Rule (Multi-Group) + Live Snapshots & Volume + OS Schedules + Staging & Policy */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bb-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="inline-flex items-center gap-1">
              3-2-1 Backup Rule
              <InfoTip
                text="Evaluated independently for every enabled Source Group: 3+ total copies (live source + 2 verified destinations), across 2+ distinct media types (e.g. local + external USB + cloud), with at least 1 offsite copy. Overall PASS requires every enabled group to pass."
                align="left"
              />
            </span>
            <StatusBadge
              label={enabledGroupCount === 0 ? 'NO GROUPS' : compliance.compliant ? 'ALL PASS' : 'PARTIAL'}
              tone={enabledGroupCount === 0 ? 'slate' : compliance.compliant ? 'emerald' : 'amber'}
              tooltip={compliance.details}
            />
          </div>
          <div className="mt-2 text-xl font-mono font-semibold">
            {enabledGroupCount > 1
              ? `${compliantGroupCount}/${enabledGroupCount} Groups`
              : `${compliance.totalCopies} Copies · ${compliance.mediaTypes.length} Media`}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">{compliance.details}</div>
        </div>

        <div className="bb-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="inline-flex items-center gap-1">
              Live Backups &amp; Size
              <InfoTip text="Counts live snapshots that still exist on at least one destination (excluding pruned/removed records). Differentials automatically protect their Base Full from retention pruning." />
            </span>
            <CheckCircle2 className="h-4 w-4 text-bb-success" />
          </div>
          <div className="mt-2 text-xl font-mono font-semibold">
            {fullSnapshotsCount} Full · {diffSnapshotsCount} Diff
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {latestFull
              ? `${formatBytesUi(totalLiveArchiveBytes)} stored · Base Full ${formatTimeAgo(latestFull.createdAt)}${diffsSinceLatestFull > 0 ? ` (+${diffsSinceLatestFull} diff)` : ''}`
              : 'No Base Full snapshot recorded yet'}
            {removedOnlyCount > 0 && (
              <button
                onClick={() => onNavigate('backups')}
                className="ml-1.5 text-bb-info hover:underline font-mono"
              >
                ({removedOnlyCount} removed)
              </button>
            )}
          </div>
        </div>

        <div className="bb-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="inline-flex items-center gap-1">
              Automatic Jobs
              <InfoTip text="Live status from Windows Task Scheduler or Linux systemd/cron. Hover any Attention badge or click Automatic jobs for details." />
            </span>
            {attentionTasks.length > 0 ? (
              <StatusBadge
                label="ATTENTION"
                tone="amber"
                tooltip={attentionTasks.map((t) => `${t.taskName}: ${t.issues.join(' ')}`).join(' | ')}
              />
            ) : (
              <Clock className="h-4 w-4 text-bb-info" />
            )}
          </div>
          <div className="mt-2 text-xl font-mono font-semibold">
            {externalSchedules.filter((s) => s.isManagedByBackupsPro && s.enabled).length} Active
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-400 font-mono">
            <span className="truncate">
              {externalSchedules[0]?.nextRunAt
                ? `Next: ${externalSchedules[0].nextRunAt.slice(0, 16).replace('T', ' ')}`
                : `${config.profile.schedules.filter((s) => s.enabled).length} configured`}
            </span>
            <button onClick={() => onNavigate('schedules')} className="text-bb-info hover:underline shrink-0">
              Jobs →
            </button>
          </div>
        </div>

        <div className="bb-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="inline-flex items-center gap-1">
              Staging &amp; Policy
              <InfoTip text="Temporary space available for packing and thorough restore verification, plus your active profile safety defaults from Setup." align="right" />
            </span>
            <HardDrive className="h-4 w-4 text-bb-accent" />
          </div>
          <div className="mt-2 text-xl font-mono font-semibold">{formatBytesUi(freeStagingBytes)}</div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-400 font-mono">
            <span className="truncate">
              {config.profile.verificationMode} · {config.profile.liveChangePolicy ?? 'ask-approval'}
            </span>
            <button onClick={() => onNavigate('setup')} className="text-bb-info hover:underline shrink-0">
              Setup →
            </button>
          </div>
        </div>
      </div>

      {/* Per-Group 3-2-1 & Backup Coverage Matrix */}
      {groupComplianceList.length === 0 ? (
        <div className="bb-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-sm font-semibold">No source groups configured yet</div>
            <p className="text-xs text-slate-400">
              Create your first Source Group and bind local folders under <strong>Sources &amp; Git</strong> (or pull an
              existing setup via <strong>Config Sync</strong>).
            </p>
          </div>
          <button
            onClick={() => onNavigate('sources')}
            className="rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-mono text-bb-info shrink-0"
          >
            Sources &amp; Git →
          </button>
        </div>
      ) : (
        <div className="bb-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <span>Source Group Protection &amp; 3-2-1 Breakdown</span>
                <InfoTip text="Shows how each Source Group independently satisfies the 3-2-1 backup rule (3 copies, 2+ media types, 1+ offsite copy). If you run multiple backup jobs or groups, every group's health is tracked here." />
              </h2>
              <p className="text-[11px] text-slate-400">
                Per-group snapshot freshness, backup method, copy count, media diversity, and offsite coverage across all {groupComplianceList.length} configured group(s)
              </p>
            </div>
            <button
              onClick={() => onNavigate('sources')}
              className="text-xs font-mono text-bb-info hover:underline"
            >
              Manage Groups →
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {groupComplianceList.map((g) => (
              <div key={g.sourceGroupId} className="bb-elevated rounded-lg p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`text-xs font-semibold truncate ${g.enabled ? 'text-slate-100' : 'line-through text-slate-500'}`}>
                      {g.sourceGroupName}
                    </span>
                    {g.latestBackupMode && (
                      <StatusBadge
                        label={g.latestBackupMode === 'differential' ? 'DIFF' : 'FULL'}
                        tone={g.latestBackupMode === 'differential' ? 'violet' : 'slate'}
                        dot={false}
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <StatusBadge
                      label={!g.enabled ? 'PAUSED' : g.compliant ? '3-2-1 PASS' : 'NEEDS ATTENTION'}
                      tone={!g.enabled ? 'slate' : g.compliant ? 'emerald' : 'amber'}
                      tooltip={g.details}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span
                    className={`rounded px-1.5 py-0.5 border ${
                      g.totalCopies >= 3
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-bb-success'
                        : 'border-amber-500/35 bg-amber-500/10 text-bb-warning'
                    }`}
                    title="3-2-1 requires at least 3 total copies: your live folder + 2 verified backup destinations."
                  >
                    Copies: {g.totalCopies}/3
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 border ${
                      g.mediaTypes.length >= 2
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-bb-success'
                        : 'border-amber-500/35 bg-amber-500/10 text-bb-warning'
                    }`}
                    title={`Distinct storage media: ${g.mediaTypes.join(', ')}`}
                  >
                    Media: {g.mediaTypes.length}/2 ({g.mediaTypes.join(', ')})
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 border ${
                      g.hasOffsiteCopy
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-bb-success'
                        : 'border-amber-500/35 bg-amber-500/10 text-bb-warning'
                    }`}
                    title="Offsite means at least one synced copy resides on a cloud sync destination (OneDrive, Google Drive, Dropbox, iCloud, or NordLocker)."
                  >
                    Offsite: {g.hasOffsiteCopy ? 'Yes' : 'No'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="truncate font-mono">
                    {g.latestSnapshotAt
                      ? `Last ${formatTimeAgo(g.latestSnapshotAt)}${g.latestFormat ? ` · ${formatBackupMethod(g.latestFormat)}` : ''}${g.latestFileCount !== undefined ? ` · ${g.latestFileCount.toLocaleString()} files` : ''}`
                      : 'No verified backup yet for this group'}
                  </span>
                  {g.enabled && (
                    <button
                      disabled={liveState.active || missingKey}
                      onClick={() => onRunBackup({ sourceGroupIds: [g.sourceGroupId] })}
                      className="rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-2 py-0.5 text-[10px] font-mono text-bb-info shrink-0"
                      title={`Run a backup for "${g.sourceGroupName}" right now`}
                    >
                      Back Up Group
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pending Verification Approvals (Live-Changed Files During Backup) */}
      {pendingApprovals.length > 0 && (
        <div className="bb-card border-amber-500/50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-bb-warning flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                {pendingApprovals.length} Completed Backup(s) Awaiting Live-Change Approval
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                All files copied cleanly with zero corruption, zero missing files, and zero extra files — only the file(s) below changed live on disk while running. Approve to re-verify those file(s) and publish immediately (seconds), or discard &amp; clear staging.
              </p>
            </div>
            <button
              onClick={() => onNavigate('setup')}
              className="text-[11px] font-mono text-bb-info hover:text-bb-info"
            >
              Change Policy in Setup →
            </button>
          </div>
          <div className="space-y-2.5">
            {pendingApprovals.map((ap) => {
              const busy = approvalBusyId === ap.id;
              const expanded = expandedApprovalId === ap.id;
              const shownFiles = expanded ? ap.liveChangedFiles : ap.liveChangedFiles.slice(0, 6);
              return (
                <div key={ap.id} className="bb-elevated rounded-lg p-3 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-100">{ap.sourceGroupName}</span>
                        <StatusBadge label={ap.kind === 'plain-copy' ? 'PLAIN COPY' : 'ENCRYPTED ARCHIVE'} tone="sky" dot={false} />
                        <StatusBadge label={`${ap.liveChangedFiles.length} live-changed`} tone="amber" dot={false} />
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Target: <span className="font-mono text-slate-300">{ap.destinationName}</span> · {ap.totalFiles.toLocaleString()} total files · {formatTimeAgo(ap.createdAt)}
                      </div>
                      <div className="text-[11px] text-bb-warning/90 mt-1">{ap.reason}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        disabled={busy || liveState.active}
                        onClick={() => void handleApprovePending(ap.id)}
                        className="rounded-md bg-emerald-500 hover:bg-emerald-400 text-bb-on-accent font-semibold px-3 py-1.5 text-xs disabled:opacity-40"
                      >
                        {busy
                          ? 'Re-verifying...'
                          : ap.kind === 'plain-copy'
                            ? 'Approve, Re-verify & Publish'
                            : 'Approve & Deliver'}
                      </button>
                      <button
                        disabled={busy || liveState.active}
                        onClick={() => void handleDiscardPending(ap.id, true)}
                        className="rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-bb-danger px-2.5 py-1.5 text-xs disabled:opacity-40 flex items-center gap-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Discard &amp; Clear
                      </button>
                    </div>
                  </div>
                  <div className="rounded bg-slate-950/70 border border-slate-800/80 p-2 font-mono text-[11px] text-slate-300 space-y-0.5">
                    {shownFiles.map((f) => (
                      <div key={f.relPath} className="truncate">
                        • {f.relPath}
                      </div>
                    ))}
                    {ap.liveChangedFiles.length > 6 && (
                      <button
                        onClick={() => setExpandedApprovalId(expanded ? null : ap.id)}
                        className="text-bb-info hover:text-bb-info pt-1 text-[10px]"
                      >
                        {expanded ? 'Show fewer files' : `Show all ${ap.liveChangedFiles.length} live-changed files...`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Resumable Pending Deliveries Banner (Recover halfway jobs without re-scanning/re-encrypting!) */}
      {pendingDeliveries.length > 0 && (
        <div className="bb-card border-sky-500/40 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-bb-info">
                {pendingDeliveries.length} Resumable Verified Backup(s) Ready to Finish Delivery
              </div>
              <p className="text-xs text-slate-400">
                These encrypted archives already passed verification. Resume copying to pending/reattached destinations without re-scanning or re-compressing.
              </p>
            </div>
            <button
              onClick={async () => {
                const res = await window.backupsPro?.resumePendingDelivery();
                if (res) {
                  onToast?.(
                    'Pending Deliveries Resumed ✓',
                    `Resumed ${res.resumed} delivery checkpoint(s). Remaining: ${res.remaining}.`,
                    res.warnings.length ? 'warning' : 'success'
                  );
                }
                onRefresh();
              }}
              className="rounded-md bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-3 py-1.5 text-xs"
            >
              Resume All Pending
            </button>
          </div>
          <div className="space-y-1.5">
            {pendingDeliveries.map((cp) => (
              <div key={cp.id} className="bb-elevated rounded p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <div className="min-w-0">
                  <span className="text-slate-200 font-semibold">{cp.sourceGroupName}</span>
                  <span className="text-slate-400"> · {formatTimeAgo(cp.createdAt)} · {cp.pendingDestinationIds.length} destination(s) pending</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={async () => {
                      const res = await window.backupsPro?.resumePendingDelivery(cp.id);
                      if (res) {
                        onToast?.(
                          'Pending Delivery Resumed ✓',
                          `Delivered "${cp.sourceGroupName}". Remaining: ${res.remaining}.`,
                          res.warnings.length ? 'warning' : 'success'
                        );
                      }
                      onRefresh();
                    }}
                    className="rounded border border-sky-500/40 px-2 py-0.5 text-[11px] text-bb-info hover:bg-sky-500/15"
                  >
                    Resume
                  </button>
                  <button
                    onClick={async () => {
                      await window.backupsPro?.discardPendingDelivery(cp.id);
                      onToast?.('Pending Delivery Discarded', `Removed checkpoint for "${cp.sourceGroupName}".`, 'info');
                      onRefresh();
                    }}
                    className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-400 hover:text-bb-danger"
                  >
                    Discard
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Staging Data Visibility & Failed-Job Cleanup (compact 1-line bar when clean; expands automatically if leftover exists) */}
      {measuredStaging.length === 0 ? (
        <div className="bb-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <StatusBadge label="STAGING CLEAN" tone="emerald" dot={false} tooltip={`Staging folder (${data.dirs.stagingDir}) and connected drives have zero leftover failed-job or resume folders.`} />
            <span className="text-slate-400 truncate">
              No leftover temporary or interrupted staging folders detected.
            </span>
          </div>
          <button
            disabled={stagingBusy}
            onClick={() => void measureStagingSizes()}
            className="rounded border border-slate-700 px-2.5 py-1 text-[11px] font-mono text-slate-300 hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1 shrink-0"
          >
            <RefreshCw className={`h-3 w-3 ${stagingBusy ? 'animate-spin' : ''}`} />
            {stagingBusy ? 'Scanning...' : 'Re-scan Staging'}
          </button>
        </div>
      ) : (
      <div className="bb-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Staging Data &amp; Failed-Job Cleanup</h2>
            <p className="text-[11px] text-slate-400">
              Temporary workspaces on your staging drive ({data.dirs.stagingDir}) and resumable <code>.bb-resume-*</code> folders on connected drives. Published backups and source folders are never touched.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={stagingBusy}
              onClick={() => void measureStagingSizes()}
              className="rounded border border-slate-700 px-2.5 py-1 text-xs font-mono text-slate-300 hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1"
            >
              <RefreshCw className={`h-3 w-3 ${stagingBusy ? 'animate-spin' : ''}`} />
              {stagingBusy ? 'Scanning...' : 'Measure Sizes'}
            </button>
            <button
              disabled={stagingBusy || liveState.active}
              onClick={() => void handleClearAllStaging()}
              className="rounded border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-xs font-mono text-bb-danger disabled:opacity-40 flex items-center gap-1"
            >
              <Trash2 className="h-3 w-3" />
              Clear All ({measuredStaging.length})
            </button>
          </div>
        </div>
          <div className="space-y-2">
            {measuredStaging.map((item) => (
              <div key={item.id} className="bb-elevated rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusBadge
                      label={
                        item.kind === 'destination-resume'
                          ? 'DESTINATION RESUME'
                          : item.kind === 'local-staging'
                            ? 'LOCAL STAGING'
                            : item.kind === 'pending-delivery'
                              ? 'PENDING ARCHIVE'
                              : 'APPROVAL DATA'
                      }
                      tone={item.kind === 'destination-resume' || item.kind === 'pending-approval' ? 'amber' : 'sky'}
                      dot={false}
                    />
                    <span className="text-xs font-semibold text-slate-200 truncate">{item.label}</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate" title={item.path}>
                    {item.path}
                  </div>
                  <div className="text-[11px] text-slate-400 flex flex-wrap gap-2">
                    <span>Updated {formatTimeAgo(item.modifiedAt)}</span>
                    {item.sizeBytes !== undefined && (
                      <span className="font-mono text-bb-info">
                        · {formatBytesUi(item.sizeBytes)} ({(item.fileCount ?? 0).toLocaleString()} items)
                      </span>
                    )}
                    {item.note && <span className="text-slate-500">· {item.note}</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => void window.backupsPro?.openPath(item.path)}
                    className="rounded border border-slate-700 px-2 py-1 text-[11px] font-mono text-slate-300 hover:bg-slate-800 flex items-center gap-1"
                    title="Open folder"
                  >
                    <FolderOpen className="h-3 w-3" />
                    Open
                  </button>
                  <button
                    disabled={stagingBusy || liveState.active}
                    onClick={() => void handleClearOneStaging(item)}
                    className="rounded border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-[11px] font-mono text-bb-danger disabled:opacity-40 flex items-center gap-1"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                </div>
              </div>
            ))}
          </div>
      </div>
      )}

      {/* Multi-Machine Fleet Status + Destinations At-a-Glance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bb-card p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <span>Multi-Machine Fleet Status</span>
                <InfoTip text="Shows backup freshness and scheduled-job health for every Windows & Linux computer linked via Channel A (shared drives) or Channel B (Private Config Git Repo)." />
              </h2>
              <p className="text-[11px] text-slate-400">
                Backup &amp; scheduled job status across all your Windows and Linux machines via shared drives and Config Sync
              </p>
            </div>
            <StatusBadge label={`${fleet.length} machine(s)`} tone="sky" dot={false} />
          </div>
          <div className="space-y-2.5">
            {fleet.map((m) => {
              const isLocal = m.machineId === config.machine.machineId;
              const ageHrs = m.lastSuccessfulBackupAt
                ? (Date.now() - new Date(m.lastSuccessfulBackupAt).getTime()) / 3600_000
                : Infinity;
              const stale = ageHrs > (m.staleAfterHours || 36);
              const scheds = m.schedules ?? [];
              return (
                <div key={m.machineId} className="bb-elevated rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <OsLogo os={m.os} className="h-5 w-5 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono font-semibold truncate">{m.machineName}</span>
                          {isLocal && <StatusBadge label="THIS PC" tone="violet" dot={false} />}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {m.totalSnapshots} snaps · {formatBytesUi(m.totalBackupBytes)} · via {m.discoveredVia ?? 'Local'}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <StatusBadge
                        label={stale ? `STALE (${formatTimeAgo(m.lastSuccessfulBackupAt)})` : formatTimeAgo(m.lastSuccessfulBackupAt)}
                        tone={stale ? 'amber' : 'emerald'}
                      />
                      {m.keyId && <div className="text-[10px] font-mono text-slate-500 mt-1">key:{m.keyId}</div>}
                    </div>
                  </div>
                  {scheds.length > 0 && (
                    <div className="border-t border-slate-800/80 pt-2 space-y-1">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        Scheduled Jobs ({scheds.filter((s) => s.enabled && s.healthy).length}/{scheds.filter((s) => s.enabled).length} healthy)
                      </div>
                      {scheds.map((s) => (
                        <div key={s.id} className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-mono">
                          <span className="text-slate-300 truncate">{s.name}</span>
                          <div className="flex items-center gap-1.5">
                            <span className="text-slate-500">
                              {s.lastRunAt ? `Last ${formatTimeAgo(s.lastRunAt)}` : 'Never ran'}
                              {s.nextRunAt ? ` · Next ${s.nextRunAt.slice(5, 16).replace('T', ' ')}` : ''}
                            </span>
                            <StatusBadge
                              label={!s.enabled ? 'PAUSED' : s.healthy ? (s.lastRunStatus?.toUpperCase() ?? s.state) : 'ISSUE'}
                              tone={!s.enabled ? 'slate' : s.healthy ? 'emerald' : 'rose'}
                              dot={false}
                              tooltip={s.issues?.length ? s.issues.join(' ') : `${s.name}: ${s.state}`}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Destinations (Including Detached External Drives!) */}
        <div className="bb-card p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <span>Destinations &amp; External Drives</span>
                <InfoTip text="Every configured cloud sync destination and anchored USB hard drive. External drives stay listed with their last-seen timestamp even when detached." />
              </h2>
              <p className="text-[11px] text-slate-400">
                Cloud drives and registered external hard drives (visible even when detached)
              </p>
            </div>
            <button
              onClick={() => onNavigate('destinations')}
              className="text-xs font-mono text-bb-info hover:text-bb-info"
            >
              Manage →
            </button>
          </div>
          {config.profile.destinations.length === 0 ? (
            <div className="bb-elevated rounded-lg p-5 text-center text-xs text-slate-400">
              No destinations configured yet. Click <span className="font-mono text-bb-info">Manage →</span> to auto-detect Google Drive, OneDrive, iCloud, NordLocker, and External USB Drives.
            </div>
          ) : (
            <div className="space-y-2.5">
              {config.profile.destinations.map((dest) => {
                const extMatch = dest.driveId
                  ? externalDrives.find((e) => e.registry.driveId === dest.driveId)
                  : undefined;
                const isConnected = dest.type === 'external-drive' ? Boolean(extMatch?.connected) : dest.enabled;
                return (
                  <div key={dest.id} className="bb-elevated rounded-lg p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <ProviderLogo type={dest.type} connected={isConnected} className="h-6 w-6 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{dest.name}</div>
                        <div className="text-[11px] font-mono text-slate-400 truncate">
                          {dest.type === 'external-drive'
                            ? extMatch?.connected
                              ? `${extMatch.currentRootPath}\\${dest.subpath} · ${formatBytesUi(extMatch.registry.freeBytes)} free`
                              : `Detached · Last seen ${formatTimeAgo(extMatch?.registry.lastSeenAt)} (${extMatch?.registry.lastMountPoint ?? 'USB'})`
                            : `${config.machine.destinationBindings[dest.id] || 'Auto-detect'} / ${dest.subpath}`}
                        </div>
                      </div>
                    </div>
                    <StatusBadge
                      label={
                        !dest.enabled
                          ? 'DISABLED'
                          : dest.type === 'external-drive'
                            ? isConnected
                              ? 'ATTACHED'
                              : 'DETACHED'
                            : 'READY'
                      }
                      tone={!dest.enabled ? 'slate' : isConnected ? 'emerald' : 'amber'}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent Runs Activity Feed */}
      <div className="bb-card p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold">Recent Backup Runs (GUI & Headless OS Scheduler)</h2>
          <button
            onClick={() => onNavigate('backups')}
            className="text-xs font-mono text-bb-info hover:text-bb-info"
          >
            All Backups →
          </button>
        </div>
        {runs.length === 0 ? (
          <div className="text-xs font-mono text-slate-500 py-4 text-center">No runs recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] font-mono text-slate-500 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Trigger</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {runs.slice(0, 8).map((r) => (
                  <tr key={r.id} className="hover:bg-slate-800/30 align-top">
                    <td className="py-2 pr-3 font-mono text-slate-400 whitespace-nowrap">
                      {r.startedAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-300 whitespace-nowrap">{r.trigger}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <StatusBadge
                        label={r.status.toUpperCase()}
                        tone={
                          r.status === 'success' || r.status === 'unchanged'
                            ? 'emerald'
                            : r.status === 'failed'
                              ? 'rose'
                              : r.status === 'running'
                                ? 'sky'
                                : 'amber'
                        }
                      />
                    </td>
                    <td className="py-2 text-slate-300 space-y-1">
                      <div>{r.summary}</div>
                      {r.warnings.length > 0 && (
                        <div className="space-y-0.5 pt-0.5">
                          {r.warnings.map((w, idx) => (
                            <div
                              key={idx}
                              className="text-[11px] text-bb-warning/95 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1 break-words"
                            >
                              ⚠ {w}
                            </div>
                          ))}
                        </div>
                      )}
                      {r.error && !r.summary.includes(r.error) && (
                        <div className="text-[11px] text-bb-danger bg-rose-500/10 border border-rose-500/25 rounded px-2 py-1 break-words">
                          {r.error}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
