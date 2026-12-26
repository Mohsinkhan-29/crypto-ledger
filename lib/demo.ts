// Deterministic fake account so the UI can be explored without keys or a database.
import type { Ev } from './engine';

const DAY = 864e5;
const BASE: Record<string, number> = { BTC: 68_000, ETH: 3_200, SOL: 155, BNB: 590, LINK: 15 };

export function demoPrice(asset: string, t: number) {
  if (asset === 'USDT') return 1;
  const d = t / DAY;
  const i = Object.keys(BASE).indexOf(asset) + 1;
  return BASE[asset] * (1 + 0.18 * Math.sin(d / (23 + i * 3) + i) + 0.06 * Math.sin(d / (4 + i) + i * 2) + 0.01 * Math.sin(d * 7 + i));
}

export function demoData() {
  const today = Date.now() - (Date.now() % DAY);
  const events: Ev[] = [{ id: 'd0', time: today - 420 * DAY, px: {}, t: 'in', asset: 'USDT', qty: 60_000, source: 'deposit' }];
  const held: Record<string, number> = { USDT: 60_000 };
  let seed = 7;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const coins = Object.keys(BASE);
  for (let n = 0; n < 160; n++) {
    const time = today - 415 * DAY + Math.floor(n * 2.59 * DAY) + Math.floor(rnd() * DAY * 0.5);
    const base = coins[Math.floor(rnd() * coins.length)];
    const price = demoPrice(base, time);
    const sell = (held[base] ?? 0) * price > 500 && rnd() < 0.4;
    const qty = sell ? held[base] * (0.2 + rnd() * 0.6) : Math.min(held.USDT, 800 + rnd() * 3000) / price;
    const quoteQty = qty * price;
    if (!sell && quoteQty < 200) continue;
    const fee = quoteQty * 0.001;
    events.push({
      id: `d${n + 1}`, time, px: {}, t: 'trade', symbol: `${base}USDT`, base, quote: 'USDT', side: sell ? 'SELL' : 'BUY',
      price, qty, quoteQty, fee, feeAsset: 'USDT',
    });
    held[base] = (held[base] ?? 0) + (sell ? -qty : qty);
    held.USDT += (sell ? quoteQty : -quoteQty) - fee;
  }
  return { events, balances: held };
}
