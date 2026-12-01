import React, { useEffect, useState } from 'react';
import type { SoftwareStatus } from '@backup-bridge/core';

export function SoftwarePage() {
  const [tools, setTools] = useState<SoftwareStatus[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  async function check(updates: boolean) {
    setBusy(true);
    setError('');
    try {
      setTools(await window.backupBridge!.software(updates));
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void check(false);
  }, []);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Software &amp; downloads</h1>
          <p className="text-xs text-slate-400">
            Native encrypted backups and plain file copies use the built-in engine.
          </p>
        </div>
        <button
          className="rounded border border-slate-600 px-3 py-1 text-sm disabled:opacity-50"
          disabled={busy}
          onClick={() => void check(true)}
        >
          {busy ? 'Checking…' : 'Check installed versions and updates'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {tools.map((t) => (
        <section key={t.id} className="bb-card p-4 space-y-2">
          <div className="flex justify-between gap-2">
            <h2 className="font-semibold">{t.name}</h2>
            <button
              className="text-sm text-sky-300"
              onClick={() =>
                window.backupBridge!.openSoftwareDownload(t.id).catch((e) => setError(String(e)))
              }
            >
              Official downloads ↗
            </button>
          </div>
          <p className="text-sm">{t.description}</p>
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
