// Turns stored events (real or demo) into what the pages show.
import { publicGet } from './binance';
import { currentUser } from './auth';
import { db } from './db';
import { demoData, demoPrice } from './demo';
import { STABLES, createLedger, replay, type Ev, type TradeRow } from './engine';
import type { State } from './sync';

const HOUR = 36e5;
const DAY = 864e5;
type PriceAt = (asset: string, t: number) => number;

const cache = new Map<string, { at: number; v: any }>();
async function cached<T>(k: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < ttl) return hit.v;
  const v = await load();
  cache.set(k, { at: Date.now(), v });
  return v;
}

const tickers = () =>
  cached('tickers', 10_000, async () => {
    const rows: { symbol: string; price: string }[] = await publicGet('/api/v3/ticker/price');
    return new Map(rows.map((r) => [r.symbol, Number(r.price)]));
  });

const hourly = (asset: string) =>
  cached(`h:${asset}`, 10 * 60_000, async () => {
    try {
      const k: any[] = await publicGet('/api/v3/klines', { symbol: `${asset}USDT`, interval: '1h', limit: 200 });
      return new Map<number, number>(k.map((r) => [r[0] + HOUR, Number(r[4])])); // keyed by close time
    } catch {
      return new Map<number, number>();
    }
  });

type Source = {
  mode: 'demo' | 'live' | 'empty';
  events: Ev[];
  balances: Record<string, number>;
  priceNow: (a: string) => number;
  priceHistory: PriceAt;
  skipped: string[];
  status: { lastSync: number; error: string | null; syncing: boolean; remaining: number; total: number; ipRestrict: boolean } | null;
};

async function load(): Promise<Source> {
  const user = process.env.DATABASE_URL ? await currentUser() : null;
  const [c] = user ? await db('select state from connections where user_id = $1', [user]) : [];
  const now = Date.now();
  if (!c) {
    const d = demoData();
    return { mode: 'demo', ...d, priceNow: (a) => demoPrice(a, now), priceHistory: demoPrice, status: null, skipped: [] };
  }
  const s: State = c.state;
  const status = {
    lastSync: s.lastSync, error: s.error, syncing: s.queue.length > 0, remaining: s.queue.length, total: s.total, ipRestrict: s.ipRestrict,
  };
  const events = (await db('select data from events where user_id = $1 and priced order by time', [user])).map((r) => r.data as Ev);
  const assets = new Set<string>(Object.keys(s.balances));
  for (const e of events as any[]) for (const a of [e.asset, e.from, e.to, e.base, e.quote, e.feeAsset]) if (a) assets.add(a);

  const live = await tickers();
  const priceNow = (a: string) =>
    STABLES.has(a) ? 1 : (live.get(`${a}USDT`) ?? (live.get(`${a}BTC`) ?? 0) * (live.get('BTCUSDT') ?? 0));

  const daily = new Map<string, Map<number, number>>();
  for (const r of await db('select asset, day, close from daily_prices where asset = any($1)', [[...assets]])) {
    let m = daily.get(r.asset);
    if (!m) daily.set(r.asset, (m = new Map()));
    m.set(Number(r.day), r.close);
  }
  const recent = new Map<string, Map<number, number>>();
  const heldOrTraded = [...assets].filter((a) => !STABLES.has(a) && priceNow(a));
  // ponytail: hourly detail only for the first 40 assets; the rest use daily closes.
  await Promise.all(heldOrTraded.slice(0, 40).map(async (a) => recent.set(a, await hourly(a))));

  const priceHistory: PriceAt = (a, t) => {
    if (STABLES.has(a)) return 1;
    if (t >= now - 60_000) return priceNow(a);
    const h = recent.get(a)?.get(t - (t % HOUR));
    if (h) return h;
    const d = daily.get(a);
    const day = t - (t % DAY);
    for (let i = 0; i < 7; i++) {
      const p = d?.get(day - i * DAY);
      if (p) return p;
    }
    return 0;
  };
  return { mode: s.lastSync || events.length ? 'live' : 'empty', events, balances: s.balances, priceNow, priceHistory, status, skipped: s.skipped ?? [] };
}

export async function portfolio() {
  const src = await load();
  const now = Date.now();
  const first = src.events.reduce((m, e) => Math.min(m, e.time), now);
  const hourTimes = Array.from({ length: 169 }, (_, i) => now - (now % HOUR) - (167 - i) * HOUR).filter((t) => t <= now);
  const dayTimes: number[] = [];
  for (let t = first - (first % DAY) + DAY; t <= now; t += DAY) dayTimes.push(t);
  const midnight = now - (now % DAY);

  const main = replay(src.events, [...dayTimes, now], src.priceHistory);
  const hours = replay(src.events, [...hourTimes, now], src.priceHistory);
  const atMidnight = replay(src.events, [midnight], src.priceHistory).samples[0];
  const { ledger, rows } = main;

  // Holdings follow the real Binance balance. Differences from the ledger (moves to
  // futures/margin, missing history) are valued so they never create fake profit.
  const assets = new Set([...Object.keys(src.balances), ...[...ledger.lots].filter(([, l]) => l.qty > 0).map(([a]) => a)]);
  const warnings: string[] = [];
  const holdings = [...assets].map((asset) => {
    const qty = src.balances[asset] ?? 0;
    const l = ledger.lots.get(asset) ?? { qty: 0, cost: 0 };
    const price = src.priceNow(asset);
    const avg = l.qty > 0 ? l.cost / l.qty : price;
    const cost = Math.min(qty, l.qty) * avg + Math.max(0, qty - l.qty) * price;
    if (src.mode === 'live' && Math.abs(qty - l.qty) * price > 1) warnings.push(asset);
    const value = qty * price;
    return {
      asset, qty, price, value, cost, avgPrice: qty ? cost / qty : 0,
      unrealized: price ? value - cost : 0, pct: price && cost ? ((value - cost) / cost) * 100 : 0,
      stable: STABLES.has(asset), priced: price > 0, allocation: 0,
    };
  }).filter((h) => h.qty > 1e-10).sort((a, b) => b.value - a.value);

  const value = holdings.reduce((s, h) => s + h.value, 0);
  for (const h of holdings) h.allocation = value ? (h.value / value) * 100 : 0;
  const unrealized = holdings.reduce((s, h) => s + h.unrealized, 0);
  const total = ledger.realized + unrealized;
  const lastSample = main.samples[main.samples.length - 1];
  const today = lastSample.pnl - atMidnight.pnl;

  const closed = rows.filter((r) => r.closing && Math.abs(r.realized) > 0.005);
  const wins = closed.filter((r) => r.realized > 0);
  const losses = closed.filter((r) => r.realized < 0);
  const avg = (xs: TradeRow[]) => (xs.length ? xs.reduce((s, r) => s + r.realized, 0) / xs.length : 0);
  const perAsset = new Map<string, number>(ledger.realizedBy);
  for (const h of holdings) perAsset.set(h.asset, (perAsset.get(h.asset) ?? 0) + h.unrealized);
  const ranked = [...perAsset].filter(([a]) => !STABLES.has(a)).map(([asset, pnl]) => ({ asset, pnl })).sort((a, b) => b.pnl - a.pnl);
  const byPnl = [...closed].sort((a, b) => b.realized - a.realized);

  return {
    mode: src.mode,
    status: src.status,
    summary: {
      value, total, today, realized: ledger.realized, unrealized,
      performance: ledger.invested ? (total / ledger.invested) * 100 : 0,
    },
    holdings,
    recent: rows.slice(-8).reverse(),
    analytics: {
      trades: rows.length, wins: wins.length, losses: losses.length,
      winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
      avgWin: avg(wins), avgLoss: avg(losses), fees: ledger.fees,
      best: ranked[0] ?? null, worst: ranked.length ? ranked[ranked.length - 1] : null,
      bestTrades: byPnl.filter((r) => r.realized > 0).slice(0, 5),
      worstTrades: byPnl.filter((r) => r.realized < 0).slice(-5).reverse(),
    },
    daily: main.samples,
    hourly: hours.samples,
    warnings: [
      ...(src.status && !src.status.lastSync ? ['First sync is still running. Figures are incomplete until it finishes.'] : []),
      ...(src.skipped.length ? [`Binance did not return these histories, so they are not included: ${src.skipped.join(', ')}.`] : []),
      ...(warnings.length ? [`Balance differs from trade history for ${warnings.join(', ')}. The difference is valued at cost, with no profit or loss.`] : []),
      ...(ledger.incomplete.size ? [`Purchase history is missing for ${[...ledger.incomplete].join(', ')}. Choose an earlier history start date, or run a deep scan.`] : []),
    ],
  };
}

export async function trades(q: URLSearchParams) {
  const src = await load();
  const ledger = createLedger();
  const rows: TradeRow[] = [];
  for (const e of [...src.events].sort((a, b) => a.time - b.time)) {
    const r = ledger.apply(e);
    if (r) rows.push(r);
  }
  const side = q.get('side');
  const text = (q.get('q') ?? '').toUpperCase().replace('/', '');
  const from = q.get('from') ? Date.parse(q.get('from')!) : 0;
  const to = q.get('to') ? Date.parse(q.get('to')!) + DAY : Infinity;
  const found = rows
    .filter((r) => (!side || r.side === side) && r.symbol.includes(text) && r.time >= from && r.time < to)
    .reverse();
  const size = 25;
  const pages = Math.max(1, Math.ceil(found.length / size));
  const page = Math.min(pages, Math.max(1, Number(q.get('page')) || 1));
  return { mode: src.mode, all: found, rows: found.slice((page - 1) * size, page * size), page, pages, count: found.length };
}
