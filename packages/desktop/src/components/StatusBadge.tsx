import React from 'react';

type Tone = 'emerald' | 'amber' | 'rose' | 'sky' | 'slate' | 'violet';

const STYLES: Record<Tone, string> = {
  emerald: 'bg-emerald-500/12 text-bb-success border-emerald-500/30',
  amber: 'bg-amber-500/12 text-bb-warning border-amber-500/30',
  rose: 'bg-rose-500/12 text-bb-danger border-rose-500/30',
  sky: 'bg-sky-500/12 text-bb-info border-sky-500/30',
  slate: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  violet: 'bg-violet-500/12 text-bb-accent border-violet-500/30',
};

export const StatusBadge: React.FC<{
  label: string;
  tone?: Tone;
  dot?: boolean;
  tooltip?: string;
}> = ({ label, tone = 'slate', dot = true, tooltip }) => (
  <span
    title={tooltip}
    tabIndex={tooltip ? 0 : undefined}
    className={`relative group/badge inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-mono font-medium tracking-tight ${STYLES[tone]} ${tooltip ? 'cursor-help' : ''}`}
  >
    {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
    {label}
    {tooltip && (
      <span
        role="tooltip"
        className="pointer-events-none opacity-0 group-hover/badge:opacity-100 group-focus/badge:opacity-100 transition-opacity duration-150 absolute bottom-full mb-1.5 right-0 z-50 w-72 max-w-[75vw] rounded-lg border border-slate-700 bg-slate-950/95 px-2.5 py-2 text-[11px] font-sans font-normal leading-relaxed text-slate-200 shadow-xl shadow-black/50 whitespace-normal text-left"
      >
        {tooltip}
      </span>
    )}
  </span>
);
