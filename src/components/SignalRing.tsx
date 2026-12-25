import type { AssetSnapshot, OrderMode, TradeSide } from '../types.ts';
import { fmtCents, fmtPct, fmtSignedCents, fmtSignedUsd, fmtUsd } from '../utils/format.ts';

interface SignalRingProps {
  snapshot: AssetSnapshot;
  nowSec: number;
  orderMode: OrderMode;
  drawdownThrottle: number;
  onLogManualCall: (side: TradeSide) => void;
  onLogRecommended: (side: TradeSide, price: number) => void;
  logging: boolean;
}

export function SignalRing({
  snapshot,
  nowSec,
  orderMode,
  drawdownThrottle,
  onLogManualCall,
  onLogRecommended,
  logging,
}: SignalRingProps) {
  const {
    call,
    sizeText,
    why,
    closeTime,
    confirmElapsed,
    confirmRequired,
    flippedWarning,
    exposureCapped,
    quotes,
    recommendedSide,
    recommendedLimitPrice,
    recommendedReturnPct,
    recommendedEvPerDollar,
  } = snapshot;

  const isBidMode =
    call === 'Skip' && recommendedSide !== null && recommendedLimitPrice !== null;

  const headline = isBidMode ? `Bid ${recommendedSide}` : call;

  const secondsLeft = closeTime ? Math.max(0, closeTime - nowSec) : 0;
  const windowArc = closeTime ? Math.min(100, (secondsLeft / 900) * 100) : 0;
  const confirmArc =
    call === 'Hold' && confirmRequired > 0
      ? Math.min(100, (confirmElapsed / confirmRequired) * 100)
      : windowArc;

  const accentColor =
    call === 'Up'
      ? 'var(--up)'
      : call === 'Down'
        ? 'var(--down)'
        : call === 'Hold'
          ? 'var(--warn)'
          : isBidMode
            ? 'var(--gold)'
            : 'var(--ink-dim)';

  const bestSide = recommendedSide || snapshot.lean || 'Up';
  const bestQuote = bestSide === 'Up' ? quotes?.up : quotes?.down;
  const recCents = recommendedLimitPrice !== null ? Math.round(recommendedLimitPrice * 100) : null;

  return (
    <section className="surface-card rounded-2xl p-5 flex flex-col justify-between h-full">
      <div className="flex items-center justify-between gap-2 text-xs">
        <h2 className="text-sm font-semibold text-[var(--ink)]">Call</h2>
        <span className="text-[var(--ink-muted)] font-mono-num whitespace-nowrap">
          {snapshot.lockSecondsLeft > 0
            ? `Locked · ${snapshot.lockSecondsLeft}s`
            : isBidMode
              ? 'Limit bid idea'
              : orderMode === 'maker'
                ? 'Maker limit'
                : 'Instant taker'}
        </span>
      </div>

      <div className="my-3 flex flex-col items-center text-center">
        <div className="relative w-44 h-44 flex items-center justify-center">
          <svg
            viewBox="0 0 100 100"
            className="absolute inset-0 w-full h-full -rotate-90"
            aria-hidden="true"
          >
            <circle cx="50" cy="50" r="46" fill="none" stroke="var(--line)" strokeWidth="2.5" />
            <circle
              cx="50"
              cy="50"
              r="46"
              fill="none"
              stroke={accentColor}
              strokeWidth="4"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${confirmArc} 100`}
              className="transition-all duration-300"
            />
          </svg>
          <div className="flex flex-col items-center px-2">
            <span
              className={`font-display italic font-semibold leading-none tracking-tight ${
                isBidMode ? 'text-[38px]' : 'text-[52px]'
              }`}
              style={{ color: accentColor }}
            >
              {headline}
            </span>
            {call === 'Hold' && confirmRequired > 0 && (
              <span className="text-xs font-mono-num text-[var(--warn)] mt-1.5">
                {Math.ceil(Math.max(0, confirmRequired - confirmElapsed))}s left
              </span>
            )}
            {isBidMode && recCents !== null && (
              <span className="text-xs font-mono-num font-semibold text-[var(--gold)] mt-1.5">
                at {recCents}¢
              </span>
            )}
            {!isBidMode && call !== 'Hold' && snapshot.bestEdge !== null && (
              <span
                className={`text-xs font-mono-num mt-1.5 ${
                  snapshot.bestEdge >= snapshot.effectiveMinEdge
                    ? 'text-[var(--up)] font-medium'
                    : 'text-[var(--ink-muted)]'
                }`}
              >
                {fmtSignedCents(snapshot.bestEdge, 1)} edge
              </span>
            )}
          </div>
        </div>

        {/* Recommended Price + Expected Return */}
        {recommendedLimitPrice !== null && recommendedReturnPct !== null && (
          <div className="mt-2.5 px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--line)] w-full max-w-[270px]">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--ink-muted)]">Target entry</span>
              <span className="font-mono-num font-semibold text-[var(--ink)]">
                {bestSide} @ {fmtCents(recommendedLimitPrice, 0)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs mt-1">
              <span className="text-[var(--ink-muted)]">Return if won</span>
              <span className="font-mono-num font-semibold text-[var(--up)]">
                +{Math.round(recommendedReturnPct * 100)}%
              </span>
            </div>
            {recommendedEvPerDollar !== null && (
              <div className="flex items-center justify-between text-xs mt-1">
                <span className="text-[var(--ink-muted)]">Avg EV per $1</span>
                <span
                  className={`font-mono-num font-medium ${
                    recommendedEvPerDollar >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]'
                  }`}
                >
                  {fmtSignedUsd(recommendedEvPerDollar, 2)}
                </span>
              </div>
            )}
          </div>
        )}

        {sizeText && !isBidMode && (
          <p className="text-xs font-semibold text-[var(--ink)] mt-2.5 max-w-[270px] leading-snug">
            {sizeText}
          </p>
        )}

        {(flippedWarning || exposureCapped || drawdownThrottle < 0.99) && (
          <div className="flex flex-wrap justify-center gap-x-2 gap-y-1 text-[11px] font-medium text-[var(--warn)] mt-2">
            {flippedWarning && <span>Signal flipped</span>}
            {exposureCapped && <span>Risk limit reached</span>}
            {drawdownThrottle < 0.99 && (
              <span>Sizing reduced to {Math.round(drawdownThrottle * 100)}%</span>
            )}
          </div>
        )}

        <p className="text-xs text-[var(--ink-muted)] mt-2 leading-relaxed max-w-[280px]">
          {why}
        </p>
      </div>

      <div className="pt-3.5 hairline-t space-y-2.5">
        {bestQuote && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-[var(--ink-dim)]">Suggested bet</span>
            <span className="font-mono-num font-semibold text-[var(--ink)]">
              {snapshot.recommendedStakeUsd > 0 ? fmtUsd(snapshot.recommendedStakeUsd) : '$20.00'}{' '}
              {snapshot.recommendedStakePct > 0 && (
                <span className="text-[var(--ink-muted)] font-normal">
                  ({fmtPct(snapshot.recommendedStakePct, 1)})
                </span>
              )}
            </span>
          </div>
        )}

        {isBidMode && recommendedSide && recommendedLimitPrice !== null && (
          <button
            type="button"
            disabled={!snapshot.ticker || logging}
            onClick={() => onLogRecommended(recommendedSide, recommendedLimitPrice)}
            className="w-full py-2.5 px-3 rounded-lg text-xs font-semibold bg-[var(--gold)] text-[#14110c] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity whitespace-nowrap focus-ring"
          >
            Log {recommendedSide} limit at {Math.round(recommendedLimitPrice * 100)}¢
          </button>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!snapshot.ticker || logging}
            onClick={() => onLogManualCall('Up')}
            className="py-2 px-3 rounded-lg text-xs font-semibold border border-[var(--up)]/40 bg-[var(--up-soft)] text-[var(--up)] hover:border-[var(--up)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap focus-ring"
          >
            Log Up
          </button>
          <button
            type="button"
            disabled={!snapshot.ticker || logging}
            onClick={() => onLogManualCall('Down')}
            className="py-2 px-3 rounded-lg text-xs font-semibold border border-[var(--down)]/40 bg-[var(--down-soft)] text-[var(--down)] hover:border-[var(--down)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap focus-ring"
          >
            Log Down
          </button>
        </div>
      </div>
    </section>
  );
}
