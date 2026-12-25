import type {
  AssetSymbol,
  Candle,
  FeatureImportance,
  MLAssetState,
  OnlineLRState,
  TradePrint,
  WhaleSummary,
} from '../src/types.ts';
import { clamp, logit, sigmoid } from './quant.ts';

/**
 * Engineered 8-feature vector inspired by SiddhaBasu/kalshi-bot (volatility + momentum + microstructure)
 * and bikigrg11/prediction-market-btc15 (residual correction on market logit with anti-overfit guards).
 */
export const FEATURE_NAMES = [
  'Distance vs target (σ)',
  'Short momentum (3m)',
  'Medium momentum (10m)',
  'Volatility ratio (15m/60m)',
  'RSI pressure (14m)',
  'Volume burst',
  'Candle body bias',
  'Time decay factor',
] as const;

export const NUM_FEATURES = FEATURE_NAMES.length;

function calcRsi(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  const start = closes.length - period;
  for (let i = start; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  if (losses <= 1e-12) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function calcStd(arr: number[]): number {
  if (arr.length < 2) return 1e-4;
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  const variance = arr.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / arr.length;
  return Math.max(Math.sqrt(variance), 1e-5);
}

export function extractFeatures(
  candles: Candle[],
  price: number,
  ref: number,
  minutesLeft: number
): number[] {
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const rets: number[] = [];
  for (let i = Math.max(1, n - 61); i < n; i++) {
    if (candles[i - 1].close > 0 && candles[i].close > 0) {
      rets.push(Math.log(candles[i].close / candles[i - 1].close));
    }
  }
  const sigma60 = calcStd(rets);
  const sigma15 = calcStd(rets.slice(-15));
  const effMin = Math.max(0.35, minutesLeft - 0.5);
  const distSigma =
    ref > 0 && price > 0 ? clamp(Math.log(price / ref) / (sigma60 * Math.sqrt(effMin)), -4, 4) : 0;

  const mom3 =
    n >= 4 && candles[n - 4].close > 0
      ? clamp((price - candles[n - 4].close) / candles[n - 4].close / Math.max(sigma60 * Math.sqrt(3), 1e-4), -4, 4)
      : 0;
  const mom10 =
    n >= 11 && candles[n - 11].close > 0
      ? clamp((price - candles[n - 11].close) / candles[n - 11].close / Math.max(sigma60 * Math.sqrt(10), 1e-4), -4, 4)
      : 0;

  const volRatio = clamp(sigma15 / Math.max(sigma60, 1e-5) - 1, -1, 2.5);
  const rsiNorm = clamp((calcRsi(closes, 14) - 50) / 25, -2, 2);

  const vols = candles.slice(-30).map((c) => Math.max(0, c.volume));
  const avgVol = vols.length > 0 ? vols.reduce((a, b) => a + b, 0) / vols.length : 1;
  const recentVol = vols.slice(-3).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(3, vols.length));
  const volBurst = clamp((recentVol / Math.max(avgVol, 1e-6)) - 1, -1, 3);

  const last3 = candles.slice(-3);
  let bodyBias = 0;
  if (last3.length > 0) {
    const sum = last3.reduce((acc, c) => {
      const range = Math.max(c.high - c.low, c.close * 1e-5);
      return acc + (c.close - c.open) / range;
    }, 0);
    bodyBias = clamp(sum / last3.length, -1, 1);
  }

  const timeDecay = clamp((15 - minutesLeft) / 15, 0, 1) * 2 - 1; // -1 early .. +1 late

  return [distSigma, mom3, mom10, volRatio, rsiNorm, volBurst, bodyBias, timeDecay];
}

// ---------- Gradient-Boosted Decision Stump Classifier (XGBoost-style in pure TS) ----------

export interface BoostedStump {
  featureIdx: number;
  threshold: number;
  leftVal: number;
  rightVal: number;
  gain: number;
}

export interface GBDTModel {
  baseLogOdds: number;
  learningRate: number;
  stumps: BoostedStump[];
  importances: number[];
}

export function predictGBDT(model: GBDTModel, features: number[]): number {
  let score = model.baseLogOdds;
  for (const s of model.stumps) {
    const v = features[s.featureIdx] ?? 0;
    score += model.learningRate * (v <= s.threshold ? s.leftVal : s.rightVal);
  }
  return clamp(sigmoid(score), 0.04, 0.96);
}

function trainGBDT(
  X: number[][],
  y: number[],
  opts?: { nTrees?: number; learningRate?: number; regLambda?: number; minChild?: number }
): GBDTModel {
  const nTrees = opts?.nTrees ?? 28;
  const learningRate = opts?.learningRate ?? 0.14;
  const regLambda = opts?.regLambda ?? 2.5;
  const minChild = opts?.minChild ?? 6;
  const n = X.length;

  const posRate = clamp(
    (y.reduce((a, b) => a + b, 0) + 1) / (n + 2),
    0.05,
    0.95
  );
  const baseLogOdds = logit(posRate);
  const scores = new Array<number>(n).fill(baseLogOdds);
  const stumps: BoostedStump[] = [];
  const gainByFeature = new Array<number>(NUM_FEATURES).fill(0);

  if (n < minChild * 2) {
    return { baseLogOdds, learningRate, stumps, importances: gainByFeature };
  }

  for (let t = 0; t < nTrees; t++) {
    const g = new Array<number>(n);
    const h = new Array<number>(n);
    let totalG = 0;
    let totalH = 0;
    for (let i = 0; i < n; i++) {
      const p = sigmoid(scores[i]);
      g[i] = p - y[i]; // gradient of binary log-loss
      h[i] = Math.max(p * (1 - p), 1e-4); // hessian
      totalG += g[i];
      totalH += h[i];
    }

    let bestGain = 1e-5;
    let bestStump: BoostedStump | null = null;
    const parentScore = (totalG * totalG) / (totalH + regLambda);

    for (let f = 0; f < NUM_FEATURES; f++) {
      const vals = X.map((row) => row[f]).sort((a, b) => a - b);
      // Sample 9 quantile split thresholds for speed & regularization
      for (let q = 1; q <= 9; q++) {
        const thresh = vals[Math.floor((q / 10) * (vals.length - 1))];
        let gl = 0;
        let hl = 0;
        let countL = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][f] <= thresh) {
            gl += g[i];
            hl += h[i];
            countL++;
          }
        }
        const countR = n - countL;
        if (countL < minChild || countR < minChild) continue;
        const gr = totalG - gl;
        const hr = totalH - hl;
        const gain =
          0.5 *
          ((gl * gl) / (hl + regLambda) +
            (gr * gr) / (hr + regLambda) -
            parentScore);
        if (gain > bestGain) {
          bestGain = gain;
          bestStump = {
            featureIdx: f,
            threshold: thresh,
            leftVal: clamp(-gl / (hl + regLambda), -2.5, 2.5),
            rightVal: clamp(-gr / (hr + regLambda), -2.5, 2.5),
            gain,
          };
        }
      }
    }

    if (!bestStump) break;
    stumps.push(bestStump);
    gainByFeature[bestStump.featureIdx] += bestStump.gain;
    for (let i = 0; i < n; i++) {
      scores[i] +=
        learningRate *
        (X[i][bestStump.featureIdx] <= bestStump.threshold
          ? bestStump.leftVal
          : bestStump.rightVal);
    }
  }

  const totalGain = gainByFeature.reduce((a, b) => a + b, 0);
  const importances =
    totalGain > 0
      ? gainByFeature.map((v) => v / totalGain)
      : gainByFeature.map(() => 1 / NUM_FEATURES);

  return { baseLogOdds, learningRate, stumps, importances };
}

// ---------- Online Logistic Regression (Market-Logit Residual Learner) ----------

export function createInitialOnlineLR(): OnlineLRState {
  return {
    weights: new Array<number>(NUM_FEATURES).fill(0),
    bias: 0,
    updates: 0,
    learningRate: 0.04,
    l2: 0.05,
    recentBrier: null,
    baselineBrier: null,
  };
}

export function predictOnlineLR(
  lr: OnlineLRState,
  marketMidUp: number,
  features: number[]
): number {
  let residual = lr.bias;
  for (let i = 0; i < NUM_FEATURES; i++) {
    residual += (lr.weights[i] ?? 0) * (features[i] ?? 0);
  }
  // Keep residual bounded so online SGD can never produce wild probabilities
  residual = clamp(residual, -1.25, 1.25);
  return clamp(sigmoid(logit(marketMidUp) + residual), 0.04, 0.96);
}

export function updateOnlineLR(
  lr: OnlineLRState,
  marketMidUp: number,
  features: number[],
  actualUp: 0 | 1
): OnlineLRState {
  const pred = predictOnlineLR(lr, marketMidUp, features);
  const err = pred - actualUp;
  // Decaying step size for stability
  const step = Math.max(0.01, lr.learningRate / Math.sqrt(1 + lr.updates * 0.02));
  const nextWeights = lr.weights.map((w, i) => {
    const grad = err * (features[i] ?? 0) + lr.l2 * w;
    return clamp(w - step * grad, -1.5, 1.5);
  });
  const nextBias = clamp(lr.bias - step * (err + lr.l2 * lr.bias * 2.0), -0.25, 0.25);

  const brier = (pred - actualUp) * (pred - actualUp);
  const baseBrier = (marketMidUp - actualUp) * (marketMidUp - actualUp);
  const alpha = lr.updates < 10 ? 1 / (lr.updates + 1) : 0.1;
  const recentBrier =
    lr.recentBrier === null ? brier : lr.recentBrier * (1 - alpha) + brier * alpha;
  const baselineBrier =
    lr.baselineBrier === null ? baseBrier : lr.baselineBrier * (1 - alpha) + baseBrier * alpha;

  return {
    weights: nextWeights,
    bias: nextBias,
    updates: lr.updates + 1,
    learningRate: lr.learningRate,
    l2: lr.l2,
    recentBrier: Number(recentBrier.toFixed(4)),
    baselineBrier: Number(baselineBrier.toFixed(4)),
  };
}

// ---------- Walk-Forward Trainer over Historical 1m Candles ----------

export interface TrainedBundle {
  asset: AssetSymbol;
  gbdt: GBDTModel;
  state: MLAssetState;
}

function buildTrainingSamples(candles: Candle[]): Array<{
  x: number[];
  y: 0 | 1;
  volProb: number;
  windowStart: number;
}> {
  const samples: Array<{
    x: number[];
    y: 0 | 1;
    volProb: number;
    windowStart: number;
  }> = [];

  if (candles.length < 75) return samples;
  // Slide through every 3 minutes with 15-minute forward settlement targets for rich sample count
  for (let start = 40; start + 15 < candles.length; start += 2) {
    const ref = (candles[start].open + candles[start].close) / 2;
    const settle = candles[start + 15].close;
    const outcome: 0 | 1 = settle >= ref ? 1 : 0;

    // Sample 2 entry points inside each 15m window (early + mid) to learn time decay
    for (const offset of [4, 9]) {
      const idx = start + offset;
      if (idx >= start + 14) continue;
      const slice = candles.slice(Math.max(0, idx - 60), idx + 1);
      if (slice.length < 20) continue;
      const price = candles[idx].close;
      const minsLeft = 15 - offset;
      const x = extractFeatures(slice, price, ref, minsLeft);
      const volProb = clamp(sigmoid(x[0] * 1.15), 0.05, 0.95);
      samples.push({ x, y: outcome, volProb, windowStart: candles[start].t });
    }
  }
  return samples;
}

export function trainAssetML(
  asset: AssetSymbol,
  candles: Candle[],
  existingLR?: OnlineLRState
): TrainedBundle {
  const samples = buildTrainingSamples(candles);
  const nowSec = Math.floor(Date.now() / 1000);
  const lr = existingLR ? { ...existingLR, weights: [...existingLR.weights] } : createInitialOnlineLR();

  if (samples.length < 36) {
    const emptyModel: GBDTModel = {
      baseLogOdds: 0,
      learningRate: 0.14,
      stumps: [],
      importances: FEATURE_NAMES.map(() => 1 / NUM_FEATURES),
    };
    return {
      asset,
      gbdt: emptyModel,
      state: {
        asset,
        trainedAt: nowSec,
        sampleCount: samples.length,
        validationCount: 0,
        gbdtAccuracy: null,
        gbdtBrier: null,
        gbdtBrierCI: null,
        volBrier: null,
        brierSkill: null,
        gatePassed: false,
        gateReason: 'Gathering more 1-minute candle history before enabling ML.',
        featureImportances: FEATURE_NAMES.map((name) => ({
          name,
          importance: 1 / NUM_FEATURES,
        })),
        onlineLR: lr,
        livePrediction: null,
      },
    };
  }

  // Chronological walk-forward split: first 68% train, last 32% strictly out-of-sample validation
  const splitIdx = Math.floor(samples.length * 0.68);
  const trainSet = samples.slice(0, splitIdx);
  const valSet = samples.slice(splitIdx);

  const XTrain = trainSet.map((s) => s.x);
  const yTrain = trainSet.map((s) => s.y);
  const model = trainGBDT(XTrain, yTrain);

  // Also warm-start Online LR only if it has zero live updates yet
  let trainedLR = lr;
  if (trainedLR.updates === 0) {
    for (const s of trainSet.slice(-60)) {
      trainedLR = updateOnlineLR(trainedLR, s.volProb, s.x, s.y);
    }
  }

  let correct = 0;
  let gbdtBrierSum = 0;
  let volBrierSum = 0;
  const brierDiffs: number[] = [];

  for (const s of valSet) {
    const pMl = predictGBDT(model, s.x);
    const pHybrid = 0.5 * pMl + 0.5 * s.volProb;
    if ((pHybrid >= 0.5 ? 1 : 0) === s.y) correct++;
    const bMl = (pHybrid - s.y) * (pHybrid - s.y);
    const bVol = (s.volProb - s.y) * (s.volProb - s.y);
    gbdtBrierSum += bMl;
    volBrierSum += bVol;
    brierDiffs.push(bMl);
  }

  const valN = Math.max(1, valSet.length);
  const gbdtBrier = gbdtBrierSum / valN;
  const volBrier = volBrierSum / valN;
  const brierStd = calcStd(brierDiffs);
  const brierCI = 1.96 * (brierStd / Math.sqrt(valN));
  const accuracy = correct / valN;
  const brierSkill = volBrier > 0 ? 1 - gbdtBrier / volBrier : 0;

  // Anti-overfitting safety gate (inspired by SiddhaBasu/kalshi-bot + bikigrg11)
  const gatePassed = valSet.length >= 16 && gbdtBrier <= volBrier + 0.012 && accuracy >= 0.51;
  const gateReason = gatePassed
    ? `Passed out-of-sample check (Brier ${gbdtBrier.toFixed(3)} ± ${brierCI.toFixed(3)} vs Vol ${volBrier.toFixed(3)}).`
    : valSet.length < 16
      ? 'Need more historical windows for out-of-sample validation.'
      : `Safety gate paused ML boost (val Brier ${gbdtBrier.toFixed(3)} vs Vol ${volBrier.toFixed(3)}, acc ${Math.round(accuracy * 100)}%).`;

  const featureImportances: FeatureImportance[] = FEATURE_NAMES.map((name, i) => ({
    name,
    importance: Number((model.importances[i] ?? 0).toFixed(4)),
  })).sort((a, b) => b.importance - a.importance);

  // Refit final production GBDT on all available samples after recording honest out-of-sample metrics
  const finalModel = trainGBDT(
    samples.map((s) => s.x),
    samples.map((s) => s.y)
  );

  return {
    asset,
    gbdt: finalModel,
    state: {
      asset,
      trainedAt: nowSec,
      sampleCount: samples.length,
      validationCount: valSet.length,
      gbdtAccuracy: Number(accuracy.toFixed(4)),
      gbdtBrier: Number(gbdtBrier.toFixed(4)),
      gbdtBrierCI: Number(brierCI.toFixed(4)),
      volBrier: Number(volBrier.toFixed(4)),
      brierSkill: Number(brierSkill.toFixed(4)),
      gatePassed,
      gateReason,
      featureImportances,
      onlineLR: trainedLR,
      livePrediction: null,
    },
  };
}

// ---------- Whale Trade Scanner (from SiddhaBasu/kalshi-bot) ----------

export function analyzeWhalePrints(trades: TradePrint[]): WhaleSummary {
  if (!trades || trades.length === 0) {
    return {
      whaleCount: 0,
      largestNotionalUsd: 0,
      whaleBias: 'Neutral',
      upWhaleUsd: 0,
      downWhaleUsd: 0,
      summary: 'No large prints yet',
    };
  }

  const notionals = trades.map((t) => {
    const px = t.takerSide === 'no' ? t.noPrice : t.yesPrice;
    return Math.max(0, t.count * px);
  });
  const sorted = [...notionals].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 10;
  const threshold = Math.max(25, median * 2.8);

  let whaleCount = 0;
  let largest = 0;
  let upUsd = 0;
  let downUsd = 0;

  for (let i = 0; i < trades.length; i++) {
    const notional = notionals[i];
    if (notional > largest) largest = notional;
    if (notional >= threshold) {
      whaleCount++;
      if (trades[i].takerSide === 'yes') upUsd += notional;
      else if (trades[i].takerSide === 'no') downUsd += notional;
    }
  }

  const totalWhale = upUsd + downUsd;
  let whaleBias: 'Up' | 'Down' | 'Neutral' = 'Neutral';
  if (totalWhale > 0) {
    if (upUsd / totalWhale >= 0.62) whaleBias = 'Up';
    else if (downUsd / totalWhale >= 0.62) whaleBias = 'Down';
  }

  const summary =
    whaleCount === 0
      ? 'Normal flow'
      : whaleBias === 'Neutral'
        ? `${whaleCount} big prints (mixed)`
        : `${whaleCount} big prints leaning ${whaleBias} ($${Math.round(whaleBias === 'Up' ? upUsd : downUsd)})`;

  return {
    whaleCount,
    largestNotionalUsd: Number(largest.toFixed(2)),
    whaleBias,
    upWhaleUsd: Number(upUsd.toFixed(2)),
    downWhaleUsd: Number(downUsd.toFixed(2)),
    summary,
  };
}
