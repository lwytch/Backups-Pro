import React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HardDrive,
  Play,
  RefreshCw,
  ShieldCheck,
  TestTube2,
} from 'lucide-react';
import { OsLogo, ProviderLogo } from '../components/BrandLogos';
import { StatusBadge } from '../components/StatusBadge';
import { formatBytesUi, formatTimeAgo, type BootstrapPayload } from '../types/bridge';

export const DashboardPage: React.FC<{
  data: BootstrapPayload;
  onRunBackup: (force?: boolean) => void;
  onDryRun: () => void;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
}> = ({ data, onRunBackup, onDryRun, onRefresh, onNavigate }) => {
  const { config, liveState, passStatus, compliance, snapshots, runs, externalDrives, fleet, externalSchedules, freeStagingBytes, pendingDeliveries } = data;
  const requiresKey = config.profile.sourceGroups.some(g => g.enabled && g.format !== 'plain-copy');
  const missingKey = requiresKey && !passStatus.configured;
  const latest = snapshots[0];
  const hasLegacyTask = externalSchedules.some((s) => s.isLegacyTask);
  const lowStaging = freeStagingBytes !== null && freeStagingBytes < 25 * 1024 * 1024 * 1024;

  const overallHealthy =
    !missingKey &&
    Boolean(latest) &&
    latest.status !== 'failed' &&
    liveState.stage !== 'error' &&
    !hasLegacyTask;

  return (
    <div className="space-y-5">
      {/* Top Health Hero + Primary Actions */}
      <div className="bb-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div
            className={`mt-0.5 rounded-lg p-2.5 border ${
              missingKey
                ? 'bg-rose-500/12 border-rose-500/30 text-rose-400'
                : overallHealthy
                  ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-400'
                  : 'bg-amber-500/12 border-amber-500/30 text-amber-400'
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
                    : 'Action Needed — Check Setup or Warnings'}
              </h1>
              <StatusBadge
                label={passStatus.configured ? `KEY ${passStatus.keyIdShort}` : (requiresKey ? 'NO KEY' : 'PLAIN COPY')}
                tone={passStatus.configured ? 'emerald' : 'rose'}
              />
              <StatusBadge label={`${config.machine.machineName} (${config.machine.os})`} tone="sky" dot={false} />
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {latest
                ? `Last snapshot ${formatTimeAgo(latest.createdAt)} · ${latest.fileCount.toLocaleString()} files · ${latest.gitRepoCount} Git repos · ${formatBytesUi(latest.archiveBytes)} (${latest.format})`
                : 'No snapshots created on this machine yet. Configure a passphrase & destination, then run a Dry Run.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onRefresh}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-800/80 flex items-center gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            onClick={onDryRun}
            disabled={liveState.active}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-800/80 disabled:opacity-50 flex items-center gap-1.5"
          >
            <TestTube2 className="h-3.5 w-3.5 text-sky-400" />
            Dry Run
          </button>
          <button
            onClick={() => onRunBackup(false)}
            disabled={liveState.active || missingKey}
            className="rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold px-3.5 py-1.5 text-xs disabled:opacity-50 flex items-center gap-1.5 shadow-lg shadow-sky-500/20"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {liveState.active ? 'Running...' : 'Back Up Now'}
          </button>
        </div>
      </div>

      {/* Proactive Alerts Strip (Low Staging Disk / Legacy Task / Missing Key) */}
      {(lowStaging || hasLegacyTask || missingKey) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {missingKey && (
            <div className="bb-card border-rose-500/40 p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-rose-400">Passphrase not configured</div>
                <div className="text-slate-400 mt-0.5">Set your offline master passphrase before creating encrypted backups.</div>
              </div>
              <button
                onClick={() => onNavigate('settings')}
                className="rounded border border-rose-500/40 px-2.5 py-1 text-xs font-mono text-rose-300 hover:bg-rose-500/15"
              >
                Configure
              </button>
            </div>
          )}
          {lowStaging && (
            <div className="bb-card border-amber-500/40 p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-amber-400">
                  Staging drive low ({formatBytesUi(freeStagingBytes)} free)
                </div>
                <div className="text-slate-400 mt-0.5 font-mono truncate max-w-md">{data.dirs.stagingDir}</div>
              </div>
              <button
                onClick={() => onNavigate('settings')}
                className="rounded border border-amber-500/40 px-2.5 py-1 text-xs font-mono text-amber-300 hover:bg-amber-500/15"
              >
                Change Staging
              </button>
            </div>
          )}
          {hasLegacyTask && (
            <div className="bb-card border-amber-500/40 p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-amber-400">Legacy `GitProjectsSnapshotBackup` task detected</div>
                <div className="text-slate-400 mt-0.5">Remove the old schedule so it does not run alongside Backup Bridge.</div>
              </div>
              <button
                onClick={() => onNavigate('schedules')}
                className="rounded border border-amber-500/40 px-2.5 py-1 text-xs font-mono text-amber-300 hover:bg-amber-500/15"
              >
                Inspect Schedules
              </button>
            </div>
          )}
        </div>
      )}

      {/* Live Run Progress Card (Visible even when triggered headlessly by Task Scheduler / systemd!) */}
      {liveState.stage === 'error' && (
        <div role="alert" className="bb-card border-rose-500/40 p-4 text-sm text-rose-300">{liveState.message}</div>
      )}
      {liveState.active && (
        <div className="bb-card border-sky-500/50 p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 font-mono">
              <Activity className="h-4 w-4 text-sky-400 animate-pulse" />
              <span className="font-semibold text-sky-300 uppercase">{liveState.stage}</span>
              {liveState.sourceGroupName && <span className="text-slate-400">· {liveState.sourceGroupName}</span>}
              <StatusBadge label={liveState.trigger ?? 'active'} tone="sky" dot={false} />
            </div>
            <span className="font-mono text-slate-400">Updated {new Date(liveState.updatedAt).toLocaleTimeString()}</span>
          </div>
          <div className="break-words text-sm font-mono">{liveState.message}</div>
          <div className="text-xs text-slate-400">{liveState.scheduleId ? (config.profile.schedules.find(s => s.id === liveState.scheduleId)?.name ?? liveState.scheduleId) : 'Manual or background run'}
            {liveState.startedAt && ` · Running for ${Math.max(0,Math.floor((Date.now()-Date.parse(liveState.startedAt))/60000))} min`}</div>
          {liveState.warnings.length > 0 && <p className="text-xs text-amber-300">{liveState.warnings.at(-1)}</p>}
        </div>
      )}

      {/* KPI Row: 3-2-1 Rule + Total Snapshots + Next Schedule + Staging Free */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bb-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>3-2-1 Backup Rule</span>
            <StatusBadge label={compliance.compliant ? 'PASS' : 'PARTIAL'} tone={compliance.compliant ? 'emerald' : 'amber'} />
          </div>
          <div className="mt-2 text-xl font-mono font-semibold">
            {compliance.totalCopies} Copies · {compliance.mediaTypes.length} Media
          </div>
          <div className="mt-1 text-[11px] text-slate-400">{compliance.details}</div>
        </div>

        <div className="bb-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Cataloged Snapshots</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-xl font-mono font-semibold">{snapshots.length}</div>
          <div className="mt-1 text-[11px] text-slate-400">
            Across {new Set(snapshots.map((s) => s.machineName)).size || 1} machine(s)
          </div>
        </div>

        <div className="bb-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>OS Schedules</span>
            <Clock className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-xl font-mono font-semibold">
            {externalSchedules.filter((s) => s.isManagedByBackupBridge && s.enabled).length} Active
          </div>
          <div className="mt-1 text-[11px] text-slate-400 truncate font-mono">
            {externalSchedules[0]?.nextRunAt
              ? `Next: ${externalSchedules[0].nextRunAt.slice(0, 16).replace('T', ' ')}`
              : `${config.profile.schedules.filter((s) => s.enabled).length} configured (sync OS task)`}
          </div>
        </div>

        <div className="bb-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Staging Free Space</span>
            <HardDrive className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 text-xl font-mono font-semibold">{formatBytesUi(freeStagingBytes)}</div>
          <div className="mt-1 text-[11px] text-slate-400 font-mono">
            Mode: {config.profile.verificationMode}
          </div>
        </div>
      </div>

      {/* Resumable Pending Deliveries Banner (Recover halfway jobs without re-scanning/re-encrypting!) */}
      {pendingDeliveries.length > 0 && (
        <div className="bb-card border-sky-500/40 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-sky-300">
                {pendingDeliveries.length} Resumable Verified Backup(s) Ready to Finish Delivery
              </div>
              <p className="text-xs text-slate-400">
                These encrypted archives already passed verification. Resume copying to pending/reattached destinations without re-scanning or re-compressing.
              </p>
            </div>
            <button
              onClick={async () => {
                await window.backupBridge?.resumePendingDelivery();
                onRefresh();
              }}
              className="rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold px-3 py-1.5 text-xs"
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
                      await window.backupBridge?.resumePendingDelivery(cp.id);
                      onRefresh();
                    }}
                    className="rounded border border-sky-500/40 px-2 py-0.5 text-[11px] text-sky-300 hover:bg-sky-500/15"
                  >
                    Resume
                  </button>
                  <button
                    onClick={async () => {
                      await window.backupBridge?.discardPendingDelivery(cp.id);
                      onRefresh();
                    }}
                    className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-400 hover:text-rose-300"
                  >
                    Discard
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
              <h2 className="text-sm font-semibold">Multi-Machine Fleet Status</h2>
              <p className="text-[11px] text-slate-400">
                Backup &amp; scheduled job status across all your Windows and Linux machines via shared drives and Private Config Git Repo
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
              <h2 className="text-sm font-semibold">Destinations & External Drives</h2>
              <p className="text-[11px] text-slate-400">
                Cloud drives and registered external hard drives (visible even when detached)
              </p>
            </div>
            <button
              onClick={() => onNavigate('destinations')}
              className="text-xs font-mono text-sky-400 hover:text-sky-300"
            >
              Manage →
            </button>
          </div>
          {config.profile.destinations.length === 0 ? (
            <div className="bb-elevated rounded-lg p-5 text-center text-xs text-slate-400">
              No destinations configured yet. Click <span className="font-mono text-sky-400">Manage →</span> to auto-detect Google Drive, OneDrive, iCloud, NordLocker, and External USB Drives.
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
            className="text-xs font-mono text-sky-400 hover:text-sky-300"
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
                  <tr key={r.id} className="hover:bg-slate-800/30">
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
                    <td className="py-2 text-slate-300">{r.summary}</td>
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
