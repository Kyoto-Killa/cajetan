import { useEffect, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import type { AdvisorState, CallRecord, SnapshotRow } from '../types.ts';
import {
  fmtCents,
  fmtPct,
  fmtSignedCents,
  fmtSignedPct,
  fmtSignedUsd,
  fmtTimeWithSec,
  fmtUsd,
} from '../utils/format.ts';

interface JournalViewProps {
  state: AdvisorState;
  onCleared: () => Promise<void>;
}

export function JournalView({ state, onCleared }: JournalViewProps) {
  const [subView, setSubView] = useState<'calls' | 'snapshots'>('calls');
  const [filter, setFilter] = useState<'all' | 'open' | 'won' | 'lost'>('all');
  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const { record, recentCalls, config } = state;

  useEffect(() => {
    if (subView !== 'snapshots') return;
    let active = true;
    void fetch('/api/snapshots')
      .then((r) => r.json())
      .then((d: { snapshots?: SnapshotRow[] }) => {
        if (active && d.snapshots) setSnapshots(d.snapshots);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [subView, state.snapshotCount]);

  const filteredCalls = recentCalls.filter((c: CallRecord) => {
    if (filter === 'open') return !c.result;
    if (filter === 'won') return c.result && c.result === (c.side === 'Up' ? 'yes' : 'no');
    if (filter === 'lost') return c.result && c.result !== (c.side === 'Up' ? 'yes' : 'no');
    return true;
  });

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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[var(--ink)] tracking-tight">
            Paper journal & calibration
          </h1>
          <p className="text-sm text-[var(--ink-muted)] mt-0.5">
            {state.statsSummary}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/export/calls.csv"
            download="cajetan_calls.csv"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)] hover:border-[var(--line-strong)] whitespace-nowrap focus-ring"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Calls CSV
          </a>
          <a
            href="/api/export/snapshots.csv"
            download="cajetan_snapshots.csv"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)] hover:border-[var(--line-strong)] whitespace-nowrap focus-ring"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Snapshots CSV
          </a>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="surface-card rounded-2xl grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[var(--line)]">
        <div className="p-4">
          <div className="text-xs text-[var(--ink-muted)]">Settled / Open</div>
          <div className="text-xl font-semibold font-mono-num text-[var(--ink)] mt-1">
            {record.n} / {record.openCount}
          </div>
        </div>
        <div className="p-4 border-l border-[var(--line)] lg:border-l-0">
          <div className="text-xs text-[var(--ink-muted)]">Actual vs predicted</div>
          <div className="text-xl font-semibold font-mono-num text-[var(--ink)] mt-1">
            {record.n > 0 ? `${fmtPct(record.won, 0)} / ${fmtPct(record.said, 0)}` : '—'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[var(--ink-muted)]">Cumulative paper P&L</div>
          <div
            className={`text-xl font-semibold font-mono-num mt-1 ${
              record.n === 0
                ? 'text-[var(--ink)]'
                : record.pnlPct >= 0
                  ? 'text-[var(--up)]'
                  : 'text-[var(--down)]'
            }`}
          >
            {record.n > 0 ? fmtSignedPct(record.pnlPct, 1) : '—'}
          </div>
        </div>
        <div className="p-4 border-l border-[var(--line)] lg:border-l-0">
          <div className="text-xs text-[var(--ink-muted)]">Profit factor</div>
          <div className="text-xl font-semibold font-mono-num text-[var(--ink)] mt-1">
            {record.profitFactor !== null ? record.profitFactor.toFixed(2) : '—'}
          </div>
        </div>
        <div className="p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-[var(--ink-muted)]">Brier / Log Loss</div>
          <div className="text-lg font-semibold font-mono-num text-[var(--ink)] mt-1">
            {record.brierScore !== null ? record.brierScore.toFixed(3) : '—'} /{' '}
            {record.logLoss !== null ? record.logLoss.toFixed(3) : '—'}
          </div>
          <div className="text-[11px] text-[var(--ink-dim)] mt-0.5">
            {record.platt.active
              ? `Platt α=${record.platt.alpha}, β=${record.platt.beta}`
              : `Calibrates at ${record.platt.minSamples} settled`}
          </div>
        </div>
      </div>

      {/* Calibration Buckets */}
      <section className="surface-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink)]">Calibration reliability</h2>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Compares Cajetan&apos;s predicted win probability against actual settled outcomes.
            </p>
          </div>
          <span className="text-xs text-[var(--ink-dim)] font-mono-num">
            {state.snapshotCount.toLocaleString('en-US')} market snapshots logged
          </span>
        </div>

        <div className="grid grid-cols-5 gap-3">
          {record.calibration.map((b) => (
            <div key={b.label} className="space-y-2">
              <div className="h-24 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)] relative overflow-hidden flex items-end justify-center gap-1 p-1.5">
                <div
                  className="w-3 rounded-sm opacity-45"
                  style={{
                    height: `${Math.round(b.avgPredicted * 100)}%`,
                    backgroundColor: 'var(--gold)',
                  }}
                  title={`Predicted ${fmtPct(b.avgPredicted, 0)}`}
                />
                <div
                  className="w-3 rounded-sm"
                  style={{
                    height: b.count > 0 ? `${Math.round(b.actualWinRate * 100)}%` : '0%',
                    backgroundColor: 'var(--up)',
                  }}
                  title={`Actual ${fmtPct(b.actualWinRate, 0)}`}
                />
              </div>
              <div className="text-center">
                <div className="text-xs font-mono-num text-[var(--ink)]">{b.label}</div>
                <div className="text-[11px] font-mono-num text-[var(--ink-dim)]">
                  {b.count > 0 ? `${fmtPct(b.actualWinRate, 0)} (n=${b.count})` : 'n=0'}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Ledger Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]">
            {(['calls', 'snapshots'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setSubView(v)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap focus-ring ${
                  subView === v
                    ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)] border border-transparent'
                }`}
              >
                {v === 'calls' ? `Calls (${recentCalls.length})` : `Snapshots (${state.snapshotCount})`}
              </button>
            ))}
          </div>

          {subView === 'calls' && (
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]">
              {(['all', 'open', 'won', 'lost'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap focus-ring ${
                    filter === f
                      ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)] border border-transparent'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          )}
        </div>

        {subView === 'calls' && recentCalls.length > 0 && (
          <div className="flex items-center gap-2">
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--down)] border border-[var(--line)] hover:border-[var(--down)]/40 transition-colors whitespace-nowrap focus-ring"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Clear journal
              </button>
            ) : (
              <>
                <span className="text-xs text-[var(--down)]">Clear all calls?</span>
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
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--line)] text-[var(--ink-muted)] focus-ring"
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Table */}
      <section className="surface-card rounded-2xl p-5">
        {subView === 'calls' ? (
          filteredCalls.length === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--ink-muted)]">
              No calls match this filter yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--ink-dim)] border-b border-[var(--line)]">
                    <th className="py-2 text-left font-medium">Time</th>
                    <th className="py-2 text-left font-medium">Contract</th>
                    <th className="py-2 text-left font-medium">Side</th>
                    <th className="py-2 text-left font-medium">Mode</th>
                    <th className="py-2 text-right font-medium">Pred</th>
                    <th className="py-2 text-right font-medium">Cost</th>
                    <th className="py-2 text-right font-medium">Edge</th>
                    <th className="py-2 text-right font-medium">Stake</th>
                    <th className="py-2 text-right font-medium">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)] font-mono-num">
                  {filteredCalls.map((c, idx) => {
                    const won = c.result
                      ? c.result === (c.side === 'Up' ? 'yes' : 'no')
                      : null;
                    const pnlPct =
                      won === null ? 0 : won ? c.stake * ((1 - c.cost) / c.cost) : -c.stake;
                    return (
                      <tr key={`${c.ticker}-${c.time}-${idx}`} className="hover:bg-[var(--surface-subtle)]/60">
                        <td className="py-2.5 text-[var(--ink-muted)] whitespace-nowrap">
                          {fmtTimeWithSec(c.time)}
                        </td>
                        <td className="py-2.5 text-[var(--ink)] whitespace-nowrap">{c.ticker}</td>
                        <td
                          className={`py-2.5 font-semibold ${
                            c.side === 'Up' ? 'text-[var(--up)]' : 'text-[var(--down)]'
                          }`}
                        >
                          {c.side}
                        </td>
                        <td className="py-2.5 text-[var(--ink-muted)] font-sans capitalize">
                          {c.orderMode || 'taker'} · {c.modelMode || 'optimized'}
                        </td>
                        <td className="py-2.5 text-right text-[var(--ink)]">{fmtPct(c.chance, 0)}</td>
                        <td className="py-2.5 text-right text-[var(--ink)]">{fmtCents(c.cost, 1)}</td>
                        <td className="py-2.5 text-right text-[var(--ink)]">
                          {fmtSignedCents(c.edge ?? c.chance - c.cost, 1)}
                        </td>
                        <td className="py-2.5 text-right text-[var(--ink-muted)]">
                          {fmtPct(c.stake, 1)}
                        </td>
                        <td className="py-2.5 text-right font-semibold whitespace-nowrap">
                          {c.fillStatus === 'expired' ? (
                            <span className="text-[var(--ink-dim)]">Unfilled</span>
                          ) : won === null ? (
                            <span className="text-[var(--warn)]">
                              {c.fillStatus === 'resting' ? 'Resting' : 'Open'}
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
          )
        ) : snapshots.length === 0 ? (
          <div className="py-12 text-center text-sm text-[var(--ink-muted)]">
            Snapshots are written every 10 seconds while markets are active.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--ink-dim)] border-b border-[var(--line)]">
                  <th className="py-2 text-left font-medium">Time</th>
                  <th className="py-2 text-left font-medium">Asset</th>
                  <th className="py-2 text-right font-medium">Min left</th>
                  <th className="py-2 text-right font-medium">Price</th>
                  <th className="py-2 text-right font-medium">Ref</th>
                  <th className="py-2 text-right font-medium">YES ask</th>
                  <th className="py-2 text-right font-medium">NO ask</th>
                  <th className="py-2 text-right font-medium">Base</th>
                  <th className="py-2 text-right font-medium">Opt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)] font-mono-num">
                {snapshots.slice(0, 60).map((s, idx) => (
                  <tr key={`${s.ticker}-${s.time}-${idx}`} className="hover:bg-[var(--surface-subtle)]/60">
                    <td className="py-2 text-[var(--ink-muted)] whitespace-nowrap">
                      {fmtTimeWithSec(s.time)}
                    </td>
                    <td className="py-2 text-[var(--ink)]">{s.asset}</td>
                    <td className="py-2 text-right text-[var(--ink-muted)]">
                      {s.minutesLeft.toFixed(1)}
                    </td>
                    <td className="py-2 text-right text-[var(--ink)]">{fmtUsd(s.price)}</td>
                    <td className="py-2 text-right text-[var(--ink-muted)]">{fmtUsd(s.ref)}</td>
                    <td className="py-2 text-right text-[var(--ink)]">{fmtCents(s.yesAsk, 0)}</td>
                    <td className="py-2 text-right text-[var(--ink)]">{fmtCents(s.noAsk, 0)}</td>
                    <td className="py-2 text-right text-[var(--ink-muted)]">
                      {fmtPct(s.modelUp, 0)}
                    </td>
                    <td className="py-2 text-right text-[var(--ink)]">
                      {fmtPct(s.optimizedUp, 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
