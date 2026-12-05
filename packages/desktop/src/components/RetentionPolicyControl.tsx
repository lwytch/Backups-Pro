import React from 'react';
import type { RetentionPolicy } from '@backup-bridge/core';
import { formatRetentionPolicy } from '@backup-bridge/core/retention';
import { InfoTip } from './InfoTip';

const inputCls =
  'rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono outline-none focus:border-sky-500';

export const RetentionPolicyControl: React.FC<{
  value?: RetentionPolicy;
  allowInherit?: boolean;
  inheritLabel?: string;
  inheritedSummary?: string;
  label?: string;
  tooltip?: string;
  disabled?: boolean;
  compact?: boolean;
  onChange: (next: RetentionPolicy | undefined) => void;
}> = ({
  value,
  allowInherit = false,
  inheritLabel = 'Use destination policy (Inherit)',
  inheritedSummary,
  label = 'Retention Policy',
  tooltip = 'Controls how many old backups are kept on disk (applies to both encrypted archives and plain file copies). Always keeps at least 1 newest backup and protects any Base Full needed by kept Differentials.',
  disabled = false,
  compact = false,
  onChange,
}) => {
  const mode = value ? value.mode : 'inherit';

  const switchMode = (nextMode: string) => {
    const cap = value?.maxTotalGb;
    const capField = cap && cap > 0 ? { maxTotalGb: cap } : {};
    if (nextMode === 'inherit') {
      onChange(undefined);
    } else if (nextMode === 'count') {
      onChange({ mode: 'count', keepCount: 5, ...capField });
    } else if (nextMode === 'gfs') {
      onChange({ mode: 'gfs', daily: 7, weekly: 4, monthly: 6, ...capField });
    } else if (nextMode === 'days') {
      onChange({ mode: 'days', maxAgeDays: 14, ...capField });
    } else if (nextMode === 'forever') {
      onChange({ mode: 'forever', ...capField });
    }
  };

  const updateCap = (raw: string) => {
    if (!value) return;
    const parsed = Math.max(0, Math.min(100_000, Number(raw) || 0));
    onChange({ ...value, maxTotalGb: parsed > 0 ? parsed : undefined });
  };

  return (
    <div className={`space-y-2 text-xs ${compact ? '' : 'bb-elevated rounded-lg p-3'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
          <span>{label}</span>
          <InfoTip text={tooltip} />
        </span>
        <span className="text-[10px] font-mono text-bb-info">
          {value ? formatRetentionPolicy(value) : inheritedSummary ? `Inherited (${inheritedSummary})` : 'Inherited'}
        </span>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-0.5 flex-1 min-w-[180px]">
          <span className="text-[10px] font-mono text-slate-400 block">Rule</span>
          <select
            disabled={disabled}
            value={mode}
            onChange={(e) => switchMode(e.target.value)}
            className={`${inputCls} w-full`}
          >
            {allowInherit && <option value="inherit">{inheritLabel}</option>}
            <option value="count">Keep last N backups</option>
            <option value="gfs">Smart GFS (Daily / Weekly / Monthly)</option>
            <option value="days">Keep for N days (Age limit)</option>
            <option value="forever">Keep forever (Manual cleanup)</option>
          </select>
        </label>

        {value?.mode === 'count' && (
          <label className="space-y-0.5">
            <span className="text-[10px] font-mono text-slate-400 block">Keep count</span>
            <input
              disabled={disabled}
              type="number"
              min={1}
              max={365}
              value={value.keepCount}
              onChange={(e) =>
                onChange({
                  ...value,
                  keepCount: Math.max(1, Math.min(365, Math.floor(Number(e.target.value) || 1))),
                })
              }
              className={`${inputCls} w-20 text-center`}
            />
          </label>
        )}

        {value?.mode === 'days' && (
          <label className="space-y-0.5">
            <span className="text-[10px] font-mono text-slate-400 block">Max age (days)</span>
            <input
              disabled={disabled}
              type="number"
              min={1}
              max={3650}
              value={value.maxAgeDays}
              onChange={(e) =>
                onChange({
                  ...value,
                  maxAgeDays: Math.max(1, Math.min(3650, Math.floor(Number(e.target.value) || 1))),
                })
              }
              className={`${inputCls} w-24 text-center`}
            />
          </label>
        )}

        {value?.mode === 'gfs' && (
          <>
            <label className="space-y-0.5">
              <span className="text-[10px] font-mono text-slate-400 block">Daily</span>
              <input
                disabled={disabled}
                type="number"
                min={1}
                max={90}
                value={value.daily}
                onChange={(e) =>
                  onChange({
                    ...value,
                    daily: Math.max(1, Math.min(90, Math.floor(Number(e.target.value) || 1))),
                  })
                }
                className={`${inputCls} w-14 text-center`}
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] font-mono text-slate-400 block">Weekly</span>
              <input
                disabled={disabled}
                type="number"
                min={0}
                max={52}
                value={value.weekly}
                onChange={(e) =>
                  onChange({
                    ...value,
                    weekly: Math.max(0, Math.min(52, Math.floor(Number(e.target.value) || 0))),
                  })
                }
                className={`${inputCls} w-14 text-center`}
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] font-mono text-slate-400 block">Monthly</span>
              <input
                disabled={disabled}
                type="number"
                min={0}
                max={60}
                value={value.monthly}
                onChange={(e) =>
                  onChange({
                    ...value,
                    monthly: Math.max(0, Math.min(60, Math.floor(Number(e.target.value) || 0))),
                  })
                }
                className={`${inputCls} w-14 text-center`}
              />
            </label>
          </>
        )}

        {value && (
          <label className="space-y-0.5">
            <span className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
              <span>Max GB</span>
              <InfoTip
                text="Optional storage cap per source group on this drive (0 = unlimited). If stored backups exceed this size, oldest non-protected copies are pruned while always keeping at least the newest backup and referenced Base Fulls."
                align="right"
              />
            </span>
            <input
              disabled={disabled}
              type="number"
              min={0}
              max={100000}
              step={10}
              value={value.maxTotalGb ?? 0}
              onChange={(e) => updateCap(e.target.value)}
              className={`${inputCls} w-20 text-center`}
            />
          </label>
        )}
      </div>

      {value && (
        <p className="text-[10px] text-slate-400 leading-relaxed">
          Applied to both encrypted archives and plain copies after each verified backup (and safely pre-prunes excess copies beyond this policy if free space runs low). Base Fulls required by kept Differentials are never pruned.
        </p>
      )}
    </div>
  );
};
