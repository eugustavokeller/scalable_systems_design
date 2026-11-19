import { createHash, randomBytes } from 'node:crypto';
import type { DB } from './db.ts';

/** Tokens aleatórios guardados só como hash: vazar o banco não vaza sessões nem links de login. */
export const newToken = () => randomBytes(32).toString('base64url');
export const hash = (t: string) => createHash('sha256').update(t).digest('hex');

const LOGIN_TTL = 30 * 60_000;
export const SESSION_TTL = 180 * 24 * 3600_000;

export interface User {
  id: number;
  email: string;
  paid_at: string | null;
  revoked_at: string | null;
}

export const normalizeEmail = (e: unknown) => (typeof e === 'string' ? e.trim().toLowerCase() : '');
export const validEmail = (e: string) => e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export function upsertUser(db: DB, email: string, now: Date): User {
  db.prepare('insert into users (email, created_at) values (?, ?) on conflict(email) do nothing').run(email, now.toISOString());
  return db.prepare('select id, email, paid_at, revoked_at from users where email = ?').get(email) as unknown as User;
}

export const hasAccess = (u: User | null) => !!u && !!u.paid_at && !u.revoked_at;

export function createLoginToken(db: DB, userId: number, now: number): string {
  const t = newToken();
  db.prepare('insert into login_tokens (hash, user_id, expires_at) values (?, ?, ?)').run(hash(t), userId, now + LOGIN_TTL);
  return t;
}

/** Consome um link de login (uso único). Devolve o usuário ou null. */
export function consumeLoginToken(db: DB, token: string, now: number): number | null {
  const row = db.prepare('select user_id, expires_at, used from login_tokens where hash = ?').get(hash(token)) as
    | { user_id: number; expires_at: number; used: number }
    | undefined;
  if (!row || row.used || row.expires_at < now) return null;
  db.prepare('update login_tokens set used = 1 where hash = ?').run(hash(token));
  return row.user_id;
}

export function createSession(db: DB, userId: number, now: number): string {
  const t = newToken();
  db.prepare('delete from sessions where expires_at < ?').run(now);
  db.prepare('insert into sessions (hash, user_id, expires_at) values (?, ?, ?)').run(hash(t), userId, now + SESSION_TTL);
  return t;
}

export function sessionUser(db: DB, token: string | undefined, now: number): User | null {
  if (!token) return null;
  const row = db
    .prepare('select u.id, u.email, u.paid_at, u.revoked_at from sessions s join users u on u.id = s.user_id where s.hash = ? and s.expires_at > ?')
    .get(hash(token), now);
  return (row as unknown as User) ?? null;
}

export const deleteSession = (db: DB, token: string) => db.prepare('delete from sessions where hash = ?').run(hash(token));
