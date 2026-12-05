import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { UiToast } from '../types/bridge';

export const ToastContainer: React.FC<{
  toasts: UiToast[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-12 right-4 z-50 flex w-96 flex-col gap-2">
      {toasts.map((t) => {
        const icon =
          t.severity === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-bb-success shrink-0 mt-0.5" />
          ) : t.severity === 'warning' ? (
            <AlertTriangle className="h-4 w-4 text-bb-warning shrink-0 mt-0.5" />
          ) : t.severity === 'error' ? (
            <XCircle className="h-4 w-4 text-bb-danger shrink-0 mt-0.5" />
          ) : (
            <Info className="h-4 w-4 text-bb-info shrink-0 mt-0.5" />
          );

        const border =
          t.severity === 'success'
            ? 'border-emerald-500/40'
            : t.severity === 'warning'
              ? 'border-amber-500/40'
              : t.severity === 'error'
                ? 'border-rose-500/40'
                : 'border-sky-500/40';

        return (
          <div
            key={t.id}
            className={`bb-card ${border} shadow-2xl shadow-black/50 p-3 flex items-start gap-2.5 backdrop-blur`}
          >
            {icon}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold tracking-tight">{t.title}</div>
              <div className="text-[11px] text-slate-400 mt-0.5 break-words">{t.body}</div>
            </div>
            <button
              onClick={() => onDismiss(t.id)}
              className="text-slate-500 hover:text-slate-200 p-0.5 rounded"
              aria-label="Dismiss toast"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
