import React, { useEffect, useState } from 'react';
import {
  Bell,
  Copy,
  FolderSearch,
  HardDrive,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type { AppConfig, NotificationSettings, PassphraseStatus, PassphraseStrength } from '@backup-bridge/core';
import { InfoTip } from '../components/InfoTip';
import { StatusBadge } from '../components/StatusBadge';
import { formatBytesUi } from '../types/bridge';

const ALERT_ITEMS: Array<{
  key: keyof NotificationSettings;
  label: string;
  tip: string;
}> = [
  { key: 'toastOnStart', label: 'Job started', tip: 'Show an OS notification when a manual or scheduled backup begins.' },
  { key: 'toastOnSuccess', label: 'Job completed', tip: 'Show an OS confirmation popup when a backup finishes and verifies cleanly.' },
  { key: 'toastOnWarning', label: 'Warning', tip: 'Alert you when a backup completed with warnings (e.g. an offline USB drive or excluded items).' },
  { key: 'toastOnFailure', label: 'Failure or interruption', tip: 'Always alert immediately if a backup fails, is interrupted, or needs live-change approval.' },
  { key: 'desktopNoteOnFailure', label: 'Write failure note to Desktop', tip: 'Drops a plain text summary file onto your Desktop if an unattended background backup fails.' },
  { key: 'desktopNoteOnWarning', label: 'Write warning note to Desktop', tip: 'Drops a plain text note onto your Desktop if an unattended background backup finishes with warnings.' },
];

export const SetupPage: React.FC<{
  config: AppConfig;
  passStatus: PassphraseStatus;
  freeStagingBytes: number | null;
  stagingDir: string;
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNavigate?: (tab: string) => void;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({
  config,
  passStatus,
  freeStagingBytes,
  stagingDir,
  onSaveConfig,
  onRefresh,
  onNavigate,
  onToast,
}) => {
  const [pass1, setPass1] = useState('');
  const [pass2, setPass2] = useState('');
  const [strength, setStrength] = useState<PassphraseStrength | null>(null);
  const [recoveryKit, setRecoveryKit] = useState('');

  const [machineNameDraft, setMachineNameDraft] = useState(config.machine.machineName);
  const [stagingPathDraft, setStagingPathDraft] = useState(config.machine.stagingPath);
  const [startup, setStartup] = useState<boolean | null>(null);
  const [startupBusy, setStartupBusy] = useState(false);
  const [notifyBusy, setNotifyBusy] = useState(false);

  const windows = config.machine.os === 'windows';

  useEffect(() => {
    setMachineNameDraft(config.machine.machineName);
  }, [config.machine.machineName]);

  useEffect(() => {
    setStagingPathDraft(config.machine.stagingPath);
  }, [config.machine.stagingPath]);

  useEffect(() => {
    if (!window.backupBridge) return;
    void window.backupBridge
      .startup()
      .then(setStartup)
      .catch(() => setStartup(false));
  }, []);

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
      onToast('Offline Recovery Kit Ready', 'Save or print this recovery sheet offline (never commit it to Git).', 'info');
    } catch (err) {
      onToast('Recovery Kit Error', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const saveMachineName = async () => {
    const trimmed = machineNameDraft.trim();
    if (!trimmed) {
      setMachineNameDraft(config.machine.machineName);
      onToast('Invalid Machine Name', 'Friendly machine name cannot be blank.', 'warning');
      return;
    }
    if (trimmed === config.machine.machineName) return;
    await onSaveConfig({ ...config, machine: { ...config.machine, machineName: trimmed } });
    onToast('Machine Name Saved ✓', `This device is now labeled "${trimmed}" in backups and Fleet status.`, 'success');
  };

  const saveStagingPath = async (nextPath: string) => {
    const trimmed = nextPath.trim();
    if (trimmed === config.machine.stagingPath.trim()) return;
    await onSaveConfig({ ...config, machine: { ...config.machine, stagingPath: trimmed } });
    await onRefresh();
    onToast(
      'Staging Folder Updated ✓',
      trimmed ? `Temporary staging moved to ${trimmed}.` : 'Reset staging folder to default OS LocalAppData/XDG path.',
      'success'
    );
  };

  const toggleStartup = async (enabled: boolean) => {
    if (!window.backupBridge) return;
    setStartupBusy(true);
    try {
      const verified = await window.backupBridge.startup(enabled);
      setStartup(verified);
      onToast(
        verified ? 'Tray Sign-In Auto-Start Enabled ✓' : 'Tray Sign-In Auto-Start Disabled',
        verified
          ? `Backup Bridge will start minimized in the tray when you sign in to ${windows ? 'Windows' : 'Linux'}.`
          : 'Removed Backup Bridge from OS sign-in items (scheduled background jobs still run independently).',
        'success'
      );
    } catch (err) {
      onToast('Startup Update Failed', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setStartupBusy(false);
    }
  };

  const toggleAlert = async (key: keyof NotificationSettings, checked: boolean, label: string) => {
    setNotifyBusy(true);
    try {
      await onSaveConfig({
        ...config,
        profile: {
          ...config.profile,
          updatedAt: new Date().toISOString(),
          notifications: { ...config.profile.notifications, [key]: checked },
        },
      });
      onToast('Notification Setting Saved ✓', `"${label}" ${checked ? 'enabled' : 'disabled'}.`, 'success');
    } finally {
      setNotifyBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-bb-success" />
            Setup — Encryption Key, This Machine &amp; Defaults
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Configure your OS-backed master passphrase, local machine identity &amp; staging drive, desktop alerts, and shared profile backup safety defaults.
          </p>
        </div>
        {onNavigate && (
          <button
            onClick={() => onNavigate('config-sync')}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800"
          >
            Multi-Machine Config Sync →
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card 1: Master Encryption Key */}
        <div className="bb-card p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-bb-success" />
              <h2 className="text-sm font-semibold">Master Encryption Key</h2>
              <InfoTip text="Derives per-archive AES-256-GCM keys via memory-hard scrypt/argon2id. Stored strictly in Windows DPAPI or Linux libsecret (chmod 600 fallback) — never written to config files, Git, or cloud." />
            </div>
            <StatusBadge
              label={passStatus.configured ? `key:${passStatus.keyIdShort} (${passStatus.backend})` : 'NOT SET'}
              tone={passStatus.configured ? 'emerald' : 'rose'}
              tooltip={
                passStatus.configured
                  ? `Key fingerprint ${passStatus.keyIdShort} stored locally via ${passStatus.backend}. Matching key IDs across machines confirm identical passphrases.`
                  : 'Required before creating encrypted .bbx / .7z backups or syncing .bbcfg files.'
              }
            />
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Use the <strong>exact same passphrase</strong> on all your Windows &amp; Linux machines so any machine can decrypt any archive or Config Sync bundle. Store a printed copy or password-manager entry safely offline.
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
              placeholder="Confirm master passphrase"
              className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
            />
            {strength && (
              <div className="text-[11px] font-mono flex items-center justify-between gap-2">
                <span className={strength.valid ? 'text-bb-success' : 'text-bb-danger'}>
                  Strength: {strength.label}
                </span>
                <span className="text-slate-500 truncate">{strength.feedback[0] ?? 'Strong key ✓'}</span>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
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
              title="Generates an offline disaster-recovery guide including key fingerprint and standalone CLI decryption instructions (never prints your raw passphrase)"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-bb-info" />
              Offline Recovery Kit
            </button>
            {recoveryKit && (
              <button
                onClick={() => {
                  void navigator.clipboard?.writeText(recoveryKit);
                  onToast('Copied Recovery Kit ✓', 'Offline recovery instructions copied to clipboard.', 'success');
                }}
                className="rounded border border-slate-700 px-2.5 py-1.5 text-xs font-mono hover:bg-slate-800 flex items-center gap-1"
              >
                <Copy className="h-3.5 w-3.5 text-slate-300" />
                Copy
              </button>
            )}
          </div>
          {recoveryKit && (
            <pre className="bb-elevated rounded p-2.5 text-[10px] font-mono overflow-x-auto max-h-44 text-slate-300">
              {recoveryKit}
            </pre>
          )}
        </div>

        {/* Card 2: This Machine (Local Only — machine.json) */}
        <div className="bb-card p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-bb-accent" />
              <h2 className="text-sm font-semibold">This Machine (Local Only)</h2>
              <InfoTip text="Stored strictly in local machine.json — never overwritten by Config Sync from your other computers." />
            </div>
            <StatusBadge label={`${config.machine.os.toUpperCase()} · LOCAL`} tone="violet" dot={false} />
          </div>

          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="text-[11px] font-mono text-slate-300 flex items-center gap-1.5">
                <span>Friendly Machine Name</span>
                <InfoTip text="Used to organize backup folders per computer (e.g. Backup-Bridge/<MachineName>/) and identify this device in Multi-Machine Fleet Status." />
              </label>
              <div className="flex gap-1.5">
                <input
                  value={machineNameDraft}
                  onChange={(e) => setMachineNameDraft(e.target.value)}
                  onBlur={() => void saveMachineName()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveMachineName();
                  }}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                />
                {machineNameDraft.trim() !== config.machine.machineName && (
                  <button
                    onClick={() => void saveMachineName()}
                    className="rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 text-xs font-mono text-bb-info shrink-0"
                  >
                    Save
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span>Staging Folder</span>
                  <InfoTip text="Temporary scratch space used while packing archives and running full restore verification. If your C: drive is small, point this to a fast secondary internal drive." />
                </span>
                <span className="text-bb-info">Free: {formatBytesUi(freeStagingBytes)}</span>
              </div>
              <div className="flex gap-1.5">
                <input
                  value={stagingPathDraft}
                  onChange={(e) => setStagingPathDraft(e.target.value)}
                  onBlur={() => void saveStagingPath(stagingPathDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveStagingPath(stagingPathDraft);
                  }}
                  placeholder="Default OS LocalAppData / XDG staging"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-mono"
                />
                <button
                  onClick={async () => {
                    const picked = await window.backupBridge?.pickDirectory('Choose Staging Drive Folder');
                    if (picked) {
                      setStagingPathDraft(picked);
                      await saveStagingPath(picked);
                    }
                  }}
                  className="rounded border border-slate-700 px-2.5 hover:bg-slate-800"
                  title="Pick a custom staging folder"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                </button>
                {config.machine.stagingPath && (
                  <button
                    onClick={() => {
                      setStagingPathDraft('');
                      void saveStagingPath('');
                    }}
                    className="rounded border border-slate-700 px-2 hover:bg-slate-800 text-slate-400 hover:text-slate-200"
                    title="Reset to default OS staging path"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="text-[10px] font-mono text-slate-500 truncate" title={stagingDir}>
                Active path: {stagingDir}
              </div>
            </div>

            <div className="bb-elevated rounded-lg p-3 space-y-1.5">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium text-slate-200">
                <input
                  type="checkbox"
                  disabled={startupBusy || startup === null}
                  checked={startup ?? false}
                  onChange={(e) => void toggleStartup(e.target.checked)}
                />
                <span>Start Backup Bridge in the tray when I sign in to {windows ? 'Windows' : 'Linux'}</span>
                <InfoTip text="Registers a per-user startup entry (HKCU Run key on Windows or ~/.config/autostart/backup-bridge.desktop on Linux). Independent of OS scheduled jobs, which run headlessly even if the tray app is closed." align="right" />
              </label>
              <div className="text-[11px] text-slate-400">
                Status:{' '}
                <span className="font-mono text-slate-300">
                  {startup === null ? 'Checking OS login item…' : startup ? 'Active in OS startup ✓' : 'Off'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Card 3: OS Job Notifications (Moved from Automatic Jobs) */}
        <div className="bb-card p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-bb-info" />
              <h2 className="text-sm font-semibold">OS Job Notifications ({windows ? 'Windows' : 'Linux'})</h2>
              <InfoTip text="Native OS popups via Windows Toast Notifications or Linux notify-send. Works for both manual backups and unattended scheduled jobs even when minimized to the system tray." />
            </div>
            <button
              disabled={notifyBusy}
              onClick={async () => {
                if (!window.backupBridge) return;
                setNotifyBusy(true);
                try {
                  await window.backupBridge.testToast();
                  onToast('Test Popup Sent ✓', `Dispatched native ${windows ? 'Windows' : 'Linux'} notification.`, 'info');
                } catch (err) {
                  onToast('Notification Failed', err instanceof Error ? err.message : String(err), 'error');
                } finally {
                  setNotifyBusy(false);
                }
              }}
              className="rounded border border-slate-700 px-2.5 py-1 text-xs font-mono hover:bg-slate-800 disabled:opacity-40"
            >
              Send test popup
            </button>
          </div>

          <p className="text-xs text-slate-400">
            Saves immediately when toggled. Controls desktop alerts and optional Desktop failure/warning notes across manual and automatic jobs.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {ALERT_ITEMS.map((item) => (
              <label
                key={item.key}
                className="bb-elevated rounded-md px-3 py-2 flex items-center justify-between gap-2 cursor-pointer select-none"
              >
                <span className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={notifyBusy}
                    checked={Boolean(config.profile.notifications[item.key])}
                    onChange={(e) => void toggleAlert(item.key, e.target.checked, item.label)}
                  />
                  <span className="text-slate-200">{item.label}</span>
                </span>
                <InfoTip text={item.tip} align="right" />
              </label>
            ))}
          </div>
        </div>

        {/* Card 4: Global Backup Safety Defaults (Profile-Wide) */}
        <div className="bb-card p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-bb-warning" />
              <h2 className="text-sm font-semibold">Global Backup Safety Defaults</h2>
              <InfoTip text="Profile-wide verification and integrity rules inherited by all Source Groups and Automatic Jobs. Individual Source Groups can also override compression/verification depth using their Preset selector." />
            </div>
            <StatusBadge label="SYNCED PROFILE" tone="sky" dot={false} />
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Inherited automatically by every manual run and automatic job. To give a specific Source Group faster or deeper verification than this default, adjust its <strong>Compression &amp; verify preset</strong> on <strong>Sources &amp; Git</strong>.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-[11px] font-mono text-slate-300 flex items-center gap-1">
                <span>Default Verification Mode</span>
                <InfoTip text="Balanced verifies the full cryptographic AEAD stream on every run and performs a full extract + SHA-256 + git fsck check every 7 days. Paranoid extracts and verifies every single file on every run (needs ~2x staging free space)." />
              </span>
              <select
                value={config.profile.verificationMode}
                onChange={(e) => {
                  const verificationMode = e.target.value as 'balanced' | 'paranoid';
                  void onSaveConfig({
                    ...config,
                    profile: { ...config.profile, updatedAt: new Date().toISOString(), verificationMode },
                  }).then(() =>
                    onToast(
                      'Verification Mode Updated ✓',
                      `Global default set to ${verificationMode === 'paranoid' ? 'Paranoid (full extract + fsck every run)' : 'Balanced (AEAD every run + full check weekly)'}.`,
                      'success'
                    )
                  );
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
              >
                <option value="balanced">Balanced (AEAD daily + Full weekly)</option>
                <option value="paranoid">Paranoid (Full extract + fsck every run)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-mono text-slate-300 flex items-center gap-1">
                <span>Files Modified Live During Backup</span>
                <InfoTip text="Controls what happens when an IDE or Git edits a file mid-backup while 0 files are missing and 0 are corrupted. Genuine storage corruption ALWAYS fails hard." align="right" />
              </span>
              <select
                value={config.profile.liveChangePolicy ?? 'ask-approval'}
                onChange={(e) => {
                  const liveChangePolicy = e.target.value as 'ask-approval' | 'reconcile' | 'strict';
                  void onSaveConfig({
                    ...config,
                    profile: { ...config.profile, updatedAt: new Date().toISOString(), liveChangePolicy },
                  }).then(() =>
                    onToast('Live-Change Policy Updated ✓', `Policy set to "${liveChangePolicy}".`, 'success')
                  );
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
              >
                <option value="ask-approval">Ask my approval before publishing (Recommended)</option>
                <option value="reconcile">Auto-reconcile &amp; verify up to limit</option>
                <option value="strict">Strict — always fail immediately</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-mono text-slate-300 flex items-center gap-1">
                <span>Auto-Reconcile Limit (Files)</span>
                <InfoTip text="In Auto-reconcile mode, up to this many live-changed files are automatically re-copied and re-verified before publishing; above this count, Backup Bridge holds for your manual approval." />
              </span>
              <input
                type="number"
                min={0}
                max={5000}
                value={config.profile.maxLiveChangedFiles ?? 25}
                onChange={(e) => {
                  const num = Math.max(0, Math.min(5000, Number(e.target.value) || 0));
                  void onSaveConfig({
                    ...config,
                    profile: { ...config.profile, updatedAt: new Date().toISOString(), maxLiveChangedFiles: num },
                  }).then(() =>
                    onToast('Auto-Reconcile Limit Saved ✓', `Up to ${num} live-changed file(s) allowed before asking approval.`, 'success')
                  );
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
              />
            </label>

            <div className="flex flex-col justify-center gap-2 pt-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.profile.skipIfUnchanged}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    void onSaveConfig({
                      ...config,
                      profile: { ...config.profile, updatedAt: new Date().toISOString(), skipIfUnchanged: checked },
                    }).then(() =>
                      onToast('Skip Unchanged Updated ✓', checked ? 'Unchanged source trees will skip duplicate snapshots.' : 'Always create a new snapshot even if unchanged.', 'success')
                    );
                  }}
                />
                <span>Skip Unchanged</span>
                <InfoTip text="Skips creating a duplicate archive when the source folder tree SHA-256 hash matches the previous verified snapshot." align="right" />
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.profile.requireGitFsck}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    void onSaveConfig({
                      ...config,
                      profile: { ...config.profile, updatedAt: new Date().toISOString(), requireGitFsck: checked },
                    }).then(() =>
                      onToast('Git fsck Policy Updated ✓', checked ? 'Full verifications & restores will run git fsck.' : 'Skipped automatic git fsck during verification.', 'success')
                    );
                  }}
                />
                <span>Require <code>git fsck</code></span>
                <InfoTip text="Runs read-only `git fsck` on restored Git repositories during full verification and restores to prove zero Git object corruption." align="right" />
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
