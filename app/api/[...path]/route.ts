import { NextResponse, type NextRequest } from 'next/server';
import { currentUser, encrypt, endSession, login, register } from '@/lib/auth';
import { BinanceError, assertReadOnly } from '@/lib/binance';
import { portfolio, trades } from '@/lib/data';
import { db } from '@/lib/db';
import { newState, plan, syncStep } from '@/lib/sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Ctx = { params: Promise<{ path: string[] }> };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest, { params }: Ctx) {
  const route = (await params).path.join('/');
  try {
    if (route === 'health') return NextResponse.json({ ok: true });
    if (route === 'me') {
      const id = process.env.DATABASE_URL ? await currentUser() : null;
      const [u] = id ? await db('select email, (c.user_id is not null) as connected from users u left join connections c on c.user_id = u.id where u.id = $1', [id]) : [];
      return NextResponse.json({ user: u ?? null, database: Boolean(process.env.DATABASE_URL) });
    }
    if (route === 'portfolio') return NextResponse.json(await portfolio());
    if (route === 'trades') {
      const { all, ...page } = await trades(req.nextUrl.searchParams);
      if (req.nextUrl.searchParams.get('format') !== 'csv') return NextResponse.json(page);
      const head = 'Time (UTC),Pair,Type,Price,Quantity,Fee,Fee asset,Fee USD,Realized P&L USD';
      const lines = all.map((r) =>
        [new Date(r.time).toISOString(), r.symbol, r.side, r.price, r.qty, r.fee, r.feeAsset, r.feeUsd.toFixed(8), r.realized.toFixed(8)].join(','));
      return new NextResponse([head, ...lines].join('\n'), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="coinfolio-trades${page.mode === 'demo' ? '-DEMO' : ''}.csv"`,
        },
      });
    }
    return fail('Not found', 404);
  } catch (e) {
    console.error(route, (e as Error).message);
    return fail(e instanceof BinanceError ? e.message : 'Could not load data. Check the server logs.', 500);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const route = (await params).path.join('/');
  // CSRF: cookies are SameSite=Lax, and cross-origin posts are refused.
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return fail('Bad origin', 403);
  const body = await req.json().catch(() => ({}));
  try {
    if (route === 'register' || route === 'login') {
      const email = String(body.email ?? '').trim().toLowerCase();
      await (route === 'register' ? register : login)(email, String(body.password ?? ''));
      return NextResponse.json({ ok: true });
    }
    if (route === 'logout') {
      await endSession();
      return NextResponse.json({ ok: true });
    }

    const user = await currentUser();
    if (!user) return fail('Please sign in.', 401);

    if (route === 'connect') {
      const apiKey = String(body.apiKey ?? '').trim();
      const secret = String(body.secret ?? '').trim();
      if (!apiKey || !secret) return fail('Enter both the API key and the secret.');
      const { ipRestrict } = await assertReadOnly({ apiKey, secret });
      const since = Date.parse(body.since) || Date.now() - 3 * 365 * 864e5;
      const extra = String(body.extra ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).slice(0, 100);
      const state = newState(Math.max(since, Date.parse('2017-07-01')), ipRestrict, extra);
      plan(state);
      await db('delete from events where user_id = $1', [user]); // never mix two accounts
      await db(
        `insert into connections (user_id, api_key, secret, state) values ($1,$2,$3,$4)
         on conflict (user_id) do update set api_key = $2, secret = $3, state = $4, lease = 0`,
        [user, encrypt(apiKey), encrypt(secret), JSON.stringify(state)],
      );
      return NextResponse.json({ ok: true });
    }
    if (route === 'disconnect') {
      await db('delete from connections where user_id = $1', [user]);
      await db('delete from events where user_id = $1', [user]);
      return NextResponse.json({ ok: true });
    }
    if (route === 'sync') {
      if (body.deep) {
        const [c] = await db('select state from connections where user_id = $1 and lease < $2', [user, Date.now()]);
        if (!c) return fail('A sync step is running. Try again in a few seconds.', 409);
        c.state.deep = true;
        plan(c.state);
        await db('update connections set state = $2 where user_id = $1', [user, JSON.stringify(c.state)]);
      }
      return NextResponse.json(await syncStep(user));
    }
    return fail('Not found', 404);
  } catch (e) {
    // messages from our own checks and from Binance are safe to show; credentials never appear in them
    return fail((e as Error).message);
  }
}
