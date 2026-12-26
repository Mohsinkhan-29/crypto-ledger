'use client';
import { useEffect, useState } from 'react';
import { useApp } from '@/components/app';
import { Card, TradeTable } from '@/components/ui';
import type { TradeRow } from '@/lib/engine';

type Page = { rows: TradeRow[]; page: number; pages: number; count: number };

export default function Trades() {
  const { data } = useApp();
  const [filter, setFilter] = useState({ side: '', q: '', from: '', to: '', page: 1 });
  const [res, setRes] = useState<Page | null>(null);
  const [error, setError] = useState('');
  const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString();

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/trades?${qs}`, { signal: abort.signal });
        const json = await r.json();
        if (!r.ok) throw new Error(json.error);
        setRes(json);
        setError('');
      } catch (e) {
        if (!abort.signal.aborted) setError((e as Error).message);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [qs, data.status?.lastSync]);

  const set = (patch: Partial<typeof filter>) => setFilter((f) => ({ ...f, page: 1, ...patch }));

  return (
    <Card title={`Trade history${res ? ` (${res.count})` : ''}`} action={<a className="btn" href={`/api/trades?${qs}&format=csv`}>Export CSV</a>}>
      <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        <label className="text-xs text-muted">Pair<input className="input" placeholder="BTCUSDT" value={filter.q} onChange={(e) => set({ q: e.target.value })} /></label>
        <label className="text-xs text-muted">Type
          <select className="input" value={filter.side} onChange={(e) => set({ side: e.target.value })}>
            <option value="">All</option>
            <option value="BUY">Buy only</option>
            <option value="SELL">Sell only</option>
            <option value="CONVERT">Conversions</option>
          </select>
        </label>
        <label className="text-xs text-muted">From (UTC)<input type="date" className="input" value={filter.from} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="text-xs text-muted">To (UTC)<input type="date" className="input" value={filter.to} onChange={(e) => set({ to: e.target.value })} /></label>
      </div>
      {error && <p role="alert" className="text-down">{error}</p>}
      {res ? <TradeTable rows={res.rows} /> : !error && <p className="py-8 text-center text-muted">Loading…</p>}
      {res && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm text-muted">
          <button className="btn" disabled={res.page <= 1} onClick={() => set({ page: res.page - 1 })}>Previous</button>
          Page {res.page} of {res.pages}
          <button className="btn" disabled={res.page >= res.pages} onClick={() => set({ page: res.page + 1 })}>Next</button>
        </div>
      )}
    </Card>
  );
}
