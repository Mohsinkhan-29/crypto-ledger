// Read-only Binance client. Every call is a GET except the one read endpoint Binance exposes as POST.
import { createHmac } from 'node:crypto';

const PRIVATE = process.env.BINANCE_API_URL || 'https://api.binance.com';
const PUBLIC = process.env.BINANCE_DATA_URL || 'https://data-api.binance.vision';
const READ_POSTS = new Set(['/sapi/v1/asset/get-funding-asset']);

export type Keys = { apiKey: string; secret: string };

export class BinanceError extends Error {
  status: number;
  code: number;
  retryAfter: number;
  constructor(message: string, status: number, code = 0, retryAfter = 0) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Set when the last response shows we are close to the per-minute weight limit. */
export let busy = false;

async function parse(res: Response) {
  const used = Number(res.headers.get('x-mbx-used-weight-1m') || res.headers.get('x-sapi-used-ip-weight-1m') || 0);
  const uid = Number(res.headers.get('x-sapi-used-uid-weight-1m') || 0);
  busy = used > 4000 || uid > 120_000;
  if (res.ok) return res.json();
  const body = await res.json().catch(() => ({}));
  const message =
    res.status === 451
      ? 'Binance blocks the region this server runs in. Deploy to an allowed region (see README).'
      : res.status === 429 || res.status === 418
        ? 'Binance rate limit reached. Sync will resume shortly.'
        : body.msg || `Binance request failed (${res.status})`;
  throw new BinanceError(message, res.status, body.code, Number(res.headers.get('retry-after') || 0));
}

export async function publicGet(path: string, params: Record<string, string | number> = {}) {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  return parse(await fetch(`${PUBLIC}${path}?${qs}`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) }));
}

let offset: number | null = null;

export async function signed(keys: Keys, path: string, params: Record<string, string | number> = {}) {
  if (offset === null) {
    const t = await fetch(`${PRIVATE}/api/v3/time`, { cache: 'no-store' });
    offset = (await parse(t)).serverTime - Date.now();
  }
  const query = Object.entries({ ...params, recvWindow: 10_000, timestamp: Date.now() + offset! })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`) // encode BEFORE signing, as Binance requires
    .join('&');
  const signature = createHmac('sha256', keys.secret).update(query).digest('hex');
  const res = await fetch(`${PRIVATE}${path}?${query}&signature=${signature}`, {
    method: READ_POSTS.has(path) ? 'POST' : 'GET',
    headers: { 'X-MBX-APIKEY': keys.apiKey },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  return parse(res);
}

const WRITE_FLAGS = [
  'enableWithdrawals', 'enableInternalTransfer', 'permitsUniversalTransfer', 'enableSpotAndMarginTrading',
  'enableMargin', 'enableFutures', 'enableVanillaOptions', 'enablePortfolioMarginTrading', 'enableFixApiTrade',
];

/** Refuses any key that can do more than read. */
export async function assertReadOnly(keys: Keys) {
  const r = await signed(keys, '/sapi/v1/account/apiRestrictions');
  const bad = WRITE_FLAGS.filter((f) => r[f]);
  if (bad.length) throw new BinanceError(`This API key is not read-only. Turn off: ${bad.join(', ')}`, 400);
  if (!r.enableReading) throw new BinanceError('Enable "Reading" on this API key.', 400);
  return { ipRestrict: Boolean(r.ipRestrict) };
}
