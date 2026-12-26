import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cookies } from 'next/headers';
import { db } from './db';

const kdf = promisify(scrypt) as (p: string, s: string, n: number) => Promise<Buffer>;
const DAYS = 7;

function key(purpose: string) {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 32) throw new Error('APP_SECRET must be set to at least 32 random characters.');
  return createHash('sha256').update(`${purpose}:${s}`).digest();
}

export function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key('enc'), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}

export function decrypt(blob: string) {
  const [iv, tag, body] = blob.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key('enc'), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString('utf8');
}

const mac = (s: string) => createHmac('sha256', key('session')).update(s).digest('base64url');

async function startSession(userId: number) {
  const payload = `${userId}.${Date.now() + DAYS * 864e5}`;
  (await cookies()).set('session', `${payload}.${mac(payload)}`, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: DAYS * 86400,
  });
}

export async function endSession() {
  (await cookies()).delete('session');
}

export async function currentUser(): Promise<number | null> {
  const [id, exp, sig] = ((await cookies()).get('session')?.value ?? '').split('.');
  if (!sig || Number(exp) < Date.now()) return null;
  const good = mac(`${id}.${exp}`);
  return sig.length === good.length && timingSafeEqual(Buffer.from(sig), Buffer.from(good)) ? Number(id) : null;
}

export async function register(email: string, password: string) {
  if (process.env.ALLOW_SIGNUP === 'false') throw new Error('Sign-up is disabled on this server.');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter a valid email address.');
  if (password.length < 10) throw new Error('Password must be at least 10 characters.');
  const salt = randomBytes(16).toString('hex');
  const hash = `${salt}:${(await kdf(password, salt, 64)).toString('hex')}`;
  const [u] = await db('insert into users (email, password) values ($1, $2) on conflict do nothing returning id', [email, hash]);
  if (!u) throw new Error('That email is already registered.');
  await startSession(u.id);
}

export async function login(email: string, password: string) {
  const [u] = await db('select * from users where email = $1', [email]);
  if (u && Number(u.locked_until) > Date.now()) throw new Error('Too many attempts. Try again in 15 minutes.');
  const [salt, hash] = (u?.password ?? 'x:00').split(':');
  const got = await kdf(password, salt, 64);
  const want = Buffer.from(hash, 'hex');
  if (!u || want.length !== got.length || !timingSafeEqual(got, want)) {
    if (u) {
      await db(
        `update users set fails = case when fails >= 4 then 0 else fails + 1 end,
         locked_until = case when fails >= 4 then $2 else locked_until end where id = $1`,
        [u.id, Date.now() + 15 * 60_000],
      );
    }
    throw new Error('Wrong email or password.');
  }
  await db('update users set fails = 0 where id = $1', [u.id]);
  await startSession(u.id);
}
