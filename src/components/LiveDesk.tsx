import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronDown, ChevronUp } from 'lucide-react';
import type {
  AdvisorConfig,
  AdvisorState,
  AssetSymbol,
  ModelMode,
  OrderMode,
  TradeSide,
} from '../types.ts';
import {
  fmtCents,
  fmtCountdown,
  fmtPct,
  fmtSignedCents,
  fmtSignedPct,
  fmtSignedUsd,
  fmtTime,
  fmtUsd,
} from '../utils/format.ts';
import { CandleChart } from './CandleChart.tsx';
import { SignalRing } from './SignalRing.tsx';
import { TradeTicketPanel } from './TradeTicketPanel.tsx';

interface LiveDeskProps {
  state: AdvisorState;
  nowSec: number;
  onUpdateConfig: (patch: Partial<AdvisorConfig>) => Promise<void>;
  onLogManualCall: (side: TradeSide) => Promise<void>;
  onLogSimulated: (payload: {
    side: TradeSide;
    price: number;
    stakePct: number;
    orderMode: OrderMode;
  }) => Promise<void>;
  onOpenTab: (tab: 'trade' | 'train' | 'results' | 'settings') => void;
  logging: boolean;
}

const ASSET_NAMES: Record<AssetSymbol, string> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  DOGE: 'Dogecoin',
};

function Sparkline({ data, positive }: { data: number[]; positive: boolean }) {
  if (!data || data.length < 2) {
    return <div className="w-14 h-5 rounded bg-[var(--surface-subtle)]" aria-hidden="true" />;
  }
  const lo = Math.min(...data);
  const hi = Math.max(...data);
  const span = Math.max(hi - lo, hi * 0.0002 || 1);
  const W = 56;
  const H = 20;
  const pts = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * W;
      const y = H - 2 - ((v - lo) / span) * (H - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-14 h-5 shrink-0" aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke={positive ? 'var(--up)' : 'var(--down)'}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function LiveDesk({
  state,
  nowSec,
  onUpdateConfig,
  onLogManualCall,
  onLogSimulated,
  onOpenTab,
  logging,
}: LiveDeskProps) {
  const [showDetails, setShowDetails] = useState(false);

  const { config, activeAsset, assets, leaderboard, recentCalls, record, crossAsset } = state;
  const snap = assets[activeAsset];
  const models = snap.models;
  const quotes = snap.quotes;
  const regime = snap.regime;

  const move =
    snap.price !== null && snap.startRef !== null ? snap.price - snap.startRef : null;
  const movePct =
    move !== null && snap.startRef !== null && snap.startRef > 0
      ? move / snap.startRef
      : null;

  const feedAge = snap.priceFedAt > 0 ? Math.round(nowSec - snap.priceFedAt) : 999;
  const isLive = feedAge < 10;

  const upPct = models ? models.finalUp : null;
  const downPct = upPct !== null ? 1 - upPct : null;
  const bestSide = snap.lean || 'Up';
  const bestQuote = bestSide === 'Up' ? quotes?.up : quotes?.down;
  const activeEdge =
    bestQuote
      ? config.orderMode === 'maker'
        ? bestQuote.makerEdge
        : bestQuote.takerEdge
      : snap.bestEdge;

  return (
    <div className="space-y-5">
      {/* Asset Picker: stable fixed order so cards never jump around */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {(['BTC', 'ETH', 'SOL', 'DOGE'] as AssetSymbol[])
          .map((sym) => leaderboard.find((r) => r.asset === sym))
          .filter((row): row is NonNullable<typeof row> => Boolean(row))
          .map((row) => {
          const selected = row.asset === activeAsset;
          const assetSnap = assets[row.asset];
          const pos = (row.changePct ?? 0) >= 0;
          const rawCall = assetSnap?.call || 'Wait';
          const isBid =
            rawCall === 'Skip' &&
            assetSnap?.recommendedSide !== null &&
            assetSnap?.recommendedLimitPrice !== null;
          const callLabel = isBid ? `Bid ${assetSnap.recommendedSide}` : rawCall;
          const callColor =
            rawCall === 'Up'
              ? 'text-[var(--up)]'
              : rawCall === 'Down'
                ? 'text-[var(--down)]'
                : rawCall === 'Hold'
                  ? 'text-[var(--warn)]'
                  : isBid
                    ? 'text-[var(--gold)]'
                    : 'text-[var(--ink-dim)]';

          return (
            <button
              key={row.asset}
              type="button"
              onClick={() => void onUpdateConfig({ activeAsset: row.asset })}
              className={`rounded-2xl px-3.5 py-3 border text-left transition-colors focus-ring flex items-center justify-between gap-2 ${
                selected
                  ? 'bg-[var(--surface)] border-[var(--gold)]'
                  : 'bg-[var(--surface)]/70 border-[var(--line)] hover:border-[var(--line-strong)]'
              }`}
            >
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[var(--ink)]">{row.asset}</div>
                <div className="text-xs font-mono-num text-[var(--ink-muted)] mt-0.5 truncate">
                  {fmtUsd(row.price)}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="hidden xl:block">
                  <Sparkline data={row.sparkline} positive={pos} />
                </div>
                <div className="text-right font-mono-num min-w-[54px]">
                  <div className={`text-xs font-semibold ${callColor} whitespace-nowrap`}>
                    {callLabel}
                  </div>
                  <div className="text-[11px] text-[var(--ink-dim)] whitespace-nowrap">
                    {isBid && row.recommendedLimitPrice !== null
                      ? `${Math.round(row.recommendedLimitPrice * 100)}¢ · +${Math.round((row.recommendedReturnPct ?? 0) * 100)}%`
                      : row.bestEdge !== null
                        ? fmtSignedCents(row.bestEdge, 1)
                        : '—'}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Minimal Status & Order Type Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 text-xs text-[var(--ink-muted)]">
          <span
            className="w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: isLive ? 'var(--up)' : 'var(--warn)' }}
            aria-hidden="true"
          />
          <span className="text-[var(--ink)] font-medium">{isLive ? 'Live feed' : 'Delayed'}</span>
          {regime && (
            <>
              <span aria-hidden="true" className="text-[var(--ink-dim)]">·</span>
              <span>{regime.regime}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]">
          {(['maker', 'taker'] as OrderMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => void onUpdateConfig({ orderMode: mode })}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-ring ${
                config.orderMode === mode
                  ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink)] border border-transparent'
              }`}
            >
              {mode === 'maker' ? 'Maker (low fee)' : 'Taker (instant)'}
            </button>
          ))}
        </div>
      </div>

      {/* 4 Essential Numbers */}
      <div className="surface-card rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--line)] overflow-hidden">
        <div className="p-4 sm:p-5">
          <div className="text-xs text-[var(--ink-muted)]">{ASSET_NAMES[activeAsset]} price</div>
          <div className="text-2xl sm:text-[27px] font-semibold font-mono-num tracking-tight text-[var(--ink)] mt-1">
            {fmtUsd(snap.price)}
          </div>
        </div>

        <div className="p-4 sm:p-5 border-l border-[var(--line)] lg:border-l-0">
          <div className="text-xs text-[var(--ink-muted)]">Change this round</div>
          <div
            className={`text-2xl sm:text-[27px] font-semibold font-mono-num tracking-tight mt-1 flex items-baseline gap-1.5 ${
              move === null
                ? 'text-[var(--ink)]'
                : move >= 0
                  ? 'text-[var(--up)]'
                  : 'text-[var(--down)]'
            }`}
          >
            <span>{fmtSignedUsd(move)}</span>
            {movePct !== null && (
              <span className="text-xs font-medium text-[var(--ink-muted)]">
                ({fmtSignedPct(movePct, 2)})
              </span>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs text-[var(--ink-muted)]">Target to beat</div>
          <div className="text-2xl sm:text-[27px] font-semibold font-mono-num tracking-tight text-[var(--ink)] mt-1">
            {fmtUsd(snap.targetStrike ?? snap.startRef)}
          </div>
        </div>

        <div className="p-4 sm:p-5 border-l border-[var(--line)] lg:border-l-0">
          <div className="text-xs text-[var(--ink-muted)]">Time left</div>
          <div className="text-2xl sm:text-[27px] font-semibold font-mono-num tracking-tight text-[var(--ink)] mt-1">
            {fmtCountdown(snap.closeTime, nowSec)}
          </div>
        </div>
      </div>

      {/* Main Chart + Call Decision */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-8 min-w-0">
          <CandleChart
            candles={snap.history}
            startRef={snap.startRef}
            targetStrike={snap.targetStrike}
            currentPrice={snap.price}
            assetLabel={ASSET_NAMES[activeAsset]}
            settlement={snap.settlement}
          />
        </div>
        <div className="lg:col-span-4 min-w-0">
          <SignalRing
            snapshot={snap}
            nowSec={nowSec}
            orderMode={config.orderMode}
            drawdownThrottle={record.drawdownThrottle}
            onLogManualCall={(side) => void onLogManualCall(side)}
            onLogRecommended={(side, price) =>
              void onLogSimulated({
                side,
                price,
                stakePct:
                  snap.recommendedStakePct > 0
                    ? snap.recommendedStakePct
                    : config.maxStake,
                orderMode: 'maker',
              })
            }
            logging={logging}
          />
        </div>
      </div>

      {/* Bottom 2-col: Simple Odds Summary + Simple Bet Ticket */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <section className="surface-card rounded-2xl p-5 flex flex-col">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink)]">Odds vs market price</h2>
              <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                Only bet when our win chance beats the price after fees.
              </p>
            </div>
            <div className="text-xl font-semibold font-mono-num text-[var(--ink)]">
              {upPct !== null ? `${Math.round(upPct * 100)}% Up` : '—'}
            </div>
          </div>

          <div className="mt-4 mb-5">
            <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[var(--down-soft)] border border-[var(--line)]">
              <div
                className="h-full transition-all duration-300"
                style={{
                  width: `${upPct !== null ? Math.round(upPct * 100) : 50}%`,
                  backgroundColor: 'var(--up)',
                }}
              />
              <div className="h-full flex-1" style={{ backgroundColor: 'var(--down)' }} />
            </div>
            <div className="flex justify-between text-xs font-mono-num text-[var(--ink-muted)] mt-1.5">
              <span>Up {fmtPct(upPct, 0)}</span>
              <span>Down {fmtPct(downPct, 0)}</span>
            </div>
          </div>

          <div className="divide-y divide-[var(--line)] text-sm">
            {snap.ml && (
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">3-Model vote (Vol · Tree · LR)</span>
                <span
                  className={`font-mono-num text-xs font-semibold ${
                    snap.ml.agreement === 'Strong Up'
                      ? 'text-[var(--up)]'
                      : snap.ml.agreement === 'Strong Down'
                        ? 'text-[var(--down)]'
                        : 'text-[var(--gold)]'
                  }`}
                >
                  {fmtPct(snap.ml.volUp, 0)} · {fmtPct(snap.ml.gbdtUp, 0)} ·{' '}
                  {fmtPct(snap.ml.onlineLrUp, 0)}
                </span>
              </div>
            )}
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--ink-muted)]">Market price (Up / Down)</span>
              <span className="font-mono-num font-medium text-[var(--ink)]">
                {quotes
                  ? `${fmtCents(quotes.up.ask, 0)} / ${fmtCents(quotes.down.ask, 0)}`
                  : '—'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--ink-muted)]">Edge after fees ({bestSide})</span>
              <span
                className={`font-mono-num font-semibold ${
                  activeEdge !== null && activeEdge >= snap.effectiveMinEdge
                    ? 'text-[var(--up)]'
                    : activeEdge !== null && activeEdge > 0
                      ? 'text-[var(--ink)]'
                      : 'text-[var(--ink-dim)]'
                }`}
              >
                {activeEdge !== null ? fmtSignedCents(activeEdge, 1) : '—'}
              </span>
            </div>
            {snap.whales && snap.whales.whaleCount > 0 && (
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Large orders</span>
                <span
                  className={`font-mono-num text-xs font-medium ${
                    snap.whales.whaleBias === 'Up'
                      ? 'text-[var(--up)]'
                      : snap.whales.whaleBias === 'Down'
                        ? 'text-[var(--down)]'
                        : 'text-[var(--ink)]'
                  }`}
                >
                  {snap.whales.summary}
                </span>
              </div>
            )}
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--ink-muted)]">Open risk right now</span>
              <span className="font-mono-num font-medium text-[var(--ink)]">
                {fmtPct(record.openExposurePct, 1)} of {fmtPct(config.maxTotalExposure, 1)} limit
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="mt-4 pt-3 hairline-t flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors focus-ring rounded"
          >
            <span>Advanced math details</span>
            {showDetails ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {showDetails && (
            <div className="mt-3 pt-2 space-y-2 text-xs divide-y divide-[var(--line)]">
              <div className="pt-2 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Pricing engine</span>
                <div className="flex items-center gap-1 p-0.5 rounded-md bg-[var(--surface-subtle)] border border-[var(--line)]">
                  {(['optimized', 'baseline'] as ModelMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void onUpdateConfig({ modelMode: mode })}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors focus-ring ${
                        config.modelMode === mode
                          ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                          : 'text-[var(--ink-muted)] border border-transparent'
                      }`}
                    >
                      {mode === 'optimized' ? 'Optimized' : 'Baseline'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="pt-2 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Optimized vs baseline</span>
                <span className="font-mono-num text-[var(--ink)]">
                  {fmtPct(models?.optimizedUp, 1)} / {fmtPct(models?.baselineUp, 1)}
                </span>
              </div>
              <div className="pt-2 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Fill-adjusted ask ({bestSide})</span>
                <span className="font-mono-num text-[var(--ink)]">
                  {bestQuote
                    ? `${fmtCents(bestQuote.vwapAsk, 2)} (+${fmtCents(bestQuote.slippage, 2)} slip)`
                    : '—'}
                </span>
              </div>
              <div className="pt-2 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Est. maker fill chance</span>
                <span className="font-mono-num text-[var(--ink)]">
                  {bestQuote ? fmtPct(bestQuote.makerFillProb, 0) : '—'}
                </span>
              </div>
              <div className="pt-2 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">BTC / ETH / SOL correlation</span>
                <span className="font-mono-num text-[var(--ink)]">
                  {crossAsset.corrBtcEth !== null ? crossAsset.corrBtcEth.toFixed(2) : '—'} /{' '}
                  {crossAsset.corrBtcSol !== null ? crossAsset.corrBtcSol.toFixed(2) : '—'} /{' '}
                  {crossAsset.corrEthSol !== null ? crossAsset.corrEthSol.toFixed(2) : '—'}
                </span>
              </div>
              <div className="pt-2 flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Auto-calibration</span>
                <span className="font-mono-num text-[var(--ink)]">
                  {record.platt.active
                    ? 'Active'
                    : `Warming up (${record.platt.sampleCount}/${record.platt.minSamples})`}
                </span>
              </div>
            </div>
          )}
        </section>

        <TradeTicketPanel
          snapshot={snap}
          config={config}
          onLogSimulated={onLogSimulated}
          logging={logging}
        />
      </div>

      {/* Recent Paper Bets */}
      <section className="surface-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-sm font-semibold text-[var(--ink)]">Recent paper bets</h2>
            <span className="text-xs font-mono-num text-[var(--ink-muted)]">
              {record.n > 0
                ? `${record.n} finished · ${fmtPct(record.won, 0)} won · ${fmtSignedUsd(record.pnlUsd)}`
                : `${record.openCount} open`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenTab('results')}
            className="text-xs font-semibold text-[var(--gold)] hover:underline whitespace-nowrap focus-ring rounded"
          >
            View all
          </button>
        </div>

        {recentCalls.length === 0 ? (
          <p className="py-3 text-xs text-[var(--ink-muted)]">
            No paper bets yet. Bets are logged automatically when a clear edge holds, or you can log one yourself above.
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
                {recentCalls.slice(0, 6).map((c, idx) => {
                  const won = c.result
                    ? c.result === (c.side === 'Up' ? 'yes' : 'no')
                    : null;
                  return (
                    <tr
                      key={`${c.ticker}-${c.time}-${idx}`}
                      className="hover:bg-[var(--surface-subtle)]/60"
                    >
                      <td className="py-2 text-[var(--ink-muted)] whitespace-nowrap">
                        {fmtTime(c.time)}
                      </td>
                      <td className="py-2 text-[var(--ink)]">{c.asset}</td>
                      <td className="py-2">
                        <span
                          className={`inline-flex items-center gap-0.5 font-semibold ${
                            c.side === 'Up' ? 'text-[var(--up)]' : 'text-[var(--down)]'
                          }`}
                        >
                          {c.side === 'Up' ? (
                            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ArrowDownRight className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          {c.side}
                        </span>
                      </td>
                      <td className="py-2 text-right text-[var(--ink)]">{fmtCents(c.cost, 1)}</td>
                      <td className="py-2 text-right text-[var(--ink-muted)]">
                        {fmtPct(c.stake, 1)}
                      </td>
                      <td className="py-2 text-right font-semibold">
                        {c.fillStatus === 'expired' ? (
                          <span className="text-[var(--ink-dim)]">Unfilled</span>
                        ) : won === null ? (
                          <span className="text-[var(--warn)]">
                            {c.fillStatus === 'resting' ? 'Waiting' : 'Open'}
                          </span>
                        ) : won ? (
                          <span className="text-[var(--up)]">Won</span>
                        ) : (
                          <span className="text-[var(--down)]">Lost</span>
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

      <p className="text-xs text-[var(--ink-dim)] pt-1">
        Paper mode only. Cajetan never connects to your exchange account or places real bets.
      </p>
    </div>
  );
}
