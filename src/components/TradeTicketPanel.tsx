import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { AdvisorConfig, AssetSnapshot, OrderMode, TradeSide } from '../types.ts';
import { fmtCents, fmtPct, fmtSignedCents, fmtSignedUsd, fmtUsd } from '../utils/format.ts';

interface TradeTicketPanelProps {
  snapshot: AssetSnapshot;
  config: AdvisorConfig;
  onLogSimulated: (payload: {
    side: TradeSide;
    price: number;
    stakePct: number;
    orderMode: OrderMode;
  }) => Promise<void>;
  logging: boolean;
}

function calcFee(price: number, orderMode: OrderMode): number {
  const coeff = orderMode === 'maker' ? 0.0175 : 0.07;
  return coeff * price * (1 - price);
}

export function TradeTicketPanel({
  snapshot,
  config,
  onLogSimulated,
  logging,
}: TradeTicketPanelProps) {
  const [side, setSide] = useState<TradeSide>(snapshot.lean || 'Up');
  const [orderMode, setOrderMode] = useState<OrderMode>(config.orderMode);
  const [showLadder, setShowLadder] = useState(false);
  const [simCents, setSimCents] = useState<number>(50);
  const [simUsd, setSimUsd] = useState<number>(
    Math.max(10, Math.round(config.bankroll * config.maxStake))
  );

  useEffect(() => {
    setOrderMode(config.orderMode);
  }, [config.orderMode]);

  useEffect(() => {
    const preferred = snapshot.lean || 'Up';
    setSide(preferred);
  }, [snapshot.asset, snapshot.lean]);

  const quote = side === 'Up' ? snapshot.quotes?.up : snapshot.quotes?.down;
  const ladderRows = (side === 'Up' ? snapshot.ladder?.up : snapshot.ladder?.down) || [];

  useEffect(() => {
    if (!quote) return;
    const base = orderMode === 'maker' ? quote.makerPrice : quote.vwapAsk;
    setSimCents(Math.max(1, Math.min(99, Math.round(base * 100))));
  }, [quote?.ask, quote?.makerPrice, side, orderMode, snapshot.asset]);

  const simPrice = simCents / 100;
  const feePerContract = calcFee(simPrice, orderMode);
  const totalCostPerContract = simPrice + feePerContract;
  const contracts = totalCostPerContract > 0 ? simUsd / totalCostPerContract : 0;
  const totalFees = contracts * feePerContract;
  const netProfitIfWin = contracts - simUsd;
  const prob = quote?.probability ?? 0.5;
  const edge = prob - totalCostPerContract;
  const evUsd = totalCostPerContract > 0 ? simUsd * (edge / totalCostPerContract) : 0;
  const stakePct = config.bankroll > 0 ? simUsd / config.bankroll : 0;

  return (
    <section className="surface-card rounded-2xl p-5 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--ink)]">Bet calculator</h2>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            Preview your payout and log a paper bet.
          </p>
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]">
          {(['Up', 'Down'] as TradeSide[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSide(s)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap focus-ring ${
                side === s
                  ? s === 'Up'
                    ? 'bg-[var(--up-soft)] text-[var(--up)] border border-[var(--up)]/40'
                    : 'bg-[var(--down-soft)] text-[var(--down)] border border-[var(--down)]/40'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink)] border border-transparent'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <div className="flex justify-between text-xs text-[var(--ink-muted)] mb-1.5">
              <label htmlFor="sim-price">Entry price</label>
              <span className="font-mono-num text-[var(--ink)] font-semibold">{simCents}¢</span>
            </div>
            <input
              id="sim-price"
              type="range"
              min={5}
              max={95}
              step={1}
              value={simCents}
              onChange={(e) => setSimCents(Number(e.target.value))}
              className="w-full accent-[var(--gold)]"
            />
          </div>
          <div>
            <div className="flex justify-between text-xs text-[var(--ink-muted)] mb-1.5">
              <label htmlFor="sim-usd">Bet amount</label>
              <span className="font-mono-num text-[var(--ink)] font-semibold">
                {fmtUsd(simUsd, 0)} ({fmtPct(stakePct, 1)})
              </span>
            </div>
            <input
              id="sim-usd"
              type="range"
              min={5}
              max={Math.max(50, Math.round(config.bankroll * 0.1))}
              step={5}
              value={simUsd}
              onChange={(e) => setSimUsd(Number(e.target.value))}
              className="w-full accent-[var(--gold)]"
            />
          </div>
        </div>

        <div className="flex items-center justify-between text-xs pt-1">
          <span className="text-[var(--ink-muted)]">Order type</span>
          <div className="flex items-center gap-1 p-0.5 rounded-md bg-[var(--surface-subtle)] border border-[var(--line)]">
            {(['maker', 'taker'] as OrderMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setOrderMode(m)}
                className={`px-2.5 py-0.5 text-[11px] font-medium rounded transition-colors focus-ring ${
                  orderMode === m
                    ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                    : 'text-[var(--ink-muted)] border border-transparent'
                }`}
              >
                {m === 'maker' ? 'Maker' : 'Taker'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 py-3 border-y border-[var(--line)] font-mono-num">
          <div>
            <div className="text-[11px] font-sans text-[var(--ink-dim)]">If you win</div>
            <div className="text-base font-semibold text-[var(--up)] mt-0.5">
              {fmtSignedUsd(netProfitIfWin)}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-sans text-[var(--ink-dim)]">Est. fee</div>
            <div className="text-base font-semibold text-[var(--ink)] mt-0.5">
              {fmtUsd(totalFees, 2)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-sans text-[var(--ink-dim)]">Avg. profit (EV)</div>
            <div
              className={`text-base font-semibold mt-0.5 ${
                evUsd >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]'
              }`}
            >
              {fmtSignedUsd(evUsd)}
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={!snapshot.ticker || logging}
          onClick={() =>
            void onLogSimulated({ side, price: simPrice, stakePct, orderMode })
          }
          className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-[var(--gold)] text-[#14110c] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity whitespace-nowrap focus-ring"
        >
          Log {side} bet at {simCents}¢ ({fmtUsd(simUsd, 0)})
        </button>

        {ladderRows.length > 0 && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowLadder((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors focus-ring rounded"
            >
              <span>Compare other entry prices</span>
              {showLadder ? (
                <ChevronUp className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            {showLadder && (
              <div className="overflow-x-auto mt-2.5">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[var(--ink-dim)] border-b border-[var(--line)]">
                      <th className="py-1.5 text-left font-medium">Price</th>
                      <th className="py-1.5 text-right font-medium">Edge</th>
                      <th className="py-1.5 text-right font-medium">Win return</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)] font-mono-num">
                    {ladderRows.map((row) => (
                      <tr
                        key={row.price}
                        onClick={() => setSimCents(Math.round(row.price * 100))}
                        className={`cursor-pointer transition-colors ${
                          row.isCurrentAsk
                            ? 'bg-[var(--gold-soft)]/80'
                            : 'hover:bg-[var(--surface-subtle)]/70'
                        }`}
                      >
                        <td className="py-1.5 text-[var(--ink)] font-medium whitespace-nowrap">
                          {fmtCents(row.price, 0)}
                          {row.isCurrentAsk && (
                            <span className="ml-1.5 text-[10px] font-sans text-[var(--gold)]">
                              Now
                            </span>
                          )}
                          {row.isMaxProfitable && !row.isCurrentAsk && (
                            <span className="ml-1.5 text-[10px] font-sans text-[var(--up)]">
                              Max
                            </span>
                          )}
                        </td>
                        <td
                          className={`py-1.5 text-right font-semibold ${
                            row.edge >= snapshot.effectiveMinEdge
                              ? 'text-[var(--up)]'
                              : row.edge > 0
                                ? 'text-[var(--ink)]'
                                : 'text-[var(--down)]'
                          }`}
                        >
                          {fmtSignedCents(row.edge, 1)}
                        </td>
                        <td className="py-1.5 text-right text-[var(--ink)]">
                          +{Math.round(row.roiIfWin * 100)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
