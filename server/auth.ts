import { createHash, randomBytes } from 'node:crypto';
import type { DB } from './db.ts';
import type { Cache } from './cache.ts';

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
  google_sub: string | null;
  name: string | null;
  headline: string | null;
  avatar_url: string | null;
  show_avatar: number;
}

/** Colunas do usuário, com o prefixo da tabela quando há join. */
const cols = (t = '') => ['id', 'email', 'paid_at', 'revoked_at', 'google_sub', 'name', 'headline', 'avatar_url', 'show_avatar'].map((c) => t + c).join(', ');

export const normalizeEmail = (e: unknown) => (typeof e === 'string' ? e.trim().toLowerCase() : '');
export const validEmail = (e: string) => e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export async function upsertUser(db: DB, email: string, now: Date): Promise<User> {
  await db.run('insert into users (email, created_at) values (?, ?) on conflict(email) do nothing', email, now.toISOString());
  return (await db.get<User>(`select ${cols()} from users where email = ?`, email))!;
}

export const hasAccess = (u: User | null) => !!u && !!u.paid_at && !u.revoked_at;

export async function createLoginToken(db: DB, userId: number, now: number): Promise<string> {
  const t = newToken();
  await db.run('insert into login_tokens (hash, user_id, expires_at) values (?, ?, ?)', hash(t), userId, now + LOGIN_TTL);
  return t;
}

/**
 * Consome um link de login (uso único). Devolve o usuário ou null.
 * Um update condicional só: com duas instâncias da API, dois cliques no mesmo link não viram duas sessões.
 */
export async function consumeLoginToken(db: DB, token: string, now: number): Promise<number | null> {
  const row = await db.get<{ user_id: number }>(
    'update login_tokens set used = 1 where hash = ? and used = 0 and expires_at >= ? returning user_id',
    hash(token),
    now,
  );
  return row?.user_id ?? null;
}

export async function createSession(db: DB, userId: number, now: number): Promise<string> {
  const t = newToken();
  await db.run('delete from sessions where expires_at < ?', now);
  await db.run('insert into sessions (hash, user_id, expires_at) values (?, ?, ?)', hash(t), userId, now + SESSION_TTL);
  return t;
}

/*
 * Cache de sessão (cache-aside). O Caddy pergunta /api/acesso a cada arquivo de /conteudo/*, então
 * esta é a consulta mais quente da API. Duas chaves, para invalidar com precisão:
 *   s:<hash da sessão> -> "<id do usuário>:<expira em>"  (não muda durante a vida da sessão)
 *   u:<id>             -> o usuário em JSON               (apagado quando o acesso muda)
 */
const SESSION_CACHE_TTL = 300;
const USER_CACHE_TTL = 60;
const sKey = (token: string) => `s:${hash(token)}`;
const uKey = (id: number) => `u:${id}`;

export async function sessionUser(db: DB, cache: Cache, token: string | undefined, now: number): Promise<User | null> {
  if (!token) return null;
  const s = await cache.get(sKey(token));
  if (s) {
    const [id, exp] = s.split(':').map(Number);
    if (exp <= now) return null;
    const u = await cache.get(uKey(id));
    if (u) return JSON.parse(u) as User;
  }
  const row = await db.get<User & { expires_at: number }>(
    `select ${cols('u.')}, s.expires_at from sessions s join users u on u.id = s.user_id where s.hash = ? and s.expires_at > ?`,
    hash(token),
    now,
  );
  if (!row) return null;
  const { expires_at, ...user } = row;
  await cache.set(sKey(token), `${user.id}:${expires_at}`, SESSION_CACHE_TTL);
  await cache.set(uKey(user.id), JSON.stringify(user), USER_CACHE_TTL);
  return user;
}

/** Chame depois de mudar pagamento ou revogação: a próxima leitura vem do banco. */
export const forgetUser = (cache: Cache, userId: number) => cache.del(uKey(userId));

export async function deleteSession(db: DB, cache: Cache, token: string) {
  await db.run('delete from sessions where hash = ?', hash(token));
  await cache.del(sKey(token));
}

/**
 * Entrada pelo Google. A conta é a do e-mail: quem comprou com o e-mail X e entra com o Google
 * desse mesmo e-mail cai na mesma conta (o Google garante o e-mail com email_verified).
 * Depois de ligada, a conta é achada pelo `sub` do Google, que não muda se o e-mail mudar.
 */
export async function upsertGoogleUser(
  db: DB,
  g: { sub: string; email: string; name: string | null; picture: string | null },
  now: Date,
): Promise<User> {
  const bySub = await db.get<User>(`select ${cols()} from users where google_sub = ?`, g.sub);
  const u = bySub ?? (await upsertUser(db, normalizeEmail(g.email), now));
  await db.run(
    'update users set google_sub = ?, name = coalesce(name, ?), avatar_url = ? where id = ?',
    g.sub,
    g.name ? g.name.slice(0, 80) : null,
    g.picture,
    u.id,
  );
  return (await db.get<User>(`select ${cols()} from users where id = ?`, u.id))!;
}

export interface Profile {
  name: string | null;
  headline: string | null;
  showAvatar: boolean;
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) || null : null);

export async function updateProfile(db: DB, cache: Cache, userId: number, p: Record<string, unknown>) {
  await db.run(
    'update users set name = ?, headline = ?, show_avatar = ? where id = ?',
    clean(p.name, 80),
    clean(p.headline, 120),
    p.showAvatar === false ? 0 : 1,
    userId,
  );
  await forgetUser(cache, userId);
}

/** O que a API mostra do usuário para ele mesmo. */
export const publicProfile = (u: User) => ({
  name: u.name,
  headline: u.headline,
  avatarUrl: u.show_avatar ? u.avatar_url : null,
  hasAvatar: !!u.avatar_url,
  showAvatar: !!u.show_avatar,
  google: !!u.google_sub,
});

/**
 * Exclusão da conta (LGPD): apaga sessões, progresso e dados de perfil e tira o e-mail.
 * As compras ficam, ligadas a um registro anônimo, porque são registro fiscal.
 */
export async function deleteAccount(db: DB, cache: Cache, userId: number, now: Date) {
  await db.run('delete from sessions where user_id = ?', userId);
  await db.run('delete from login_tokens where user_id = ?', userId);
  await db.run('delete from progress where user_id = ?', userId);
  await db.run('update suggestions set email = null, user_id = null where user_id = ?', userId);
  await db.run(
    `update users set email = ?, google_sub = null, name = null, headline = null, avatar_url = null, revoked_at = coalesce(revoked_at, ?) where id = ?`,
    `excluida-${userId}@contas.invalid`,
    now.toISOString(),
    userId,
  );
  await forgetUser(cache, userId);
}
