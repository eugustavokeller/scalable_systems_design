import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DB } from './db.ts';
import { memoryCache, type Cache } from './cache.ts';
import { pkce, type OAuthProvider } from './google.ts';
import {
  consumeLoginToken,
  createLoginToken,
  createSession,
  deleteAccount,
  deleteSession,
  forgetUser,
  hasAccess,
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
}
/** `eventId`: id do evento no Stripe, para processar cada um uma vez só (o Stripe reenvia). */
export type PaymentEvent = { eventId?: string } & (
  | { type: 'paid'; checkout: CheckoutInfo }
  | { type: 'refunded'; paymentIntent: string }
  | { type: 'ignored' }
);
export const PRODUCT = 'curso-completo';
export interface Payments {
  createCheckout(o: { email?: string; successUrl: string; cancelUrl: string }): Promise<{ url: string }>;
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
const OAUTH_COOKIE = 'sqe_oauth';
const PROGRESS_LIMIT = 64 * 1024;
/** Só caminhos do próprio site: `/x`, nunca `//outro.site` (redirecionamento aberto). */
const safeBack = (v: unknown) => (typeof v === 'string' && /^\/(?![\/\\])[\w\-./#?=&%]*$/.test(v) && v.length < 300 ? v : null);
const SUGGESTION_KINDS = ['texto', 'simulacao', 'desafio', 'quiz', 'outro'] as const;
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

  /** Libera o curso para o e-mail do checkout e registra a compra (idempotente: webhook e retorno podem chegar os dois). */
  /**
   * Libera o curso para o e-mail do checkout e registra a compra. Idempotente: o retorno do checkout
   * e o webhook chegam os dois, e o Stripe reenvia webhooks. Uma compra já reembolsada nunca volta
   * a liberar, nem se um evento antigo de pagamento chegar depois do reembolso (fora de ordem).
   */
  const grant = async (c: CheckoutInfo): Promise<User | null> => {
    const email = normalizeEmail(c.email);
    if (!c.paid || !validEmail(email) || c.product !== PRODUCT) return null;
    const refunded =
      (await db.get("select 1 as x from purchases where stripe_session = ? and status = 'reembolsada'", c.id)) ??
      (c.paymentIntent ? await db.get("select 1 as x from stripe_events where type = 'refunded' and payment_intent = ?", c.paymentIntent) : undefined);
    if (refunded) return null;
    const t = new Date(now()).toISOString();
    const u = await upsertUser(db, email, new Date(now()));
    await db.run('update users set paid_at = coalesce(paid_at, ?), revoked_at = null where id = ?', t, u.id);
    await db.run(
      `insert into purchases (stripe_session, user_id, amount, currency, payment_intent, status, created_at) values (?, ?, ?, ?, ?, 'paga', ?)
       on conflict(stripe_session) do update set status = 'paga'`,
      c.id,
      u.id,
      c.amount,
      c.currency,
      c.paymentIntent,
      t,
    );
    await forgetUser(cache, u.id);
    return { ...u, paid_at: u.paid_at ?? t, revoked_at: null };
  };

  /** Admin é quem entrou com um e-mail de ADMIN_EMAILS; scripts podem usar o ADMIN_TOKEN no cabeçalho. */
  const requireAdmin = async (req: IncomingMessage, u: User | null) => {
    if (isAdmin(u)) return;
    const h = String(req.headers.authorization ?? '');
    if (!deps.adminToken || !h.startsWith('Bearer ') || !safeEqual(h.slice(7), deps.adminToken)) throw new HttpError(401, 'Não autorizado.');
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

    if (m === 'GET' && path === '/api/me') {
      const u = await user();
      return json(res, 200, {
        email: u?.email ?? null,
        access: canRead(u),
        payments: !!deps.payments,
        googleLogin: !!deps.google,
        admin: isAdmin(u),
        profile: u ? publicProfile(u) : null,
      });
    }

    if (m === 'GET' && path === '/api/auth/google') {
      if (!deps.google) return redirect(res, '/conta?erro=google');
      const state = randomBytes(16).toString('base64url');
      const nonce = randomBytes(16).toString('base64url');
      const { verifier, challenge } = pkce();
      const back = Buffer.from(safeBack(url.searchParams.get('volta')) ?? '/conta?ok=1').toString('base64url');
      addCookie(res, `${OAUTH_COOKIE}=${state}.${verifier}.${nonce}.${back}; Max-Age=600; ${oauthAttrs}`);
      return redirect(res, deps.google.authUrl({ state, codeChallenge: challenge, nonce, redirectUri: `${baseUrl}/api/auth/google/callback` }));
    }

    if (m === 'GET' && path === '/api/auth/google/callback') {
      addCookie(res, `${OAUTH_COOKIE}=; Max-Age=0; ${oauthAttrs}`);
      const [state, verifier, nonce, back] = (cookies(req)[OAUTH_COOKIE] ?? '').split('.');
      const code = url.searchParams.get('code');
      // state confere com o cookie deste navegador: ninguém faz você entrar na conta dele (CSRF de login)
      if (!deps.google || !code || !state || !safeEqual(state, url.searchParams.get('state') ?? '')) return redirect(res, '/conta?erro=google');
      let g;
      try {
        g = await deps.google.exchange({ code, codeVerifier: verifier, redirectUri: `${baseUrl}/api/auth/google/callback` });
      } catch (e) {
        log(`google: ${e instanceof Error ? e.message : String(e)}`);
        return redirect(res, '/conta?erro=google');
      }
      if (g.nonce !== nonce || !g.emailVerified || !validEmail(normalizeEmail(g.email))) return redirect(res, '/conta?erro=google');
      const u = await upsertGoogleUser(db, g, new Date(now()));
      await forgetUser(cache, u.id);
      setSession(res, await createSession(db, u.id, now()));
      return redirect(res, safeBack(Buffer.from(back ?? '', 'base64url').toString('utf8')) ?? '/conta?ok=1');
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
      const email = normalizeEmail((await readJson(req)).email);
      if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
      const u = await upsertUser(db, email, new Date(now()));
      const t = await createLoginToken(db, u.id, now());
      await mailer.send({
        to: email,
        subject: 'Seu link de acesso: Sistemas que Escalam',
        text: `Para entrar, abra este link (vale por 30 minutos e só uma vez):\n\n${baseUrl}/api/login/verificar?token=${t}\n\nSe não foi você quem pediu, ignore este e-mail.`,
      });
      // mesma resposta exista a conta ou não
      return json(res, 200, deps.exposeLoginLink ? { ok: true, devLink: `/api/login/verificar?token=${t}` } : { ok: true });
    }

    if (m === 'GET' && path === '/api/login/verificar') {
      const id = await consumeLoginToken(db, url.searchParams.get('token') ?? '', now());
      if (!id) return redirect(res, '/conta?erro=link');
      setSession(res, await createSession(db, id, now()));
      return redirect(res, '/conta?ok=1');
    }

    if (m === 'POST' && path === '/api/logout') {
      await readJson(req);
      if (token) await deleteSession(db, cache, token);
      setSession(res, null);
      return json(res, 200, { ok: true });
    }

    if (m === 'POST' && path === '/api/checkout') {
      if (!deps.payments) throw new HttpError(503, 'Pagamentos ainda não configurados.');
      await readJson(req);
      const u = await user();
      if (hasAccess(u)) return json(res, 200, { url: '/conta' });
      const { url: to } = await deps.payments.createCheckout({
        email: u?.email,
        successUrl: `${baseUrl}/api/checkout/sucesso?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${baseUrl}/assinar?cancelado=1`,
      });
      return json(res, 200, { url: to });
    }

    if (m === 'GET' && path === '/api/checkout/sucesso') {
      if (!deps.payments) return redirect(res, '/assinar');
      const id = url.searchParams.get('session_id') ?? '';
      if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return redirect(res, '/assinar');
      const c = await deps.payments.getCheckout(id);
      const u = await grant(c);
      // Pix pode confirmar depois: o webhook libera quando o pagamento cair
      if (!u) return redirect(res, c.paid && c.product === PRODUCT ? '/conta' : '/assinar?pendente=1');
      // o retorno entra na conta UMA vez: o session_id fica no histórico do navegador e não pode virar senha
      const first = await db.get('update purchases set return_used = 1 where stripe_session = ? and return_used = 0 returning user_id', c.id);
      if (!first) return redirect(res, '/conta?bemvindo=1');
      setSession(res, await createSession(db, u.id, now()));
      return redirect(res, '/conta?bemvindo=1');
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
      if (ev.eventId && ev.type !== 'ignored') {
        const fresh = await db.get(
          'insert into stripe_events (id, type, payment_intent, received_at) values (?, ?, ?, ?) on conflict(id) do nothing returning id',
          ev.eventId,
          ev.type,
          ev.type === 'refunded' ? ev.paymentIntent : ev.checkout.paymentIntent,
          new Date(now()).toISOString(),
        );
        if (!fresh) return json(res, 200, { received: true, duplicate: true });
      }
      if (ev.type === 'paid') {
        const u = await grant(ev.checkout);
        log(`stripe: compra ${ev.checkout.id} ${u ? `liberada para ${u.email}` : 'ainda não paga'}`);
      } else if (ev.type === 'refunded') {
        const p = await db.get<{ user_id: number }>('select user_id from purchases where payment_intent = ?', ev.paymentIntent);
        if (p) {
          await db.run("update purchases set status = 'reembolsada' where payment_intent = ?", ev.paymentIntent);
          // revoga só se não sobrou outra compra paga dessa pessoa
          const other = await db.get("select 1 as x from purchases where user_id = ? and status = 'paga'", p.user_id);
          if (!other) await db.run('update users set revoked_at = ? where id = ?', new Date(now()).toISOString(), p.user_id);
          await forgetUser(cache, p.user_id);
          log(`stripe: reembolso ${ev.paymentIntent}${other ? ' (outra compra continua paga)' : ', acesso revogado'}`);
        } else {
          // reembolso antes do pagamento (fora de ordem): fica em stripe_events e o grant recusa depois
          log(`stripe: reembolso ${ev.paymentIntent} sem compra registrada ainda`);
        }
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

    if (m === 'GET' && path === '/api/admin/resumo') {
      await requireAdmin(req, await user());
      const one = async (sql: string) => Number((await db.get<{ n: number }>(sql))?.n ?? 0);
      return json(res, 200, {
        users: await one('select count(*) as n from users'),
        paying: await one('select count(*) as n from users where paid_at is not null and revoked_at is null'),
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
      if (b.access === true) await db.run('update users set paid_at = coalesce(paid_at, ?), revoked_at = null where id = ?', t, u.id);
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
      if (e instanceof HttpError) return json(res, e.status, { error: e.message });
      log(`erro: ${e instanceof Error ? e.stack : String(e)}`);
      if (!res.headersSent) json(res, 500, { error: 'Erro interno.' });
    }
  };
}
