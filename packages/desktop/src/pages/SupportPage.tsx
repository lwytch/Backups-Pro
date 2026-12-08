import React from 'react';
import { Coffee, ExternalLink, HeartHandshake, Lock, ShieldCheck } from 'lucide-react';

export const SupportPage: React.FC<{
  onToast?: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ onToast }) => {
  const openBuyMeACoffee = async () => {
    try {
      if (window.backupsPro?.openExternal) {
        await window.backupsPro.openExternal('buyMeACoffee');
      } else {
        window.open('https://buymeacoffee.com/lwytch', '_blank', 'noopener,noreferrer');
      }
      onToast?.('Opening Buy Me a Coffee', 'Opened https://buymeacoffee.com/lwytch in your default browser.', 'info');
    } catch (err) {
      onToast?.('Could Not Open Link', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
          <Coffee className="h-5 w-5 text-bb-info" />
          Support Project
        </h1>
        <p className="text-xs text-slate-400">
          Backups Pro is free, privacy-first, and open source — support ongoing cross-platform development on Windows and Linux.
        </p>
      </div>

      {/* Buy Me a Coffee Support Card */}
      <section className="bb-card p-5">
        <div className="flex items-start gap-3.5">
          <div
            className="h-9 w-9 rounded-lg bb-elevated flex items-center justify-center shrink-0 mt-0.5"
            aria-hidden="true"
          >
            <Coffee className="h-[18px] w-[18px] text-bb-info" />
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Support Backups Pro</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Built and maintained independently by Liam Wytcherley (lwytch)
            </p>

            <blockquote className="mt-2.5 border-l-2 border-sky-500 pl-3 py-0.5 text-xs text-slate-300 leading-relaxed">
              Backups Pro is completely free, privacy-first, and open source with no ads, tracking, or paywalls. If it
              makes your day-to-day workflow easier and you&apos;d like to support ongoing updates, you can buy me a
              coffee below — thank you!
            </blockquote>

            <div className="mt-3.5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void openBuyMeACoffee()}
                title="Opens https://buymeacoffee.com/lwytch in your default browser"
                className="rounded-md bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-3.5 py-1.5 text-xs inline-flex items-center gap-1.5 shadow-lg shadow-sky-500/20 transition-colors cursor-pointer"
              >
                <Coffee className="h-3.5 w-3.5" />
                Buy Me a Coffee
              </button>
              <button
                type="button"
                onClick={() => void openBuyMeACoffee()}
                title="Opens https://buymeacoffee.com/lwytch in your default browser"
                className="text-xs font-mono text-bb-info underline hover:opacity-80 inline-flex items-center gap-1 transition-opacity cursor-pointer"
              >
                <span>buymeacoffee.com/lwytch</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Project Principles */}
      <section className="bb-card p-5 space-y-3">
        <div className="text-xs font-semibold text-slate-200 flex items-center gap-2">
          <HeartHandshake className="h-4 w-4 text-bb-info" />
          Open-Source &amp; Privacy Commitments
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="bb-elevated rounded-lg p-3 space-y-1">
            <div className="font-semibold text-bb-success flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>100% Free &amp; GPLv3</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              No subscriptions, no feature paywalls, and no proprietary lock-in. Every backup remains decryptable offline forever.
            </p>
          </div>
          <div className="bb-elevated rounded-lg p-3 space-y-1">
            <div className="font-semibold text-bb-info flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Zero Telemetry or Ads</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Backups Pro never tracks usage, phones home with analytics, or embeds cloud vendor SDKs or ad networks.
            </p>
          </div>
          <div className="bb-elevated rounded-lg p-3 space-y-1">
            <div className="font-semibold text-bb-accent flex items-center gap-1.5">
              <Coffee className="h-3.5 w-3.5 shrink-0" />
              <span>Independent Maintenance</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Optional coffees directly help fund ongoing Windows &amp; Linux testing, security hardening, and feature updates.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
