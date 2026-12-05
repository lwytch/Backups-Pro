import React from 'react';
import type { BackupExecutionResult } from '@backup-bridge/core';
import { formatBackupMethod, formatBytesUi } from '../types/bridge';

export function BackupPreview({ result }: { result: BackupExecutionResult }) {
  return (
    <section className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 space-y-3 text-xs">
      <h3 className="font-semibold">Selection preview</h3>
      <p className="text-slate-400">
        Computed from the current settings and source files. The preview writes local telemetry only.
      </p>
      {result.dryRunPreviews?.map((group) => (
        <div key={group.sourceGroupId} className="space-y-1 border-t border-slate-700 pt-2">
          <h4 className="font-semibold">{group.sourceGroupName}</h4>
          <p>
            {group.effectiveFormat && formatBackupMethod(group.effectiveFormat)} ·{' '}
            {group.backupMode === 'differential' ? 'Differential' : 'Full'}
          </p>
          {group.sourcePaths.map((source) => (
            <p key={source} className="break-all font-mono text-slate-400">
              {source}
            </p>
          ))}
          <p>
            {group.fileCount.toLocaleString()} files selected · {group.directoryCount.toLocaleString()}{' '}
            folders · {group.symlinkCount.toLocaleString()} links · {formatBytesUi(group.totalBytes)}
          </p>
          <p
            className={
              group.excludedDirCount || group.excludedFileCount || group.unreadableCount
                ? 'text-bb-warning'
                : 'text-slate-400'
            }
          >
            {group.excludedDirCount} folder trees excluded · {group.excludedFileCount} individual entries
            excluded · {group.unreadableCount} unreadable
          </p>
          {group.selection && (
            <>
              <p className="break-words text-slate-400">
                Folder exclusion rules · {group.selection.excludeDirectories.join(', ') || 'none'}
              </p>
              <p className="break-words text-slate-400">
                Filename exclusion rules · {group.selection.excludeFileNames.join(', ') || 'none'}
              </p>
            </>
          )}
          {group.excludedSampleDirs.length > 0 && (
            <p className="break-words text-bb-warning">
              Omitted trees · {group.excludedSampleDirs.join(', ')}
            </p>
          )}
          {group.backupMode === 'differential' && (
            <p>
              {group.diffChangedFiles ?? 0} changed/added entries · {group.diffDeletedFiles ?? 0} deleted
              paths · Base {group.baseArchiveFile}
            </p>
          )}
          {group.destinations.map((destination) => (
            <p key={destination.id} className={destination.available ? 'text-slate-300' : 'text-bb-warning'}>
              {destination.name} · {destination.available ? 'Ready' : destination.reason || 'Offline'}
            </p>
          ))}
        </div>
      ))}
    </section>
  );
}
