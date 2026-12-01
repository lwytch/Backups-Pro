import React, { useEffect, useState } from 'react';
import { Command, Search } from 'lucide-react';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  category: string;
  run: () => void;
}

export const CommandPalette: React.FC<{
  open: boolean;
  onClose: () => void;
  actions: PaletteAction[];
}> = ({ open, onClose, actions }) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  if (!open) return null;

  const filtered = actions.filter((a) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${a.label} ${a.category} ${a.hint ?? ''}`.toLowerCase().includes(q);
  });

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-start justify-center pt-24 px-4"
      onClick={onClose}
    >
      <div
        className="bb-card w-full max-w-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-3.5 py-2.5">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'Enter' && filtered[0]) {
                filtered[0].run();
                onClose();
              }
            }}
            placeholder="Run a backup, inspect schedules, detect cloud drives, jump to panel..."
            className="w-full bg-transparent text-sm outline-none placeholder:text-slate-500"
          />
          <kbd className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] font-mono text-slate-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 font-mono">No matching command.</div>
          ) : (
            filtered.map((a) => (
              <button
                key={a.id}
                onClick={() => {
                  a.run();
                  onClose();
                }}
                className="w-full flex items-center justify-between rounded-md px-3 py-2 text-left text-xs hover:bg-sky-500/15 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Command className="h-3.5 w-3.5 text-sky-400" />
                  <span className="font-medium">{a.label}</span>
                </div>
                <span className="font-mono text-[10px] text-slate-400">{a.hint ?? a.category}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
