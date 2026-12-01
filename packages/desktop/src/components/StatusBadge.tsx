import React from 'react';

type Tone = 'emerald' | 'amber' | 'rose' | 'sky' | 'slate' | 'violet';

const STYLES: Record<Tone, string> = {
  emerald: 'bg-emerald-500/12 text-emerald-400 border-emerald-500/30',
  amber: 'bg-amber-500/12 text-amber-400 border-amber-500/30',
  rose: 'bg-rose-500/12 text-rose-400 border-rose-500/30',
  sky: 'bg-sky-500/12 text-sky-400 border-sky-500/30',
  slate: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  violet: 'bg-violet-500/12 text-violet-400 border-violet-500/30',
};

export const StatusBadge: React.FC<{ label: string; tone?: Tone; dot?: boolean }> = ({
  label,
  tone = 'slate',
  dot = true,
}) => (
  <span
    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-mono font-medium tracking-tight ${STYLES[tone]}`}
  >
    {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
    {label}
  </span>
);
