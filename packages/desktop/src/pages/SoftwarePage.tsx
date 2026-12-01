import React, { useEffect, useState } from 'react';
import type { AppConfig, SoftwareStatus } from '@backup-bridge/core';
import { StatusBadge } from '../components/StatusBadge';

export function SoftwarePage({
  config,
  onSaveConfig,
}: {
  config: AppConfig;
  onSaveConfig: (next: AppConfig) => Promise<void>;
}) {
  const [tools, setTools] = useState<SoftwareStatus[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function check(updates: boolean) {
    setBusy(true);
    setError('');
    try {
      setTools(await window.backupBridge!.software(updates));
      if (updates) setNotice('Checked upstream release versions for all tools.');
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void check(false);
  }, []);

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
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Software, Security Controls &amp; Updates</h1>
          <p className="text-xs text-slate-400">
            Native encrypted backups (.tar.zst.bbx) and plain file copies use the built-in Node.js engine. Optional tools (`rclone`, `restic`) are disabled by default until you explicitly allow them.
          </p>
        </div>
        <button
          className="rounded border border-slate-600 px-3 py-1 text-sm hover:bg-slate-800 disabled:opacity-50"
          disabled={busy}
          onClick={() => void check(true)}
        >
          {busy ? 'Checking…' : 'Check installed versions and updates'}
        </button>
      </div>

      {/* Explicit Tool Kill-Switches & Security Posture */}
      <section className="bb-card border-amber-500/30 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Optional External Tool Security Gates (Local to {config.machine.machineName})</h2>
            <p className="text-xs text-slate-400">
              Keep `rclone` and `restic` disabled unless you actively need them. Settings here stay local to this machine and are never silently unlocked by multi-machine config pulls.
            </p>
          </div>
          <div className="flex gap-1.5">
            <StatusBadge label={config.profile.toolSecurity.allowRclone ? 'rclone ENABLED' : 'rclone LOCKED OFF'} tone={config.profile.toolSecurity.allowRclone ? 'amber' : 'emerald'} />
            <StatusBadge label={config.profile.toolSecurity.allowRestic ? 'restic ENABLED' : 'restic LOCKED OFF'} tone={config.profile.toolSecurity.allowRestic ? 'amber' : 'emerald'} />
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
                    : 'rclone disabled — Backup Bridge will block all rclone execution.'
                )
              }
            />
            <span>
              <strong>Allow rclone Cloud-to-Local Pull</strong> — strictly one-way pull from cloud to local external drive with full command audit logging (`rclone-audit.jsonl`). Disable again when finished.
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
              <strong>Enforce rclone Pull-Only Guardrail (Recommended)</strong> — blocks any local-to-remote upload attempts inside Backup Bridge.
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
                    : 'restic disabled — Backup Bridge will block all restic execution.'
                )
              }
            />
            <span>
              <strong>Allow restic deduplicated repositories</strong> — local/USB/NAS only (always blocked on desktop cloud sync folders). Not needed if you use native `.tar.zst.bbx` or Plain File Copy.
            </span>
          </label>
        </div>
      </section>

      {notice && <p role="status" className="text-xs text-emerald-300">{notice}</p>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}

      {tools.map((t) => (
        <section key={t.id} className="bb-card p-4 space-y-2">
          <div className="flex justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-semibold">{t.name}</h2>
              {t.update === true && <StatusBadge label={`Update ${t.latest}`} tone="amber" />}
              {t.update === false && t.installed && <StatusBadge label="Up to date" tone="emerald" dot={false} />}
            </div>
            <button
              className="text-sm text-sky-300 hover:underline"
              onClick={() =>
                window.backupBridge!.openSoftwareDownload(t.id).catch((e) => setError(String(e)))
              }
            >
              Official downloads ↗
            </button>
          </div>
          <p className="text-sm text-slate-300">{t.description}</p>
          <p className="text-xs font-mono text-slate-400">
            {t.installed ? 'Installed ' + t.installed : 'Not installed'}
            {t.latest && ' · Latest ' + t.latest}
            {t.update === true ? ' · Update available' : t.update === false ? ' · Up to date' : ''}
          </p>
          {t.executable && <p className="text-xs text-slate-400 break-all">{t.executable}</p>}
          {t.lookupError && (
            <p className="text-xs text-amber-300">Update check unavailable · {t.lookupError}</p>
          )}
        </section>
      ))}
    </div>
  );
}
