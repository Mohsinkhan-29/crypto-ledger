// Pure weighted-average-cost P&L engine. No I/O, so it can be tested directly.

export type Px = Record<string, number>; // USD price per unit at the event time

export type Ev = { id: string; time: number; px: Px } & (
  | { t: 'trade'; symbol: string; base: string; quote: string; side: 'BUY' | 'SELL'; price: number; qty: number; quoteQty: number; fee: number; feeAsset: string }
  | { t: 'in'; asset: string; qty: number; source: string } // deposit, P2P buy, fiat buy, reward
  | { t: 'out'; asset: string; qty: number; fee: number; source: string } // withdrawal, P2P sell
  | { t: 'swap'; from: string; fromQty: number; to: string; toQty: number; source: string } // convert, dust
);

export type TradeRow = {
  id: string; time: number; symbol: string; side: 'BUY' | 'SELL' | 'CONVERT'; price: number; qty: number;
  fee: number; feeAsset: string; feeUsd: number; realized: number; closing: boolean;
};

export const STABLES = new Set(['USDT', 'USDC', 'FDUSD', 'TUSD', 'BUSD', 'DAI', 'USDP', 'USD']);

export function createLedger() {
  const lots = new Map<string, { qty: number; cost: number }>();
  const realizedBy = new Map<string, number>();
  const incomplete = new Set<string>(); // assets sold without a known purchase
  let realized = 0;
  let fees = 0;
  let invested = 0; // market value of everything brought in from outside

  const lot = (a: string) => {
    let l = lots.get(a);
    if (!l) lots.set(a, (l = { qty: 0, cost: 0 }));
    return l;
  };

  function acquire(a: string, qty: number, cost: number) {
    const l = lot(a);
    l.qty += qty;
    l.cost += cost;
  }

  /** Removes qty at average cost and returns that cost. Unknown units are costed at `unit`, so they add no P&L. */
  function remove(a: string, qty: number, unit: number) {
    const l = lot(a);
    const known = Math.min(qty, l.qty);
    const avg = l.qty > 0 ? l.cost / l.qty : 0;
    const missing = qty - known;
    if (missing > Math.max(1e-8, qty * 1e-6)) incomplete.add(a);
    l.qty -= known;
    l.cost -= known * avg;
    if (l.qty <= 1e-12) l.qty = l.cost = 0;
    return known * avg + missing * unit;
  }

  function realize(a: string, amount: number) {
    realized += amount;
    realizedBy.set(a, (realizedBy.get(a) ?? 0) + amount);
    return amount;
  }

  /** Disposal at a market value: the difference to average cost is realized P&L. */
  function dispose(a: string, qty: number, proceeds: number) {
    if (qty <= 0) return 0;
    return realize(a, proceeds - remove(a, qty, proceeds / qty));
  }

  function apply(e: Ev): TradeRow | null {
    const px = (a: string) => (STABLES.has(a) ? 1 : (e.px[a] ?? 0));

    if (e.t === 'in') {
      const value = e.qty * px(e.asset);
      acquire(e.asset, e.qty, value);
      if (e.source !== 'reward') invested += value;
      return null;
    }

    if (e.t === 'out') {
      // The transfer itself is not a sale. Only the network fee is a loss.
      remove(e.asset, e.qty, px(e.asset));
      if (e.fee > 0) {
        fees += e.fee * px(e.asset);
        realize(e.asset, -remove(e.asset, e.fee, px(e.asset)));
      }
      return null;
    }

    if (e.t === 'swap') {
      const value = e.fromQty * px(e.from) || e.toQty * px(e.to);
      const pnl = dispose(e.from, e.fromQty, value);
      acquire(e.to, e.toQty, value);
      return {
        id: e.id, time: e.time, symbol: `${e.from}→${e.to}`, side: 'CONVERT', price: e.fromQty ? e.toQty / e.fromQty : 0,
        qty: e.fromQty, fee: 0, feeAsset: '', feeUsd: 0, realized: pnl, closing: !STABLES.has(e.from),
      };
    }

    const gross = e.quoteQty * px(e.quote);
    const feeUsd = e.fee * (e.feeAsset === e.base ? px(e.quote) * e.price : px(e.feeAsset));
    fees += feeUsd;
    const feeInBase = e.feeAsset === e.base;
    const feeInQuote = e.feeAsset === e.quote;
    const otherFee = !feeInBase && !feeInQuote && e.fee > 0; // usually BNB
    let pnl = 0;

    if (e.side === 'BUY') {
      pnl += dispose(e.quote, e.quoteQty, gross);
      if (feeInQuote) pnl += dispose(e.quote, e.fee, feeUsd);
      if (otherFee) pnl += dispose(e.feeAsset, e.fee, feeUsd);
      // A fee taken from the received coin is already inside `gross`: fewer units, same cost.
      acquire(e.base, e.qty - (feeInBase ? e.fee : 0), gross + (feeInBase ? 0 : feeUsd));
    } else {
      if (otherFee) pnl += dispose(e.feeAsset, e.fee, feeUsd);
      pnl += dispose(e.base, e.qty + (feeInBase ? e.fee : 0), gross - feeUsd + (feeInBase ? feeUsd : 0));
      if (feeInBase) pnl += realize(e.base, -feeUsd);
      acquire(e.quote, e.quoteQty - (feeInQuote ? e.fee : 0), gross - (feeInQuote ? feeUsd : 0));
    }

    return {
      id: e.id, time: e.time, symbol: e.symbol, side: e.side, price: e.price, qty: e.qty,
      fee: e.fee, feeAsset: e.feeAsset, feeUsd, realized: pnl, closing: e.side === 'SELL',
    };
  }

  return {
    apply, lots, realizedBy, incomplete,
    get realized() { return realized; },
    get fees() { return fees; },
    get invested() { return invested; },
  };
}

export type Sample = { t: number; value: number; realized: number; unrealized: number; pnl: number };

/** Replays events once, taking a snapshot at each sample time (both ascending). */
export function replay(events: Ev[], times: number[], priceAt: (asset: string, t: number) => number) {
  const ledger = createLedger();
  const rows: TradeRow[] = [];
  const samples: Sample[] = [];
  const sorted = [...events].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id, 'en', { numeric: true }));
  let i = 0;
  const step = () => {
    const row = ledger.apply(sorted[i++]);
    if (row) rows.push(row);
  };
  for (const t of times) {
    while (i < sorted.length && sorted[i].time <= t) step();
    let value = 0;
    let cost = 0;
    for (const [asset, l] of ledger.lots) {
      if (!l.qty) continue;
      const p = priceAt(asset, t);
      if (!p) continue; // unpriced assets are left out of both sides
      value += l.qty * p;
      cost += l.cost;
    }
    const unrealized = value - cost;
    samples.push({ t, value, realized: ledger.realized, unrealized, pnl: ledger.realized + unrealized });
  }
  while (i < sorted.length) step();
  return { ledger, rows, samples };
}
