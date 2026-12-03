import React, { useState } from 'react';
import {
  AlertTriangle,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { AppConfig, BackupFormat, BackupMode, GitRepoHealth } from '@backup-bridge/core';
import { ProviderLogo } from '../components/BrandLogos';
import { StatusBadge } from '../components/StatusBadge';
import { formatBackupMethod } from '../types/bridge';

export const SourcesPage: React.FC<{
  config: AppConfig;
  liveActive?: boolean;
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onRunGroup?: (groupId: string, mode?: BackupMode) => void;
  onToast: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ config, liveActive = false, onSaveConfig, onRunGroup, onToast }) => {
  const [repos, setRepos] = useState<GitRepoHealth[]>([]);
  const [scanning, setScanning] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupFormat, setNewGroupFormat] = useState<BackupFormat>(config.profile.defaultFormat);
  const [newGroupMode, setNewGroupMode] = useState<BackupMode>('full');
  const [subfoldersRoot, setSubfoldersRoot] = useState('');
  const [subfolders, setSubfolders] = useState<Array<{ name: string; fullPath: string }>>([]);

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
            useDefaultExcludes: true,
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
    const folder = picked ?? (await window.backupBridge?.pickDirectory('Select Folder to Back Up'));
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
  };

  const updateGroupFormat = async (groupId: string, format: BackupFormat) => {
    const group = config.profile.sourceGroups.find((g) => g.id === groupId);
    await changeGroup(groupId, { format });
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

  const deleteGroup = async (groupId: string) => {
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
  };

  const inspectSubfolders = async () => {
    if (!window.backupBridge) return;
    const list = await window.backupBridge.listSubfolders(subfoldersRoot);
    setSubfolders(list);
    if (list.length === 0) onToast('No Subfolders Found', `Checked ${subfoldersRoot}`, 'warning');
  };

  const scanRepos = async (runFsck = false) => {
    if (!window.backupBridge) return;
    setScanning(true);
    try {
      const res = await window.backupBridge.scanReposHealth(runFsck);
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Sources & Read-Only Git Health</h1>
          <p className="text-xs text-slate-400">
            Organize local project folders or any custom folders into independent backup jobs. Backup Bridge is strictly read-only on your repos.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="New group (e.g. Git Plain Copy)"
            className="rounded-md border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 text-xs font-mono outline-none focus:border-sky-500 w-48"
          />
          <select
            value={newGroupFormat}
            onChange={(e) => setNewGroupFormat(e.target.value as BackupFormat)}
            className="rounded-md border border-slate-700 bg-slate-900/80 px-2 py-1.5 text-xs font-mono"
            title="Initial backup method for new group"
          >
            <option value="tar-zst-bbx">Native AEAD (.tar.zst.bbx)</option>
            <option value="7z-bbx">7-Zip AEAD (.7z.bbx)</option>
            <option value="7z-aes256">Classic 7-Zip (.7z)</option>
            <option value="plain-copy">Plain File Copy</option>
            <option value="restic">Restic</option>
          </select>
          <select
            value={newGroupMode}
            onChange={(e) => setNewGroupMode(e.target.value as BackupMode)}
            className="rounded-md border border-slate-700 bg-slate-900/80 px-2 py-1.5 text-xs font-mono"
            title="Full vs Differential mode"
          >
            <option value="full">Full</option>
            <option value="differential">Diff (changes only)</option>
          </select>
          <button
            onClick={() => void addSourceGroup()}
            className="rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold px-3 py-1.5 text-xs flex items-center gap-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Group
          </button>
        </div>
      </div>

      {/* Quick Subfolder Picker (inspect & bind subfolders of a parent directory) */}
      <div className="bb-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold">Quick Parent Folder Explorer</div>
            <div className="text-[11px] text-slate-400">
              Inspect subfolders inside your Git root and assign any subfolder to a Source Group in one click
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={subfoldersRoot}
              onChange={(e) => setSubfoldersRoot(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-mono w-48"
            />
            <button
              onClick={() => void inspectSubfolders()}
              className="rounded border border-slate-700 px-2.5 py-1 text-xs font-mono hover:bg-slate-800"
            >
              List Subfolders
            </button>
          </div>
        </div>
        {subfolders.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {subfolders.map((sf) => (
              <button
                key={sf.fullPath}
                onClick={() => {
                  const firstGroup = config.profile.sourceGroups[0];
                  if (firstGroup) void addFolderToGroup(firstGroup.id, sf.fullPath);
                }}
                className="bb-elevated rounded-md px-2.5 py-1.5 text-xs font-mono hover:border-sky-500/50 flex items-center gap-1.5"
                title={`Add ${sf.fullPath} to ${config.profile.sourceGroups[0]?.name ?? 'first group'}`}
              >
                <FolderPlus className="h-3.5 w-3.5 text-sky-400" />
                {sf.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Configured Source Groups */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {config.profile.sourceGroups.map((group) => {
          const boundPaths = config.machine.sourceBindings[group.id] ?? [];
          return (
            <div key={group.id} className="bb-card p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      type="checkbox"
                      checked={group.enabled}
                      onChange={(e) => void changeGroup(group.id, { enabled: e.target.checked })}
                      title="Enable or pause this source group"
                    />
                    <FolderGit2 className="h-4 w-4 text-sky-400" />
                    <span className={`text-sm font-semibold ${group.enabled ? '' : 'line-through text-slate-500'}`}>{group.name}</span>
                    <StatusBadge label={group.enabled ? (group.backupMode === 'differential' ? 'DIFF' : 'FULL') : 'PAUSED'} tone={!group.enabled ? 'slate' : group.backupMode === 'differential' ? 'sky' : 'emerald'} dot={false} />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {boundPaths.length} folder(s) bound on {config.machine.machineName}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={group.format}
                    onChange={(e) => void updateGroupFormat(group.id, e.target.value as BackupFormat)}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono"
                    title="Backup archive format for this source group"
                  >
                    <option value="tar-zst-bbx">AEAD .tar.zst.bbx (Default)</option>
                    <option value="7z-bbx">AEAD .7z.bbx (Zero CLI leak)</option>
                    <option value="7z-aes256">Classic .7z AES-256</option>
                    <option value="restic">Restic (External/Local only)</option>
                    <option value="plain-copy">Plain file copy (unencrypted)</option>
                    {group.format === 'git-bundle-bbx' && <option value="git-bundle-bbx">Git bundle (legacy selection)</option>}
                  </select>
                  {config.profile.sourceGroups.length > 1 && (
                    <button
                      onClick={() => void deleteGroup(group.id)}
                      className="p-1 text-slate-500 hover:text-rose-400"
                      title="Delete source group"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {group.format !== 'restic' && (
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="flex items-center gap-2">
                    <span className="text-slate-300">Backup mode</span>
                    <select
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px]"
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
                      <option value="full">Full Snapshot (everything)</option>
                      <option value="differential">Differential (changes only since last Full)</option>
                    </select>
                  </label>
                  {(group.backupMode ?? 'full') === 'differential' && (
                    <label className="flex items-center gap-1.5">
                      <span className="text-slate-400">New Full every</span>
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
                        className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px]"
                      />
                      <span className="text-slate-400">days (0 = manual)</span>
                    </label>
                  )}
                </div>
              )}

              {group.format === 'plain-copy' ? (
                <p className="text-xs text-amber-300">
                  Writes a dated, readable folder on local, USB or NAS storage. Files are verified before publication, interrupted copies resume cleanly, and previous copies are kept until you remove them.
                </p>
              ) : group.format === 'restic' ? (
                !config.profile.toolSecurity.allowRestic && (
                  <p className="text-xs text-amber-300">
                    Restic is disabled in Software &amp; Security settings. Enable &quot;Allow restic&quot; there before running this group.
                  </p>
                )
              ) : (
                <label className="block text-xs">
                  Backup preset
                  <select
                    className="ml-2 rounded border border-slate-700 bg-slate-900 px-2 py-1"
                    value={group.backupPreset ?? 'inherit'}
                    onChange={(e) => void changeGroup(group.id, { backupPreset: e.target.value as typeof group.backupPreset })}
                  >
                    <option value="inherit">Use profile settings</option>
                    <option value="fast">Fast · low compression</option>
                    <option value="balanced">Balanced · standard compression</option>
                    <option value="thorough">Thorough · full restore check every run</option>
                  </select>
                </label>
              )}
              <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={group.useDefaultExcludes !== false}
                  onChange={(e) => void changeGroup(group.id, { useDefaultExcludes: e.target.checked })}
                />
                <span>
                  Exclude rebuildable dependency/build folders (<code>node_modules</code>, <code>target</code>, <code>dist</code>, <code>build</code>, <code>.venv</code>…).{' '}
                  <span className="text-slate-400">
                    Source code &amp; <code>.git</code> history are always included (explains why a 20+ GB dev tree backs up as ~6 GB). Uncheck only if you want a raw copy of every build cache.
                  </span>
                </span>
              </label>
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
                    />
                  </div>
                  {config.profile.destinations.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() =>
                          void changeGroup(group.id, {
                            destinationIds: config.profile.destinations.filter((d) => d.enabled).map((d) => d.id),
                          })
                        }
                        className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 hover:bg-slate-800"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => void changeGroup(group.id, { destinationIds: [] })}
                        className="rounded border border-slate-700 px-2 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                        title="Use every enabled destination automatically"
                      >
                        Auto (all enabled)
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
                {config.profile.destinations.length > 0 && (
                  <p className="text-[11px] text-slate-400">
                    Click any drive or cloud checkbox to select multiple destinations or deselect them. Unchecking all switches back to Auto (all enabled destinations).
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                {boundPaths.length === 0 ? (
                  <div className="bb-elevated rounded p-2.5 text-[11px] font-mono text-slate-500">
                    No folders bound on this machine yet.
                  </div>
                ) : (
                  boundPaths.map((p) => (
                    <div key={p} className="bb-elevated rounded px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs font-mono">
                      <span className="truncate">{p}</span>
                      <button
                        onClick={() => void removeFolderFromGroup(group.id, p)}
                        className="text-slate-500 hover:text-rose-400 shrink-0"
                        title="Unbind path"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => void addFolderToGroup(group.id)}
                  className="flex-1 rounded-md border border-dashed border-slate-700 hover:border-sky-500/60 py-1.5 px-2.5 text-xs font-mono text-slate-300 hover:text-sky-300 flex items-center justify-center gap-1.5"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  Add Folder
                </button>
                {onRunGroup && (
                  <>
                    <button
                      disabled={liveActive || !group.enabled || boundPaths.length === 0}
                      onClick={() => onRunGroup(group.id, 'full')}
                      className="rounded-md border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-2.5 py-1.5 text-xs font-mono text-sky-300 flex items-center gap-1"
                      title="Run a Full backup of this group right now"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      Run Full
                    </button>
                    {group.format !== 'restic' && (
                      <button
                        disabled={liveActive || !group.enabled || boundPaths.length === 0}
                        onClick={() => onRunGroup(group.id, 'differential')}
                        className="rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 px-2.5 py-1.5 text-xs font-mono text-emerald-300 flex items-center gap-1"
                        title="Back up only files changed since this group's last Full snapshot"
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

      {/* Read-Only Git Repository Health & Lock Inspector */}
      <div className="bb-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Read-Only Git Repository Health & Active Lock Detector</h2>
            <p className="text-[11px] text-slate-400">
              Detects active `.git/index.lock`, in-progress merges/rebases, dirty files, unpushed commits, and runs optional `git fsck`
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void scanRepos(false)}
              disabled={scanning}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-mono hover:bg-slate-800 flex items-center gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Scan Repos
            </button>
            <button
              onClick={() => void scanRepos(true)}
              disabled={scanning}
              className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-mono text-emerald-300 hover:bg-emerald-500/20 flex items-center gap-1.5"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Scan + git fsck
            </button>
          </div>
        </div>

        {repos.length === 0 ? (
          <div className="text-xs font-mono text-slate-500 py-5 text-center">
            Click &quot;Scan Repos&quot; to inspect all Git repositories under your configured source folders.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] font-mono text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-3">Repository</th>
                  <th className="py-2 pr-3">Branch</th>
                  <th className="py-2 pr-3">Working Tree</th>
                  <th className="py-2 pr-3">Unpushed</th>
                  <th className="py-2 pr-3">Git Lock / Safety</th>
                  <th className="py-2 pr-3">fsck</th>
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
                      <td className="py-2 pr-3 font-mono text-sky-300 whitespace-nowrap">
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
                          <span className="inline-flex items-center gap-1 text-amber-400">
                            <Lock className="h-3 w-3" />
                            {[...r.activeLocks, ...r.inProgressOps].join(', ')}
                          </span>
                        ) : (
                          <span className="text-emerald-400">safe</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono">
                        {r.fsckStatus === 'ok' ? (
                          <StatusBadge label="OK" tone="emerald" dot={false} />
                        ) : r.fsckStatus === 'damaged' ? (
                          <span className="inline-flex items-center gap-1 text-rose-400">
                            <AlertTriangle className="h-3 w-3" /> damaged
                          </span>
                        ) : (
                          <span className="text-slate-500">{r.fsckStatus ?? '—'}</span>
                        )}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          onClick={() => window.backupBridge?.openPath(r.repoPath)}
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
