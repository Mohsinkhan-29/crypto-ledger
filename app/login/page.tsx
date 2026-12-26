'use client';
import Link from 'next/link';
import { useState } from 'react';
import { post } from '@/components/app';

export default function Login() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await post(mode, Object.fromEntries(new FormData(e.currentTarget)));
      location.href = '/settings';
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-3">
        <h1 className="text-lg font-semibold"><span className="text-accent">◆</span> {mode === 'login' ? 'Sign in' : 'Create account'}</h1>
        {error && <p role="alert" className="text-sm text-down">{error}</p>}
        <label className="block text-xs text-muted">Email<input name="email" type="email" required autoComplete="email" className="input" /></label>
        <label className="block text-xs text-muted">Password<input name="password" type="password" required minLength={10} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} className="input" /></label>
        <button className="btn w-full !bg-accent !text-black" disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="w-full text-sm text-muted" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
        </button>
        <Link href="/dashboard" className="block text-center text-sm text-accent">View the demo</Link>
      </form>
    </main>
  );
}
