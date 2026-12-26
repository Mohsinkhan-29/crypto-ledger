'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { portfolio } from '@/lib/data';
import { money, tone, pct } from './ui';

export type Data = Awaited<ReturnType<typeof portfolio>>;
type Me = { user: { email: string; connected: boolean } | null; database: boolean };
type Ctx = { data: Data; me: Me | null; reload: () => Promise<void>; live: boolean };

const Context = createContext<Ctx | null>(null);
export const useApp = () => useContext(Context)!;

export async function post(route: string, body: object = {}) {
  const res = await fetch(`/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({ error: 'The server did not respond.' }));
  if (!res.ok) throw new Error(json.error);
  return json;
}

const NAV = [
  ['/dashboard', 'Overview'], ['/holdings', 'Holdings'], ['/trades', 'Trade History'],
  ['/positions', 'Open Positions'], ['/analytics', 'Analytics'], ['/settings', 'Settings'],
];

/** Live prices straight from Binance's public stream (no credentials involved). */
function useLivePrices(data: Data | null) {
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [connected, setConnected] = useState(false);
  const assets = data?.mode === 'live' ? data.holdings.filter((h) => !h.stable && h.priced).slice(0, 100).map((h) => h.asset).sort().join(',') : '';

  useEffect(() => {
    if (!assets) return;
    let ws: WebSocket;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;
    const buffer: Record<string, number> = {};
    const flush = setInterval(() => setPrices((p) => ({ ...p, ...buffer })), 2000);
    const open = () => {
      const streams = assets.split(',').map((a) => `${a.toLowerCase()}usdt@miniTicker`).join('/');
      ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${streams}`);
      ws.onopen = () => setConnected(true);
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data).data;
        if (d?.s) buffer[d.s.slice(0, -4)] = Number(d.c);
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) timer = setTimeout(open, 5000);
      };
    };
    open();
    return () => {
      closed = true;
      clearInterval(flush);
      clearTimeout(timer);
      ws.close();
      setConnected(false);
    };
  }, [assets]);

  const merged = useMemo(() => {
    if (!data || data.mode !== 'live') return data;
    const holdings = data.holdings.map((h) => {
      const price = prices[h.asset] ?? h.price;
      const value = h.qty * price;
      const unrealized = price ? value - h.cost : 0;
      return { ...h, price, value, unrealized, pct: h.cost && price ? (unrealized / h.cost) * 100 : 0 };
    });
    const value = holdings.reduce((s, h) => s + h.value, 0);
    const delta = value - data.summary.value;
    const s = data.summary;
    return {
      ...data,
      holdings: holdings.map((h) => ({ ...h, allocation: value ? (h.value / value) * 100 : 0 })),
      summary: { ...s, value, unrealized: s.unrealized + delta, total: s.total + delta, today: s.today + delta },
    };
  }, [data, prices]);

  return { merged, connected };
}

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [data, setData] = useState<Data | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const syncing = useRef(false);
  const { merged, connected } = useLivePrices(data);

  const reload = useCallback(async () => {
    try {
      const [p, m] = await Promise.all(['portfolio', 'me'].map(async (r) => {
        const res = await fetch(`/api/${r}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        return json;
      }));
      setData(p);
      setMe(m);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    reload();
    const t = setInterval(() => !document.hidden && reload(), 60_000);
    return () => clearInterval(t);
  }, [reload]);

  // Drive the server-side sync: run queued steps, and refresh every 5 minutes.
  const status = data?.status;
  useEffect(() => {
    if (!status || syncing.current) return;
    if (!status.syncing && Date.now() - status.lastSync < 5 * 60_000) return;
    syncing.current = true;
    (async () => {
      try {
        const r = await post('sync');
        if (r.waitMs) await new Promise((ok) => setTimeout(ok, Math.min(r.waitMs, 60_000)));
      } catch {
        await new Promise((ok) => setTimeout(ok, 15_000));
      }
      syncing.current = false; // before reload, so the new status can start the next step
      await reload();
    })();
  }, [status, reload]);

  useEffect(() => setOpen(false), [path]);

  if (path === '/login') return <>{children}</>;
  const view = merged ?? data;

  return (
    <div className="min-h-screen lg:pl-56">
      <aside className={`fixed inset-y-0 left-0 z-30 w-56 border-r border-line bg-panel p-4 transition-transform lg:translate-x-0 ${open ? '' : '-translate-x-full'}`}>
        <div className="mb-6 text-lg font-semibold tracking-tight"><span className="text-accent">◆</span> Coinfolio</div>
        <nav className="space-y-1">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}
              className={`block rounded-lg px-3 py-3 text-sm lg:py-2 ${path === href ? 'bg-line text-white' : 'text-muted hover:text-white'}`}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="absolute inset-x-4 bottom-4 truncate text-xs text-muted">
          {me?.user ? me.user.email : me?.database ? <Link href="/login" className="text-accent">Sign in</Link> : 'Demo only (no database)'}
        </div>
      </aside>
      {open && <button aria-label="Close menu" className="fixed inset-0 z-20 bg-black/60 lg:hidden" onClick={() => setOpen(false)} />}

      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-bg/95 px-4 py-3 backdrop-blur">
        <button aria-label="Open menu" aria-expanded={open} className="btn lg:hidden" onClick={() => setOpen(true)}>☰</button>
        <h1 className="font-semibold">{NAV.find((n) => n[0] === path)?.[1]}</h1>
        {view && (
          <div className="ml-auto flex items-center gap-2 text-right text-xs text-muted">
            {view.mode === 'demo' ? (
              <span className="rounded-full bg-amber-500/15 px-3 py-1 font-semibold text-amber-300">DEMO DATA</span>
            ) : (
              <span>
                <span className={view.status?.error ? 'text-down' : 'text-up'}>●</span>{' '}
                {view.status?.error ? 'API error' : view.status?.syncing ? `Syncing, ${view.status.remaining} steps left` : connected ? 'Live' : 'Connected'}
                <br />
                {view.status?.lastSync ? `Last sync ${new Date(view.status.lastSync).toLocaleTimeString()}` : 'First sync in progress'}
              </span>
            )}
          </div>
        )}
      </header>

      <main className="space-y-4 p-4">
        {error && <div role="alert" className="card text-down">{error} <button className="btn ml-2" onClick={reload}>Retry</button></div>}
        {view?.status?.error && <div role="alert" className="card text-down">{view.status.error}</div>}
        {view?.mode === 'demo' && (
          <div className="card text-sm text-muted">
            These numbers are made up. <Link href="/settings" className="text-accent">Connect your Binance account</Link> to see your own.
          </div>
        )}
        {view?.warnings.map((w) => <div key={w} className="card text-sm text-amber-300">{w}</div>)}
        {!view ? (!error && <Loading />) : (
          <Context.Provider value={{ data: view, me, reload, live: connected }}>{children}</Context.Provider>
        )}
      </main>
    </div>
  );
}

const Loading = () => (
  <div aria-busy className="grid grid-cols-2 gap-3 xl:grid-cols-6">
    {Array.from({ length: 6 }, (_, i) => <div key={i} className="card h-24 animate-pulse" />)}
    <span className="sr-only">Loading</span>
  </div>
);

export function Summary() {
  const { summary: s } = useApp().data;
  const cards = [
    ['Portfolio balance', money(s.value), ''],
    ['Total P&L', money(s.total, true), tone(s.total)],
    ["Today's P&L (UTC)", money(s.today, true), tone(s.today)],
    ['Realized P&L', money(s.realized, true), tone(s.realized)],
    ['Unrealized P&L', money(s.unrealized, true), tone(s.unrealized)],
    ['Performance', pct(s.performance), tone(s.performance)],
  ];
  return (
    <section className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
      {cards.map(([label, value, color]) => (
        <div key={label} className="card">
          <div className="text-xs text-muted">{label}</div>
          <div className={`mt-1 truncate text-lg font-semibold tabular-nums sm:text-2xl ${color}`}>{value}</div>
        </div>
      ))}
    </section>
  );
}
