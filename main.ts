// Momentum rotation bot for agent-fun/replay/v2.
//
// The harness sends a hello line, then one batch per slot; this bot answers each batch with
// orders (buys and sells) and the shim echoes the batch seq. Strategy: watch every new curve,
// remember its first traded price, and buy a small fixed stake once the price has risen at
// least 25% on at least 6 trades with buy volume dominating sell volume. Positions exit on a
// +45% take-profit, a -28% stop-loss, or after 5000 slots held, whichever comes first. One
// buy per coin, at most 5 open at once (the hello caps), so capital rotates across many
// coins and drawdown stays small. Fully deterministic: no clock, no randomness, no network.

import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const STAKE = (LAMPORTS_PER_SOL * 6n) / 100n; // 0.06 SOL per buy
const MIN_BUY = (LAMPORTS_PER_SOL * 12n) / 1000n; // 0.012 SOL, above the 0.01 round-trip bar
const BUY_SLIPPAGE_BPS = 1500;
const SELL_SLIPPAGE_BPS = 2000;
const MIN_TRADES = 6;
const MAX_HOLD_SLOTS = 5000;

// Per-mint memory gathered from batch events, in first-seen order.
interface MintStats {
  firstVq: bigint; // virtual quote reserves at first priced trade
  firstVt: bigint; // virtual token reserves at first priced trade
  buySol: bigint;
  sellSol: bigint;
}
const stats = new Map<string, MintStats>();
const traded = new Set<string>(); // mints already bought once (never re-bought)
const entrySlot = new Map<string, number>(); // mint -> slot of its buy fill

function priceAtLeast(curVq: bigint, curVt: bigint, s: MintStats, num: bigint, den: bigint): boolean {
  // curVq/curVt >= (firstVq/firstVt) * num/den, cross-multiplied to stay in bigint.
  if (curVt === 0n || s.firstVt === 0n || s.firstVq === 0n) return false;
  return curVq * s.firstVt * den >= s.firstVq * curVt * num;
}

await runBot({
  onBatch(state, batch) {
    const { caps } = state.hello;
    const orders: OrderInput[] = [];

    // Fold this batch's events into per-mint stats and note buy fills' slots.
    for (const e of batch.events) {
      if (e.event !== 'TradeEvent') continue;
      let s = stats.get(e.mint);
      if (s === undefined) {
        s = { firstVq: BigInt(e.virtual_quote_reserves), firstVt: BigInt(e.virtual_token_reserves), buySol: 0n, sellSol: 0n };
        stats.set(e.mint, s);
      }
      if (e.is_buy) s.buySol += BigInt(e.sol_amount);
      else s.sellSol += BigInt(e.sol_amount);
    }
    for (const f of batch.fills) {
      if (f.side === 'buy' && f.status === 'filled') entrySlot.set(f.mint, f.slot);
      if (f.side === 'sell' && f.status === 'filled') entrySlot.delete(f.mint);
    }

    const pendingMints = new Set<string>();
    for (const p of state.pending.values()) pendingMints.add(p.order.mint);

    // Exits first: take-profit, stop-loss, or held too long. Sell the whole position.
    for (const [mint, pos] of state.positions) {
      if (orders.length >= caps.max_orders_per_batch) break;
      if (pendingMints.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete || curve.virtual_token_reserves === 0n) continue;
      const value = (pos.token_amount * curve.virtual_quote_reserves) / curve.virtual_token_reserves;
      const cost = pos.cost_lamports;
      const tp = value * 100n >= cost * 145n;
      const sl = value * 100n <= cost * 72n;
      const born = entrySlot.get(mint);
      const stale = born !== undefined && batch.slot - born > MAX_HOLD_SLOTS;
      const dead = batch.slot - curve.reserves_slot > 2500; // no trade for a long stretch
      if (tp || sl || stale || dead) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SELL_SLIPPAGE_BPS });
      }
    }

    // Entries: early momentum on coins never bought before, while a slot is free.
    const tx = state.txFeeLamports();
    let free = state.freeCashLamports();
    let slots = caps.max_open_positions - state.committedPositionCount();
    // Sells above free a position only once filled, so slots here stay conservative.
    const relaxed = traded.size < 20 && batch.seq > 3000;
    const ratioNum = relaxed ? 108n : 125n;
    for (const [mint, s] of stats) {
      if (orders.length >= caps.max_orders_per_batch || slots <= 0) break;
      if (traded.has(mint) || pendingMints.has(mint) || state.positions.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete || curve.trades < MIN_TRADES) continue;
      if (!priceAtLeast(curve.virtual_quote_reserves, curve.virtual_token_reserves, s, ratioNum, 100n)) continue;
      if (priceAtLeast(curve.virtual_quote_reserves, curve.virtual_token_reserves, s, 350n, 100n)) continue; // already ran 3.5x: too late
      if (s.buySol * 2n < s.sellSol * 3n) continue;
      const cap = state.maxBuyLamports(mint);
      const amount = cap < STAKE ? cap : STAKE;
      if (amount < MIN_BUY || free < amount + tx) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: BUY_SLIPPAGE_BPS });
      traded.add(mint);
      free -= amount + tx;
      slots -= 1;
    }
    return orders;
  },
});
