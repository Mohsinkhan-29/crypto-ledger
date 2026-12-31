import http from 'node:http';
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { analyze, STABLES } from './analytics.js';
import { fetchDeposits } from './deposits.js';

const {
  BINANCE_API_KEY: KEY,
  BINANCE_API_SECRET: SECRET,
  DASHBOARD_PASSWORD: PASSWORD,
  ALLOWED_ORIGIN = '', // your Vercel URL; comma-separate several
  BINANCE_REST = 'https://api.binance.com',
  BINANCE_WS = 'wss://ws-api.binance.com:443/ws-api/v3',
  PORT = 3000,
  SCAN_GAP_MS = 250, // 250ms x weight 20 = 4800 of the 6000/min limit
} = process.env;

if (!KEY || !SECRET || !PASSWORD || PASSWORD.length < 12) {
  console.error('Set BINANCE_API_KEY, BINANCE_API_SECRET and DASHBOARD_PASSWORD (12+ characters).');
  process.exit(1);
}

const origins = ALLOWED_ORIGIN.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
if (!origins.length || origins.includes('*')) {
  console.error('Set ALLOWED_ORIGIN to your dashboard URL, e.g. https://your-app.vercel.app ("*" is not allowed).');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (s) => createHmac('sha256', SECRET).update(s).digest('hex');

// GET only: this server has no code that can place orders or withdraw.
async function binance(path, params = {}, signed = false) {
  for (let attempt = 0; ; attempt++) {
    const q = new URLSearchParams(params);
    if (signed) {
      q.set('recvWindow', 10000);
      q.set('timestamp', Date.now());
      q.set('signature', sign(q.toString()));
    }
    const res = await fetch(`${BINANCE_REST}${path}?${q}`, {
      headers: signed ? { 'X-MBX-APIKEY': KEY } : {},
      signal: AbortSignal.timeout(15000),
    });
    if ((res.status === 429 || res.status === 418) && attempt < 3) {
      await sleep((+res.headers.get('retry-after') || 60) * 1000);
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Binance ${res.status}: ${body.msg || res.statusText}`);
    return body;
  }
}

// ponytail: in-memory only; a restart rescans (a few minutes). Add Postgres if that gets annoying.
const trades = new Map(); // "SYMBOL:id" -> trade
const lastId = {};        // symbol -> highest trade id seen
let balances = {}, prices = {}, changes = {}, pricesAt = 0, changesAt = 0, symbols = new Map();
let deposits = { list: [], error: null, loaded: false };
const status = { scanned: 0, total: 0, ready: false, live: false, error: null };

async function syncSymbol(symbol) {
  for (;;) {
    const page = await binance('/api/v3/myTrades', { symbol, fromId: (lastId[symbol] ?? -1) + 1, limit: 1000 }, true);
    for (const t of page) {
      trades.set(`${symbol}:${t.id}`, { ...t, base: symbols.get(symbol) });
      lastId[symbol] = Math.max(lastId[symbol] ?? -1, t.id);
    }
    if (page.length < 1000) return;
  }
}

async function syncBalances() {
  const { balances: list } = await binance('/api/v3/account', { omitZeroBalances: true }, true);
  const next = {};
  for (const b of list) {
    // Simple Earn flexible holdings appear as LD<asset> (LDO is a real coin, so check the price list)
    const asset = b.asset.startsWith('LD') && !prices[b.asset + 'USDT'] ? b.asset.slice(2) : b.asset;
    next[asset] = (next[asset] || 0) + +b.free + +b.locked;
  }
  balances = next;
}

async function syncPrices() {
  if (Date.now() - pricesAt < 4000) return;
  pricesAt = Date.now();
  prices = Object.fromEntries((await binance('/api/v3/ticker/price')).map((p) => [p.symbol, +p.price]));
}

async function syncChanges() {
  if (Date.now() - changesAt < 60_000) return; // weight 80, so once a minute
  changesAt = Date.now();
  const list = await binance('/api/v3/ticker/24hr', { type: 'MINI' });
  changes = Object.fromEntries(list.map((t) => [t.symbol, +t.openPrice ? t.lastPrice / t.openPrice - 1 : 0]));
}

// Binance has no "all my trades" call, so ask every stablecoin pair once.
async function fullScan() {
  const info = await binance('/api/v3/exchangeInfo');
  symbols = new Map(info.symbols.filter((s) => STABLES.includes(s.quoteAsset)).map((s) => [s.symbol, s.baseAsset]));
  await syncPrices();
  await syncBalances();
  syncDeposits().catch(report); // runs beside the trade scan
  const list = [...symbols.keys()].sort((a, b) => (symbols.get(b) in balances) - (symbols.get(a) in balances));
  status.total = list.length;
  for (status.scanned = 0; status.scanned < list.length; status.scanned++) {
    for (let tries = 0; tries < 3; tries++) {
      try { await syncSymbol(list[status.scanned]); break; }
      catch (e) { if (tries === 2) throw e; await sleep(2000); }
    }
    await sleep(+SCAN_GAP_MS);
  }
  status.ready = true;
}

async function resync() {
  await syncBalances();
  const active = [...symbols.keys()].filter((s) => lastId[s] !== undefined || symbols.get(s) in balances);
  for (const s of active) { await syncSymbol(s); await sleep(+SCAN_GAP_MS); }
}

async function syncDeposits() {
  deposits = { ...(await fetchDeposits(binance, prices)), loaded: true };
}

const report = (e) => { status.error = e.message; console.error(e.message); };

function stream() {
  const ws = new WebSocket(BINANCE_WS);
  ws.onopen = () => {
    const params = { apiKey: KEY, timestamp: Date.now() };
    params.signature = sign(`apiKey=${params.apiKey}&timestamp=${params.timestamp}`);
    ws.send(JSON.stringify({ id: 'sub', method: 'userDataStream.subscribe.signature', params }));
  };
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id === 'sub') {
      status.live = msg.status === 200;
      if (!status.live) report(new Error('Live stream: ' + msg.error?.msg));
      else if (status.ready) resync().catch(report); // catch up on anything missed while disconnected
      return;
    }
    const ev = msg.event;
    if (ev?.e === 'executionReport' && ev.x === 'TRADE' && symbols.has(ev.s)) syncSymbol(ev.s).catch(report);
    if (ev?.e === 'outboundAccountPosition') syncBalances().catch(report);
    if (ev?.e === 'eventStreamTerminated') ws.close();
  };
  ws.onclose = () => { status.live = false; setTimeout(stream, 5000); };
  ws.onerror = () => {}; // onclose follows
}

const hash = (s) => createHash('sha256').update(s).digest();
const failures = new Map();
setInterval(() => failures.clear(), 15 * 60_000).unref();

http.createServer(async (req, res) => {
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  const send = (code, body) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  try {
    const { origin } = req.headers;
    if (origin) {
      if (!origins.includes(origin)) return send(403, { error: 'Origin not allowed' });
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization');
    }
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.method !== 'GET') return send(405, { error: 'Read only' });
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') return send(200, { ok: true });
    if (url.pathname !== '/api/data') return send(404, { error: 'Not found' });

    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').at(-1).trim();
    if (failures.get(ip) >= 10) return send(429, { error: 'Too many wrong passwords. Wait 15 minutes.' });
    if (!timingSafeEqual(hash(req.headers.authorization || ''), hash(`Bearer ${PASSWORD}`))) {
      failures.set(ip, (failures.get(ip) || 0) + 1);
      return send(401, { error: 'Wrong password' });
    }

    await syncPrices().catch(report);
    await syncChanges().catch(report);
    const since = +url.searchParams.get('since') || 0;
    const all = [...trades.values()].sort((a, b) => b.time - a.time);
    const inRange = all.filter((t) => t.time >= since);
    const result = analyze(all, balances, prices, since);
    for (const h of result.holdings) h.change = changes[h.asset + 'USDT'] ?? null;
    const full = since ? analyze(all, balances, prices) : result;
    send(200, {
      status,
      ...result,
      allTime: full.stats,
      allClosed: full.closed, // the calendar ignores the date range
      deposits,
      recent: url.searchParams.has('all') ? inRange : inRange.slice(0, 200),
    });
  } catch (e) {
    report(e);
    send(500, { error: e.message });
  }
}).listen(PORT, () => console.log(`Listening on ${PORT}`));

// A leaked key should only be able to read, so anything more stops the server.
async function checkKey() {
  const p = await binance('/sapi/v1/account/apiRestrictions', {}, true);
  const extra = ['enableWithdrawals', 'enableSpotAndMarginTrading', 'enableInternalTransfer', 'permitsUniversalTransfer',
    'enableMargin', 'enableFutures', 'enableVanillaOptions', 'enablePortfolioMarginTrading', 'enableFixApiTrade'].filter((k) => p[k]);
  if (extra.length) {
    console.error(`Refusing this API key. Turn off in Binance: ${extra.join(', ')}. Only "Enable Reading" should be on.`);
    process.exit(1);
  }
}

let keyChecked = false;
async function start() {
  try {
    if (!keyChecked) {
      await checkKey();
      keyChecked = true;
      stream();
    }
    await fullScan();
    status.error = null;
    setInterval(() => resync().then(syncDeposits).catch(report), 10 * 60_000);
  } catch (e) {
    report(e);
    setTimeout(start, 60_000);
  }
}
start();