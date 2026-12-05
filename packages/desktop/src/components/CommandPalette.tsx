import React, { useEffect, useRef, useState } from 'react';
import { Command, Search } from 'lucide-react';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  category: string;
  run: () => void;
  disabled?: boolean;
}

export const CommandPalette: React.FC<{
  open: boolean;
  onClose: () => void;
  actions: PaletteAction[];
}> = ({ open, onClose, actions }) => {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  useEffect(() => setActive(0), [query, open]);
  useEffect(() => {
    list.current?.querySelector(`[data-command-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, query, open]);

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
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="bb-card w-full max-w-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-3.5 py-2.5">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            autoFocus
            role="combobox"
            aria-label="Search commands"
            aria-expanded="true"
            aria-controls="command-results"
            aria-activedescendant={filtered[active] ? `command-${filtered[active]!.id}` : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const direction = e.key === 'ArrowDown' ? 1 : -1;
                for (let step = 1; step <= filtered.length; step++) {
                  const next = (active + direction * step + filtered.length) % filtered.length;
                  if (!filtered[next]?.disabled) {
                    setActive(next);
                    break;
                  }
                }
              }
              if (e.key === 'Enter' && filtered[active] && !filtered[active]!.disabled) {
                filtered[active]!.run();
                onClose();
              }
            }}
            placeholder="Search actions or panels…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-slate-500"
          />
          <kbd className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] font-mono text-slate-400">
            ESC
          </kbd>
        </div>

        <div ref={list} id="command-results" role="listbox" className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 font-mono">No matching command.</div>
          ) : (
            filtered.map((a, index) => (
              <button
                key={a.id}
                id={`command-${a.id}`}
                role="option"
                aria-selected={index === active}
                data-command-index={index}
                disabled={a.disabled}
                onMouseMove={() => setActive(index)}
                onClick={() => {
                  a.run();
                  onClose();
                }}
                className={`w-full flex items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-xs hover:bg-sky-500/15 disabled:opacity-40 transition-colors ${index === active ? 'bg-sky-500/15' : ''}`}
              >
                <div className="flex items-center gap-2.5">
                  <Command className="h-3.5 w-3.5 text-bb-info" />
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
