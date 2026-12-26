'use client';
import { useApp } from '@/components/app';
import { Charts } from '@/components/charts';
import { Card, TradeTable, money, tone } from '@/components/ui';

export default function Analytics() {
  const a = useApp().data.analytics;
  const stats: [string, string, string?][] = [
    ['Total trades', String(a.trades)],
    ['Winning trades', String(a.wins)],
    ['Losing trades', String(a.losses)],
    ['Win rate', `${a.winRate.toFixed(1)}%`],
    ['Average profit', money(a.avgWin, true), tone(a.avgWin)],
    ['Average loss', money(a.avgLoss, true), tone(a.avgLoss)],
    ['Best asset', a.best ? `${a.best.asset} ${money(a.best.pnl, true)}` : '—', tone(a.best?.pnl ?? 0)],
    ['Worst asset', a.worst ? `${a.worst.asset} ${money(a.worst.pnl, true)}` : '—', tone(a.worst?.pnl ?? 0)],
    ['Total trading fees', money(a.fees)],
  ];
  return (
    <>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {stats.map(([label, value, color]) => (
          <div key={label} className="card">
            <div className="text-xs text-muted">{label}</div>
            <div className={`mt-1 text-lg font-semibold tabular-nums ${color ?? ''}`}>{value}</div>
          </div>
        ))}
      </section>
      <p className="text-xs text-muted">A winning or losing trade is a sale or conversion with realized profit or loss. Buys are not counted.</p>
      <Charts all />
      <Card title="Best trades"><TradeTable rows={a.bestTrades} /></Card>
      <Card title="Worst trades"><TradeTable rows={a.worstTrades} /></Card>
    </>
  );
}
