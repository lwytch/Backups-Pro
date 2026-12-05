import React from 'react';
import type { AppConfig } from '@backup-bridge/core';
import type { BootstrapPayload } from '../types/bridge';

export function SoftwareStatusPane({
  config,
  tools,
  onOpen,
}: {
  config: AppConfig;
  tools: BootstrapPayload['tools'];
  onOpen: () => void;
}) {
  const rows = [
    {
      id: 'desktop-node',
      name: 'Desktop Node',
      version: tools.nodeVersion,
      disabled: false,
      description: 'Node.js embedded in the Electron desktop window.',
    },
    {
      id: 'backup-node',
      name: 'Backup Node',
      version: tools.backupNodeVersion,
      disabled: false,
      description: 'Standalone Node.js used by backup workers and automatic jobs.',
    },
    ...tools.software.map((tool) => ({
      id: tool.id,
      name: tool.name,
      version: tool.installed,
      disabled:
        tool.id === 'rclone'
          ? !config.profile.toolSecurity.allowRclone
          : tool.id === 'restic' && !config.profile.toolSecurity.allowRestic,
      description: tool.description,
    })),
  ];
  return (
    <section className="bb-elevated shrink-0 rounded-lg p-2.5 space-y-2 text-[10px]">
      <div className="font-semibold text-slate-200 truncate" title={config.machine.machineName}>
        {config.machine.machineName}
      </div>
      <div className="space-y-1.5">
        {rows.map((row) => {
          const status = !row.version ? 'Unavailable' : row.disabled ? 'Disabled' : 'Ready';
          const color = !row.version
            ? 'text-bb-danger'
            : row.disabled
              ? 'text-bb-warning'
              : 'text-bb-success';
          return (
            <div
              key={row.id}
              className="grid grid-cols-[1fr_auto] gap-x-2"
              title={`${row.description} ${status}.`}
            >
              <span className="text-slate-300">{row.name}</span>
              <span className={`${color} text-right font-mono break-all`}>
                {row.version?.replace(/^v/, '') || '—'}
              </span>
              <span className={`${color} col-span-2 text-[9px]`}>{status}</span>
            </div>
          );
        })}
      </div>
      <button onClick={onOpen} className="text-bb-info hover:underline text-left">
        Software &amp; security
      </button>
    </section>
  );
}
