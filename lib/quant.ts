import type {
  AdvisorConfig,
  AssetSymbol,
  BacktestRequest,
  BacktestResponse,
  BacktestStrategyResult,
  BacktestWindowDetail,
  CallRecord,
  CalibrationBucket,
  Candle,
  CrossAssetSignals,
  LadderRow,
  MakerFillStats,
  MarketRegime,
  ModelBreakdown,
  OrderbookLevel,
  OrderbookSummary,
  OrderMode,
  PerformanceRecord,
  PlattCalibration,
  ReadinessCheck,
  ReadinessReport,
  RegimeInfo,
  SideQuote,
  TradeSide,
  VwapFill,
} from '../src/types.ts';

export const DEFAULT_CONFIG: AdvisorConfig = {
  bankroll: 1000,
  minEdge: 0.015,
  kellyFraction: 0.25,
  maxStake: 0.02,
  maxTotalExposure: 0.05,
  dailyStop: 0.05,
  modelWeight: 0.55,
  confirmSeconds: 15,
  minMinutesLeft: 2,
  maxMinutesLeft: 12,
  maxSpread: 0.04,
  modelMode: 'optimized',
  orderMode: 'maker',
  autoRecord: true,
  includeMomentum: true,
  includeOrderbook: true,
  includeLeadLag: true,
  useAutoCalibration: true,
  useDrawdownGuard: true,
  useMLHybrid: true,
  mlWeight: 0.35,
  activeAsset: 'BTC',
};

export const ASSET_META: Record<
  AssetSymbol,
  { seriesTicker: string; productId: string; krakenPair: string; bitstampPair: string; name: string }
> = {
  BTC: {
    seriesTicker: 'KXBTC15M',
    productId: 'BTC-USD',
    krakenPair: 'XXBTZUSD',
    bitstampPair: 'btcusd',
    name: 'Bitcoin',
  },
  ETH: {
    seriesTicker: 'KXETH15M',
    productId: 'ETH-USD',
    krakenPair: 'XETHZUSD',
    bitstampPair: 'ethusd',
    name: 'Ethereum',
  },
  SOL: {
    seriesTicker: 'KXSOL15M',
    productId: 'SOL-USD',
    krakenPair: 'SOLUSD',
    bitstampPair: 'solusd',
    name: 'Solana',
  },
  DOGE: {
    seriesTicker: 'KXDOGE15M',
    productId: 'DOGE-USD',
    krakenPair: 'XDGUSD',
    bitstampPair: 'dogeusd',
    name: 'Dogecoin',
  },
};

export function clamp(val: number, lo: number, hi: number): number {
  if (!Number.isFinite(val)) return lo;
  return Math.max(lo, Math.min(hi, val));
}

export function logit(p: number): number {
  const cp = clamp(p, 0.005, 0.995);
  return Math.log(cp / (1 - cp));
}

export function sigmoid(x: number): number {
  if (x > 20) return 0.999999;
  if (x < -20) return 0.000001;
  return 1 / (1 + Math.exp(-x));
}

export function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax));
  return sign * y;
}

export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export function fatTailCdf(z: number): number {
  const g = normalCdf(z);
  const logistic = 1 / (1 + Math.exp(-z * 1.45));
  return 0.58 * g + 0.42 * logistic;
}

export function pstdev(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(Math.max(0, variance));
}

export function pearsonCorr(a: number[], b: number[]): number | null {
  const len = Math.min(a.length, b.length);
  if (len < 10) return null;
  const sa = a.slice(-len);
  const sb = b.slice(-len);
  const meanA = sa.reduce((x, y) => x + y, 0) / len;
  const meanB = sb.reduce((x, y) => x + y, 0) / len;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < len; i++) {
    const da = sa[i] - meanA;
    const db = sb[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  if (den < 1e-12) return null;
  return clamp(num / den, -1, 1);
}

export function logReturns(candles: Candle[], maxCount = 60): number[] {
  const slice = candles.slice(-(maxCount + 1));
  const out: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    if (slice[i - 1].close > 0 && slice[i].close > 0) {
      out.push(Math.log(slice[i].close / slice[i - 1].close));
    }
  }
  return out;
}

export function computeCrossAssetSignals(params: {
  btcCandles: Candle[];
  ethCandles: Candle[];
  solCandles: Candle[];
  activeAsset: AssetSymbol;
  calls: CallRecord[];
}): CrossAssetSignals {
  const rBtc = logReturns(params.btcCandles, 45);
  const rEth = logReturns(params.ethCandles, 45);
  const rSol = logReturns(params.solCandles, 45);

  const corrBtcEth = pearsonCorr(rBtc, rEth);
  const corrBtcSol = pearsonCorr(rBtc, rSol);
  const corrEthSol = pearsonCorr(rEth, rSol);

  let btcMomentum3mPct: number | null = null;
  if (params.btcCandles.length >= 4) {
    const last = params.btcCandles[params.btcCandles.length - 1].close;
    const prev = params.btcCandles[params.btcCandles.length - 4].close;
    if (prev > 0) btcMomentum3mPct = (last - prev) / prev;
  }

  // Only apply lead-lag impulse from BTC to ETH/SOL when correlation is meaningful
  let leadLagAdjZ = 0;
  if (btcMomentum3mPct !== null && params.activeAsset !== 'BTC') {
    const corr = params.activeAsset === 'ETH' ? corrBtcEth : corrBtcSol;
    const beta = params.activeAsset === 'ETH' ? 1.15 : 1.4;
    if (corr !== null && corr > 0.35) {
      leadLagAdjZ = clamp(btcMomentum3mPct * 120 * corr * beta, -0.25, 0.25);
    }
  }

  const openAssets = new Set(params.calls.filter((c) => !c.result).map((c) => c.asset));
  const correlatedOpenWarning = openAssets.size >= 1 && !openAssets.has(params.activeAsset);

  return {
    corrBtcEth,
    corrBtcSol,
    corrEthSol,
    btcMomentum3mPct,
    leadLagAdjZ,
    correlatedOpenWarning,
  };
}

/** Kalshi exact fee per contract: taker = 0.07 * p * (1 - p), maker = 0.0175 * p * (1 - p). */
export function kalshiFee(price: number, orderMode: OrderMode): number {
  const p = clamp(price, 0.01, 0.99);
  const coeff = orderMode === 'maker' ? 0.0175 : 0.07;
  return coeff * p * (1 - p);
}

export function totalCost(price: number, orderMode: OrderMode): number {
  return clamp(price, 0.01, 0.99) + kalshiFee(price, orderMode);
}

export function solveMaxProfitablePrice(
  targetProb: number,
  minEdge: number,
  orderMode: OrderMode
): number {
  const ceiling = targetProb - minEdge;
  if (ceiling <= 0.01) return 0.01;
  let lo = 0.01;
  let hi = 0.99;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (totalCost(mid, orderMode) <= ceiling) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 100) / 100;
}

export function parkinsonSigma(candles: Candle[]): number {
  const valid = candles.filter((c) => c.high > 0 && c.low > 0 && c.high >= c.low);
  if (valid.length < 3) return 0;
  const k = 1 / (4 * Math.LN2);
  let sum = 0;
  for (const c of valid) {
    const r = Math.log(c.high / c.low);
    sum += r * r;
  }
  return Math.sqrt(Math.max(0, (k * sum) / valid.length));
}

export function ewmaSigma(returns: number[], lambda = 0.88): number {
  if (returns.length === 0) return 0;
  let varEst = returns[0] * returns[0];
  for (let i = 1; i < returns.length; i++) {
    varEst = lambda * varEst + (1 - lambda) * returns[i] * returns[i];
  }
  return Math.sqrt(Math.max(0, varEst));
}

export function effectiveTwapMinutes(minutesLeft: number): number {
  if (minutesLeft <= 0) return 0.05;
  if (minutesLeft > 1) return Math.max(0.25, minutesLeft - 1 + 1 / 3);
  return Math.max(0.05, (minutesLeft * minutesLeft * minutesLeft) / 3);
}

/** Detect market microstructure regime to dynamically cushion edge requirements. */
export function detectRegime(candles: Candle[], maxExchangeSpreadBps = 0): RegimeInfo {
  const rets = logReturns(candles, 60);
  const std60 = Math.max(pstdev(rets), 1e-4);
  const ewma = Math.max(ewmaSigma(rets.slice(-25), 0.86), 1e-4);
  const volRatio = ewma / std60;

  // Kaufman Efficiency Ratio over last 15 candles (0 = pure chop, 1 = straight line)
  const slice15 = candles.slice(-16);
  let efficiencyRatio = 0;
  let atrPct = 0;
  if (slice15.length >= 4) {
    const netMove = Math.abs(slice15[slice15.length - 1].close - slice15[0].close);
    let pathSum = 0;
    let rangeSum = 0;
    for (let i = 1; i < slice15.length; i++) {
      const c = slice15[i];
      const prevClose = slice15[i - 1].close;
      pathSum += Math.abs(c.close - prevClose);
      rangeSum += Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    }
    efficiencyRatio = pathSum > 0 ? clamp(netMove / pathSum, 0, 1) : 0;
    const lastClose = slice15[slice15.length - 1].close || 1;
    atrPct = (rangeSum / (slice15.length - 1)) / lastClose;
  }

  let regime: MarketRegime = 'Calm Chop';
  let edgeMultiplier = 1.0;
  let note = 'Balanced two-way orderflow; standard edge threshold applies.';

  if (volRatio >= 1.65 || maxExchangeSpreadBps >= 18) {
    regime = 'Jump Risk';
    edgeMultiplier = 1.35;
    note = 'Sudden volatility spike or venue basis divergence. Requiring +35% edge cushion.';
  } else if (volRatio >= 1.28) {
    regime = 'Volatile';
    edgeMultiplier = 1.15;
    note = 'Volatility expanding versus 1-hour baseline. Requiring +15% edge cushion.';
  } else if (efficiencyRatio >= 0.42) {
    regime = 'Trending';
    edgeMultiplier = 0.95;
    note = 'Directional move with low whipsaw noise. Momentum & TWAP align cleanly.';
  }

  return {
    regime,
    volRatio,
    efficiencyRatio,
    atrPct,
    edgeMultiplier,
    note,
  };
}

/** Walk real Kalshi ask ladder to compute exact VWAP fill price & slippage for target stake USD. */
export function walkOrderbook(
  askLadder: OrderbookLevel[],
  targetUsd: number,
  fallbackAsk: number
): VwapFill {
  if (askLadder.length === 0 || targetUsd <= 0) {
    const c = fallbackAsk > 0 ? targetUsd / fallbackAsk : 0;
    return {
      topPrice: fallbackAsk,
      vwapPrice: fallbackAsk,
      slippage: 0,
      contracts: c,
      filledFully: true,
      levelsUsed: askLadder.length > 0 ? 1 : 0,
    };
  }

  // Only walk resting levels at or above the live top ask to prevent stale orderbook drift
  const sorted = askLadder
    .filter((l) => l.price >= fallbackAsk - 0.0001 && l.price < 1 && l.size > 0)
    .sort((a, b) => a.price - b.price);

  if (sorted.length === 0 || sorted[0].price > fallbackAsk + 0.015) {
    const c = fallbackAsk > 0 ? targetUsd / fallbackAsk : 0;
    return {
      topPrice: fallbackAsk,
      vwapPrice: fallbackAsk,
      slippage: 0,
      contracts: c,
      filledFully: true,
      levelsUsed: 1,
    };
  }

  let remainingUsd = targetUsd;
  let totalContracts = 0;
  let totalSpent = 0;
  let levelsUsed = 0;

  for (const level of sorted) {
    if (remainingUsd <= 0.001) break;
    levelsUsed++;
    const levelCost = level.price * level.size;
    if (levelCost >= remainingUsd) {
      const qty = remainingUsd / level.price;
      totalContracts += qty;
      totalSpent += remainingUsd;
      remainingUsd = 0;
    } else {
      totalContracts += level.size;
      totalSpent += levelCost;
      remainingUsd -= levelCost;
    }
  }

  const rawVwap = totalContracts > 0 ? totalSpent / totalContracts : fallbackAsk;
  const vwapPrice = Math.max(fallbackAsk, rawVwap);
  return {
    topPrice: fallbackAsk,
    vwapPrice,
    slippage: Math.max(0, vwapPrice - fallbackAsk),
    contracts: totalContracts,
    filledFully: remainingUsd <= 0.01,
    levelsUsed,
  };
}

/**
 * Estimate probability that a passive maker limit order fills before expiration.
 * Tighter spread, more time remaining, and higher volatility increase fill probability;
 * heavy opposing imbalance lowers fill probability slightly for passive bids.
 */
export function estimateMakerFillProb(params: {
  spread: number;
  minutesLeft: number;
  sigma: number;
  ask: number;
  makerPrice: number;
  side: TradeSide;
  imbalance: number; // positive = more YES buying
}): number {
  const distTicks = Math.max(0, (params.ask - params.makerPrice) * 100);
  const volFactor = clamp((params.sigma * Math.sqrt(Math.max(0.5, params.minutesLeft))) / 0.0018, 0.35, 1.5);
  const timeFactor = clamp(params.minutesLeft / 5, 0.25, 1.15);
  // Queue pressure: if we want UP and YES book is stacked, we're further back in queue
  const queuePenalty = params.side === 'Up' ? params.imbalance * 0.12 : -params.imbalance * 0.12;
  const base = 0.88 - distTicks * 0.095 - Math.max(0, params.spread - 0.01) * 2.1;
  return clamp(base * (0.72 + 0.28 * Math.min(volFactor, timeFactor)) - queuePenalty, 0.32, 0.94);
}

/** Fit regularized logistic (Platt) calibration over settled live calls. */
export function fitPlattCalibration(rows: CallRecord[], minSamples = 8): PlattCalibration {
  const done = rows.filter((r) => r.result === 'yes' || r.result === 'no');
  if (done.length < minSamples) {
    return { active: false, sampleCount: done.length, minSamples, alpha: 0, beta: 1 };
  }

  // Regularized gradient descent minimizing log loss with prior (alpha=0, beta=1)
  let alpha = 0;
  let beta = 1;
  const lr = 0.08;
  const reg = 0.18;

  for (let iter = 0; iter < 120; iter++) {
    let gA = reg * alpha;
    let gB = reg * (beta - 1);
    for (const r of done) {
      const y = r.result === (r.side === 'Up' ? 'yes' : 'no') ? 1 : 0;
      const x = logit(r.chance);
      const pHat = sigmoid(alpha + beta * x);
      const diff = pHat - y;
      gA += diff / done.length;
      gB += (diff * x) / done.length;
    }
    alpha -= lr * gA;
    beta -= lr * gB;
    alpha = clamp(alpha, -1.2, 1.2);
    beta = clamp(beta, 0.5, 1.6);
  }

  return {
    active: true,
    sampleCount: done.length,
    minSamples,
    alpha: Number(alpha.toFixed(4)),
    beta: Number(beta.toFixed(4)),
  };
}

export function applyPlatt(prob: number, platt: PlattCalibration): number {
  if (!platt.active) return prob;
  return clamp(sigmoid(platt.alpha + platt.beta * logit(prob)), 0.03, 0.97);
}

export function computeModelBreakdown(params: {
  candles: Candle[];
  price: number;
  ref: number;
  minutesLeft: number;
  yesAsk: number;
  noAsk: number;
  config: AdvisorConfig;
  orderbook: OrderbookSummary | null;
  leadLagAdjZ?: number;
  platt?: PlattCalibration;
}): ModelBreakdown {
  const { candles, price, ref, minutesLeft, yesAsk, noAsk, config, orderbook } = params;
  const recent61 = candles.slice(-61);
  const closes = recent61.map((c) => c.close);
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      returns.push(Math.log(closes[i] / closes[i - 1]));
    }
  }

  // 1) Original Baseline Raphael (exact replica of original Python script)
  const std60 = pstdev(returns);
  const std15 = pstdev(returns.slice(-15));
  const baselineSigma = 1.25 * Math.max(std60, std15, 1e-4);
  const baselineSpreadMin = Math.max(minutesLeft - 2 / 3, 0.2);
  const zBase = Math.log(price / ref) / (baselineSigma * Math.sqrt(baselineSpreadMin));
  const baselineUp = clamp(normalCdf(zBase), 0.05, 0.95);

  // 2) Upgraded Profit-Optimized Engine
  const ewma1m = Math.max(ewmaSigma(returns.slice(-30), 0.88), 1e-4);
  const park15 = Math.max(parkinsonSigma(candles.slice(-15)), 1e-4);
  const blendedSigma = Math.max(0.55 * ewma1m + 0.3 * park15 + 0.15 * std60, 1e-4) * 1.1;
  const twapMinutesEff = effectiveTwapMinutes(minutesLeft);
  const denom = blendedSigma * Math.sqrt(twapMinutesEff);

  let driftAdjustment = 0;
  if (config.includeMomentum && closes.length >= 6) {
    const r4 = Math.log(price / closes[closes.length - 5]);
    const capped = clamp(r4, -3 * blendedSigma, 3 * blendedSigma);
    driftAdjustment = clamp((0.18 * capped) / denom, -0.35, 0.35);
  }

  let orderbookAdjustment = 0;
  if (config.includeOrderbook && orderbook && Number.isFinite(orderbook.imbalance)) {
    orderbookAdjustment = clamp(orderbook.imbalance * 0.2, -0.2, 0.2);
  }

  const leadLagAdjustment =
    config.includeLeadLag && typeof params.leadLagAdjZ === 'number' ? params.leadLagAdjZ : 0;

  const rawZ = Math.log(price / ref) / denom;
  const adjZ = rawZ + driftAdjustment + orderbookAdjustment + leadLagAdjustment;
  const optimizedUp = clamp(fatTailCdf(adjZ), 0.04, 0.96);

  const marketImpliedUp = clamp((yesAsk + (1 - noAsk)) / 2, 0.01, 0.99);
  const selectedModelUp = config.modelMode === 'baseline' ? baselineUp : optimizedUp;
  const w = config.modelMode === 'baseline' ? 0.5 : clamp(config.modelWeight, 0, 1);
  const rawBlendedUp = clamp(w * selectedModelUp + (1 - w) * marketImpliedUp, 0.02, 0.98);

  const canCalibrate = config.useAutoCalibration && Boolean(params.platt?.active);
  const calibratedUp = canCalibrate && params.platt ? applyPlatt(rawBlendedUp, params.platt) : rawBlendedUp;

  return {
    baselineUp,
    optimizedUp,
    rawBlendedUp,
    calibratedUp,
    calibrationApplied: canCalibrate,
    baselineSigma,
    ewmaSigma: ewma1m,
    parkinsonSigma: park15,
    blendedSigma,
    twapMinutesEff,
    driftAdjustment,
    orderbookAdjustment,
    leadLagAdjustment,
    tailDampening: Math.abs(fatTailCdf(adjZ) - normalCdf(adjZ)),
    zScore: adjZ,
    marketImpliedUp,
    finalUp: calibratedUp,
  };
}

export function buildSideQuote(params: {
  side: TradeSide;
  probability: number;
  rawProbability: number;
  ask: number;
  bid: number | null;
  askLadder: OrderbookLevel[];
  spread: number;
  minutesLeft: number;
  sigma: number;
  imbalance: number;
  config: AdvisorConfig;
  effectiveMinEdge: number;
  drawdownThrottle: number;
  remainingExposurePct: number;
}): SideQuote {
  const { side, probability, rawProbability, ask, bid, config } = params;
  const tentativeStakeUsd = Math.max(25, config.bankroll * config.maxStake * 0.65);
  const fill = walkOrderbook(params.askLadder, tentativeStakeUsd, ask);
  const vwapAsk = clamp(fill.vwapPrice, 0.01, 0.99);

  const rawMaker = bid !== null && bid > 0 && ask - bid > 0.01 ? bid + 0.01 : Math.max(0.01, ask - 0.01);
  const makerPrice = clamp(Math.round(rawMaker * 100) / 100, 0.01, 0.99);
  const makerFillProb = estimateMakerFillProb({
    spread: params.spread,
    minutesLeft: params.minutesLeft,
    sigma: params.sigma,
    ask,
    makerPrice,
    side,
    imbalance: params.imbalance,
  });

  const takerFee = kalshiFee(vwapAsk, 'taker');
  const makerFee = kalshiFee(makerPrice, 'maker');
  const takerCost = vwapAsk + takerFee;
  const makerCost = makerPrice + makerFee;
  const takerEdge = probability - takerCost;
  const makerEdgeRaw = probability - makerCost;
  // Fill-probability discounted maker EV prevents chasing phantom passive fills
  const makerEdge = makerEdgeRaw > 0 ? makerEdgeRaw * makerFillProb : makerEdgeRaw;

  const activeCost = config.orderMode === 'maker' ? makerCost : takerCost;
  const activeEdge = config.orderMode === 'maker' ? makerEdge : takerEdge;
  const kellyFull = activeEdge > 0 && activeCost < 0.999 ? activeEdge / (1 - activeCost) : 0;
  const throttle = config.useDrawdownGuard ? params.drawdownThrottle : 1;
  const kellyAdjusted = kellyFull * config.kellyFraction * throttle;
  const kellyStakePct = clamp(
    Math.min(kellyAdjusted, params.remainingExposurePct),
    0,
    config.maxStake
  );
  const maxProfitablePrice = solveMaxProfitablePrice(
    probability,
    params.effectiveMinEdge,
    config.orderMode
  );
  const expectedValuePerDollar = activeCost > 0 ? activeEdge / activeCost : 0;

  return {
    side,
    probability,
    rawProbability,
    ask,
    vwapAsk,
    slippage: fill.slippage,
    filledFully: fill.filledFully,
    makerPrice,
    makerFillProb,
    takerFee,
    makerFee,
    takerCost,
    makerCost,
    takerEdge,
    makerEdgeRaw,
    makerEdge,
    activeCost,
    activeEdge,
    breakevenWinRate: clamp(activeCost, 0, 1),
    maxProfitablePrice,
    kellyFull,
    kellyAdjusted,
    kellyStakePct,
    expectedValuePerDollar,
  };
}

export function buildPriceLadder(
  probability: number,
  currentAsk: number,
  maxProfitablePrice: number,
  orderMode: OrderMode
): LadderRow[] {
  const center = Math.round(clamp(currentAsk, 0.04, 0.96) * 100);
  const rows: LadderRow[] = [];
  for (let offset = -3; offset <= 3; offset++) {
    const pCents = clamp(center + offset, 1, 99);
    const price = pCents / 100;
    const fee = kalshiFee(price, orderMode);
    const cost = price + fee;
    const edge = probability - cost;
    const evPerDollar = cost > 0 ? edge / cost : 0;
    const roiIfWin = cost > 0 ? (1 - cost) / cost : 0;
    rows.push({
      price,
      fee,
      totalCost: cost,
      edge,
      breakeven: cost,
      evPerDollar,
      roiIfWin,
      isCurrentAsk: offset === 0,
      isMaxProfitable: Math.abs(price - maxProfitablePrice) < 0.0051,
    });
  }
  return rows;
}

export function callPnlFraction(r: CallRecord): number {
  if (!r.result || r.cost <= 0) return 0;
  const won = r.result === (r.side === 'Up' ? 'yes' : 'no');
  return won ? r.stake * ((1 - r.cost) / r.cost) : -r.stake;
}

export function computeCalibrationBuckets(
  samples: Array<{ predicted: number; won: boolean }>
): CalibrationBucket[] {
  const ranges = [
    { label: '50–60%', low: 0.5, high: 0.6 },
    { label: '60–70%', low: 0.6, high: 0.7 },
    { label: '70–80%', low: 0.7, high: 0.8 },
    { label: '80–90%', low: 0.8, high: 0.9 },
    { label: '90–100%', low: 0.9, high: 1.01 },
  ];
  return ranges.map((rg) => {
    const items = samples.filter((s) => s.predicted >= rg.low && s.predicted < rg.high);
    if (items.length === 0) {
      return {
        label: rg.label,
        low: rg.low,
        high: rg.high,
        count: 0,
        avgPredicted: (rg.low + Math.min(rg.high, 1)) / 2,
        actualWinRate: 0,
      };
    }
    return {
      label: rg.label,
      low: rg.low,
      high: rg.high,
      count: items.length,
      avgPredicted: items.reduce((a, b) => a + b.predicted, 0) / items.length,
      actualWinRate: items.filter((s) => s.won).length / items.length,
    };
  });
}

export function computePerformanceRecord(
  rows: CallRecord[],
  bankroll: number,
  dailyStop = 0.05
): PerformanceRecord {
  const done = rows.filter((r) => r.result === 'yes' || r.result === 'no');
  const openRows = rows.filter((r) => !r.result);
  const openExposurePct = openRows.reduce((acc, r) => acc + r.stake, 0);
  const platt = fitPlattCalibration(rows, 8);

  if (done.length === 0) {
    return {
      n: 0,
      openCount: openRows.length,
      openExposurePct,
      openExposureUsd: openExposurePct * bankroll,
      won: 0,
      said: 0,
      pnlPct: 0,
      pnlUsd: 0,
      todayPnlPct: 0,
      todayPnlUsd: 0,
      profitFactor: null,
      brierScore: null,
      logLoss: null,
      maxDrawdownPct: 0,
      avgEdge: 0,
      streak: 0,
      drawdownThrottle: 1,
      calibration: computeCalibrationBuckets([]),
      platt,
    };
  }

  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let brierSum = 0;
  let logLossSum = 0;
  let pnlPct = 0;
  let todayPnlPct = 0;
  let peak = 0;
  let maxDd = 0;
  let edgeSum = 0;
  const todayStr = new Date().toISOString().slice(0, 10);
  const samples: Array<{ predicted: number; won: boolean }> = [];

  for (const r of done) {
    const p = callPnlFraction(r);
    const won = r.result === (r.side === 'Up' ? 'yes' : 'no');
    if (won) {
      wins++;
      grossProfit += p;
    } else {
      grossLoss += Math.abs(p);
    }
    pnlPct += p;
    if (pnlPct > peak) peak = pnlPct;
    const dd = peak - pnlPct;
    if (dd > maxDd) maxDd = dd;

    if (new Date(r.time * 1000).toISOString().slice(0, 10) === todayStr) {
      todayPnlPct += p;
    }

    const pred = clamp(r.chance, 0.01, 0.99);
    const y = won ? 1 : 0;
    brierSum += Math.pow(pred - y, 2);
    logLossSum += -(y * Math.log(pred) + (1 - y) * Math.log(1 - pred));
    samples.push({ predicted: pred, won });
    edgeSum += typeof r.edge === 'number' && Number.isFinite(r.edge) ? r.edge : r.chance - r.cost;
  }

  let streak = 0;
  for (let i = done.length - 1; i >= 0; i--) {
    const r = done[i];
    const won = r.result === (r.side === 'Up' ? 'yes' : 'no');
    if (streak === 0) streak = won ? 1 : -1;
    else if (won && streak > 0) streak++;
    else if (!won && streak < 0) streak--;
    else break;
  }

  // Dynamic Kelly drawdown guard
  let drawdownThrottle = 1.0;
  if (streak <= -2) drawdownThrottle *= streak <= -3 ? 0.55 : 0.78;
  if (dailyStop > 0 && todayPnlPct < 0) {
    const stopUsed = Math.min(1, Math.abs(todayPnlPct) / dailyStop);
    drawdownThrottle *= 1 - stopUsed * 0.5;
  }
  drawdownThrottle = clamp(drawdownThrottle, 0.35, 1.0);

  const said = done.reduce((acc, r) => acc + r.chance, 0) / done.length;
  return {
    n: done.length,
    openCount: openRows.length,
    openExposurePct,
    openExposureUsd: openExposurePct * bankroll,
    won: wins / done.length,
    said,
    pnlPct,
    pnlUsd: pnlPct * bankroll,
    todayPnlPct,
    todayPnlUsd: todayPnlPct * bankroll,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : null,
    brierScore: brierSum / done.length,
    logLoss: logLossSum / done.length,
    maxDrawdownPct: maxDd,
    avgEdge: edgeSum / done.length,
    streak,
    drawdownThrottle,
    calibration: computeCalibrationBuckets(samples),
    platt,
  };
}

export function formatStatsSummary(record: PerformanceRecord): string {
  if (record.n === 0) return 'No settled paper calls yet.';
  const sign = record.pnlPct >= 0 ? '+' : '';
  return `${record.n} settled calls. Predicted ${Math.round(record.said * 100)}%, won ${Math.round(record.won * 100)}%. Paper result: ${sign}${(record.pnlPct * 100).toFixed(1)}% (${sign}$${Math.abs(record.pnlUsd).toFixed(2)}).`;
}

export function computeMakerFillStats(rows: CallRecord[]): MakerFillStats {
  const makerRows = rows.filter((r) => r.orderMode === 'maker');
  const filledCount = makerRows.filter((r) => r.fillStatus === 'filled' || (!r.fillStatus && r.result)).length;
  const restingCount = makerRows.filter((r) => r.fillStatus === 'resting' && !r.result).length;
  const expiredCount = makerRows.filter((r) => r.fillStatus === 'expired').length;
  const resolved = filledCount + expiredCount;
  const fillRate = resolved > 0 ? filledCount / resolved : null;

  const advSamples = makerRows
    .map((r) => r.adverseSelectionBps)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgAdverseSelectionBps =
    advSamples.length > 0 ? advSamples.reduce((a, b) => a + b, 0) / advSamples.length : null;

  return {
    totalMakerCalls: makerRows.length,
    filledCount,
    restingCount,
    expiredCount,
    fillRate,
    avgAdverseSelectionBps,
  };
}

export function computeReadinessReport(
  rows: CallRecord[],
  record: PerformanceRecord,
  config: AdvisorConfig
): ReadinessReport {
  const makerStats = computeMakerFillStats(rows);
  const done = rows.filter((r) => r.result === 'yes' || r.result === 'no');
  const avgBreakeven = done.length > 0 ? done.reduce((a, r) => a + r.cost, 0) / done.length : 0.5;
  const winDiff = record.n > 0 ? record.won - avgBreakeven : null;

  const checks: ReadinessCheck[] = [
    {
      id: 'sample-size',
      label: 'Settled sample size',
      current: `${record.n} calls`,
      target: '≥ 50 settled (100 ideal)',
      status: record.n >= 50 ? 'pass' : record.n >= 15 ? 'warn' : 'fail',
      progress: clamp(record.n / 50, 0, 1),
      detail: 'Statistical significance requires at least 50 live settled contracts.',
    },
    {
      id: 'roi',
      label: 'Net paper ROI (after fees)',
      current: record.n > 0 ? `${record.pnlPct >= 0 ? '+' : ''}${(record.pnlPct * 100).toFixed(2)}%` : '—',
      target: '> +2.0%',
      status: record.n < 5 ? 'warn' : record.pnlPct >= 0.02 ? 'pass' : record.pnlPct >= 0 ? 'warn' : 'fail',
      progress: record.n === 0 ? 0 : clamp((record.pnlPct + 0.05) / 0.07, 0, 1),
      detail: 'Confirms edge survives Kalshi fees and slippage over time.',
    },
    {
      id: 'win-vs-be',
      label: 'Win rate vs breakeven',
      current:
        record.n > 0 && winDiff !== null
          ? `${(record.won * 100).toFixed(0)}% vs ${(avgBreakeven * 100).toFixed(0)}%`
          : '—',
      target: '≥ +2.0% above BE',
      status: winDiff === null ? 'warn' : winDiff >= 0.02 ? 'pass' : winDiff >= 0 ? 'warn' : 'fail',
      progress: winDiff === null ? 0 : clamp((winDiff + 0.06) / 0.08, 0, 1),
      detail: 'Actual win percentage must beat your fee-adjusted entry cost.',
    },
    {
      id: 'brier',
      label: 'Brier calibration score',
      current: record.brierScore !== null ? record.brierScore.toFixed(3) : '—',
      target: '≤ 0.220 (0.250 = random)',
      status:
        record.brierScore === null
          ? 'warn'
          : record.brierScore <= 0.22
            ? 'pass'
            : record.brierScore <= 0.245
              ? 'warn'
              : 'fail',
      progress: record.brierScore === null ? 0 : clamp((0.28 - record.brierScore) / 0.06, 0, 1),
      detail: 'Measures whether predicted probabilities match actual settlement outcomes.',
    },
    {
      id: 'profit-factor',
      label: 'Profit factor',
      current: record.profitFactor !== null ? record.profitFactor.toFixed(2) : '—',
      target: '≥ 1.25',
      status:
        record.profitFactor === null
          ? 'warn'
          : record.profitFactor >= 1.25
            ? 'pass'
            : record.profitFactor >= 1.0
              ? 'warn'
              : 'fail',
      progress: record.profitFactor === null ? 0 : clamp(record.profitFactor / 1.4, 0, 1),
      detail: 'Gross paper wins divided by gross paper losses.',
    },
    {
      id: 'drawdown',
      label: 'Max historical drawdown',
      current: record.n > 0 ? `−${(record.maxDrawdownPct * 100).toFixed(1)}%` : '—',
      target: `≤ ${(config.dailyStop * 100).toFixed(1)}% daily stop`,
      status:
        record.n === 0
          ? 'warn'
          : record.maxDrawdownPct <= config.dailyStop
            ? 'pass'
            : record.maxDrawdownPct <= config.dailyStop * 1.5
              ? 'warn'
              : 'fail',
      progress:
        record.n === 0
          ? 0
          : clamp(1 - record.maxDrawdownPct / Math.max(0.05, config.dailyStop * 2), 0, 1),
      detail: 'Ensures Kelly sizing and risk caps contain worst-case losing streaks.',
    },
    {
      id: 'maker-fills',
      label: 'Strict maker fill rate',
      current:
        makerStats.fillRate !== null
          ? `${Math.round(makerStats.fillRate * 100)}% (${makerStats.filledCount}/${makerStats.filledCount + makerStats.expiredCount})`
          : makerStats.restingCount > 0
            ? `${makerStats.restingCount} resting`
            : '—',
      target: '≥ 45% live prints',
      status:
        makerStats.fillRate === null
          ? 'warn'
          : makerStats.fillRate >= 0.45
            ? 'pass'
            : makerStats.fillRate >= 0.25
              ? 'warn'
              : 'fail',
      progress: makerStats.fillRate === null ? 0 : clamp(makerStats.fillRate / 0.65, 0, 1),
      detail: 'Tracks how often resting passive limits actually print on Kalshi trade tape.',
    },
  ];

  const passedCount = checks.filter((c) => c.status === 'pass').length;
  const failedCount = checks.filter((c) => c.status === 'fail').length;
  const scorePct = Math.round(
    (checks.reduce((acc, c) => acc + (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.45 : 0), 0) /
      checks.length) *
      100
  );

  let overall: ReadinessReport['overall'] = 'not_ready';
  let headline = 'Practice phase — keep logging live calls';
  let summary =
    'Continue collecting settled live paper calls and tracking real trade-print fills before risking real capital.';

  if (passedCount >= 6 && failedCount === 0 && record.n >= 50) {
    overall = 'ready';
    headline = 'Gates passed — eligible for small live test';
    summary =
      'Your live paper record clears sample size, calibration, ROI, and fill checks. Start small with the downloaded DRY_RUN scaffold first.';
  } else if (passedCount >= 4 && record.n >= 15 && failedCount <= 1) {
    overall = 'caution';
    headline = 'Approaching readiness — gather more evidence';
    summary =
      'Early metrics look encouraging, though more settled live calls are needed to confirm edge stability across regimes.';
  }

  return {
    overall,
    headline,
    summary,
    passedCount,
    totalChecks: checks.length,
    scorePct,
    checks,
    makerStats,
  };
}

export function runBacktest(candlesRaw: Candle[], req: BacktestRequest): BacktestResponse {
  const candles = [...candlesRaw].sort((a, b) => a.t - b.t);
  const spread = clamp(req.assumedSpread, 0.01, 0.08);
  const entryMinute = Math.round(clamp(req.entryMinute, 2, 12));
  const minutesLeft = 15 - entryMinute;
  const bankroll = Math.max(50, req.bankroll || 1000);

  const byTime = new Map<number, Candle>();
  for (const c of candles) byTime.set(c.t, c);

  const windowStarts: number[] = [];
  if (candles.length > 0) {
    const firstAligned = Math.ceil(candles[0].t / 900) * 900;
    const lastAligned = Math.floor(candles[candles.length - 1].t / 900) * 900;
    for (let ws = firstAligned; ws < lastAligned; ws += 900) {
      const entryT = ws + entryMinute * 60;
      const hasEntry = byTime.has(entryT) || candles.some((c) => c.t >= entryT - 60 && c.t <= entryT + 60);
      const settleCandles = candles.filter((c) => c.t >= ws + 14 * 60 && c.t < ws + 15 * 60);
      const priorCandles = candles.filter((c) => c.t <= entryT);
      if (hasEntry && settleCandles.length > 0 && priorCandles.length >= 35) {
        windowStarts.push(ws);
      }
    }
  }

  interface PreparedWindow {
    windowStart: number;
    openPrice: number;
    settleAvg: number;
    outcome: TradeSide;
    entryPrice: number;
    baselineUp: number;
    optimizedUp: number;
    synthMarketMid: number;
    yesAsk: number;
    noAsk: number;
  }

  const prepared: PreparedWindow[] = [];
  for (const ws of windowStarts) {
    const refCandle = byTime.get(ws - 60) || candles.filter((c) => c.t <= ws).slice(-1)[0];
    const entryT = ws + entryMinute * 60;
    const priorCandles = candles.filter((c) => c.t <= entryT).slice(-75);
    if (!refCandle || priorCandles.length < 30) continue;

    const openPrice = (refCandle.open + refCandle.high + refCandle.low + refCandle.close) / 4;
    const entryPrice = priorCandles[priorCandles.length - 1].close;
    const settleCandles = candles.filter((c) => c.t >= ws + 14 * 60 && c.t <= ws + 15 * 60);
    const settleAvg =
      settleCandles.length > 0
        ? settleCandles.reduce((a, b) => a + b.close, 0) / settleCandles.length
        : entryPrice;
    const outcome: TradeSide = settleAvg >= openPrice ? 'Up' : 'Down';

    const probeCfg: AdvisorConfig = {
      ...DEFAULT_CONFIG,
      includeMomentum: true,
      includeOrderbook: false,
      includeLeadLag: false,
      useAutoCalibration: false,
    };
    const breakdown = computeModelBreakdown({
      candles: priorCandles,
      price: entryPrice,
      ref: openPrice,
      minutesLeft,
      yesAsk: 0.51,
      noAsk: 0.51,
      config: probeCfg,
      orderbook: null,
    });

    const synthMarketMid = clamp(
      0.5 *
        normalCdf(
          Math.log(entryPrice / openPrice) /
            (breakdown.baselineSigma * Math.sqrt(Math.max(minutesLeft, 1)))
        ) +
        0.5 * 0.5,
      0.06,
      0.94
    );
    const yesAsk = clamp(synthMarketMid + spread / 2, 0.02, 0.98);
    const noAsk = clamp(1 - synthMarketMid + spread / 2, 0.02, 0.98);

    prepared.push({
      windowStart: ws,
      openPrice,
      settleAvg,
      outcome,
      entryPrice,
      baselineUp: breakdown.baselineUp,
      optimizedUp: breakdown.optimizedUp,
      synthMarketMid,
      yesAsk,
      noAsk,
    });
  }

  function evalStrategy(params: {
    id: string;
    label: string;
    modelMode: 'baseline' | 'optimized';
    orderMode: OrderMode;
    minEdge: number;
    kellyFraction: number;
    modelWeight: number;
  }): BacktestStrategyResult {
    let equity = bankroll;
    let peak = bankroll;
    let maxDd = 0;
    let wins = 0;
    let trades = 0;
    let skipped = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let edgeSum = 0;
    let brierSum = 0;
    let logLossSum = 0;
    const returnsPerTrade: number[] = [];
    const equityCurve: Array<{ window: number; label: string; equity: number }> = [
      { window: 0, label: 'Start', equity: bankroll },
    ];

    prepared.forEach((w, idx) => {
      const mUp = params.modelMode === 'baseline' ? w.baselineUp : w.optimizedUp;
      const pUp = clamp(
        params.modelWeight * mUp + (1 - params.modelWeight) * w.synthMarketMid,
        0.02,
        0.98
      );
      const y = w.outcome === 'Up' ? 1 : 0;
      brierSum += Math.pow(pUp - y, 2);
      logLossSum += -(y * Math.log(pUp) + (1 - y) * Math.log(1 - pUp));

      const upPrice =
        params.orderMode === 'maker'
          ? clamp(w.yesAsk - Math.min(0.01, spread * 0.5), 0.02, 0.98)
          : w.yesAsk;
      const downPrice =
        params.orderMode === 'maker'
          ? clamp(w.noAsk - Math.min(0.01, spread * 0.5), 0.02, 0.98)
          : w.noAsk;
      const upCost = totalCost(upPrice, params.orderMode);
      const downCost = totalCost(downPrice, params.orderMode);
      const fillDiscount = params.orderMode === 'maker' ? 0.78 : 1.0;
      const rawUpEdge = pUp - upCost;
      const rawDownEdge = 1 - pUp - downCost;
      const upEdge = rawUpEdge > 0 ? rawUpEdge * fillDiscount : rawUpEdge;
      const downEdge = rawDownEdge > 0 ? rawDownEdge * fillDiscount : rawDownEdge;

      const bestSide: TradeSide = upEdge >= downEdge ? 'Up' : 'Down';
      const bestEdge = bestSide === 'Up' ? upEdge : downEdge;
      const bestCost = bestSide === 'Up' ? upCost : downCost;

      if (bestEdge >= params.minEdge && bestCost < 0.99) {
        const stakeFrac = clamp(params.kellyFraction * (bestEdge / (1 - bestCost)), 0, 0.05);
        const won = bestSide === w.outcome;
        const ret = won ? stakeFrac * ((1 - bestCost) / bestCost) : -stakeFrac;
        equity += equity * ret;
        trades++;
        edgeSum += bestEdge;
        returnsPerTrade.push(ret);
        if (won) {
          wins++;
          grossWin += Math.abs(ret);
        } else {
          grossLoss += Math.abs(ret);
        }
      } else {
        skipped++;
      }

      if (equity > peak) peak = equity;
      const dd = peak > 0 ? (peak - equity) / peak : 0;
      if (dd > maxDd) maxDd = dd;

      const label = new Date(w.windowStart * 1000).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
      equityCurve.push({ window: idx + 1, label, equity: Math.round(equity * 100) / 100 });
    });

    const meanRet =
      returnsPerTrade.length > 0
        ? returnsPerTrade.reduce((a, b) => a + b, 0) / returnsPerTrade.length
        : 0;
    const stdRet = pstdev(returnsPerTrade);
    const sharpe = stdRet > 1e-6 ? (meanRet / stdRet) * Math.sqrt(Math.max(trades, 1)) : 0;
    const pnlUsd = equity - bankroll;

    return {
      id: params.id,
      label: params.label,
      modelMode: params.modelMode,
      orderMode: params.orderMode,
      minEdge: params.minEdge,
      kellyFraction: params.kellyFraction,
      modelWeight: params.modelWeight,
      trades,
      skipped,
      winRate: trades > 0 ? wins / trades : 0,
      avgEdge: trades > 0 ? edgeSum / trades : 0,
      brierScore: prepared.length > 0 ? brierSum / prepared.length : 0.25,
      logLoss: prepared.length > 0 ? logLossSum / prepared.length : 0.693,
      roiPct: bankroll > 0 ? pnlUsd / bankroll : 0,
      pnlUsd,
      maxDrawdownPct: maxDd,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.9 : null,
      sharpe,
      equityCurve,
    };
  }

  const baseline = evalStrategy({
    id: 'baseline-taker',
    label: 'Original Raphael (Baseline)',
    modelMode: 'baseline',
    orderMode: 'taker',
    minEdge: 0.03,
    kellyFraction: 0.25,
    modelWeight: 0.5,
  });

  const optimized = evalStrategy({
    id: 'optimized-default',
    label: 'Optimized Engine (EWMA + Fat-Tail)',
    modelMode: 'optimized',
    orderMode: req.orderMode,
    minEdge: 0.025,
    kellyFraction: 0.3,
    modelWeight: 0.6,
  });

  const allResults: BacktestStrategyResult[] = [];
  for (const modelMode of ['baseline', 'optimized'] as const) {
    for (const orderMode of ['taker', 'maker'] as const) {
      for (const minEdge of [0.015, 0.02, 0.03, 0.04, 0.05]) {
        for (const kellyFraction of [0.2, 0.3, 0.4]) {
          for (const modelWeight of [0.5, 0.65, 0.8]) {
            allResults.push(
              evalStrategy({
                id: `${modelMode}-${orderMode}-${minEdge}-${kellyFraction}-${modelWeight}`,
                label: `${modelMode === 'optimized' ? 'Optimized' : 'Baseline'} · ${orderMode === 'maker' ? 'Maker' : 'Taker'} · ${Math.round(minEdge * 1000) / 10}¢ · ${Math.round(kellyFraction * 100)}%K`,
                modelMode,
                orderMode,
                minEdge,
                kellyFraction,
                modelWeight,
              })
            );
          }
        }
      }
    }
  }

  const scored = [...allResults].sort((a, b) => {
    const aValid = a.trades >= 3 ? 1 : 0;
    const bValid = b.trades >= 3 ? 1 : 0;
    if (aValid !== bValid) return bValid - aValid;
    const scoreA = a.roiPct * 100 + a.sharpe * 0.4 - a.maxDrawdownPct * 20 - a.brierScore * 5;
    const scoreB = b.roiPct * 100 + b.sharpe * 0.4 - b.maxDrawdownPct * 20 - b.brierScore * 5;
    return scoreB - scoreA;
  });

  const topConfigs = scored.slice(0, 6);
  const winner = topConfigs[0] || optimized;

  const calSamples: Array<{ predicted: number; won: boolean }> = [];
  const windowDetails: BacktestWindowDetail[] = prepared.map((w) => {
    const pUp = clamp(
      winner.modelWeight * (winner.modelMode === 'baseline' ? w.baselineUp : w.optimizedUp) +
        (1 - winner.modelWeight) * w.synthMarketMid,
      0.02,
      0.98
    );
    const upPrice =
      winner.orderMode === 'maker'
        ? clamp(w.yesAsk - Math.min(0.01, spread * 0.5), 0.02, 0.98)
        : w.yesAsk;
    const downPrice =
      winner.orderMode === 'maker'
        ? clamp(w.noAsk - Math.min(0.01, spread * 0.5), 0.02, 0.98)
        : w.noAsk;
    const fd = winner.orderMode === 'maker' ? 0.78 : 1.0;
    const uRaw = pUp - totalCost(upPrice, winner.orderMode);
    const dRaw = 1 - pUp - totalCost(downPrice, winner.orderMode);
    const upEdge = uRaw > 0 ? uRaw * fd : uRaw;
    const downEdge = dRaw > 0 ? dRaw * fd : dRaw;
    const bestSide: TradeSide = upEdge >= downEdge ? 'Up' : 'Down';
    const bestEdge = bestSide === 'Up' ? upEdge : downEdge;
    const bestCost =
      bestSide === 'Up'
        ? totalCost(upPrice, winner.orderMode)
        : totalCost(downPrice, winner.orderMode);
    const won = bestSide === w.outcome;
    const stake =
      bestEdge >= winner.minEdge ? clamp(winner.kellyFraction * (bestEdge / (1 - bestCost)), 0, 0.05) : 0;
    const pnlPct = stake > 0 ? (won ? stake * ((1 - bestCost) / bestCost) : -stake) : 0;
    calSamples.push({
      predicted: Math.max(pUp, 1 - pUp),
      won: (pUp >= 0.5 ? 'Up' : 'Down') === w.outcome,
    });
    return {
      windowStart: w.windowStart,
      openPrice: w.openPrice,
      settleAvg: w.settleAvg,
      outcome: w.outcome,
      entryPrice: w.entryPrice,
      baselineUp: w.baselineUp,
      optimizedUp: w.optimizedUp,
      bestSide,
      bestEdge,
      won,
      pnlPct,
    };
  });

  return {
    asset: req.asset,
    candlesUsed: candles.length,
    windowsEvaluated: prepared.length,
    rangeStart: candles[0]?.t || 0,
    rangeEnd: candles[candles.length - 1]?.t || 0,
    assumedSpread: spread,
    entryMinute,
    orderMode: req.orderMode,
    baseline,
    optimized,
    topConfigs,
    recommendedConfig: {
      modelMode: winner.modelMode,
      orderMode: winner.orderMode,
      minEdge: winner.minEdge,
      kellyFraction: winner.kellyFraction,
      modelWeight: winner.modelWeight,
    },
    windows: windowDetails.reverse(),
    calibration: computeCalibrationBuckets(calSamples),
    disclaimer:
      'Uses real Coinbase 1-minute candles with synthetic spreads and fill-discounted maker execution. Confirm edge against live settled snapshots in the Journal.',
  };
}
