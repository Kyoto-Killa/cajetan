import { useState } from 'react';
import { Brain, CheckCircle2, Play, RefreshCw, ShieldAlert } from 'lucide-react';
import type {
  AdvisorConfig,
  AdvisorState,
  AssetSymbol,
  BacktestResponse,
} from '../types.ts';
import { fmtCents, fmtPct, fmtSignedPct, fmtSignedUsd, fmtTime } from '../utils/format.ts';

interface TrainViewProps {
  state: AdvisorState;
  training: boolean;
  onTrain: (asset?: AssetSymbol) => Promise<void>;
  onApplyConfig: (patch: Partial<AdvisorConfig>) => Promise<void>;
}

const ASSET_LIST: AssetSymbol[] = ['BTC', 'ETH', 'SOL', 'DOGE'];

function EquitySpark({ points }: { points: Array<{ equity: number }> }) {
  if (!points || points.length < 2) return null;
  const vals = points.map((p) => p.equity);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(hi - lo, hi * 0.002 || 1);
  const W = 520;
  const H = 130;
  const pts = vals
    .map((v, i) => {
      const x = (i / (vals.length - 1)) * W;
      const y = H - 10 - ((v - lo) / span) * (H - 20);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const positive = vals[vals.length - 1] >= vals[0];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-32" aria-label="Backtest equity curve">
      <line
        x1={0}
        x2={W}
        y1={H - 10 - ((vals[0] - lo) / span) * (H - 20)}
        y2={H - 10 - ((vals[0] - lo) / span) * (H - 20)}
        stroke="var(--line)"
        strokeDasharray="4 4"
      />
      <polyline
        points={pts}
        fill="none"
        stroke={positive ? 'var(--up)' : 'var(--down)'}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TrainView({ state, training, onTrain, onApplyConfig }: TrainViewProps) {
  const { config, mlByAsset } = state;
  const [selectedAsset, setSelectedAsset] = useState<AssetSymbol>(config.activeAsset);
  const [btLoading, setBtLoading] = useState(false);
  const [btResult, setBtResult] = useState<BacktestResponse | null>(null);
  const [btError, setBtError] = useState<string | null>(null);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);

  const ml = mlByAsset[selectedAsset];
  const maxImp = Math.max(
    0.05,
    ...(ml?.featureImportances.map((f) => f.importance) || [0.2])
  );

  async function runBacktest() {
    setBtLoading(true);
    setBtError(null);
    setAppliedMsg(null);
    try {
      const res = await fetch('/api/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset: selectedAsset,
          bankroll: config.bankroll,
          assumedSpread: 0.02,
          entryMinute: 5,
          orderMode: config.orderMode,
        }),
      });
      const data = (await res.json()) as BacktestResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Backtest failed');
      setBtResult(data);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Backtest failed');
    } finally {
      setBtLoading(false);
    }
  }

  async function applyBest() {
    if (!btResult) return;
    const rec = btResult.recommendedConfig;
    await onApplyConfig({
      modelMode: rec.modelMode,
      orderMode: rec.orderMode,
      minEdge: rec.minEdge,
      kellyFraction: rec.kellyFraction,
      modelWeight: rec.modelWeight,
    });
    setAppliedMsg(
      `Applied ${rec.orderMode} · ${fmtCents(rec.minEdge, 1)} min edge · ${Math.round(rec.kellyFraction * 100)}% Kelly.`
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display italic text-3xl sm:text-4xl font-semibold text-[var(--ink)] tracking-tight leading-none">
            Model trainer
          </h1>
          <p className="text-sm text-[var(--ink-muted)] mt-2 max-w-xl">
            Combines a volatility model, a boosted decision-tree classifier, and online logistic regression with automatic anti-overfitting guards.
          </p>
        </div>

        <button
          type="button"
          disabled={training}
          onClick={() => void onTrain()}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-[var(--gold)] text-[#14110c] hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap focus-ring"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${training ? 'animate-spin' : ''}`} aria-hidden="true" />
          {training ? 'Training models…' : 'Retrain all coins'}
        </button>
      </div>

      {/* 4 Coin Training Status Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {ASSET_LIST.map((sym) => {
          const item = mlByAsset[sym];
          const active = sym === selectedAsset;
          return (
            <button
              key={sym}
              type="button"
              onClick={() => setSelectedAsset(sym)}
              className={`rounded-2xl p-4 border text-left transition-colors focus-ring ${
                active
                  ? 'bg-[var(--surface)] border-[var(--gold)]'
                  : 'bg-[var(--surface)]/70 border-[var(--line)] hover:border-[var(--line-strong)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[var(--ink)]">{sym}</span>
                <span
                  className={`text-[11px] font-medium ${
                    item.gatePassed ? 'text-[var(--up)]' : 'text-[var(--warn)]'
                  }`}
                >
                  {item.gatePassed ? 'ML Active' : 'Vol Safe'}
                </span>
              </div>
              <div className="text-2xl font-semibold font-mono-num text-[var(--ink)] mt-2">
                {item.gbdtAccuracy !== null ? fmtPct(item.gbdtAccuracy, 0) : '—'}
              </div>
              <div className="text-[11px] text-[var(--ink-dim)] mt-0.5 font-mono-num">
                {item.gbdtBrier !== null
                  ? `Brier ${item.gbdtBrier.toFixed(3)}`
                  : 'Not trained yet'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Coin ML Health & Feature Importances */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <section className="lg:col-span-5 surface-card rounded-2xl p-5 flex flex-col justify-between space-y-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Brain className="w-4 h-4 text-[var(--gold)]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[var(--ink)]">
                  {selectedAsset} validation gate
                </h2>
              </div>
              <span className="text-[11px] text-[var(--ink-dim)] font-mono-num">
                {ml.trainedAt > 0 ? `Updated ${fmtTime(ml.trainedAt)}` : 'Waiting'}
              </span>
            </div>

            <div className="mt-4 flex items-start gap-2.5 p-3.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--line)]">
              {ml.gatePassed ? (
                <CheckCircle2 className="w-4 h-4 text-[var(--up)] shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-[var(--warn)] shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="text-xs leading-relaxed text-[var(--ink-muted)]">
                <strong className="text-[var(--ink)] block mb-0.5">
                  {ml.gatePassed ? 'ML ensemble enabled' : 'Protected fallback to Volatility model'}
                </strong>
                {ml.gateReason}
              </div>
            </div>

            <div className="mt-4 divide-y divide-[var(--line)] text-xs font-mono-num">
              <div className="py-2.5 flex justify-between">
                <span className="font-sans text-[var(--ink-muted)]">Training / out-of-sample</span>
                <span className="text-[var(--ink)] font-medium">
                  {ml.sampleCount - ml.validationCount} / {ml.validationCount} windows
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="font-sans text-[var(--ink-muted)]">Brier (±95% CI)</span>
                <span className="text-[var(--ink)] font-medium">
                  {ml.gbdtBrier !== null && ml.gbdtBrierCI !== null
                    ? `${ml.gbdtBrier.toFixed(3)} ± ${ml.gbdtBrierCI.toFixed(3)}`
                    : '—'}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="font-sans text-[var(--ink-muted)]">Vol-only Brier baseline</span>
                <span className="text-[var(--ink-muted)]">
                  {ml.volBrier !== null ? ml.volBrier.toFixed(3) : '—'}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="font-sans text-[var(--ink-muted)]">Online LR live updates</span>
                <span className="text-[var(--ink)] font-medium">
                  {ml.onlineLR.updates} rounds
                </span>
              </div>
            </div>
          </div>

          <div className="pt-3 hairline-t flex items-center justify-between text-xs">
            <span className="text-[var(--ink-muted)]">Blend ML into live calls</span>
            <button
              type="button"
              onClick={() => void onApplyConfig({ useMLHybrid: !config.useMLHybrid })}
              className={`px-3 py-1 rounded-lg font-semibold border transition-colors focus-ring ${
                config.useMLHybrid
                  ? 'bg-[var(--up-soft)] border-[var(--up)]/40 text-[var(--up)]'
                  : 'bg-[var(--surface-subtle)] border-[var(--line)] text-[var(--ink-muted)]'
              }`}
            >
              {config.useMLHybrid ? 'On' : 'Off'}
            </button>
          </div>
        </section>

        <section className="lg:col-span-7 surface-card rounded-2xl p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink)]">
              What the {selectedAsset} tree model cares about most
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5 mb-5">
              Measured by split gain across the last 300 minutes of real Coinbase candles.
            </p>

            <div className="space-y-3">
              {ml.featureImportances.map((f) => (
                <div key={f.name} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-[var(--ink)]">{f.name}</span>
                    <span className="font-mono-num text-[var(--ink-muted)]">
                      {Math.round(f.importance * 100)}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--surface-subtle)] border border-[var(--line)] overflow-hidden">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${Math.max(2, Math.round((f.importance / maxImp) * 100))}%`,
                        backgroundColor: 'var(--gold)',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Historical Replay Backtest */}
      <section className="surface-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink)]">
              Walk-forward profit test ({selectedAsset})
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Tests live fee-aware strategies on real historical 15-minute windows before you trust them.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {btResult && (
              <button
                type="button"
                onClick={() => void applyBest()}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--up)]/50 bg-[var(--up-soft)] text-[var(--up)] hover:border-[var(--up)] transition-colors whitespace-nowrap focus-ring"
              >
                Apply best settings
              </button>
            )}
            <button
              type="button"
              disabled={btLoading}
              onClick={() => void runBacktest()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--surface-subtle)] border border-[var(--line)] text-[var(--ink)] hover:border-[var(--gold)] transition-colors whitespace-nowrap focus-ring"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {btLoading ? 'Testing…' : 'Run backtest'}
            </button>
          </div>
        </div>

        {btError && <p className="text-xs text-[var(--down)]">{btError}</p>}
        {appliedMsg && <p className="text-xs text-[var(--up)] font-medium">{appliedMsg}</p>}

        {btResult && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-y border-[var(--line)] font-mono-num">
              <div>
                <div className="text-[11px] font-sans text-[var(--ink-dim)]">Windows tested</div>
                <div className="text-lg font-semibold text-[var(--ink)] mt-0.5">
                  {btResult.windowsEvaluated}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-[var(--ink-dim)]">Optimized win rate</div>
                <div className="text-lg font-semibold text-[var(--ink)] mt-0.5">
                  {fmtPct(btResult.optimized.winRate, 0)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-[var(--ink-dim)]">Net return</div>
                <div
                  className={`text-lg font-semibold mt-0.5 ${
                    btResult.optimized.pnlUsd >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]'
                  }`}
                >
                  {fmtSignedUsd(btResult.optimized.pnlUsd)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-[var(--ink-dim)]">vs Baseline ROI</div>
                <div className="text-lg font-semibold text-[var(--ink)] mt-0.5">
                  {fmtSignedPct(btResult.optimized.roiPct - btResult.baseline.roiPct, 1)}
                </div>
              </div>
            </div>

            <EquitySpark points={btResult.optimized.equityCurve} />
          </div>
        )}
      </section>
    </div>
  );
}
