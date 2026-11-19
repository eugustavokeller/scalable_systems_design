import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { DB } from './db.ts';
import {
  consumeLoginToken,
  createLoginToken,
  createSession,
  deleteSession,
  hasAccess,
  normalizeEmail,
  sessionUser,
  SESSION_TTL,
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
}
export type PaymentEvent =
  | { type: 'paid'; checkout: CheckoutInfo }
  | { type: 'refunded'; paymentIntent: string }
  | { type: 'ignored' };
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
  payments: Payments | null;
  mailer: Mailer;
  /** URL pública do site, sem barra no fim (ex.: https://sistemasqueescalam.com.br) */
  baseUrl: string;
  adminToken: string | null;
  now?: () => number;
  log?: (msg: string) => void;
}

const COOKIE = 'sqe_session';
const SUGGESTION_KINDS = ['texto', 'simulacao', 'desafio', 'quiz', 'outro'] as const;
const SUGGESTION_STATUS = ['nova', 'aceita', 'feita', 'descartada'] as const;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Limite simples por IP em memória (um processo só). */
function limiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string, now: number) => {
    const list = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (list.length >= max) throw new HttpError(429, 'Muitas tentativas. Tente de novo em alguns minutos.');
    list.push(now);
    hits.set(key, list);
    if (hits.size > 10_000) hits.clear();
  };
}

function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'Corpo grande demais.'));
        req.destroy();
      } else chunks.push(c);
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
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((m: string) => console.log(m));
  const secure = baseUrl.startsWith('https://');
  const loginLimit = limiter(5, 15 * 60_000);
  const suggestLimit = limiter(10, 15 * 60_000);

  const setSession = (res: ServerResponse, token: string | null) => {
    const attrs = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
    res.setHeader('Set-Cookie', token ? `${COOKIE}=${token}; Max-Age=${SESSION_TTL / 1000}; ${attrs}` : `${COOKIE}=; Max-Age=0; ${attrs}`);
  };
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
  const grant = (c: CheckoutInfo): User | null => {
    const email = normalizeEmail(c.email);
    if (!c.paid || !validEmail(email)) return null;
    const t = new Date(now()).toISOString();
    const u = upsertUser(db, email, new Date(now()));
    db.prepare('update users set paid_at = coalesce(paid_at, ?), revoked_at = null where id = ?').run(t, u.id);
    db.prepare(
      `insert into purchases (stripe_session, user_id, amount, currency, payment_intent, status, created_at) values (?, ?, ?, ?, ?, 'paga', ?)
       on conflict(stripe_session) do update set status = 'paga'`,
    ).run(c.id, u.id, c.amount, c.currency, c.paymentIntent, t);
    return { ...u, paid_at: u.paid_at ?? t, revoked_at: null };
  };

  const requireAdmin = (req: IncomingMessage) => {
    const h = String(req.headers.authorization ?? '');
    if (!deps.adminToken || !h.startsWith('Bearer ') || !safeEqual(h.slice(7), deps.adminToken)) throw new HttpError(401, 'Não autorizado.');
  };

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname.replace(/\/$/, '');
    const m = req.method ?? 'GET';
    const token = cookies(req)[COOKIE];
    const user = () => sessionUser(db, token, now());

    if (m === 'GET' && path === '/api/health') return json(res, 200, { ok: true });

    // usado pelo forward_auth do Caddy em /conteudo/*: as lições pagas completas só saem com acesso
    if ((m === 'GET' || m === 'HEAD') && path === '/api/acesso') {
      res.writeHead(hasAccess(user()) ? 204 : 403, { 'cache-control': 'no-store' });
      return res.end();
    }

    if (m === 'GET' && path === '/api/me') {
      const u = user();
      return json(res, 200, { email: u?.email ?? null, access: hasAccess(u), payments: !!deps.payments });
    }

    if (m === 'POST' && path === '/api/login') {
      loginLimit(ip(req), now());
      const email = normalizeEmail((await readJson(req)).email);
      if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
      const u = upsertUser(db, email, new Date(now()));
      const t = createLoginToken(db, u.id, now());
      await mailer.send({
        to: email,
        subject: 'Seu link de acesso: Sistemas que Escalam',
        text: `Para entrar, abra este link (vale por 30 minutos e só uma vez):\n\n${baseUrl}/api/login/verificar?token=${t}\n\nSe não foi você quem pediu, ignore este e-mail.`,
      });
      // mesma resposta exista a conta ou não
      return json(res, 200, { ok: true });
    }

    if (m === 'GET' && path === '/api/login/verificar') {
      const id = consumeLoginToken(db, url.searchParams.get('token') ?? '', now());
      if (!id) return redirect(res, '/conta?erro=link');
      setSession(res, createSession(db, id, now()));
      return redirect(res, '/conta?ok=1');
    }

    if (m === 'POST' && path === '/api/logout') {
      await readJson(req);
      if (token) deleteSession(db, token);
      setSession(res, null);
      return json(res, 200, { ok: true });
    }

    if (m === 'POST' && path === '/api/checkout') {
      if (!deps.payments) throw new HttpError(503, 'Pagamentos ainda não configurados.');
      await readJson(req);
      const u = user();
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
      const u = grant(c);
      // Pix pode confirmar depois: o webhook libera quando o pagamento cair
      if (!u) return redirect(res, '/assinar?pendente=1');
      setSession(res, createSession(db, u.id, now()));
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
      if (ev.type === 'paid') {
        const u = grant(ev.checkout);
        log(`stripe: compra ${ev.checkout.id} ${u ? `liberada para ${u.email}` : 'ainda não paga'}`);
      } else if (ev.type === 'refunded') {
        const p = db.prepare('select user_id from purchases where payment_intent = ?').get(ev.paymentIntent) as { user_id: number } | undefined;
        if (p) {
          db.prepare("update purchases set status = 'reembolsada' where payment_intent = ?").run(ev.paymentIntent);
          db.prepare('update users set revoked_at = ? where id = ?').run(new Date(now()).toISOString(), p.user_id);
          log(`stripe: reembolso ${ev.paymentIntent}, acesso revogado`);
        }
      }
      return json(res, 200, { received: true });
    }

    if (m === 'POST' && path === '/api/sugestoes') {
      suggestLimit(ip(req), now());
      const b = await readJson(req);
      const lesson = typeof b.lesson === 'string' ? b.lesson.slice(0, 80) : '';
      const text = typeof b.text === 'string' ? b.text.trim().slice(0, 4000) : '';
      const kind = SUGGESTION_KINDS.includes(b.kind as never) ? (b.kind as string) : 'outro';
      const step = Number.isInteger(b.step) && (b.step as number) >= 0 && (b.step as number) < 100 ? (b.step as number) : null;
      const email = normalizeEmail(b.email);
      if (!/^[a-z0-9-]+$/.test(lesson)) throw new HttpError(400, 'Lição inválida.');
      if (text.length < 10) throw new HttpError(400, 'Escreva pelo menos uma frase.');
      const u = user();
      db.prepare('insert into suggestions (created_at, lesson, step, kind, text, email, user_id) values (?, ?, ?, ?, ?, ?, ?)').run(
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
      requireAdmin(req);
      const one = (sql: string) => Object.values(db.prepare(sql).get() as object)[0] as number;
      return json(res, 200, {
        users: one('select count(*) from users'),
        paying: one('select count(*) from users where paid_at is not null and revoked_at is null'),
        revenue: db.prepare("select currency, sum(amount) as total, count(*) as n from purchases where status = 'paga' group by currency").all(),
        suggestionsOpen: one("select count(*) from suggestions where status in ('nova', 'aceita')"),
        suggestions: db.prepare('select * from suggestions order by id desc limit 300').all(),
        purchases: db
          .prepare('select p.created_at, u.email, p.amount, p.currency, p.status from purchases p join users u on u.id = p.user_id order by p.created_at desc limit 200')
          .all(),
      });
    }

    const sm = path.match(/^\/api\/admin\/sugestoes\/(\d+)$/);
    if (m === 'POST' && sm) {
      requireAdmin(req);
      const status = (await readJson(req)).status;
      if (!SUGGESTION_STATUS.includes(status as never)) throw new HttpError(400, 'Status inválido.');
      const r = db.prepare('update suggestions set status = ? where id = ?').run(status as string, Number(sm[1]));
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
