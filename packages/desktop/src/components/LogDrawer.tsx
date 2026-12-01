import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Terminal } from 'lucide-react';

export const LogDrawer: React.FC<{
  open: boolean;
  onToggle: () => void;
  runLog?: string;
  recentLogs: Array<{ fileName: string; filePath: string; modifiedAt: string; sizeBytes: number }>;
}> = ({ open, onToggle, runLog, recentLogs }) => {
  const [selectedLog, setSelectedLog] = useState('');
  const logPath = selectedLog || runLog || recentLogs[0]?.filePath;
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const scrollArea = useRef<HTMLDivElement>(null);
  const followTail = useRef(true);
  const [lines, setLines] = useState<Array<{ ts: string; level: string; message: string }>>([]);

  useEffect(() => {
    setLines([]);
    setError('');
    followTail.current = true;
  }, [logPath]);

  useEffect(() => {
    const bridge = window.backupBridge;
    if (!open || !logPath || !bridge) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data = await bridge!.readLog(logPath!);
        if (!closed) { setLines(data); setError(''); }
      } catch (err) {
        if (!closed) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!closed && !selectedLog) timer = setTimeout(refresh, 2500);
      }
    }
    void refresh();
    return () => { closed = true; clearTimeout(timer); };
  }, [open, logPath, selectedLog, reload]);

  useEffect(() => {
    if (scrollArea.current && followTail.current) scrollArea.current.scrollTop = scrollArea.current.scrollHeight;
  }, [lines]);

  return (
    <div className="border-t border-slate-800/80 bg-[#080a0e]">
      <div className="flex items-center justify-between px-4 py-1.5">
        <button
          onClick={onToggle}
          className="flex items-center gap-2 text-xs font-mono text-slate-300 hover:text-sky-400"
        >
          <Terminal className="h-3.5 w-3.5 text-sky-400" />
          <span>Terminal Output & Structured Logs</span>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>

        {open && (
          <div className="flex items-center gap-2">
            <select
              value={selectedLog}
              onChange={(e) => setSelectedLog(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-mono text-slate-200"
            >
              <option value="">Follow latest run</option>
              {recentLogs.map((l) => (
                <option key={l.filePath} value={l.filePath}>
                  {l.fileName}
                </option>
              ))}
            </select>
            <button
              onClick={() => setReload((value) => value + 1)}
              className="rounded border border-slate-700 p-1 text-slate-300 hover:text-sky-400"
              title="Refresh log"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {open && (
        <div ref={scrollArea} onScroll={(e) => {
          const el = e.currentTarget;
          followTail.current = el.scrollHeight - el.clientHeight - el.scrollTop < 12;
        }} className="h-44 overflow-y-auto px-4 py-2 font-mono text-[11px] leading-relaxed border-t border-slate-800/70">
          {error && <div role="alert" className="text-rose-300">{error}</div>}
          {lines.length === 0 ? (
            <div className="text-slate-500">No log entries recorded yet. Run a dry-run or backup to see live telemetry.</div>
          ) : (
            lines.map((l, idx) => (
              <div key={idx} className="flex gap-2">
                <span className="text-slate-500 shrink-0">{l.ts.slice(11, 19)}</span>
                <span
                  className={
                    l.level === 'ERROR'
                      ? 'text-rose-400 shrink-0'
                      : l.level === 'WARN'
                        ? 'text-amber-400 shrink-0'
                        : 'text-emerald-400 shrink-0'
                  }
                >
                  [{l.level}]
                </span>
                <span className="text-slate-200 break-all">{l.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
