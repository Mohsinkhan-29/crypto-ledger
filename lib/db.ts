import pg from 'pg';

const SCHEMA = `
create table if not exists users (
  id serial primary key, email text unique not null, password text not null,
  fails int not null default 0, locked_until bigint not null default 0
);
create table if not exists connections (
  user_id int primary key references users on delete cascade,
  api_key text not null, secret text not null, state jsonb not null, lease bigint not null default 0
);
create table if not exists events (
  user_id int not null references users on delete cascade,
  id text not null, time bigint not null, data jsonb not null, priced boolean not null default false,
  primary key (user_id, id)
);
create table if not exists daily_prices (
  asset text not null, day bigint not null, close double precision not null, primary key (asset, day)
);`;

const g = globalThis as unknown as { pool?: pg.Pool; ready?: Promise<unknown> };

export async function db<T = any>(sql: string, args: unknown[] = []): Promise<T[]> {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set. Only demo mode is available.');
  g.pool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  g.ready ??= g.pool.query(SCHEMA).catch((e) => {
    g.ready = undefined;
    throw e;
  });
  await g.ready;
  return (await g.pool.query(sql, args)).rows as T[];
}
