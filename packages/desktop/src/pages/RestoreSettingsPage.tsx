import React, { useEffect, useState } from 'react';
import {
  Download,
  FolderSearch,
  GitPullRequest,
  HardDrive,
  KeyRound,
  Lock,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { AppConfig, PassphraseStatus, PassphraseStrength, TarListItem } from '@backup-bridge/core';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';
import { formatBytesUi } from '../types/bridge';

export const RestoreSettingsPage: React.FC<{
  config: AppConfig;
  passStatus: PassphraseStatus;
  freeStagingBytes: number | null;
  stagingDir: string;
  initialRestoreArchive?: string;
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({
  config,
  passStatus,
  freeStagingBytes,
  stagingDir,
  initialRestoreArchive,
  onSaveConfig,
  onRefresh,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<'settings' | 'restore'>(initialRestoreArchive ? 'restore' : 'settings');

  // Passphrase state
  const [pass1, setPass1] = useState('');
  const [pass2, setPass2] = useState('');
  const [strength, setStrength] = useState<PassphraseStrength | null>(null);
  const [recoveryKit, setRecoveryKit] = useState('');

  // Restore Wizard state
  const [archivePath, setArchivePath] = useState(initialRestoreArchive ?? '');
  const [restoreDest, setRestoreDest] = useState('');
  const [onlyPrefix, setOnlyPrefix] = useState('');
  const [tocItems, setTocItems] = useState<TarListItem[]>([]);
  const [restoring, setRestoring] = useState(false);

  // Config Vault state
  const [vaultRevisions, setVaultRevisions] = useState<Array<{ filePath: string; fileName: string; kind: string; modifiedAt: string; sizeBytes: number }>>([]);
  const [gitSyncBusy, setGitSyncBusy] = useState(false);
  const [gitRemoteInput, setGitRemoteInput] = useState(config.machine.configGitRemoteUrl);
  const [gitSyncFeedback, setGitSyncFeedback] = useState<{
    tone: 'success' | 'error' | 'info';
    message: string;
    at: string;
  } | null>(null);

  useEffect(() => {
    setGitRemoteInput(config.machine.configGitRemoteUrl);
  }, [config.machine.configGitRemoteUrl]);

  const handlePassChange = async (val: string) => {
    setPass1(val);
    if (window.backupBridge && val) {
      setStrength(await window.backupBridge.evaluatePassphrase(val));
    } else {
      setStrength(null);
    }
  };

  const savePass = async () => {
    if (!window.backupBridge) return;
    if (pass1 !== pass2) {
      onToast('Passphrase Mismatch', 'The two passphrases do not match.', 'error');
      return;
    }
    try {
      const st = await window.backupBridge.setPassphrase(pass1);
      setPass1('');
      setPass2('');
      setStrength(null);
      await onRefresh();
      onToast('Master Passphrase Saved ✓', `Stored securely via ${st.backend} (keyId=${st.keyIdShort}).`, 'success');
    } catch (err) {
      onToast('Failed to Save Passphrase', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const loadRecoveryKit = async () => {
    if (!window.backupBridge) return;
    try {
      const kit = await window.backupBridge.generateRecoveryKit();
      setRecoveryKit(kit);
    } catch (err) {
      onToast('Recovery Kit Error', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const inspectToc = async () => {
    if (!window.backupBridge || !archivePath) return;
    try {
      const items = await window.backupBridge.listArchiveContents(archivePath);
      setTocItems(items);
      onToast('Archive Decrypted for Inspection', `Found ${items.length} entries inside archive.`, 'info');
    } catch (err) {
      onToast('Inspection Failed', err instanceof Error ? err.message : String(err), 'error');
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

  const browseVaultFolder = async () => {
    if (!window.backupBridge) return;
    const dir = await window.backupBridge.pickDirectory('Select Cloud Drive or External Drive Containing Backup-Bridge/_config');
    if (!dir) return;
    const revs = await window.backupBridge.listVaultRevisions(dir);
    setVaultRevisions(revs);
    if (revs.length === 0) onToast('No Encrypted Config Found', `No .bbcfg bundles found under ${dir}`, 'warning');
  };

  const restoreFromVault = async (filePath: string) => {
    if (!window.backupBridge) return;
    try {
      const res = await window.backupBridge.restoreVaultConfig(filePath, true);
      await onRefresh();
      onToast('Setup Restored ✓', `Decrypted & applied ${res.kind} saved by ${res.machineName}.`, 'success');
    } catch (err) {
      onToast('Config Restore Failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const saveGitRemoteUrl = async (): Promise<boolean> => {
    const trimmed = gitRemoteInput.trim();
    if (trimmed === config.machine.configGitRemoteUrl.trim()) return true;
    try {
      await onSaveConfig({
        ...config,
        machine: { ...config.machine, configGitRemoteUrl: trimmed },
      });
      setGitSyncFeedback({
        tone: 'info',
        message: trimmed ? `Saved remote URL: ${trimmed}` : 'Cleared remote URL.',
        at: new Date().toLocaleTimeString(),
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGitSyncFeedback({ tone: 'error', message: msg, at: new Date().toLocaleTimeString() });
      return false;
    }
  };

  const runGitConfigSync = async (direction: 'push' | 'pull', apply = false) => {
    if (!window.backupBridge) return;
    setGitSyncBusy(true);
    setGitSyncFeedback({
      tone: 'info',
      message: direction === 'push' ? 'Encrypting config & pushing to Git remote...' : 'Pulling & decrypting from Git remote...',
      at: new Date().toLocaleTimeString(),
    });
    try {
      const saved = await saveGitRemoteUrl();
      if (!saved) return;
      const res = await window.backupBridge.configGitSync(direction, apply);
      await onRefresh();
      setGitSyncFeedback({
        tone: res.action === 'disabled' ? 'error' : 'success',
        message: res.message,
        at: new Date().toLocaleTimeString(),
      });
      onToast(
        `Private Config Git ${direction.toUpperCase()}`,
        res.message,
        res.action === 'disabled' ? 'warning' : 'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGitSyncFeedback({ tone: 'error', message: msg, at: new Date().toLocaleTimeString() });
      onToast('Private Config Git Error', msg, 'error');
    } finally {
      setGitSyncBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Restore Wizard, Security & Config Vault</h1>
          <p className="text-xs text-slate-400">
            Safe decrypt/restore (full or single-repo), OS-backed master key, staging drive, and portable encrypted config channels
          </p>
        </div>
        <div className="flex rounded-lg border border-slate-800 p-0.5 bg-slate-900/70 text-xs font-mono">
          <button
            onClick={() => setSubTab('settings')}
            className={`px-3 py-1 rounded-md ${subTab === 'settings' ? 'bg-sky-500 text-bb-on-accent font-semibold' : 'text-slate-400'}`}
          >
            Security & Vault
          </button>
          <button
            onClick={() => setSubTab('restore')}
            className={`px-3 py-1 rounded-md ${subTab === 'restore' ? 'bg-sky-500 text-bb-on-accent font-semibold' : 'text-slate-400'}`}
          >
            Restore Wizard
          </button>
        </div>
      </div>

      {subTab === 'restore' ? (
        <div className="bb-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <RotateCcw className="h-4 w-4 text-bb-info" />
            Safe Verified Restore (.tar.zst.bbx, .7z.bbx, .7z, Legacy .tar.aes)
          </div>
          <p className="text-xs text-slate-400">
            Backup Bridge ALWAYS refuses to overwrite live source directories. Restore into a fresh empty folder, inspect files, then move across.
            If you choose a <strong>Differential (<code>_diff</code>)</strong> archive, Backup Bridge automatically locates its Base Full archive, extracts Base Full first, overlays the differential changes, applies recorded deletions, and runs <code>git fsck</code> on the merged repositories.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <label className="text-[11px] font-mono text-slate-400">Encrypted Archive File</label>
              <div className="flex gap-1.5">
                <input
                  value={archivePath}
                  onChange={(e) => setArchivePath(e.target.value)}
                  placeholder="Path to *.tar.zst.bbx / *.7z / *.tar.aes"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                />
                <button
                  onClick={async () => {
                    const p = await window.backupBridge?.pickFile('Choose Encrypted Backup Archive');
                    if (p) setArchivePath(p);
                  }}
                  className="rounded border border-slate-700 px-2.5 hover:bg-slate-800"
                >
                  <FolderSearch className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-mono text-slate-400">New Empty Destination Folder</label>
              <div className="flex gap-1.5">
                <input
                  value={restoreDest}
                  onChange={(e) => setRestoreDest(e.target.value)}
                  placeholder="e.g. C:\Restored\Snapshot-Check"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                />
                <button
                  onClick={async () => {
                    const d = await window.backupBridge?.pickDirectory('Select Empty Restore Folder');
                    if (d) setRestoreDest(d);
                  }}
                  className="rounded border border-slate-700 px-2.5 hover:bg-slate-800"
                >
                  <FolderSearch className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              value={onlyPrefix}
              onChange={(e) => setOnlyPrefix(e.target.value)}
              placeholder="Optional selective prefix (e.g. my-single-repo) — leave blank for full restore"
              className="flex-1 min-w-64 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
            />
            <button
              onClick={() => void inspectToc()}
              disabled={!archivePath}
              className="rounded border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 disabled:opacity-40"
            >
              Browse Contents
            </button>
            <button
              onClick={() => void runRestore()}
              disabled={!archivePath || !restoreDest || restoring}
              className="rounded bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-4 py-1.5 text-xs disabled:opacity-40"
            >
              {restoring ? 'Decrypting & Verifying...' : 'Decrypt, Verify & Restore'}
            </button>
          </div>

          {tocItems.length > 0 && (
            <div className="bb-elevated rounded-lg p-3 max-h-56 overflow-y-auto space-y-1 font-mono text-[11px]">
              <div className="text-slate-400 mb-1">Click any top-level entry to select it for Single-Repo Restore:</div>
              {tocItems.slice(0, 120).map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => setOnlyPrefix(item.path.split('/')[0] ?? item.path)}
                  className="w-full text-left flex justify-between hover:bg-sky-500/15 px-1.5 py-0.5 rounded"
                >
                  <span className="truncate">{item.path}</span>
                  <span className="text-slate-500 shrink-0">{item.kind === 'file' ? formatBytesUi(item.size) : item.kind}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Master Encryption Passphrase Card */}
          <div className="bb-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-bb-success" />
                <h2 className="text-sm font-semibold">Master Encryption Key</h2>
              </div>
              <StatusBadge
                label={passStatus.configured ? `key:${passStatus.keyIdShort} (${passStatus.backend})` : 'NOT SET'}
                tone={passStatus.configured ? 'emerald' : 'rose'}
              />
            </div>
            <p className="text-[11px] text-slate-400">
              Use the exact same passphrase on all your Windows &amp; Linux machines. Stored only in OS DPAPI / Linux Keyring — never in Git or Cloud.
            </p>
            <div className="space-y-2">
              <input
                type="password"
                value={pass1}
                onChange={(e) => void handlePassChange(e.target.value)}
                placeholder="New master passphrase (16+ chars recommended)"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="password"
                value={pass2}
                onChange={(e) => setPass2(e.target.value)}
                placeholder="Confirm passphrase"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
              />
              {strength && (
                <div className="text-[11px] font-mono flex items-center justify-between">
                  <span className={strength.valid ? 'text-bb-success' : 'text-bb-danger'}>
                    Strength: {strength.label}
                  </span>
                  <span className="text-slate-500">{strength.feedback[0] ?? 'Strong key ✓'}</span>
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => void savePass()}
                disabled={!pass1 || pass1 !== pass2}
                className="rounded bg-emerald-500 hover:bg-emerald-400 text-bb-on-accent font-semibold px-3 py-1.5 text-xs disabled:opacity-40"
              >
                Save Passphrase
              </button>
              <button
                onClick={() => void loadRecoveryKit()}
                disabled={!passStatus.configured}
                className="rounded border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-bb-info" />
                Offline Recovery Kit
              </button>
            </div>
            {recoveryKit && (
              <pre className="bb-elevated rounded p-2.5 text-[10px] font-mono overflow-x-auto max-h-44 text-slate-300">
                {recoveryKit}
              </pre>
            )}
          </div>

          {/* Staging Drive, Machine Identity & Verification Depth */}
          <div className="bb-card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-bb-accent" />
              <h2 className="text-sm font-semibold">Machine Identity, Staging & Alerts</h2>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-400">Friendly Machine Name</span>
                <input
                  value={config.machine.machineName}
                  onChange={(e) =>
                    void onSaveConfig({ ...config, machine: { ...config.machine, machineName: e.target.value } })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                  <span>Verification Mode</span>
                  <InfoTip text="Balanced verifies the full cryptographic AEAD stream on every run and performs a full extract + SHA-256 + git fsck check every 7 days. Paranoid extracts and verifies every single file on every run (needs ~2x staging free space)." align="right" />
                </span>
                <select
                  value={config.profile.verificationMode}
                  onChange={(e) =>
                    void onSaveConfig({
                      ...config,
                      profile: { ...config.profile, verificationMode: e.target.value as 'balanced' | 'paranoid' },
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono"
                >
                  <option value="balanced">Balanced (AEAD daily + Full weekly)</option>
                  <option value="paranoid">Paranoid (Full extract + fsck every run)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                  <span>Files Modified Live During Backup</span>
                  <InfoTip text="Controls what happens when an IDE or Git modifies a file mid-backup while 0 files are missing and 0 are corrupted. Genuine storage corruption ALWAYS fails hard." />
                </span>
                <select
                  value={config.profile.liveChangePolicy ?? 'ask-approval'}
                  onChange={(e) =>
                    void onSaveConfig({
                      ...config,
                      profile: {
                        ...config.profile,
                        liveChangePolicy: e.target.value as 'ask-approval' | 'reconcile' | 'strict',
                      },
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono"
                >
                  <option value="ask-approval">Ask my approval before publishing (Recommended)</option>
                  <option value="reconcile">Auto-reconcile &amp; verify up to limit</option>
                  <option value="strict">Strict — always fail immediately</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-400">Auto-Reconcile Limit (Files)</span>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={config.profile.maxLiveChangedFiles ?? 25}
                  onChange={(e) => {
                    const num = Math.max(0, Math.min(5000, Number(e.target.value) || 0));
                    void onSaveConfig({
                      ...config,
                      profile: { ...config.profile, maxLiveChangedFiles: num },
                    });
                  }}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono"
                />
              </label>
            </div>
            <p className="text-[11px] text-slate-500">
              When files change live on disk mid-backup (e.g. Git reflog or IDE edit) with <strong>0 missing / 0 corruption</strong>, Approval mode holds the staged copy on Dashboard so you can re-verify &amp; publish in seconds or clear staging. Auto-reconcile handles up to the limit automatically and asks approval above it. Genuine storage corruption always fails hard.
            </p>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-[10px] font-mono text-slate-400">
                <span>Staging Folder (Free: {formatBytesUi(freeStagingBytes)})</span>
                <span>Current: {stagingDir}</span>
              </div>
              <div className="flex gap-1.5">
                <input
                  value={config.machine.stagingPath}
                  onChange={(e) =>
                    void onSaveConfig({ ...config, machine: { ...config.machine, stagingPath: e.target.value } })
                  }
                  placeholder="Default OS LocalAppData staging (or pick another drive)"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono"
                />
                <button
                  onClick={async () => {
                    const picked = await window.backupBridge?.pickDirectory('Choose Staging Drive Folder');
                    if (picked) void onSaveConfig({ ...config, machine: { ...config.machine, stagingPath: picked } });
                  }}
                  className="rounded border border-slate-700 px-2 hover:bg-slate-800"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-[11px] pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.profile.skipIfUnchanged}
                  onChange={(e) =>
                    void onSaveConfig({
                      ...config,
                      profile: { ...config.profile, skipIfUnchanged: e.target.checked },
                    })
                  }
                />
                <span>Skip Unchanged</span>
                <InfoTip text="Skips creating a duplicate archive when the source folder tree SHA-256 hash matches the previous verified snapshot." />
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.profile.requireGitFsck}
                  onChange={(e) =>
                    void onSaveConfig({
                      ...config,
                      profile: { ...config.profile, requireGitFsck: e.target.checked },
                    })
                  }
                />
                <span>Require <code>git fsck</code></span>
                <InfoTip text="Runs `git fsck` on restored Git repositories during full verification and restores to prove zero Git object corruption." />
              </label>
            </div>
          </div>

          {/* Channel A: Destination Encrypted Config Vault (.bbcfg) */}
          <div className="bb-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-bb-info" />
                <h2 className="text-sm font-semibold">Channel A — Drive/Cloud Config Vault (.bbcfg)</h2>
              </div>
              <StatusBadge label={config.profile.configSync.syncToDestinations ? 'AUTO-SYNC ON' : 'OFF'} tone="sky" />
            </div>
            <p className="text-[11px] text-slate-400">
              Automatically saves AEAD-encrypted config revisions (`_config/*.bbcfg`) alongside your backups for offline disaster recovery.
            </p>
            <button
              onClick={() => void browseVaultFolder()}
              className="rounded border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 flex items-center gap-1.5"
            >
              <FolderSearch className="h-3.5 w-3.5 text-bb-info" />
              Browse Cloud / External Drive for `.bbcfg` Revisions
            </button>
            {vaultRevisions.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {vaultRevisions.map((r) => (
                  <div key={r.filePath} className="bb-elevated rounded p-2 flex items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="truncate">
                      <div>{r.fileName}</div>
                      <div className="text-[10px] text-slate-500">{r.modifiedAt.slice(0, 19).replace('T', ' ')}</div>
                    </div>
                    <button
                      onClick={() => void restoreFromVault(r.filePath)}
                      className="rounded border border-sky-500/40 px-2 py-0.5 text-bb-info hover:bg-sky-500/15 shrink-0"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Channel B: Optional Private Config & Fleet Git Repo (Auto Encrypt-on-Push / Decrypt-on-Pull) */}
          <div className="bb-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitPullRequest className="h-4 w-4 text-bb-success" />
                <h2 className="text-sm font-semibold">Channel B — Private Config Git Repo</h2>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge
                  label={
                    !config.profile.configSync.gitRepo.enabled
                      ? 'DISABLED'
                      : config.machine.lastSyncedProfileHash
                        ? 'SYNCED ✓'
                        : 'NOT PUSHED YET'
                  }
                  tone={
                    !config.profile.configSync.gitRepo.enabled
                      ? 'slate'
                      : config.machine.lastSyncedProfileHash
                        ? 'emerald'
                        : 'amber'
                  }
                />
                <label className="flex items-center gap-1.5 text-xs font-mono cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.profile.configSync.gitRepo.enabled}
                    onChange={(e) =>
                      void onSaveConfig({
                        ...config,
                        profile: {
                          ...config.profile,
                          configSync: {
                            ...config.profile.configSync,
                            gitRepo: { ...config.profile.configSync.gitRepo, enabled: e.target.checked },
                          },
                        },
                      })
                    }
                  />
                  Enable
                </label>
              </div>
            </div>
            <p className="text-[11px] text-slate-400">
              Create a <strong>separate empty Private GitHub repo</strong> (e.g. <code>backup-bridge-config</code>) — never your app source repo. Backup Bridge encrypts <code>.bbcfg</code> on push, merges edits conflict-free across unlimited Windows &amp; Linux machines, keeps local paths per-machine, and syncs each machine&apos;s backup &amp; scheduled job status into the Dashboard Fleet panel. Zero plaintext or OAuth tokens ever touch Git.
            </p>
            <div className="flex gap-1.5">
              <input
                value={gitRemoteInput}
                onChange={(e) => setGitRemoteInput(e.target.value)}
                onBlur={() => {
                  if (gitRemoteInput.trim() !== config.machine.configGitRemoteUrl.trim()) {
                    void saveGitRemoteUrl();
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveGitRemoteUrl();
                }}
                placeholder="https://github.com/<user>/backup-bridge-config.git or git@github.com:<user>/backup-bridge-config.git"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
              />
              {gitRemoteInput.trim() !== config.machine.configGitRemoteUrl.trim() && (
                <button
                  onClick={() => void saveGitRemoteUrl()}
                  disabled={gitSyncBusy}
                  className="rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 text-xs font-mono text-bb-info shrink-0"
                >
                  Save URL
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={gitSyncBusy || !config.profile.configSync.gitRepo.enabled || !gitRemoteInput.trim()}
                onClick={() => void runGitConfigSync('push')}
                className="rounded border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 px-3 py-1.5 text-xs font-mono text-bb-success flex items-center gap-1.5"
              >
                <Upload className="h-3.5 w-3.5" /> {gitSyncBusy ? 'Syncing...' : 'Encrypt & Push'}
              </button>
              <button
                disabled={gitSyncBusy || !config.profile.configSync.gitRepo.enabled || !gitRemoteInput.trim()}
                onClick={() => void runGitConfigSync('pull', true)}
                className="rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-3 py-1.5 text-xs font-mono text-bb-info flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" /> Pull &amp; Decrypt
              </button>
              {config.machine.lastSyncedProfileHash && (
                <span className="text-[10px] font-mono text-slate-500">
                  Last synced hash: {config.machine.lastSyncedProfileHash.slice(0, 10)}
                </span>
              )}
            </div>
            {gitSyncFeedback && (
              <div
                className={`rounded border px-2.5 py-2 text-[11px] font-mono break-words ${
                  gitSyncFeedback.tone === 'success'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-bb-success'
                    : gitSyncFeedback.tone === 'error'
                      ? 'border-rose-500/40 bg-rose-500/10 text-bb-danger'
                      : 'border-sky-500/35 bg-sky-500/10 text-bb-info'
                }`}
              >
                <span className="text-slate-400 mr-1.5">[{gitSyncFeedback.at}]</span>
                {gitSyncFeedback.message}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
