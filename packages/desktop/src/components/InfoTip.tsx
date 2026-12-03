import React from 'react';
import { HelpCircle } from 'lucide-react';

/**
 * Reusable accessible hover/focus tooltip trigger (`?` icon) so users never have to guess
 * what a badge, column, or setting does.
 */
export const InfoTip: React.FC<{
  text: string;
  align?: 'center' | 'left' | 'right';
  className?: string;
}> = ({ text, align = 'center', className = '' }) => {
  const posClass =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  return (
    <span
      className={`relative inline-flex items-center group/tip align-middle ${className}`}
      tabIndex={0}
      aria-label={text}
    >
      <HelpCircle className="h-3.5 w-3.5 text-slate-500 hover:text-sky-400 group-focus/tip:text-sky-400 cursor-help transition-colors shrink-0" />
      <span
        role="tooltip"
        className={`pointer-events-none opacity-0 group-hover/tip:opacity-100 group-focus/tip:opacity-100 transition-opacity duration-150 absolute bottom-full mb-1.5 ${posClass} z-50 w-64 max-w-[75vw] rounded-lg border border-slate-700 bg-slate-950/95 px-2.5 py-2 text-[11px] font-sans font-normal leading-relaxed text-slate-200 shadow-xl shadow-black/50 whitespace-normal text-left`}
      >
        {text}
      </span>
    </span>
  );
};
