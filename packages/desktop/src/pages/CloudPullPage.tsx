import React, { useState } from 'react';
import { CloudDownload, Play, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import type { AppConfig, CloudPullProvider, RcloneAuditEntry } from '@backup-bridge/core';
import { ProviderLogo } from '../components/BrandLogos';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';

export const CloudPullPage: React.FC<{
  config: AppConfig;
  rcloneAvailable: boolean;
  rcloneAudit: RcloneAuditEntry[];
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onNavigate: (tab: string) => void;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ config, rcloneAvailable, rcloneAudit, onSaveConfig, onNavigate, onToast }) => {
  const [pullName, setPullName] = useState('Google Drive -> External HDD');
  const [pullProvider, setPullProvider] = useState<CloudPullProvider>('google-drive');
  const [pullRemote, setPullRemote] = useState('gdrive:');
  const [pullTargetDest, setPullTargetDest] = useState(
    config.profile.destinations.find((d) => ['external-drive', 'local-folder', 'nas'].includes(d.type))?.id ?? ''
  );
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  const localTargets = config.profile.destinations.filter((d) =>
    ['external-drive', 'local-folder', 'nas'].includes(d.type)
  );

  const addCloudPullJob = async () => {
    if (!pullTargetDest) {
      onToast('Select External or Local Target', 'Register an External Hard Drive or Local destination first in Destinations.', 'warning');
      return;
    }
    const nowIso = new Date().toISOString();
    const next: AppConfig = {
      ...config,
      profile: {
        ...config.profile,
        updatedAt: nowIso,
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
            updatedAt: nowIso,
          },
        ],
      },
    };
    await onSaveConfig(next);
    onToast('Cloud Pull Job Added', 'Streams straight to external drive with --backup-dir versioning (zero C: mirroring).', 'success');
  };

  const deleteCloudPullJob = async (jobId: string) => {
    const nowIso = new Date().toISOString();
    await onSaveConfig({
      ...config,
      profile: {
        ...config.profile,
        updatedAt: nowIso,
        deletedIds: { ...(config.profile.deletedIds ?? {}), [`pull:${jobId}`]: nowIso },
        cloudPullJobs: config.profile.cloudPullJobs.filter((j) => j.id !== jobId),
      },
    });
    onToast('Cloud Pull Job Removed', 'Deleted pull job configuration.', 'info');
  };

  const runPullJob = async (jobId: string, dryRun = false) => {
    if (!window.backupBridge) return;
    setBusyJobId(jobId);
    try {
      const res = await window.backupBridge.cloudPullRun(jobId, dryRun);
      if (!res.success) {
        onToast('Cloud Pull Failed', res.error ?? 'Check rclone setup.', 'error');
      } else {
        onToast(dryRun ? 'Cloud Pull Dry Run OK ✓' : 'Cloud Pull Synced ✓', res.targetPath ?? 'Completed', 'success');
      }
    } finally {
      setBusyJobId(null);
    }
  };

  const rcloneAllowed = Boolean(config.profile.toolSecurity.allowRclone);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <CloudDownload className="h-5 w-5 text-bb-info" />
            Cloud-to-Local Pull
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Download copies of your cloud storage (Google Drive, OneDrive, Dropbox, iCloud) straight onto an external hard drive with zero C: drive mirroring.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge
            label={rcloneAllowed ? 'rclone ENABLED' : 'rclone LOCKED OFF'}
            tone={rcloneAllowed ? 'amber' : 'emerald'}
            tooltip={
              rcloneAllowed
                ? 'rclone pull execution is enabled on this machine. Switch it off below when you are done pulling.'
                : 'Safest default: Backup Bridge blocks all rclone commands until you explicitly unlock it below.'
            }
          />
          <StatusBadge
            label={rcloneAvailable ? 'rclone Installed' : 'rclone Not Installed'}
            tone={rcloneAvailable ? 'sky' : 'slate'}
            dot={false}
            tooltip={
              rcloneAvailable
                ? 'rclone binary was detected on this machine.'
                : 'Install rclone under Software & Security only if you want to run Cloud-to-Local Pull jobs.'
            }
          />
        </div>
      </div>

      {/* Explainer: How Cloud Pull differs from Destinations */}
      <div className="bb-card p-4 space-y-2 text-xs text-slate-300">
        <div className="font-semibold text-slate-100">How Cloud Pull works (separate from outbound Destinations)</div>
        <p className="text-slate-400 leading-relaxed">
          • <strong>Destinations</strong> sends encrypted backups <em>from this PC → to Cloud / USB</em> (uses your desktop sync apps, zero OAuth tokens).<br />
          • <strong>Cloud Pull</strong> does the reverse: it pulls your cloud files <em>from Cloud API → directly onto an External Hard Drive</em> via <code>rclone</code> over HTTPS/TLS in memory buffers so <strong>zero bytes touch your C: drive</strong>.<br />
          • Deleted or overwritten cloud files are archived safely into <code>versions/&lt;timestamp&gt;/</code> via <code>--backup-dir</code> instead of disappearing, and jobs run <strong>only when you trigger them</strong> (never silently in the background).
        </p>
      </div>

      {/* Security Kill-Switch */}
      <div className="bb-card border-amber-500/35 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-bb-warning">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>Per-Machine rclone Security Gate ({config.machine.machineName})</span>
            <InfoTip text="Because rclone holds cloud API tokens in its own rclone.conf file, Backup Bridge keeps it locked OFF by default and never unlocks it during multi-machine config pulls. Turn it ON only while actively running a pull, then turn it OFF again." />
          </div>
          {!rcloneAvailable && (
            <button
              onClick={() => onNavigate('software')}
              className="text-[11px] font-mono text-bb-info hover:text-bb-info"
            >
              Manage rclone in Software &amp; Security →
            </button>
          )}
        </div>
        <div className="bb-elevated rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={rcloneAllowed}
              onChange={(e) => {
                const allowRclone = e.target.checked;
                void onSaveConfig({
                  ...config,
                  profile: {
                    ...config.profile,
                    toolSecurity: { ...config.profile.toolSecurity, allowRclone },
                  },
                }).then(() =>
                  onToast(
                    allowRclone ? 'rclone Enabled on This Machine' : 'rclone Locked OFF ✓',
                    allowRclone
                      ? 'Audited one-way Cloud-to-Local Pull commands are now permitted on this device.'
                      : 'Backup Bridge will block all rclone invocations until unlocked again.',
                    allowRclone ? 'warning' : 'success'
                  )
                );
              }}
            />
            <span>
              <strong>Allow rclone pull execution on this machine</strong> (one-way Cloud → Local only; every command is audited below)
            </span>
          </label>
          <span className="text-[10px] font-mono text-slate-400">
            Audit file: logs/rclone-audit.jsonl
          </span>
        </div>
      </div>

      {/* Add Cloud Pull Job */}
      <div className="bb-card p-4 space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Create Cloud Pull Job</h2>
          <InfoTip text="Configure a cloud remote in `rclone config` first (recommended: use read-only scopes like Google Drive drive.readonly and encrypt rclone.conf with a password)." />
        </div>
        {localTargets.length === 0 && (
          <div className="rounded border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-bb-warning flex items-center justify-between gap-2">
            <span>Add an External USB Drive or Local/NAS destination first so Cloud Pull has a drive to write onto.</span>
            <button
              onClick={() => onNavigate('destinations')}
              className="text-[11px] font-mono text-bb-info hover:underline shrink-0"
            >
              Go to Destinations →
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400 block">Job name</span>
            <input
              value={pullName}
              onChange={(e) => setPullName(e.target.value)}
              placeholder="e.g. Google Drive -> External HDD"
              className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400 block">Cloud provider</span>
            <select
              value={pullProvider}
              onChange={(e) => setPullProvider(e.target.value as CloudPullProvider)}
              className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
            >
              <option value="google-drive">Google Drive (A+ rclone)</option>
              <option value="onedrive-personal">OneDrive Personal (A+ rclone)</option>
              <option value="onedrive-business">OneDrive Business (A+ rclone)</option>
              <option value="dropbox">Dropbox (A+ rclone)</option>
              <option value="icloud">iCloud Drive (Experimental 2FA)</option>
              <option value="nordlocker">NordLocker (Unlocked Local Only)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400 block">rclone remote name</span>
            <input
              value={pullRemote}
              onChange={(e) => setPullRemote(e.target.value)}
              placeholder="e.g. gdrive:"
              className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400 block">Target external / local drive</span>
            <select
              value={pullTargetDest}
              onChange={(e) => setPullTargetDest(e.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
            >
              <option value="">Choose target drive...</option>
              {localTargets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button
              onClick={() => void addCloudPullJob()}
              className="w-full rounded bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-3 py-1.5 text-xs flex items-center justify-center gap-1"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Pull Job
            </button>
          </div>
        </div>
      </div>

      {/* Configured Pull Jobs */}
      <div className="bb-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Configured Pull Jobs ({config.profile.cloudPullJobs.length})</h2>
        </div>
        {config.profile.cloudPullJobs.length === 0 ? (
          <div className="bb-elevated rounded-lg p-5 text-center text-xs text-slate-400">
            No Cloud Pull jobs configured yet. Add one above whenever you want to archive a cloud drive onto an external HDD without filling your C: drive.
          </div>
        ) : (
          <div className="space-y-2.5">
            {config.profile.cloudPullJobs.map((job) => {
              const targetDest = config.profile.destinations.find((d) => d.id === job.targetDestinationId);
              const remoteClean = job.rcloneRemote.endsWith(':') ? job.rcloneRemote : `${job.rcloneRemote}:`;
              const cmdPreview = `rclone sync ${remoteClean}${job.remoteSubpath || ''} <${targetDest?.name ?? 'ExternalDrive'}>/Backup-Bridge/Cloud-Pull/${job.targetSubfolder}/current --transfers 4 --checkers 8${job.versionDeletedFiles ? ' --backup-dir .../versions/<stamp>' : ''}`;
              const isBusy = busyJobId === job.id;
              return (
                <div key={job.id} className="bb-elevated rounded-lg p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <ProviderLogo type={job.provider} className="h-5 w-5" />
                      <div>
                        <div className="font-semibold">{job.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {job.rcloneRemote} → {targetDest?.name ?? job.targetDestinationId} / Backup-Bridge/Cloud-Pull/{job.targetSubfolder} (versioned={String(job.versionDeletedFiles)})
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        disabled={!rcloneAllowed || isBusy}
                        onClick={() => void runPullJob(job.id, true)}
                        className="rounded border border-slate-700 px-2.5 py-1 text-[11px] font-mono hover:bg-slate-800 disabled:opacity-40"
                        title={!rcloneAllowed ? 'Enable rclone security gate above first' : 'Preview changes without downloading'}
                      >
                        Dry Run
                      </button>
                      <button
                        disabled={!rcloneAllowed || isBusy}
                        onClick={() => void runPullJob(job.id, false)}
                        className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-mono text-bb-info hover:bg-sky-500/20 disabled:opacity-40 flex items-center gap-1"
                        title={!rcloneAllowed ? 'Enable rclone security gate above first' : 'Pull cloud files onto target drive now'}
                      >
                        <Play className="h-3 w-3" /> {isBusy ? 'Pulling...' : 'Pull Now'}
                      </button>
                      <button
                        onClick={() => void deleteCloudPullJob(job.id)}
                        className="p-1 text-slate-500 hover:text-bb-danger"
                        title="Remove pull job"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 bg-slate-950/70 rounded px-2.5 py-1.5 break-all">
                    <span className="text-slate-500">Exact command preview: </span>
                    {cmdPreview}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* rclone Activity Audit Log (Always visible on this dedicated page!) */}
      <div className="bb-card p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">rclone Activity Audit Log</h2>
            <InfoTip text="Every rclone command executed or blocked by Backup Bridge is appended to local logs/rclone-audit.jsonl with exact arguments, direction, duration, and status." />
          </div>
          <StatusBadge label={`${rcloneAudit.length} record(s)`} tone="slate" dot={false} />
        </div>
        {rcloneAudit.length === 0 ? (
          <p className="text-[11px] font-mono text-slate-500 py-2">
            No rclone invocations recorded on this machine.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-60 overflow-y-auto font-mono text-[10px]">
            {rcloneAudit.map((entry, idx) => (
              <div key={idx} className="bb-elevated rounded p-2 space-y-0.5">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-200 font-semibold">
                    [{entry.status.toUpperCase()}] {entry.jobName} ({entry.dryRun ? 'dry-run' : 'pull'})
                  </span>
                  <span className="text-slate-500">{entry.ts.slice(0, 19).replace('T', ' ')}</span>
                </div>
                <div className="text-slate-400 break-all">
                  {entry.command} {entry.args.join(' ')}
                </div>
                {(entry.error || entry.summary) && (
                  <div className={entry.error ? 'text-bb-danger' : 'text-bb-success'}>
                    {entry.error || entry.summary}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
