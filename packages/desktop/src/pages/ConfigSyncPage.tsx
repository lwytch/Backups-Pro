import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderSearch,
  GitPullRequest,
  HelpCircle,
  KeyRound,
  Layers,
  Lock,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { AppConfig, PassphraseStatus } from '@backup-bridge/core';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';

export const ConfigSyncPage: React.FC<{
  config: AppConfig;
  passStatus: PassphraseStatus;
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNavigate?: (tab: string) => void;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ config, passStatus, onSaveConfig, onRefresh, onNavigate, onToast }) => {
  const [vaultRevisions, setVaultRevisions] = useState<
    Array<{ filePath: string; fileName: string; kind: string; modifiedAt: string; sizeBytes: number }>
  >([]);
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

  const updateConfigSync = async (
    patch: Partial<AppConfig['profile']['configSync']>,
    toastMsg?: string
  ) => {
    const nowIso = new Date().toISOString();
    await onSaveConfig({
      ...config,
      profile: {
        ...config.profile,
        updatedAt: nowIso,
        configSync: {
          ...config.profile.configSync,
          ...patch,
        },
      },
    });
    if (toastMsg) onToast('Config Sync Updated ✓', toastMsg, 'success');
  };

  const updateGitRepo = async (
    patch: Partial<AppConfig['profile']['configSync']['gitRepo']>,
    toastMsg?: string
  ) => {
    await updateConfigSync(
      {
        gitRepo: {
          ...config.profile.configSync.gitRepo,
          ...patch,
        },
      },
      toastMsg
    );
  };

  const browseVaultFolder = async () => {
    if (!window.backupBridge) return;
    const dir = await window.backupBridge.pickDirectory(
      'Select Cloud Drive or External Drive Containing Backup-Bridge/_config'
    );
    if (!dir) return;
    try {
      const revs = await window.backupBridge.listVaultRevisions(dir);
      setVaultRevisions(revs);
      if (revs.length === 0) {
        onToast('No Encrypted Config Found', `No .bbcfg bundles found under ${dir}`, 'warning');
      } else {
        onToast('Config Vault Found ✓', `Found ${revs.length} encrypted .bbcfg revision(s) in ${dir}.`, 'info');
      }
    } catch (err) {
      onToast('Vault Scan Failed', err instanceof Error ? err.message : String(err), 'error');
    }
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
      const msg = trimmed ? `Saved private config remote URL: ${trimmed}` : 'Cleared private config remote URL.';
      setGitSyncFeedback({
        tone: 'info',
        message: msg,
        at: new Date().toLocaleTimeString(),
      });
      onToast('Remote URL Saved ✓', msg, 'success');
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
      message:
        direction === 'push'
          ? 'Encrypting config & pushing to private Git remote...'
          : 'Pulling & decrypting from private Git remote...',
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

  const gitCfg = config.profile.configSync.gitRepo;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <GitPullRequest className="h-5 w-5 text-bb-info" />
            Config Sync &amp; Multi-Machine Vault
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Keep your backup groups, schedules, retention policies, and fleet health synchronized securely across unlimited Windows &amp; Linux machines using zero-plaintext AEAD bundles (<code>.bbcfg</code>).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge
            label={config.profile.configSync.syncToDestinations ? 'CHANNEL A: ON' : 'CHANNEL A: OFF'}
            tone={config.profile.configSync.syncToDestinations ? 'sky' : 'slate'}
            tooltip="Channel A automatically writes encrypted .bbcfg backups to every attached destination drive & cloud folder."
          />
          <StatusBadge
            label={
              !gitCfg.enabled
                ? 'CHANNEL B: OFF'
                : config.machine.lastSyncedProfileHash
                  ? 'CHANNEL B: SYNCED ✓'
                  : 'CHANNEL B: READY'
            }
            tone={!gitCfg.enabled ? 'slate' : config.machine.lastSyncedProfileHash ? 'emerald' : 'amber'}
            tooltip="Channel B syncs encrypted .bbcfg bundles and fleet status heartbeats via a separate Private Git repository."
          />
        </div>
      </div>

      {/* Missing Passphrase Warning Banner */}
      {!passStatus.configured && (
        <div className="bb-card border-rose-500/40 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-bb-danger">
            <KeyRound className="h-4 w-4 shrink-0" />
            <span>
              Set your <strong>Master Encryption Key</strong> in Setup first — both Channel A and Channel B encrypt <code>.bbcfg</code> bundles with your master passphrase before writing anything to disk or Git.
            </span>
          </div>
          {onNavigate && (
            <button
              onClick={() => onNavigate('setup')}
              className="rounded border border-rose-500/40 px-2.5 py-1 text-xs font-mono text-bb-danger hover:bg-rose-500/15 shrink-0"
            >
              Open Setup →
            </button>
          )}
        </div>
      )}

      {/* Channel A & Channel B Side-by-Side Operational Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Channel A: Destination Encrypted Config Vault (.bbcfg) */}
        <div className="bb-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-bb-info" />
              <h2 className="text-sm font-semibold">Channel A — Drive &amp; Cloud Config Vault</h2>
              <InfoTip text="Writes AEAD-encrypted _config/fleet-profile.latest.bbcfg and per-machine snapshots alongside your backups on every destination drive/cloud folder. Works 100% offline with zero Git account." />
            </div>
            <label className="flex items-center gap-1.5 text-xs font-mono cursor-pointer">
              <input
                type="checkbox"
                checked={config.profile.configSync.syncToDestinations}
                onChange={(e) =>
                  void updateConfigSync(
                    { syncToDestinations: e.target.checked },
                    `Channel A automatic drive vault sync ${e.target.checked ? 'enabled' : 'disabled'}.`
                  )
                }
              />
              <span>Auto-sync</span>
            </label>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Every time a backup completes, Backup Bridge saves an AEAD-encrypted snapshot of your profile and machine config into{' '}
            <code>Backup-Bridge/_config/*.bbcfg</code> on your USB drives and cloud sync folders. Ideal for offline disaster recovery or setting up a new PC straight from an external drive.
          </p>

          <div className="bb-elevated rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-slate-300 font-medium">Revisions to keep per drive</span>
              <InfoTip text="Number of historical timestamped .bbcfg config revisions kept alongside the latest snapshot inside _config/ on each drive." />
            </label>
            <input
              type="number"
              min={1}
              max={50}
              value={config.profile.configSync.keepRevisions}
              onChange={(e) => {
                const keepRevisions = Math.max(1, Math.min(50, Number(e.target.value) || 5));
                void updateConfigSync({ keepRevisions }, `Channel A will keep ${keepRevisions} config revision(s) per drive.`);
              }}
              className="w-20 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-mono text-center"
            />
          </div>

          <div className="space-y-2.5">
            <button
              onClick={() => void browseVaultFolder()}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 flex items-center gap-1.5"
              title="Inspect any cloud sync folder or USB drive for encrypted .bbcfg backup configurations"
            >
              <FolderSearch className="h-3.5 w-3.5 text-bb-info" />
              Browse Drive / Cloud for <code>.bbcfg</code> Revisions
            </button>

            {vaultRevisions.length > 0 && (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {vaultRevisions.map((r) => (
                  <div
                    key={r.filePath}
                    className="bb-elevated rounded p-2.5 flex items-center justify-between gap-2 text-[11px] font-mono"
                  >
                    <div className="truncate">
                      <div className="text-slate-200">{r.fileName}</div>
                      <div className="text-[10px] text-slate-500">
                        {r.modifiedAt.slice(0, 19).replace('T', ' ')} · {r.kind}
                      </div>
                    </div>
                    <button
                      onClick={() => void restoreFromVault(r.filePath)}
                      className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-bb-info hover:bg-sky-500/20 shrink-0"
                    >
                      Decrypt &amp; Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Channel B: Optional Private Config & Fleet Git Repo */}
        <div className="bb-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <GitPullRequest className="h-4 w-4 text-bb-success" />
              <h2 className="text-sm font-semibold">Channel B — Private Config &amp; Fleet Git Repo</h2>
              <InfoTip text="Optional separate empty Private Git repository (e.g. backup-bridge-config) used strictly for encrypted .bbcfg profile sync and multi-machine Fleet heartbeats." />
            </div>
            <label className="flex items-center gap-1.5 text-xs font-mono cursor-pointer">
              <input
                type="checkbox"
                checked={gitCfg.enabled}
                onChange={(e) =>
                  void updateGitRepo(
                    { enabled: e.target.checked },
                    `Channel B Private Config Git Repo ${e.target.checked ? 'enabled' : 'disabled'}.`
                  )
                }
              />
              <span>Enable</span>
            </label>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Point to a <strong>separate empty Private GitHub/GitLab repo</strong> (e.g. <code>backup-bridge-config</code>) — never your app source code repo. Backup Bridge encrypts everything to <code>.bbcfg</code> before pushing, merges simultaneous edits conflict-free across unlimited Windows &amp; Linux PCs, and updates the Dashboard Fleet panel.
          </p>

          <div className="space-y-1.5">
            <label className="text-[11px] font-mono text-slate-300 flex items-center gap-1.5">
              <span>Private Config Git Remote URL (stored locally per machine)</span>
              <InfoTip text="Uses your existing local Git credentials (SSH key or Git Credential Manager). Backup Bridge never stores GitHub passwords or OAuth tokens." />
            </label>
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
          </div>

          {/* Granular Channel B Sync Triggers */}
          <div className="bb-elevated rounded-lg p-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={gitCfg.autoPushOnConfigChange}
                onChange={(e) =>
                  void updateGitRepo(
                    { autoPushOnConfigChange: e.target.checked },
                    `Auto-push on config edit ${e.target.checked ? 'enabled' : 'disabled'}.`
                  )
                }
              />
              <span>Auto-push on config edits</span>
              <InfoTip text="Automatically encrypts and pushes your updated profile.json when you change groups, destinations, or schedules." />
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={gitCfg.autoPushAfterBackup}
                onChange={(e) =>
                  void updateGitRepo(
                    { autoPushAfterBackup: e.target.checked },
                    `Auto-push fleet status after backups ${e.target.checked ? 'enabled' : 'disabled'}.`
                  )
                }
              />
              <span>Auto-push after backups</span>
              <InfoTip text="Publishes this machine's latest backup timestamp, snapshot count, and scheduled-job health to your other PCs after each run." />
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={gitCfg.autoPullOnStart}
                onChange={(e) =>
                  void updateGitRepo(
                    { autoPullOnStart: e.target.checked },
                    `Auto-pull fleet & config on startup ${e.target.checked ? 'enabled' : 'disabled'}.`
                  )
                }
              />
              <span>Auto-pull on startup</span>
              <InfoTip text="Pulls remote fleet status heartbeats and profile updates automatically whenever Backup Bridge opens." />
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={gitCfg.encryptFleetStatus}
                onChange={(e) =>
                  void updateGitRepo(
                    { encryptFleetStatus: e.target.checked },
                    `Encrypted fleet status ${e.target.checked ? 'enabled' : 'disabled'}.`
                  )
                }
              />
              <span>Encrypt fleet heartbeats</span>
              <InfoTip text="Recommended ON: encrypts machine names, backup timestamps, and destination status inside fleet/*.bbcfg so Git sees zero metadata." align="right" />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={gitSyncBusy || !gitCfg.enabled || !gitRemoteInput.trim() || !passStatus.configured}
              onClick={() => void runGitConfigSync('push')}
              className="rounded border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 px-3 py-1.5 text-xs font-mono text-bb-success flex items-center gap-1.5"
              title="Encrypt profile.json and this machine's fleet status into .bbcfg and push to your private config Git repo"
            >
              <Upload className="h-3.5 w-3.5" /> {gitSyncBusy ? 'Syncing...' : 'Encrypt & Push'}
            </button>
            <button
              disabled={gitSyncBusy || !gitCfg.enabled || !gitRemoteInput.trim() || !passStatus.configured}
              onClick={() => void runGitConfigSync('pull', true)}
              className="rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-3 py-1.5 text-xs font-mono text-bb-info flex items-center gap-1.5"
              title="Pull encrypted .bbcfg files from your private config repo, decrypt locally, and merge conflict-free into this machine"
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

      {/* Full Plain-English Config Sync Guide */}
      <div className="bb-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-4 w-4 text-bb-info" />
          <h2 className="text-sm font-semibold">How Config Sync Works (Complete Architecture Guide)</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
          <div className="bb-elevated rounded-lg p-3.5 space-y-1.5">
            <div className="font-semibold text-slate-100 flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-bb-info shrink-0" />
              <span>1. Shared Profile vs Local Machine</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              <strong className="text-slate-200">Synced (<code>profile.json</code>):</strong> Source Group names, backup formats, exclusions, retention rules, automatic schedules, registered USB drive IDs, notification preferences, and safety defaults.
            </p>
            <p className="text-slate-400 leading-relaxed">
              <strong className="text-slate-200">Local only (<code>machine.json</code>):</strong> Local folder paths (e.g. <code>C:\Path\To\Projects</code> on Windows vs <code>~/projects</code> on Linux), cloud mount roots, staging drive, machine name, and <code>rclone</code>/<code>restic</code> tool paths.
            </p>
          </div>

          <div className="bb-elevated rounded-lg p-3.5 space-y-1.5">
            <div className="font-semibold text-slate-100 flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-bb-success shrink-0" />
              <span>2. Conflict-Free Multi-Machine Merge</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              If your Windows desktop and Linux laptop both edit settings while offline, Backup Bridge merges by unique item ID, per-item <code>updatedAt</code> timestamps, and deletion tombstones (<code>deletedIds</code>) — so edits never clobber each other and deleted groups stay deleted.
            </p>
            <p className="text-slate-400 leading-relaxed">
              Note: your actual backup files NEVER go into Channel B — only tiny encrypted configuration &amp; heartbeat bundles (~5–20 KB).
            </p>
          </div>

          <div className="bb-elevated rounded-lg p-3.5 space-y-1.5">
            <div className="font-semibold text-slate-100 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-bb-accent shrink-0" />
              <span>3. Zero-Plaintext Security Guard</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Every <code>.bbcfg</code> file is encrypted locally with <code>scrypt</code> + <code>AES-256-GCM</code> using your Master Encryption Key. A hard pre-push guard inspects every staged file for the <code>BBCF</code> magic header and blocks pushes if any unexpected plaintext file is ever present.
            </p>
            <p className="text-slate-400 leading-relaxed">
              Your master passphrase is NEVER written into <code>.bbcfg</code> — it lives strictly in Windows DPAPI / Linux Keyring.
            </p>
          </div>
        </div>

        <details className="bb-elevated rounded-lg p-3.5 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-200">
            Step-by-Step: Linking a Second Windows or Linux Machine (4 Steps)
          </summary>
          <ol className="mt-2.5 list-decimal pl-5 space-y-1.5 text-slate-300 leading-relaxed">
            <li>
              <strong>On Machine 1 (primary):</strong> Set your Master Passphrase in <strong>Setup</strong>. Create an empty private Git repository (e.g. <code>backup-bridge-config</code>), enable <strong>Channel B</strong> above, paste the remote URL, and click <strong>Encrypt &amp; Push</strong>. (Or skip Git entirely and rely on <strong>Channel A</strong> via your USB/cloud drive.)
            </li>
            <li>
              <strong>On Machine 2 (Windows or Linux):</strong> Install Backup Bridge and enter the <strong>exact same Master Passphrase</strong> in <strong>Setup</strong> (verify the short <code>key:XXXX</code> badge matches Machine 1).
            </li>
            <li>
              <strong>Pull your shared profile:</strong> Open <strong>Config Sync</strong>, enter the same Private Config Git Repo URL, enable Channel B, and click <strong>Pull &amp; Decrypt</strong> — or click <strong>Browse Drive / Cloud</strong> under Channel A to restore <code>fleet-profile.latest.bbcfg</code> offline.
            </li>
            <li>
              <strong>Bind Machine 2&apos;s local paths:</strong> Open <strong>Sources &amp; Git</strong> to bind Machine 2&apos;s local folders (e.g. <code>~/projects</code> on Linux), check <strong>Destinations</strong> (cloud folders auto-detect and USB drives match automatically via drive markers!), and click <strong>Save &amp; apply jobs</strong> in <strong>Automatic jobs</strong> if you want schedules active on Machine 2 too.
            </li>
          </ol>
        </details>
      </div>
    </div>
  );
};
