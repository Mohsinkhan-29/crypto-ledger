'use client';
import Link from 'next/link';
import { useState } from 'react';
import { post, useApp } from '@/components/app';
import { Card } from '@/components/ui';

export default function Settings() {
  const { me, data, reload, live } = useApp();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(route: string, body: object = {}) {
    setBusy(true);
    setError('');
    try {
      await post(route, body);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!me) return null;
  if (!me.database) return <Card title="Binance connection">This server has no database configured, so only demo mode works. See the README.</Card>;
  if (!me.user) {
    return <Card title="Binance connection"><Link href="/login" className="btn inline-block">Sign in or create an account</Link></Card>;
  }

  return (
    <div className="max-w-xl space-y-4">
      {error && <div role="alert" className="card text-down">{error}</div>}
      {me.user.connected ? (
        <Card title="Binance connection">
          <dl className="mb-4 grid grid-cols-2 gap-y-2 text-sm">
            <dt className="text-muted">API status</dt>
            <dd className={data.status?.error ? 'text-down' : 'text-up'}>{data.status?.error ? 'Error' : 'Connected, read-only'}</dd>
            <dt className="text-muted">Live prices</dt><dd>{live ? 'Streaming' : 'Refreshed every minute'}</dd>
            <dt className="text-muted">IP restriction</dt>
            <dd className={data.status?.ipRestrict ? '' : 'text-amber-300'}>{data.status?.ipRestrict ? 'On' : 'Off (recommended: on)'}</dd>
            <dt className="text-muted">Last sync</dt>
            <dd>{data.status?.lastSync ? new Date(data.status.lastSync).toLocaleString() : 'Not finished yet'}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={busy} onClick={() => run('sync')}>Sync now</button>
            <button className="btn" disabled={busy} onClick={() => run('sync', { deep: true })}>Deep scan all pairs</button>
            <button className="btn !text-down" disabled={busy} onClick={() => confirm('Delete the API key and all synced data?') && run('disconnect')}>Disconnect</button>
          </div>
          <p className="mt-3 text-xs text-muted">A normal sync checks coins you hold, deposited or converted. A deep scan also finds coins you bought and fully sold. It can take 15 minutes or more. Keep this tab open.</p>
        </Card>
      ) : (
        <Card title="Connect Binance">
          <p className="mb-3 text-sm text-muted">
            Create an API key with only “Enable Reading” ticked. Keys that can trade, transfer or withdraw are rejected.
            The secret is sent once to the server, stored encrypted, and never sent back.
          </p>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run('connect', Object.fromEntries(new FormData(e.currentTarget))); }}>
            <label className="block text-xs text-muted">API key<input name="apiKey" required autoComplete="off" className="input" /></label>
            <label className="block text-xs text-muted">API secret<input name="secret" type="password" required autoComplete="off" className="input" /></label>
            <label className="block text-xs text-muted">History start date (default: 3 years ago)<input name="since" type="date" min="2017-07-01" className="input" /></label>
            <label className="block text-xs text-muted">Extra coins you traded but no longer hold<input name="extra" placeholder="ADA, DOGE, AVAX" className="input" /></label>
            <button className="btn !bg-accent !text-black" disabled={busy}>{busy ? 'Checking…' : 'Connect'}</button>
          </form>
        </Card>
      )}
      <button className="btn" onClick={() => run('logout')}>Sign out</button>
    </div>
  );
}
