import assert from 'node:assert';
import { analyze } from './analytics.js';
import { fetchDeposits } from './deposits.js';

const t = (id, isBuyer, qty, price, extra = {}) => ({
  id, orderId: id, time: id, symbol: 'ABCUSDT', base: 'ABC', isBuyer, qty, price,
  quoteQty: qty * price, commission: 0, commissionAsset: 'USDT', ...extra,
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

// average cost: buy 1@100 + 1@200, sell 1@180 -> +30; 1 left at avg 150
let r = analyze([t(1, true, 1, 100), t(2, true, 1, 200), t(3, false, 1, 180)], { ABC: 1 }, { ABCUSDT: 160 });
near(r.stats.realized, 30);
near(r.stats.unrealized, 10);
near(r.stats.equity, 160);
assert.equal(r.stats.winRate, 1);
near(r.closed[0].entry, 150);
near(r.closed[0].exit, 180);
near(r.closed[0].pct, 0.2);
assert.equal(r.closed[0].heldMs, 2);

// fee taken in the bought coin raises the average cost
r = analyze([t(1, true, 1, 100, { commission: 0.01, commissionAsset: 'ABC' }), t(2, false, 0.99, 100)], {}, {});
near(r.stats.realized, -1);

// money statement: paid, got back, fees, won and lost
r = analyze([t(1, true, 1, 100, { commission: 0.1 }), t(2, false, 1, 110, { commission: 0.2 })], {}, {});
near(r.closed[0].paid, 100.1);
near(r.closed[0].got, 109.8);
near(r.closed[0].fees, 0.3);
near(r.stats.won, 9.7);
near(r.stats.lost, 0);

// selling coins that were deposited (never bought) is not counted as profit
r = analyze([t(1, false, 5, 10)], {}, {});
near(r.stats.realized, 0);
assert.equal(r.stats.untracked, 1);

// date filter keeps the old cost basis
r = analyze([t(1, true, 1, 100), t(5, false, 1, 90)], {}, {}, 4);
near(r.stats.realized, -10);
near(r.stats.maxDrawdown, 10);
console.log('ok');

// deposits: completed ones only, stablecoins at $1, a failing source is reported
const fake = async (path, q) => {
  if (path.includes('hisrec')) return q.endTime === 1e12 ? [{ status: 1, coin: 'USDT', amount: '50', insertTime: 1 }, { status: 0, coin: 'USDT', amount: '9', insertTime: 2 }] : [];
  throw new Error('no permission');
};
const d = await fetchDeposits(fake, {}, 1e12);
assert.equal(d.list.length, 1);
near(d.list[0].usd, 50);
assert.equal(d.error, 'P2P: no permission');
console.log('deposits ok');