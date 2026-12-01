import React, { useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, Play, Plus, RefreshCw, Trash2, Wrench } from 'lucide-react';
import type { AppConfig, ExternalScheduleInfo, ScheduleConfig } from '@backup-bridge/core';
import { StatusBadge } from '../components/StatusBadge';

export const SchedulesPage: React.FC<{
  config: AppConfig;
  externalSchedules: ExternalScheduleInfo[];
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ config, externalSchedules, onSaveConfig, onRefresh, onToast }) => {
  const [syncing, setSyncing] = useState(false);

  const updateSchedule = async (id: string, patch: Partial<ScheduleConfig>) => {
    const next: AppConfig = {
      ...config,
      profile: {
        ...config.profile,
        schedules: config.profile.schedules.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      },
    };
    await onSaveConfig(next);
  };

  const addSchedule = async () => {
    const next: AppConfig = {
      ...config,
      profile: {
        ...config.profile,
        schedules: [
          ...config.profile.schedules,
          {
            id: `sched-${Date.now().toString(36).slice(-4)}`,
            name: 'Weekly Deep Backup',
            enabled: true,
            cadence: 'weekly',
            dayOfWeek: 0,
            time: '02:00',
            catchUpOnLogon: true,
            catchUpOnUnlock: true,
            skipIfAlreadyBackedUpToday: true,
            sourceGroupIds: config.profile.sourceGroups.map((g) => g.id),
            maxRuntimeHours: 6,
          },
        ],
      },
    };
    await onSaveConfig(next);
  };

  const syncToOs = async () => {
    if (!window.backupBridge) return;
    setSyncing(true);
    try {
      const res = await window.backupBridge.syncSchedules();
      await onRefresh();
      onToast('OS Schedules Synced ✓', `Registered ${res.synced.length} task(s) via ${res.engine}.`, 'success');
    } catch (err) {
      onToast('Schedule Sync Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSyncing(false);
    }
  };

  const testScheduleEndToEnd = async (id: string) => {
    if (!window.backupBridge) return;
    try {
      const res = await window.backupBridge.testSchedule(id);
      onToast('Triggered OS Schedule', `Started "${res.taskName}" via native OS scheduler — watch live progress!`, 'info');
    } catch (err) {
      onToast('Test Failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const removeLegacy = async () => {
    if (!window.backupBridge) return;
    const res = await window.backupBridge.removeLegacySchedules();
    await onRefresh();
    onToast('Legacy Schedule Removed', `Cleaned up: ${res.removed.join(', ')}`, 'success');
  };

  const legacyTasks = externalSchedules.filter((s) => s.isLegacyTask);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Schedules & External OS Inspector</h1>
          <p className="text-xs text-slate-400">
            5-layer miss-proof scheduling (Daily/Weekly + Logon + Workstation Unlock + Retry) with direct inspection of real OS tasks
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void addSchedule()}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 flex items-center gap-1"
          >
            <Plus className="h-3.5 w-3.5" /> Add Schedule
          </button>
          <button
            onClick={() => void syncToOs()}
            disabled={syncing}
            className="rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold px-3.5 py-1.5 text-xs flex items-center gap-1.5"
          >
            <Wrench className="h-3.5 w-3.5" />
            {syncing ? 'Syncing...' : 'Sync / Repair OS Schedules'}
          </button>
        </div>
      </div>

      {/* Configured Backup Bridge Schedules */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {config.profile.schedules.map((s) => (
          <div key={s.id} className="bb-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-sky-400" />
                <input
                  value={s.name}
                  onChange={(e) => void updateSchedule(s.id, { name: e.target.value })}
                  className="bg-transparent text-sm font-semibold outline-none border-b border-transparent focus:border-sky-500"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void updateSchedule(s.id, { enabled: !s.enabled })}
                  className={`rounded border px-2 py-0.5 text-[11px] font-mono ${
                    s.enabled ? 'border-emerald-500/40 text-emerald-300' : 'border-slate-700 text-slate-500'
                  }`}
                >
                  {s.enabled ? 'ENABLED' : 'PAUSED'}
                </button>
                <button
                  onClick={() => void testScheduleEndToEnd(s.id)}
                  className="rounded border border-sky-500/40 px-2 py-0.5 text-[11px] font-mono text-sky-300 hover:bg-sky-500/15 flex items-center gap-1"
                  title="Trigger actual OS task end-to-end"
                >
                  <Play className="h-3 w-3" /> Test OS
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Cadence</span>
                <select
                  value={s.cadence}
                  onChange={(e) => void updateSchedule(s.id, { cadence: e.target.value as 'daily' | 'weekly' })}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Local Time (24h HH:MM)</span>
                <input
                  type="time"
                  value={s.time}
                  onChange={(e) => void updateSchedule(s.id, { time: e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={s.catchUpOnLogon}
                  onChange={(e) => void updateSchedule(s.id, { catchUpOnLogon: e.target.checked })}
                />
                Catch-up on Logon (+2m)
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={s.catchUpOnUnlock}
                  onChange={(e) => void updateSchedule(s.id, { catchUpOnUnlock: e.target.checked })}
                />
                Catch-up on Workstation Unlock
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={s.skipIfAlreadyBackedUpToday}
                  onChange={(e) => void updateSchedule(s.id, { skipIfAlreadyBackedUpToday: e.target.checked })}
                />
                Deduplicate same day
              </label>
            </div>
          </div>
        ))}
      </div>

      {/* Live External OS Schedule Inspector */}
      <div className="bb-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Live External OS Schedule Inspector</h2>
            <p className="text-[11px] text-slate-400">
              Queried directly from Windows Task Scheduler / Linux systemd --user & crontab — exposes drift, errors, and legacy tasks configured outside this app
            </p>
          </div>
          <div className="flex items-center gap-2">
            {legacyTasks.length > 0 && (
              <button
                onClick={() => void removeLegacy()}
                className="rounded-md border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1.5 text-xs font-mono text-amber-300 flex items-center gap-1.5"
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove Legacy Task
              </button>
            )}
            <button
              onClick={() => void onRefresh()}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 flex items-center gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Re-Query OS
            </button>
          </div>
        </div>

        {externalSchedules.length === 0 ? (
          <div className="bb-elevated rounded-lg p-5 text-center text-xs font-mono text-slate-400">
            No OS scheduled tasks are currently registered. Click <span className="text-sky-400">&quot;Sync / Repair OS Schedules&quot;</span> above so backups run automatically even when Backup Bridge is closed.
          </div>
        ) : (
          <div className="space-y-2.5">
            {externalSchedules.map((task) => (
              <div
                key={task.id}
                className={`bb-elevated rounded-lg p-3.5 border ${
                  task.healthy ? 'border-emerald-500/30' : 'border-amber-500/40'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {task.healthy ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-amber-400" />
                    )}
                    <span className="text-xs font-mono font-semibold">{task.taskName}</span>
                    <StatusBadge label={task.engine} tone="slate" dot={false} />
                    {task.isLegacyTask && <StatusBadge label="LEGACY" tone="amber" />}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
                    <span>State: {task.state}</span>
                    {task.lastResult && <span>LastResult: {task.lastResult}</span>}
                    {task.nextRunAt && <span>Next: {task.nextRunAt.slice(0, 16).replace('T', ' ')}</span>}
                  </div>
                </div>
                {task.commandLine && (
                  <div className="mt-1.5 text-[10px] font-mono text-slate-500 truncate">{task.commandLine}</div>
                )}
                {task.issues.length > 0 && (
                  <ul className="mt-2 space-y-1 text-[11px] text-amber-300">
                    {task.issues.map((issue, idx) => (
                      <li key={idx}>• {issue}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
