// Money that came into the account: crypto deposits and P2P purchases, valued in USD.
import { STABLES } from './analytics.js';

const DAY = 864e5;

export async function fetchDeposits(binance, prices, now = Date.now()) {
  const out = [], errors = [];
  const value = async (coin, amount, time) => {
    if (STABLES.includes(coin)) return amount;
    try { // price in the hour it arrived
      const [k] = await binance('/api/v3/klines', { symbol: coin + 'USDT', interval: '1h', startTime: time - (time % 36e5), limit: 1 });
      return amount * +k[1];
    } catch { return amount * (prices[coin + 'USDT'] || 0); }
  };

  try { // Binance allows 90 days per request; look back 2 years
    for (let i = 0; i < 9; i++) {
      const endTime = now - i * 89 * DAY;
      const list = await binance('/sapi/v1/capital/deposit/hisrec', { startTime: endTime - 89 * DAY, endTime }, true);
      for (const d of list) {
        if (d.status !== 1 && d.status !== 6) continue;
        out.push({ time: d.insertTime, asset: d.coin, amount: +d.amount, via: 'Crypto deposit', usd: await value(d.coin, +d.amount, d.insertTime) });
      }
    }
  } catch (e) { errors.push('Crypto deposits: ' + e.message); }

  try { // P2P: 30 days per request, and Binance only keeps 6 months here
    for (let i = 0; i < 6; i++) {
      const endTimestamp = now - i * 29 * DAY;
      for (let page = 1; ; page++) {
        const { data = [] } = await binance('/sapi/v1/c2c/orderMatch/listUserOrderHistory',
          { tradeType: 'BUY', startTimestamp: endTimestamp - 29 * DAY, endTimestamp, page, rows: 100 }, true);
        for (const o of data) {
          if (o.orderStatus !== 'COMPLETED') continue;
          out.push({ time: o.createTime, asset: o.asset, amount: +o.amount, via: 'P2P buy', usd: await value(o.asset, +o.amount, o.createTime) });
        }
        if (data.length < 100) break;
      }
    }
  } catch (e) { errors.push('P2P: ' + e.message); }

  return { list: out.sort((a, b) => a.time - b.time), error: errors.join('; ') || null };
}