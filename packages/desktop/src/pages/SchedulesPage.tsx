import React, { useEffect, useState } from 'react';
import { Terminal } from 'lucide-react';
import type {
  AppConfig,
  BackupFormat,
  BackupMode,
  BackupRunRecord,
  ExternalScheduleInfo,
  LiveRunState,
  NotificationSettings,
  ScheduleConfig,
} from '@backup-bridge/core';
import { ProviderLogo } from '../components/BrandLogos';
import { StatusBadge } from '../components/StatusBadge';
import { formatBackupMethod } from '../types/bridge';

const field = 'rounded border border-slate-700 bg-slate-900 px-2 py-1.5';
const button = 'rounded border border-slate-600 px-3 py-1.5 text-xs hover:bg-slate-800 disabled:opacity-40';
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const localTime = (v?: string) => (v ? new Date(v).toLocaleString() : '—');
const alertLabels = {
  toastOnStart: 'Job started',
  toastOnSuccess: 'Job completed',
  toastOnWarning: 'Warning',
  toastOnFailure: 'Failure or interruption',
  desktopNoteOnFailure: 'Write a failure note to Desktop',
  desktopNoteOnWarning: 'Write a warning note to Desktop',
} as const;

export function SchedulesPage({
  config,
  externalSchedules,
  liveState,
  runs,
  onSaveConfig,
  onRefresh,
  onOpenLogs,
}: {
  config: AppConfig;
  externalSchedules: ExternalScheduleInfo[];
  liveState: LiveRunState;
  runs: BackupRunRecord[];
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenLogs?: () => void;
}) {
  const [jobs, setJobs] = useState(config.profile.schedules);
  const [tasks, setTasks] = useState(externalSchedules);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [startup, setStartup] = useState<boolean | null>(null);
  const [inspected, setInspected] = useState(false);
  const dirty = JSON.stringify(jobs) !== JSON.stringify(config.profile.schedules);
  const bridge = window.backupBridge!;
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
    void bridge
      .startup()
      .then(setStartup)
      .catch((e) => setError(String(e)));
    const timer = setInterval(() => void inspect(), 60000);
    return () => clearInterval(timer);
  }, []);
  const edit = (id: string, patch: Partial<ScheduleConfig>) =>
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  const add = () =>
    setJobs((prev) => [
      ...prev,
      {
        id: 'job-' + crypto.randomUUID().slice(0, 8),
        name: 'New backup job',
        enabled: true,
        cadence: 'daily',
        time: '01:30',
        dayOfWeek: 0,
        sourceGroupIds: [],
        formatOverride: 'inherit',
        backupModeOverride: 'inherit',
        destinationIdsOverride: [],
        catchUpOnLogon: false,
        catchUpOnUnlock: false,
        skipIfAlreadyBackedUpToday: true,
        maxRuntimeHours: 6,
      },
    ]);
  const action = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const apply = () =>
    action(async () => {
      const result = await bridge.syncSchedules(jobs);
      await onRefresh();
      await inspect();
      setMessage(`Applied to ${result.engine}. ${result.synced.length} active jobs.`);
    });
  const alertChange = (key: keyof NotificationSettings, checked: boolean) =>
    action(async () => {
      await onSaveConfig({
        ...config,
        profile: { ...config.profile, notifications: { ...config.profile.notifications, [key]: checked } },
      });
      setMessage(`Notification setting "${alertLabels[key as keyof typeof alertLabels] ?? key}" ${checked ? 'enabled' : 'disabled'}.`);
    });
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Automatic jobs</h1>
          <p className="text-xs text-slate-400">
            {windows
              ? 'Windows Task Scheduler runs saved jobs silently in the background (no Command Prompt popup) while you are signed in, live-traceable right inside Backup Bridge.'
              : 'systemd user timers or cron run saved jobs silently in the background, live-traceable right inside Backup Bridge.'}
          </p>
        </div>
        <div className="flex gap-2">
          <button className={button} onClick={add} disabled={busy}>
            Add job
          </button>
          <button className={button} onClick={() => void apply()} disabled={busy}>
            Save &amp; apply jobs
          </button>
        </div>
      </div>
      {dirty && (
        <p className="text-xs text-amber-300">
          Pending changes. Save &amp; apply jobs to update the operating system.
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-emerald-300">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      )}
      <div className="bb-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{liveState.active ? 'Running now (live traceable)' : 'No backup running'}</h2>
          {onOpenLogs && (
            <button className={button + ' flex items-center gap-1.5'} onClick={onOpenLogs}>
              <Terminal className="h-3.5 w-3.5 text-sky-400" />
              {liveState.active ? 'Watch Live Log' : 'Open Logs'}
            </button>
          )}
        </div>
        {liveState.active && (
          <p className="text-sm mt-1">
            {jobs.find((j) => j.id === liveState.scheduleId)?.name ?? liveState.trigger} · {liveState.stage} ·{' '}
            {liveState.message}
          </p>
        )}
        {runs[0] && (
          <p className="mt-2 text-xs text-slate-400">
            Latest run · {localTime(runs[0].startedAt)} · {runs[0].status} · {runs[0].summary}
          </p>
        )}
      </div>
      {runs.length > 0 && (
        <details className="bb-card p-4">
          <summary className="cursor-pointer text-sm font-semibold">Recent job history</summary>
          <div className="mt-3 space-y-2">
            {runs.slice(0, 12).map((run) => (
              <div key={run.id} className="text-xs">
                <strong>
                  {jobs.find((j) => j.id === run.scheduleId)?.name ?? run.scheduleId ?? run.trigger}
                </strong>{' '}
                · {localTime(run.startedAt)} · {run.status}
                <div className="text-slate-400 break-words">{run.error || run.summary}</div>
              </div>
            ))}
          </div>
        </details>
      )}
      {jobs.map((job) => {
        const slug = sanitizeJobSlug(job.id);
        const task = tasks.find(
          (t) =>
            t.taskName === 'BackupBridge-' + slug ||
            t.taskName === 'BackupBridge-' + job.id ||
            t.taskName === 'backup-bridge-' + slug + '.timer' ||
            t.taskName === 'backup-bridge-' + job.id + '.timer' ||
            t.id === 'cron:' + job.id,
        );
        const savedJob = config.profile.schedules.find((s) => s.id === job.id);
        const jobPendingSave = JSON.stringify(job) !== JSON.stringify(savedJob);
        return (
          <fieldset disabled={busy} key={job.id} className="bb-card p-4 space-y-3">
            <div className="flex flex-wrap justify-between gap-2">
              <label className="text-xs">
                Job name{' '}
                <input
                  className={field}
                  value={job.name}
                  onChange={(e) => edit(job.id, { name: e.target.value })}
                />
              </label>
              <div className="flex items-center gap-2">
                {jobPendingSave && <StatusBadge label="Unsaved — click Save & apply" tone="amber" />}
                <StatusBadge
                  label={
                    !inspected
                      ? 'Checking scheduler'
                      : task
                        ? `${task.state}${task.healthy ? '' : ' (Attention)'}`
                        : job.enabled
                          ? 'Not registered yet'
                          : 'Paused'
                  }
                  tone={task?.healthy ? 'emerald' : job.enabled ? 'amber' : 'slate'}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-3 text-xs items-end">
              <label>
                Frequency{' '}
                <select
                  className={field}
                  value={job.cadence}
                  onChange={(e) => edit(job.id, { cadence: e.target.value as ScheduleConfig['cadence'] })}
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </select>
              </label>
              {job.cadence === 'weekly' && (
                <label>
                  Day{' '}
                  <select
                    className={field}
                    value={job.dayOfWeek ?? 0}
                    onChange={(e) => edit(job.id, { dayOfWeek: Number(e.target.value) })}
                  >
                    {dayNames.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Local time{' '}
                <input
                  className={field}
                  type="time"
                  value={job.time}
                  onChange={(e) => edit(job.id, { time: e.target.value })}
                />
              </label>
              <label>
                Runtime limit (hours){' '}
                <input
                  className={field + ' w-16'}
                  type="number"
                  min={1}
                  max={168}
                  value={job.maxRuntimeHours}
                  onChange={(e) => edit(job.id, { maxRuntimeHours: Number(e.target.value) })}
                />
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-300 font-medium block">Backup method for this job</span>
                <select
                  className={field + ' w-full font-mono text-[11px]'}
                  value={job.formatOverride ?? 'inherit'}
                  onChange={(e) =>
                    edit(job.id, { formatOverride: e.target.value as BackupFormat | 'inherit' })
                  }
                >
                  <option value="inherit">Use each source group&apos;s method (Inherit)</option>
                  <option value="tar-zst-bbx">Native AEAD (.tar.zst.bbx)</option>
                  <option value="7z-bbx">7-Zip AEAD (.7z.bbx)</option>
                  <option value="7z-aes256">Classic 7-Zip AES-256 (.7z)</option>
                  <option value="plain-copy">Plain File Copy (Unencrypted)</option>
                  <option value="restic">Restic (Local/USB/NAS only)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-300 font-medium block">Backup mode for this job</span>
                <select
                  className={field + ' w-full font-mono text-[11px]'}
                  value={job.backupModeOverride ?? 'inherit'}
                  onChange={(e) =>
                    edit(job.id, { backupModeOverride: e.target.value as BackupMode | 'inherit' })
                  }
                >
                  <option value="inherit">Use each source group&apos;s mode (Inherit)</option>
                  <option value="full">Full Snapshot (all scanned files)</option>
                  <option value="differential">Differential (only changes since last Full)</option>
                </select>
              </label>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-300">
                  Source groups{' '}
                  <span className="text-slate-400 font-normal">
                    ({job.sourceGroupIds.length === 0 ? 'All enabled groups' : `${job.sourceGroupIds.length} selected`})
                  </span>
                </span>
                {job.sourceGroupIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => edit(job.id, { sourceGroupIds: [] })}
                    className="text-[11px] font-mono text-sky-400 hover:text-sky-300"
                  >
                    Use all enabled
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {config.profile.sourceGroups.map((g) => {
                  const isAutoGroups = job.sourceGroupIds.length === 0;
                  const checked = isAutoGroups ? g.enabled : job.sourceGroupIds.includes(g.id);
                  const effFmt =
                    job.formatOverride && job.formatOverride !== 'inherit' ? job.formatOverride : g.format;
                  const effMode =
                    job.backupModeOverride && job.backupModeOverride !== 'inherit'
                      ? job.backupModeOverride
                      : (g.backupMode ?? 'full');
                  return (
                    <label
                      key={g.id}
                      className={`bb-elevated rounded-md px-2.5 py-2 flex items-start gap-2 cursor-pointer border ${
                        checked ? 'border-sky-500/45 bg-sky-500/10' : 'border-slate-800/80 opacity-75'
                      }`}
                    >
                      <input
                        type="checkbox"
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
                      <div className="min-w-0">
                        <div className="font-medium text-slate-200 truncate">{g.name}</div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {formatBackupMethod(effFmt)} · {effMode.toUpperCase()} ·{' '}
                          {g.useDefaultExcludes !== false ? 'Excludes ON' : 'All files'}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {config.profile.destinations.length > 0 && (
              <div className="space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-300">
                    Destination override{' '}
                    <span className="text-slate-400 font-normal">
                      ({!job.destinationIdsOverride?.length ? 'Using each group’s destinations' : `${job.destinationIdsOverride.length} destination(s) pinned for this job`})
                    </span>
                  </span>
                  <div className="flex items-center gap-2 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() =>
                        edit(job.id, {
                          destinationIdsOverride: config.profile.destinations.filter((d) => d.enabled).map((d) => d.id),
                        })
                      }
                      className="text-slate-300 hover:text-sky-300"
                    >
                      Select all
                    </button>
                    {Boolean(job.destinationIdsOverride?.length) && (
                      <button
                        type="button"
                        onClick={() => edit(job.id, { destinationIdsOverride: [] })}
                        className="text-sky-400 hover:text-sky-300"
                      >
                        Inherit from group
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                  {config.profile.destinations.map((d) => {
                    const hasOverride = Boolean(job.destinationIdsOverride?.length);
                    const checked = hasOverride ? job.destinationIdsOverride!.includes(d.id) : false;
                    return (
                      <label
                        key={d.id}
                        className={`bb-elevated rounded-md px-2.5 py-1.5 flex items-center gap-2 cursor-pointer border ${
                          checked ? 'border-emerald-500/45 bg-emerald-500/10' : 'border-slate-800/80 opacity-80'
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
            )}
            <div className="flex flex-wrap gap-3 text-xs">
              {(
                [
                  ['enabled', 'Enabled'],
                  ['catchUpOnLogon', windows ? 'On sign-in' : 'On startup'],
                  ...(windows ? [['catchUpOnUnlock', 'On unlock']] : []),
                  ['skipIfAlreadyBackedUpToday', 'Skip groups already backed up today'],
                ] as [keyof ScheduleConfig, string][]
              ).map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={Boolean(job[key])}
                    onChange={(e) => edit(job.id, { [key]: e.target.checked })}
                  />{' '}
                  {label}
                </label>
              ))}
            </div>
            {task && (
              <div className="text-xs text-slate-400">
                Next {localTime(task.nextRunAt)} · Last {localTime(task.lastRunAt)} · Result{' '}
                {task.lastResult ?? '—'} {task.issues.join(' ')}
              </div>
            )}
            <div className="flex gap-2">
              <button
                className={button}
                disabled={dirty || !task?.enabled || liveState.active || task.engine === 'cron'}
                onClick={() =>
                  void action(async () => {
                    await bridge.testSchedule(job.id);
                    setMessage('Run requested from the operating system.');
                    await inspect();
                  })
                }
              >
                Run registered job now
              </button>
              <button
                className={button}
                onClick={() => setJobs((prev) => prev.filter((s) => s.id !== job.id))}
              >
                Remove job
              </button>
            </div>
          </fieldset>
        );
      })}
      <div className="bb-card p-4 space-y-2">
        <div className="flex justify-between">
          <h2 className="font-semibold">Operating system registrations</h2>
          <button className={button} onClick={() => void inspect()}>
            Refresh status
          </button>
        </div>
        {inspected && !tasks.length && <p className="text-xs text-slate-400">No registered backup jobs.</p>}
        {tasks.map((t) => (
          <div key={t.id} className="text-xs break-words">
            {t.taskName} · {t.engine} · {t.state} {t.issues.join(' ')}
          </div>
        ))}
        {tasks.some((t) => t.isLegacyTask) && (
          <button
            className={button}
            onClick={() =>
              void action(async () => {
                await bridge.removeLegacySchedules();
                await inspect();
              })
            }
          >
            Remove legacy schedule
          </button>
        )}
      </div>
      <div className="bb-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Job notifications ({windows ? 'Windows' : 'Linux'} OS popups)</h2>
            <p className="text-xs text-slate-400">
              Saves immediately when toggled. Native OS popups appear even when Backup Bridge is minimized to the system tray.
            </p>
          </div>
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              void action(async () => {
                await bridge.testToast();
                setMessage('Sent test OS notification.');
              })
            }
          >
            Send test notification
          </button>
        </div>
        <div className="flex flex-wrap gap-4 text-xs">
          {(Object.keys(alertLabels) as (keyof typeof alertLabels)[]).map((key) => (
            <label key={key} className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                disabled={busy}
                checked={Boolean(config.profile.notifications[key])}
                onChange={(e) => void alertChange(key, e.target.checked)}
              />
              <span>{alertLabels[key]}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="bb-card p-4 space-y-1.5 text-sm">
        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            disabled={busy || startup === null}
            checked={startup ?? false}
            onChange={(e) => {
              const enabled = e.target.checked;
              void action(async () => {
                const verified = await bridge.startup(enabled);
                setStartup(verified);
                setMessage(
                  verified
                    ? `Enabled: Backup Bridge will start minimized in the tray when you sign in to ${windows ? 'Windows' : 'Linux'}.`
                    : 'Disabled tray auto-start on sign-in.'
                );
              });
            }}
          />
          <span>Start Backup Bridge in the tray when I sign in to {windows ? 'Windows' : 'Linux'}</span>
        </label>
        <p className="text-xs text-slate-400">
          Status: {startup === null ? 'Checking OS login item…' : startup ? 'Active in OS startup entries' : 'Off'} — independent of background OS scheduled jobs.
        </p>
      </div>
    </div>
  );
}
