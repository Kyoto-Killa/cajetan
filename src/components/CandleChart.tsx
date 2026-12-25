import { useMemo, useState } from 'react';
import type { Candle, SettlementTracker } from '../types.ts';
import { fmtPct, fmtTime, fmtUsd } from '../utils/format.ts';

interface CandleChartProps {
  candles: Candle[];
  startRef: number | null;
  targetStrike: number | null;
  currentPrice: number | null;
  assetLabel: string;
  settlement: SettlementTracker | null;
}

function calcEma(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function CandleChart({
  candles,
  startRef,
  targetStrike,
  currentPrice,
  assetLabel,
  settlement,
}: CandleChartProps) {
  const [windowLen, setWindowLen] = useState<30 | 45 | 60>(45);
  const [showTrendLines, setShowTrendLines] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visible = useMemo(() => candles.slice(-windowLen), [candles, windowLen]);

  const indicators = useMemo(() => {
    const allCloses = candles.map((c) => c.close);
    const ema9All = calcEma(allCloses, 9);
    const ema21All = calcEma(allCloses, 21);
    const offset = Math.max(0, candles.length - windowLen);
    return {
      ema9: ema9All.slice(offset),
      ema21: ema21All.slice(offset),
    };
  }, [candles, windowLen]);

  const W = 840;
  const H = 340;
  const padL = 10;
  const padR = 86;
  const padT = 16;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const bounds = useMemo(() => {
    if (visible.length === 0) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of visible) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
    }
    if (startRef !== null && Number.isFinite(startRef)) {
      lo = Math.min(lo, startRef);
      hi = Math.max(hi, startRef);
    }
    if (currentPrice !== null && Number.isFinite(currentPrice)) {
      lo = Math.min(lo, currentPrice);
      hi = Math.max(hi, currentPrice);
    }
    if (settlement?.runningAvg && Number.isFinite(settlement.runningAvg)) {
      lo = Math.min(lo, settlement.runningAvg);
      hi = Math.max(hi, settlement.runningAvg);
    }
    const span = Math.max(hi - lo, (hi + lo) * 0.0005 || 1);
    const pad = span * 0.1;
    return { lo: lo - pad, hi: hi + pad };
  }, [visible, startRef, currentPrice, settlement]);

  const toY = (v: number): number => {
    if (!bounds) return padT;
    return padT + (1 - (v - bounds.lo) / (bounds.hi - bounds.lo)) * plotH;
  };

  const step = visible.length > 0 ? plotW / visible.length : plotW;
  const hovered =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visible.length ? visible[hoverIdx] : null;

  const toPolyline = (arr: number[]) =>
    arr
      .map((val, i) => `${(padL + i * step + step / 2).toFixed(1)},${toY(val).toFixed(1)}`)
      .join(' ');

  const refLine = startRef ?? targetStrike;

  return (
    <section className="surface-card rounded-2xl p-5 flex flex-col h-full">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="text-sm font-semibold text-[var(--ink)]">{assetLabel} price</h2>
            {hovered && (
              <span className="text-xs font-mono-num text-[var(--ink-muted)]">
                {fmtTime(hovered.t)} · {fmtUsd(hovered.close)}
              </span>
            )}
          </div>
          {refLine !== null && currentPrice !== null && (
            <p className="text-xs text-[var(--ink-muted)] mt-0.5 font-mono-num">
              <span className={currentPrice >= refLine ? 'text-[var(--up)]' : 'text-[var(--down)]'}>
                {currentPrice >= refLine ? 'Above' : 'Below'} target by{' '}
                {fmtUsd(Math.abs(currentPrice - refLine))}
              </span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowTrendLines((v) => !v)}
            className={`px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap focus-ring ${
              showTrendLines
                ? 'bg-[var(--surface-subtle)] text-[var(--gold)] border-[var(--gold)]/50'
                : 'text-[var(--ink-muted)] border-[var(--line)] hover:text-[var(--ink)]'
            }`}
          >
            Trend lines
          </button>

          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]">
            {([30, 45, 60] as const).map((len) => (
              <button
                key={len}
                type="button"
                onClick={() => setWindowLen(len)}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap focus-ring ${
                  windowLen === len
                    ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)] border border-transparent'
                }`}
              >
                {len}m
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Live 60-second settlement tracker during final minute */}
      {settlement?.inFinalMinute && (
        <div className="mb-3 px-3.5 py-2.5 rounded-xl bg-[var(--warn-soft)] border border-[var(--warn)]/35 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-semibold text-[var(--warn)]">Final minute</span>
            <span aria-hidden="true" className="text-[var(--ink-dim)]">·</span>
            <span className="font-mono-num text-[var(--ink)]">
              {fmtPct(settlement.lockedFraction, 0)} locked
            </span>
            {settlement.runningAvg !== null && (
              <>
                <span aria-hidden="true" className="text-[var(--ink-dim)]">·</span>
                <span className="font-mono-num text-[var(--ink)]">
                  Avg {fmtUsd(settlement.runningAvg)}
                </span>
              </>
            )}
          </div>
          <div className="font-mono-num text-[var(--ink)]">
            {settlement.requiredPriceToFlip !== null ? (
              <>
                Need{' '}
                <strong className="text-[var(--gold)]">
                  {fmtUsd(settlement.requiredPriceToFlip)}
                </strong>{' '}
                to flip
              </>
            ) : (
              `${Math.ceil(settlement.secondsRemaining)}s left`
            )}
          </div>
        </div>
      )}

      <div className="flex-1 flex items-center min-h-[260px]">
        {visible.length < 2 || !bounds ? (
          <div className="w-full h-[290px] rounded-xl bg-[var(--surface-subtle)] flex items-center justify-center text-sm text-[var(--ink-muted)]">
            Loading price chart…
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-auto select-none"
            role="img"
            aria-label={`${assetLabel} price chart`}
            onMouseLeave={() => setHoverIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * W - padL;
              const idx = Math.floor(relX / step);
              if (idx >= 0 && idx < visible.length) setHoverIdx(idx);
              else setHoverIdx(null);
            }}
          >
            {[0, 1, 2, 3, 4].map((i) => {
              const val = bounds.lo + ((bounds.hi - bounds.lo) * i) / 4;
              const y = toY(val);
              return (
                <g key={i}>
                  <line
                    x1={padL}
                    x2={W - padR}
                    y1={y}
                    y2={y}
                    stroke="var(--line)"
                    strokeWidth={1}
                  />
                  <text
                    x={W - padR + 8}
                    y={y + 4}
                    fill="var(--ink-dim)"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {val >= 1000
                      ? val.toLocaleString('en-US', { maximumFractionDigits: 0 })
                      : val < 1
                        ? val.toFixed(5)
                        : val.toFixed(2)}
                  </text>
                </g>
              );
            })}

            {showTrendLines && indicators.ema21.length === visible.length && (
              <polyline
                points={toPolyline(indicators.ema21)}
                fill="none"
                stroke="var(--down)"
                strokeWidth={1.2}
                opacity={0.55}
              />
            )}
            {showTrendLines && indicators.ema9.length === visible.length && (
              <polyline
                points={toPolyline(indicators.ema9)}
                fill="none"
                stroke="var(--gold)"
                strokeWidth={1.4}
                opacity={0.85}
              />
            )}

            {/* Target reference line */}
            {refLine !== null && refLine >= bounds.lo && refLine <= bounds.hi && (
              <g>
                <line
                  x1={padL}
                  x2={W - padR}
                  y1={toY(refLine)}
                  y2={toY(refLine)}
                  stroke="var(--gold)"
                  strokeWidth={1.75}
                  strokeDasharray="6 5"
                />
                <rect
                  x={W - padR + 2}
                  y={toY(refLine) - 9}
                  width={80}
                  height={18}
                  rx={4}
                  fill="var(--gold-soft)"
                  stroke="var(--gold)"
                  strokeWidth={0.75}
                />
                <text
                  x={W - padR + 42}
                  y={toY(refLine) + 3.5}
                  textAnchor="middle"
                  fill="var(--gold)"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                  fontWeight={600}
                >
                  {refLine >= 1000
                    ? Math.round(refLine).toLocaleString('en-US')
                    : refLine < 1
                      ? refLine.toFixed(5)
                      : refLine.toFixed(2)}
                </text>
              </g>
            )}

            {/* Running settlement average during final minute */}
            {settlement?.inFinalMinute &&
              settlement.runningAvg !== null &&
              settlement.runningAvg >= bounds.lo &&
              settlement.runningAvg <= bounds.hi && (
                <line
                  x1={padL}
                  x2={W - padR}
                  y1={toY(settlement.runningAvg)}
                  y2={toY(settlement.runningAvg)}
                  stroke="var(--warn)"
                  strokeWidth={1.8}
                />
              )}

            {/* Current live price line */}
            {currentPrice !== null && currentPrice >= bounds.lo && currentPrice <= bounds.hi && (
              <line
                x1={padL}
                x2={W - padR}
                y1={toY(currentPrice)}
                y2={toY(currentPrice)}
                stroke={refLine !== null && currentPrice >= refLine ? 'var(--up)' : 'var(--down)'}
                strokeWidth={1}
                strokeDasharray="3 3"
                opacity={0.75}
              />
            )}

            {hovered && hoverIdx !== null && (
              <line
                x1={padL + hoverIdx * step + step / 2}
                x2={padL + hoverIdx * step + step / 2}
                y1={padT}
                y2={H - padB}
                stroke="var(--line-strong)"
                strokeWidth={1}
              />
            )}

            {visible.map((c, i) => {
              const cx = padL + i * step + step / 2;
              const isUp = c.close >= c.open;
              const color = isUp ? 'var(--up)' : 'var(--down)';
              const topY = toY(Math.max(c.open, c.close));
              const botY = toY(Math.min(c.open, c.close));
              const bodyW = Math.max(2, step * 0.62);
              const labelEvery = windowLen === 60 ? 12 : windowLen === 45 ? 9 : 6;
              return (
                <g key={c.t}>
                  <line
                    x1={cx}
                    x2={cx}
                    y1={toY(c.high)}
                    y2={toY(c.low)}
                    stroke={color}
                    strokeWidth={1.25}
                    opacity={hoverIdx === i ? 1 : 0.9}
                  />
                  <rect
                    x={cx - bodyW / 2}
                    y={topY}
                    width={bodyW}
                    height={Math.max(1.5, botY - topY)}
                    rx={1}
                    fill={color}
                    opacity={hoverIdx === i ? 1 : 0.94}
                  />
                  {i % labelEvery === Math.floor(labelEvery / 2) && (
                    <text
                      x={cx}
                      y={H - 10}
                      textAnchor="middle"
                      fill="var(--ink-dim)"
                      fontSize="11"
                      fontFamily="var(--font-mono)"
                    >
                      {fmtTime(c.t)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </section>
  );
}
