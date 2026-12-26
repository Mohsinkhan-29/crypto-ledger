'use client';
import { useApp } from '@/components/app';
import { Card, Table, money, pct, price, qty, tone } from '@/components/ui';

export default function Positions() {
  // Stablecoins and dust under $1 are cash, not positions.
  const open = useApp().data.holdings.filter((h) => !h.stable && h.value >= 1);
  return (
    <Card title="Open positions">
      <Table
        empty="No open positions."
        head={['Asset', 'Entry price', 'Current price', 'Quantity', 'Position value', 'Unrealized P&L', 'P&L %']}
        rows={open.map((h) => [
          { v: h.asset }, { v: price(h.avgPrice) }, { v: price(h.price) }, { v: qty(h.qty) }, { v: money(h.value) },
          { v: money(h.unrealized, true), c: tone(h.unrealized) }, { v: pct(h.pct), c: tone(h.pct) },
        ])}
      />
    </Card>
  );
}
