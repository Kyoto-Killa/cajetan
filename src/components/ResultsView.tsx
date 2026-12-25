import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { AdvisorState, CallRecord } from '../types.ts';
import {
  fmtCents,
  fmtPct,
  fmtSignedPct,
  fmtSignedUsd,
  fmtTimeWithSec,
} from '../utils/format.ts';

interface ResultsViewProps {
  state: AdvisorState;
  onCleared: () => Promise<void>;
}

export function ResultsView({ state, onCleared }: ResultsViewProps) {
  const { record, readiness, recentCalls, config, mlByAsset } = state;
  const { checks, makerStats, overall, headline, summary, scorePct, passedCount, totalChecks } =
    readiness;

  const [filter, setFilter] = useState<'all' | 'open' | 'won' | 'lost'>('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const filtered = recentCalls.filter((c: CallRecord) => {
    if (filter === 'open') return !c.result;
    if (filter === 'won') return c.result && c.result === (c.side === 'Up' ? 'yes' : 'no');
    if (filter === 'lost') return c.result && c.result !== (c.side === 'Up' ? 'yes' : 'no');
    return true;
  });

  const accent =
    overall === 'ready'
      ? 'var(--up)'
      : overall === 'caution'
        ? 'var(--warn)'
        : 'var(--gold)';

  const statusColor = (s: 'pass' | 'warn' | 'fail') =>
    s === 'pass' ? 'var(--up)' : s === 'warn' ? 'var(--warn)' : 'var(--down)';

  const statusText = (s: 'pass' | 'warn' | 'fail') =>
    s === 'pass' ? 'Pass' : s === 'warn' ? 'Pending' : 'Not yet';

  async function handleClear() {
    setClearing(true);
    try {
      await fetch('/api/calls', { method: 'DELETE' });
      setConfirmClear(false);
      await onCleared();
    } finally {
      setClearing(false);
    }
  }

  const activeLRUpdates = mlByAsset[config.activeAsset]?.onlineLR?.updates ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display italic text-3xl sm:text-4xl font-semibold text-[var(--ink)] tracking-tight leading-none">
            Paper results & readiness
          </h1>
          <p className="text-sm text-[var(--ink-muted)] mt-2 max-w-xl">
            Track real-fill paper performance and confirm all 7 checks pass before running the bot with real money.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/api/export/calls.csv"
            download="cajetan_calls.csv"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)] hover:border-[var(--line-strong)] whitespace-nowrap focus-ring"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export CSV
          </a>
          <a
            href="/api/export/cajetan_trader.py"
            download="cajetan_trader.py"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--gold)] text-[#14110c] hover:opacity-90 whitespace-nowrap focus-ring"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download bot
          </a>
        </div>
      </div>

      {/* 4 Clean Performance KPIs */}
      <div className="surface-card rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--line)]">
        <div className="p-5">
          <div className="text-xs text-[var(--ink-muted)]">Paper profit</div>
          <div
            className={`text-2xl font-semibold font-mono-num mt-1 ${
              record.n === 0
                ? 'text-[var(--ink)]'
                : record.pnlUsd >= 0
                  ? 'text-[var(--up)]'
                  : 'text-[var(--down)]'
            }`}
          >
            {record.n > 0 ? fmtSignedUsd(record.pnlUsd) : '$0.00'}
          </div>
          <div className="text-[11px] text-[var(--ink-dim)] mt-0.5 font-mono-num">
            {record.n > 0 ? fmtSignedPct(record.pnlPct, 1) : 'No settled bets yet'}
          </div>
        </div>
        <div className="p-5 border-l border-[var(--line)] lg:border-l-0">
          <div className="text-xs text-[var(--ink-muted)]">Win rate</div>
          <div className="text-2xl font-semibold font-mono-num text-[var(--ink)] mt-1">
            {record.n > 0 ? fmtPct(record.won, 0) : '—'}
          </div>
          <div className="text-[11px] text-[var(--ink-dim)] mt-0.5 font-mono-num">
            {record.n} finished · {record.openCount} open
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[var(--ink-muted)]">Realistic fill rate</div>
          <div className="text-2xl font-semibold font-mono-num text-[var(--ink)] mt-1">
            {makerStats.fillRate !== null ? fmtPct(makerStats.fillRate, 0) : '—'}
          </div>
          <div className="text-[11px] text-[var(--ink-dim)] mt-0.5 font-mono-num">
            {makerStats.filledCount} filled / {makerStats.expiredCount} missed
          </div>
        </div>
        <div className="p-5 border-l border-[var(--line)] lg:border-l-0">
          <div className="text-xs text-[var(--ink-muted)]">Live bot readiness</div>
          <div className="text-2xl font-semibold font-mono-num mt-1" style={{ color: accent }}>
            {passedCount}/{totalChecks}
          </div>
          <div className="text-[11px] text-[var(--ink-dim)] mt-0.5">
            {overall === 'ready' ? 'Ready to test live' : 'Keep paper trading'}
          </div>
        </div>
      </div>

      {/* Go-Live Readiness + Bot Script Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              {overall === 'ready' ? (
                <ShieldCheck className="w-4 h-4 text-[var(--up)]" aria-hidden="true" />
              ) : overall === 'caution' ? (
                <Clock className="w-4 h-4 text-[var(--warn)]" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-[var(--gold)]" aria-hidden="true" />
              )}
              <h2 className="text-sm font-semibold text-[var(--ink)]">{headline}</h2>
            </div>
            <span className="text-xs font-mono-num font-semibold" style={{ color: accent }}>
              {scorePct}%
            </span>
          </div>
          <p className="text-xs text-[var(--ink-muted)] mb-4 leading-relaxed">{summary}</p>

          <div className="divide-y divide-[var(--line)]">
            {checks.map((c) => (
              <div key={c.id} className="py-3 grid grid-cols-12 gap-3 items-center text-xs">
                <div className="col-span-5 min-w-0">
                  <div className="font-medium text-[var(--ink)] truncate">{c.label}</div>
                </div>
                <div className="col-span-4">
                  <div className="h-1.5 rounded-full bg-[var(--surface-subtle)] border border-[var(--line)] overflow-hidden">
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.round(c.progress * 100)}%`,
                        backgroundColor: statusColor(c.status),
                      }}
                    />
                  </div>
                  <div className="text-[10px] font-mono-num text-[var(--ink-dim)] mt-1">
                    {c.current} / {c.target}
                  </div>
                </div>
                <div
                  className="col-span-3 text-right font-semibold"
                  style={{ color: statusColor(c.status) }}
                >
                  {statusText(c.status)}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-5 surface-card rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink)]">
              Local bot script (cajetan_trader.py)
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-1 leading-relaxed">
              Pre-loaded with your current risk rules and trained Online LR weights. Defaults strictly to dry-run paper mode.
            </p>
          </div>

          <div className="divide-y divide-[var(--line)] text-xs">
            {[
              ['Default mode', 'DRY_RUN = True'],
              ['Keys storage', 'Local env vars only'],
              ['Order lock', '45s hold · 5¢ requote'],
              ['Trained weights', `${activeLRUpdates} LR updates (${config.activeAsset})`],
              ['Risk limits', `${fmtPct(config.maxStake, 1)}/bet · −${fmtPct(config.dailyStop, 1)} stop`],
            ].map(([k, v]) => (
              <div key={k} className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--up)] shrink-0" aria-hidden="true" />
                  {k}
                </span>
                <span className="font-mono-num text-[var(--ink)]">{v}</span>
              </div>
            ))}
          </div>

          <a
            href="/api/export/cajetan_trader.py"
            download="cajetan_trader.py"
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg text-xs font-semibold border border-[var(--gold)]/60 bg-[var(--surface-subtle)] text-[var(--gold)] hover:bg-[var(--gold-soft)] transition-colors focus-ring"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download cajetan_trader.py
          </a>
        </section>
      </div>

      {/* Paper Bets Ledger */}
      <section className="surface-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-[var(--ink)]">Paper bet history</h2>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]">
              {(['all', 'open', 'won', 'lost'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors focus-ring ${
                    filter === f
                      ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)] border border-transparent'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {recentCalls.length > 0 && (
            <div className="flex items-center gap-2">
              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--down)] border border-[var(--line)] hover:border-[var(--down)]/40 transition-colors focus-ring"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Clear
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={() => void handleClear()}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--down)] text-white focus-ring"
                  >
                    {clearing ? 'Clearing…' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-3 py-1.5 rounded-lg text-xs border border-[var(--line)] text-[var(--ink-muted)] focus-ring"
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--ink-muted)]">
            No paper bets yet. Log one from the Trade tab to start tracking fills and training results.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--ink-dim)] border-b border-[var(--line)]">
                  <th className="py-2 text-left font-medium">Time</th>
                  <th className="py-2 text-left font-medium">Coin</th>
                  <th className="py-2 text-left font-medium">Pick</th>
                  <th className="py-2 text-right font-medium">Price</th>
                  <th className="py-2 text-right font-medium">Stake</th>
                  <th className="py-2 text-right font-medium">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)] font-mono-num">
                {filtered.map((c, idx) => {
                  const won = c.result
                    ? c.result === (c.side === 'Up' ? 'yes' : 'no')
                    : null;
                  const pnlPct =
                    won === null ? 0 : won ? c.stake * ((1 - c.cost) / c.cost) : -c.stake;
                  return (
                    <tr
                      key={`${c.ticker}-${c.time}-${idx}`}
                      className="hover:bg-[var(--surface-subtle)]/60"
                    >
                      <td className="py-2.5 text-[var(--ink-muted)] whitespace-nowrap">
                        {fmtTimeWithSec(c.time)}
                      </td>
                      <td className="py-2.5 text-[var(--ink)]">{c.asset}</td>
                      <td
                        className={`py-2.5 font-semibold ${
                          c.side === 'Up' ? 'text-[var(--up)]' : 'text-[var(--down)]'
                        }`}
                      >
                        {c.side}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink)]">
                        {fmtCents(c.limitPrice ?? c.cost, 0)}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink-muted)]">
                        {fmtPct(c.stake, 1)}
                      </td>
                      <td className="py-2.5 text-right font-semibold whitespace-nowrap">
                        {c.fillStatus === 'expired' ? (
                          <span className="text-[var(--ink-dim)]">Unfilled</span>
                        ) : won === null ? (
                          <span className="text-[var(--warn)]">
                            {c.fillStatus === 'resting' ? 'Waiting' : 'Open'}
                          </span>
                        ) : (
                          <span className={won ? 'text-[var(--up)]' : 'text-[var(--down)]'}>
                            {won ? 'Won' : 'Lost'} ({fmtSignedUsd(pnlPct * config.bankroll)})
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
