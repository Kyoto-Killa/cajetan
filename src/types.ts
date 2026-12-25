export type AssetSymbol = 'BTC' | 'ETH' | 'SOL' | 'DOGE';
export type ModelMode = 'baseline' | 'optimized';
export type OrderMode = 'taker' | 'maker';
export type SignalCall = 'Wait' | 'Hold' | 'Skip' | 'Up' | 'Down';
export type TradeSide = 'Up' | 'Down';
export type MarketRegime = 'Calm Chop' | 'Trending' | 'Volatile' | 'Jump Risk';

export interface Candle {
  t: number; // unix seconds
  low: number;
  high: number;
  open: number;
  close: number;
  volume: number;
}

export interface AdvisorConfig {
  bankroll: number;
  minEdge: number; // e.g. 0.03 (3 cents)
  kellyFraction: number; // e.g. 0.25 (quarter kelly)
  maxStake: number; // e.g. 0.02 (2% of bankroll per trade)
  maxTotalExposure: number; // e.g. 0.05 (5% max simultaneous across BTC/ETH/SOL)
  dailyStop: number; // e.g. 0.05 (5% daily drawdown)
  modelWeight: number; // 0..1 trust in model vs Kalshi mid
  confirmSeconds: number; // seconds edge must persist before calling
  minMinutesLeft: number; // default 2
  maxMinutesLeft: number; // default 12
  maxSpread: number; // default 0.04
  modelMode: ModelMode;
  orderMode: OrderMode;
  autoRecord: boolean;
  includeMomentum: boolean;
  includeOrderbook: boolean;
  includeLeadLag: boolean;
  useAutoCalibration: boolean;
  useDrawdownGuard: boolean;
  useMLHybrid: boolean;
  mlWeight: number; // 0..0.6 weight given to trained ML hybrid vs vol model
  activeAsset: AssetSymbol;
}

export type FillStatus = 'filled' | 'resting' | 'expired';

export interface CallRecord {
  time: number;
  ticker: string;
  asset: AssetSymbol;
  side: TradeSide;
  chance: number;
  cost: number;
  stake: number;
  result: '' | 'yes' | 'no';
  orderMode?: OrderMode;
  modelMode?: ModelMode;
  edge?: number;
  manual?: boolean;
  limitPrice?: number;
  fillStatus?: FillStatus;
  filledAt?: number;
  spotAtEntry?: number;
  spotAfterFill?: number;
  adverseSelectionBps?: number;
}

export interface TradePrint {
  id: string;
  ticker: string;
  time: number; // unix sec
  yesPrice: number;
  noPrice: number;
  count: number;
  takerSide: string;
}

export interface MakerFillStats {
  totalMakerCalls: number;
  filledCount: number;
  restingCount: number;
  expiredCount: number;
  fillRate: number | null;
  avgAdverseSelectionBps: number | null;
}

export interface ReadinessCheck {
  id: string;
  label: string;
  current: string;
  target: string;
  status: 'pass' | 'warn' | 'fail';
  progress: number; // 0..1
  detail: string;
}

export interface ReadinessReport {
  overall: 'not_ready' | 'caution' | 'ready';
  headline: string;
  summary: string;
  passedCount: number;
  totalChecks: number;
  scorePct: number;
  checks: ReadinessCheck[];
  makerStats: MakerFillStats;
}

export interface FeatureImportance {
  name: string;
  importance: number; // 0..1 normalized
}

export interface OnlineLRState {
  weights: number[];
  bias: number;
  updates: number;
  learningRate: number;
  l2: number;
  recentBrier: number | null;
  baselineBrier: number | null;
}

export interface MLLivePrediction {
  volUp: number;
  gbdtUp: number;
  onlineLrUp: number;
  consensusUp: number;
  mlWeightApplied: number;
  agreement: 'Strong Up' | 'Strong Down' | 'Mixed';
}

export interface MLAssetState {
  asset: AssetSymbol;
  trainedAt: number;
  sampleCount: number;
  validationCount: number;
  gbdtAccuracy: number | null;
  gbdtBrier: number | null;
  gbdtBrierCI: number | null;
  volBrier: number | null;
  brierSkill: number | null;
  gatePassed: boolean;
  gateReason: string;
  featureImportances: FeatureImportance[];
  onlineLR: OnlineLRState;
  livePrediction: MLLivePrediction | null;
}

export interface WhaleSummary {
  whaleCount: number;
  largestNotionalUsd: number;
  whaleBias: 'Up' | 'Down' | 'Neutral';
  upWhaleUsd: number;
  downWhaleUsd: number;
  summary: string;
}

export interface SnapshotRow {
  time: number;
  ticker: string;
  asset: AssetSymbol;
  minutesLeft: number;
  price: number;
  ref: number;
  sigma: number;
  yesAsk: number;
  noAsk: number;
  modelUp: number;
  optimizedUp: number;
  spread: number;
  regime?: MarketRegime;
}

export interface CalibrationBucket {
  label: string;
  low: number;
  high: number;
  count: number;
  avgPredicted: number;
  actualWinRate: number;
}

export interface PlattCalibration {
  active: boolean;
  sampleCount: number;
  minSamples: number;
  alpha: number; // intercept shift in log-odds
  beta: number; // slope scale in log-odds
}

export interface PerformanceRecord {
  n: number;
  openCount: number;
  openExposurePct: number;
  openExposureUsd: number;
  won: number;
  said: number;
  pnlPct: number;
  pnlUsd: number;
  todayPnlPct: number;
  todayPnlUsd: number;
  profitFactor: number | null;
  brierScore: number | null;
  logLoss: number | null;
  maxDrawdownPct: number;
  avgEdge: number;
  streak: number; // positive = wins, negative = losses
  drawdownThrottle: number; // 0.35..1.0 scaling applied to Kelly
  calibration: CalibrationBucket[];
  platt: PlattCalibration;
}

export interface VenueQuote {
  venue: 'Coinbase' | 'Kraken' | 'Bitstamp';
  price: number | null;
  updatedAt: number;
  basisBps: number | null;
}

export interface CompositeIndex {
  price: number;
  venuesActive: number;
  maxSpreadBps: number;
  venues: VenueQuote[];
}

export interface OrderbookLevel {
  price: number;
  size: number;
}

export interface VwapFill {
  topPrice: number;
  vwapPrice: number;
  slippage: number;
  contracts: number;
  filledFully: boolean;
  levelsUsed: number;
}

export interface OrderbookSummary {
  yesBidDepth: number;
  noBidDepth: number;
  imbalance: number; // -1..+1 (positive = more YES buy demand)
  topYesBid: number;
  topNoBid: number;
  topYesSize: number;
  topNoSize: number;
  yesLevels: OrderbookLevel[];
  noLevels: OrderbookLevel[];
  upAskLadder: OrderbookLevel[]; // derived from NO bids (1 - noBid)
  downAskLadder: OrderbookLevel[]; // derived from YES bids (1 - yesBid)
}

export interface RegimeInfo {
  regime: MarketRegime;
  volRatio: number; // short vol / 60m vol
  efficiencyRatio: number; // 0 = pure chop, 1 = clean trend
  atrPct: number;
  edgeMultiplier: number; // dynamic edge cushion multiplier
  note: string;
}

export interface SettlementTracker {
  inFinalMinute: boolean;
  secondsRemaining: number;
  lockedFraction: number; // 0..1 of the 60s window already elapsed
  runningAvg: number | null;
  requiredPriceToFlip: number | null;
  samples: number;
  currentLeading: TradeSide | null;
}

export interface CrossAssetSignals {
  corrBtcEth: number | null;
  corrBtcSol: number | null;
  corrEthSol: number | null;
  btcMomentum3mPct: number | null;
  leadLagAdjZ: number; // applied to ETH/SOL
  correlatedOpenWarning: boolean;
}

export interface SideQuote {
  side: TradeSide;
  probability: number;
  rawProbability: number;
  ask: number;
  vwapAsk: number;
  slippage: number;
  filledFully: boolean;
  makerPrice: number;
  makerFillProb: number;
  takerFee: number;
  makerFee: number;
  takerCost: number;
  makerCost: number;
  takerEdge: number;
  makerEdgeRaw: number;
  makerEdge: number; // fill-probability weighted EV edge
  activeCost: number;
  activeEdge: number;
  breakevenWinRate: number;
  maxProfitablePrice: number;
  kellyFull: number;
  kellyAdjusted: number;
  kellyStakePct: number;
  expectedValuePerDollar: number;
}

export interface LadderRow {
  price: number;
  fee: number;
  totalCost: number;
  edge: number;
  breakeven: number;
  evPerDollar: number;
  roiIfWin: number;
  isCurrentAsk: boolean;
  isMaxProfitable: boolean;
}

export interface ModelBreakdown {
  baselineUp: number;
  optimizedUp: number;
  rawBlendedUp: number;
  calibratedUp: number;
  calibrationApplied: boolean;
  baselineSigma: number;
  ewmaSigma: number;
  parkinsonSigma: number;
  blendedSigma: number;
  twapMinutesEff: number;
  driftAdjustment: number;
  orderbookAdjustment: number;
  leadLagAdjustment: number;
  tailDampening: number;
  zScore: number;
  marketImpliedUp: number;
  finalUp: number;
}

export interface AssetSnapshot {
  asset: AssetSymbol;
  seriesTicker: string;
  productId: string;
  ticker: string | null;
  title: string | null;
  call: SignalCall;
  sizeText: string;
  why: string;
  openTime: number | null;
  closeTime: number | null;
  updatedAt: number;
  priceFedAt: number;
  minutesLeft: number | null;
  price: number | null; // composite index price
  coinbasePrice: number | null;
  composite: CompositeIndex | null;
  startRef: number | null;
  targetStrike: number | null;
  yesAsk: number | null;
  noAsk: number | null;
  yesBid: number | null;
  noBid: number | null;
  spread: number | null;
  effectiveMinEdge: number;
  volume: number | null;
  openInterest: number | null;
  lean: TradeSide | null;
  bestEdge: number | null;
  bestCost: number | null;
  evPerDollar: number | null;
  recommendedStakePct: number;
  recommendedStakeUsd: number;
  expectedProfitUsd: number;
  recommendedSide: TradeSide | null;
  recommendedLimitPrice: number | null;
  recommendedReturnPct: number | null;
  recommendedEvPerDollar: number | null;
  recommendedEdge: number | null;
  lockSecondsLeft: number;
  confirmElapsed: number;
  confirmRequired: number;
  flippedWarning: boolean;
  exposureCapped: boolean;
  alreadyCalled: CallRecord | null;
  orderbook: OrderbookSummary | null;
  regime: RegimeInfo | null;
  settlement: SettlementTracker | null;
  models: ModelBreakdown | null;
  quotes: {
    up: SideQuote;
    down: SideQuote;
  } | null;
  ladder: {
    up: LadderRow[];
    down: LadderRow[];
  } | null;
  history: Candle[];
  sparkline: number[];
  recentTrades: TradePrint[];
  whales: WhaleSummary | null;
  ml: MLLivePrediction | null;
  error: string | null;
}

export interface LeaderboardEntry {
  asset: AssetSymbol;
  ticker: string | null;
  call: SignalCall;
  lean: TradeSide | null;
  bestEdge: number | null;
  takerEdge: number | null;
  makerEdge: number | null;
  evPerDollar: number | null;
  spread: number | null;
  minutesLeft: number | null;
  finalUp: number | null;
  price: number | null;
  changePct: number | null;
  regime: MarketRegime | null;
  expectedProfitUsd: number;
  recommendedStakeUsd: number;
  recommendedLimitPrice: number | null;
  recommendedReturnPct: number | null;
  sparkline: number[];
}

export interface AdvisorState {
  serverTime: number;
  config: AdvisorConfig;
  activeAsset: AssetSymbol;
  assets: Record<AssetSymbol, AssetSnapshot>;
  crossAsset: CrossAssetSignals;
  leaderboard: LeaderboardEntry[];
  recentCalls: CallRecord[];
  record: PerformanceRecord;
  readiness: ReadinessReport;
  mlByAsset: Record<AssetSymbol, MLAssetState>;
  statsSummary: string;
  snapshotCount: number;
}

export interface BacktestRequest {
  asset: AssetSymbol;
  bankroll: number;
  assumedSpread: number;
  entryMinute: number;
  orderMode: OrderMode;
}

export interface BacktestStrategyResult {
  id: string;
  label: string;
  modelMode: ModelMode;
  orderMode: OrderMode;
  minEdge: number;
  kellyFraction: number;
  modelWeight: number;
  trades: number;
  skipped: number;
  winRate: number;
  avgEdge: number;
  brierScore: number;
  logLoss: number;
  roiPct: number;
  pnlUsd: number;
  maxDrawdownPct: number;
  profitFactor: number | null;
  sharpe: number;
  equityCurve: Array<{ window: number; label: string; equity: number }>;
}

export interface BacktestWindowDetail {
  windowStart: number;
  openPrice: number;
  settleAvg: number;
  outcome: 'Up' | 'Down';
  entryPrice: number;
  baselineUp: number;
  optimizedUp: number;
  bestSide: TradeSide;
  bestEdge: number;
  won: boolean;
  pnlPct: number;
}

export interface BacktestResponse {
  asset: AssetSymbol;
  candlesUsed: number;
  windowsEvaluated: number;
  rangeStart: number;
  rangeEnd: number;
  assumedSpread: number;
  entryMinute: number;
  orderMode: OrderMode;
  baseline: BacktestStrategyResult;
  optimized: BacktestStrategyResult;
  topConfigs: BacktestStrategyResult[];
  recommendedConfig: {
    modelMode: ModelMode;
    orderMode: OrderMode;
    minEdge: number;
    kellyFraction: number;
    modelWeight: number;
  };
  windows: BacktestWindowDetail[];
  calibration: CalibrationBucket[];
  disclaimer: string;
}
