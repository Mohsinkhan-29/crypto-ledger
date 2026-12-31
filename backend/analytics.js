// Average-cost P&L over spot trades quoted in USD stablecoins. Pure functions, no I/O.
export const STABLES = ['USDT', 'FDUSD', 'USDC', 'BUSD', 'TUSD'];
export const usdPrice = (asset, prices) => (STABLES.includes(asset) ? 1 : prices[asset + 'USDT'] || 0);

const sum = (a) => a.reduce((s, x) => s + x, 0);

export function analyze(trades, balances, prices, since = 0) {
  const pos = {};        // asset -> { qty, cost, openedAt }
  const orders = {};     // one closed result per sell order (an order can fill many times)
  const coins = {};
  let fees = 0, volume = 0, untracked = 0, untrackedValue = 0, count = 0;

  for (const t of [...trades].sort((a, b) => a.time - b.time || a.id - b.id)) {
    const p = (pos[t.base] ||= { qty: 0, cost: 0, fees: 0, openedAt: 0 });
    const qty = +t.qty, quote = +t.quoteQty, fee = +t.commission;
    const baseFee = t.commissionAsset === t.base ? fee : 0;
    // ponytail: BNB/other fees are valued at today's price; fetch historical klines if that matters
    const otherFee = baseFee ? 0 : fee * usdPrice(t.commissionAsset, prices);
    const feeUsd = baseFee ? baseFee * +t.price : otherFee;
    if (t.time >= since) { fees += feeUsd; volume += quote; count++; }

    if (t.isBuyer) {
      if (p.cost < 1) p.openedAt = t.time; // under $1 of dust left = a new position
      p.qty += qty - baseFee;
      p.cost += quote + otherFee;
      p.fees += feeUsd;
      continue;
    }
    const sold = qty + baseFee;
    const matched = Math.min(sold, p.qty);
    const noRecord = (quote - otherFee) * (1 - matched / sold);
    if (noRecord > 1 && t.time >= since) { untracked++; untrackedValue += noRecord; } // under $1 is rounding dust
    if (matched <= 0) continue;
    const cost = (p.cost / p.qty) * matched;
    const pnl = (quote - otherFee) * (matched / sold) - cost;
    const tradeFees = (p.fees / p.qty) * matched + feeUsd * (matched / sold);
    p.fees -= (p.fees / p.qty) * matched;
    p.qty -= matched;
    p.cost -= cost;
    if (p.qty < 1e-9) p.qty = p.cost = p.fees = 0;
    if (t.time < since) continue;
    const o = (orders[t.symbol + t.orderId] ||= { time: t.time, asset: t.base, pnl: 0, cost: 0, qty: 0, fees: 0, openedAt: p.openedAt });
    o.fees += tradeFees;
    o.qty += matched;
    o.pnl += pnl;
    o.cost += cost;
    o.time = t.time;
  }

  const closed = Object.values(orders).sort((a, b) => a.time - b.time);
  const wins = closed.filter((c) => c.pnl > 0), losses = closed.filter((c) => c.pnl < 0);
  const grossWin = sum(wins.map((c) => c.pnl)), grossLoss = -sum(losses.map((c) => c.pnl));

  let run = 0, peak = 0, maxDrawdown = 0;
  for (const c of closed) {
    run += c.pnl;
    peak = Math.max(peak, run);
    maxDrawdown = Math.max(maxDrawdown, peak - run);
    const k = (coins[c.asset] ||= { asset: c.asset, pnl: 0, sells: 0, wins: 0 });
    k.pnl += c.pnl; k.sells++; if (c.pnl > 0) k.wins++;
  }

  const holdings = Object.entries(balances)
    .map(([asset, qty]) => {
      const price = usdPrice(asset, prices);
      const p = pos[asset];
      const tracked = p && !STABLES.includes(asset) ? Math.min(qty, p.qty) : 0;
      const avg = tracked > 0 ? p.cost / p.qty : null;
      const open = avg !== null;
      return {
        asset, qty, price, value: qty * price, avg,
        breakeven: open ? avg / 0.999 : null, // covers a 0.1% sell fee
        unrealized: open ? (price - avg) * tracked : null,
        pct: open ? price / avg - 1 : null,
        openedAt: open ? p.openedAt : null,
      };
    })
    .sort((a, b) => b.value - a.value);

  return {
    stats: {
      equity: sum(holdings.map((h) => h.value)),
      realized: run,
      unrealized: sum(holdings.map((h) => h.unrealized || 0)),
      winRate: wins.length + losses.length ? wins.length / (wins.length + losses.length) : null,
      profitFactor: grossLoss ? grossWin / grossLoss : null,
      won: grossWin, lost: -grossLoss, wins: wins.length, losses: losses.length,
      closedFees: sum(closed.map((c) => c.fees)),
      avgWin: wins.length ? grossWin / wins.length : null,
      avgLoss: losses.length ? -grossLoss / losses.length : null,
      best: closed.length ? Math.max(...closed.map((c) => c.pnl)) : null,
      worst: closed.length ? Math.min(...closed.map((c) => c.pnl)) : null,
      maxDrawdown, fees, volume, trades: count, sells: closed.length, untracked, untrackedValue,
    },
    closed: closed.map((c) => ({
      time: c.time, asset: c.asset, qty: c.qty, pnl: c.pnl,
      entry: c.cost / c.qty, exit: (c.cost + c.pnl) / c.qty, // both net of fees
      paid: c.cost, got: c.cost + c.pnl, fees: c.fees,
      pct: c.pnl / c.cost, heldMs: c.time - c.openedAt,
    })),
    coins: Object.values(coins).sort((a, b) => b.pnl - a.pnl),
    holdings,
  };
}