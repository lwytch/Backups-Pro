import React, { useEffect, useId, useState } from 'react';
import type { FileSelectionMode } from '@backup-bridge/core';
import { validateFileSelection } from '@backup-bridge/core/source-selection';

export interface FileSelectionDraft {
  mode: FileSelectionMode | 'inherit';
  excludeDirectories: string[];
  excludeFileNames: string[];
}

const splitLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
const field = 'w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs';

export function FileSelectionControl({
  value,
  defaults,
  allowInherit = false,
  onChange,
  onPreview,
  previewing,
  disabled,
}: {
  value: FileSelectionDraft;
  defaults: { directories: string[]; filenames: string[] };
  allowInherit?: boolean;
  onChange: (selection: FileSelectionDraft) => void | Promise<void>;
  onPreview: (selection: FileSelectionDraft) => void | Promise<void>;
  previewing: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const [directories, setDirectories] = useState(value.excludeDirectories.join('\n'));
  const [filenames, setFilenames] = useState(value.excludeFileNames.join('\n'));
  const [saveError, setSaveError] = useState('');
  const savedDirectories = value.excludeDirectories.join('\n');
  const savedFilenames = value.excludeFileNames.join('\n');
  useEffect(() => setDirectories(savedDirectories), [savedDirectories]);
  useEffect(() => setFilenames(savedFilenames), [savedFilenames]);
  const custom = value.mode === 'custom' || value.mode === 'development';
  const draft: FileSelectionDraft = {
    mode: value.mode,
    excludeDirectories: custom ? splitLines(directories) : value.excludeDirectories,
    excludeFileNames: custom ? splitLines(filenames) : value.excludeFileNames,
  };
  const issues = custom
    ? validateFileSelection(draft.mode, draft.excludeDirectories, draft.excludeFileNames)
    : [];
  const save = async (selection: FileSelectionDraft) => {
    setSaveError('');
    try {
      await onChange(selection);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="space-y-2.5 text-xs">
      <label className="block space-y-1" htmlFor={id}>
        <span className="font-medium text-slate-200">File selection</span>
        <select
          id={id}
          className={field}
          value={value.mode}
          disabled={disabled || previewing}
          onChange={(event) =>
            void save({ ...value, mode: event.target.value as FileSelectionDraft['mode'] })
          }
        >
          {allowInherit && <option value="inherit">Use each source group's selection</option>}
          <option value="all">All files — include dependencies and build outputs</option>
          <option value="development">
            Development exclusions — omit common dependencies and build outputs
          </option>
          <option value="custom">Custom exclusions only</option>
        </select>
      </label>
      <p className="text-slate-400">
        {value.mode === 'inherit'
          ? 'The effective selection for each group is shown below. A job override applies only to this job.'
          : value.mode === 'all'
            ? 'Includes all regular and hidden files. Exclusion lists are inactive.'
            : value.mode === 'custom'
              ? 'Uses only the names and patterns you enter below.'
              : 'Omits matching folder trees wherever they occur. Requirements and package files may help reinstall dependencies, but local changes or unavailable packages can make those folders valuable.'}
      </p>
      {value.mode === 'development' && (
        <details>
          <summary className="cursor-pointer text-bb-info">Standard development exclusions</summary>
          <p className="mt-1 break-words text-slate-400">
            Folder names · {defaults.directories.join(', ') || 'none'}
          </p>
          <p className="break-words text-slate-400">Filenames · {defaults.filenames.join(', ') || 'none'}</p>
        </details>
      )}
      {custom && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1" htmlFor={id + '-folders'}>
            <span>
              {value.mode === 'development'
                ? 'Additional folder names to exclude'
                : 'Folder names to exclude'}
            </span>
            <textarea
              id={id + '-folders'}
              className={field + ' font-mono'}
              rows={3}
              value={directories}
              disabled={disabled || previewing}
              onChange={(event) => setDirectories(event.target.value)}
              onBlur={() => {
                if (!issues.length) void save(draft);
              }}
            />
          </label>
          <label className="space-y-1" htmlFor={id + '-files'}>
            <span>
              {value.mode === 'development' ? 'Additional filenames to exclude' : 'Filenames to exclude'}
            </span>
            <textarea
              id={id + '-files'}
              className={field + ' font-mono'}
              rows={3}
              value={filenames}
              disabled={disabled || previewing}
              onChange={(event) => setFilenames(event.target.value)}
              onBlur={() => {
                if (!issues.length) void save(draft);
              }}
            />
          </label>
          <p className="text-slate-400 sm:col-span-2">
            One name or *.extension pattern per line. Names match at any depth. Paths and recursive globs are
            unsupported. Git metadata is included.
          </p>
        </div>
      )}
      {(saveError || issues.length > 0) && (
        <p role="alert" className="text-bb-danger">
          {saveError || issues.join(' ')}
        </p>
      )}
      <p className="text-slate-400">
        Full copies all selected files. Differential stores changes and requires its Base Full. Links are
        recorded separately and their targets are not traversed.
      </p>
      <button
        type="button"
        className="rounded-md border border-sky-500/40 px-3 py-1.5 text-bb-info hover:bg-sky-500/10 disabled:opacity-40"
        onMouseDown={(event) => event.preventDefault()}
        disabled={disabled || previewing || issues.length > 0}
        onClick={() => void onPreview(draft)}
      >
        {previewing ? 'Scanning selection…' : 'Preview selected files'}
      </button>
    </div>
  );
}
