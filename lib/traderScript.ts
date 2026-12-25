import type { AdvisorConfig, OnlineLRState } from '../src/types.ts';

export function buildTraderScript(config: AdvisorConfig, trainedLR?: OnlineLRState): string {
  const safeMinEdge = Number(config.minEdge.toFixed(4));
  const safeKelly = Number(config.kellyFraction.toFixed(2));
  const safeMaxStake = Number(config.maxStake.toFixed(4));
  const safeMaxTotal = Number(config.maxTotalExposure.toFixed(4));
  const safeDailyStop = Number(config.dailyStop.toFixed(4));
  const safeModelWeight = Number(config.modelWeight.toFixed(2));
  const safeBankroll = Number(config.bankroll.toFixed(2));
  const safeConfirm = Math.round(config.confirmSeconds);
  const safeSpread = Number(config.maxSpread.toFixed(4));
  const safeOrderMode = config.orderMode === 'maker' ? 'maker' : 'taker';
  const lrWeights = (trainedLR?.weights || [0, 0, 0, 0, 0, 0, 0, 0]).map((w) =>
    Number((Number.isFinite(w) ? w : 0).toFixed(5))
  );
  const lrBias = Number((trainedLR && Number.isFinite(trainedLR.bias) ? trainedLR.bias : 0).toFixed(5));
  const lrUpdates = trainedLR?.updates ?? 0;

  return `#!/usr/bin/env python3
"""Cajetan — Local Autonomous Kalshi 15m Crypto Trader (Safety Scaffold)

Named after Saint Cajetan of Thiene, patron of prudence and providence.
DEFAULT MODE: DRY_RUN = True (paper orders only — zero real money risked).

To enable live execution ONLY AFTER passing the Readiness Gate (50–100+ settled calls):
  1. pip install cryptography requests
  2. Export your Kalshi credentials as environment variables:
       export KALSHI_API_KEY_ID="your-key-id"
       export KALSHI_PRIVATE_KEY_PATH="/path/to/kalshi_private.pem"
       export CAJETAN_DRY_RUN="false"   # explicit opt-in required
  3. Run locally on your own private computer:
       python3 cajetan_trader.py
"""
from __future__ import annotations

import base64
import json
import math
import os
import statistics
import time
import uuid
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import urlparse
from urllib.request import Request, urlopen

# ---------- Strategy Parameters (exported from Cajetan) ----------
DRY_RUN = os.getenv("CAJETAN_DRY_RUN", "true").lower() != "false"
SERIES_LIST = ["KXBTC15M", "KXETH15M", "KXSOL15M", "KXDOGE15M"]
PRODUCT_MAP = {"KXBTC15M": "BTC-USD", "KXETH15M": "ETH-USD", "KXSOL15M": "SOL-USD", "KXDOGE15M": "DOGE-USD"}
BANKROLL_USD = ${safeBankroll}
ORDER_MODE = "${safeOrderMode}"  # "maker" recommended for lower fees
MIN_EDGE = ${safeMinEdge}
KELLY_FRACTION = ${safeKelly}
MAX_STAKE_PCT = ${safeMaxStake}
MAX_TOTAL_EXPOSURE_PCT = ${safeMaxTotal}
DAILY_STOP_PCT = ${safeDailyStop}
MODEL_WEIGHT = ${safeModelWeight}
TRAINED_LR_WEIGHTS = ${JSON.stringify(lrWeights)}  # ${lrUpdates} updates from Cajetan
TRAINED_LR_BIAS = ${lrBias}
CONFIRM_SECONDS = ${safeConfirm}
MIN_LOCK_SECONDS = 45       # hold decision steady to protect maker queue priority
REQUOTE_PRICE_SHIFT = 0.05  # only re-quote if fair bid shifts by 5c+
MAX_SPREAD = ${safeSpread}
MIN_MINUTES_LEFT = ${config.minMinutesLeft}
MAX_MINUTES_LEFT = ${config.maxMinutesLeft}
POLL_SECONDS = 2.0
MAX_FEED_AGE_SEC = 10.0

KALSHI_BASE = "https://api.elections.kalshi.com/trade-api/v2"
COINBASE_BASE = "https://api.exchange.coinbase.com"
KEY_ID = os.getenv("KALSHI_API_KEY_ID", "")
PRIVATE_KEY_PATH = os.getenv("KALSHI_PRIVATE_KEY_PATH", "")


def http_json(url: str, method: str = "GET", body: Optional[dict] = None, headers: Optional[dict] = None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req_headers = {"User-Agent": "cajetan-trader", "Accept": "application/json"}
    if data is not None:
        req_headers["Content-Type"] = "application/json"
    if headers:
        req_headers.update(headers)
    req = Request(url, data=data, headers=req_headers, method=method)
    with urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode("utf-8"))


def sign_kalshi_headers(method: str, path: str) -> dict:
    """Build RSA-PSS signed headers per Kalshi Trade API v2 specification."""
    if not KEY_ID or not PRIVATE_KEY_PATH:
        raise RuntimeError("Missing KALSHI_API_KEY_ID or KALSHI_PRIVATE_KEY_PATH env vars.")
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    ts_ms = str(int(time.time() * 1000))
    message = f"{ts_ms}{method.upper()}{path.split('?')[0]}".encode("utf-8")
    with open(PRIVATE_KEY_PATH, "rb") as key_file:
        private_key = serialization.load_pem_private_key(key_file.read(), password=None)
    signature = private_key.sign(
        message,
        padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
        hashes.SHA256(),
    )
    return {
        "KALSHI-ACCESS-KEY": KEY_ID,
        "KALSHI-ACCESS-TIMESTAMP": ts_ms,
        "KALSHI-ACCESS-SIGNATURE": base64.b64encode(signature).decode("utf-8"),
    }


def fee_per_contract(price: float, mode: str) -> float:
    coeff = 0.0175 if mode == "maker" else 0.07
    return coeff * price * (1.0 - price)


def fat_tail_cdf(z: float) -> float:
    normal = 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))
    logistic = 1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, z * 1.45))))
    return 0.58 * normal + 0.42 * logistic


def ewma_sigma(returns: list[float], lam: float = 0.88) -> float:
    if not returns:
        return 1e-4
    v = returns[0] * returns[0]
    for r in returns[1:]:
        v = lam * v + (1.0 - lam) * r * r
    return max(math.sqrt(max(0.0, v)), 1e-4)


def place_or_simulate_order(ticker: str, side: str, price: float, count: int, client_id: str):
    """Places a limit order via Kalshi Trade API v2 with idempotent client_order_id."""
    kalshi_side = "yes" if side == "Up" else "no"
    price_cents = max(1, min(99, round(price * 100)))
    payload = {
        "ticker": ticker,
        "action": "buy",
        "side": kalshi_side,
        "type": "limit",
        "count": count,
        "client_order_id": client_id,
    }
    if kalshi_side == "yes":
        payload["yes_price"] = price_cents
    else:
        payload["no_price"] = price_cents

    if DRY_RUN:
        print(f"[DRY RUN] Would place {side} limit: {count}x {ticker} @ {price_cents}c (id={client_id[:8]})")
        return {"dry_run": True, "order": payload}

    path = "/trade-api/v2/portfolio/orders"
    url = "https://api.elections.kalshi.com" + path
    headers = sign_kalshi_headers("POST", path)
    return http_json(url, method="POST", body=payload, headers=headers)


def cancel_order(order_id: str):
    if DRY_RUN:
        print(f"[DRY RUN] Would cancel resting order {order_id}")
        return
    path = f"/trade-api/v2/portfolio/orders/{order_id}"
    url = "https://api.elections.kalshi.com" + path
    headers = sign_kalshi_headers("DELETE", path)
    http_json(url, method="DELETE", headers=headers)


def evaluate_series(series: str, signal_seen: dict, open_exposure: float, daily_pnl: float):
    if daily_pnl <= -DAILY_STOP_PCT:
        return None
    if open_exposure >= MAX_TOTAL_EXPOSURE_PCT:
        return None

    now = time.time()
    product = PRODUCT_MAP[series]
    markets = http_json(f"{KALSHI_BASE}/markets?series_ticker={series}&status=open").get("markets", [])
    active = next(
        (m for m in markets if datetime.fromisoformat(m["open_time"].replace("Z", "+00:00")).timestamp() <= now < datetime.fromisoformat(m["close_time"].replace("Z", "+00:00")).timestamp()),
        None,
    )
    if not active:
        return None

    close_ts = datetime.fromisoformat(active["close_time"].replace("Z", "+00:00")).timestamp()
    open_ts = datetime.fromisoformat(active["open_time"].replace("Z", "+00:00")).timestamp()
    minutes_left = (close_ts - now) / 60.0
    if not (MIN_MINUTES_LEFT <= minutes_left <= MAX_MINUTES_LEFT):
        return None

    yes_ask = float(active.get("yes_ask_dollars") or 0)
    no_ask = float(active.get("no_ask_dollars") or 0)
    yes_bid = float(active.get("yes_bid_dollars") or 0)
    no_bid = float(active.get("no_bid_dollars") or 0)
    if not (0 < yes_ask < 1 and 0 < no_ask < 1) or (yes_ask + no_ask - 1) > MAX_SPREAD:
        return None

    candles = sorted(http_json(f"{COINBASE_BASE}/products/{product}/candles?granularity=60"))[-75:]
    if len(candles) < 30 or now - candles[-1][0] > 180:
        return None

    ref_candle = next((c for c in reversed(candles) if c[0] <= int(open_ts) and int(open_ts) - c[0] <= 300), None)
    if not ref_candle:
        return None
    ref = sum(ref_candle[1:5]) / 4.0
    spot = float(http_json(f"{COINBASE_BASE}/products/{product}/ticker")["price"])
    closes = [c[4] for c in candles[-61:]]
    rets = [math.log(b / a) for a, b in zip(closes, closes[1:]) if a > 0 and b > 0]
    sigma = ewma_sigma(rets[-30:]) * 1.12
    eff_min = max(0.25, minutes_left - 1 + 1/3) if minutes_left > 1 else max(0.05, (minutes_left ** 3) / 3)
    p_model = max(0.04, min(0.96, fat_tail_cdf(math.log(spot / ref) / (sigma * math.sqrt(eff_min)))))
    p_mkt = (yes_ask + (1.0 - no_ask)) / 2.0
    p_up = MODEL_WEIGHT * p_model + (1.0 - MODEL_WEIGHT) * p_mkt

    def quote_edge(side: str, prob: float, ask: float, bid: float):
        if ORDER_MODE == "maker":
            px = round(bid + 0.01, 2) if bid > 0 and (ask - bid) > 0.01 else max(0.01, round(ask - 0.01, 2))
        else:
            px = ask
        cost = px + fee_per_contract(px, ORDER_MODE)
        raw_edge = prob - cost
        edge = raw_edge * 0.78 if (ORDER_MODE == "maker" and raw_edge > 0) else raw_edge
        return edge, side, px, cost, prob

    best = max(
        quote_edge("Up", p_up, yes_ask, yes_bid),
        quote_edge("Down", 1.0 - p_up, no_ask, no_bid),
    )
    edge, side, px, cost, prob = best
    if edge < MIN_EDGE:
        signal_seen.pop(active["ticker"], None)
        return None

    key = (active["ticker"], side)
    first_seen = signal_seen.setdefault(key, now)
    if now - first_seen < CONFIRM_SECONDS:
        print(f"[{active['ticker']}] Holding {side} edge {edge*100:+.1f}c ({int(now-first_seen)}/{CONFIRM_SECONDS}s)")
        return None

    rem_exp = max(0.0, MAX_TOTAL_EXPOSURE_PCT - open_exposure)
    kelly = min(MAX_STAKE_PCT, rem_exp, KELLY_FRACTION * edge / max(1e-4, 1.0 - cost))
    stake_usd = BANKROLL_USD * kelly
    contracts = int(stake_usd / max(0.01, cost))
    if contracts < 1:
        return None

    return {
        "ticker": active["ticker"],
        "side": side,
        "price": px,
        "contracts": contracts,
        "edge": edge,
        "stake_pct": kelly,
    }


def main():
    mode = "DRY RUN (paper)" if DRY_RUN else "LIVE MONEY"
    print(f"Cajetan local trader started in {mode} mode. Ctrl+C to stop.")
    if not DRY_RUN and (not KEY_ID or not PRIVATE_KEY_PATH):
        raise SystemExit("Safety stop: set KALSHI_API_KEY_ID and KALSHI_PRIVATE_KEY_PATH before disabling DRY_RUN.")

    signal_seen: dict = {}
    traded_tickers: set = set()
    open_exposure = 0.0
    daily_pnl = 0.0
    last_heartbeat = 0.0

    while True:
        loop_start = time.time()
        scanned = 0
        for series in SERIES_LIST:
            try:
                scanned += 1
                sig = evaluate_series(series, signal_seen, open_exposure, daily_pnl)
                if sig and sig["ticker"] not in traded_tickers:
                    client_id = str(uuid.uuid4())
                    place_or_simulate_order(sig["ticker"], sig["side"], sig["price"], sig["contracts"], client_id)
                    traded_tickers.add(sig["ticker"])
                    open_exposure += sig["stake_pct"]
            except Exception as exc:
                print(f"{datetime.now(timezone.utc).strftime('%H:%M:%S')} [{series}] paused: {exc}")
        if time.time() - last_heartbeat >= 10.0:
            last_heartbeat = time.time()
            print(f"[{datetime.now().strftime('%H:%M:%S')}] Watching {scanned} markets (open exposure: {open_exposure*100:.1f}%)")
        time.sleep(max(0.5, POLL_SECONDS - (time.time() - loop_start)))


if __name__ == "__main__":
    main()
`;
}
