import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  ASSET_META,
  DEFAULT_CONFIG,
  buildPriceLadder,
  buildSideQuote,
  clamp,
  computeCrossAssetSignals,
  computeModelBreakdown,
  computePerformanceRecord,
  computeReadinessReport,
  detectRegime,
  formatStatsSummary,
  runBacktest,
  totalCost,
} from './lib/quant.ts';
import {
  FEATURE_NAMES,
  analyzeWhalePrints,
  createInitialOnlineLR,
  extractFeatures,
  predictGBDT,
  predictOnlineLR,
  trainAssetML,
  updateOnlineLR,
} from './lib/ml.ts';
import type { GBDTModel } from './lib/ml.ts';
import { buildTraderScript } from './lib/traderScript.ts';
import type {
  AdvisorConfig,
  AdvisorState,
  AssetSnapshot,
  AssetSymbol,
  CallRecord,
  Candle,
  CompositeIndex,
  CrossAssetSignals,
  FillStatus,
  MLAssetState,
  OrderbookLevel,
  OrderbookSummary,
  OrderMode,
  SettlementTracker,
  SnapshotRow,
  TradePrint,
  TradeSide,
  VenueQuote,
} from './src/types.ts';

const KALSHI_BASE = 'https://api.elections.kalshi.com/trade-api/v2';
const COINBASE_BASE = 'https://api.exchange.coinbase.com';
const KRAKEN_TICKER_URL = 'https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD,SOLUSD,XDGUSD';
const BITSTAMP_BASE = 'https://www.bitstamp.net/api/v2/ticker';
const ASSETS: AssetSymbol[] = ['BTC', 'ETH', 'SOL', 'DOGE'];

function fmtSpot(n: number): string {
  return Math.abs(n) > 0 && Math.abs(n) < 1 ? n.toFixed(6) : n.toFixed(2);
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CALLS_CSV = path.join(DATA_DIR, 'calls.csv');
const SNAPS_CSV = path.join(DATA_DIR, 'snapshots.csv');
const CONFIG_JSON = path.join(DATA_DIR, 'config.json');
const ML_STATE_JSON = path.join(DATA_DIR, 'ml_state.json');

const CALL_FIELDS = [
  'time',
  'ticker',
  'side',
  'chance',
  'cost',
  'stake',
  'result',
  'asset',
  'order_mode',
  'model_mode',
  'edge',
  'manual',
  'limit_price',
  'fill_status',
  'filled_at',
  'spot_at_entry',
  'adverse_bps',
];

const SNAP_FIELDS = [
  'time',
  'ticker',
  'minutes_left',
  'price',
  'ref',
  'sigma',
  'yes_ask',
  'no_ask',
  'model_up',
  'optimized_up',
  'asset',
  'spread',
  'regime',
];

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function csvEscape(v: string | number | boolean | undefined | null): string {
  const s = v === undefined || v === null ? '' : String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function atomicWrite(targetPath: string, content: string): void {
  ensureDataDir();
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid file path.');
  }
  const tmp = `${resolved}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, resolved);
}

function inferAssetFromTicker(ticker: string): AssetSymbol {
  if (ticker.startsWith('KXETH')) return 'ETH';
  if (ticker.startsWith('KXSOL')) return 'SOL';
  if (ticker.startsWith('KXDOGE')) return 'DOGE';
  return 'BTC';
}

function isValidAsset(value: unknown): value is AssetSymbol {
  return value === 'BTC' || value === 'ETH' || value === 'SOL' || value === 'DOGE';
}

function sanitizeConfig(raw: Partial<AdvisorConfig>, base: AdvisorConfig): AdvisorConfig {
  const modelMode =
    raw.modelMode === 'baseline'
      ? 'baseline'
      : raw.modelMode === 'optimized'
        ? 'optimized'
        : base.modelMode;
  const orderMode =
    raw.orderMode === 'maker' ? 'maker' : raw.orderMode === 'taker' ? 'taker' : base.orderMode;
  const activeAsset = isValidAsset(raw.activeAsset) ? raw.activeAsset : base.activeAsset;
  const minMinutesLeft = clamp(Number(raw.minMinutesLeft ?? base.minMinutesLeft), 0.5, 10);
  const maxMinutesLeft = clamp(
    Number(raw.maxMinutesLeft ?? base.maxMinutesLeft),
    Math.max(minMinutesLeft + 1, 2),
    14.5
  );
  const maxStake = Math.round(clamp(Number(raw.maxStake ?? base.maxStake), 0.005, 0.25) * 1000) / 1000;

  return {
    bankroll: Math.round(clamp(Number(raw.bankroll ?? base.bankroll), 10, 10_000_000) * 100) / 100,
    minEdge: Math.round(clamp(Number(raw.minEdge ?? base.minEdge), 0.005, 0.25) * 1000) / 1000,
    kellyFraction: Math.round(clamp(Number(raw.kellyFraction ?? base.kellyFraction), 0.05, 1.0) * 100) / 100,
    maxStake,
    maxTotalExposure:
      Math.round(
        clamp(Number(raw.maxTotalExposure ?? base.maxTotalExposure), maxStake, 0.5) * 1000
      ) / 1000,
    dailyStop: Math.round(clamp(Number(raw.dailyStop ?? base.dailyStop), 0.01, 0.5) * 1000) / 1000,
    modelWeight: Math.round(clamp(Number(raw.modelWeight ?? base.modelWeight), 0, 1) * 100) / 100,
    confirmSeconds: Math.round(clamp(Number(raw.confirmSeconds ?? base.confirmSeconds), 0, 120)),
    minMinutesLeft,
    maxMinutesLeft,
    maxSpread: Math.round(clamp(Number(raw.maxSpread ?? base.maxSpread), 0.01, 0.2) * 1000) / 1000,
    modelMode,
    orderMode,
    autoRecord: typeof raw.autoRecord === 'boolean' ? raw.autoRecord : base.autoRecord,
    includeMomentum: typeof raw.includeMomentum === 'boolean' ? raw.includeMomentum : base.includeMomentum,
    includeOrderbook: typeof raw.includeOrderbook === 'boolean' ? raw.includeOrderbook : base.includeOrderbook,
    includeLeadLag: typeof raw.includeLeadLag === 'boolean' ? raw.includeLeadLag : base.includeLeadLag,
    useAutoCalibration:
      typeof raw.useAutoCalibration === 'boolean' ? raw.useAutoCalibration : base.useAutoCalibration,
    useDrawdownGuard:
      typeof raw.useDrawdownGuard === 'boolean' ? raw.useDrawdownGuard : base.useDrawdownGuard,
    useMLHybrid: typeof raw.useMLHybrid === 'boolean' ? raw.useMLHybrid : base.useMLHybrid,
    mlWeight: Math.round(clamp(Number(raw.mlWeight ?? base.mlWeight), 0, 0.6) * 100) / 100,
    activeAsset,
  };
}

function loadConfig(): AdvisorConfig {
  ensureDataDir();
  if (!fs.existsSync(CONFIG_JSON)) return { ...DEFAULT_CONFIG };
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_JSON, 'utf8')) as Partial<AdvisorConfig>;
    return sanitizeConfig(raw, DEFAULT_CONFIG);
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function saveConfig(cfg: AdvisorConfig): void {
  atomicWrite(CONFIG_JSON, JSON.stringify(cfg, null, 2));
}

function loadCalls(): CallRecord[] {
  ensureDataDir();
  if (!fs.existsSync(CALLS_CSV)) return [];
  const text = fs.readFileSync(CALLS_CSV, 'utf8').trim();
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  const headers = parseCsvLine(lines[0]);
  const rows: CallRecord[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cols = parseCsvLine(lines[i]);
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cols[idx] ?? '';
    });
    const side = rec.side === 'Down' ? 'Down' : 'Up';
    const result = rec.result === 'yes' || rec.result === 'no' ? rec.result : '';
    const ticker = rec.ticker || '';
    const asset = isValidAsset(rec.asset) ? rec.asset : inferAssetFromTicker(ticker);
    const fillStatus: FillStatus | undefined =
      rec.fill_status === 'resting' || rec.fill_status === 'expired' || rec.fill_status === 'filled'
        ? rec.fill_status
        : undefined;
    rows.push({
      time: Number(rec.time) || 0,
      ticker,
      asset,
      side,
      chance: Number(rec.chance) || 0.5,
      cost: Number(rec.cost) || 0.5,
      stake: Number(rec.stake) || 0.01,
      result,
      orderMode: rec.order_mode === 'maker' ? 'maker' : 'taker',
      modelMode: rec.model_mode === 'baseline' ? 'baseline' : 'optimized',
      edge: rec.edge ? Number(rec.edge) : undefined,
      manual: rec.manual === 'true',
      limitPrice: rec.limit_price ? Number(rec.limit_price) : undefined,
      fillStatus,
      filledAt: rec.filled_at ? Number(rec.filled_at) : undefined,
      spotAtEntry: rec.spot_at_entry ? Number(rec.spot_at_entry) : undefined,
      adverseSelectionBps: rec.adverse_bps ? Number(rec.adverse_bps) : undefined,
    });
  }
  return rows;
}

function saveCalls(rows: CallRecord[]): void {
  const lines = [CALL_FIELDS.join(',')];
  for (const r of rows) {
    lines.push(
      [
        Math.round(r.time),
        csvEscape(r.ticker),
        r.side,
        r.chance.toFixed(4),
        r.cost.toFixed(4),
        r.stake.toFixed(4),
        r.result,
        r.asset,
        r.orderMode || 'taker',
        r.modelMode || 'optimized',
        typeof r.edge === 'number' && Number.isFinite(r.edge) ? r.edge.toFixed(4) : '',
        r.manual ? 'true' : 'false',
        typeof r.limitPrice === 'number' && Number.isFinite(r.limitPrice) ? r.limitPrice.toFixed(4) : '',
        r.fillStatus || '',
        typeof r.filledAt === 'number' && Number.isFinite(r.filledAt) ? Math.round(r.filledAt) : '',
        typeof r.spotAtEntry === 'number' && Number.isFinite(r.spotAtEntry) ? fmtSpot(r.spotAtEntry) : '',
        typeof r.adverseSelectionBps === 'number' && Number.isFinite(r.adverseSelectionBps)
          ? r.adverseSelectionBps.toFixed(2)
          : '',
      ].join(',')
    );
  }
  atomicWrite(CALLS_CSV, lines.join('\n') + '\n');
}

function appendSnapshot(row: SnapshotRow): void {
  ensureDataDir();
  const exists = fs.existsSync(SNAPS_CSV);
  const line = [
    Math.round(row.time),
    csvEscape(row.ticker),
    row.minutesLeft.toFixed(2),
    fmtSpot(row.price),
    fmtSpot(row.ref),
    row.sigma.toFixed(6),
    row.yesAsk.toFixed(4),
    row.noAsk.toFixed(4),
    row.modelUp.toFixed(4),
    row.optimizedUp.toFixed(4),
    row.asset,
    row.spread.toFixed(4),
    csvEscape(row.regime || ''),
  ].join(',');
  if (!exists) {
    fs.writeFileSync(SNAPS_CSV, SNAP_FIELDS.join(',') + '\n' + line + '\n', 'utf8');
  } else {
    fs.appendFileSync(SNAPS_CSV, line + '\n', 'utf8');
  }
  snapshotMemory.push(row);
  if (snapshotMemory.length > 200) {
    snapshotMemory.splice(0, snapshotMemory.length - 200);
  }
  snapshotTotalCount++;
}

function loadRecentSnapshots(): { rows: SnapshotRow[]; total: number } {
  ensureDataDir();
  if (!fs.existsSync(SNAPS_CSV)) return { rows: [], total: 0 };
  const text = fs.readFileSync(SNAPS_CSV, 'utf8').trim();
  if (!text) return { rows: [], total: 0 };
  const lines = text.split(/\r?\n/);
  const total = Math.max(0, lines.length - 1);
  const headers = parseCsvLine(lines[0]);
  const start = Math.max(1, lines.length - 200);
  const rows: SnapshotRow[] = [];
  for (let i = start; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cols = parseCsvLine(lines[i]);
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cols[idx] ?? '';
    });
    const ticker = rec.ticker || '';
    rows.push({
      time: Number(rec.time) || 0,
      ticker,
      asset: isValidAsset(rec.asset) ? rec.asset : inferAssetFromTicker(ticker),
      minutesLeft: Number(rec.minutes_left) || 0,
      price: Number(rec.price) || 0,
      ref: Number(rec.ref) || 0,
      sigma: Number(rec.sigma) || 0,
      yesAsk: Number(rec.yes_ask) || 0,
      noAsk: Number(rec.no_ask) || 0,
      modelUp: Number(rec.model_up) || 0.5,
      optimizedUp: Number(rec.optimized_up || rec.model_up) || 0.5,
      spread: Number(rec.spread) || 0,
      regime:
        rec.regime === 'Trending' || rec.regime === 'Volatile' || rec.regime === 'Jump Risk'
          ? rec.regime
          : rec.regime === 'Calm Chop'
            ? 'Calm Chop'
            : undefined,
    });
  }
  return { rows, total };
}

async function fetchJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'cajetan-advisor', Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function parseCoinbaseCandles(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const candles: Candle[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const [t, low, high, open, close, volume] = row.map(Number);
    if (
      !Number.isFinite(t) ||
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      !Number.isFinite(open) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    candles.push({ t, low, high, open, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  candles.sort((a, b) => a.t - b.t);
  return candles;
}

interface KalshiMarket {
  ticker: string;
  title?: string;
  open_time: string;
  close_time: string;
  floor_strike?: number;
  yes_ask_dollars?: string;
  no_ask_dollars?: string;
  yes_bid_dollars?: string;
  no_bid_dollars?: string;
  volume_fp?: string;
  open_interest_fp?: string;
  result?: string;
}

interface KalshiOrderbookResp {
  orderbook_fp?: {
    yes_dollars?: Array<[string, string]>;
    no_dollars?: Array<[string, string]>;
  };
}

function parseOrderbook(resp: KalshiOrderbookResp): OrderbookSummary | null {
  const yes = resp.orderbook_fp?.yes_dollars || [];
  const no = resp.orderbook_fp?.no_dollars || [];
  if (yes.length === 0 && no.length === 0) return null;

  const parseSide = (arr: Array<[string, string]>): OrderbookLevel[] =>
    arr
      .map(([p, q]) => ({ price: Number(p), size: Number(q) }))
      .filter((x) => Number.isFinite(x.price) && Number.isFinite(x.size) && x.price > 0 && x.size >= 0)
      .sort((a, b) => b.price - a.price)
      .slice(0, 10);

  const yesLevels = parseSide(yes);
  const noLevels = parseSide(no);
  const yesBidDepth = yesLevels.slice(0, 6).reduce((a, b) => a + b.size, 0);
  const noBidDepth = noLevels.slice(0, 6).reduce((a, b) => a + b.size, 0);
  const totalDepth = yesBidDepth + noBidDepth;
  const imbalance = totalDepth > 0 ? (yesBidDepth - noBidDepth) / totalDepth : 0;

  // Buying YES fills against resting NO bids at price (1 - noBid)
  const upAskLadder: OrderbookLevel[] = noLevels
    .map((l) => ({ price: Math.round((1 - l.price) * 10000) / 10000, size: l.size }))
    .filter((l) => l.price > 0 && l.price < 1)
    .sort((a, b) => a.price - b.price);

  // Buying NO fills against resting YES bids at price (1 - yesBid)
  const downAskLadder: OrderbookLevel[] = yesLevels
    .map((l) => ({ price: Math.round((1 - l.price) * 10000) / 10000, size: l.size }))
    .filter((l) => l.price > 0 && l.price < 1)
    .sort((a, b) => a.price - b.price);

  return {
    yesBidDepth,
    noBidDepth,
    imbalance,
    topYesBid: yesLevels[0]?.price || 0,
    topNoBid: noLevels[0]?.price || 0,
    topYesSize: yesLevels[0]?.size || 0,
    topNoSize: noLevels[0]?.size || 0,
    yesLevels,
    noLevels,
    upAskLadder,
    downAskLadder,
  };
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function makeEmptySnapshot(asset: AssetSymbol): AssetSnapshot {
  const meta = ASSET_META[asset];
  return {
    asset,
    seriesTicker: meta.seriesTicker,
    productId: meta.productId,
    ticker: null,
    title: null,
    call: 'Wait',
    sizeText: '',
    why: 'Connecting to Coinbase, Kraken, Bitstamp, and Kalshi.',
    openTime: null,
    closeTime: null,
    updatedAt: 0,
    priceFedAt: 0,
    minutesLeft: null,
    price: null,
    coinbasePrice: null,
    composite: null,
    startRef: null,
    targetStrike: null,
    yesAsk: null,
    noAsk: null,
    yesBid: null,
    noBid: null,
    spread: null,
    effectiveMinEdge: DEFAULT_CONFIG.minEdge,
    volume: null,
    openInterest: null,
    lean: null,
    bestEdge: null,
    bestCost: null,
    evPerDollar: null,
    recommendedStakePct: 0,
    recommendedStakeUsd: 0,
    expectedProfitUsd: 0,
    recommendedSide: null,
    recommendedLimitPrice: null,
    recommendedReturnPct: null,
    recommendedEvPerDollar: null,
    recommendedEdge: null,
    lockSecondsLeft: 0,
    confirmElapsed: 0,
    confirmRequired: DEFAULT_CONFIG.confirmSeconds,
    flippedWarning: false,
    exposureCapped: false,
    alreadyCalled: null,
    orderbook: null,
    regime: null,
    settlement: null,
    models: null,
    quotes: null,
    ladder: null,
    history: [],
    sparkline: [],
    recentTrades: [],
    whales: null,
    ml: null,
    error: null,
  };
}

interface AssetLiveFeed {
  coinbasePrice: number | null;
  coinbaseAt: number;
  krakenPrice: number | null;
  krakenAt: number;
  bitstampPrice: number | null;
  bitstampAt: number;
  history: Candle[];
  lastSeedAt: number;
  settlementBuffer: Array<{ t: number; price: number }>;
}

let config: AdvisorConfig = loadConfig();
let calls: CallRecord[] = loadCalls();
const loadedSnaps = loadRecentSnapshots();
const snapshotMemory: SnapshotRow[] = loadedSnaps.rows;
let snapshotTotalCount = loadedSnaps.total;

const liveFeeds: Record<AssetSymbol, AssetLiveFeed> = {
  BTC: {
    coinbasePrice: null,
    coinbaseAt: 0,
    krakenPrice: null,
    krakenAt: 0,
    bitstampPrice: null,
    bitstampAt: 0,
    history: [],
    lastSeedAt: 0,
    settlementBuffer: [],
  },
  ETH: {
    coinbasePrice: null,
    coinbaseAt: 0,
    krakenPrice: null,
    krakenAt: 0,
    bitstampPrice: null,
    bitstampAt: 0,
    history: [],
    lastSeedAt: 0,
    settlementBuffer: [],
  },
  SOL: {
    coinbasePrice: null,
    coinbaseAt: 0,
    krakenPrice: null,
    krakenAt: 0,
    bitstampPrice: null,
    bitstampAt: 0,
    history: [],
    lastSeedAt: 0,
    settlementBuffer: [],
  },
  DOGE: {
    coinbasePrice: null,
    coinbaseAt: 0,
    krakenPrice: null,
    krakenAt: 0,
    bitstampPrice: null,
    bitstampAt: 0,
    history: [],
    lastSeedAt: 0,
    settlementBuffer: [],
  },
};

const snapshotsByAsset: Record<AssetSymbol, AssetSnapshot> = {
  BTC: makeEmptySnapshot('BTC'),
  ETH: makeEmptySnapshot('ETH'),
  SOL: makeEmptySnapshot('SOL'),
  DOGE: makeEmptySnapshot('DOGE'),
};

let latestCrossAsset: CrossAssetSignals = {
  corrBtcEth: null,
  corrBtcSol: null,
  corrEthSol: null,
  btcMomentum3mPct: null,
  leadLagAdjZ: 0,
  correlatedOpenWarning: false,
};

const signalSeen = new Map<string, number>();
const lastSnapWrite = new Map<AssetSymbol, number>();
const RECOMMENDATION_LOCK_SEC = 45;
const REQUOTE_PRICE_SHIFT = 0.05; // 5 cents
const REQUOTE_EDGE_FLIP = 0.04; // 4 cents
interface RecommendationLock {
  ticker: string;
  side: TradeSide;
  limitPrice: number;
  returnPct: number;
  evPerDollar: number;
  edge: number;
  lockedAt: number;
  lockUntil: number;
  why: string;
}
const recommendationLocks = new Map<AssetSymbol, RecommendationLock>();
const gbdtModels = new Map<AssetSymbol, GBDTModel>();
const lastTickerFeatures = new Map<string, { asset: AssetSymbol; features: number[]; marketMidUp: number }>();

function makeEmptyMLState(asset: AssetSymbol): MLAssetState {
  return {
    asset,
    trainedAt: 0,
    sampleCount: 0,
    validationCount: 0,
    gbdtAccuracy: null,
    gbdtBrier: null,
    gbdtBrierCI: null,
    volBrier: null,
    brierSkill: null,
    gatePassed: false,
    gateReason: 'Ready to train on live Coinbase history.',
    featureImportances: FEATURE_NAMES.map((name) => ({ name, importance: 1 / FEATURE_NAMES.length })),
    onlineLR: createInitialOnlineLR(),
    livePrediction: null,
  };
}

function loadMLState(): Record<AssetSymbol, MLAssetState> {
  const base: Record<AssetSymbol, MLAssetState> = {
    BTC: makeEmptyMLState('BTC'),
    ETH: makeEmptyMLState('ETH'),
    SOL: makeEmptyMLState('SOL'),
    DOGE: makeEmptyMLState('DOGE'),
  };
  try {
    if (!fs.existsSync(ML_STATE_JSON)) return base;
    const raw = JSON.parse(fs.readFileSync(ML_STATE_JSON, 'utf8')) as Partial<
      Record<AssetSymbol, Partial<MLAssetState>>
    >;
    for (const sym of ASSETS) {
      if (raw[sym]?.onlineLR && Array.isArray(raw[sym]!.onlineLR!.weights)) {
        base[sym].onlineLR = {
          ...createInitialOnlineLR(),
          ...raw[sym]!.onlineLR,
        };
      }
    }
  } catch {
    // ignore corrupt cache
  }
  return base;
}

const mlByAsset: Record<AssetSymbol, MLAssetState> = loadMLState();

function saveMLState(): void {
  ensureDataDir();
  const payload: Record<AssetSymbol, { onlineLR: MLAssetState['onlineLR']; trainedAt: number }> = {
    BTC: { onlineLR: mlByAsset.BTC.onlineLR, trainedAt: mlByAsset.BTC.trainedAt },
    ETH: { onlineLR: mlByAsset.ETH.onlineLR, trainedAt: mlByAsset.ETH.trainedAt },
    SOL: { onlineLR: mlByAsset.SOL.onlineLR, trainedAt: mlByAsset.SOL.trainedAt },
    DOGE: { onlineLR: mlByAsset.DOGE.onlineLR, trainedAt: mlByAsset.DOGE.trainedAt },
  };
  atomicWrite(ML_STATE_JSON, JSON.stringify(payload, null, 2));
}

let mlTrainBusy = false;
async function trainModelsForAssets(targets: AssetSymbol[] = ASSETS): Promise<Record<AssetSymbol, MLAssetState>> {
  if (mlTrainBusy) return mlByAsset;
  mlTrainBusy = true;
  try {
    await Promise.all(
      targets.map(async (asset) => {
        try {
          const meta = ASSET_META[asset];
          const raw = await fetchJson<unknown>(
            `${COINBASE_BASE}/products/${meta.productId}/candles?granularity=60`,
            10000
          );
          const candles = parseCoinbaseCandles(raw);
          if (candles.length < 75) return;
          const bundle = trainAssetML(asset, candles, mlByAsset[asset].onlineLR);
          gbdtModels.set(asset, bundle.gbdt);
          mlByAsset[asset] = {
            ...bundle.state,
            livePrediction: mlByAsset[asset].livePrediction,
          };
        } catch {
          // keep previous trained model
        }
      })
    );
    saveMLState();
  } finally {
    mlTrainBusy = false;
  }
  return mlByAsset;
}

let lastSettlementCheck = 0;
let lastKrakenAt = 0;
let lastBitstampAt = 0;

function computeComposite(asset: AssetSymbol, nowSec: number): CompositeIndex | null {
  const f = liveFeeds[asset];
  const rawVenues: Array<{ venue: 'Coinbase' | 'Kraken' | 'Bitstamp'; price: number | null; at: number }> = [
    { venue: 'Coinbase', price: f.coinbasePrice, at: f.coinbaseAt },
    { venue: 'Kraken', price: f.krakenPrice, at: f.krakenAt },
    { venue: 'Bitstamp', price: f.bitstampPrice, at: f.bitstampAt },
  ];
  const fresh = rawVenues.filter((v) => v.price !== null && v.price > 0 && nowSec - v.at < 25);
  const pool = fresh.length > 0 ? fresh : rawVenues.filter((v) => v.price !== null && v.price > 0);
  if (pool.length === 0) return null;

  const prices = pool.map((v) => v.price as number);
  const indexPrice = median(prices);
  let maxSpreadBps = 0;
  if (prices.length >= 2) {
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    maxSpreadBps = indexPrice > 0 ? ((hi - lo) / indexPrice) * 10000 : 0;
  }

  const venues: VenueQuote[] = rawVenues.map((v) => ({
    venue: v.venue,
    price: v.price,
    updatedAt: v.at,
    basisBps: v.price !== null && indexPrice > 0 ? ((v.price - indexPrice) / indexPrice) * 10000 : null,
  }));

  return {
    price: indexPrice,
    venuesActive: fresh.length,
    maxSpreadBps,
    venues,
  };
}

function recordSettlementSample(asset: AssetSymbol, nowSec: number, price: number): void {
  const buf = liveFeeds[asset].settlementBuffer;
  buf.push({ t: nowSec, price });
  const cutoff = nowSec - 75;
  while (buf.length > 0 && buf[0].t < cutoff) buf.shift();
}

function buildSettlementTracker(
  asset: AssetSymbol,
  nowSec: number,
  closeTime: number,
  startRef: number | null
): SettlementTracker {
  const secondsRemaining = Math.max(0, closeTime - nowSec);
  const inFinalMinute = secondsRemaining <= 60;
  const settleStart = closeTime - 60;
  const buf = liveFeeds[asset].settlementBuffer.filter((x) => x.t >= settleStart && x.t <= closeTime);

  if (!inFinalMinute) {
    return {
      inFinalMinute: false,
      secondsRemaining,
      lockedFraction: 0,
      runningAvg: null,
      requiredPriceToFlip: null,
      samples: 0,
      currentLeading: null,
    };
  }

  const lockedFraction = clamp((60 - secondsRemaining) / 60, 0, 1);
  const runningAvg = buf.length > 0 ? buf.reduce((a, b) => a + b.price, 0) / buf.length : null;
  let requiredPriceToFlip: number | null = null;
  let currentLeading: TradeSide | null = null;

  if (runningAvg !== null && startRef !== null) {
    currentLeading = runningAvg >= startRef ? 'Up' : 'Down';
    const remFrac = Math.max(0.05, 1 - lockedFraction);
    requiredPriceToFlip = (startRef - lockedFraction * runningAvg) / remFrac;
  }

  return {
    inFinalMinute: true,
    secondsRemaining,
    lockedFraction,
    runningAvg,
    requiredPriceToFlip,
    samples: buf.length,
    currentLeading,
  };
}

function clearSignalKeysForAsset(asset: AssetSymbol, keepKey?: string): void {
  const prefix = `${asset}:`;
  for (const key of Array.from(signalSeen.keys())) {
    if (key.startsWith(prefix) && key !== keepKey) {
      signalSeen.delete(key);
    }
  }
}

async function seedCoinbase(asset: AssetSymbol): Promise<void> {
  const meta = ASSET_META[asset];
  const feed = liveFeeds[asset];
  const nowSec = Date.now() / 1000;

  if (nowSec - feed.lastSeedAt > 30 || feed.history.length < 10) {
    try {
      const raw = await fetchJson<unknown>(
        `${COINBASE_BASE}/products/${meta.productId}/candles?granularity=60`,
        8000
      );
      const parsed = parseCoinbaseCandles(raw);
      if (parsed.length > 0) {
        feed.history = parsed.slice(-75);
        feed.lastSeedAt = nowSec;
      }
    } catch {
      // keep existing history
    }
  }

  try {
    const ticker = await fetchJson<{ price?: string }>(
      `${COINBASE_BASE}/products/${meta.productId}/ticker`,
      6000
    );
    const price = Number(ticker.price);
    if (Number.isFinite(price) && price > 0) {
      feed.coinbasePrice = price;
      feed.coinbaseAt = nowSec;
      const comp = computeComposite(asset, nowSec);
      const idxPrice = comp?.price ?? price;
      recordSettlementSample(asset, nowSec, idxPrice);

      const minute = Math.floor(nowSec / 60) * 60;
      const h = feed.history;
      if (h.length > 0 && h[h.length - 1].t === minute) {
        const last = h[h.length - 1];
        h[h.length - 1] = {
          ...last,
          low: Math.min(last.low, price),
          high: Math.max(last.high, price),
          close: price,
        };
      } else if (h.length > 0 && h[h.length - 1].t < minute) {
        h.push({ t: minute, low: price, high: price, open: price, close: price, volume: 0 });
        if (h.length > 75) h.shift();
      }
    }
  } catch {
    // ignore transient blip
  }
}

async function seedKrakenAll(): Promise<void> {
  const nowSec = Date.now() / 1000;
  if (nowSec - lastKrakenAt < 3) return;
  lastKrakenAt = nowSec;
  try {
    const resp = await fetchJson<{ result?: Record<string, { c?: [string, string] }> }>(
      KRAKEN_TICKER_URL,
      6000
    );
    const result = resp.result;
    if (!result) return;
    for (const asset of ASSETS) {
      const pair = ASSET_META[asset].krakenPair;
      const p = Number(result[pair]?.c?.[0]);
      if (Number.isFinite(p) && p > 0) {
        liveFeeds[asset].krakenPrice = p;
        liveFeeds[asset].krakenAt = nowSec;
      }
    }
  } catch {
    // ignore
  }
}

async function seedBitstampAll(): Promise<void> {
  const nowSec = Date.now() / 1000;
  if (nowSec - lastBitstampAt < 3.5) return;
  lastBitstampAt = nowSec;
  await Promise.all(
    ASSETS.map(async (asset) => {
      try {
        const pair = ASSET_META[asset].bitstampPair;
        const resp = await fetchJson<{ last?: string }>(`${BITSTAMP_BASE}/${pair}/`, 5000);
        const p = Number(resp.last);
        if (Number.isFinite(p) && p > 0) {
          liveFeeds[asset].bitstampPrice = p;
          liveFeeds[asset].bitstampAt = nowSec;
        }
      } catch {
        // ignore
      }
    })
  );
}

async function settlePendingCalls(activeTickers: Set<string>): Promise<void> {
  const nowSec = Date.now() / 1000;
  if (nowSec - lastSettlementCheck < 12) return;
  lastSettlementCheck = nowSec;

  const unsettled = calls
    .filter((c) => !c.result && c.ticker && !activeTickers.has(c.ticker))
    .slice(-8);
  let changed = false;
  for (const r of unsettled) {
    if (!/^[A-Z0-9-]+$/.test(r.ticker)) continue;
    try {
      const resp = await fetchJson<{ market?: { result?: string } }>(
        `${KALSHI_BASE}/markets/${r.ticker}`,
        6000
      );
      const res = resp.market?.result;
      if (res === 'yes' || res === 'no') {
        if (r.fillStatus === 'resting') {
          // Resting passive limit order never printed through before expiry
          r.fillStatus = 'expired';
        }
        r.result = res;
        changed = true;
        // Live online learning update for market-logit residual logistic regression
        const cached = lastTickerFeatures.get(r.ticker);
        if (cached) {
          const actualUp: 0 | 1 = res === 'yes' ? 1 : 0;
          mlByAsset[cached.asset].onlineLR = updateOnlineLR(
            mlByAsset[cached.asset].onlineLR,
            cached.marketMidUp,
            cached.features,
            actualUp
          );
          saveMLState();
          lastTickerFeatures.delete(r.ticker);
        }
      }
    } catch {
      continue;
    }
  }
  if (changed) saveCalls(calls);
}

interface KalshiTradesResp {
  trades?: Array<{
    trade_id?: string;
    ticker?: string;
    created_time?: string;
    yes_price_dollars?: string;
    no_price_dollars?: string;
    count_fp?: string;
    taker_side?: string;
  }>;
}

function parseTradePrints(resp: KalshiTradesResp, fallbackTicker: string): TradePrint[] {
  const arr = resp.trades || [];
  const out: TradePrint[] = [];
  for (const t of arr) {
    const ts = t.created_time ? Date.parse(t.created_time) / 1000 : 0;
    const yp = Number(t.yes_price_dollars || 0);
    const np = Number(t.no_price_dollars || 0);
    const cnt = Number(t.count_fp || 0);
    if (!Number.isFinite(ts) || !(yp > 0 && np > 0)) continue;
    out.push({
      id: t.trade_id || `${ts}-${yp}-${cnt}`,
      ticker: t.ticker || fallbackTicker,
      time: ts,
      yesPrice: yp,
      noPrice: np,
      count: Number.isFinite(cnt) ? cnt : 0,
      takerSide: t.taker_side || '',
    });
  }
  return out;
}

function evaluateRestingMakerFills(
  ticker: string,
  prints: TradePrint[],
  currentSpot: number | null,
  nowSec: number
): void {
  let changed = false;
  for (const c of calls) {
    if (c.ticker !== ticker || c.orderMode !== 'maker' || c.result) continue;

    if (c.fillStatus === 'resting' && typeof c.limitPrice === 'number') {
      const hit = prints.find((p) => {
        if (p.time < c.time) return false;
        return c.side === 'Up' ? p.yesPrice <= c.limitPrice! + 0.0001 : p.noPrice <= c.limitPrice! + 0.0001;
      });
      if (hit) {
        c.fillStatus = 'filled';
        c.filledAt = Math.floor(hit.time);
        changed = true;
      }
    }

    // Measure adverse selection ~15s after fill
    if (
      c.fillStatus === 'filled' &&
      c.filledAt &&
      nowSec - c.filledAt >= 15 &&
      typeof c.adverseSelectionBps !== 'number' &&
      c.spotAtEntry &&
      currentSpot
    ) {
      const rawBps = ((currentSpot - c.spotAtEntry) / c.spotAtEntry) * 10000;
      // Positive bps = spot moved AGAINST our trade direction (adverse selection)
      c.adverseSelectionBps = Number((c.side === 'Up' ? -rawBps : rawBps).toFixed(2));
      changed = true;
    }
  }
  if (changed) saveCalls(calls);
}

async function tickAsset(asset: AssetSymbol): Promise<void> {
  const meta = ASSET_META[asset];
  const feed = liveFeeds[asset];
  const nowSec = Date.now() / 1000;
  const prev = snapshotsByAsset[asset];
  const perfRecord = computePerformanceRecord(calls, config.bankroll, config.dailyStop);
  const remainingExposurePct = Math.max(0, config.maxTotalExposure - perfRecord.openExposurePct);

  try {
    const resp = await fetchJson<{ markets?: KalshiMarket[] }>(
      `${KALSHI_BASE}/markets?series_ticker=${meta.seriesTicker}&status=open`,
      8000
    );
    const markets = resp.markets || [];
    const active = markets.find((m) => {
      const o = Date.parse(m.open_time) / 1000;
      const c = Date.parse(m.close_time) / 1000;
      return o <= nowSec && nowSec < c;
    });

    const composite = computeComposite(asset, nowSec);
    const sparkline = feed.history.slice(-22).map((c) => c.close);

    if (!active) {
      clearSignalKeysForAsset(asset);
      snapshotsByAsset[asset] = {
        ...prev,
        call: 'Wait',
        sizeText: '',
        why: `No open ${meta.name} 15-minute market right now.`,
        ticker: null,
        openTime: null,
        closeTime: null,
        minutesLeft: null,
        updatedAt: nowSec,
        priceFedAt: feed.coinbaseAt,
        price: composite?.price ?? feed.coinbasePrice,
        coinbasePrice: feed.coinbasePrice,
        composite,
        history: feed.history.slice(-60),
        sparkline,
        error: null,
      };
      return;
    }

    const openTime = Date.parse(active.open_time) / 1000;
    const closeTime = Date.parse(active.close_time) / 1000;
    const minutesLeft = (closeTime - nowSec) / 60;
    const yesAsk = Number(active.yes_ask_dollars || 0);
    const noAsk = Number(active.no_ask_dollars || 0);
    const yesBid = Number(active.yes_bid_dollars || 0);
    const noBid = Number(active.no_bid_dollars || 0);
    const spread = yesAsk + noAsk - 1;

    let orderbook: OrderbookSummary | null = null;
    let recentTrades: TradePrint[] = prev.ticker === active.ticker ? prev.recentTrades : [];
    if (/^[A-Z0-9-]+$/.test(active.ticker)) {
      try {
        const obResp = await fetchJson<KalshiOrderbookResp>(
          `${KALSHI_BASE}/markets/${active.ticker}/orderbook`,
          5000
        );
        orderbook = parseOrderbook(obResp);
      } catch {
        orderbook = prev.ticker === active.ticker ? prev.orderbook : null;
      }
      if (asset === config.activeAsset || calls.some((c) => c.ticker === active.ticker && c.fillStatus === 'resting')) {
        try {
          const trResp = await fetchJson<KalshiTradesResp>(
            `${KALSHI_BASE}/markets/trades?ticker=${active.ticker}&limit=25`,
            4500
          );
          recentTrades = parseTradePrints(trResp, active.ticker);
        } catch {
          // keep previous trade prints on transient blip
        }
      }
    }

    const candles = feed.history;
    const price = composite?.price ?? feed.coinbasePrice ?? candles[candles.length - 1]?.close ?? null;
    const exactRef = candles.find((c) => c.t === Math.floor(openTime) - 60);
    const fallbackRef = [...candles]
      .reverse()
      .find((c) => c.t <= Math.floor(openTime) && Math.floor(openTime) - c.t <= 300);
    const refCandle = exactRef || fallbackRef;
    const ref = refCandle
      ? (refCandle.open + refCandle.high + refCandle.low + refCandle.close) / 4
      : null;

    const cross = computeCrossAssetSignals({
      btcCandles: liveFeeds.BTC.history,
      ethCandles: liveFeeds.ETH.history,
      solCandles: liveFeeds.SOL.history,
      activeAsset: asset,
      calls,
    });
    if (asset === config.activeAsset) latestCrossAsset = cross;

    const regime = detectRegime(candles, composite?.maxSpreadBps ?? 0);
    const settlement = buildSettlementTracker(asset, nowSec, closeTime, ref);
    const effectiveMinEdge =
      Math.round(config.minEdge * (config.modelMode === 'optimized' ? regime.edgeMultiplier : 1) * 1000) /
      1000;

    const baseSnap: AssetSnapshot = {
      ...prev,
      ticker: active.ticker,
      title: active.title || `${meta.name} price up in next 15 mins?`,
      call: 'Skip',
      sizeText: '',
      why: '',
      openTime,
      closeTime,
      updatedAt: nowSec,
      priceFedAt: Math.max(feed.coinbaseAt, feed.krakenAt, feed.bitstampAt),
      minutesLeft,
      price,
      coinbasePrice: feed.coinbasePrice,
      composite,
      startRef: ref,
      targetStrike: typeof active.floor_strike === 'number' ? active.floor_strike : null,
      yesAsk: yesAsk > 0 ? yesAsk : null,
      noAsk: noAsk > 0 ? noAsk : null,
      yesBid: yesBid > 0 ? yesBid : null,
      noBid: noBid > 0 ? noBid : null,
      spread: yesAsk > 0 && noAsk > 0 ? spread : null,
      effectiveMinEdge,
      volume: active.volume_fp ? Number(active.volume_fp) : null,
      openInterest: active.open_interest_fp ? Number(active.open_interest_fp) : null,
      orderbook,
      regime,
      settlement,
      history: candles.slice(-60),
      sparkline,
      recentTrades,
      confirmRequired: config.confirmSeconds,
      confirmElapsed: 0,
      flippedWarning: false,
      exposureCapped: remainingExposurePct < 0.002,
      alreadyCalled: null,
      error: null,
    };

    if (recentTrades.length > 0) {
      evaluateRestingMakerFills(active.ticker, recentTrades, price, nowSec);
    }

    const lastCandleAge = candles.length > 0 ? nowSec - candles[candles.length - 1].t : 9999;
    if (
      !ref ||
      !price ||
      !(yesAsk > 0 && yesAsk < 1 && noAsk > 0 && noAsk < 1) ||
      lastCandleAge > 180
    ) {
      clearSignalKeysForAsset(asset);
      baseSnap.why = 'Waiting for fresh candle reference and valid two-sided Kalshi quotes.';
      baseSnap.models = null;
      baseSnap.quotes = null;
      baseSnap.ladder = null;
      baseSnap.lean = null;
      baseSnap.bestEdge = null;
      baseSnap.bestCost = null;
      baseSnap.evPerDollar = null;
      baseSnap.recommendedStakePct = 0;
      baseSnap.recommendedStakeUsd = 0;
      baseSnap.expectedProfitUsd = 0;
      baseSnap.recommendedSide = null;
      baseSnap.recommendedLimitPrice = null;
      baseSnap.recommendedReturnPct = null;
      baseSnap.recommendedEvPerDollar = null;
      baseSnap.recommendedEdge = null;
      baseSnap.lockSecondsLeft = 0;
      snapshotsByAsset[asset] = baseSnap;
      return;
    }

    // Live whale print scanner from Kalshi trade tape
    baseSnap.whales = analyzeWhalePrints(baseSnap.recentTrades);

    // For composite vs Coinbase baseline alignment: compare composite adjusted to Coinbase ref gap
    const evalPrice = feed.coinbasePrice ?? price;
    const models = computeModelBreakdown({
      candles,
      price: evalPrice,
      ref,
      minutesLeft,
      yesAsk,
      noAsk,
      config,
      orderbook,
      leadLagAdjZ: cross.leadLagAdjZ,
      platt: perfRecord.platt,
    });

    // Hybrid ML ensemble: Closed-form Volatility + GBDT Classifier + Online Logistic Regression
    const features = extractFeatures(candles, evalPrice, ref, minutesLeft);
    lastTickerFeatures.set(active.ticker, {
      asset,
      features,
      marketMidUp: models.marketImpliedUp,
    });
    const gbdtModel = gbdtModels.get(asset);
    const mlState = mlByAsset[asset];
    const gbdtUp = gbdtModel ? predictGBDT(gbdtModel, features) : models.finalUp;
    const onlineLrUp = predictOnlineLR(mlState.onlineLR, models.marketImpliedUp, features);
    const mlBlend = 0.55 * gbdtUp + 0.45 * onlineLrUp;
    const appliedMlWeight =
      config.useMLHybrid && mlState.gatePassed ? clamp(config.mlWeight, 0, 0.6) : 0;
    const consensusUp = clamp(
      (1 - appliedMlWeight) * models.finalUp + appliedMlWeight * mlBlend,
      0.04,
      0.96
    );
    const votesUp =
      (models.finalUp >= 0.5 ? 1 : 0) +
      (gbdtUp >= 0.5 ? 1 : 0) +
      (onlineLrUp >= 0.5 ? 1 : 0);
    const agreement: 'Strong Up' | 'Strong Down' | 'Mixed' =
      votesUp === 3 ? 'Strong Up' : votesUp === 0 ? 'Strong Down' : 'Mixed';
    const livePred = {
      volUp: Number(models.finalUp.toFixed(4)),
      gbdtUp: Number(gbdtUp.toFixed(4)),
      onlineLrUp: Number(onlineLrUp.toFixed(4)),
      consensusUp: Number(consensusUp.toFixed(4)),
      mlWeightApplied: Number(appliedMlWeight.toFixed(2)),
      agreement,
    };
    baseSnap.ml = livePred;
    mlState.livePrediction = livePred;
    models.finalUp = consensusUp;

    const upQuote = buildSideQuote({
      side: 'Up',
      probability: consensusUp,
      rawProbability: models.rawBlendedUp,
      ask: yesAsk,
      bid: yesBid > 0 ? yesBid : null,
      askLadder: orderbook?.upAskLadder || [],
      spread,
      minutesLeft,
      sigma: models.blendedSigma,
      imbalance: orderbook?.imbalance || 0,
      config,
      effectiveMinEdge,
      drawdownThrottle: perfRecord.drawdownThrottle,
      remainingExposurePct,
    });

    const downQuote = buildSideQuote({
      side: 'Down',
      probability: 1 - consensusUp,
      rawProbability: 1 - models.rawBlendedUp,
      ask: noAsk,
      bid: noBid > 0 ? noBid : null,
      askLadder: orderbook?.downAskLadder || [],
      spread,
      minutesLeft,
      sigma: models.blendedSigma,
      imbalance: orderbook?.imbalance || 0,
      config,
      effectiveMinEdge,
      drawdownThrottle: perfRecord.drawdownThrottle,
      remainingExposurePct,
    });

    const best =
      upQuote.probability < 0.25 && downQuote.probability >= 0.75
        ? downQuote
        : downQuote.probability < 0.25 && upQuote.probability >= 0.75
          ? upQuote
          : upQuote.activeEdge >= downQuote.activeEdge
            ? upQuote
            : downQuote;
    const stakeUsd = best.kellyStakePct * config.bankroll;
    const expectedProfitUsd =
      best.activeCost > 0 && best.activeEdge > 0 ? stakeUsd * (best.activeEdge / best.activeCost) : 0;

    const lastWrite = lastSnapWrite.get(asset) || 0;
    if (nowSec - lastWrite >= 10) {
      lastSnapWrite.set(asset, nowSec);
      appendSnapshot({
        time: nowSec,
        ticker: active.ticker,
        asset,
        minutesLeft,
        price,
        ref,
        sigma: models.blendedSigma,
        yesAsk,
        noAsk,
        modelUp: models.baselineUp,
        optimizedUp: models.optimizedUp,
        spread,
        regime: regime.regime,
      });
    }

    baseSnap.models = models;
    baseSnap.quotes = { up: upQuote, down: downQuote };
    baseSnap.ladder = {
      up: buildPriceLadder(
        upQuote.probability,
        config.orderMode === 'maker' ? upQuote.makerPrice : upQuote.vwapAsk,
        upQuote.maxProfitablePrice,
        config.orderMode
      ),
      down: buildPriceLadder(
        downQuote.probability,
        config.orderMode === 'maker' ? downQuote.makerPrice : downQuote.vwapAsk,
        downQuote.maxProfitablePrice,
        config.orderMode
      ),
    };
    baseSnap.lean = best.side;
    baseSnap.bestEdge = best.activeEdge;
    baseSnap.bestCost = best.activeCost;
    baseSnap.evPerDollar = best.expectedValuePerDollar;
    baseSnap.recommendedStakePct = best.kellyStakePct;
    baseSnap.recommendedStakeUsd = stakeUsd;
    baseSnap.expectedProfitUsd = expectedProfitUsd;

    // Always compute an actionable recommended limit bid price + expected return
    const recSide = best.side;
    const recMaxP = Math.max(0.02, Math.min(0.95, best.maxProfitablePrice));
    const currentEntry = config.orderMode === 'maker' ? best.makerPrice : best.vwapAsk;
    let recLimit =
      best.activeEdge >= effectiveMinEdge
        ? currentEntry
        : Math.min(best.makerPrice, Math.floor(recMaxP * 100) / 100);
    // Keep the recommended limit realistic (at least 1¢, at most 98¢)
    recLimit = Math.max(0.01, Math.min(0.98, Math.round(recLimit * 100) / 100));
    const recFee = 0.0175 * recLimit * (1 - recLimit);
    const recCost = recLimit + recFee;
    const recEdge = best.probability - recCost;
    const recReturnPct = recCost > 0 ? (1 - recCost) / recCost : 0;
    const recEvPerDollar = recCost > 0 ? recEdge / recCost : 0;

    const rawRecCents = Math.round(recLimit * 100);
    const rawEdgeCents = best.activeEdge * 100;
    const needCents = effectiveMinEdge * 100;
    const rawWhy =
      best.activeEdge >= effectiveMinEdge
        ? `Edge is +${rawEdgeCents.toFixed(1)}¢ on ${best.side} at ${rawRecCents}¢ (+${Math.round(recReturnPct * 100)}% if won).`
        : `Best value is a ${recSide} limit bid at ${rawRecCents}¢ for +${Math.round(recReturnPct * 100)}% if won (current ask ${rawEdgeCents >= 0 ? '+' : ''}${rawEdgeCents.toFixed(1)}¢ vs +${needCents.toFixed(1)}¢ goal).`;

    // Decision Lock (Hysteresis): hold the recommendation steady for 45s unless there is a major move
    const existingLock = recommendationLocks.get(asset);
    const heldSec = existingLock ? nowSec - existingLock.lockedAt : 999;
    const sameTicker = existingLock?.ticker === active.ticker;
    const bigPriceShift = existingLock ? Math.abs(recLimit - existingLock.limitPrice) >= REQUOTE_PRICE_SHIFT : true;
    const sideFlippedHard =
      existingLock && existingLock.side !== recSide
        ? best.activeEdge - (existingLock.side === 'Up' ? upQuote.activeEdge : downQuote.activeEdge) >= REQUOTE_EDGE_FLIP
        : false;
    const lockExpired = !existingLock || nowSec >= existingLock.lockUntil;

    let activeLock: RecommendationLock;
    if (!sameTicker || lockExpired || (heldSec >= 10 && (bigPriceShift || sideFlippedHard))) {
      activeLock = {
        ticker: active.ticker,
        side: recSide,
        limitPrice: recLimit,
        returnPct: recReturnPct,
        evPerDollar: recEvPerDollar,
        edge: recEdge,
        lockedAt: nowSec,
        lockUntil: nowSec + RECOMMENDATION_LOCK_SEC,
        why: rawWhy,
      };
      recommendationLocks.set(asset, activeLock);
    } else {
      activeLock = existingLock;
    }

    baseSnap.recommendedSide = activeLock.side;
    baseSnap.recommendedLimitPrice = activeLock.limitPrice;
    baseSnap.recommendedReturnPct = activeLock.returnPct;
    baseSnap.recommendedEvPerDollar = activeLock.evPerDollar;
    baseSnap.recommendedEdge = activeLock.edge;
    baseSnap.lockSecondsLeft = Math.max(0, Math.ceil(activeLock.lockUntil - nowSec));
    baseSnap.why = activeLock.why;

    const made = calls.find((r) => r.ticker === active.ticker);
    if (made) {
      baseSnap.alreadyCalled = made;
      baseSnap.call = made.side;
      baseSnap.flippedWarning = (models.finalUp >= 0.5) !== (made.side === 'Up');
      baseSnap.sizeText = `Already called: ${(made.stake * 100).toFixed(1)}% ($${(made.stake * config.bankroll).toFixed(2)}). Hold position.`;
      if (baseSnap.flippedWarning) {
        baseSnap.why = `Estimate flipped since entry. ${baseSnap.why}`;
      }
      snapshotsByAsset[asset] = baseSnap;
      return;
    }

    const key = `${asset}:${active.ticker}:${best.side}`;
    if (perfRecord.todayPnlPct <= -config.dailyStop) {
      clearSignalKeysForAsset(asset);
      baseSnap.why = `Daily stop (${(config.dailyStop * 100).toFixed(1)}%) reached. Paused for today.`;
    } else if (remainingExposurePct < 0.002) {
      clearSignalKeysForAsset(asset);
      baseSnap.why = `Simultaneous exposure cap (${(config.maxTotalExposure * 100).toFixed(1)}%) reached across open calls.`;
    } else if (minutesLeft < config.minMinutesLeft || minutesLeft > config.maxMinutesLeft) {
      clearSignalKeysForAsset(asset);
      baseSnap.why = `Outside entry window (${config.minMinutesLeft}–${config.maxMinutesLeft} min left). ${baseSnap.why}`;
    } else if (spread > config.maxSpread) {
      clearSignalKeysForAsset(asset);
      baseSnap.why = `Spread ${(spread * 100).toFixed(1)}¢ exceeds max ${(config.maxSpread * 100).toFixed(1)}¢.`;
    } else if (best.activeEdge < effectiveMinEdge) {
      clearSignalKeysForAsset(asset);
    } else {
      clearSignalKeysForAsset(asset, key);
      let firstSeen = signalSeen.get(key);
      if (firstSeen === undefined) {
        firstSeen = nowSec;
        signalSeen.set(key, firstSeen);
      }
      const elapsed = nowSec - firstSeen;
      baseSnap.confirmElapsed = Math.min(config.confirmSeconds, elapsed);

      if (elapsed < config.confirmSeconds) {
        baseSnap.call = 'Hold';
        baseSnap.sizeText = `Confirming ${best.side} edge (${Math.ceil(config.confirmSeconds - elapsed)}s left).`;
      } else {
        baseSnap.call = best.side;
        const sizeLabel = best.kellyStakePct > 0.01 ? 'Stronger edge' : 'Small edge';
        const priceLabel = Math.round(best.maxProfitablePrice * 100);
        baseSnap.sizeText = `${sizeLabel}: ${(best.kellyStakePct * 100).toFixed(1)}% ($${stakeUsd.toFixed(2)}), max ${config.orderMode} ${priceLabel}¢.`;

        if (config.autoRecord && asset === config.activeAsset && best.kellyStakePct > 0) {
          const entryLimit = config.orderMode === 'maker' ? best.makerPrice : best.vwapAsk;
          const newCall: CallRecord = {
            time: Math.floor(nowSec),
            ticker: active.ticker,
            asset,
            side: best.side,
            chance: Number(best.probability.toFixed(4)),
            cost: Number(best.activeCost.toFixed(4)),
            stake: Number(best.kellyStakePct.toFixed(4)),
            result: '',
            orderMode: config.orderMode,
            modelMode: config.modelMode,
            edge: Number(best.activeEdge.toFixed(4)),
            manual: false,
            limitPrice: Number(entryLimit.toFixed(4)),
            fillStatus: config.orderMode === 'maker' ? 'resting' : 'filled',
            filledAt: config.orderMode === 'maker' ? undefined : Math.floor(nowSec),
            spotAtEntry: price ? Number(fmtSpot(price)) : undefined,
          };
          calls.push(newCall);
          saveCalls(calls);
          baseSnap.alreadyCalled = newCall;
        }
      }
    }

    snapshotsByAsset[asset] = baseSnap;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error';
    const stale = nowSec - prev.updatedAt > 20;
    snapshotsByAsset[asset] = {
      ...prev,
      call: stale ? 'Wait' : prev.call,
      sizeText: stale ? '' : prev.sizeText,
      why: stale ? `Reconnecting to live feeds (${message}). Do not act on stale quotes.` : prev.why,
      error: message,
    };
  }
}

let priceTickIdx = 0;
function startLoops(): void {
  void Promise.all([
    ...ASSETS.map((a) => seedCoinbase(a)),
    seedKrakenAll(),
    seedBitstampAll(),
  ]).then(() => {
    void Promise.all(ASSETS.map((a) => tickAsset(a)));
    void trainModelsForAssets(ASSETS);
  });

  // Retrain GBDT + walk-forward validation every 15 minutes on fresh candles
  setInterval(() => {
    void trainModelsForAssets(ASSETS);
  }, 15 * 60 * 1000);

  setInterval(() => {
    void seedCoinbase(config.activeAsset);
    const others = ASSETS.filter((a) => a !== config.activeAsset);
    void seedCoinbase(others[priceTickIdx % others.length]);
    priceTickIdx++;
    void seedKrakenAll();
    void seedBitstampAll();
  }, 1200);

  let marketBusy = false;
  setInterval(() => {
    if (marketBusy) return;
    marketBusy = true;
    void (async () => {
      try {
        await Promise.all(ASSETS.map((a) => tickAsset(a)));
        const activeTickers = new Set(
          ASSETS.map((a) => snapshotsByAsset[a].ticker).filter((t): t is string => Boolean(t))
        );
        await settlePendingCalls(activeTickers);
      } finally {
        marketBusy = false;
      }
    })();
  }, 2500);
}

function buildState(): AdvisorState {
  const record = computePerformanceRecord(calls, config.bankroll, config.dailyStop);
  const leaderboard = ASSETS.map((asset) => {
    const s = snapshotsByAsset[asset];
    const up = s.quotes?.up;
    const dn = s.quotes?.down;
    const takerEdge = up && dn ? Math.max(up.takerEdge, dn.takerEdge) : null;
    const makerEdge = up && dn ? Math.max(up.makerEdge, dn.makerEdge) : null;
    const changePct =
      s.price !== null && s.startRef !== null && s.startRef > 0
        ? (s.price - s.startRef) / s.startRef
        : null;
    return {
      asset,
      ticker: s.ticker,
      call: s.call,
      lean: s.lean,
      bestEdge: s.bestEdge,
      takerEdge,
      makerEdge,
      evPerDollar: s.evPerDollar,
      spread: s.spread,
      minutesLeft: s.minutesLeft,
      finalUp: s.models?.finalUp ?? null,
      price: s.price,
      changePct,
      regime: s.regime?.regime ?? null,
      expectedProfitUsd: s.expectedProfitUsd,
      recommendedStakeUsd: s.recommendedStakeUsd,
      recommendedLimitPrice: s.recommendedLimitPrice,
      recommendedReturnPct: s.recommendedReturnPct,
      sparkline: s.sparkline,
    };
  }).sort((a, b) => (b.evPerDollar ?? -999) - (a.evPerDollar ?? -999));

  const readiness = computeReadinessReport(calls, record, config);

  return {
    serverTime: Date.now() / 1000,
    config,
    activeAsset: config.activeAsset,
    assets: snapshotsByAsset,
    crossAsset: latestCrossAsset,
    leaderboard,
    recentCalls: [...calls].reverse().slice(0, 50),
    record,
    readiness,
    mlByAsset,
    statsSummary: formatStatsSummary(record),
    snapshotCount: snapshotTotalCount,
  };
}

async function startServer(): Promise<void> {
  ensureDataDir();
  startLoops();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/state', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildState());
  });

  app.get('/api/config', (_req, res) => {
    res.json(config);
  });

  app.post('/api/config', (req, res) => {
    if (!req.body || typeof req.body !== 'object') {
      res.status(400).json({ error: 'Invalid configuration payload.' });
      return;
    }
    config = sanitizeConfig(req.body as Partial<AdvisorConfig>, config);
    saveConfig(config);
    void Promise.all(ASSETS.map((a) => tickAsset(a)));
    res.json({ ok: true, config });
  });

  app.get('/api/calls', (_req, res) => {
    res.json({
      calls: [...calls].reverse(),
      record: computePerformanceRecord(calls, config.bankroll, config.dailyStop),
    });
  });

  app.post('/api/calls', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid trade payload.' });
      return;
    }
    const asset: AssetSymbol = isValidAsset(body.asset) ? body.asset : config.activeAsset;
    const snap = snapshotsByAsset[asset];
    const side: TradeSide = body.side === 'Down' ? 'Down' : 'Up';
    const orderMode: OrderMode = body.orderMode === 'maker' ? 'maker' : 'taker';
    const ticker =
      typeof body.ticker === 'string' && /^[A-Z0-9-]{4,48}$/.test(body.ticker)
        ? body.ticker
        : snap.ticker;
    if (!ticker) {
      res.status(400).json({ error: 'No active market ticker available to log.' });
      return;
    }

    const q = side === 'Up' ? snap.quotes?.up : snap.quotes?.down;
    const rawPrice = Number(body.price);
    const price =
      Number.isFinite(rawPrice) && rawPrice > 0.01 && rawPrice < 0.99
        ? rawPrice
        : orderMode === 'maker'
          ? q?.makerPrice ?? q?.ask ?? 0.5
          : q?.vwapAsk ?? q?.ask ?? 0.5;
    const cost = totalCost(price, orderMode);
    const chance = Number.isFinite(Number(body.chance))
      ? clamp(Number(body.chance), 0.01, 0.99)
      : q?.probability ?? 0.5;
    const stake = Number.isFinite(Number(body.stake))
      ? clamp(Number(body.stake), 0.001, 0.25)
      : Math.max(0.005, q?.kellyStakePct ?? config.maxStake);

    const record: CallRecord = {
      time: Math.floor(Date.now() / 1000),
      ticker,
      asset,
      side,
      chance: Number(chance.toFixed(4)),
      cost: Number(cost.toFixed(4)),
      stake: Number(stake.toFixed(4)),
      result: '',
      orderMode,
      modelMode: config.modelMode,
      edge: Number((chance - cost).toFixed(4)),
      manual: true,
      limitPrice: Number(price.toFixed(4)),
      fillStatus: orderMode === 'maker' ? 'resting' : 'filled',
      filledAt: orderMode === 'maker' ? undefined : Math.floor(Date.now() / 1000),
      spotAtEntry: snap.price ? Number(fmtSpot(snap.price)) : undefined,
    };

    calls.push(record);
    saveCalls(calls);
    res.json({
      ok: true,
      call: record,
      record: computePerformanceRecord(calls, config.bankroll, config.dailyStop),
    });
  });

  app.delete('/api/calls', (_req, res) => {
    calls = [];
    saveCalls(calls);
    res.json({
      ok: true,
      record: computePerformanceRecord(calls, config.bankroll, config.dailyStop),
    });
  });

  app.get('/api/snapshots', (_req, res) => {
    res.json({ snapshots: [...snapshotMemory].reverse(), total: snapshotTotalCount });
  });

  app.get('/api/export/calls.csv', (_req, res) => {
    ensureDataDir();
    if (!fs.existsSync(CALLS_CSV)) saveCalls(calls);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="cajetan_calls.csv"');
    res.send(fs.readFileSync(CALLS_CSV, 'utf8'));
  });

  app.get('/api/export/snapshots.csv', (_req, res) => {
    ensureDataDir();
    if (!fs.existsSync(SNAPS_CSV)) {
      fs.writeFileSync(SNAPS_CSV, SNAP_FIELDS.join(',') + '\n', 'utf8');
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="cajetan_snapshots.csv"');
    res.send(fs.readFileSync(SNAPS_CSV, 'utf8'));
  });

  app.get('/api/export/cajetan_trader.py', (_req, res) => {
    res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="cajetan_trader.py"');
    res.send(buildTraderScript(config, mlByAsset[config.activeAsset]?.onlineLR));
  });

  app.post('/api/train', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const targets: AssetSymbol[] =
      body && isValidAsset(body.asset) ? [body.asset] : ASSETS;
    try {
      const updated = await trainModelsForAssets(targets);
      res.json({ ok: true, mlByAsset: updated });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Training failed.',
      });
    }
  });

  app.post('/api/backtest', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const asset: AssetSymbol = body && isValidAsset(body.asset) ? body.asset : config.activeAsset;
    const bankroll =
      body && Number.isFinite(Number(body.bankroll))
        ? clamp(Number(body.bankroll), 50, 10_000_000)
        : config.bankroll;
    const assumedSpread =
      body && Number.isFinite(Number(body.assumedSpread))
        ? clamp(Number(body.assumedSpread), 0.01, 0.08)
        : 0.02;
    const entryMinute =
      body && Number.isFinite(Number(body.entryMinute))
        ? Math.round(clamp(Number(body.entryMinute), 2, 12))
        : 5;
    const orderMode: OrderMode = body && body.orderMode === 'maker' ? 'maker' : 'taker';

    try {
      const meta = ASSET_META[asset];
      const raw = await fetchJson<unknown>(
        `${COINBASE_BASE}/products/${meta.productId}/candles?granularity=60`,
        10000
      );
      const candles = parseCoinbaseCandles(raw);
      if (candles.length < 60) {
        res.status(502).json({ error: 'Insufficient historical candle data returned by Coinbase.' });
        return;
      }
      const result = runBacktest(candles, { asset, bankroll, assumedSpread, entryMinute, orderMode });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Backtest data fetch failed: ${err.message}` : 'Backtest failed.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Cajetan advisor listening on http://localhost:${port}`);
  });
}

void startServer();
