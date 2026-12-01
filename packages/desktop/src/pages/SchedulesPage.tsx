import React, { useEffect, useState } from 'react';
import type {
  AppConfig,
  BackupRunRecord,
  ExternalScheduleInfo,
  LiveRunState,
  NotificationSettings,
  ScheduleConfig,
} from '@backup-bridge/core';
import { StatusBadge } from '../components/StatusBadge';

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
}: {
  config: AppConfig;
  externalSchedules: ExternalScheduleInfo[];
  liveState: LiveRunState;
  runs: BackupRunRecord[];
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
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
    if (windows)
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
    });
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Automatic jobs</h1>
          <p className="text-xs text-slate-400">
            {windows
              ? 'Windows Task Scheduler runs saved jobs while you are signed in, even with Backup Bridge closed.'
              : 'systemd user timers or cron run saved jobs independently of the desktop window.'}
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
        <h2 className="font-semibold">{liveState.active ? 'Running now' : 'No backup running'}</h2>
        {liveState.active && (
          <p className="text-sm">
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
        const task = tasks.find(
          (t) =>
            t.taskName === 'BackupBridge-' + job.id ||
            t.taskName === 'backup-bridge-' + job.id + '.timer' ||
            t.id === 'cron:' + job.id,
        );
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
              <StatusBadge
                label={!inspected ? 'Checking scheduler' : task ? task.state : 'Not registered'}
                tone={task?.healthy ? 'emerald' : 'slate'}
              />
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
            <label className="block text-xs">
              Source groups{' '}
              <select
                multiple
                className={field + ' block mt-1 w-full'}
                value={job.sourceGroupIds}
                onChange={(e) =>
                  edit(job.id, { sourceGroupIds: Array.from(e.target.selectedOptions, (x) => x.value) })
                }
              >
                {config.profile.sourceGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <span className="text-slate-400">An empty selection includes all enabled groups.</span>
            </label>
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
        <h2 className="font-semibold">Job notifications</h2>
        <div className="flex flex-wrap gap-4 text-xs">
          {(Object.keys(alertLabels) as (keyof typeof alertLabels)[]).map((key) => (
            <label key={key}>
              <input
                type="checkbox"
                disabled={busy}
                checked={Boolean(config.profile.notifications[key])}
                onChange={(e) => void alertChange(key, e.target.checked)}
              />{' '}
              {alertLabels[key]}
            </label>
          ))}
        </div>
      </div>
      {windows && (
        <div className="bb-card p-4 text-sm">
          <label>
            <input
              type="checkbox"
              disabled={busy || startup === null}
              checked={startup ?? false}
              onChange={(e) => {
                const enabled = e.target.checked;
                void action(async () => setStartup(await bridge.startup(enabled)));
              }}
            />{' '}
            Start Backup Bridge in the tray when I sign in to Windows
          </label>
        </div>
      )}
    </div>
  );
}
