import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, RefreshCw, Terminal } from 'lucide-react';
import type { LogPage } from '@backup-bridge/core';

const emptyPage: LogPage = { entries: [], start: 0, end: 0, fileSize: 0, hasEarlier: false, reset: false };

export const LogDrawer: React.FC<{
  open: boolean;
  onToggle: () => void;
  runLog?: string;
  recentLogs: Array<{ fileName: string; filePath: string; modifiedAt: string; sizeBytes: number }>;
}> = ({ open, onToggle, runLog, recentLogs }) => {
  const [selectedLog, setSelectedLog] = useState('');
  const [files, setFiles] = useState(recentLogs);
  const logPath = selectedLog || runLog || files[0]?.filePath;
  const [history, setHistory] = useState(emptyPage);
  const historyRef = useRef(emptyPage);
  const previousPath = useRef<string | undefined>(undefined);
  const generation = useRef(0);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [following, setFollowing] = useState(true);
  const followTail = useRef(true);
  const jumpToStart = useRef(false);
  const scrollArea = useRef<HTMLDivElement>(null);

  function applyPage(page: LogPage, direction: 'replace' | 'before' | 'after') {
    const current = historyRef.current;
    if (direction === 'after' && !page.reset && !page.entries.length && page.end === current.end && page.fileSize === current.fileSize) return;
    let next = page;
    if (direction !== 'replace' && !page.reset) {
      const entries = new Map(current.entries.map((entry) => [entry.offset, entry]));
      for (const entry of page.entries) entries.set(entry.offset, entry);
      next = {
        ...page,
        entries: [...entries.values()].sort((a, b) => a.offset - b.offset),
        start: Math.min(current.start, page.start),
        end: direction === 'before' ? current.end : page.end,
        hasEarlier: direction === 'before' ? page.hasEarlier : current.hasEarlier,
      };
    }
    historyRef.current = next;
    setHistory(next);
  }

  useEffect(() => {
    if (!open || !window.backupBridge) return;
    let closed = false;
    void window.backupBridge
      .listLogs()
      .then((logs) => {
        if (!closed) setFiles(logs);
      })
      .catch((err) => {
        if (!closed) setError(String(err));
      });
    return () => {
      closed = true;
    };
  }, [open, reload, runLog]);

  useEffect(() => {
    const bridge = window.backupBridge;
    const currentGeneration = ++generation.current;
    if (!open || !logPath || !bridge) return;
    let timer: ReturnType<typeof setTimeout>;
    let first = previousPath.current !== logPath;
    previousPath.current = logPath;
    setLoadingEarlier(false);
    setError('');
    if (first) {
      historyRef.current = emptyPage;
      setHistory(emptyPage);
      followTail.current = true;
      setFollowing(true);
    }
    async function refresh() {
      let delay = 2500;
      try {
        const page = await bridge!.readLogPage(
          logPath!,
          first ? undefined : { after: historyRef.current.end },
        );
        if (generation.current !== currentGeneration) return;
        applyPage(page, first ? 'replace' : 'after');
        first = false;
        setError('');
        // Catch up with bursts of output while keeping requests sequential.
        if (page.end < page.fileSize && !page.entries.at(-1)?.partial) delay = 100;
      } catch (err) {
        if (generation.current === currentGeneration)
          setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (generation.current === currentGeneration) timer = setTimeout(refresh, delay);
      }
    }
    void refresh();
    return () => {
      generation.current++;
      clearTimeout(timer);
    };
  }, [open, logPath, reload]);

  useLayoutEffect(() => {
    const area = scrollArea.current;
    if (!area) return;
    if (jumpToStart.current) {
      area.scrollTop = 0;
      jumpToStart.current = false;
    } else if (followTail.current) {
      area.scrollTop = area.scrollHeight;
    }
  }, [history.entries, open]);

  async function loadEarlier() {
    if (!logPath || !window.backupBridge || loadingEarlier) return;
    const currentGeneration = generation.current;
    setLoadingEarlier(true);
    setError('');
    try {
      const page = await window.backupBridge.readLogPage(logPath, { before: historyRef.current.start });
      if (generation.current !== currentGeneration) return;
      followTail.current = false;
      setFollowing(false);
      jumpToStart.current = true;
      applyPage(page, 'before');
    } catch (err) {
      if (generation.current === currentGeneration)
        setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (generation.current === currentGeneration) setLoadingEarlier(false);
    }
  }

  return (
    <div className="shrink-0 border-t border-slate-800/80 bg-bb-canvas">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5">
        <button
          onClick={onToggle}
          className="flex items-center gap-2 text-xs font-mono text-slate-300 hover:text-bb-info"
        >
          <Terminal className="h-3.5 w-3.5 text-bb-info" />
          <span>Terminal Output &amp; Structured Logs</span>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>
        {open && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Log file"
              value={selectedLog}
              onChange={(e) => setSelectedLog(e.target.value)}
              className="max-w-xs rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-mono text-slate-200"
            >
              <option value="">Follow latest run</option>
              {files.map((file) => (
                <option key={file.filePath} value={file.filePath}>
                  {file.fileName}
                </option>
              ))}
            </select>
            <button
              onClick={() => setReload((value) => value + 1)}
              className="rounded border border-slate-700 p-1 text-slate-300 hover:text-bb-info"
              title="Refresh log"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
            <button
              disabled={!logPath}
              onClick={() =>
                logPath && void window.backupBridge?.openPath(logPath).catch((err) => setError(String(err)))
              }
              className="inline-flex items-center gap-1 text-[11px] text-bb-info disabled:opacity-40"
            >
              <ExternalLink className="h-3 w-3" />
              Open full log
            </button>
          </div>
        )}
      </div>
      {open && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-[11px] text-slate-400 border-t border-slate-800/70">
            <div className="flex items-center gap-3">
              <span>{history.entries.length.toLocaleString()} entries loaded</span>
              {history.hasEarlier ? (
                <button
                  disabled={loadingEarlier}
                  className="text-bb-info disabled:opacity-40"
                  onClick={() => void loadEarlier()}
                >
                  {loadingEarlier ? 'Loading…' : 'Load earlier entries'}
                </button>
              ) : (
                <span>Beginning of file</span>
              )}
            </div>
            <button
              disabled={following}
              className="text-bb-info disabled:opacity-40"
              onClick={() => {
                followTail.current = true;
                setFollowing(true);
                if (scrollArea.current) scrollArea.current.scrollTop = scrollArea.current.scrollHeight;
              }}
            >
              {following ? 'Following latest output' : 'Follow latest output'}
            </button>
          </div>
          <div
            ref={scrollArea}
            onScroll={(event) => {
              const area = event.currentTarget;
              const next = area.scrollHeight - area.clientHeight - area.scrollTop < 12;
              if (next !== followTail.current) {
                followTail.current = next;
                setFollowing(next);
              }
            }}
            className="h-56 overflow-y-auto px-4 py-2 font-mono text-[11px] leading-relaxed"
          >
            {error && (
              <div role="alert" className="text-bb-danger">
                {error}
              </div>
            )}
            {!history.entries.length && <div className="text-slate-500">No log entries recorded yet.</div>}
            {history.entries.map((entry) => (
              <div key={entry.offset} className="flex gap-2">
                <span className="text-slate-500 shrink-0">
                  {entry.ts ? new Date(entry.ts).toLocaleTimeString() : ''}
                </span>
                <span
                  className={
                    (entry.level === 'ERROR'
                      ? 'text-bb-danger'
                      : entry.level === 'WARN'
                        ? 'text-bb-warning'
                        : 'text-bb-success') + ' shrink-0'
                  }
                >
                  [{entry.level}]
                </span>
                <div className="min-w-0 text-slate-200 break-all">
                  <span>{entry.message}</span>
                  {entry.partial && <span className="text-slate-500"> (being written)</span>}
                  {entry.data !== undefined && (
                    <details>
                      <summary className="cursor-pointer text-slate-400">Details</summary>
                      <pre className="whitespace-pre-wrap">{JSON.stringify(entry.data, null, 2)}</pre>
                    </details>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
