import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay, type Ev } from '../lib/engine.ts';

const trade = (id: string, time: number, side: 'BUY' | 'SELL', qty: number, price: number, fee = 0, feeAsset = 'USDT', px = {}): Ev =>
  ({ id, time, px, t: 'trade', symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', side, qty, price, quoteQty: qty * price, fee, feeAsset });
const dep = (id: string, time: number, asset: string, qty: number, price = 1): Ev =>
  ({ id, time, px: { [asset]: price }, t: 'in', asset, qty, source: 'deposit' });
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const run = (events: Ev[], price = 0) => replay(events, [1e9], (a) => (a === 'USDT' ? 1 : price));

test('weighted average cost, partial sale, fees', () => {
  const { ledger, samples } = run([
    dep('d', 1, 'USDT', 100_000),
    trade('1', 2, 'BUY', 1, 20_000),
    trade('2', 3, 'BUY', 1, 30_000),
    trade('3', 4, 'SELL', 0.5, 40_000, 20),
  ], 40_000);
  close(ledger.realized, 0.5 * 40_000 - 0.5 * 25_000 - 20);
  close(samples[0].unrealized, 1.5 * 40_000 - 1.5 * 25_000);
  close(samples[0].pnl, samples[0].value - 100_000); // net P&L = what you have - what you put in
});

test('deposits and withdrawals are not profit', () => {
  const { ledger, samples } = run([
    dep('d', 1, 'BTC', 2, 10_000),
    { id: 'w', time: 2, px: { BTC: 50_000 }, t: 'out', asset: 'BTC', qty: 1, fee: 0, source: 'withdraw' },
  ], 10_000);
  close(ledger.realized, 0);
  close(samples[0].pnl, 0);
});

test('fee taken in the bought coin and fee paid in BNB', () => {
  const a = run([dep('d', 1, 'USDT', 1000), trade('1', 2, 'BUY', 1, 1000, 0.001, 'BTC')], 1000);
  close(a.ledger.lots.get('BTC')!.qty, 0.999);
  close(a.samples[0].pnl, -1);

  const b = run([dep('d', 1, 'USDT', 1000), dep('b', 1, 'BNB', 1, 500), trade('1', 2, 'BUY', 1, 1000, 0.002, 'BNB', { BNB: 600 })], 1000);
  close(b.ledger.realized, 0.2); // BNB gained 100/unit before being spent
  close(b.ledger.lots.get('BTC')!.cost, 1001.2);
});

test('conversion realizes P&L; selling unknown coins invents none', () => {
  const a = run([dep('d', 1, 'BTC', 1, 100), { id: 's', time: 2, px: { BTC: 150 }, t: 'swap', from: 'BTC', fromQty: 1, to: 'USDT', toQty: 150, source: 'convert' }]);
  close(a.ledger.realized, 50);
  const b = run([trade('1', 1, 'SELL', 1, 500)]);
  close(b.ledger.realized, 0);
  assert.ok(b.ledger.incomplete.has('BTC'));
});
