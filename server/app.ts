import { MAIL, asLang, errorText, langOfPath, langOfReq, page, type Lang } from './i18n.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DB } from './db.ts';
import { memoryCache, type Cache } from './cache.ts';
import { pkce, type OAuthProvider } from './google.ts';
import { parseResultPath, resultPage, weekKey } from './challenges.ts';
import { CONTRIBUTION, CURRENCIES, GOLD_TOTAL, oneOf, toUsdCents, type Currency } from '../src/lib/profileFields.ts';
import { ORDER } from '../src/course/order.ts';
import {
  consumeLoginLink,
  createLoginLink,
  createSession,
  deleteAccount,
  deleteAllSessions,
  deleteSession,
  forgetUser,
  hasAccess,
  markEmailVerified,
  profileComplete,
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

/**
 * Contribuições (ADR 0020): o curso é livre; quem quiser contribui com qualquer valor a partir de
 * US$ 1, uma vez ou todo mês. Contribuir não libera conteúdo, só extras (selo, mural, Laboratório).
 */
export const PRODUCT = 'contribuicao';
export const MONTHLY_PRODUCT = 'contribuicao-mensal';
const CONTRIBUTION_PRODUCTS = [PRODUCT, MONTHLY_PRODUCT];

/** Um pagamento confirmado: o checkout (primeira cobrança) ou a fatura de um mês seguinte. */
export interface PaymentInfo {
  /** chave do pagamento: id do checkout (cs_...) ou da fatura (in_...) */
  id: string;
  paid: boolean;
  /** conta que contribuiu (client_reference_id ou metadata.usuario) */
  userId: number | null;
  email: string | null;
  amount: number | null;
  currency: string | null;
  paymentIntent: string | null;
  customer: string | null;
  subscription: string | null;
  /** metadata.produto: só as contribuições contam (a conta Stripe pode vender outras coisas) */
  product: string | null;
  lang?: Lang;
}
/** Nome antigo, mantido para os testes e a implementação do Stripe. */
export type CheckoutInfo = PaymentInfo;
/** `eventId`: id do evento no Stripe, para processar cada um uma vez só (o Stripe reenvia). */
export type PaymentEvent = { eventId?: string } & (
  | { type: 'paid'; checkout: PaymentInfo }
  | { type: 'refunded'; paymentIntent: string }
  | { type: 'disputed'; paymentIntent: string }
  | { type: 'dispute_won'; paymentIntent: string }
  | { type: 'ignored' }
);
export interface Payments {
  createCheckout(o: { userId: number; email: string; amount: number; currency: Currency; monthly: boolean; successUrl: string; cancelUrl: string; lang?: Lang }): Promise<{ url: string }>;
  getCheckout(id: string): Promise<PaymentInfo>;
  /** Portal do Stripe para a pessoa cancelar ou mudar a contribuição mensal. */
  portal(o: { customer: string; returnUrl: string }): Promise<{ url: string }>;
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
  /**
   * Desafio anti-robô no pedido de link de login (Cloudflare Turnstile). Sem ele, só os limites por IP
   * e por e-mail. Recebe o token do widget e o IP; devolve se é uma pessoa.
   */
  verifyHuman?: ((token: string, ip: string) => Promise<boolean>) | null;
  /** Aviso ao dono do curso (Telegram, ADR 0022) quando alguém completa o perfil. Nunca bloqueia a resposta. */
  notify?: ((text: string) => Promise<void>) | null;
  now?: () => number;
  log?: (msg: string) => void;
}

const COOKIE = 'sqe_session';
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

/** Valor em centavos para o e-mail: "US$ 5.00". */
/** Código do certificado: BTS-XXXX-XXXX, sem letras que se confundem (0/O, 1/I/L). */
const CERT_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const certCode = () => {
  const b = randomBytes(8);
  const ch = [...b].map((x) => CERT_ALPHABET[x % CERT_ALPHABET.length]).join('');
  return `BTS-${ch.slice(0, 4)}-${ch.slice(4)}`;
};

const money = (cents: number, currency: string | null) => {
  const c = (currency ?? 'usd').toLowerCase();
  if (c === 'brl') return `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
  return `${c === 'usd' ? 'US$' : c.toUpperCase()} ${(cents / 100).toFixed(2)}`;
};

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
  const certLimit = limiter(cache, 'certificado', 20, 15 * 60);
  const verifyLimit = limiter(cache, 'verificar', 60, 60);
  const eventLimit = limiter(cache, 'evento', 300, 15 * 60);
  /*
   * Limites por pessoa (ADR 0022). O teto geral vale para toda a API, por IP; os outros valem por conta
   * nas ações que custam (Stripe, e-mail, exportação) ou que mexem em dados. O Cloudflare tem uma regra
   * própria na borda para rajadas (docs/PUBLICACAO.md).
   */
  const apiLimit = limiter(cache, 'api', 300, 60);
  const linkLimit = limiter(cache, 'link', 20, 15 * 60);
  const googleLimit = limiter(cache, 'google', 30, 15 * 60);
  const profileLimit = limiter(cache, 'perfil', 30, 15 * 60);
  const checkoutLimit = limiter(cache, 'checkout', 10, 60 * 60);
  const portalLimit = limiter(cache, 'portal', 10, 60 * 60);
  const exportLimit = limiter(cache, 'dados', 5, 60 * 60);
  const deleteLimit = limiter(cache, 'excluir', 5, 60 * 60);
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
  // curso livre com cadastro (ADR 0020): e-mail provado e perfil completo; admin vê tudo
  const canRead = (u: User | null) => hasAccess(u) || isAdmin(u);
  /** Depois de entrar: quem ainda não completou o perfil passa por ele e só então volta para onde ia. */
  const afterSignIn = (u: User, back: string | null, lang: Lang) => {
    const target = back ?? `${page(lang, 'account')}?ok=1`;
    if (profileComplete(u) || target.startsWith(page(lang, 'account'))) return target;
    return `${page(lang, 'account')}?completar=1&volta=${encodeURIComponent(target)}`;
  };
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const redirect = (res: ServerResponse, to: string) => {
    res.writeHead(303, { Location: to, 'Cache-Control': 'no-store' });
    res.end();
  };
  /*
   * IP de quem pediu. Atrás do Cloudflare, o Caddy confia só nos endereços do Cloudflare, lê o
   * CF-Connecting-IP e manda o resultado em X-Client-IP (sobrescrevendo o que vier de fora). Sem ele
   * (desenvolvimento), o primeiro X-Forwarded-For ou o socket.
   */
  const ip = (req: IncomingMessage) =>
    String(req.headers['x-client-ip'] ?? '').trim() || String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || '?';

  /**
   * Registra uma contribuição paga. Idempotente pela chave do pagamento: o retorno do checkout e o
   * webhook chegam os dois, e o Stripe reenvia webhooks. Um pagamento já reembolsado nunca volta a
   * contar, nem se um evento antigo de pagamento chegar depois do reembolso (fora de ordem).
   * A conta vem do checkout (só quem entrou contribui); faturas mensais acham a conta pelo cliente.
   */
  const recordContribution = async (c: PaymentInfo): Promise<User | null> => {
    if (!c.paid || !c.product || !CONTRIBUTION_PRODUCTS.includes(c.product) || !c.amount) return null;
    const blocked =
      (await db.get("select 1 as x from purchases where stripe_session = ? and status in ('reembolsada', 'contestada')", c.id)) ??
      (c.paymentIntent ? await db.get("select 1 as x from stripe_events where type = 'refunded' and payment_intent = ?", c.paymentIntent) : undefined);
    if (blocked) return null;
    let userId = c.userId;
    if (!userId && c.customer) userId = (await db.get<{ user_id: number }>('select user_id from purchases where customer = ? order by created_at limit 1', c.customer))?.user_id ?? null;
    if (!userId) return null;
    const u = await db.get<User>('select id, email from users where id = ?', userId);
    if (!u) return null;
    const t = new Date(now()).toISOString();
    const fresh = await db.get(
      `insert into purchases (stripe_session, user_id, amount, currency, payment_intent, status, created_at, welcome_sent, product, customer, subscription)
       values (?, ?, ?, ?, ?, 'paga', ?, 0, ?, ?, ?) on conflict(stripe_session) do nothing returning user_id`,
      c.id,
      u.id,
      c.amount,
      c.currency,
      c.paymentIntent,
      t,
      c.product,
      c.customer,
      c.subscription,
    );
    await forgetUser(cache, u.id);
    // agradecimento só na primeira cobrança (o checkout); as mensais seguintes vêm com o recibo do Stripe
    if (fresh && c.id.startsWith('cs_') && (await db.get('update purchases set welcome_sent = 1 where stripe_session = ? and welcome_sent = 0 returning user_id', c.id))) {
      try {
        const lang = c.lang ?? 'pt';
        await mailer.send({
          to: u.email,
          subject: MAIL[lang].thanksSubject,
          text: MAIL[lang].thanksText({ amount: money(c.amount, c.currency), monthly: c.product === MONTHLY_PRODUCT, account: `${baseUrl}${page(lang, 'account')}` }),
        });
      } catch (e) {
        log(`agradecimento para ${u.email} falhou: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return u;
  };

  /** Mensagem do aviso de inscrição: nome e o perfil escolhido; o e-mail não sai do servidor. */
  const signupAlert = async (u: User) => {
    const n = await db.get<{ n: number }>(
      'select count(*) as n from users where country is not null and role is not null and level is not null and goal is not null and terms_at is not null',
    );
    const parts = [u.country, u.role, u.level, u.goal ? `objetivo: ${u.goal}` : null, u.source ? `veio de: ${u.source}` : null].filter(Boolean);
    await deps.notify?.(
      `🆕 Nova inscrição no Break the Systems\n${u.name?.trim() || 'Sem nome'}\n${parts.join(' · ')}\nTotal de inscritos: ${Number(n?.n ?? 0)}\n${baseUrl}/admin`,
    );
  };

  /** Soma das contribuições pagas e o nível de apoiador (1: qualquer valor; 2: a partir de GOLD_TOTAL). */
  const supporter = async (userId: number) => {
    // reais e dólares somados em centavos de dólar (câmbio fixo de profileFields.ts), só para o nível
    const rows = await db.all<{ total: number | null; n: number; currency: string | null }>(
      `select currency, sum(amount) as total, count(*) as n from purchases where user_id = ? and status = 'paga' and product in ('${PRODUCT}', '${MONTHLY_PRODUCT}') group by currency`,
      userId,
    );
    const total = rows.reduce((t, r) => t + toUsdCents(Number(r.total ?? 0), r.currency), 0);
    const row = { n: rows.reduce((t, r) => t + Number(r.n), 0) };
    const monthly = await db.get<{ customer: string | null }>(
      `select customer from purchases where user_id = ? and product = '${MONTHLY_PRODUCT}' and customer is not null order by created_at desc limit 1`,
      userId,
    );
    return { total, count: Number(row?.n ?? 0), level: total >= GOLD_TOTAL ? 2 : total > 0 ? 1 : 0, monthly: !!monthly, customer: monthly?.customer ?? null };
  };

  /** Reembolso ou contestação: a contribuição deixa de contar (os extras saem se a soma cair a zero). */
  const markPayment = async (paymentIntent: string, status: 'reembolsada' | 'contestada' | 'paga') => {
    const from = status === 'paga' ? "status = 'contestada'" : "status <> 'reembolsada'";
    const rows = await db.all<{ user_id: number }>(`update purchases set status = ? where payment_intent = ? and ${from} returning user_id`, status, paymentIntent);
    for (const r of rows) await forgetUser(cache, r.user_id);
    return rows.length > 0;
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

    // teto geral por IP: 300 pedidos por minuto (5 por segundo em média). Ficam de fora a checagem de
    // acesso que o Caddy faz em cada página e arquivo (forward_auth) e o webhook assinado do Stripe.
    if (path !== '/api/acesso' && path !== '/api/sessao' && path !== '/api/stripe/webhook') await apiLimit(ip(req));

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
      const u = await user();
      if (canRead(u)) {
        res.writeHead(204, { 'cache-control': 'no-store' });
        return res.end();
      }
      const back = safeBack(req.headers['x-forwarded-uri']) ?? '/app';
      const lang = langOfPath(back);
      // entrou mas falta perfil (ou o e-mail ainda não foi provado): completar e voltar
      const to = u ? `${page(lang, 'account')}?completar=1&volta=${encodeURIComponent(back)}` : `${page(lang, 'signin')}?volta=${encodeURIComponent(back)}`;
      res.writeHead(302, { Location: to, 'cache-control': 'no-store' });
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
      const sup = u ? await supporter(u.id) : null;
      return json(res, 200, {
        email: u?.email ?? null,
        access: canRead(u),
        emailVerified: !!u?.email_verified_at,
        profileComplete: profileComplete(u),
        payments: !!deps.payments,
        googleLogin: !!deps.google,
        admin: isAdmin(u),
        profile: u ? publicProfile(u) : null,
        supporter: sup && { total: sup.total, count: sup.count, level: sup.level, monthly: sup.monthly },
      });
    }

    if (m === 'GET' && path === '/api/auth/google') {
      await googleLimit(ip(req));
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
      return redirect(res, afterSignIn(u, backPath, langOfPath(backPath)));
    }

    if (m === 'POST' && path === '/api/perfil') {
      const u = await requireUser(user());
      await profileLimit(String(u.id));
      const before = profileComplete(u);
      await updateProfile(db, cache, u.id, await readJson(req), new Date(now()));
      // inscrição nova (ADR 0022): o perfil acabou de ficar completo pela primeira vez
      if (!before && deps.notify) {
        const after = await db.get<User>('select * from users where id = ?', u.id);
        if (after && profileComplete(after)) void signupAlert(after);
      }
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

    /*
     * Certificado verificável (ADR 0021). A conta pede a emissão quando o progresso salvo nela tem
     * todas as lições concluídas; a API confere isso, guarda o nome do perfil e devolve um código.
     * Quem recebe o certificado confere em /verificar?c=CODIGO (página pública, sem conta).
     */
    if (m === 'POST' && path === '/api/certificado') {
      const u = await requireUser(user());
      await certLimit(String(u.id));
      if (!hasAccess(u)) throw new HttpError(403, 'Complete o perfil para emitir o certificado.');
      if (!u.name?.trim()) throw new HttpError(400, 'Coloque o seu nome no perfil para emitir o certificado.');
      const b = await readJson(req);
      const lang = b.lang === undefined ? langOfReq(req) : asLang(b.lang);
      const row = await db.get<{ data: string }>('select data from progress where user_id = ?', u.id);
      const prog = row ? (JSON.parse(row.data) as { done?: Record<string, unknown> }) : null;
      const done = ORDER.filter((slug) => prog?.done?.[slug] === true).length;
      if (done < ORDER.length) throw new HttpError(400, 'O curso ainda não está completo na sua conta. Abra o seu progresso para salvar as lições que faltam.');
      const int = (v: unknown, max: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : null);
      const quizPct = int(b.quizPct, 100);
      const cd = int(b.challengesDone, 10_000);
      const ct = int(b.challengesTotal, 10_000);
      const challenges = cd !== null && ct !== null && cd <= ct ? `${cd}/${ct}` : null;
      const level = typeof b.level === 'string' ? b.level.slice(0, 60) : null;
      const minutes = int(b.minutes, 100_000) ?? 0;
      const mastery = b.mastery === true && quizPct !== null && quizPct >= 90 ? 1 : 0;
      const t = new Date(now()).toISOString();
      const old = await db.get<{ code: string; issued_at: string }>('select code, issued_at from certificates where user_id = ?', u.id);
      const code = old?.code ?? certCode();
      if (old) {
        await db.run(
          'update certificates set name = ?, lang = ?, lessons = ?, minutes = ?, quiz_pct = ?, challenges = ?, level = ?, mastery = ?, updated_at = ? where user_id = ?',
          u.name.trim(), lang, ORDER.length, minutes, quizPct, challenges, level, mastery, t, u.id,
        );
      } else {
        await db.run(
          'insert into certificates (code, user_id, name, lang, lessons, minutes, quiz_pct, challenges, level, mastery, issued_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          code, u.id, u.name.trim(), lang, ORDER.length, minutes, quizPct, challenges, level, mastery, t, t,
        );
      }
      return json(res, 200, { code, name: u.name.trim(), issuedAt: old?.issued_at ?? t, url: `${baseUrl}${page(lang, 'verify')}?c=${code}` });
    }

    if (m === 'GET' && path.startsWith('/api/certificado/')) {
      await verifyLimit(ip(req));
      const code = decodeURIComponent(path.slice('/api/certificado/'.length)).toUpperCase().replace(/[^A-Z0-9-]/g, '');
      const c = await db.get<{ user_id: number; name: string; lessons: number; minutes: number; quiz_pct: number | null; challenges: string | null; level: string | null; mastery: number; issued_at: string }>(
        'select c.user_id, c.name, c.lessons, c.minutes, c.quiz_pct, c.challenges, c.level, c.mastery, c.issued_at from certificates c join users u on u.id = c.user_id where c.code = ? and u.revoked_at is null',
        code,
      );
      res.setHeader('Cache-Control', 'no-store');
      if (!c) return json(res, 404, { valid: false });
      // selo de apoiador: o nível de hoje (contribuição reembolsada tira o selo)
      const s = await supporter(c.user_id);
      return json(res, 200, {
        valid: true,
        code,
        name: c.name,
        lessons: c.lessons,
        minutes: c.minutes,
        quizPct: c.quiz_pct,
        challenges: c.challenges,
        level: c.level,
        mastery: !!c.mastery,
        issuedAt: c.issued_at,
        supporter: s.level,
      });
    }

    if (m === 'POST' && path === '/api/conta/excluir') {
      const u = await requireUser(user());
      await deleteLimit(String(u.id));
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
      // anti-robô (Turnstile): o cadastro é livre, então o pedido de link prova que é uma pessoa
      if (deps.verifyHuman && !(await deps.verifyHuman(typeof b.human === 'string' ? b.human : '', ip(req)))) {
        throw new HttpError(400, 'Confirme que você não é um robô.');
      }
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
      await linkLimit(ip(req));
      const b = await readJson(req);
      const link = await consumeLoginLink(db, typeof b.token === 'string' ? b.token : '', now());
      if (!link) throw new HttpError(400, 'Este link de acesso não vale mais. Peça um novo.');
      const u = await upsertUser(db, link.email, new Date(now()));
      await markEmailVerified(db, cache, u, new Date(now()));
      setSession(res, await createSession(db, u.id, now()));
      const back = safeBack(link.back);
      return json(res, 200, { ok: true, volta: afterSignIn(u, back, back ? langOfPath(back) : langOfReq(req)) });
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
      await portalLimit(String(u.id));
      await deleteAllSessions(db, cache, u.id);
      setSession(res, null);
      return json(res, 200, { ok: true });
    }

    /*
     * Contribuição (ADR 0020): só quem entrou e provou o e-mail, de R$ 5 a R$ 5.000 ou de US$ 1 a US$ 1.000, uma vez ou todo mês.
     * A conta vai no checkout (client_reference_id), então o pagamento nunca cai em outra pessoa.
     */
    if (m === 'POST' && path === '/api/checkout') {
      if (!deps.payments) throw new HttpError(503, 'Pagamentos ainda não configurados.');
      const b = await readJson(req);
      const lang = b.lang === undefined ? langOfReq(req) : asLang(b.lang);
      const u = await requireUser(user());
      await checkoutLimit(String(u.id));
      if (!u.email_verified_at) throw new HttpError(403, 'Confirme o seu e-mail antes de contribuir.');
      const amount = Number(b.amount);
      const currency: Currency = oneOf(CURRENCIES, b.currency) ?? (lang === 'pt' ? 'brl' : 'usd');
      const lim = CONTRIBUTION[currency];
      if (!Number.isInteger(amount) || amount < lim.min || amount > lim.max)
        throw new HttpError(400, currency === 'brl' ? 'Escolha um valor entre R$ 5 e R$ 5.000.' : 'Escolha um valor entre US$ 1 e US$ 1.000.');
      const monthly = b.monthly === true;
      await recordEvent('checkout', monthly ? 'mensal' : 'unica', b.v);
      const { url: to } = await deps.payments.createCheckout({
        userId: u.id,
        email: u.email,
        amount,
        currency,
        monthly,
        successUrl: `${baseUrl}/api/checkout/sucesso?session_id={CHECKOUT_SESSION_ID}${lang === 'pt' ? '' : `&lang=${lang}`}`,
        cancelUrl: `${baseUrl}${page(lang, 'buy')}?cancelado=1`,
        lang,
      });
      return json(res, 200, { url: to });
    }

    // volta do Stripe: registra (o webhook também registra; os dois são idempotentes) e agradece
    if (m === 'GET' && path === '/api/checkout/sucesso') {
      const lang = asLang(url.searchParams.get('lang'));
      const support = page(lang, 'buy');
      if (!deps.payments) return redirect(res, support);
      const id = url.searchParams.get('session_id') ?? '';
      if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return redirect(res, support);
      const c = await deps.payments.getCheckout(id);
      const u = await recordContribution(c);
      return redirect(res, `${support}?${u ? 'obrigado=1' : 'pendente=1'}`);
    }

    // portal do Stripe: cancelar ou mudar a contribuição mensal
    if (m === 'POST' && path === '/api/contribuicao/gerenciar') {
      if (!deps.payments) throw new HttpError(503, 'Pagamentos ainda não configurados.');
      await readJson(req);
      const u = await requireUser(user());
      const sup = await supporter(u.id);
      if (!sup.customer) throw new HttpError(404, 'Você não tem contribuição mensal.');
      const lang = langOfReq(req);
      return json(res, 200, await deps.payments.portal({ customer: sup.customer, returnUrl: `${baseUrl}${page(lang, 'account')}` }));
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
      if (ev.type === 'ignored') return json(res, 200, { received: true });
      // idempotência: cada evento do Stripe é aplicado uma vez só, mesmo reenviado. O evento só é
      // registrado DEPOIS de aplicado: se algo falhar no meio, a API responde 500, o Stripe reenvia
      // e o reenvio aplica de novo (tudo abaixo é idempotente).
      if (ev.eventId && (await db.get('select 1 as x from stripe_events where id = ?', ev.eventId))) {
        return json(res, 200, { received: true, duplicate: true });
      }
      const pi = ev.type === 'paid' ? ev.checkout.paymentIntent : ev.paymentIntent;
      if (ev.type === 'paid') {
        const u = await recordContribution(ev.checkout);
        log(`stripe: contribuição ${ev.checkout.id} ${u ? `registrada para a conta ${u.id}` : 'não registrada (não paga, sem conta ou reembolsada)'}`);
      } else if (ev.type === 'refunded') {
        const ok = await markPayment(ev.paymentIntent, 'reembolsada');
        // reembolso antes do pagamento (fora de ordem): fica em stripe_events e o registro recusa depois
        log(`stripe: reembolso ${ev.paymentIntent}${ok ? '' : ' sem contribuição registrada ainda'}`);
      } else if (ev.type === 'disputed') {
        await markPayment(ev.paymentIntent, 'contestada');
        log(`stripe: contestação aberta em ${ev.paymentIntent}`);
      } else if (ev.type === 'dispute_won') {
        await markPayment(ev.paymentIntent, 'paga');
        log(`stripe: contestação de ${ev.paymentIntent} ganha`);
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

    /*
     * Meus dados (LGPD, art. 18: acesso e portabilidade): tudo o que a conta tem, num arquivo JSON.
     * Eventos do analytics não entram porque não são ligados à pessoa (visita anônima, sem conta).
     */
    if (m === 'GET' && path === '/api/conta/dados') {
      const u = await requireUser(user());
      await exportLimit(String(u.id));
      const progress = await db.get<{ data: string; updated_at: string }>('select data, updated_at from progress where user_id = ?', u.id);
      const body = {
        exportedAt: new Date(now()).toISOString(),
        account: {
          email: u.email,
          emailVerifiedAt: u.email_verified_at,
          ...publicProfile(u),
          termsVersion: u.terms_version,
          termsAcceptedAt: u.terms_at,
        },
        progress: progress ? { data: JSON.parse(progress.data), updatedAt: progress.updated_at } : null,
        contributions: await db.all('select created_at, amount, currency, status, product from purchases where user_id = ? order by created_at', u.id),
        certificate: (await db.get('select code, name, issued_at, updated_at from certificates where user_id = ?', u.id)) ?? null,
        suggestions: await db.all('select created_at, lesson, step, kind, text, status from suggestions where user_id = ? order by id', u.id),
        sessions: Number((await db.get<{ n: number }>('select count(*) as n from sessions where user_id = ?', u.id))?.n ?? 0),
      };
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="meus-dados.json"',
        'Cache-Control': 'no-store',
      });
      return res.end(JSON.stringify(body, null, 2));
    }

    // mural de apoiadores: só o nome de quem marcou que quer aparecer e tem contribuição paga
    if (m === 'GET' && path === '/api/apoiadores') {
      const rows = await db.all<{ name: string; usd: number | null; brl: number | null }>(
        `select u.name,
           sum(case when lower(p.currency) = 'brl' then 0 else p.amount end) as usd,
           sum(case when lower(p.currency) = 'brl' then p.amount else 0 end) as brl
         from users u join purchases p on p.user_id = u.id
         where u.on_wall = 1 and u.name is not null and p.status = 'paga' and p.product in ('${PRODUCT}', '${MONTHLY_PRODUCT}')
         group by u.id, u.name order by min(p.created_at) limit 1000`,
      );
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
      return res.end(
        JSON.stringify({
          supporters: rows.map((r) => ({ name: r.name, gold: Number(r.usd ?? 0) + toUsdCents(Number(r.brl ?? 0), 'brl') >= GOLD_TOTAL })),
        }),
      );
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
        { step: 'perfil', label: 'Perfis completos', n: await count('select count(*) as n from users where terms_at >= ?', since) },
        { step: 'pago', label: 'Contribuições pagas', n: await count("select count(*) as n from purchases where status = 'paga' and created_at >= ?", since) },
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
        // apoiadores: contas com pelo menos uma contribuição paga
        paying: await one("select count(distinct user_id) as n from purchases where status = 'paga'"),
        courtesy: await one('select count(*) as n from users where terms_at is not null'),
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
