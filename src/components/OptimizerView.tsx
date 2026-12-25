import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  AdvisorConfig,
  AssetSymbol,
  BacktestResponse,
  BacktestStrategyResult,
  OrderMode,
} from '../types.ts';
import {
  fmtCents,
  fmtPct,
  fmtSignedCents,
  fmtSignedPct,
  fmtSignedUsd,
  fmtTime,
  fmtUsd,
} from '../utils/format.ts';

interface OptimizerViewProps {
  config: AdvisorConfig;
  onApplyConfig: (patch: Partial<AdvisorConfig>) => Promise<void>;
}

function EquityChart({
  baseline,
  optimized,
  best,
}: {
  baseline: BacktestStrategyResult;
  optimized: BacktestStrategyResult;
  best: BacktestStrategyResult;
}) {
  const series = [
    { name: 'Top config', color: 'var(--gold)', data: best.equityCurve },
    { name: 'Optimized', color: 'var(--up)', data: optimized.equityCurve },
    { name: 'Baseline', color: 'var(--ink-dim)', data: baseline.equityCurve },
  ];

  const allVals = series.flatMap((s) => s.data.map((d) => d.equity));
  const loRaw = Math.min(...allVals);
  const hiRaw = Math.max(...allVals);
  const span = Math.max(hiRaw - loRaw, 10);
  const lo = loRaw - span * 0.12;
  const hi = hiRaw + span * 0.12;

  const W = 820;
  const H = 260;
  const padL = 62;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxLen = Math.max(baseline.equityCurve.length, 2);

  const toX = (i: number) => padL + (i / (maxLen - 1)) * plotW;
  const toY = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * plotH;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Simulated equity curve comparison">
      {[0, 1, 2, 3].map((i) => {
        const val = lo + ((hi - lo) * i) / 3;
        const y = toY(val);
        return (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--line)" strokeWidth={1} />
            <text
              x={padL - 8}
              y={y + 4}
              textAnchor="end"
              fill="var(--ink-dim)"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {fmtUsd(val, 0)}
            </text>
          </g>
        );
      })}

      {series.map((s) => {
        const pts = s.data.map((d, i) => `${toX(i).toFixed(1)},${toY(d.equity).toFixed(1)}`).join(' ');
        return (
          <polyline
            key={s.name}
            points={pts}
            fill="none"
            stroke={s.color}
            strokeWidth={s.name === 'Top config' ? 2.4 : s.name === 'Optimized' ? 1.9 : 1.5}
            strokeDasharray={s.name === 'Baseline' ? '4 4' : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        );
      })}

      {baseline.equityCurve.map((pt, i) => {
        const every = Math.max(1, Math.floor(baseline.equityCurve.length / 6));
        if (i !== 0 && i !== baseline.equityCurve.length - 1 && i % every !== 0) return null;
        return (
          <text
            key={i}
            x={toX(i)}
            y={H - 8}
            textAnchor="middle"
            fill="var(--ink-dim)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            {pt.label}
          </text>
        );
      })}
    </svg>
  );
}

export function OptimizerView({ config, onApplyConfig }: OptimizerViewProps) {
  const [asset, setAsset] = useState<AssetSymbol>(config.activeAsset);
  const [entryMinute, setEntryMinute] = useState<number>(5);
  const [assumedSpread, setAssumedSpread] = useState<number>(0.02);
  const [orderMode, setOrderMode] = useState<OrderMode>(config.orderMode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResponse | null>(null);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);

  async function runOptimization() {
    setLoading(true);
    setError(null);
    setAppliedMsg(null);
    try {
      const res = await fetch('/api/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset,
          bankroll: config.bankroll,
          assumedSpread,
          entryMinute,
          orderMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backtest failed');
      setResult(data as BacktestResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run optimizer');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void runOptimization();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function applyStrategy(strat: BacktestStrategyResult) {
    await onApplyConfig({
      modelMode: strat.modelMode,
      orderMode: strat.orderMode,
      minEdge: strat.minEdge,
      kellyFraction: strat.kellyFraction,
      modelWeight: strat.modelWeight,
    });
    setAppliedMsg(
      `Applied ${strat.modelMode} · ${strat.orderMode} · ${fmtCents(strat.minEdge, 1)} min edge · ${Math.round(strat.kellyFraction * 100)}% Kelly.`
    );
  }

  const best = result?.topConfigs[0] || null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[var(--ink)] tracking-tight">
            Strategy optimizer
          </h1>
          <p className="text-sm text-[var(--ink-muted)] mt-0.5">
            Walk-forward sweep over recent live 1-minute Coinbase candles comparing Baseline vs Optimized models.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void runOptimization()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-[var(--gold)] text-[#111] hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap focus-ring"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {loading ? 'Running replay…' : 'Run optimizer'}
        </button>
      </div>

      {/* Controls Bar */}
      <section className="surface-card rounded-2xl p-4 sm:p-5 grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="block text-xs text-[var(--ink-muted)] mb-1.5" htmlFor="opt-asset">
            Asset
          </label>
          <select
            id="opt-asset"
            value={asset}
            onChange={(e) => setAsset(e.target.value as AssetSymbol)}
            className="w-full px-3 py-2 rounded-lg text-sm bg-[var(--surface-subtle)] border border-[var(--line)] text-[var(--ink)] focus-ring"
          >
            <option value="BTC">Bitcoin (BTC-USD)</option>
            <option value="ETH">Ethereum (ETH-USD)</option>
            <option value="SOL">Solana (SOL-USD)</option>
            <option value="DOGE">Dogecoin (DOGE-USD)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs text-[var(--ink-muted)] mb-1.5" htmlFor="opt-entry">
            Entry minute ({15 - entryMinute}m left)
          </label>
          <select
            id="opt-entry"
            value={entryMinute}
            onChange={(e) => setEntryMinute(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-lg text-sm bg-[var(--surface-subtle)] border border-[var(--line)] text-[var(--ink)] font-mono-num focus-ring"
          >
            {[3, 4, 5, 6, 8, 10].map((m) => (
              <option key={m} value={m}>
                Minute {m} ({15 - m} min left)
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs text-[var(--ink-muted)] mb-1.5" htmlFor="opt-spread">
            Assumed Kalshi spread
          </label>
          <select
            id="opt-spread"
            value={assumedSpread}
            onChange={(e) => setAssumedSpread(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-lg text-sm bg-[var(--surface-subtle)] border border-[var(--line)] text-[var(--ink)] font-mono-num focus-ring"
          >
            <option value={0.01}>1¢ tight spread</option>
            <option value={0.02}>2¢ typical BTC</option>
            <option value={0.03}>3¢ normal</option>
            <option value={0.04}>4¢ wide</option>
            <option value={0.06}>6¢ volatile</option>
          </select>
        </div>

        <div>
          <label className="block text-xs text-[var(--ink-muted)] mb-1.5" htmlFor="opt-order">
            Execution fee tier
          </label>
          <select
            id="opt-order"
            value={orderMode}
            onChange={(e) => setOrderMode(e.target.value as OrderMode)}
            className="w-full px-3 py-2 rounded-lg text-sm bg-[var(--surface-subtle)] border border-[var(--line)] text-[var(--ink)] focus-ring"
          >
            <option value="maker">Maker limit (1.75% fee coeff)</option>
            <option value="taker">Taker market (7.0% fee coeff)</option>
          </select>
        </div>
      </section>

      {error && (
        <div className="p-4 rounded-xl border border-[var(--down)]/40 bg-[var(--down-soft)] text-sm text-[var(--down)]">
          {error}
        </div>
      )}

      {appliedMsg && (
        <div className="p-3.5 rounded-xl border border-[var(--up)]/40 bg-[var(--up-soft)] text-sm text-[var(--up)] font-medium">
          {appliedMsg}
        </div>
      )}

      {result && best && (
        <>
          {/* 3-card Comparison */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { title: 'Baseline Gaussian', data: result.baseline, highlight: false },
              { title: 'Optimized Engine', data: result.optimized, highlight: false },
              { title: 'Top Ranked Strategy', data: best, highlight: true },
            ].map((item) => (
              <div
                key={item.title}
                className={`surface-card rounded-2xl p-5 flex flex-col justify-between ${
                  item.highlight ? 'border-[var(--gold)]' : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--ink)]">{item.title}</h2>
                    {item.highlight && (
                      <span className="text-xs font-medium text-[var(--gold)]">Recommended</span>
                    )}
                  </div>
                  <div
                    className={`text-2xl font-semibold font-mono-num mt-2 ${
                      item.data.roiPct >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]'
                    }`}
                  >
                    {fmtSignedPct(item.data.roiPct, 2)}
                    <span className="text-sm font-normal text-[var(--ink-muted)] ml-2">
                      ({fmtSignedUsd(item.data.pnlUsd)})
                    </span>
                  </div>
                  <div className="text-xs text-[var(--ink-muted)] mt-1 font-mono-num">
                    {item.data.trades} trades · {fmtPct(item.data.winRate, 0)} win · Brier{' '}
                    {item.data.brierScore.toFixed(3)} · Max DD {fmtPct(item.data.maxDrawdownPct, 1)}
                  </div>
                </div>
                <div className="mt-4 pt-3 hairline-t flex items-center justify-between gap-2">
                  <span className="text-xs text-[var(--ink-dim)] font-mono-num">
                    {fmtCents(item.data.minEdge, 1)} · {Math.round(item.data.kellyFraction * 100)}%K ·{' '}
                    {item.data.orderMode}
                  </span>
                  <button
                    type="button"
                    onClick={() => void applyStrategy(item.data)}
                    className="text-xs font-semibold text-[var(--gold)] hover:underline whitespace-nowrap focus-ring rounded"
                  >
                    Apply live
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Equity Curve */}
          <section className="surface-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink)]">
                  Simulated equity curve ({result.windowsEvaluated} real 15m windows)
                </h2>
                <p className="text-xs text-[var(--ink-muted)] mt-0.5 font-mono-num">
                  {result.candlesUsed} Coinbase candles · {fmtTime(result.rangeStart)} to{' '}
                  {fmtTime(result.rangeEnd)}
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-[var(--gold)] inline-block" aria-hidden="true" />
                  Top config
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-[var(--up)] inline-block" aria-hidden="true" />
                  Optimized
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-[var(--ink-dim)] inline-block" aria-hidden="true" />
                  Baseline
                </span>
              </div>
            </div>
            <EquityChart baseline={result.baseline} optimized={result.optimized} best={best} />
          </section>

          {/* Parameter Grid Search Table */}
          <section className="surface-card rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-[var(--ink)] mb-3">
              Top parameter combinations
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--ink-dim)] border-b border-[var(--line)]">
                    <th className="py-2 text-left font-medium">Configuration</th>
                    <th className="py-2 text-right font-medium">Trades</th>
                    <th className="py-2 text-right font-medium">Win rate</th>
                    <th className="py-2 text-right font-medium">Avg edge</th>
                    <th className="py-2 text-right font-medium">Brier</th>
                    <th className="py-2 text-right font-medium">LogLoss</th>
                    <th className="py-2 text-right font-medium">Max DD</th>
                    <th className="py-2 text-right font-medium">ROI</th>
                    <th className="py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)] font-mono-num">
                  {result.topConfigs.map((cfg) => (
                    <tr key={cfg.id} className="hover:bg-[var(--surface-subtle)]/60">
                      <td className="py-2.5 text-[var(--ink)] font-sans">{cfg.label}</td>
                      <td className="py-2.5 text-right text-[var(--ink-muted)]">{cfg.trades}</td>
                      <td className="py-2.5 text-right text-[var(--ink)]">{fmtPct(cfg.winRate, 0)}</td>
                      <td className="py-2.5 text-right text-[var(--ink)]">
                        {fmtSignedCents(cfg.avgEdge, 1)}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink-muted)]">
                        {cfg.brierScore.toFixed(3)}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink-muted)]">
                        {cfg.logLoss.toFixed(3)}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink-muted)]">
                        {fmtPct(cfg.maxDrawdownPct, 1)}
                      </td>
                      <td
                        className={`py-2.5 text-right font-semibold ${
                          cfg.roiPct >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]'
                        }`}
                      >
                        {fmtSignedPct(cfg.roiPct, 2)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void applyStrategy(cfg)}
                          className="font-sans text-xs font-semibold text-[var(--gold)] hover:underline whitespace-nowrap focus-ring rounded"
                        >
                          Apply
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Window-by-Window Replay */}
          <section className="surface-card rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-[var(--ink)] mb-3">
              Window-by-window replay ({best.label})
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--ink-dim)] border-b border-[var(--line)]">
                    <th className="py-2 text-left font-medium">Window</th>
                    <th className="py-2 text-right font-medium">Open</th>
                    <th className="py-2 text-right font-medium">Settle avg</th>
                    <th className="py-2 text-right font-medium">Outcome</th>
                    <th className="py-2 text-right font-medium">Baseline</th>
                    <th className="py-2 text-right font-medium">Optimized</th>
                    <th className="py-2 text-right font-medium">Edge</th>
                    <th className="py-2 text-right font-medium">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)] font-mono-num">
                  {result.windows.map((w) => (
                    <tr key={w.windowStart} className="hover:bg-[var(--surface-subtle)]/60">
                      <td className="py-2.5 text-[var(--ink-muted)]">{fmtTime(w.windowStart)}</td>
                      <td className="py-2.5 text-right text-[var(--ink)]">{fmtUsd(w.openPrice)}</td>
                      <td className="py-2.5 text-right text-[var(--ink)]">{fmtUsd(w.settleAvg)}</td>
                      <td
                        className={`py-2.5 text-right font-semibold ${
                          w.outcome === 'Up' ? 'text-[var(--up)]' : 'text-[var(--down)]'
                        }`}
                      >
                        {w.outcome}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink-muted)]">
                        {fmtPct(w.baselineUp, 0)}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink)]">
                        {fmtPct(w.optimizedUp, 0)}
                      </td>
                      <td className="py-2.5 text-right text-[var(--ink)]">
                        {fmtSignedCents(w.bestEdge, 1)}
                      </td>
                      <td
                        className={`py-2.5 text-right font-semibold ${
                          w.pnlPct === 0
                            ? 'text-[var(--ink-dim)]'
                            : w.won
                              ? 'text-[var(--up)]'
                              : 'text-[var(--down)]'
                        }`}
                      >
                        {w.pnlPct === 0 ? 'Skip' : fmtSignedPct(w.pnlPct, 2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-[var(--ink-dim)] mt-4 pt-3 hairline-t">{result.disclaimer}</p>
          </section>
        </>
      )}
    </div>
  );
}
