import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Info,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { AppConfig, BackupExecutionResult, BackupFormat, BackupMode, GitRepoHealth } from '@backups-pro/core';
import { resolveSourceSelection } from '@backups-pro/core/source-selection';
import { formatRetentionPolicy } from '@backups-pro/core/retention';
import { ProviderLogo } from '../components/BrandLogos';
import { InfoTip } from '../components/InfoTip';
import { RetentionPolicyControl } from '../components/RetentionPolicyControl';
import { StatusBadge } from '../components/StatusBadge';
import { FileSelectionControl, type FileSelectionDraft } from '../components/FileSelectionControl';
import { BackupPreview } from '../components/BackupPreview';
import { formatBackupMethod } from '../types/bridge';

const selectCls = 'rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono outline-none focus:border-sky-500';

export const SourcesPage: React.FC<{
  config: AppConfig;
  liveActive?: boolean;
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRunGroup?: (groupId: string, mode?: BackupMode) => void;
  onNavigate?: (tab: string) => void;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ config, liveActive = false, onSaveConfig, onRunGroup, onNavigate, onToast }) => {
  const [repos, setRepos] = useState<GitRepoHealth[]>([]);
  const [scanning, setScanning] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupFormat, setNewGroupFormat] = useState<BackupFormat>(config.profile.defaultFormat);
  const [newGroupMode, setNewGroupMode] = useState<BackupMode>('full');
  const [subfoldersRoot, setSubfoldersRoot] = useState('');
  const [subfolders, setSubfolders] = useState<Array<{ name: string; fullPath: string }>>([]);
  const [previewGroup, setPreviewGroup] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, BackupExecutionResult>>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});
  const configSignature = JSON.stringify(config);
  useEffect(() => setPreviews({}), [configSignature]);

  const addSourceGroup = async () => {
    const trimmed = newGroupName.trim();
    if (!trimmed) return;
    const nowIso = new Date().toISOString();
    const id = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `group-${Date.now()}`;
    const next: AppConfig = {
      profile: {
        ...config.profile,
        updatedAt: nowIso,
        sourceGroups: [
          ...config.profile.sourceGroups,
          {
            id,
            name: trimmed,
            enabled: true,
            format: newGroupFormat,
            backupMode: newGroupMode,
            fullBackupIntervalDays: 7,
            fileSelection: newGroupFormat === 'plain-copy' ? 'all' : 'development',
            useDefaultExcludes: newGroupFormat === 'plain-copy' ? false : undefined,
            includeGitHealth: true,
            excludeDirectories: [],
            excludeFileNames: [],
            destinationIds: config.profile.destinations.filter((d) => d.enabled).map((d) => d.id),
            updatedAt: nowIso,
          },
        ],
      },
      machine: {
        ...config.machine,
        sourceBindings: { ...config.machine.sourceBindings, [id]: [] },
      },
    };
    await onSaveConfig(next);
    setNewGroupName('');
    onToast(
      'Source Group Created ✓',
      `Added "${trimmed}" using ${formatBackupMethod(newGroupFormat)} (${newGroupMode === 'differential' ? 'Differential' : 'Full'}). Bind folders below.`,
      'success'
    );
  };

  const addFolderToGroup = async (groupId: string, picked?: string | null) => {
    const folder = picked ?? (await window.backupsPro?.pickDirectory('Select Folder to Back Up'));
    if (!folder) return;
    const existing = config.machine.sourceBindings[groupId] ?? [];
    if (existing.includes(folder)) return;
    const next: AppConfig = {
      ...config,
      machine: {
        ...config.machine,
        sourceBindings: {
          ...config.machine.sourceBindings,
          [groupId]: [...existing, folder],
        },
      },
    };
    await onSaveConfig(next);
    onToast('Folder Added', `Bound ${folder}`, 'success');
  };

  const removeFolderFromGroup = async (groupId: string, folder: string) => {
    const existing = config.machine.sourceBindings[groupId] ?? [];
    const next: AppConfig = {
      ...config,
      machine: {
        ...config.machine,
        sourceBindings: {
          ...config.machine.sourceBindings,
          [groupId]: existing.filter((p) => p !== folder),
        },
      },
    };
    await onSaveConfig(next);
    onToast('Folder Unbound', `Removed ${folder} from this source group (files on disk were not touched).`, 'info');
  };

  const updateGroupFormat = async (groupId: string, format: BackupFormat) => {
    const group = config.profile.sourceGroups.find((g) => g.id === groupId);
    await changeGroup(groupId, { format, ...(format === 'plain-copy' ? { fileSelection: 'all', useDefaultExcludes: false } : {}) });
    onToast(
      'Backup Method Updated ✓',
      `${group?.name ?? groupId} now uses ${formatBackupMethod(format)}.`,
      'success'
    );
  };

  const toggleGroupDestination = async (groupId: string, destId: string) => {
    const group = config.profile.sourceGroups.find((g) => g.id === groupId);
    if (!group) return;
    const isAutoAll = group.destinationIds.length === 0;
    const enabledIds = config.profile.destinations.filter((d) => d.enabled).map((d) => d.id);
    const current = isAutoAll ? enabledIds : group.destinationIds;
    const nextIds = current.includes(destId)
      ? current.filter((id) => id !== destId)
      : [...current, destId];
    await changeGroup(groupId, { destinationIds: nextIds });
    if (nextIds.length === 0) {
      onToast(
        'Using All Enabled Destinations (Auto)',
        'No specific destinations checked — this group now backs up to all enabled destinations.',
        'info'
      );
    }
  };

  const changeGroup = async (groupId: string, patch: Partial<AppConfig['profile']['sourceGroups'][number]>) => {
    const nowIso = new Date().toISOString();
    await onSaveConfig({
      ...config,
      profile: {
        ...config.profile,
        updatedAt: nowIso,
        sourceGroups: config.profile.sourceGroups.map((group) =>
          group.id === groupId ? { ...group, ...patch, updatedAt: nowIso } : group
        ),
      },
    });
  };

  const saveSelection = async (groupId: string, selection: FileSelectionDraft) => {
    await changeGroup(groupId, {
      fileSelection: selection.mode === 'inherit' ? undefined : selection.mode,
      useDefaultExcludes: selection.mode === 'development',
      excludeDirectories: selection.excludeDirectories,
      excludeFileNames: selection.excludeFileNames,
    });
    const label =
      selection.mode === 'all'
        ? 'All files (complete)'
        : selection.mode === 'development'
          ? 'Development exclusions'
          : 'Custom exclusions';
    onToast('File Selection Saved ✓', `Updated file selection to "${label}".`, 'success');
  };

  const previewSelection = async (groupId: string, selection: FileSelectionDraft) => {
    if (!window.backupsPro) return;
    setPreviewGroup(groupId);
    setPreviewErrors(prev => ({ ...prev, [groupId]: '' }));
    try {
      await saveSelection(groupId, selection);
      const result = await window.backupsPro.runBackup({ sourceGroupIds: [groupId], dryRun: true });
      setPreviews(prev => ({ ...prev, [groupId]: result }));
    } catch (error) {
      setPreviewErrors(prev => ({ ...prev, [groupId]: error instanceof Error ? error.message : String(error) }));
    } finally {
      setPreviewGroup(null);
    }
  };

  const deleteGroup = async (groupId: string) => {
    const groupName = config.profile.sourceGroups.find((g) => g.id === groupId)?.name ?? groupId;
    const nowIso = new Date().toISOString();
    const nextBindings = { ...config.machine.sourceBindings };
    delete nextBindings[groupId];
    const next: AppConfig = {
      profile: {
        ...config.profile,
        updatedAt: nowIso,
        deletedIds: { ...(config.profile.deletedIds ?? {}), [`group:${groupId}`]: nowIso },
        sourceGroups: config.profile.sourceGroups.filter((g) => g.id !== groupId),
      },
      machine: { ...config.machine, sourceBindings: nextBindings },
    };
    await onSaveConfig(next);
    onToast('Source Group Deleted', `Removed "${groupName}" from your backup profile (existing snapshots remain intact).`, 'info');
  };

  const inspectSubfolders = async () => {
    if (!window.backupsPro) return;
    const list = await window.backupsPro.listSubfolders(subfoldersRoot);
    setSubfolders(list);
    if (list.length === 0) onToast('No Subfolders Found', `Checked ${subfoldersRoot}`, 'warning');
  };

  const scanRepos = async (runFsck = false) => {
    if (!window.backupsPro) return;
    setScanning(true);
    try {
      const res = await window.backupsPro.scanReposHealth(runFsck);
      setRepos(res.repos);
      const locked = res.repos.filter((r) => r.activeLocks.length > 0 || r.inProgressOps.length > 0);
      if (locked.length > 0) {
        onToast('Active Git Locks Detected', `${locked.length} repository(ies) currently have Git locks or active merges/rebases.`, 'warning');
      } else {
        onToast('Repo Health Scan Complete', `Inspected ${res.repos.length} Git repositories (read-only).`, 'success');
      }
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Title */}
      <div>
        <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
          <FolderGit2 className="h-5 w-5 text-bb-info" />
          Sources &amp; Read-Only Git Health
        </h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Organize local folders into Source Groups, choose how each group backs up and which drives it targets, and inspect Git repository health read-only.
        </p>
      </div>

      {/* Structured Create New Source Group Card */}
      <div className="bb-card p-4 space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Create New Source Group</h2>
          <InfoTip text="A Source Group defines a named backup set (e.g. 'Git Projects' or 'Documents'), its backup format, exclusions, and which destinations it writes to. Folder paths are bound per machine." />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs items-end">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400 block">Group name</span>
            <input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="e.g. Git Plain Copy"
              className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono outline-none focus:border-sky-500"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400 block">Backup method</span>
            <select
              value={newGroupFormat}
              onChange={(e) => setNewGroupFormat(e.target.value as BackupFormat)}
              className={`${selectCls} w-full`}
            >
              <option value="tar-zst-bbx">Native AEAD (.tar.zst.bbx)</option>
              <option value="7z-bbx">7-Zip AEAD (.7z.bbx)</option>
              <option value="7z-aes256">Classic 7-Zip (.7z)</option>
              <option value="plain-copy">Plain File Copy (Unencrypted)</option>
              <option value="restic">Restic (Local/USB/NAS only)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400 block">Default backup mode</span>
            <select
              value={newGroupMode}
              onChange={(e) => setNewGroupMode(e.target.value as BackupMode)}
              className={`${selectCls} w-full`}
            >
              <option value="full">Full Snapshot (all scanned files)</option>
              <option value="differential">Differential (changes since last Full)</option>
            </select>
          </label>
          <button
            onClick={() => void addSourceGroup()}
            disabled={!newGroupName.trim()}
            className="rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-bb-on-accent font-semibold px-3 py-1.5 text-xs flex items-center justify-center gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Source Group
          </button>
        </div>
      </div>

      {/* Configured Source Groups */}
      {config.profile.sourceGroups.length === 0 ? (
        <div className="bb-card p-6 text-center space-y-1.5">
          <div className="text-sm font-semibold text-slate-200">No source groups configured yet</div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Enter a name above (for example, <span className="font-mono text-slate-300">Work Projects</span> or{' '}
            <span className="font-mono text-slate-300">Documents</span>), click <strong>+ Add Source Group</strong>, and
            bind the local folder(s) you want to back up on{' '}
            <span className="font-mono text-slate-300">{config.machine.machineName}</span>.
          </p>
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {config.profile.sourceGroups.map((group) => {
          const boundPaths = config.machine.sourceBindings[group.id] ?? [];
          return (
            <div key={group.id} className="bb-card p-4 space-y-3.5">
              {/* Clean Card Header — ONLY name, enable toggle, mode badge, and delete */}
              <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-800/80">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      type="checkbox"
                      checked={group.enabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        void changeGroup(group.id, { enabled }).then(() =>
                          onToast(
                            enabled ? 'Source Group Enabled ✓' : 'Source Group Paused',
                            `"${group.name}" will ${enabled ? 'be included in' : 'be skipped by'} manual and automatic backups.`,
                            enabled ? 'success' : 'info'
                          )
                        );
                      }}
                      title="Enable or pause this source group"
                    />
                    <FolderGit2 className="h-4 w-4 text-bb-info shrink-0" />
                    <span className={`text-sm font-semibold truncate ${group.enabled ? '' : 'line-through text-slate-500'}`}>
                      {group.name}
                    </span>
                    <StatusBadge
                      label={group.enabled ? (group.backupMode === 'differential' ? 'DIFF' : 'FULL') : 'PAUSED'}
                      tone={!group.enabled ? 'slate' : group.backupMode === 'differential' ? 'sky' : 'emerald'}
                      dot={false}
                      tooltip={
                        !group.enabled
                          ? 'This source group is paused and skipped by manual and automatic backups.'
                          : group.backupMode === 'differential'
                            ? 'Default manual mode is Differential (packs only changes since the last Full snapshot). Automatic jobs can also use Weekly Full + Daily Diff.'
                            : 'Default manual mode is Full Snapshot (complete self-contained backup).'
                      }
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {boundPaths.length} folder(s) bound on <span className="font-mono text-slate-300">{config.machine.machineName}</span>
                  </p>
                </div>
                <button
                  onClick={() => void deleteGroup(group.id)}
                  className="p-1.5 rounded text-slate-500 hover:text-bb-danger hover:bg-rose-500/10 shrink-0"
                  title="Delete source group"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Clean Labeled Backup Settings Block (Backup Method ABOVE Backup Mode & Preset) */}
              <div className="bb-elevated rounded-lg p-3 space-y-2.5 text-xs">
                <label className="space-y-1 block">
                  <span className="text-slate-300 font-medium flex items-center gap-1.5">
                    <span>Backup method</span>
                    <InfoTip text="Native AEAD (.tar.zst.bbx) is pure Node.js with zero external tools and preserves symlinks on exFAT. 7-Zip AEAD gives smaller archives via 7z. Plain File Copy writes a readable unencrypted folder directly to Local/USB/NAS drives." />
                  </span>
                  <select
                    value={group.format}
                    onChange={(e) => void updateGroupFormat(group.id, e.target.value as BackupFormat)}
                    className={`${selectCls} w-full`}
                  >
                    <option value="tar-zst-bbx">Native AEAD (.tar.zst.bbx — Default)</option>
                    <option value="7z-bbx">7-Zip AEAD (.7z.bbx — Zero CLI leak)</option>
                    <option value="7z-aes256">Classic 7-Zip AES-256 (.7z)</option>
                    <option value="plain-copy">Plain File Copy (Unencrypted folder)</option>
                    <option value="restic">Restic Encrypted Repo (External/Local only)</option>
                    {group.format === 'git-bundle-bbx' && <option value="git-bundle-bbx">Git bundle (legacy selection)</option>}
                  </select>
                </label>

                {group.format === 'restic' && !config.profile.toolSecurity.allowRestic && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-bb-warning flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>restic is currently locked OFF</strong> on {config.machine.machineName}. Enable it in Software &amp; Security before running this group.
                    </span>
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate('software')}
                        className="rounded border border-amber-500/40 px-2 py-0.5 text-[11px] font-mono text-bb-warning hover:bg-amber-500/20 shrink-0"
                      >
                        Enable in Software &amp; Security →
                      </button>
                    )}
                  </div>
                )}

                {group.format !== 'restic' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-slate-300 font-medium flex items-center gap-1.5">
                        <span>Backup mode</span>
                        <InfoTip text="Full saves all selected files in one standalone backup and respects explicit exclusions. Differential saves files added or changed since the last Base Full and merges Base Full + Diff when you restore. Configure Weekly Full + Daily Diff under Automatic jobs." />
                      </span>
                      <select
                        className={`${selectCls} w-full`}
                        value={group.backupMode ?? 'full'}
                        onChange={(e) => {
                          const mode = e.target.value as BackupMode;
                          void changeGroup(group.id, { backupMode: mode }).then(() =>
                            onToast(
                              'Backup Mode Saved ✓',
                              `${group.name}: ${mode === 'differential' ? 'Differential (changed files since last Full)' : 'Full Snapshot'}.`,
                              'success'
                            )
                          );
                        }}
                      >
                        <option value="full">Full Snapshot (all selected files)</option>
                        <option value="differential">Differential (changes only)</option>
                      </select>
                    </label>

                    {(group.backupMode ?? 'full') === 'differential' ? (
                      <label className="space-y-1">
                        <span className="text-slate-300 font-medium flex items-center gap-1.5">
                          <span>Auto-Full interval (days)</span>
                          <InfoTip text="When running in Differential mode, automatically takes a fresh Base Full baseline once the previous Full is older than this many days (set 0 to only refresh manually)." align="right" />
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={90}
                          value={group.fullBackupIntervalDays ?? 7}
                          onChange={(e) =>
                            void changeGroup(group.id, {
                              fullBackupIntervalDays: Math.max(0, Math.min(90, Number(e.target.value) || 0)),
                            })
                          }
                          className={`${selectCls} w-full`}
                        />
                      </label>
                    ) : group.format !== 'plain-copy' ? (
                      <label className="space-y-1">
                        <span className="text-slate-300 font-medium flex items-center gap-1.5">
                          <span>Compression &amp; verify preset</span>
                          <InfoTip text="Fast uses light compression. Balanced uses standard compression + AEAD stream verification (full restore check every 7 days). Thorough extracts and verifies every file SHA-256 + git fsck on every single run." align="right" />
                        </span>
                        <select
                          className={`${selectCls} w-full`}
                          value={group.backupPreset ?? 'inherit'}
                          onChange={(e) => {
                            const preset = e.target.value as typeof group.backupPreset;
                            void changeGroup(group.id, { backupPreset: preset }).then(() =>
                              onToast('Verification Preset Saved ✓', `${group.name}: preset set to "${preset}".`, 'success')
                            );
                          }}
                        >
                          <option value="inherit">Use profile settings</option>
                          <option value="fast">Fast · low compression</option>
                          <option value="balanced">Balanced · standard</option>
                          <option value="thorough">Thorough · full restore check</option>
                        </select>
                      </label>
                    ) : null}
                  </div>
                )}

                {group.format !== 'plain-copy' && group.format !== 'restic' && (group.backupMode ?? 'full') === 'differential' && (
                  <label className="space-y-1 block">
                    <span className="text-slate-300 font-medium flex items-center gap-1.5">
                      <span>Compression &amp; verify preset</span>
                      <InfoTip text="Controls archive compression level and verification depth for this group." />
                    </span>
                    <select
                      className={`${selectCls} w-full`}
                      value={group.backupPreset ?? 'inherit'}
                      onChange={(e) => {
                        const preset = e.target.value as typeof group.backupPreset;
                        void changeGroup(group.id, { backupPreset: preset }).then(() =>
                          onToast('Verification Preset Saved ✓', `${group.name}: preset set to "${preset}".`, 'success')
                        );
                      }}
                    >
                      <option value="inherit">Use profile settings</option>
                      <option value="fast">Fast · low compression</option>
                      <option value="balanced">Balanced · standard</option>
                      <option value="thorough">Thorough · full restore check</option>
                    </select>
                  </label>
                )}

                {group.format === 'plain-copy' && (
                  <p className="text-[11px] text-bb-warning/95 leading-relaxed">
                    Writes a dated, readable folder directly onto Local, USB, or NAS storage (blocked on cloud sync drives). Files are 100% SHA-256 verified before publishing and interrupted runs resume cleanly.
                  </p>
                )}
                {group.format === 'restic' && !config.profile.toolSecurity.allowRestic && (
                  <p className="text-[11px] text-bb-warning leading-relaxed">
                    Restic is locked OFF in Software &amp; Security. Enable &quot;Allow restic&quot; there before running this group.
                  </p>
                )}
              </div>

              {/* File Selection Card (matches Backup Method & Retention card styling) */}
              <div className="bb-elevated rounded-lg p-3 space-y-2.5">
                <FileSelectionControl
                  value={{ mode: resolveSourceSelection(config.profile, group).mode, excludeDirectories: group.excludeDirectories, excludeFileNames: group.excludeFileNames }}
                  defaults={{ directories: config.profile.defaultExcludeDirectories, filenames: config.profile.defaultExcludeFileNames }}
                  onChange={selection => void saveSelection(group.id, selection)}
                  onPreview={selection => previewSelection(group.id, selection)}
                  previewing={previewGroup === group.id}
                  disabled={liveActive || !group.enabled || boundPaths.length === 0 || Boolean(previewGroup)}
                />
                {previewErrors[group.id] && <p role="alert" className="text-xs text-bb-danger">{previewErrors[group.id]}</p>}
                {previews[group.id] && <BackupPreview result={previews[group.id]!} />}
              </div>

              <RetentionPolicyControl
                allowInherit
                label="Retention for this group"
                inheritLabel="Use each destination's retention policy (Inherit)"
                inheritedSummary={(() => {
                  const dests = config.profile.destinations.filter(
                    (d) => d.enabled && (group.destinationIds.length === 0 || group.destinationIds.includes(d.id))
                  );
                  if (dests.length === 0) return undefined;
                  const unique = [...new Set(dests.map((d) => formatRetentionPolicy(d.retention)))];
                  return unique.join(' / ');
                })()}
                tooltip="Leave on Inherit to use each destination's retention setting, or override here (for example, set Keep last 2 on a large 25 GB Plain Copy group)."
                value={group.retentionOverride}
                onChange={(next) =>
                  void changeGroup(group.id, { retentionOverride: next }).then(() =>
                    onToast(
                      'Group Retention Saved ✓',
                      `${group.name}: ${next ? formatRetentionPolicy(next) : 'Inheriting each destination policy'}.`,
                      'success'
                    )
                  )
                }
              />

              {/* Multi-Select Destinations */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-200">Destinations for this group</span>
                    <StatusBadge
                      label={
                        group.destinationIds.length === 0
                          ? `AUTO: ALL ENABLED (${config.profile.destinations.filter((d) => d.enabled).length})`
                          : `SELECTED: ${group.destinationIds.length} OF ${config.profile.destinations.length}`
                      }
                      tone={group.destinationIds.length === 0 ? 'sky' : 'emerald'}
                      dot={false}
                      tooltip="Automatic jobs inherit these destinations unless you explicitly set an Advanced destination override on a job."
                    />
                  </div>
                  {config.profile.destinations.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() =>
                          void changeGroup(group.id, {
                            destinationIds: config.profile.destinations.filter((d) => d.enabled).map((d) => d.id),
                          }).then(() =>
                            onToast('All Enabled Destinations Selected ✓', `Pinned all enabled destinations for "${group.name}".`, 'success')
                          )
                        }
                        className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 hover:bg-slate-800"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void changeGroup(group.id, { destinationIds: [] }).then(() =>
                            onToast('Auto Destinations Enabled ✓', `"${group.name}" will target every enabled destination automatically.`, 'info')
                          )
                        }
                        className="rounded border border-slate-700 px-2 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                        title="Use every enabled destination automatically"
                      >
                        Auto (all)
                      </button>
                    </div>
                  )}
                </div>

                {config.profile.destinations.length === 0 ? (
                  <div className="bb-elevated rounded p-2.5 text-[11px] font-mono text-slate-500">
                    No destinations configured yet. Add drives or cloud folders in the Destinations tab.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {config.profile.destinations.map((d) => {
                      const isAutoAll = group.destinationIds.length === 0;
                      const checked = isAutoAll ? d.enabled : group.destinationIds.includes(d.id);
                      const cloudBlockedForPlain =
                        group.format === 'plain-copy' &&
                        !['external-drive', 'local-folder', 'nas'].includes(d.type);
                      return (
                        <label
                          key={d.id}
                          className={`bb-elevated rounded-md px-2.5 py-2 flex items-center gap-2 text-xs cursor-pointer border transition-colors ${
                            checked
                              ? cloudBlockedForPlain
                                ? 'border-amber-500/50 bg-amber-500/10'
                                : 'border-sky-500/45 bg-sky-500/10'
                              : 'border-slate-800/80 opacity-75 hover:opacity-100'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => void toggleGroupDestination(group.id, d.id)}
                          />
                          <ProviderLogo type={d.type} connected={d.enabled} className="h-4 w-4 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-slate-200 truncate">{d.name}</div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">
                              {!d.enabled
                                ? 'Disabled in Destinations'
                                : cloudBlockedForPlain
                                  ? 'Cloud (uncheck for plain copy)'
                                  : isAutoAll
                                    ? 'Included (Auto)'
                                    : checked
                                      ? 'Selected'
                                      : 'Not selected'}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Bound Local Folders */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
                  <span>Folders bound on {config.machine.machineName}</span>
                  <InfoTip text="Local directory paths are stored in machine.json so Windows (e.g. C:\Path\To\Projects) and Linux (e.g. ~/projects) stay independent while sharing the same Source Group definition via Config Sync." />
                </div>
                {boundPaths.length === 0 ? (
                  <div className="bb-elevated rounded p-2.5 text-[11px] font-mono text-slate-500">
                    No folders bound on this machine yet. Click &quot;Add Folder&quot; below.
                  </div>
                ) : (
                  boundPaths.map((p) => (
                    <div key={p} className="bb-elevated rounded px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs font-mono">
                      <span className="truncate">{p}</span>
                      <button
                        onClick={() => void removeFolderFromGroup(group.id, p)}
                        className="text-slate-500 hover:text-bb-danger shrink-0"
                        title="Unbind path"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Action Row */}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={() => void addFolderToGroup(group.id)}
                  className="flex-1 rounded-md border border-dashed border-slate-700 hover:border-sky-500/60 py-1.5 px-2.5 text-xs font-mono text-slate-300 hover:text-bb-info flex items-center justify-center gap-1.5"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  Add Folder
                </button>
                {onRunGroup && (
                  <>
                    <button
                      disabled={liveActive || !group.enabled || boundPaths.length === 0}
                      onClick={() => onRunGroup(group.id, 'full')}
                      className="rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-2.5 py-1.5 text-xs font-mono text-bb-info flex items-center gap-1"
                      title="Run a complete Full backup of this group right now"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      Run Full
                    </button>
                    {group.format !== 'restic' && (
                      <button
                        disabled={liveActive || !group.enabled || boundPaths.length === 0}
                        onClick={() => onRunGroup(group.id, 'differential')}
                        className="rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 px-2.5 py-1.5 text-xs font-mono text-bb-success flex items-center gap-1"
                        title="Back up only files added or modified since this group's last Full snapshot"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        Run Diff
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* Collapsible Quick Subfolder Explorer (kept compact when not in use) */}
      <details className="bb-card p-4">
        <summary className="cursor-pointer text-xs font-semibold text-slate-200 flex items-center gap-2">
          <span>Quick Parent Folder Explorer (inspect &amp; bind subfolders in one click)</span>
          <InfoTip text="Optional helper: enter a parent directory (e.g. C:\Path\To\Projects or ~/projects) and click List Subfolders to bind individual subfolders into your first Source Group." />
        </summary>
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={subfoldersRoot}
              onChange={(e) => setSubfoldersRoot(e.target.value)}
              placeholder={config.machine.os === 'windows' ? 'C:\\Path\\To\\Projects' : '~/projects'}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-mono w-56"
            />
            <button
              onClick={() => void inspectSubfolders()}
              className="rounded border border-slate-700 px-2.5 py-1 text-xs font-mono hover:bg-slate-800"
            >
              List Subfolders
            </button>
          </div>
          {subfolders.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {subfolders.map((sf) => (
                <button
                  key={sf.fullPath}
                  onClick={() => {
                    const firstGroup = config.profile.sourceGroups[0];
                    if (firstGroup) {
                      void addFolderToGroup(firstGroup.id, sf.fullPath);
                    } else {
                      onToast('Create a Source Group First', 'Add a Source Group above before binding subfolders.', 'warning');
                    }
                  }}
                  className="bb-elevated rounded-md px-2.5 py-1.5 text-xs font-mono hover:border-sky-500/50 flex items-center gap-1.5"
                  title={`Add ${sf.fullPath} to ${config.profile.sourceGroups[0]?.name ?? 'first group'}`}
                >
                  <FolderPlus className="h-3.5 w-3.5 text-bb-info" />
                  {sf.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </details>

      {/* Read-Only Git Repository Health & Lock Inspector */}
      <div className="bb-card p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-1.5">
              <span>Read-Only Git Repository Health &amp; Lock Inspector</span>
              <InfoTip text="Strictly read-only diagnostic tool — runs git status, rev-list, lock checks, and optional git fsck without ever modifying, committing, resetting, or pushing your repos." />
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Pre-flight check across every Git repository inside your bound source folders.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void scanRepos(false)}
              disabled={scanning}
              title="Fast read-only scan (~2s): checks branch, dirty edits, unpushed commits, and active .git/index.lock files"
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 flex items-center gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Scan Repos
            </button>
            <button
              onClick={() => void scanRepos(true)}
              disabled={scanning}
              title="Deep integrity scan: runs the fast scan PLUS `git fsck` on every repository to verify .git object integrity on disk"
              className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-mono text-bb-success hover:bg-emerald-500/20 flex items-center gap-1.5"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Scan + git fsck
            </button>
          </div>
        </div>

        {/* Clear Plain-English Explanation of Git Health */}
        <div className="bb-elevated rounded-lg p-3 text-[11px] text-slate-300 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="flex items-start gap-2">
            <Info className="h-3.5 w-3.5 text-bb-info shrink-0 mt-0.5" />
            <div>
              <strong className="text-slate-100">Working Tree:</strong> Uncommitted edits or new untracked files (backed up normally, but active IDE saves can trigger live-change checks).
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Info className="h-3.5 w-3.5 text-bb-accent shrink-0 mt-0.5" />
            <div>
              <strong className="text-slate-100">Unpushed:</strong> Local commits not yet pushed to GitHub/remote — these exist <em>only</em> on this PC until backed up or pushed.
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Lock className="h-3.5 w-3.5 text-bb-warning shrink-0 mt-0.5" />
            <div>
              <strong className="text-slate-100">Git Lock / Safety:</strong> Detects active <code>.git/index.lock</code> or in-progress merges/rebases so backups never snapshot a half-finished Git operation.
            </div>
          </div>
          <div className="flex items-start gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-bb-success shrink-0 mt-0.5" />
            <div>
              <strong className="text-slate-100">fsck Integrity:</strong> Runs <code>git fsck</code> to verify every Git commit and object file inside <code>.git</code> is uncorrupted on disk.
            </div>
          </div>
        </div>

        {repos.length === 0 ? (
          <div className="text-xs font-mono text-slate-500 py-5 text-center">
            Click &quot;Scan Repos&quot; (fast) or &quot;Scan + git fsck&quot; (deep integrity check) to inspect all Git repositories under your configured source folders.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] font-mono text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-3">Repository</th>
                  <th className="py-2 pr-3">Branch</th>
                  <th className="py-2 pr-3">
                    <span className="inline-flex items-center gap-1">
                      Working Tree
                      <InfoTip text="Modified or untracked files in your working directory that have not been committed yet." />
                    </span>
                  </th>
                  <th className="py-2 pr-3">
                    <span className="inline-flex items-center gap-1">
                      Unpushed
                      <InfoTip text="Local Git commits ahead of the remote tracking branch that are not yet backed up on GitHub/GitLab." />
                    </span>
                  </th>
                  <th className="py-2 pr-3">
                    <span className="inline-flex items-center gap-1">
                      Git Lock / Safety
                      <InfoTip text="Checks for active .git/index.lock files or in-progress merge/rebase/cherry-pick operations." />
                    </span>
                  </th>
                  <th className="py-2 pr-3">
                    <span className="inline-flex items-center gap-1">
                      fsck
                      <InfoTip text="Result of `git fsck` object database verification (populated when clicking 'Scan + git fsck')." align="right" />
                    </span>
                  </th>
                  <th className="py-2 text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {repos.map((r) => {
                  const hasLock = r.activeLocks.length > 0 || r.inProgressOps.length > 0;
                  return (
                    <tr key={r.repoPath} className="hover:bg-slate-800/30">
                      <td className="py-2 pr-3">
                        <div className="font-mono font-semibold">{r.repoName}</div>
                        <div className="text-[10px] font-mono text-slate-500 truncate max-w-xs">{r.repoPath}</div>
                      </td>
                      <td className="py-2 pr-3 font-mono text-bb-info whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <GitBranch className="h-3 w-3" />
                          {r.branch}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono">
                        {r.dirtyCount + r.untrackedCount === 0 ? (
                          <StatusBadge label="clean" tone="emerald" dot={false} />
                        ) : (
                          <StatusBadge label={`${r.dirtyCount} mod · ${r.untrackedCount} new`} tone="amber" dot={false} />
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono">
                        {r.unpushedCount > 0 ? (
                          <StatusBadge label={`${r.unpushedCount} ahead`} tone="violet" dot={false} />
                        ) : (
                          <span className="text-slate-500">0</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono">
                        {hasLock ? (
                          <span className="inline-flex items-center gap-1 text-bb-warning">
                            <Lock className="h-3 w-3" />
                            {[...r.activeLocks, ...r.inProgressOps].join(', ')}
                          </span>
                        ) : (
                          <span className="text-bb-success">safe</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono">
                        {r.fsckStatus === 'ok' ? (
                          <StatusBadge label="OK" tone="emerald" dot={false} />
                        ) : r.fsckStatus === 'damaged' ? (
                          <span className="inline-flex items-center gap-1 text-bb-danger">
                            <AlertTriangle className="h-3 w-3" /> damaged
                          </span>
                        ) : (
                          <span className="text-slate-500">{r.fsckStatus ?? '—'}</span>
                        )}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          onClick={() => window.backupsPro?.openPath(r.repoPath)}
                          className="rounded border border-slate-700 p-1 hover:bg-slate-800"
                          title="Open repository folder"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
