// Resumable sync: a queue of small tasks is stored in Postgres and worked for a few seconds per request,
// so it fits inside serverless time limits and Binance rate limits.
import { BinanceError, assertReadOnly, busy, publicGet, signed, type Keys } from './binance';
import { db } from './db';
import { decrypt } from './auth';
import { STABLES, type Ev } from './engine';

const DAY = 864e5;
const STEP_MS = Number(process.env.SYNC_STEP_MS || 20_000);
const QUOTES = ['USDT', 'FDUSD', 'USDC', 'BTC', 'ETH', 'BNB', 'TRY', 'EUR', 'BUSD', 'TUSD'];
const COMMON = ['BTC', 'ETH', 'BNB', 'SOL', 'XRP'];

type Task =
  | { k: 'balances' | 'plan' | 'dust' | 'price' | 'history' }
  | { k: 'deposit' | 'withdraw' | 'convert' | 'reward' | 'fiat' | 'p2pBUY' | 'p2pSELL'; from: number }
  | { k: 'trades'; symbol: string; base: string; quote: string };

export type State = {
  since: number; // history start chosen by the user
  queue: Task[];
  total: number;
  lastSync: number;
  error: string | null;
  ipRestrict: boolean;
  deep: boolean;
  skipped: string[]; // optional sources Binance would not serve
  extra: string[]; // extra coins to scan
  balances: Record<string, number>;
  cursors: Record<string, number>; // trade id per symbol, timestamp per time-windowed source
};

export const newState = (since: number, ipRestrict: boolean, extra: string[]): State => ({
  since, ipRestrict, extra, queue: [], total: 0, lastSync: 0, error: null, deep: false, skipped: [], balances: {}, cursors: {},
});

// window = largest range Binance accepts; keep = how far back it serves at all
const WINDOWED = {
  deposit: { days: 89 }, withdraw: { days: 89 }, convert: { days: 29 }, reward: { days: 179 },
  fiat: { days: 89 }, p2pBUY: { days: 29, keep: 179 }, p2pSELL: { days: 29, keep: 179 },
} as const;

export function plan(s: State) {
  const sources = Object.keys(WINDOWED) as (keyof typeof WINDOWED)[];
  s.queue = [
    { k: 'balances' },
    ...sources.map((k) => {
      const keep = 'keep' in WINDOWED[k] ? (WINDOWED[k] as { keep: number }).keep : 0;
      const from = Math.max(s.cursors[k] ? s.cursors[k] - 7 * DAY : s.since, keep ? Date.now() - keep * DAY : 0);
      return { k, from };
    }),
    { k: 'dust' }, { k: 'plan' }, { k: 'price' }, { k: 'history' },
  ];
  s.total = s.queue.length;
  s.error = null;
  s.skipped = [];
}

async function save(user: number, events: Omit<Ev, 'px'>[]) {
  for (const e of events) {
    await db('insert into events (user_id, id, time, data) values ($1,$2,$3,$4) on conflict do nothing', [
      user, e.id, e.time, JSON.stringify({ ...e, px: {} }),
    ]);
  }
}

async function kline(symbol: string, t: number): Promise<number> {
  try {
    const rows = await publicGet('/api/v3/klines', { symbol, interval: '1m', startTime: t - (t % 60_000), limit: 1 });
    // a first candle far after t means the pair did not exist yet
    return rows[0] && rows[0][0] - t < DAY ? Number(rows[0][4]) : 0;
  } catch (e) {
    if (e instanceof BinanceError && e.code === -1121) return 0; // no such pair
    throw e;
  }
}

async function usdAt(asset: string, t: number) {
  if (STABLES.has(asset)) return 1;
  return (await kline(`${asset}USDT`, t)) || (await kline(`${asset}BTC`, t)) * (await kline('BTCUSDT', t));
}

/** LDBTC and friends are Simple Earn receipts for the underlying coin. */
const underlying = (a: string, all: Set<string>) => (a.startsWith('LD') && a.length > 4 && !all.has(a) ? a.slice(2) : a);

async function runTask(user: number, keys: Keys, s: State, task: Task): Promise<Task | null> {
  if (task.k === 'balances') {
    s.ipRestrict = (await assertReadOnly(keys)).ipRestrict; // re-checked on every sync
    const spot = await signed(keys, '/api/v3/account', { omitZeroBalances: 'true' });
    const funding = await signed(keys, '/sapi/v1/asset/get-funding-asset');
    const listed = new Set<string>((await publicGet('/api/v3/exchangeInfo')).symbols.map((x: any) => x.baseAsset));
    const out: Record<string, number> = {};
    for (const b of [...spot.balances, ...funding]) {
      const asset = underlying(b.asset, listed);
      const qty = Number(b.free) + Number(b.locked || 0) + Number(b.freeze || 0);
      if (qty > 0) out[asset] = (out[asset] ?? 0) + qty;
    }
    s.balances = out;
    return null;
  }

  if (task.k === 'plan') {
    const rows = await db(`select data from events where user_id = $1`, [user]);
    const seen = new Set<string>([...Object.keys(s.balances), ...COMMON, ...s.extra]);
    for (const { data: e } of rows) for (const a of [e.asset, e.from, e.to, e.base, e.quote]) if (a) seen.add(a);
    const info = await publicGet('/api/v3/exchangeInfo');
    const trades: Task[] = info.symbols
      .filter((x: any) => QUOTES.includes(x.quoteAsset))
      .filter((x: any) => s.deep || seen.has(x.baseAsset) || s.cursors[x.symbol] !== undefined)
      .map((x: any) => ({ k: 'trades', symbol: x.symbol, base: x.baseAsset, quote: x.quoteAsset }));
    s.deep = false;
    s.queue.splice(1, 0, ...trades); // right after this task, before pricing
    s.total += trades.length;
    return null;
  }

  if (task.k === 'trades') {
    const fromId = s.cursors[task.symbol] ?? 0;
    const rows = await signed(keys, '/api/v3/myTrades', { symbol: task.symbol, fromId, limit: 1000 });
    await save(user, rows.map((r: any) => ({
      id: `t:${task.symbol}:${r.id}`, time: r.time, t: 'trade', symbol: task.symbol, base: task.base, quote: task.quote,
      side: r.isBuyer ? 'BUY' : 'SELL', price: +r.price, qty: +r.qty, quoteQty: +r.quoteQty, fee: +r.commission, feeAsset: r.commissionAsset,
    })));
    if (rows.length) s.cursors[task.symbol] = rows[rows.length - 1].id + 1;
    return rows.length === 1000 ? task : null;
  }

  if (task.k === 'dust') {
    const res = await signed(keys, '/sapi/v1/asset/dribblet');
    const events = (res.userAssetDribblets ?? []).flatMap((d: any) =>
      d.userAssetDribbletDetails.map((x: any) => ({
        id: `dust:${x.transId}:${x.fromAsset}`, time: x.operateTime, t: 'swap', source: 'dust',
        from: x.fromAsset, fromQty: +x.amount, to: 'BNB', toQty: +x.transferedAmount,
      })),
    );
    await save(user, events.filter((e: any) => e.time >= s.since));
    return null;
  }

  if (task.k === 'price') {
    const rows = await db(`select id, data from events where user_id = $1 and not priced order by time limit 25`, [user]);
    for (const { id, data: e } of rows) {
      const assets = e.t === 'trade' ? [e.quote, e.feeAsset] : e.t === 'swap' ? [e.from, e.to] : [e.asset];
      for (const a of assets) if (a && a !== e.base) e.px[a] = await usdAt(a, e.time);
      await db('update events set data = $3, priced = true where user_id = $1 and id = $2', [user, id, JSON.stringify(e)]);
    }
    return rows.length === 25 ? task : null;
  }

  if (task.k === 'history') {
    const rows = await db(`select data from events where user_id = $1 order by time`, [user]);
    const first = new Map<string, number>();
    const want = (a: string, t: number) => {
      if (a && !STABLES.has(a)) first.set(a, Math.min(first.get(a) ?? t, t));
    };
    for (const { data: e } of rows) for (const a of [e.asset, e.from, e.to, e.base, e.quote, e.feeAsset]) want(a, e.time);
    for (const a of Object.keys(s.balances)) want(a, Date.now() - 30 * DAY);
    const last = await db(`select asset, max(day) as day from daily_prices group by asset`);
    const have = new Map(last.map((r) => [r.asset, Number(r.day)]));
    const today = Date.now() - (Date.now() % DAY);
    const started = Date.now();
    for (const [asset, t] of first) {
      if (s.cursors[`px:${asset}`] === today) continue;
      if (Date.now() - started > STEP_MS / 2) return task; // carry on next step
      let from = have.has(asset) ? have.get(asset)! + DAY : t - (t % DAY);
      while (from < today) {
        let k: any[] = [];
        try {
          k = await publicGet('/api/v3/klines', { symbol: `${asset}USDT`, interval: '1d', startTime: from, endTime: today - 1, limit: 1000 });
        } catch (e) {
          if (!(e instanceof BinanceError && e.code === -1121)) throw e;
        }
        if (!k.length) break;
        await db(
          `insert into daily_prices (asset, day, close) select $1, * from unnest($2::bigint[], $3::float8[]) on conflict do nothing`,
          [asset, k.map((r) => r[0]), k.map((r) => Number(r[4]))],
        );
        from = k[k.length - 1][0] + DAY;
      }
      s.cursors[`px:${asset}`] = today;
    }
    return null;
  }

  // Time-windowed sources: one window per call.
  const from = (task as { from: number }).from;
  const to = Math.min(from + WINDOWED[task.k].days * DAY, Date.now());
  const window = { startTime: from, endTime: to };
  let events: any[] = [];
  if (task.k === 'deposit') {
    const rows = await signed(keys, '/sapi/v1/capital/deposit/hisrec', { ...window, limit: 1000 });
    events = rows.filter((r: any) => r.status === 1 || r.status === 6).map((r: any) => ({
      id: `dep:${r.id ?? r.txId}`, time: r.insertTime, t: 'in', asset: r.coin, qty: +r.amount, source: 'deposit',
    }));
  } else if (task.k === 'withdraw') {
    const rows = await signed(keys, '/sapi/v1/capital/withdraw/history', { ...window, limit: 1000 });
    events = rows.filter((r: any) => r.status === 6).map((r: any) => ({
      id: `wd:${r.id}`, time: Date.parse(`${r.applyTime.replace(' ', 'T')}Z`), t: 'out', asset: r.coin,
      qty: +r.amount, fee: +r.transactionFee, source: 'withdraw',
    }));
  } else if (task.k === 'convert') {
    const res = await signed(keys, '/sapi/v1/convert/tradeFlow', { ...window, limit: 1000 });
    events = (res.list ?? []).filter((r: any) => r.orderStatus === 'SUCCESS').map((r: any) => ({
      id: `cv:${r.orderId}`, time: r.createTime, t: 'swap', source: 'convert',
      from: r.fromAsset, fromQty: +r.fromAmount, to: r.toAsset, toQty: +r.toAmount,
    }));
  } else if (task.k === 'reward') {
    const res = await signed(keys, '/sapi/v1/asset/assetDividend', { ...window, limit: 500 });
    events = (res.rows ?? []).map((r: any) => ({
      id: `div:${r.id}`, time: r.divTime, t: 'in', asset: r.asset, qty: +r.amount, source: 'reward',
    }));
  } else if (task.k === 'fiat') {
    const res = await signed(keys, '/sapi/v1/fiat/payments', { transactionType: 0, beginTime: from, endTime: to, rows: 500 });
    events = (res.data ?? []).filter((r: any) => r.status === 'Completed').map((r: any) => ({
      id: `fiat:${r.orderNo}`, time: r.createTime, t: 'in', asset: r.cryptoCurrency, qty: +r.obtainAmount, source: 'fiat',
    }));
  } else {
    const side = task.k === 'p2pBUY' ? 'BUY' : 'SELL';
    const res = await signed(keys, '/sapi/v1/c2c/orderMatch/listUserOrderHistory', {
      tradeType: side, startTimestamp: from, endTimestamp: to, rows: 100,
    });
    events = (res.data ?? []).filter((r: any) => r.orderStatus === 'COMPLETED').map((r: any) => ({
      id: `p2p:${r.orderNumber}`, time: r.createTime, asset: r.asset, qty: +r.amount, source: 'p2p',
      ...(side === 'BUY' ? { t: 'in' } : { t: 'out', fee: 0 }),
    }));
  }
  // ponytail: one page per window (100-1000 rows). Add paging if a single window ever holds more.
  await save(user, events);
  s.cursors[task.k] = to;
  return to < Date.now() - 1000 ? { k: task.k, from: to + 1 } : null;
}

/** Works the queue for a few seconds. Call repeatedly until `remaining` is 0. */
export async function syncStep(user: number) {
  const now = Date.now();
  const [c] = await db('update connections set lease = $2 where user_id = $1 and lease < $3 returning *', [user, now + 90_000, now]);
  if (!c) return { remaining: -1, waitMs: 3000 }; // not connected, or another tab is syncing
  const s: State = c.state;
  let waitMs = 0;
  try {
    const keys = { apiKey: decrypt(c.api_key), secret: decrypt(c.secret) };
    if (!s.queue.length) plan(s);
    while (s.queue.length && Date.now() - now < STEP_MS && !busy) {
      const task = s.queue[0];
      let again: Task | null = null;
      try {
        again = await runTask(user, keys, s, task);
      } catch (e) {
        // Some accounts or regions lack these products. Note it and keep syncing the rest.
        const optional = ['dust', 'convert', 'reward', 'fiat', 'p2pBUY', 'p2pSELL'].includes(task.k);
        if (!(optional && e instanceof BinanceError && [400, 403, 404].includes(e.status) && e.code !== -1021)) throw e;
        s.skipped.push(task.k);
      }
      if (again) s.queue[0] = again;
      else s.queue.shift();
      s.error = null;
    }
    if (busy) waitMs = 20_000;
    if (!s.queue.length) s.lastSync = Date.now();
  } catch (e) {
    const err = e as BinanceError;
    s.error = err instanceof BinanceError ? err.message : 'Sync failed. Check the server logs.';
    console.error('sync:', err.message);
    waitMs = (err.retryAfter || 30) * 1000;
  } finally {
    // the row may have been deleted by "Disconnect" meanwhile; then this is a no-op
    await db('update connections set state = $2, lease = 0 where user_id = $1', [user, JSON.stringify(s)]);
  }
  return { remaining: s.queue.length, total: s.total, error: s.error, waitMs };
}
