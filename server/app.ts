import { MAIL, asLang, errorText, langOfPath, langOfReq, page, type Lang } from './i18n.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DB } from './db.ts';
import { memoryCache, type Cache } from './cache.ts';
import { pkce, type OAuthProvider } from './google.ts';
import { parseResultPath, resultPage, weekKey } from './challenges.ts';
import {
  accountWasUsed,
  consumeLoginLink,
  createLoginLink,
  createSession,
  deleteAccount,
  deleteAllSessions,
  deleteSession,
  forgetUser,
  hasAccess,
  markEmailVerified,
  normalizeEmail,
  publicProfile,
  sessionUser,
  SESSION_TTL,
  updateProfile,
  upsertGoogleUser,
  upsertUser,
  validEmail,
  type User,
} from './auth.ts';

/** O que a API precisa do Stripe (a implementação real está em stripe.ts; os testes usam uma falsa). */
export interface CheckoutInfo {
  id: string;
  paid: boolean;
  email: string | null;
  amount: number | null;
  currency: string | null;
  paymentIntent: string | null;
  /** metadata.produto do checkout: só PRODUCT libera o curso (a conta Stripe pode vender outras coisas) */
  product: string | null;
  /** idioma da página em que a compra começou (metadata.idioma): o do e-mail de boas-vindas */
  lang?: Lang;
  /** assentos comprados (metadata.assentos), só no plano para times */
  seats?: number | null;
}
/** `eventId`: id do evento no Stripe, para processar cada um uma vez só (o Stripe reenvia). */
export type PaymentEvent = { eventId?: string } & (
  | { type: 'paid'; checkout: CheckoutInfo }
  | { type: 'refunded'; paymentIntent: string }
  /** contestação (chargeback) aberta: o acesso sai enquanto o banco decide */
  | { type: 'disputed'; paymentIntent: string }
  /** contestação encerrada a favor do vendedor: o acesso volta */
  | { type: 'dispute_won'; paymentIntent: string }
  | { type: 'ignored' }
);
export const PRODUCT = 'curso-completo';
/** Plano para times (ADR 0019): N assentos do curso completo, distribuídos pelo dono do time. */
export const TEAM_PRODUCT = 'time';
export const TEAM_MIN_SEATS = 3;
export const TEAM_MAX_SEATS = 200;
export interface Payments {
  /** o preço por assento do plano para times está configurado */
  teams?: boolean;
  createCheckout(o: { email?: string; successUrl: string; cancelUrl: string; lang?: Lang; seats?: number }): Promise<{ url: string }>;
  getCheckout(id: string): Promise<CheckoutInfo>;
  /** Valida a assinatura do webhook e traduz o evento. Lança erro se a assinatura for inválida. */
  parseWebhook(raw: Buffer, signature: string): PaymentEvent;
}
export interface Mailer {
  send(m: { to: string; subject: string; text: string }): Promise<void>;
}

export interface Deps {
  db: DB;
  /** Cache de sessão e contadores do limite por IP. Sem ele, memória (um processo só). */
  cache?: Cache;
  payments: Payments | null;
  mailer: Mailer;
  /** URL pública do site, sem barra no fim (ex.: https://sistemasqueescalam.com.br) */
  baseUrl: string;
  /** Senha para scripts (Authorization: Bearer). Opcional: o painel usa a sessão de um e-mail admin. */
  adminToken: string | null;
  /** E-mails com acesso ao painel (ADMIN_EMAILS no .env), já em minúsculas. */
  adminEmails?: string[];
  /** Login com Google. null: só o link por e-mail. */
  google?: OAuthProvider | null;
  /** Só em desenvolvimento local (sem SMTP): devolve o link de login na resposta, para testar sem e-mail. */
  exposeLoginLink?: boolean;
  now?: () => number;
  log?: (msg: string) => void;
}

const COOKIE = 'sqe_session';
/** O link do e-mail de boas-vindas vale mais que o de login comum: a pessoa pode só abrir o e-mail no dia seguinte. */
const WELCOME_LINK_TTL = 3 * 24 * 3600_000;
const OAUTH_COOKIE = 'sqe_oauth';
const PROGRESS_LIMIT = 64 * 1024;
/** Só caminhos do próprio site: `/x`, nunca `//outro.site` (redirecionamento aberto). */
const safeBack = (v: unknown) => (typeof v === 'string' && /^\/(?![\/\\])[\w\-./#?=&%]*$/.test(v) && v.length < 300 ? v : null);
const SUGGESTION_KINDS = ['texto', 'simulacao', 'desafio', 'quiz', 'outro'] as const;
/**
 * Eventos do analytics próprio (ADR 0018). Nada que identifique a pessoa: só o nome, uma referência
 * curta (lição, missão, idioma) e um id de visita aleatório que o navegador guarda na aba (sessionStorage).
 */
export const EVENT_NAMES = ['landing', 'precos', 'missao', 'missao_ok', 'paywall', 'checkout', 'desafio_ok', 'desafio_link', 'desafio_visto', 'entrevista'] as const;
export type EventName = (typeof EVENT_NAMES)[number];
const VISIT = /^[a-z0-9]{8,32}$/;
const EVENT_REF = /^[a-z0-9:_-]{0,60}$/;
const SUGGESTION_STATUS = ['nova', 'aceita', 'feita', 'descartada'] as const;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Limite por IP em janela fixa. Os contadores ficam no cache: com Redis, valem para todas as instâncias. */
function limiter(cache: Cache, name: string, max: number, windowSec: number) {
  return async (key: string) => {
    if ((await cache.hit(`rl:${name}:${key}`, windowSec)) > max) throw new HttpError(429, 'Muitas tentativas. Tente de novo em alguns minutos.');
  };
}

function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      // passou do limite: responde 413 e descarta o resto (destruir o socket impediria o cliente de ler a resposta)
      if (size > limit) reject(new HttpError(413, 'Corpo grande demais.'));
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  // exigir JSON também protege contra CSRF: um formulário de outro site não consegue mandar este content-type sem preflight
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Envie JSON.');
  try {
    const v = JSON.parse((await readBody(req)).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'JSON inválido.');
  }
}

function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function createApp(deps: Deps) {
  const { db, mailer, baseUrl } = deps;
  const cache = deps.cache ?? memoryCache();
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((m: string) => console.log(m));
  const secure = baseUrl.startsWith('https://');
  const loginLimit = limiter(cache, 'login', 5, 15 * 60);
  const suggestLimit = limiter(cache, 'sugestao', 10, 15 * 60);
  const progressLimit = limiter(cache, 'progresso', 120, 15 * 60);
  const eventLimit = limiter(cache, 'evento', 300, 15 * 60);
  const inviteLimit = limiter(cache, 'convite', 20, 60 * 60);
  // por e-mail, além do limite por IP: um bot com muitos IPs não usa o SMTP do site para mandar e-mails a alguém
  const loginEmailLimit = limiter(cache, 'login-email', 3, 60 * 60);
  /** O link de login aponta para uma página com um botão "Entrar" (POST): scanners de e-mail que abrem links não o gastam. */
  const loginUrl = (t: string, lang: Lang = 'pt') => `${baseUrl}${page(lang, 'signin')}#t=${t}`;

  const addCookie = (res: ServerResponse, c: string) => {
    const prev = res.getHeader('Set-Cookie');
    res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [String(prev)] : []), c]);
  };
  const setSession = (res: ServerResponse, token: string | null) => {
    const attrs = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
    addCookie(res, token ? `${COOKIE}=${token}; Max-Age=${SESSION_TTL / 1000}; ${attrs}` : `${COOKIE}=; Max-Age=0; ${attrs}`);
  };
  // estado do login com Google: vive 10 min, só no caminho do retorno. Lax porque a volta do Google é navegação.
  const oauthAttrs = `Path=/api/auth/google; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const adminEmails = new Set((deps.adminEmails ?? []).map(normalizeEmail).filter(Boolean));
  const isAdmin = (u: User | null) => !!u && adminEmails.has(u.email);
  // admin vê o curso inteiro sem precisar comprar
  const canRead = (u: User | null) => hasAccess(u) || isAdmin(u);
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const redirect = (res: ServerResponse, to: string) => {
    res.writeHead(303, { Location: to, 'Cache-Control': 'no-store' });
    res.end();
  };
  const ip = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || '?';

  /**
   * Libera o curso para o e-mail do checkout e registra a compra. Idempotente: o retorno do checkout
   * e o webhook chegam os dois, e o Stripe reenvia webhooks. Uma compra já reembolsada nunca volta
   * a liberar, nem se um evento antigo de pagamento chegar depois do reembolso (fora de ordem).
   */
  const grant = async (c: CheckoutInfo): Promise<User | null> => {
    const email = normalizeEmail(c.email);
    const team = c.product === TEAM_PRODUCT;
    const seats = Math.min(TEAM_MAX_SEATS, Math.max(TEAM_MIN_SEATS, Math.floor(Number(c.seats) || 0)));
    if (!c.paid || !validEmail(email) || (c.product !== PRODUCT && !team)) return null;
    const blocked =
      (await db.get("select 1 as x from purchases where stripe_session = ? and status in ('reembolsada', 'contestada')", c.id)) ??
      (c.paymentIntent ? await db.get("select 1 as x from stripe_events where type = 'refunded' and payment_intent = ?", c.paymentIntent) : undefined);
    if (blocked) return null;
    const t = new Date(now()).toISOString();
    // conta nova criada por esta compra: guarda o checkout, para o retorno saber que pode entrar nela (veja /api/checkout/sucesso)
    await db.run('insert into users (email, created_at, origin_checkout) values (?, ?, ?) on conflict(email) do nothing', email, t, c.id);
    const u = (await db.get<User>('select id, email, paid_at, origin_checkout, email_verified_at from users where email = ?', email))!;
    await db.run("update users set paid_at = coalesce(paid_at, ?), revoked_at = null, access_source = 'stripe' where id = ?", t, u.id);
    await db.run(
      `insert into purchases (stripe_session, user_id, amount, currency, payment_intent, status, created_at, welcome_sent, product) values (?, ?, ?, ?, ?, 'paga', ?, 0, ?)
       on conflict(stripe_session) do nothing`,
      c.id,
      u.id,
      c.amount,
      c.currency,
      c.paymentIntent,
      t,
      team ? TEAM_PRODUCT : PRODUCT,
    );
    // compra de time: quem pagou vira dono do time e ocupa o primeiro assento
    if (team) {
      await db.run('insert into teams (owner_id, stripe_session, seats, created_at) values (?, ?, ?, ?) on conflict(stripe_session) do nothing', u.id, c.id, seats, t);
      const tm = (await db.get<{ id: number }>('select id from teams where stripe_session = ?', c.id))!;
      await db.run('insert into team_members (team_id, email, user_id, invited_at) values (?, ?, ?, ?) on conflict(team_id, email) do nothing', tm.id, email, u.id, t);
    }
    await forgetUser(cache, u.id);
    // e-mail de boas-vindas, uma vez por compra: é o que diz a quem pagou com Pix, ou fechou a aba, como entrar
    if (await db.get('update purchases set welcome_sent = 1 where stripe_session = ? and welcome_sent = 0 returning user_id', c.id)) {
      try {
        const lang = c.lang ?? 'pt';
        const link = loginUrl(await createLoginLink(db, email, `${page(lang, 'account')}?bemvindo=1`, now(), WELCOME_LINK_TTL), lang);
        await mailer.send({
          to: email,
          subject: MAIL[lang].welcomeSubject,
          text: MAIL[lang].welcomeText({ email, link, account: `${baseUrl}${page(lang, 'account')}`, refund: `${baseUrl}${page(lang, 'refund')}` }),
        });
      } catch (e) {
        // o acesso já está liberado; o e-mail falhar não pode desfazer a compra nem fazer o Stripe reenviar
        log(`e-mail de boas-vindas para ${email} falhou: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return { ...u, paid_at: u.paid_at ?? t, revoked_at: null } as User;
  };

  /**
   * Ainda tem direito ao curso? Uma compra individual paga, ou um assento num time ativo. A cortesia
   * manual (access_source 'manual') não passa por aqui: só o painel a tira.
   */
  const entitled = async (userId: number) =>
    !!(await db.get("select 1 as x from purchases where user_id = ? and status = 'paga' and product = ?", userId, PRODUCT)) ||
    !!(await db.get('select 1 as x from team_members m join teams t on t.id = m.team_id where m.user_id = ? and t.revoked_at is null', userId));
  /** Tira o acesso de quem não tem mais direito (reembolso, contestação, assento removido). */
  const revokeIfUnentitled = async (userId: number) => {
    const ok = await entitled(userId);
    if (!ok) await db.run("update users set revoked_at = coalesce(revoked_at, ?) where id = ? and coalesce(access_source, '') <> 'manual'", new Date(now()).toISOString(), userId);
    await forgetUser(cache, userId);
    return ok;
  };
  /** Assento no time: libera o curso, sem trocar a origem de quem já comprou ou ganhou cortesia. */
  const grantSeat = async (userId: number) => {
    await db.run(
      "update users set paid_at = coalesce(paid_at, ?), revoked_at = null, access_source = case when access_source in ('stripe', 'manual') then access_source else 'time' end where id = ?",
      new Date(now()).toISOString(),
      userId,
    );
    await forgetUser(cache, userId);
  };
  const teamMembers = (teamId: number) => db.all<{ user_id: number | null }>('select user_id from team_members where team_id = ?', teamId);

  /** Contestação ou reembolso: tira o acesso se não sobrou outra compra paga dessa pessoa. Compra de time leva o time junto. */
  const revokeFor = async (paymentIntent: string, status: 'reembolsada' | 'contestada') => {
    const p = await db.get<{ user_id: number; stripe_session: string }>('select user_id, stripe_session from purchases where payment_intent = ?', paymentIntent);
    if (!p) return null;
    await db.run("update purchases set status = ? where payment_intent = ? and status <> 'reembolsada'", status, paymentIntent);
    const team = await db.get<{ id: number }>('update teams set revoked_at = coalesce(revoked_at, ?) where stripe_session = ? returning id', new Date(now()).toISOString(), p.stripe_session);
    if (team) for (const m of await teamMembers(team.id)) if (m.user_id && m.user_id !== p.user_id) await revokeIfUnentitled(m.user_id);
    return { other: await revokeIfUnentitled(p.user_id) };
  };

  /** Um evento por (dia, nome, referência, visita): recarregar a página não infla a contagem. */
  const recordEvent = async (name: EventName, ref = '', visit?: unknown) => {
    const v = typeof visit === 'string' && VISIT.test(visit) ? visit : `s${randomBytes(8).toString('hex')}`;
    const r = EVENT_REF.test(ref) ? ref : '';
    const t = new Date(now()).toISOString();
    await db.run('insert into events (day, name, ref, visit, created_at) values (?, ?, ?, ?, ?) on conflict(day, name, ref, visit) do nothing', t.slice(0, 10), name, r, v, t);
  };

  /**
   * Admin é quem entrou com um e-mail de ADMIN_EMAILS; scripts podem usar o ADMIN_TOKEN no cabeçalho.
   * Sem sessão é 401; com sessão de quem não é admin é 403 (a pessoa está logada, só não pode).
   */
  const requireAdmin = async (req: IncomingMessage, u: User | null) => {
    if (isAdmin(u)) return;
    const h = String(req.headers.authorization ?? '');
    if (deps.adminToken && h.startsWith('Bearer ') && safeEqual(h.slice(7), deps.adminToken)) return;
    throw u ? new HttpError(403, 'Acesso restrito a administradores.') : new HttpError(401, 'Não autorizado.');
  };
  const requireUser = async (u: Promise<User | null>) => {
    const x = await u;
    if (!x) throw new HttpError(401, 'Entre na sua conta.');
    return x;
  };

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname.replace(/\/$/, '');
    const m = req.method ?? 'GET';
    const token = cookies(req)[COOKIE];
    const user = () => sessionUser(db, cache, token, now());

    // health check do Docker: sem banco a API não serve (503); sem Redis ela segue, degradada
    if (m === 'GET' && path === '/api/health') {
      let dbOk = true;
      try {
        await db.get('select 1 as x');
      } catch {
        dbOk = false;
      }
      return json(res, dbOk ? 200 : 503, { ok: dbOk, db: dbOk ? 'ok' : 'fora', cache: `${cache.kind}:${cache.status()}` });
    }

    // usado pelo forward_auth do Caddy em /conteudo/*: as lições pagas completas só saem com acesso
    if ((m === 'GET' || m === 'HEAD') && path === '/api/acesso') {
      res.writeHead(canRead(await user()) ? 204 : 403, { 'cache-control': 'no-store' });
      return res.end();
    }

    /*
     * forward_auth do Caddy nas páginas do app (/app, /licoes, /lab...): o app só abre com sessão.
     * Sem sessão, o Caddy repassa este 302 ao navegador: login e volta para a página pedida
     * (X-Forwarded-Uri; o #passo não chega ao servidor). Ter acesso pago não importa aqui.
     */
    if ((m === 'GET' || m === 'HEAD') && path === '/api/sessao') {
      if (await user()) {
        res.writeHead(204, { 'cache-control': 'no-store' });
        return res.end();
      }
      const back = safeBack(req.headers['x-forwarded-uri']) ?? '/app';
      res.writeHead(302, { Location: `${page(langOfPath(back), 'signin')}?volta=${encodeURIComponent(back)}`, 'cache-control': 'no-store' });
      return res.end();
    }

    /*
     * forward_auth do Caddy em /admin: a página do painel só sai para a sessão de um e-mail de ADMIN_EMAILS.
     * Sem sessão, login e volta para o painel; logado sem ser admin, vai para o app (o painel não aparece).
     * O ADMIN_TOKEN não vale aqui: ele é para scripts na API, não para abrir a página no navegador.
     */
    if ((m === 'GET' || m === 'HEAD') && path === '/api/admin/porta') {
      const u = await user();
      if (isAdmin(u)) {
        res.writeHead(204, { 'cache-control': 'no-store' });
        return res.end();
      }
      const back = safeBack(req.headers['x-forwarded-uri']) ?? '/admin';
      const to = u ? page('pt', 'app') : `${page('pt', 'signin')}?volta=${encodeURIComponent(back)}`;
      res.writeHead(302, { Location: to, 'cache-control': 'no-store' });
      return res.end();
    }

    if (m === 'GET' && path === '/api/me') {
      const u = await user();
      return json(res, 200, {
        email: u?.email ?? null,
        access: canRead(u),
        payments: !!deps.payments,
        teams: !!deps.payments?.teams,
        googleLogin: !!deps.google,
        admin: isAdmin(u),
        profile: u ? publicProfile(u) : null,
      });
    }

    if (m === 'GET' && path === '/api/auth/google') {
      const backLang = langOfPath(url.searchParams.get('volta'));
      if (!deps.google) return redirect(res, `${page(backLang, 'account')}?erro=google`);
      const state = randomBytes(16).toString('base64url');
      const nonce = randomBytes(16).toString('base64url');
      const { verifier, challenge } = pkce();
      const back = Buffer.from(safeBack(url.searchParams.get('volta')) ?? `${page(backLang, 'account')}?ok=1`).toString('base64url');
      addCookie(res, `${OAUTH_COOKIE}=${state}.${verifier}.${nonce}.${back}; Max-Age=600; ${oauthAttrs}`);
      return redirect(res, deps.google.authUrl({ state, codeChallenge: challenge, nonce, redirectUri: `${baseUrl}/api/auth/google/callback` }));
    }

    if (m === 'GET' && path === '/api/auth/google/callback') {
      addCookie(res, `${OAUTH_COOKIE}=; Max-Age=0; ${oauthAttrs}`);
      const [state, verifier, nonce, back] = (cookies(req)[OAUTH_COOKIE] ?? '').split('.');
      const backPath = safeBack(Buffer.from(back ?? '', 'base64url').toString('utf8'));
      const failed = `${page(langOfPath(backPath), 'account')}?erro=google`;
      const code = url.searchParams.get('code');
      // state confere com o cookie deste navegador: ninguém faz você entrar na conta dele (CSRF de login)
      if (!deps.google || !code || !state || !safeEqual(state, url.searchParams.get('state') ?? '')) return redirect(res, failed);
      let g;
      try {
        g = await deps.google.exchange({ code, codeVerifier: verifier, redirectUri: `${baseUrl}/api/auth/google/callback` });
      } catch (e) {
        log(`google: ${e instanceof Error ? e.message : String(e)}`);
        return redirect(res, failed);
      }
      if (g.nonce !== nonce || !g.emailVerified || !validEmail(normalizeEmail(g.email))) return redirect(res, failed);
      const u = await upsertGoogleUser(db, g, new Date(now()));
      await markEmailVerified(db, cache, u, new Date(now()));
      await forgetUser(cache, u.id);
      setSession(res, await createSession(db, u.id, now()));
      return redirect(res, backPath ?? `${page('pt', 'account')}?ok=1`);
    }

    if (m === 'POST' && path === '/api/perfil') {
      const u = await requireUser(user());
      await updateProfile(db, cache, u.id, await readJson(req));
      return json(res, 200, { ok: true });
    }

    // progresso da conta: o navegador junta o local com o da conta (mergeProgress) e manda o resultado
    if (m === 'GET' && path === '/api/progresso') {
      const u = await requireUser(user());
      const row = await db.get<{ data: string; updated_at: string }>('select data, updated_at from progress where user_id = ?', u.id);
      return json(res, 200, { data: row ? JSON.parse(row.data) : null, updatedAt: row?.updated_at ?? null });
    }
    if (m === 'POST' && path === '/api/progresso') {
      const u = await requireUser(user());
      await progressLimit(String(u.id));
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Envie JSON.');
      const raw = await readBody(req, PROGRESS_LIMIT);
      let data: unknown;
      try {
        data = JSON.parse(raw.toString('utf8')).data;
      } catch {
        throw new HttpError(400, 'JSON inválido.');
      }
      if (!data || typeof data !== 'object' || (data as { v?: unknown }).v !== 1) throw new HttpError(400, 'Progresso inválido.');
      const t = new Date(now()).toISOString();
      await db.run(
        'insert into progress (user_id, data, updated_at) values (?, ?, ?) on conflict(user_id) do update set data = excluded.data, updated_at = excluded.updated_at',
        u.id,
        JSON.stringify(data),
        t,
      );
      return json(res, 200, { ok: true, updatedAt: t });
    }

    if (m === 'POST' && path === '/api/conta/excluir') {
      const u = await requireUser(user());
      // confirmação digitada: o e-mail da conta
      if (normalizeEmail((await readJson(req)).confirm) !== u.email) throw new HttpError(400, 'Digite o e-mail da conta para confirmar.');
      await deleteAccount(db, cache, u.id, new Date(now()));
      setSession(res, null);
      log(`conta ${u.id} excluída a pedido do usuário`);
      return json(res, 200, { ok: true });
    }

    if (m === 'POST' && path === '/api/login') {
      await loginLimit(ip(req));
      const b = await readJson(req);
      const email = normalizeEmail(b.email);
      if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
      await loginEmailLimit(email);
      // a conta só nasce quando o link for usado (consumeLoginLink)
      const t = await createLoginLink(db, email, safeBack(b.volta), now());
      const lang = b.lang === undefined ? langOfReq(req) : asLang(b.lang);
      await mailer.send({ to: email, subject: MAIL[lang].loginSubject, text: MAIL[lang].loginText(loginUrl(t, lang)) });
      // mesma resposta exista a conta ou não
      return json(res, 200, deps.exposeLoginLink ? { ok: true, devLink: `${page(lang, 'signin')}#t=${t}` } : { ok: true });
    }

    // o clique no botão da página /entrar: só um POST gasta o link (um GET de scanner de e-mail não)
    if (m === 'POST' && path === '/api/login/verificar') {
      const b = await readJson(req);
      const link = await consumeLoginLink(db, typeof b.token === 'string' ? b.token : '', now());
      if (!link) throw new HttpError(400, 'Este link de acesso não vale mais. Peça um novo.');
      const u = await upsertUser(db, link.email, new Date(now()));
      await markEmailVerified(db, cache, u, new Date(now()));
      setSession(res, await createSession(db, u.id, now()));
      return json(res, 200, { ok: true, volta: safeBack(link.back) ?? `${page(langOfReq(req), 'account')}?ok=1` });
    }
    // links antigos (/api/login/verificar?token=...) vão para a página com o botão
    if (m === 'GET' && path === '/api/login/verificar') {
      const t = url.searchParams.get('token') ?? '';
      return redirect(res, /^[\w-]{20,100}$/.test(t) ? `/entrar#t=${t}` : '/conta?erro=link');
    }

    if (m === 'POST' && path === '/api/logout') {
      await readJson(req);
      if (token) await deleteSession(db, cache, token);
      setSession(res, null);
      return json(res, 200, { ok: true });
    }

    if (m === 'POST' && path === '/api/logout/todos') {
      await readJson(req);
      const u = await requireUser(user());
      await deleteAllSessions(db, cache, u.id);
      setSession(res, null);
      return json(res, 200, { ok: true });
    }

    if (m === 'POST' && path === '/api/checkout') {
      if (!deps.payments) throw new HttpError(503, 'Pagamentos ainda não configurados.');
      const b = await readJson(req);
      const lang = b.lang === undefined ? langOfReq(req) : asLang(b.lang);
      const u = await user();
      // plano para times: N assentos; quem já tem o curso também pode comprar para o time
      const team = b.plan === 'time';
      if (team && !deps.payments.teams) throw new HttpError(503, 'Planos para times ainda não configurados.');
      const seats = Number(b.seats);
      if (team && !(Number.isInteger(seats) && seats >= TEAM_MIN_SEATS && seats <= TEAM_MAX_SEATS)) throw new HttpError(400, 'Escolha de 3 a 200 assentos.');
      if (!team && hasAccess(u)) return json(res, 200, { url: page(lang, 'account') });
      await recordEvent('checkout', team ? 'time' : 'individual', b.v);
      const { url: to } = await deps.payments.createCheckout({
        email: u?.email,
        successUrl: `${baseUrl}/api/checkout/sucesso?session_id={CHECKOUT_SESSION_ID}${lang === 'pt' ? '' : `&lang=${lang}`}`,
        cancelUrl: `${baseUrl}${page(lang, 'buy')}?cancelado=1${team ? '#times' : ''}`,
        lang,
        ...(team ? { seats } : {}),
      });
      return json(res, 200, { url: to });
    }

    if (m === 'GET' && path === '/api/checkout/sucesso') {
      const lang = asLang(url.searchParams.get('lang'));
      const buy = page(lang, 'buy');
      const account = page(lang, 'account');
      if (!deps.payments) return redirect(res, buy);
      const id = url.searchParams.get('session_id') ?? '';
      if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return redirect(res, buy);
      const c = await deps.payments.getCheckout(id);
      const u = await grant(c);
      // Pix pode confirmar depois: o webhook libera quando o pagamento cair
      if (!u) return redirect(res, c.paid && (c.product === PRODUCT || c.product === TEAM_PRODUCT) ? account : `${buy}?pendente=1`);
      // o retorno entra na conta UMA vez: o session_id fica no histórico do navegador e não pode virar senha
      const first = await db.get('update purchases set return_used = 1 where stripe_session = ? and return_used = 0 returning user_id', c.id);
      if (!first) return redirect(res, `${account}?bemvindo=1`);
      const current = await user();
      if (current?.id === u.id) return redirect(res, `${account}?bemvindo=1`);
      /*
       * O e-mail do checkout é digitado no Stripe, que não confere se ele é de quem paga. Só entra direto
       * quando a conta nasceu desta compra e nunca foi usada. Se o e-mail já tinha conta, quem pagou
       * poderia ser outra pessoa: aí a entrada é pelo link que o e-mail de boas-vindas levou.
       */
      if (u.origin_checkout === c.id && !(await accountWasUsed(db, u))) {
        setSession(res, await createSession(db, u.id, now()));
        return redirect(res, `${account}?bemvindo=1`);
      }
      return redirect(res, `${account}?bemvindo=1&link=1`);
    }

    if (m === 'POST' && path === '/api/stripe/webhook') {
      if (!deps.payments) throw new HttpError(503, 'Pagamentos não configurados.');
      const raw = await readBody(req, 512 * 1024);
      let ev: PaymentEvent;
      try {
        ev = deps.payments.parseWebhook(raw, String(req.headers['stripe-signature'] ?? ''));
      } catch {
        throw new HttpError(400, 'Assinatura inválida.');
      }
      // idempotência: cada evento do Stripe é aplicado uma vez só, mesmo reenviado
      if (ev.type === 'ignored') return json(res, 200, { received: true });
      // idempotência: cada evento do Stripe é aplicado uma vez só, mesmo reenviado. O evento só é
      // registrado DEPOIS de aplicado: se algo falhar no meio, a API responde 500, o Stripe reenvia
      // e o reenvio aplica de novo (tudo abaixo é idempotente). Registrar antes perdia o pagamento.
      if (ev.eventId && (await db.get('select 1 as x from stripe_events where id = ?', ev.eventId))) {
        return json(res, 200, { received: true, duplicate: true });
      }
      const pi = ev.type === 'paid' ? ev.checkout.paymentIntent : ev.paymentIntent;
      if (ev.type === 'paid') {
        const u = await grant(ev.checkout);
        log(`stripe: compra ${ev.checkout.id} ${u ? `liberada para ${u.email}` : 'ainda não paga'}`);
      } else if (ev.type === 'refunded') {
        const r = await revokeFor(ev.paymentIntent, 'reembolsada');
        // reembolso antes do pagamento (fora de ordem): fica em stripe_events e o grant recusa depois
        log(`stripe: reembolso ${ev.paymentIntent}${!r ? ' sem compra registrada ainda' : r.other ? ' (outra compra continua paga)' : ', acesso revogado'}`);
      } else if (ev.type === 'disputed') {
        const r = await revokeFor(ev.paymentIntent, 'contestada');
        log(`stripe: contestação aberta em ${ev.paymentIntent}${r && !r.other ? ', acesso suspenso' : ''}`);
      } else if (ev.type === 'dispute_won') {
        const p = await db.get<{ user_id: number }>(
          "update purchases set status = 'paga' where payment_intent = ? and status = 'contestada' returning user_id",
          ev.paymentIntent,
        );
        if (p) {
          await db.run('update users set revoked_at = null where id = ?', p.user_id);
          await forgetUser(cache, p.user_id);
          // compra de time: o time volta, com os mesmos assentos
          const team = await db.get<{ id: number }>(
            'update teams set revoked_at = null where stripe_session = (select stripe_session from purchases where payment_intent = ?) returning id',
            ev.paymentIntent,
          );
          if (team) for (const m of await teamMembers(team.id)) if (m.user_id) await grantSeat(m.user_id);
        }
        log(`stripe: contestação de ${ev.paymentIntent} ganha${p ? ', acesso devolvido' : ''}`);
      }
      if (ev.eventId) {
        await db.run(
          'insert into stripe_events (id, type, payment_intent, received_at) values (?, ?, ?, ?) on conflict(id) do nothing',
          ev.eventId,
          ev.type,
          pi,
          new Date(now()).toISOString(),
        );
      }
      return json(res, 200, { received: true });
    }

    if (m === 'POST' && path === '/api/sugestoes') {
      await suggestLimit(ip(req));
      const b = await readJson(req);
      const lesson = typeof b.lesson === 'string' ? b.lesson.slice(0, 80) : '';
      const text = typeof b.text === 'string' ? b.text.trim().slice(0, 4000) : '';
      const kind = SUGGESTION_KINDS.includes(b.kind as never) ? (b.kind as string) : 'outro';
      const step = Number.isInteger(b.step) && (b.step as number) >= 0 && (b.step as number) < 100 ? (b.step as number) : null;
      const email = normalizeEmail(b.email);
      if (!/^[a-z0-9-]+$/.test(lesson)) throw new HttpError(400, 'Lição inválida.');
      if (text.length < 10) throw new HttpError(400, 'Escreva pelo menos uma frase.');
      const u = await user();
      await db.run(
        'insert into suggestions (created_at, lesson, step, kind, text, email, user_id) values (?, ?, ?, ?, ?, ?, ?)',
        new Date(now()).toISOString(),
        lesson,
        step,
        kind,
        text,
        validEmail(email) ? email : (u?.email ?? null),
        u?.id ?? null,
      );
      return json(res, 201, { ok: true });
    }

    /*
     * Time (ADR 0019): o dono vê os assentos, convida por e-mail e remove. Cada convite libera o curso
     * para o e-mail (a conta nasce no convite, como na cortesia do painel) e manda o link de entrada.
     */
    if (path === '/api/time' || path.startsWith('/api/time/')) {
      const u = await requireUser(user());
      const tm = await db.get<{ id: number; seats: number }>('select id, seats from teams where owner_id = ? and revoked_at is null order by id desc limit 1', u.id);
      const view = async () => {
        if (!tm) return { team: null };
        const rows = await db.all<{ email: string; user_id: number | null; verified: string | null; data: string | null }>(
          `select m.email, m.user_id, us.email_verified_at as verified, p.data from team_members m
             left join users us on us.id = m.user_id left join progress p on p.user_id = m.user_id
           where m.team_id = ? order by m.invited_at, m.email`,
          tm.id,
        );
        const done = (d: string | null) => {
          try {
            return d ? Object.keys(JSON.parse(d).done ?? {}).length : 0;
          } catch {
            return 0;
          }
        };
        return {
          team: {
            seats: tm.seats,
            used: rows.length,
            members: rows.map((r) => ({ email: r.email, you: r.user_id === u.id, joined: !!r.verified, lessonsDone: done(r.data) })),
          },
        };
      };
      if (m === 'GET' && path === '/api/time') return json(res, 200, await view());
      if (m !== 'POST') throw new HttpError(404, 'Não encontrado.');
      if (!tm) throw new HttpError(403, 'Você não administra um time.');
      const b = await readJson(req);

      if (path === '/api/time/convites') {
        await inviteLimit(String(u.id));
        const raw = typeof b.emails === 'string' ? b.emails : '';
        const emails = [...new Set(raw.split(/[\s,;]+/).map(normalizeEmail).filter(validEmail))].slice(0, TEAM_MAX_SEATS);
        if (!emails.length) throw new HttpError(400, 'Nenhum e-mail válido.');
        const have = new Set((await db.all<{ email: string }>('select email from team_members where team_id = ?', tm.id)).map((r) => r.email));
        const fresh = emails.filter((e) => !have.has(e));
        if (have.size + fresh.length > tm.seats) throw new HttpError(409, 'Assentos insuficientes. Compre mais ou remova alguém.');
        const lang = b.lang === undefined ? langOfReq(req) : asLang(b.lang);
        const owner = u.name ?? u.email;
        for (const email of fresh) {
          const member = await upsertUser(db, email, new Date(now()));
          await db.run('insert into team_members (team_id, email, user_id, invited_at) values (?, ?, ?, ?) on conflict(team_id, email) do nothing', tm.id, email, member.id, new Date(now()).toISOString());
          await grantSeat(member.id);
          try {
            const link = loginUrl(await createLoginLink(db, email, page(lang, 'app'), now(), WELCOME_LINK_TTL), lang);
            await mailer.send({ to: email, subject: MAIL[lang].teamSubject(owner), text: MAIL[lang].teamText({ owner, link, account: `${baseUrl}${page(lang, 'account')}` }) });
          } catch (e) {
            // o assento já está liberado: a pessoa pode entrar pedindo um link em /entrar
            log(`convite de time para ${email} falhou: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
        log(`time ${tm.id}: ${fresh.length} convite(s) de ${u.email}`);
        return json(res, 200, { added: fresh.length, ...(await view()) });
      }

      if (path === '/api/time/remover') {
        const email = normalizeEmail(b.email);
        const row = await db.get<{ user_id: number | null }>('select user_id from team_members where team_id = ? and email = ?', tm.id, email);
        if (!row) throw new HttpError(404, 'Essa pessoa não está no time.');
        await db.run('delete from team_members where team_id = ? and email = ?', tm.id, email);
        if (row.user_id) await revokeIfUnentitled(row.user_id);
        log(`time ${tm.id}: ${email} removido por ${u.email}`);
        return json(res, 200, await view());
      }
      throw new HttpError(404, 'Não encontrado.');
    }

    // link compartilhado do desafio da semana (Caddy repassa /r/* e /en/r/*): página com as tags Open Graph do resultado
    if ((m === 'GET' || m === 'HEAD') && /^(\/en)?\/r\//.test(path)) {
      const r = parseResultPath(path);
      if (!r) return redirect(res, path.startsWith('/en/') ? '/en/challenge' : '/desafio');
      if (m === 'GET') await recordEvent('desafio_visto', r.mission);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
      return res.end(m === 'HEAD' ? undefined : resultPage({ ...r, baseUrl, current: r.week === weekKey(new Date(now())) }));
    }

    // analytics próprio: o navegador manda o nome do evento; sem cookie, sem IP guardado
    if (m === 'POST' && path === '/api/evento') {
      await eventLimit(ip(req));
      const b = await readJson(req);
      if (!EVENT_NAMES.includes(b.e as EventName) || b.e === 'checkout' || b.e === 'desafio_visto') throw new HttpError(400, 'Evento inválido.');
      await recordEvent(b.e as EventName, typeof b.ref === 'string' ? b.ref.toLowerCase() : '', b.v);
      res.writeHead(204, { 'cache-control': 'no-store' });
      return res.end();
    }

    /*
     * Funil dos últimos N dias (padrão 30): visitas da landing, quem jogou uma missão, contas novas,
     * checkouts abertos e compras. As etapas de visita contam visitas distintas; as outras, linhas do banco.
     * O abandono das lições vem do progresso salvo nas contas (passo mais avançado de cada lição).
     */
    if (m === 'GET' && path === '/api/admin/funil') {
      await requireAdmin(req, await user());
      const days = Math.min(365, Math.max(1, Number(url.searchParams.get('dias')) || 30));
      const since = new Date(now() - days * 86400_000).toISOString();
      const sinceDay = since.slice(0, 10);
      const visits = async (name: EventName) =>
        Number((await db.get<{ n: number }>('select count(distinct visit) as n from events where name = ? and day >= ?', name, sinceDay))?.n ?? 0);
      const count = async (sql: string, ...p: string[]) => Number((await db.get<{ n: number }>(sql, ...p))?.n ?? 0);
      const funnel = [
        { step: 'landing', label: 'Visitas na landing', n: await visits('landing') },
        { step: 'missao', label: 'Jogaram uma missão', n: await visits('missao') },
        { step: 'cadastro', label: 'Contas criadas', n: await count('select count(*) as n from users where created_at >= ?', since) },
        { step: 'checkout', label: 'Checkouts abertos', n: await count("select count(*) as n from events where name = 'checkout' and day >= ?", sinceDay) },
        { step: 'pago', label: 'Compras pagas', n: await count("select count(*) as n from purchases where status = 'paga' and created_at >= ?", since) },
      ];
      const events = await db.all<{ name: string; ref: string; n: number }>(
        'select name, ref, count(distinct visit) as n from events where day >= ? group by name, ref order by n desc limit 200',
        sinceDay,
      );
      const daily = await db.all<{ day: string; name: string; n: number }>(
        "select day, name, count(distinct visit) as n from events where day >= ? and name in ('landing', 'missao', 'checkout') group by day, name order by day",
        sinceDay,
      );
      // abandono por lição: quantas contas abriram, até que passo chegaram e quantas terminaram
      const lessons: Record<string, { started: number; done: number; steps: Record<number, number> }> = {};
      for (const row of await db.all<{ data: string }>('select data from progress where updated_at >= ?', since)) {
        let p: { seen?: Record<string, number>; done?: Record<string, true> };
        try {
          p = JSON.parse(row.data);
        } catch {
          continue;
        }
        for (const [slug, step] of Object.entries(p.seen ?? {})) {
          if (!/^[a-z0-9-]{1,60}$/.test(slug) || !Number.isInteger(step)) continue;
          const l = (lessons[slug] ??= { started: 0, done: 0, steps: {} });
          l.started++;
          l.steps[step] = (l.steps[step] ?? 0) + 1;
          if (p.done?.[slug]) l.done++;
        }
      }
      return json(res, 200, { days, funnel, events, daily, lessons });
    }

    if (m === 'GET' && path === '/api/admin/resumo') {
      await requireAdmin(req, await user());
      const one = async (sql: string) => Number((await db.get<{ n: number }>(sql))?.n ?? 0);
      return json(res, 200, {
        users: await one('select count(*) as n from users'),
        // só quem comprou: cortesias do painel ficam em `courtesy`, para não inflar a receita
        paying: await one("select count(*) as n from users where paid_at is not null and revoked_at is null and access_source = 'stripe'"),
        courtesy: await one("select count(*) as n from users where paid_at is not null and revoked_at is null and access_source = 'manual'"),
        revenue: await db.all("select currency, sum(amount) as total, count(*) as n from purchases where status = 'paga' group by currency"),
        suggestionsOpen: await one("select count(*) as n from suggestions where status in ('nova', 'aceita')"),
        suggestions: await db.all('select * from suggestions order by id desc limit 300'),
        purchases: await db.all(
          'select p.created_at, u.email, p.amount, p.currency, p.status from purchases p join users u on u.id = p.user_id order by p.created_at desc limit 200',
        ),
      });
    }

    if (m === 'POST' && path === '/api/admin/acesso') {
      await requireAdmin(req, await user());
      const b = await readJson(req);
      const email = normalizeEmail(b.email);
      if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
      const u = await upsertUser(db, email, new Date(now()));
      const t = new Date(now()).toISOString();
      if (b.access === true)
        await db.run(
          `update users set paid_at = coalesce(paid_at, ?), revoked_at = null,
             access_source = case when exists (select 1 from purchases p where p.user_id = users.id and p.status = 'paga') then 'stripe' else 'manual' end
           where id = ?`,
          t,
          u.id,
        );
      else await db.run('update users set revoked_at = ? where id = ?', t, u.id);
      await forgetUser(cache, u.id);
      log(`admin: acesso de ${email} ${b.access === true ? 'liberado' : 'revogado'} manualmente`);
      return json(res, 200, { ok: true });
    }

    const sm = path.match(/^\/api\/admin\/sugestoes\/(\d+)$/);
    if (m === 'POST' && sm) {
      await requireAdmin(req, await user());
      const status = (await readJson(req)).status;
      if (!SUGGESTION_STATUS.includes(status as never)) throw new HttpError(400, 'Status inválido.');
      const r = await db.run('update suggestions set status = ? where id = ?', status as string, Number(sm[1]));
      if (!r.changes) throw new HttpError(404, 'Sugestão não encontrada.');
      return json(res, 200, { ok: true });
    }

    throw new HttpError(404, 'Não encontrado.');
  }

  return async function handler(req: IncomingMessage, res: ServerResponse) {
    try {
      await route(req, res);
    } catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { error: errorText(e.message, langOfReq(req)) });
      log(`erro: ${e instanceof Error ? e.stack : String(e)}`);
      if (!res.headersSent) json(res, 500, { error: errorText('Erro interno.', langOfReq(req)) });
    }
  };
}
