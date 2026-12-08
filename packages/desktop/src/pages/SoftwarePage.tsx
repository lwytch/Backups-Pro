import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Download, ExternalLink, FolderSearch, Lock, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import type { AppConfig, SoftwareId, SoftwareStatus } from '@backups-pro/core';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';

const TOOL_PATH_KEYS: Record<SoftwareId, 'gitPath' | 'sevenZipPath' | 'rclonePath' | 'resticPath'> = {
  git: 'gitPath',
  sevenZip: 'sevenZipPath',
  rclone: 'rclonePath',
  restic: 'resticPath',
};

const TOOL_NEED_META: Record<SoftwareId, { badge: string; tone: 'sky' | 'slate'; tip: string }> = {
  git: {
    badge: 'Recommended',
    tone: 'sky',
    tip: 'Used read-only for Git repository health inspection, git fsck verification, and Channel B private config repo sync.',
  },
  sevenZip: {
    badge: 'Optional',
    tone: 'slate',
    tip: 'Only needed if you select .7z.bbx or classic .7z formats. Native .tar.zst.bbx and Plain File Copy work without 7-Zip.',
  },
  rclone: {
    badge: 'Optional · Locked OFF',
    tone: 'slate',
    tip: 'Only needed for one-way Cloud-to-Local Pull jobs (pulling cloud drives onto an external HDD). Standard outbound backups work without rclone.',
  },
  restic: {
    badge: 'Optional · Locked OFF',
    tone: 'slate',
    tip: 'Only needed if you choose deduplicated restic repositories on Local/USB/NAS drives. Native .tar.zst.bbx and Plain File Copy work without restic.',
  },
};

export function SoftwarePage({
  config,
  onSaveConfig,
  onToolStatus,
}: {
  config: AppConfig;
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onToolStatus?: (software: SoftwareStatus[]) => void;
}) {
  const [tools, setTools] = useState<SoftwareStatus[]>([]);
  const [busy, setBusy] = useState(true);
  const [updatingId, setUpdatingId] = useState<SoftwareId | null>(null);
  const [updateLogs, setUpdateLogs] = useState<Record<string, { ok: boolean; message: string; output: string }>>({});
  const [pathDrafts, setPathDrafts] = useState<Record<SoftwareId, string>>({
    git: config.machine.gitPath,
    sevenZip: config.machine.sevenZipPath,
    rclone: config.machine.rclonePath,
    restic: config.machine.resticPath,
  });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setPathDrafts({
      git: config.machine.gitPath,
      sevenZip: config.machine.sevenZipPath,
      rclone: config.machine.rclonePath,
      restic: config.machine.resticPath,
    });
  }, [config.machine.gitPath, config.machine.sevenZipPath, config.machine.rclonePath, config.machine.resticPath]);

  async function check(updates: boolean) {
    setBusy(true);
    setError('');
    try {
      const installed = await window.backupsPro!.software(updates);
      setTools(installed);
      onToolStatus?.(installed);
      if (updates) setNotice('Checked installed paths and upstream release versions for all tools.');
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  const saveToolPath = async (id: SoftwareId, nextPath: string) => {
    const key = TOOL_PATH_KEYS[id];
    const trimmed = nextPath.trim();
    if (trimmed === (config.machine[key] ?? '').trim()) return;
    setError('');
    setNotice('');
    try {
      await onSaveConfig({
        ...config,
        machine: {
          ...config.machine,
          [key]: trimmed,
        },
      });
      await check(false);
      setNotice(
        trimmed
          ? `Saved custom ${id} binary path (${trimmed}) and refreshed detected version.`
          : `Cleared custom ${id} binary path (using automatic PATH detection).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void check(false);
  }, []);

  const handleUpdateOrInstall = async (id: SoftwareId, mode: 'install' | 'update') => {
    setUpdatingId(id);
    setError('');
    setNotice('');
    try {
      const res = await window.backupsPro!.updateSoftware(id, mode);
      const installed = tools.map((t) => (t.id === id ? res.status : t));
      setTools(installed);
      onToolStatus?.(installed);
      setUpdateLogs((prev) => ({
        ...prev,
        [id]: { ok: res.ok, message: res.message, output: res.output },
      }));
      if (res.ok) setNotice(res.message);
      else setError(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdatingId(null);
    }
  };

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setNotice(`Copied command: ${cmd}`);
    } catch {
      setNotice(`Run in terminal: ${cmd}`);
    }
  };

  const updateToolSecurity = async (patch: Partial<AppConfig['profile']['toolSecurity']>, label: string) => {
    setError('');
    setNotice('');
    try {
      await onSaveConfig({
        ...config,
        profile: {
          ...config.profile,
          toolSecurity: { ...config.profile.toolSecurity, ...patch },
        },
      });
      setNotice(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Software, Security Controls &amp; Updates</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Native encrypted backups (.tar.zst.bbx) and plain file copies use the built-in Node.js engine. Optional tools (<code>rclone</code>, <code>restic</code>) stay locked OFF until you explicitly allow them.
          </p>
        </div>
        <button
          className="rounded-md bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-3 py-1.5 text-xs disabled:opacity-50 inline-flex items-center gap-1.5"
          disabled={busy || updatingId !== null}
          onClick={() => void check(true)}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          {busy ? 'Checking…' : 'Check installed versions & updates'}
        </button>
      </div>

      {/* Explicit Tool Kill-Switches & Security Posture */}
      <section className="bb-card border-amber-500/30 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-1.5">
              <span>Optional External Tool Security Gates (Local to {config.machine.machineName})</span>
              <InfoTip text="Installing or updating rclone or restic below NEVER unlocks these switches. Settings stay local per machine and are never overwritten by multi-machine config sync." />
            </h2>
            <p className="text-xs text-slate-400">
              Keep <code>rclone</code> and <code>restic</code> disabled unless you actively need them.
            </p>
          </div>
          <div className="flex gap-1.5">
            <StatusBadge
              label={config.profile.toolSecurity.allowRclone ? 'rclone ENABLED' : 'rclone LOCKED OFF'}
              tone={config.profile.toolSecurity.allowRclone ? 'amber' : 'emerald'}
              tooltip="Controls whether Backups Pro is permitted to invoke rclone for Cloud Pull jobs."
            />
            <StatusBadge
              label={config.profile.toolSecurity.allowRestic ? 'restic ENABLED' : 'restic LOCKED OFF'}
              tone={config.profile.toolSecurity.allowRestic ? 'amber' : 'emerald'}
              tooltip="Controls whether Backups Pro is permitted to invoke restic for Local/USB deduplicated repos."
            />
          </div>
        </div>
        <div className="space-y-2 text-xs">
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.profile.toolSecurity.allowRclone}
              onChange={(e) =>
                void updateToolSecurity(
                  { allowRclone: e.target.checked },
                  e.target.checked
                    ? 'rclone enabled for audited Cloud-to-Local Pull jobs on this machine.'
                    : 'rclone disabled — Backups Pro will block all rclone execution.'
                )
              }
            />
            <span>
              <strong>Allow rclone Cloud-to-Local Pull</strong> — strictly one-way pull from cloud to local external drive with full command audit logging (<code>rclone-audit.jsonl</code>). Disable again when finished.
            </span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.profile.toolSecurity.rcloneReadOnlyPullOnly}
              onChange={(e) =>
                void updateToolSecurity(
                  { rcloneReadOnlyPullOnly: e.target.checked },
                  'Updated rclone read-only pull guardrail.'
                )
              }
            />
            <span>
              <strong>Enforce rclone Pull-Only Guardrail (Recommended)</strong> — blocks any local-to-remote upload attempts inside Backups Pro.
            </span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.profile.toolSecurity.allowRestic}
              onChange={(e) =>
                void updateToolSecurity(
                  { allowRestic: e.target.checked },
                  e.target.checked
                    ? 'restic enabled for local/USB/NAS deduplicated repositories.'
                    : 'restic disabled — Backups Pro will block all restic execution.'
                )
              }
            />
            <span>
              <strong>Allow restic deduplicated repositories</strong> — local/USB/NAS only (always blocked on desktop cloud sync folders). Not needed if you use native <code>.tar.zst.bbx</code> or Plain File Copy.
            </span>
          </label>
        </div>
      </section>

      {notice && (
        <div role="status" className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs text-bb-success flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-bb-danger">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {tools.map((t) => {
          const isUpdating = updatingId === t.id;
          const anyUpdating = updatingId !== null;
          const log = updateLogs[t.id];
          const isRclone = t.id === 'rclone';
          const isRestic = t.id === 'restic';
          const gateEnabled = isRclone
            ? config.profile.toolSecurity.allowRclone
            : isRestic
              ? config.profile.toolSecurity.allowRestic
              : null;
          const needMeta = TOOL_NEED_META[t.id];
          const pathKey = TOOL_PATH_KEYS[t.id];
          const savedPath = config.machine[pathKey] ?? '';
          const draftPath = pathDrafts[t.id] ?? '';

          return (
            <section key={t.id} className="bb-card p-5 space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-semibold">{t.name}</h2>
                    {gateEnabled !== null ? (
                      <StatusBadge
                        label={gateEnabled ? 'ENABLED' : 'LOCKED OFF'}
                        tone={gateEnabled ? 'amber' : 'emerald'}
                        tooltip={
                          gateEnabled
                            ? `${t.name} execution is currently allowed on ${config.machine.machineName}.`
                            : `${t.name} is locked OFF by default. Click "Enable ${t.name}" below only if you actively need it.`
                        }
                      />
                    ) : (
                      <StatusBadge label={needMeta.badge} tone={needMeta.tone} dot={false} tooltip={needMeta.tip} />
                    )}
                    {t.update === true && (
                      <StatusBadge
                        label={`Update ${t.latest}`}
                        tone="amber"
                        tooltip={`A newer official upstream release (${t.latest}) is available compared to your installed version (${t.installed}).`}
                      />
                    )}
                    {t.update === false && t.installed && (
                      <StatusBadge label="Up to date" tone="emerald" dot={false} />
                    )}
                    {!t.installed && (
                      <StatusBadge label="Not installed" tone="slate" dot={false} />
                    )}
                  </div>
                  <button
                    className="text-xs font-mono text-bb-info hover:underline inline-flex items-center gap-1"
                    onClick={() =>
                      window.backupsPro!.openSoftwareDownload(t.id).catch((e) => setError(String(e)))
                    }
                  >
                    Official downloads
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">{t.description}</p>

                <div className="bb-elevated rounded-md px-3 py-2 text-[11px] font-mono text-slate-400 space-y-0.5">
                  <div>
                    Installed: <span className="text-slate-200">{t.installed ?? 'Not installed'}</span>
                    {t.latest && (
                      <>
                        {' · '}Latest: <span className="text-bb-info">{t.latest}</span>
                      </>
                    )}
                  </div>
                  {t.executable && <div className="text-[10px] text-slate-500 truncate" title={t.executable}>{t.executable}</div>}
                </div>

                {t.distroNote && (
                  <p className="text-[11px] text-slate-400 leading-relaxed">{t.distroNote}</p>
                )}

                {t.lookupError && (
                  <p className="text-xs text-bb-warning">Update check unavailable · {t.lookupError}</p>
                )}

                {/* Custom Binary Path Override (stored locally in machine.json) */}
                <details className="text-xs">
                  <summary className="cursor-pointer text-[11px] font-mono text-slate-400 hover:text-slate-200 select-none">
                    Custom binary path{savedPath ? ` (${savedPath})` : ' (auto-detected)'}
                  </summary>
                  <div className="mt-2 flex gap-1.5">
                    <input
                      value={draftPath}
                      onChange={(e) => setPathDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                      onBlur={() => void saveToolPath(t.id, draftPath)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveToolPath(t.id, draftPath);
                      }}
                      placeholder={config.machine.os === 'windows' ? `Auto-detect (e.g. C:\\Tools\\${t.id}.exe)` : `Auto-detect (e.g. /usr/local/bin/${t.id === 'sevenZip' ? '7zz' : t.id})`}
                      className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-mono"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await window.backupsPro?.pickFile(`Select ${t.name} Executable`);
                        if (picked) {
                          setPathDrafts((prev) => ({ ...prev, [t.id]: picked }));
                          await saveToolPath(t.id, picked);
                        }
                      }}
                      className="rounded border border-slate-700 px-2 hover:bg-slate-800 shrink-0"
                      title={`Browse for ${t.name} executable`}
                    >
                      <FolderSearch className="h-3.5 w-3.5" />
                    </button>
                    {savedPath && (
                      <button
                        type="button"
                        onClick={() => {
                          setPathDrafts((prev) => ({ ...prev, [t.id]: '' }));
                          void saveToolPath(t.id, '');
                        }}
                        className="rounded border border-slate-700 px-2 hover:bg-slate-800 text-slate-400 hover:text-slate-200 shrink-0"
                        title="Reset to automatic PATH detection"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </details>

                {log && (
                  <div
                    className={`rounded border px-2.5 py-2 text-[11px] space-y-1 ${
                      log.ok
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-bb-success'
                        : 'border-amber-500/35 bg-amber-500/10 text-bb-warning'
                    }`}
                  >
                    <div className="font-medium">{log.message}</div>
                    {log.output && (
                      <details>
                        <summary className="cursor-pointer font-mono text-[10px] opacity-80">Show installer output</summary>
                        <pre className="mt-1 text-[10px] font-mono whitespace-pre-wrap break-all max-h-32 overflow-y-auto opacity-90">
                          {log.output}
                        </pre>
                      </details>
                    )}
                  </div>
                )}
              </div>

              {/* Action Row: Per-Tool Enable/Lock Switch (rclone/restic) + Update/Install + Copy Command */}
              <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-800/80">
                {gateEnabled !== null && (
                  <button
                    type="button"
                    onClick={() =>
                      isRclone
                        ? void updateToolSecurity(
                            { allowRclone: !gateEnabled },
                            !gateEnabled
                              ? 'rclone enabled for audited Cloud-to-Local Pull jobs on this machine.'
                              : 'rclone locked OFF — Backups Pro will block all rclone execution.'
                          )
                        : void updateToolSecurity(
                            { allowRestic: !gateEnabled },
                            !gateEnabled
                              ? 'restic enabled for local/USB/NAS deduplicated repositories on this machine.'
                              : 'restic locked OFF — Backups Pro will block all restic execution.'
                          )
                    }
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                      gateEnabled
                        ? 'border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-bb-success'
                        : 'border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-bb-warning'
                    }`}
                    title={
                      gateEnabled
                        ? `Lock ${t.name} back OFF on ${config.machine.machineName}`
                        : `Allow Backups Pro to invoke ${t.name} on ${config.machine.machineName}`
                    }
                  >
                    {gateEnabled ? <Lock className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                    {gateEnabled ? `Lock ${t.name} OFF` : `Enable ${t.name}`}
                  </button>
                )}

                {t.canAutoUpdate ? (
                  t.installed ? (
                    <button
                      disabled={anyUpdating || busy}
                      onClick={() => void handleUpdateOrInstall(t.id, 'update')}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 ${
                        t.update === true
                          ? 'bg-amber-400 hover:bg-amber-300 text-bb-on-accent'
                          : 'border border-slate-700 text-slate-200 hover:bg-slate-800'
                      }`}
                      title={`Run official ${t.updateMethodLabel} upgrade for ${t.name} (never changes rclone/restic security switches)`}
                    >
                      <Download className={`h-3.5 w-3.5 ${isUpdating ? 'animate-bounce' : ''}`} />
                      {isUpdating
                        ? 'Updating...'
                        : t.update === true && t.latest
                          ? `Update to ${t.latest} (${t.updateMethodLabel})`
                          : `Re-check / Update (${t.updateMethodLabel})`}
                    </button>
                  ) : (
                    <button
                      disabled={anyUpdating || busy}
                      onClick={() => void handleUpdateOrInstall(t.id, 'install')}
                      className="rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-mono text-bb-info inline-flex items-center gap-1.5 disabled:opacity-40"
                      title={`Install ${t.name} via official ${t.updateMethodLabel}`}
                    >
                      <Download className={`h-3.5 w-3.5 ${isUpdating ? 'animate-bounce' : ''}`} />
                      {isUpdating ? 'Installing...' : `Install via ${t.updateMethodLabel}`}
                    </button>
                  )
                ) : null}

                {t.updateCommandHint && (
                  <button
                    onClick={() => void copyCommand(t.updateCommandHint!)}
                    className="rounded-md border border-slate-700 px-2.5 py-1.5 text-[11px] font-mono text-slate-300 hover:bg-slate-800 inline-flex items-center gap-1"
                    title={`Copy command: ${t.updateCommandHint}`}
                  >
                    <Copy className="h-3 w-3" />
                    Copy CLI command
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
