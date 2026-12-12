import { createHash, randomBytes } from 'node:crypto';
import type { DB } from './db.ts';
import type { Cache } from './cache.ts';
import { COUNTRY, GOALS, LEVELS, ROLES, SOURCES, TERMS_VERSION, oneOf } from '../src/lib/profileFields.ts';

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
  /** 'stripe' (comprou) ou 'manual' (liberado no painel); null sem acesso */
  access_source: string | null;
  /** checkout que criou esta conta (compra sem conta antes) */
  origin_checkout: string | null;
  /** quando a pessoa provou que o e-mail é dela (link do e-mail ou Google). null: conta criada por um checkout */
  email_verified_at: string | null;
  /** perfil exigido para liberar o curso (ADR 0020) */
  country: string | null;
  role: string | null;
  level: string | null;
  goal: string | null;
  source: string | null;
  /** versão dos termos aceita e quando */
  terms_version: string | null;
  terms_at: string | null;
  /** aceitou receber novidades por e-mail (opcional, nunca condição de acesso) */
  marketing: number;
  /** quer aparecer no mural de apoiadores */
  on_wall: number;
}

/** Colunas do usuário, com o prefixo da tabela quando há join. */
const cols = (t = '') =>
  [
    'id', 'email', 'paid_at', 'revoked_at', 'google_sub', 'name', 'headline', 'avatar_url', 'show_avatar', 'access_source', 'origin_checkout', 'email_verified_at',
    'country', 'role', 'level', 'goal', 'source', 'terms_version', 'terms_at', 'marketing', 'on_wall',
  ]
    .map((c) => t + c)
    .join(', ');

export const normalizeEmail = (e: unknown) => (typeof e === 'string' ? e.trim().toLowerCase() : '');
export const validEmail = (e: string) => e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export async function upsertUser(db: DB, email: string, now: Date): Promise<User> {
  await db.run('insert into users (email, created_at) values (?, ?) on conflict(email) do nothing', email, now.toISOString());
  return (await db.get<User>(`select ${cols()} from users where email = ?`, email))!;
}

/** Perfil completo: nome, país, área, nível, objetivo e os termos da versão atual aceitos. */
export const profileComplete = (u: User | null) =>
  !!u && !!u.name && !!u.country && !!u.role && !!u.level && !!u.goal && !!u.terms_at && u.terms_version === TERMS_VERSION;

/**
 * Curso livre com cadastro (ADR 0020): lê o curso inteiro quem provou o e-mail e completou o perfil.
 * Pagamento não libera nem tira acesso; contribuições só dão extras.
 */
export const hasAccess = (u: User | null) => !!u && !!u.email_verified_at && profileComplete(u);

/**
 * Link de login por e-mail. Guarda o e-mail, não o usuário: a conta só é criada quando o link é usado,
 * então pedir links para e-mails aleatórios não enche a tabela de usuários. `back` é para onde voltar.
 */
export async function createLoginLink(db: DB, email: string, back: string | null, now: number, ttl = LOGIN_TTL): Promise<string> {
  const t = newToken();
  await db.run('insert into login_links (hash, email, back, expires_at) values (?, ?, ?, ?)', hash(t), email, back, now + ttl);
  return t;
}

/**
 * Consome um link de login (uso único) e devolve o e-mail e o destino, ou null.
 * Um update condicional só: com duas instâncias da API, dois cliques no mesmo link não viram duas sessões.
 */
export async function consumeLoginLink(db: DB, token: string, now: number): Promise<{ email: string; back: string | null } | null> {
  if (!token) return null;
  const row = await db.get<{ email: string; back: string | null }>(
    'update login_links set used = 1 where hash = ? and used = 0 and expires_at >= ? returning email, back',
    hash(token),
    now,
  );
  return row ?? null;
}

/** A conta já foi usada por alguém (e-mail confirmado ou alguma sessão)? */
export async function accountWasUsed(db: DB, u: Pick<User, 'id' | 'email_verified_at'>): Promise<boolean> {
  return !!u.email_verified_at || !!(await db.get('select 1 as x from sessions where user_id = ?', u.id));
}

/**
 * Primeira vez que a pessoa prova que o e-mail é dela. Se a conta nasceu de um checkout (o e-mail foi
 * digitado no Stripe, sem prova), as sessões abertas até aqui podem ser de quem digitou o e-mail de
 * outra pessoa: elas são apagadas e só fica a sessão de quem acabou de provar.
 */
export async function markEmailVerified(db: DB, cache: Cache, u: Pick<User, 'id' | 'email_verified_at'>, now: Date) {
  if (u.email_verified_at) return;
  await db.run('delete from sessions where user_id = ?', u.id);
  await db.run('update users set email_verified_at = coalesce(email_verified_at, ?) where id = ?', now.toISOString(), u.id);
  await forgetUser(cache, u.id);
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
 * Sair de todos os aparelhos. Basta apagar as sessões e o usuário do cache: as chaves s:<hash> que
 * sobrarem no cache não acham mais o usuário em u:<id> e a consulta ao banco não encontra a sessão.
 */
export async function deleteAllSessions(db: DB, cache: Cache, userId: number) {
  await db.run('delete from sessions where user_id = ?', userId);
  await forgetUser(cache, userId);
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

/**
 * Salva o perfil. Campos de lista só aceitam as opções conhecidas (o resto vira null). O aceite dos
 * termos só é gravado quando a pessoa marca a caixa (`acceptTerms: true`), com a versão e a data:
 * é a prova do aceite. Desmarcar depois não apaga o aceite já dado.
 */
export async function updateProfile(db: DB, cache: Cache, userId: number, p: Record<string, unknown>, now = new Date()) {
  const country = typeof p.country === 'string' && COUNTRY.test(p.country.toUpperCase()) ? p.country.toUpperCase() : null;
  await db.run(
    `update users set name = ?, headline = ?, show_avatar = ?, country = ?, role = ?, level = ?, goal = ?, source = ?, marketing = ?, on_wall = ? where id = ?`,
    clean(p.name, 80),
    clean(p.headline, 120),
    p.showAvatar === false ? 0 : 1,
    country,
    oneOf(ROLES, p.role),
    oneOf(LEVELS, p.level),
    oneOf(GOALS, p.goal),
    oneOf(SOURCES, p.source),
    p.marketing === true ? 1 : 0,
    p.onWall === true ? 1 : 0,
    userId,
  );
  if (p.acceptTerms === true) await db.run('update users set terms_version = ?, terms_at = ? where id = ?', TERMS_VERSION, now.toISOString(), userId);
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
  country: u.country,
  role: u.role,
  level: u.level,
  goal: u.goal,
  source: u.source,
  marketing: !!u.marketing,
  onWall: !!u.on_wall,
  termsAccepted: !!u.terms_at && u.terms_version === TERMS_VERSION,
  complete: profileComplete(u),
});

/**
 * Exclusão da conta (LGPD): apaga sessões, progresso e dados de perfil e tira o e-mail.
 * As contribuições ficam, ligadas a um registro anônimo, porque são registro fiscal.
 */
export async function deleteAccount(db: DB, cache: Cache, userId: number, now: Date) {
  await db.run('delete from sessions where user_id = ?', userId);
  await db.run('delete from login_tokens where user_id = ?', userId);
  await db.run('delete from login_links where email = (select email from users where id = ?)', userId);
  await db.run('delete from progress where user_id = ?', userId);
  await db.run('delete from certificates where user_id = ?', userId);
  await db.run('update suggestions set email = null, user_id = null where user_id = ?', userId);
  await db.run(
    `update users set email = ?, google_sub = null, name = null, headline = null, avatar_url = null, country = null, role = null, level = null, goal = null,
       source = null, marketing = 0, on_wall = 0, revoked_at = coalesce(revoked_at, ?) where id = ?`,
    `excluida-${userId}@contas.invalid`,
    now.toISOString(),
    userId,
  );
  await forgetUser(cache, userId);
}
