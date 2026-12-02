// Equal-weight constant-mix bot for the make.fun stocks race (bars-replay/v1).
//
// Idea (from offline research on the kit's dev window, Dec 1 04:00 -> Dec 2 04:00 UTC):
//   - Every causal price signal tested (1-min momentum, EMA cross, RSI/Bollinger, dip-buy,
//     15/30/60-min momentum, rotation) LOST money on the dev window after the ~42 bps
//     round-trip cost, while the house baselines lost $32-$65. The window is a choppy,
//     near-random-walk day: NVDAX +0.21%, QQQX +0.54%, SPYX +0.22%, TSLAX +1.33% close
//     to close, with 1-min return autocorrelation too weak to pay for trading.
//   - The only thing that made money was being long and holding: buy-and-hold made +$1.96.
//   - So this bot stays ~100% invested in all four names at equal weight (a constant-mix
//     portfolio: it captures the day's drift like buy-and-hold) and rebalances to equal
//     weight every 20 bars. Rebalancing sells the overweight names and buys the underweight
//     ones, harvesting the small intraday reversals at tiny sizes (a few dollars per leg,
//     so fees stay ~$2 for the whole day), and it keeps the trade count above the 20-trade
//     guardrail (34 trades on the dev window in the offline simulator).
//   - A drawdown guard protects the race window: halve every position if equity falls 6%
//     below its peak, flatten everything at -10%, and only re-enter when at least one
//     asset's 60-bar return has turned positive again. On the dev window the guard never
//     fires (max drawdown 1.47%), so it costs nothing there; on a sharp down-day it caps
//     the loss instead of riding buy-and-hold down.
//   - Deterministic: every decision comes from the bars and hello alone. No clock, no
//     randomness, no environment, no network. BigInt arithmetic throughout (no floats).
//
// Offline simulator (same fill model as the harness: fill at next bar's open, 10 bps fee,
// 5 bps slippage, constant-product impact vs the bar's open depth): dev PnL +$2.04,
// 34 trades, fees $2.05, max drawdown 1.47%. House baselines on the same window:
// buy-and-hold +$1.96 (4 trades, fails the 20-trade guardrail), momentum -$36.40,
// ema-cross -$64.77, rsi-bollinger -$31.87, adx-momentum -$54.51, hold-cash $0.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

/** One USDC in the quote's raw units (6 decimals). */
const ONE_USDC = 1_000_000n;
/** Rebalance to equal weights this often (bars). */
const REBALANCE_EVERY = 20;
/** Halve positions when equity is this far below its peak (bps). */
const HALVE_DD_BPS = 600;
/** Flatten everything when equity is this far below its peak (bps). */
const FLATTEN_DD_BPS = 1000;
/** Lookback (bars) for the re-entry trend check after a flatten. */
const TREND_LOOKBACK = 60;
/** Leave a hair of dust on a partial sell so truncation never empties a position by accident. */
const DUST_NUM = 999n;
const DUST_DEN = 1000n;
/** Wide-open slippage: fills always land (the bot sizes against the latest close's depth). */
const MAX_SLIPPAGE_BPS = 10_000;

/** Closes by symbol, per batch seq, for the 60-bar trend check. */
const closes = new Map<string, (bigint | null)[]>();
/** Equity peak (micro-USDC) since the start. */
let peakEquity = 0n;
/** Next batch seq at which to rebalance. */
let nextRebalance = REBALANCE_EVERY;
/** Symbols to top up to equal weight on the next batch (their sells have filled by then). */
let pendingTopUps: string[] | null = null;
/** True after the drawdown guard flattened everything; cleared on re-entry. */
let flattened = false;
/** Symbols whose position was already halved in the current drawdown episode. */
const halved = new Set<string>();

/** Current value of the held position in `symbol` at its latest close (micro-USDC). */
function heldValue(state: BarsState, symbol: string): bigint {
  const p = state.positions.get(symbol);
  if (p === undefined) return 0n;
  return state.value(symbol, p.qty);
}

/** Quantity to sell to trim `excess` (micro-USDC) off the position, proportionally. */
function trimQty(state: BarsState, symbol: string, excess: bigint): bigint {
  const p = state.positions.get(symbol);
  if (p === undefined) return 0n;
  const value = heldValue(state, symbol);
  if (value <= 0n || excess <= 0n) return 0n;
  const qty = (p.qty * excess) / value;
  return (qty * DUST_NUM) / DUST_DEN;
}

/** True once the opening equal-weight buy has been placed. */
let started = false;

await runBars({
  onHello(state) {
    peakEquity = state.equity;
    nextRebalance = REBALANCE_EVERY;
  },
  onBatch(state, batch) {
    // Record closes for the trend check.
    for (const { symbol } of state.hello.symbols) {
      const series = closes.get(symbol) ?? [];
      series.push(state.close(symbol));
      closes.set(symbol, series);
    }
    if (state.warmingUp) return [];
    if (state.equity > peakEquity) peakEquity = state.equity;

    const orders: OrderInput[] = [];
    const symbols = state.hello.symbols.map((s) => s.symbol);

    // --- start: buy an equal slice of every priced symbol on the first tradeable
    // batch. Slice is always cash / universe size, so a symbol with no bar yet keeps
    // its share of cash for the first rebalance instead of being spent elsewhere.
    if (!started) {
      started = true;
      const priced = symbols.filter((s) => state.close(s) !== null);
      if (priced.length > 0 && state.cash > 0n) {
        const slice = state.cash / BigInt(symbols.length);
        for (const s of priced) {
          if (slice >= ONE_USDC) orders.push({ side: 'buy', symbol: s, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
        return orders;
      }
    }

    // --- drawdown guard.
    const ddBps = peakEquity > 0n ? Number(((peakEquity - state.equity) * 10_000n) / peakEquity) : 0;
    if (!flattened && ddBps >= FLATTEN_DD_BPS && state.positions.size > 0) {
      flattened = true;
      halved.clear();
      pendingTopUps = null;
      return [...state.positions].map(([symbol, p]): OrderInput => ({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }));
    }
    if (flattened) {
      const anyUp = symbols.some((s) => {
        const series = closes.get(s) ?? [];
        const now = series[batch.seq];
        const then = series[batch.seq - TREND_LOOKBACK];
        return now !== null && now !== undefined && then !== null && then !== undefined && now > then;
      });
      if (anyUp && state.cash > 0n) {
        flattened = false;
        const priced = symbols.filter((s) => state.close(s) !== null);
        const slice = state.cash / BigInt(priced.length);
        return priced
          .filter(() => slice >= ONE_USDC)
          .map((s): OrderInput => ({ side: 'buy', symbol: s, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS }));
      }
      return [];
    }
    if (ddBps >= HALVE_DD_BPS) {
      for (const [symbol, p] of state.positions) {
        if (!halved.has(symbol)) {
          halved.add(symbol);
          const half = p.qty / 2n;
          if (half > 0n && state.value(symbol, half) >= ONE_USDC) {
            orders.push({ side: 'sell', symbol, qty: half, max_slippage_bps: MAX_SLIPPAGE_BPS });
          }
        }
      }
      if (orders.length > 0) return orders;
    } else if (ddBps < HALVE_DD_BPS / 2) {
      halved.clear();
    }

    // --- top-ups queued by the previous bar's rebalance sells (proceeds are in cash now).
    if (pendingTopUps !== null) {
      const want = pendingTopUps;
      pendingTopUps = null;
      let cashLeft = state.cash;
      for (const s of want) {
        if (state.close(s) === null) continue;
        const target = state.equity / 4n;
        const value = heldValue(state, s);
        if (target <= value) continue;
        let amount = target - value;
        const room = state.weightRoom(s);
        if (amount > room) amount = room;
        if (amount > cashLeft) amount = cashLeft;
        if (amount >= ONE_USDC) {
          orders.push({ side: 'buy', symbol: s, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
          cashLeft -= amount;
        }
      }
      return orders;
    }

    // --- rebalance to equal weights every REBALANCE_EVERY bars.
    if (batch.seq < nextRebalance) return [];
    nextRebalance = batch.seq + REBALANCE_EVERY;
    const target = state.equity / 4n;
    const sells: OrderInput[] = [];
    const topUps: string[] = [];
    for (const s of symbols) {
      const value = heldValue(state, s);
      if (value > target) {
        const qty = trimQty(state, s, value - target);
        if (qty > 0n && state.value(s, qty) >= ONE_USDC) {
          sells.push({ side: 'sell', symbol: s, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      } else if (value < target && state.close(s) !== null) {
        topUps.push(s);
      }
    }
    if (sells.length === 0) return [];
    if (topUps.length > 0) pendingTopUps = topUps;
    return sells;
  },
});
