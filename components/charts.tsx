'use client';
import { useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from './app';
import { Card, money } from './ui';

const RANGES = [['24H', 1], ['7D', 7], ['30D', 30], ['3M', 91], ['6M', 182], ['1Y', 365], ['All', 0]] as const;
const COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#8b93a7'];
const UP = '#22c55e';
const DOWN = '#ef4444';
const axis = { stroke: '#8b93a7', fontSize: 11, tickLine: false, axisLine: false } as const;
const tip = { contentStyle: { background: '#0f131c', border: '1px solid #232a3a', borderRadius: 8, fontSize: 12 }, itemStyle: { color: '#e6e9f0' } };
const compact = (n: number) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export function Charts({ all = false }: { all?: boolean }) {
  const { data } = useApp();
  const [range, setRange] = useState<number>(30);
  const short = range === 1 || range === 7;
  const source = short ? data.hourly : data.daily;
  const since = range ? Date.now() - range * 864e5 : 0;
  const first = source.findIndex((s) => s.t >= since);
  const points = first < 0 ? [] : source.slice(first);
  // change in total P&L between samples, so deposits and withdrawals never count
  const changes = points.map((p, i) => ({ t: p.t, change: p.pnl - (first + i > 0 ? source[first + i - 1].pnl : 0) }));
  const group = (key: (t: number) => number) => {
    const m = new Map<number, number>();
    for (const c of changes) m.set(key(c.t - 1), (m.get(key(c.t - 1)) ?? 0) + c.change);
    return [...m].map(([t, change]) => ({ t, change }));
  };
  const daily = range === 1 ? changes : group((t) => t - (t % 864e5));
  const monthly = group((t) => Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth()));

  const day = (t: number) =>
    range === 1 ? new Date(t).toLocaleTimeString([], { hour: '2-digit' }) : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const month = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const x = <XAxis dataKey="t" {...axis} tickFormatter={day} minTickGap={40} />;
  const y = <YAxis {...axis} width={48} tickFormatter={compact} domain={['auto', 'auto']} />;
  const grid = <CartesianGrid stroke="#232a3a" vertical={false} />;
  const tooltip = (label: (t: number) => string) => <Tooltip {...tip} cursor={{ fill: '#232a3a55' }} labelFormatter={(t) => label(Number(t))} formatter={(v) => money(Number(v))} />;

  const bars = (rows: { t: number; change: number }[], label: (t: number) => string) => (
    <BarChart data={rows}>
      {grid}<XAxis dataKey="t" {...axis} tickFormatter={label} minTickGap={24} />
      <YAxis {...axis} width={48} tickFormatter={compact} />{tooltip(label)}
      <ReferenceLine y={0} stroke="#8b93a7" />
      <Bar dataKey="change" name="P&L" isAnimationActive={false}>
        {rows.map((r) => <Cell key={r.t} fill={r.change >= 0 ? UP : DOWN} />)}
      </Bar>
    </BarChart>
  );

  const top = data.holdings.filter((h) => h.value > 0);
  const slices = top.slice(0, 7).map((h) => ({ name: h.asset, value: h.value }));
  if (top.length > 7) slices.push({ name: 'Other', value: top.slice(7).reduce((s, h) => s + h.value, 0) });

  const box = (title: string, chart: React.ReactElement) => (
    <Card title={title}>
      <div className="h-56 sm:h-64">
        {points.length ? <ResponsiveContainer>{chart}</ResponsiveContainer> : <p className="pt-20 text-center text-sm text-muted">No history for this period.</p>}
      </div>
    </Card>
  );

  return (
    <>
      <div role="group" aria-label="Chart period" className="flex gap-1 overflow-x-auto">
        {RANGES.map(([label, days]) => (
          <button key={label} aria-pressed={range === days} onClick={() => setRange(days)} className={`btn shrink-0 ${range === days ? '!bg-accent !text-black' : ''}`}>{label}</button>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {box('Portfolio value', (
          <AreaChart data={points}>
            {grid}{x}{y}{tooltip(day)}
            <Area dataKey="value" name="Value" stroke="#3987e5" fill="#3987e533" strokeWidth={2} isAnimationActive={false} />
          </AreaChart>
        ))}
        <Card title="Asset allocation">
          {slices.length ? (
            <div className="flex flex-col items-center gap-3 sm:h-64 sm:flex-row">
              <div className="h-48 w-full sm:h-full sm:flex-1">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={slices} dataKey="value" innerRadius="60%" outerRadius="90%" stroke="#121722" strokeWidth={2} isAnimationActive={false}>
                      {slices.map((s, i) => <Cell key={s.name} fill={COLORS[i]} />)}
                    </Pie>
                    <Tooltip {...tip} formatter={(v) => money(Number(v))} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="w-full space-y-1 text-sm tabular-nums sm:w-44">
                {slices.map((s, i) => (
                  <li key={s.name} className="flex items-center gap-2">
                    <span className="size-2.5 rounded-sm" style={{ background: COLORS[i] }} />{s.name}
                    <span className="ml-auto text-muted">{((s.value / data.summary.value) * 100).toFixed(1)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : <p className="py-20 text-center text-sm text-muted">No assets.</p>}
        </Card>
        {box(range === 1 ? 'Hourly P&L' : 'Daily P&L', bars(daily, day))}
        {all && box('Monthly P&L', bars(monthly, month))}
        {all && box('Realized vs unrealized P&L', (
          <LineChart data={points}>
            {grid}{x}{y}{tooltip(day)}
            <Line dataKey="realized" name="Realized" stroke="#3987e5" dot={false} strokeWidth={2} isAnimationActive={false} />
            <Line dataKey="unrealized" name="Unrealized" stroke="#d95926" dot={false} strokeWidth={2} isAnimationActive={false} />
          </LineChart>
        ))}
      </div>
      {all && <p className="text-xs text-muted">Blue line: realized. Orange line: unrealized. Monthly bars cover only the selected period.</p>}
    </>
  );
}
