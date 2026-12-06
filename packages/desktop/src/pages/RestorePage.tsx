import React, { useEffect, useState } from 'react';
import {
  Archive,
  FolderSearch,
  Layers,
  RotateCcw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { TarListItem } from '@backup-bridge/core';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';
import { formatBytesUi } from '../types/bridge';

export const RestorePage: React.FC<{
  initialRestoreArchive?: string;
  onNavigate?: (tab: string) => void;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ initialRestoreArchive, onNavigate, onToast }) => {
  const [archivePath, setArchivePath] = useState(initialRestoreArchive ?? '');
  const [restoreDest, setRestoreDest] = useState('');
  const [onlyPrefix, setOnlyPrefix] = useState('');
  const [tocItems, setTocItems] = useState<TarListItem[]>([]);
  const [inspecting, setInspecting] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (initialRestoreArchive) {
      setArchivePath(initialRestoreArchive);
      setTocItems([]);
    }
  }, [initialRestoreArchive]);

  const inspectToc = async () => {
    if (!window.backupBridge || !archivePath) return;
    setInspecting(true);
    try {
      const items = await window.backupBridge.listArchiveContents(archivePath);
      setTocItems(items);
      onToast('Archive Decrypted for Inspection ✓', `Found ${items.length.toLocaleString()} entries inside archive.`, 'info');
    } catch (err) {
      onToast('Inspection Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setInspecting(false);
    }
  };

  const runRestore = async () => {
    if (!window.backupBridge || !archivePath || !restoreDest) return;
    setRestoring(true);
    try {
      const res = await window.backupBridge.restoreArchive({
        archivePath,
        destinationDir: restoreDest,
        onlyPrefix: onlyPrefix.trim() || undefined,
      });
      onToast(
        'Restore Complete & Verified ✓',
        `Extracted to ${res.destination} (manifest=${res.manifestChecked ? 'OK' : 'n/a'}, git repos=${res.gitReposChecked})`,
        'success'
      );
    } catch (err) {
      onToast('Restore Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <RotateCcw className="h-5 w-5 text-bb-info" />
            Safe Verified Restore
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Decrypt, inspect contents, and verify full or single-repository restores into a fresh empty folder without ever touching live sources.
          </p>
        </div>
        {onNavigate && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => onNavigate('backups')}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 inline-flex items-center gap-1.5"
              title="Browse your recorded snapshots and click Restore on any synced copy"
            >
              <Archive className="h-3.5 w-3.5 text-bb-info" />
              Pick From Backups
            </button>
            <button
              onClick={() => onNavigate('setup')}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 inline-flex items-center gap-1.5"
              title="View or export your Offline Recovery Kit and verify your master passphrase"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-bb-success" />
              Recovery Kit (Setup)
            </button>
          </div>
        )}
      </div>

      {/* Main Restore Wizard Card */}
      <div className="bb-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <RotateCcw className="h-4 w-4 text-bb-info" />
            <span>Restore Wizard</span>
            <InfoTip text="Supports Native AEAD (.tar.zst.bbx), 7-Zip AEAD (.7z.bbx), Classic 7-Zip (.7z), split volumes (.part001), and Legacy (.tar.aes). Uses the master passphrase stored in Setup." />
          </div>
          <StatusBadge
            label="NEVER OVERWRITES LIVE FOLDERS"
            tone="emerald"
            dot={false}
            tooltip="Backup Bridge enforces that the target folder is empty or newly created so a restore can never overwrite active working trees."
          />
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          Restore into a fresh empty folder, inspect your files, then move across when satisfied. If you select a{' '}
          <strong>Differential (<code>_diff</code>)</strong> archive, Backup Bridge automatically locates its matching Base Full archive,
          extracts Base Full first, overlays the differential changes, applies recorded deletions, and runs <code>git fsck</code> on the merged repositories.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
          <div className="space-y-1">
            <label className="text-[11px] font-mono text-slate-300 flex items-center gap-1.5">
              <span>1. Encrypted Archive File</span>
              <InfoTip text="Choose any .tar.zst.bbx, .7z.bbx, .7z, or .part001 file from a local drive, external USB drive, or synced cloud folder." />
            </label>
            <div className="flex gap-1.5">
              <input
                value={archivePath}
                onChange={(e) => setArchivePath(e.target.value)}
                placeholder="Path to *.tar.zst.bbx / *.7z.bbx / *.7z"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
              />
              <button
                onClick={async () => {
                  const p = await window.backupBridge?.pickFile('Choose Encrypted Backup Archive');
                  if (p) {
                    setArchivePath(p);
                    setTocItems([]);
                    onToast('Archive Selected', p, 'info');
                  }
                }}
                className="rounded border border-slate-700 px-2.5 hover:bg-slate-800"
                title="Browse for an encrypted backup archive"
              >
                <FolderSearch className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-mono text-slate-300 flex items-center gap-1.5">
              <span>2. New Empty Destination Folder</span>
              <InfoTip text="Must be a brand-new or empty directory outside your live source folders so your live workspace stays untouched." align="right" />
            </label>
            <div className="flex gap-1.5">
              <input
                value={restoreDest}
                onChange={(e) => setRestoreDest(e.target.value)}
                placeholder="e.g. C:\Restored\Snapshot-Check or ~/Restored/Snapshot-Check"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
              />
              <button
                onClick={async () => {
                  const d = await window.backupBridge?.pickDirectory('Select Empty Restore Folder');
                  if (d) {
                    setRestoreDest(d);
                    onToast('Restore Destination Selected', d, 'info');
                  }
                }}
                className="rounded border border-slate-700 px-2.5 hover:bg-slate-800"
                title="Browse for an empty restore folder"
              >
                <FolderSearch className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-mono text-slate-300 flex items-center gap-1.5">
            <span>3. Optional Single-Repo / Folder Prefix Filter</span>
            <InfoTip text="Leave blank to restore the entire snapshot, or type/click a top-level folder name from Browse Contents to extract just one repository or project." />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={onlyPrefix}
              onChange={(e) => setOnlyPrefix(e.target.value)}
              placeholder="Optional selective prefix (e.g. my-single-repo) — leave blank for full restore"
              className="flex-1 min-w-64 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
            />
            {onlyPrefix && (
              <button
                onClick={() => setOnlyPrefix('')}
                className="rounded border border-slate-700 px-2.5 py-1.5 text-xs font-mono text-slate-400 hover:bg-slate-800"
                title="Clear prefix filter and restore entire snapshot"
              >
                Clear Filter
              </button>
            )}
            <button
              onClick={() => void inspectToc()}
              disabled={!archivePath || inspecting}
              className="rounded border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 disabled:opacity-40"
              title="Decrypt and list files inside the archive without extracting them to disk"
            >
              {inspecting ? 'Reading Contents...' : 'Browse Contents'}
            </button>
            <button
              onClick={() => void runRestore()}
              disabled={!archivePath || !restoreDest || restoring}
              className="rounded bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-4 py-1.5 text-xs disabled:opacity-40"
              title="Decrypt, verify manifest SHA-256 hashes, run git fsck on Git repos, and extract into your empty destination folder"
            >
              {restoring ? 'Decrypting & Verifying...' : 'Decrypt, Verify & Restore'}
            </button>
          </div>
        </div>

        {tocItems.length > 0 && (
          <div className="bb-elevated rounded-lg p-3 max-h-64 overflow-y-auto space-y-1 font-mono text-[11px]">
            <div className="flex items-center justify-between text-slate-400 mb-1.5">
              <span>Click any entry below to set its top-level folder for Single-Repo Restore:</span>
              <span>{tocItems.length.toLocaleString()} entries{tocItems.length > 120 ? ' (showing first 120)' : ''}</span>
            </div>
            {tocItems.slice(0, 120).map((item, idx) => {
              const prefix = item.path.split('/')[0] ?? item.path;
              return (
                <button
                  key={idx}
                  onClick={() => {
                    setOnlyPrefix(prefix);
                    onToast('Single-Repo Filter Set', `Restore will extract only "${prefix}".`, 'info');
                  }}
                  className="w-full text-left flex justify-between gap-2 hover:bg-sky-500/15 px-1.5 py-0.5 rounded"
                >
                  <span className="truncate">{item.path}</span>
                  <span className="text-slate-500 shrink-0">{item.kind === 'file' ? formatBytesUi(item.size) : item.kind}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Restore Guarantees & Offline Recovery Reference */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
        <div className="bb-card p-4 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <ShieldCheck className="h-4 w-4 text-bb-success shrink-0" />
            <span>Cryptographic + Git Verification</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Every restored archive is AEAD-authenticated before extraction, checked against its signed manifest SHA-256 index, and validated with read-only <code>git fsck</code> on restored repositories.
          </p>
        </div>

        <div className="bb-card p-4 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <Layers className="h-4 w-4 text-bb-accent shrink-0" />
            <span>Automatic Differential Merge</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Point the wizard directly at any <code>_diff</code> archive. Backup Bridge automatically finds its protected Base Full, merges both layers, and honors recorded file deletions cleanly.
          </p>
        </div>

        <div className="bb-card p-4 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <Terminal className="h-4 w-4 text-bb-info shrink-0" />
            <span>Zero-App Offline Decryption</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Even on a fresh machine without Backup Bridge installed, any <code>.bbx</code> archive can be decrypted offline with Node.js using{' '}
            <code>node scripts/decrypt-bbx.mjs</code> and your master passphrase.
          </p>
        </div>
      </div>
    </div>
  );
};
