import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Clock, Download, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AdvisorState } from '../types.ts';
import { fmtCents, fmtPct, fmtTimeWithSec } from '../utils/format.ts';

interface ReadinessViewProps {
  state: AdvisorState;
}

export function ReadinessView({ state }: ReadinessViewProps) {
  const [showTape, setShowTape] = useState(false);
  const { readiness, config, activeAsset, assets } = state;
  const { checks, makerStats, overall, headline, summary, scorePct, passedCount, totalChecks } =
    readiness;
  const activeSnap = assets[activeAsset];
  const recentTrades = activeSnap?.recentTrades || [];

  const accent =
    overall === 'ready'
      ? 'var(--up)'
      : overall === 'caution'
        ? 'var(--warn)'
        : 'var(--gold)';

  const statusText = (s: 'pass' | 'warn' | 'fail') =>
    s === 'pass' ? 'Pass' : s === 'warn' ? 'Pending' : 'Not yet';

  const statusColor = (s: 'pass' | 'warn' | 'fail') =>
    s === 'pass' ? 'var(--up)' : s === 'warn' ? 'var(--warn)' : 'var(--down)';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display italic text-3xl sm:text-4xl font-semibold text-[var(--ink)] tracking-tight leading-none">
            Ready for real money?
          </h1>
          <p className="text-sm text-[var(--ink-muted)] mt-2 max-w-2xl">
            Check these 7 boxes in paper mode before letting the bot touch real cash.
          </p>
        </div>

        <a
          href="/api/export/cajetan_trader.py"
          download="cajetan_trader.py"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-[var(--gold)] text-[#14110c] hover:opacity-90 transition-opacity whitespace-nowrap focus-ring"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          Download bot script
        </a>
      </div>

      {/* Hero Verdict & Progress Ring */}
      <section className="surface-card rounded-2xl p-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
        <div className="md:col-span-3 flex justify-center">
          <div className="relative w-36 h-36 flex items-center justify-center">
            <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full -rotate-90" aria-hidden="true">
              <circle cx="50" cy="50" r="45" fill="none" stroke="var(--line)" strokeWidth="3.5" />
              <circle
                cx="50"
                cy="50"
                r="45"
                fill="none"
                stroke={accent}
                strokeWidth="4.5"
                strokeLinecap="round"
                pathLength={100}
                strokeDasharray={`${scorePct} 100`}
              />
            </svg>
            <div className="text-center">
              <div className="font-display italic text-4xl font-semibold leading-none" style={{ color: accent }}>
                {scorePct}%
              </div>
              <div className="text-[11px] font-mono-num text-[var(--ink-muted)] mt-1">
                {passedCount}/{totalChecks} passed
              </div>
            </div>
          </div>
        </div>

        <div className="md:col-span-9 space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-medium" style={{ color: accent }}>
            {overall === 'ready' ? (
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            ) : overall === 'caution' ? (
              <Clock className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {overall === 'ready'
                ? 'Ready for a small live test'
                : overall === 'caution'
                  ? 'Getting close'
                  : 'Keep testing on paper'}
            </span>
          </div>
          <h2 className="text-xl font-semibold text-[var(--ink)]">{headline}</h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed max-w-2xl">{summary}</p>
        </div>
      </section>

      {/* 7 Checkpoints */}
      <section className="surface-card rounded-2xl p-6">
        <h2 className="text-sm font-semibold text-[var(--ink)] mb-4">Go-live checklist</h2>
        <div className="divide-y divide-[var(--line)]">
          {checks.map((c) => (
            <div key={c.id} className="py-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-4 min-w-0">
                <div className="text-sm font-medium text-[var(--ink)]">{c.label}</div>
                <div className="text-xs text-[var(--ink-dim)] mt-0.5">{c.detail}</div>
              </div>
              <div className="md:col-span-4">
                <div className="h-2 rounded-full bg-[var(--surface-subtle)] border border-[var(--line)] overflow-hidden">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${Math.round(c.progress * 100)}%`,
                      backgroundColor: statusColor(c.status),
                    }}
                  />
                </div>
                <div className="flex justify-between text-[11px] font-mono-num text-[var(--ink-dim)] mt-1">
                  <span>Now: {c.current}</span>
                  <span>Goal: {c.target}</span>
                </div>
              </div>
              <div className="md:col-span-4 md:text-right">
                <span
                  className="text-xs font-semibold"
                  style={{ color: statusColor(c.status) }}
                >
                  {statusText(c.status)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2-col: Maker Fill Check & Local Bot Script */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <section className="surface-card rounded-2xl p-5 flex flex-col">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-[var(--ink)]">Realistic fill check</h2>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Limit paper bets only count if a real trade actually hits your price.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 py-3 border-y border-[var(--line)] font-mono-num">
            <div>
              <div className="text-[11px] font-sans text-[var(--ink-dim)]">Fill rate</div>
              <div className="text-lg font-semibold text-[var(--ink)] mt-0.5">
                {makerStats.fillRate !== null ? fmtPct(makerStats.fillRate, 0) : '—'}
              </div>
              <div className="text-[11px] text-[var(--ink-dim)]">
                {makerStats.filledCount} filled / {makerStats.expiredCount} missed
              </div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-[var(--ink-dim)]">Waiting now</div>
              <div className="text-lg font-semibold text-[var(--warn)] mt-0.5">
                {makerStats.restingCount}
              </div>
              <div className="text-[11px] text-[var(--ink-dim)]">open limits</div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-[var(--ink-dim)]">15s drift</div>
              <div className="text-lg font-semibold text-[var(--ink)] mt-0.5">
                {makerStats.avgAdverseSelectionBps !== null
                  ? `${makerStats.avgAdverseSelectionBps >= 0 ? '+' : ''}${makerStats.avgAdverseSelectionBps.toFixed(1)}bp`
                  : '—'}
              </div>
              <div className="text-[11px] text-[var(--ink-dim)]">after fill</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowTape((v) => !v)}
            className="mt-3 flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors focus-ring rounded"
          >
            <span>Show live {activeAsset} trades</span>
            {showTape ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {showTape && (
            <div className="mt-2.5">
              {recentTrades.length === 0 ? (
                <p className="text-xs text-[var(--ink-muted)] py-3">
                  Waiting for live trades on {activeAsset}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-[var(--ink-dim)] border-b border-[var(--line)]">
                        <th className="py-1.5 text-left font-medium">Time</th>
                        <th className="py-1.5 text-right font-medium">Up price</th>
                        <th className="py-1.5 text-right font-medium">Down price</th>
                        <th className="py-1.5 text-right font-medium">Size</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--line)] font-mono-num">
                      {recentTrades.slice(0, 6).map((t) => (
                        <tr key={t.id}>
                          <td className="py-1.5 text-[var(--ink-muted)]">{fmtTimeWithSec(t.time)}</td>
                          <td className="py-1.5 text-right text-[var(--up)]">{fmtCents(t.yesPrice, 0)}</td>
                          <td className="py-1.5 text-right text-[var(--down)]">{fmtCents(t.noPrice, 0)}</td>
                          <td className="py-1.5 text-right text-[var(--ink)]">
                            {Math.round(t.count).toLocaleString('en-US')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="surface-card rounded-2xl p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink)]">
              Local bot script (cajetan_trader.py)
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-1 leading-relaxed">
              Run this safely on your own computer with your current risk settings built in. Your API keys never touch this web app.
            </p>

            <div className="mt-4 divide-y divide-[var(--line)] text-xs">
              {[
                ['Default execution mode', 'DRY_RUN = True (explicit opt-in required)'],
                ['Credential storage', 'Environment variables only (RSA-PSS signing)'],
                ['Duplicate order protection', 'UUID idempotent client_order_id per order'],
                ['Exported risk limits', `${fmtPct(config.maxStake, 1)}/trade · ${fmtPct(config.maxTotalExposure, 1)} total · −${fmtPct(config.dailyStop, 1)} daily stop`],
                ['Entry discipline', `${fmtCents(config.minEdge, 1)} min edge · ${config.confirmSeconds}s persist · ${config.orderMode}`],
              ].map(([k, v]) => (
                <div key={k} className="py-2.5 flex items-center justify-between gap-3">
                  <span className="text-[var(--ink-muted)] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--up)] shrink-0" aria-hidden="true" />
                    {k}
                  </span>
                  <span className="font-mono-num text-[var(--ink)] text-right">{v}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 pt-4 hairline-t flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] text-[var(--ink-dim)]">
              Requires Python 3.10+ & cryptography package for live mode.
            </span>
            <a
              href="/api/export/cajetan_trader.py"
              download="cajetan_trader.py"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--surface-subtle)] border border-[var(--gold)]/60 text-[var(--gold)] hover:bg-[var(--gold-soft)] transition-colors whitespace-nowrap focus-ring"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export Python scaffold
            </a>
          </div>
        </section>
      </div>
    </div>
  );
}
