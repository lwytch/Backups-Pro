import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  AppConfig,
  BackupExecutionResult,
  BackupFormat,
  BackupRunRecord,
  ExternalScheduleInfo,
  LiveRunState,
  ScheduleBackupStrategy,
  ScheduleConfig,
} from '@backups-pro/core';
import { ProviderLogo } from '../components/BrandLogos';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';
import { formatBackupMethod } from '../types/bridge';
import { resolveSourceSelection } from '@backups-pro/core/source-selection';
import { formatRetentionPolicy, resolveEffectiveRetention } from '@backups-pro/core/retention';
import { FileSelectionControl, type FileSelectionDraft } from '../components/FileSelectionControl';
import { RetentionPolicyControl } from '../components/RetentionPolicyControl';
import { BackupPreview } from '../components/BackupPreview';

const field = 'rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500';
const btn = 'rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-800/80 disabled:opacity-40 inline-flex items-center gap-1.5';
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const localTime = (v?: string) => (v ? new Date(v).toLocaleString() : '—');

function strategyLabel(strategy?: ScheduleBackupStrategy): string {
  switch (strategy) {
    case 'weekly-full-daily-diff':
      return 'WEEKLY FULL + DAILY DIFF';
    case 'full':
      return 'ALWAYS FULL';
    case 'differential':
      return 'ALWAYS DIFF';
    default:
      return 'GROUP DEFAULT';
  }
}

export function SchedulesPage({
  config,
  externalSchedules,
  liveState,
  runs,
  onRefresh,
  onNavigate,
  onOpenLogs,
  onToast,
}: {
  config: AppConfig;
  externalSchedules: ExternalScheduleInfo[];
  liveState: LiveRunState;
  runs: BackupRunRecord[];
  onRefresh: () => Promise<void>;
  onNavigate?: (tab: string) => void;
  onOpenLogs?: () => void;
  onToast?: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const [jobs, setJobs] = useState(config.profile.schedules);
  const [tasks, setTasks] = useState(externalSchedules);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [inspected, setInspected] = useState(false);
  const [previewJob, setPreviewJob] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, BackupExecutionResult>>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});
  const configSignature = JSON.stringify(config);
  useEffect(() => setPreviews({}), [configSignature]);
  const dirty = JSON.stringify(jobs) !== JSON.stringify(config.profile.schedules);
  const bridge = window.backupsPro!;
  const windows = config.machine.os === 'windows';
  const sanitizeJobSlug = (raw: string) =>
    raw.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-_.]+|[-_.]+$/g, '').slice(0, 32) || 'default';

  useEffect(() => {
    if (!dirty) setJobs(config.profile.schedules);
  }, [config.profile.schedules, dirty]);

  const inspect = async () => {
    try {
      setTasks(await bridge.inspectSchedules());
      setInspected(true);
      setError('');
    } catch (err) {
      setInspected(false);
      setError(String(err));
    }
  };

  useEffect(() => {
    void inspect();
    const timer = setInterval(() => void inspect(), 60000);
    return () => clearInterval(timer);
  }, []);

  const edit = (id: string, patch: Partial<ScheduleConfig>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
    setPreviews(prev => { const next = { ...prev }; delete next[id]; return next; });
    setPreviewErrors(prev => ({ ...prev, [id]: '' }));
  };

  const selectionPatch = (selection: FileSelectionDraft): Partial<ScheduleConfig> => ({
    fileSelectionOverride: selection.mode,
    excludeDirectoriesOverride: selection.excludeDirectories,
    excludeFileNamesOverride: selection.excludeFileNames,
  });

  const previewSelection = async (job: ScheduleConfig, selection: FileSelectionDraft) => {
    const draft = { ...job, ...selectionPatch(selection) };
    const changed = (job.fileSelectionOverride ?? 'inherit') !== selection.mode ||
      JSON.stringify(job.excludeDirectoriesOverride ?? []) !== JSON.stringify(selection.excludeDirectories) ||
      JSON.stringify(job.excludeFileNamesOverride ?? []) !== JSON.stringify(selection.excludeFileNames);
    if (changed) edit(job.id, selectionPatch(selection));
    setPreviews(prev => { const next = { ...prev }; delete next[job.id]; return next; });
    setPreviewErrors(prev => ({ ...prev, [job.id]: '' }));
    setPreviewJob(job.id);
    try {
      const result = await bridge.runBackup({ dryRun: true, previewSchedule: draft });
      setPreviews(prev => ({ ...prev, [job.id]: result }));
    } catch (err) {
      setPreviewErrors(prev => ({ ...prev, [job.id]: err instanceof Error ? err.message : String(err) }));
    } finally {
      setPreviewJob(null);
    }
  };

  const add = () => {
    setJobs((prev) => [
      ...prev,
      {
        id: 'job-' + crypto.randomUUID().slice(0, 8),
        name: 'Nightly Backup (Weekly Full + Daily Diff)',
        enabled: true,
        cadence: 'daily',
        time: '02:00',
        dayOfWeek: 0,
        fullBackupDayOfWeek: 0,
        sourceGroupIds: [],
        formatOverride: 'inherit',
        fileSelectionOverride: 'inherit',
        backupModeOverride: 'weekly-full-daily-diff',
        destinationIdsOverride: [],
        catchUpOnLogon: true,
        catchUpOnUnlock: false,
        skipIfAlreadyBackedUpToday: true,
        maxRuntimeHours: 6,
      },
    ]);
    onToast?.('Draft Job Added', 'Configure the schedule below, then click "Save & apply changes to OS".', 'info');
  };

  const action = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await work();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      onToast?.('Automatic Job Error', msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const apply = () =>
    action(async () => {
      const result = await bridge.syncSchedules(jobs);
      setJobs(result.schedules);
      await onRefresh();
      await inspect();
      const summary = `Saved & applied to ${result.engine} (${result.synced.length} active silent background job${result.synced.length === 1 ? '' : 's'}).`;
      setMessage(summary);
      onToast?.('Automatic Jobs Applied ✓', summary, 'success');
    });

  const resolveGroupDestinationsLabel = (destIds: string[]): string => {
    const enabledDests = config.profile.destinations.filter((d) => d.enabled);
    const active = destIds.length === 0 ? enabledDests : enabledDests.filter((d) => destIds.includes(d.id));
    if (active.length === 0) return 'No enabled destinations';
    return active.map((d) => d.name).join(', ');
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-bb-info" />
            Automatic Jobs
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {windows
              ? 'Registered directly with Windows Task Scheduler to run silently in the background (zero Command Prompt popups), live-traceable inside Backups Pro.'
              : 'Registered with systemd --user timers (or cron fallback) to run silently in the background, live-traceable inside Backups Pro.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button className={btn} onClick={add} disabled={busy}>
            <Plus className="h-3.5 w-3.5" />
            Add job
          </button>
          <button
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 transition-colors ${
              dirty
                ? 'bg-amber-400 hover:bg-amber-300 text-bb-on-accent shadow-lg shadow-amber-500/20'
                : 'bg-sky-500 hover:bg-sky-400 text-bb-on-accent shadow-lg shadow-sky-500/15'
            }`}
            onClick={() => void apply()}
            disabled={busy}
          >
            <Save className="h-3.5 w-3.5" />
            {busy ? 'Applying...' : dirty ? 'Save & apply changes to OS' : 'Save & apply jobs'}
          </button>
        </div>
      </div>

      {/* Unsaved / Status / Error Alerts */}
      {dirty && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-bb-warning flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-bb-warning shrink-0" />
            You have unsaved schedule changes. Click <strong>Save &amp; apply changes to OS</strong> so {windows ? 'Windows Task Scheduler' : 'systemd / cron'} receives your updated schedule.
          </span>
        </div>
      )}
      {message && (
        <div role="status" className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs text-bb-success flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-bb-danger">
          {error}
        </div>
      )}

      {/* Live Run Strip + Collapsible History */}
      <div className="bb-card p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">{liveState.active ? 'Running now (live traceable)' : 'Background Runner Status'}</h2>
            <StatusBadge
              label={liveState.active ? liveState.stage.toUpperCase() : 'IDLE'}
              tone={liveState.active ? 'sky' : 'slate'}
            />
          </div>
          {onOpenLogs && (
            <button className={btn} onClick={onOpenLogs}>
              <Terminal className="h-3.5 w-3.5 text-bb-info" />
              {liveState.active ? 'Watch Live Log' : 'Open Logs'}
            </button>
          )}
        </div>
        {liveState.active ? (
          <p className="text-xs font-mono text-bb-info break-words">
            {jobs.find((j) => j.id === liveState.scheduleId)?.name ?? liveState.trigger} · {liveState.message}
          </p>
        ) : runs[0] ? (
          <p className="text-xs text-slate-400">
            Latest run: <span className="font-mono text-slate-300">{localTime(runs[0].startedAt)}</span> ·{' '}
            <span className="uppercase font-mono text-slate-200">{runs[0].status}</span> · {runs[0].summary}
          </p>
        ) : (
          <p className="text-xs text-slate-500">No backup runs recorded yet.</p>
        )}
        {runs.length > 0 && (
          <details className="pt-1 border-t border-slate-800/70">
            <summary className="cursor-pointer text-xs font-mono text-slate-400 hover:text-slate-200">
              Recent job history ({Math.min(runs.length, 12)} runs)
            </summary>
            <div className="mt-2.5 space-y-1.5 max-h-48 overflow-y-auto">
              {runs.slice(0, 12).map((run) => (
                <div key={run.id} className="bb-elevated rounded px-2.5 py-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-200">
                      {jobs.find((j) => j.id === run.scheduleId)?.name ?? run.scheduleId ?? run.trigger}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {localTime(run.startedAt)} · {run.status.toUpperCase()}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 break-words mt-0.5">{run.error || run.summary}</div>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>

      {/* Scheduled Jobs List */}
      {jobs.length === 0 ? (
        <div className="bb-card p-6 text-center space-y-1.5">
          <div className="text-sm font-semibold text-slate-200">No automatic jobs configured yet</div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Click <strong>+ Add job</strong> above to schedule silent background backups on{' '}
            {windows ? 'Windows Task Scheduler' : 'Linux systemd / cron'} (create a Source Group under{' '}
            <strong>Sources &amp; Git</strong> first if you haven&apos;t yet).
          </p>
        </div>
      ) : (
      <div className="space-y-4">
        {jobs.map((job) => {
          const slug = sanitizeJobSlug(job.id);
          const task = tasks.find(
            (t) =>
              t.taskName === 'BackupsPro-' + slug ||
              t.taskName === 'BackupsPro-' + job.id ||
              t.taskName === 'backups-pro-' + slug + '.timer' ||
              t.taskName === 'backups-pro-' + job.id + '.timer' ||
              t.id === 'cron:' + job.id,
          );
          const savedJob = config.profile.schedules.find((s) => s.id === job.id);
          const jobPendingSave = JSON.stringify(job) !== JSON.stringify(savedJob);
          const strategy: ScheduleBackupStrategy = job.backupModeOverride ?? 'inherit';
          const isWeeklyFullDailyDiff = strategy === 'weekly-full-daily-diff';
          const fullDay = job.fullBackupDayOfWeek ?? 0;
          const hasDestOverride = Boolean(job.destinationIdsOverride?.length);

          const statusTooltip = !inspected
            ? 'Checking the live OS task scheduler...'
            : !task
              ? job.enabled
                ? 'This job is not registered in the OS scheduler yet. Click "Save & apply jobs" at the top right to register it.'
                : 'This job is paused and unregistered from the OS scheduler.'
              : task.healthy
                ? `Registered and healthy in ${task.engine}. ${task.triggerSummary ?? ''}`
                : task.issues.join(' ');

          return (
            <fieldset disabled={busy || Boolean(previewJob)} key={job.id} className="bb-card p-5 space-y-4">
              {/* Job Card Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
                <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
                  <input
                    type="checkbox"
                    checked={job.enabled}
                    onChange={(e) => edit(job.id, { enabled: e.target.checked })}
                    title="Enable or pause this automatic job (click Save & apply jobs to update OS)"
                  />
                  <input
                    className={`${field} font-semibold text-sm flex-1 max-w-sm ${job.enabled ? 'text-slate-100' : 'text-slate-500 line-through'}`}
                    value={job.name}
                    onChange={(e) => edit(job.id, { name: e.target.value })}
                    aria-label="Job name"
                  />
                  <StatusBadge
                    label={strategyLabel(strategy)}
                    tone={isWeeklyFullDailyDiff ? 'violet' : strategy === 'differential' ? 'sky' : 'slate'}
                    dot={false}
                    tooltip="Backup strategy used when this schedule fires."
                  />
                </div>
                <div className="flex items-center gap-2">
                  {jobPendingSave && (
                    <StatusBadge
                      label="Unsaved"
                      tone="amber"
                      tooltip="Local changes have not been written to Windows Task Scheduler / Linux systemd yet. Click 'Save & apply jobs' above."
                    />
                  )}
                  <StatusBadge
                    label={
                      !inspected
                        ? 'Checking OS...'
                        : task
                          ? `${task.state}${task.healthy ? '' : ' (Attention)'}`
                          : job.enabled
                            ? 'Not registered yet'
                            : 'Paused'
                    }
                    tone={task?.healthy ? 'emerald' : job.enabled ? 'amber' : 'slate'}
                    tooltip={statusTooltip}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setJobs((prev) => prev.filter((s) => s.id !== job.id));
                      onToast?.('Job Marked for Removal', `Removed "${job.name}" from draft. Click "Save & apply changes to OS" to unregister it.`, 'warning');
                    }}
                    className="p-1.5 rounded text-slate-500 hover:text-bb-danger hover:bg-rose-500/10"
                    title="Remove this automatic job"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Explicit Attention Explanation Box (no mystery orange badges!) */}
              {task && !task.healthy && task.issues.length > 0 && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 space-y-1">
                  <div className="text-xs font-semibold text-bb-warning flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Why this scheduled task needs attention:
                  </div>
                  {task.issues.map((issue, idx) => (
                    <div key={idx} className="text-[11px] text-bb-warning/90 leading-relaxed">
                      • {issue}
                    </div>
                  ))}
                </div>
              )}

              {/* Section 1: Schedule & Backup Strategy */}
              <div className="bb-elevated rounded-lg p-3.5 space-y-3">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  1. Schedule &amp; Backup Strategy
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium flex items-center gap-1">
                      <span>Backup strategy</span>
                      <InfoTip text="Choose 'Weekly Full + Daily Differential' to run one complete Base Full snapshot per week and fast changed-files-only Differentials on all other days (auto-promotes to Full if your PC missed the Full day)." />
                    </span>
                    <select
                      className={`${field} w-full font-mono text-[11px]`}
                      value={strategy}
                      onChange={(e) => {
                        const nextStrat = e.target.value as ScheduleBackupStrategy;
                        edit(job.id, {
                          backupModeOverride: nextStrat,
                          ...(nextStrat === 'weekly-full-daily-diff'
                            ? { cadence: 'daily', fullBackupDayOfWeek: job.fullBackupDayOfWeek ?? 0 }
                            : {}),
                        });
                      }}
                    >
                      <option value="weekly-full-daily-diff">Weekly Full + Daily Diff (Recommended)</option>
                      <option value="inherit">Use each group&apos;s mode (Inherit)</option>
                      <option value="full">Always Full Snapshot</option>
                      <option value="differential">Always Differential (auto-Full per group)</option>
                    </select>
                  </label>

                  {isWeeklyFullDailyDiff ? (
                    <label className="space-y-1">
                      <span className="text-slate-300 font-medium flex items-center gap-1">
                        <span>Weekly Full day</span>
                        <InfoTip text="Runs a complete Base Full snapshot on this day every week; the other 6 days run fast Differentials against it." />
                      </span>
                      <select
                        className={`${field} w-full`}
                        value={fullDay}
                        onChange={(e) => edit(job.id, { fullBackupDayOfWeek: Number(e.target.value), cadence: 'daily' })}
                      >
                        {dayNames.map((d, i) => (
                          <option key={d} value={i}>
                            {d} (Full) · Other days Diff
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label className="space-y-1">
                      <span className="text-slate-300 font-medium block">Frequency</span>
                      <div className="flex gap-1.5">
                        <select
                          className={`${field} flex-1`}
                          value={job.cadence}
                          onChange={(e) => edit(job.id, { cadence: e.target.value as ScheduleConfig['cadence'] })}
                        >
                          <option value="daily">Daily</option>
                          <option value="weekly">Weekly</option>
                        </select>
                        {job.cadence === 'weekly' && (
                          <select
                            className={`${field} flex-1`}
                            value={job.dayOfWeek ?? 0}
                            onChange={(e) => edit(job.id, { dayOfWeek: Number(e.target.value) })}
                          >
                            {dayNames.map((d, i) => (
                              <option key={d} value={i}>
                                {d.slice(0, 3)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </label>
                  )}

                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium block">Run time (local)</span>
                    <input
                      className={`${field} w-full font-mono`}
                      type="time"
                      value={job.time}
                      onChange={(e) => edit(job.id, { time: e.target.value })}
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium flex items-center gap-1">
                      <span>Backup method</span>
                      <InfoTip text="Keep 'Use each group’s method' so every Source Group uses its configured format, or pick a specific format to override it for this scheduled job." />
                    </span>
                    <select
                      className={`${field} w-full font-mono text-[11px]`}
                      value={job.formatOverride ?? 'inherit'}
                      onChange={(e) => edit(job.id, { formatOverride: e.target.value as BackupFormat | 'inherit' })}
                    >
                      <option value="inherit">Use each group&apos;s method</option>
                      <option value="tar-zst-bbx">Native AEAD (.tar.zst.bbx)</option>
                      <option value="7z-bbx">7-Zip AEAD (.7z.bbx)</option>
                      <option value="7z-aes256">Classic 7-Zip AES-256 (.7z)</option>
                      <option value="plain-copy">Plain File Copy (Unencrypted)</option>
                      <option value="restic">Restic (Local/USB/NAS only)</option>
                    </select>
                  </label>
                </div>

                {/* 7-Day Visual Plan Strip */}
                <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400">Weekly run preview at <span className="font-mono text-slate-200">{job.time}</span>:</span>
                    <label className="inline-flex items-center gap-1.5 text-slate-400">
                      <span>Max runtime</span>
                      <InfoTip text="Maximum hours the OS scheduler lets this backup run before stopping it (prevents runaway tasks)." align="right" />
                      <input
                        className={`${field} w-14 py-0.5 text-[11px] font-mono text-center`}
                        type="number"
                        min={1}
                        max={168}
                        value={job.maxRuntimeHours}
                        onChange={(e) => edit(job.id, { maxRuntimeHours: Math.max(1, Math.min(168, Number(e.target.value) || 6)) })}
                      />
                      <span>hrs</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5 text-center font-mono text-[10px]">
                    {dayShort.map((short, idx) => {
                      const runsToday = isWeeklyFullDailyDiff || job.cadence === 'daily' || (job.dayOfWeek ?? 0) === idx;
                      const label = !runsToday
                        ? '—'
                        : isWeeklyFullDailyDiff
                          ? idx === fullDay
                            ? 'FULL'
                            : 'DIFF'
                          : strategy === 'full'
                            ? 'FULL'
                            : strategy === 'differential'
                              ? 'DIFF'
                              : 'RUN';
                      const pillStyle =
                        label === 'FULL'
                          ? 'border-emerald-500/45 bg-emerald-500/15 text-bb-success'
                          : label === 'DIFF'
                            ? 'border-sky-500/45 bg-sky-500/15 text-bb-info'
                            : label === 'RUN'
                              ? 'border-violet-500/45 bg-violet-500/15 text-bb-accent'
                              : 'border-slate-800 bg-slate-950/40 text-slate-600';
                      return (
                        <div key={short} className={`rounded border py-1 px-1 ${pillStyle}`}>
                          <div className="text-[9px] opacity-80">{short}</div>
                          <div className="font-semibold">{label}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Section 2: Source Groups Included */}
              <div className="space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 inline-flex items-center gap-1.5">
                    <span>2. Source Groups Included ({job.sourceGroupIds.length === 0 ? 'All enabled groups' : `${job.sourceGroupIds.length} selected`})</span>
                    <InfoTip text="Choose which Source Groups this automatic job backs up. Leave unchecked/all-enabled to include every active Source Group automatically." />
                  </span>
                  {job.sourceGroupIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => edit(job.id, { sourceGroupIds: [] })}
                      className="text-[11px] font-mono text-bb-info hover:text-bb-info"
                    >
                      Use all enabled groups
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {config.profile.sourceGroups.map((g) => {
                    const isAutoGroups = job.sourceGroupIds.length === 0;
                    const checked = isAutoGroups ? g.enabled : job.sourceGroupIds.includes(g.id);
                    const effFmt =
                      job.formatOverride && job.formatOverride !== 'inherit' ? job.formatOverride : g.format;
                    const selection = resolveSourceSelection(config.profile, g, effFmt, job);
                    const groupDests = hasDestOverride
                      ? resolveGroupDestinationsLabel(job.destinationIdsOverride ?? [])
                      : resolveGroupDestinationsLabel(g.destinationIds);
                    const effDestList = config.profile.destinations.filter(
                      (d) =>
                        d.enabled &&
                        (hasDestOverride
                          ? job.destinationIdsOverride!.includes(d.id)
                          : g.destinationIds.length === 0 || g.destinationIds.includes(d.id))
                    );
                    const effRetSummaries = [
                      ...new Set(effDestList.map((d) => formatRetentionPolicy(resolveEffectiveRetention(d, g, job).policy))),
                    ];
                    return (
                      <label
                        key={g.id}
                        className={`bb-elevated rounded-lg px-3 py-2 flex items-start gap-2.5 cursor-pointer border transition-colors ${
                          checked ? 'border-sky-500/45 bg-sky-500/10' : 'border-slate-800/80 opacity-70 hover:opacity-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={checked}
                          onChange={() => {
                            const enabledIds = config.profile.sourceGroups.filter((x) => x.enabled).map((x) => x.id);
                            const current = isAutoGroups ? enabledIds : job.sourceGroupIds;
                            const next = current.includes(g.id)
                              ? current.filter((id) => id !== g.id)
                              : [...current, g.id];
                            edit(job.id, { sourceGroupIds: next });
                          }}
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="font-semibold text-slate-200 truncate">{g.name}</div>
                          <div className="text-[10px] font-mono text-slate-400 truncate">
                            {formatBackupMethod(effFmt)} · {selection.mode === 'all' ? 'All files' : selection.mode === 'development' ? 'Development exclusions' : 'Custom exclusions'}
                          </div>
                          {(config.machine.sourceBindings[g.id] ?? []).map(root => <div key={root} className="break-all text-[10px] text-slate-400">{root}</div>)}
                          <div className="text-[10px] text-slate-400 truncate">
                            Targets: <span className="text-slate-300">{groupDests}</span>
                            {effRetSummaries.length > 0 && (
                              <> · Retention: <span className="text-bb-info">{effRetSummaries.join(' / ')}</span></>
                            )}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {/* Collapsed Advanced Destination Override (only needed for rare split schedules) */}
                {config.profile.destinations.length > 0 && (
                  <details open={hasDestOverride} className="pt-1">
                    <summary className="cursor-pointer text-[11px] font-mono text-slate-400 hover:text-slate-200 inline-flex items-center gap-1.5">
                      <span>
                        Advanced: override target destinations for this job only{' '}
                        {hasDestOverride ? `(${job.destinationIdsOverride!.length} pinned)` : '(using each group’s destinations)'}
                      </span>
                      <InfoTip text="By default this job automatically writes to the destinations selected on each Source Group. Expand this ONLY if you want this specific schedule to target a different subset of drives (for example, cloud-only on weekdays and USB on weekends)." />
                    </summary>
                    <div className="mt-2 bb-elevated rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-slate-400">
                          {hasDestOverride ? 'Overriding group destinations for this schedule:' : 'Check drives below only if you want to override group destinations:'}
                        </span>
                        {hasDestOverride && (
                          <button
                            type="button"
                            onClick={() => edit(job.id, { destinationIdsOverride: [] })}
                            className="text-bb-info hover:text-bb-info"
                          >
                            Reset to group destinations
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                        {config.profile.destinations.map((d) => {
                          const checked = hasDestOverride ? job.destinationIdsOverride!.includes(d.id) : false;
                          return (
                            <label
                              key={d.id}
                              className={`rounded-md px-2.5 py-1.5 flex items-center gap-2 cursor-pointer border ${
                                checked ? 'border-emerald-500/45 bg-emerald-500/10' : 'border-slate-800/80 bg-slate-900/40'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const cur = job.destinationIdsOverride ?? [];
                                  const next = cur.includes(d.id) ? cur.filter((id) => id !== d.id) : [...cur, d.id];
                                  edit(job.id, { destinationIdsOverride: next });
                                }}
                              />
                              <ProviderLogo type={d.type} connected={d.enabled} className="h-3.5 w-3.5 shrink-0" />
                              <span className="text-[11px] truncate text-slate-200">{d.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </details>
                )}
              </div>

              {/* Section 3: File Selection Override */}
              <div className="bb-elevated rounded-lg p-3.5 space-y-3">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 inline-flex items-center gap-1.5">
                  <span>3. File Selection Override</span>
                  <InfoTip text="Leave on Inherit to use each Source Group's file selection, or override exclusions specifically for this automatic job." />
                </div>
                <FileSelectionControl
                  allowInherit
                  value={{ mode: job.fileSelectionOverride ?? 'inherit', excludeDirectories: job.excludeDirectoriesOverride ?? [], excludeFileNames: job.excludeFileNamesOverride ?? [] }}
                  defaults={{ directories: config.profile.defaultExcludeDirectories, filenames: config.profile.defaultExcludeFileNames }}
                  onChange={selection => edit(job.id, selectionPatch(selection))}
                  onPreview={selection => previewSelection(job, selection)}
                  previewing={previewJob === job.id}
                  disabled={liveState.active || busy}
                />
                <p className="text-xs text-slate-400">Preview uses this job&apos;s current method, strategy for today, groups, file selection and destinations. Save &amp; apply jobs to activate changes.</p>
                {previewErrors[job.id] && <p role="alert" className="text-xs text-bb-danger">{previewErrors[job.id]}</p>}
                {previews[job.id] && <BackupPreview result={previews[job.id]!} />}
              </div>

              {/* Section 4: Retention Limit Override */}
              <RetentionPolicyControl
                allowInherit
                label="4. Retention Limit Override"
                inheritLabel="Use group / destination retention policy (Inherit)"
                tooltip="Controls how many backups are kept when this automatic job runs. Precedence: Job override → Source Group override → Destination policy."
                value={job.retentionOverride}
                disabled={busy}
                onChange={(next) => edit(job.id, { retentionOverride: next })}
              />

              {/* Section 3: Catch-up Options, OS Verification & Action Footer */}
              <div className="pt-3 border-t border-slate-800/80 space-y-3">
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(job.catchUpOnLogon)}
                      onChange={(e) => edit(job.id, { catchUpOnLogon: e.target.checked })}
                    />
                    <span>{windows ? 'Catch up on sign-in' : 'Catch up on startup'}</span>
                    <InfoTip text="Runs 2 minutes after sign-in/boot if your computer was powered off during the scheduled run time." />
                  </label>
                  {windows && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(job.catchUpOnUnlock)}
                        onChange={(e) => edit(job.id, { catchUpOnUnlock: e.target.checked })}
                      />
                      <span>Catch up on unlock</span>
                      <InfoTip text="Also triggers 1 minute after unlocking Windows if today's backup has not yet run." />
                    </label>
                  )}
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(job.skipIfAlreadyBackedUpToday)}
                      onChange={(e) => edit(job.id, { skipIfAlreadyBackedUpToday: e.target.checked })}
                    />
                    <span>Skip groups already backed up today</span>
                    <InfoTip text="Prevents duplicate runs from sign-in/unlock catch-up triggers if a verified backup already succeeded today (never skips a scheduled weekly Full if only a Differential ran earlier)." />
                  </label>
                </div>

                {/* Live Registered OS Task Details */}
                <div className="bb-elevated rounded-lg px-3 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono">
                  {task ? (
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-slate-300 flex flex-wrap items-center gap-2">
                        <span>OS Task: <strong className="text-bb-info">{task.taskName}</strong></span>
                        {task.triggerSummary && <span className="text-slate-400">· {task.triggerSummary}</span>}
                      </div>
                      <div className="text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>Next: <span className="text-slate-200">{localTime(task.nextRunAt)}</span></span>
                        <span>Last: <span className="text-slate-200">{localTime(task.lastRunAt)}</span></span>
                        <span>Result: <span className={task.healthy ? 'text-bb-success' : 'text-bb-warning'}>{task.lastResultLabel ?? task.lastResult ?? '—'}</span></span>
                      </div>
                    </div>
                  ) : (
                    <span className="text-slate-400">
                      {job.enabled
                        ? 'Not yet registered in OS scheduler — click "Save & apply jobs" above.'
                        : 'Paused — unregistered from OS scheduler.'}
                    </span>
                  )}

                  <button
                    type="button"
                    className={btn}
                    disabled={dirty || !task?.enabled || liveState.active || task.engine === 'cron'}
                    title={
                      dirty
                        ? 'Click Save & apply jobs first before testing the OS task'
                        : 'Asks Windows Task Scheduler / systemd to start this registered job immediately so you can verify silent execution end-to-end'
                    }
                    onClick={() =>
                      void action(async () => {
                        await bridge.testSchedule(job.id);
                        const note = 'Run requested from the operating system — watch the Top Bar or Logs to trace it live.';
                        setMessage(note);
                        onToast?.('OS Task Triggered ✓', note, 'info');
                        await inspect();
                      })
                    }
                  >
                    <Play className="h-3 w-3 text-bb-info fill-current" />
                    Test registered OS job
                  </button>
                </div>
              </div>
            </fieldset>
          );
        })}
      </div>
      )}

      {/* Bottom 2-Column Row: OS Registrations + Setup Policy Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bb-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-semibold">Operating System Registrations</h2>
              <InfoTip text="Live readout straight from Windows Task Scheduler or Linux systemd/cron. Any mismatch between your saved settings and what the OS actually has registered is flagged here." />
            </div>
            <button
              className={btn}
              onClick={() =>
                void inspect().then(() =>
                  onToast?.('OS Tasks Inspected', 'Refreshed live OS scheduler status.', 'info')
                )
              }
            >
              <RefreshCw className="h-3 w-3" />
              Refresh
            </button>
          </div>
          {inspected && !tasks.length && <p className="text-xs text-slate-400">No registered backup tasks found in the OS scheduler.</p>}
          <div className="space-y-1.5">
            {tasks.map((t) => (
              <div key={t.id} className="bb-elevated rounded-md p-2.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-200">{t.taskName}</span>
                  <StatusBadge
                    label={t.healthy ? `${t.state} ✓` : `${t.state} (Attention)`}
                    tone={t.healthy ? 'emerald' : 'amber'}
                    tooltip={t.healthy ? `Healthy (${t.triggerSummary ?? t.engine})` : t.issues.join(' ')}
                  />
                </div>
                {t.triggerSummary && <div className="text-[11px] font-mono text-slate-400">{t.triggerSummary}</div>}
                {t.issues.length > 0 && (
                  <div className="text-[11px] text-bb-warning leading-relaxed">{t.issues.join(' ')}</div>
                )}
              </div>
            ))}
          </div>
          {tasks.some((t) => t.isLegacyTask) && (
            <button
              className={btn}
              onClick={() =>
                void action(async () => {
                  await bridge.removeLegacySchedules();
                  await inspect();
                  onToast?.('Legacy Schedule Removed ✓', 'Old scheduled task removed from OS scheduler.', 'success');
                })
              }
            >
              Remove legacy schedule
            </button>
          )}
        </div>

        <div className="bb-card p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Settings className="h-4 w-4 text-bb-info" />
                <h2 className="text-sm font-semibold">Notifications, Tray Startup &amp; Safety Defaults</h2>
              </div>
              <StatusBadge label="IN SETUP" tone="sky" dot={false} />
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              OS popup alerts, sign-in tray startup, staging folder, and global verification/live-change policies are managed centrally in{' '}
              <strong>Setup</strong> and inherited automatically by every scheduled job.
            </p>
            <div className="bb-elevated rounded-lg p-3 space-y-1.5 text-xs font-mono">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Verification default</span>
                <span className="text-slate-200">{config.profile.verificationMode}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Live-changed files</span>
                <span className="text-slate-200">{config.profile.liveChangePolicy ?? 'ask-approval'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Active OS alerts</span>
                <span className="text-bb-info">
                  {Object.values(config.profile.notifications).filter(Boolean).length} / 6 enabled
                </span>
              </div>
            </div>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('setup')}
              className="rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-mono text-bb-info self-start"
            >
              Configure Alerts, Tray &amp; Safety in Setup →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
