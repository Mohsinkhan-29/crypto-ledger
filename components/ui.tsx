'use client';
import type { TradeRow } from '@/lib/engine';

export const money = (n: number, sign = false) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', signDisplay: sign ? 'exceptZero' : 'auto' });
export const price = (n: number) =>
  n ? n.toLocaleString('en-US', { maximumFractionDigits: n >= 1 ? 2 : 8, minimumFractionDigits: n >= 1 ? 2 : 0 }) : '—';
export const qty = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 8 });
export const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
export const tone = (n: number) => (n > 0.004 ? 'text-up' : n < -0.004 ? 'text-down' : '');

type Cell = { v: React.ReactNode; c?: string };

export function Table({ head, rows, empty = 'Nothing to show yet.' }: { head: string[]; rows: Cell[][]; empty?: string }) {
  if (!rows.length) return <p className="py-8 text-center text-sm text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-sm tabular-nums">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            {head.map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${i ? 'text-right' : 'sticky left-0 bg-panel'}`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line/50 last:border-0">
              {r.map((c, j) => <td key={j} className={`px-3 py-3 ${j ? 'text-right' : 'sticky left-0 bg-panel font-medium'} ${c.c ?? ''}`}>{c.v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const Card = ({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) => (
  <section className="card min-w-0">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

export const TradeTable = ({ rows }: { rows: TradeRow[] }) => (
  <Table
    empty="No trades match."
    head={['Pair', 'Type', 'Price', 'Quantity', 'Fee', 'Time', 'Realized P&L']}
    rows={rows.map((r) => [
      { v: r.symbol },
      { v: r.side, c: r.side === 'BUY' ? 'text-up' : r.side === 'SELL' ? 'text-down' : 'text-muted' },
      { v: price(r.price) },
      { v: qty(r.qty) },
      { v: r.fee ? `${qty(r.fee)} ${r.feeAsset}` : '—' },
      { v: new Date(r.time).toLocaleString() },
      { v: r.realized ? money(r.realized, true) : '—', c: tone(r.realized) },
    ])}
  />
);
