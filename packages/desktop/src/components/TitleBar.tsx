import React from 'react';
import { Activity, Command, Moon, Sun, Terminal } from 'lucide-react';
import type { LiveRunState } from '@backups-pro/core';
import { BackupsProLogo } from './BrandLogos';
import type { WindowChromeState } from '../types/bridge';

interface TitleBarProps {
  activeTabLabel: string;
  liveState?: LiveRunState;
  theme: 'dark' | 'light';
  windowState: WindowChromeState;
  hasWindowControls: boolean;
  onOpenLogs: () => void;
  onOpenPalette: () => void;
  onToggleTheme: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  activeTabLabel,
  liveState,
  theme,
  windowState,
  hasWindowControls,
  onOpenLogs,
  onOpenPalette,
  onToggleTheme,
  onMinimize,
  onToggleMaximize,
  onClose,
}) => {
  const isExpanded = windowState.isMaximized || windowState.isFullScreen;

  return (
    <header
      className={`bb-titlebar-drag h-11 border-b border-slate-800/80 ${
        hasWindowControls ? 'pl-3.5 pr-0' : 'px-4'
      } flex items-center justify-between gap-3 shrink-0 bg-bb-surface select-none`}
    >
      {/* Left Brand + Active Section (Draggable) */}
      <div
        className={`flex items-center gap-2.5 min-w-0 transition-opacity ${
          windowState.isFocused ? 'opacity-100' : 'opacity-70'
        }`}
      >
        <BackupsProLogo className="h-6 w-6 shrink-0" />
        <span className="font-semibold tracking-tight text-sm whitespace-nowrap">Backups Pro</span>
        <span className="text-slate-600 text-xs hidden sm:inline" aria-hidden="true">
          /
        </span>
        <span className="text-xs font-medium text-slate-400 truncate hidden sm:inline">
          {activeTabLabel}
        </span>
      </div>

      {/* Right App Actions + Native-Style Window Controls */}
      <div className="flex items-center h-full min-w-0">
        <div className="bb-titlebar-no-drag flex items-center gap-2 min-w-0">
          {liveState?.active && (
            <button
              type="button"
              onClick={onOpenLogs}
              className="rounded-md border border-sky-500/45 bg-sky-500/15 hover:bg-sky-500/25 px-2.5 py-1 text-[11px] font-mono text-bb-info flex items-center gap-1.5 max-w-sm truncate transition-colors"
              title="Open live log drawer to trace this running job"
            >
              <Activity className="h-3.5 w-3.5 text-bb-info animate-pulse shrink-0" />
              <span className="truncate">
                {liveState.trigger === 'scheduled-os' ? 'Scheduled' : 'Running'} · {liveState.stage}: {liveState.message}
              </span>
              <Terminal className="h-3 w-3 text-bb-info shrink-0" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenPalette}
            className="rounded-md border border-slate-800 bg-slate-900/70 hover:border-slate-700 px-2.5 py-1 text-xs font-mono text-slate-400 hover:text-slate-200 flex items-center gap-2 transition-colors shrink-0"
            title="Open Command Palette (Ctrl+K)"
          >
            <Command className="h-3 w-3 text-bb-info" />
            <span className="hidden md:inline">Command Palette</span>
            <kbd className="text-[10px] text-slate-500">Ctrl+K</kbd>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="rounded-md border border-slate-800 p-1.5 text-slate-400 hover:text-bb-info hover:border-slate-700 transition-colors shrink-0"
            aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`}
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`}
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>

        {hasWindowControls && (
          <>
            <div className="h-5 w-px bg-slate-800/80 ml-2.5 mr-0.5 shrink-0" aria-hidden="true" />
            <div className="bb-titlebar-no-drag flex items-center h-full shrink-0" role="group" aria-label="Window controls">
              <button
                type="button"
                onClick={onMinimize}
                className="h-full w-11 inline-flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-sky-500 transition-colors"
                aria-label="Minimize window"
                title="Minimize"
              >
                <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" aria-hidden="true">
                  <path d="M1 5.5h8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                </svg>
              </button>
              <button
                type="button"
                onClick={onToggleMaximize}
                className="h-full w-11 inline-flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-sky-500 transition-colors"
                aria-label={isExpanded ? 'Restore window' : 'Maximize window'}
                title={isExpanded ? 'Restore Down' : 'Maximize'}
              >
                {isExpanded ? (
                  <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" aria-hidden="true">
                    <path
                      d="M3 3V1.5h5.5V7H7"
                      stroke="currentColor"
                      strokeWidth="1.15"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <rect
                      x="1.5"
                      y="3"
                      width="5.5"
                      height="5.5"
                      rx="0.5"
                      stroke="currentColor"
                      strokeWidth="1.15"
                    />
                  </svg>
                ) : (
                  <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" aria-hidden="true">
                    <rect
                      x="1.5"
                      y="1.5"
                      width="7"
                      height="7"
                      rx="0.6"
                      stroke="currentColor"
                      strokeWidth="1.15"
                    />
                  </svg>
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="h-full w-11 inline-flex items-center justify-center text-slate-400 hover:bg-rose-600 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-rose-500 transition-colors"
                aria-label="Close to tray"
                title="Close to tray (keeps background monitoring active)"
              >
                <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" aria-hidden="true">
                  <path
                    d="M1.75 1.75l6.5 6.5M8.25 1.75l-6.5 6.5"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
};
