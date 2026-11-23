import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createClient } from 'redis';
import { openDb, type DB } from './db.ts';
import { memoryCache, redisCache, type Cache } from './cache.ts';
import { createApp, type CheckoutInfo, type PaymentEvent, type Payments } from './app.ts';
import type { GoogleProfile, OAuthProvider } from './google.ts';

const ADMIN = 'x'.repeat(32);
let server: Server;
let base: string;
let db: DB;
let mails: { to: string; text: string }[];
let checkouts: Map<string, CheckoutInfo>;
let nextEvent: PaymentEvent | Error;

const fakePayments: Payments = {
  async createCheckout({ email }) {
    return { url: `https://checkout.test/?email=${email ?? ''}` };
  },
  async getCheckout(id) {
    const c = checkouts.get(id);
    if (!c) throw new Error('não existe');
    return c;
  },
  parseWebhook(_raw, sig) {
    if (sig !== 'ok' || nextEvent instanceof Error) throw new Error('assinatura');
    return nextEvent;
  },
};

/*
 * Por padrão os testes usam SQLite em memória e cache em memória. Para rodar os mesmos testes no
 * Postgres e no Redis (como no Docker e na produção): `npm run test:api:docker` (veja docs/DOCKER.md).
 */
const PG = process.env.TEST_DATABASE_URL;
const REDIS = process.env.TEST_REDIS_URL;
let cache: Cache;

async function freshStores() {
  if (PG) {
    db ??= await openDb(PG);
    await db.run('truncate users, login_tokens, login_links, sessions, purchases, suggestions, stripe_events, progress restart identity cascade');
  } else {
    db = await openDb(':memory:');
  }
  if (REDIS) {
    const c = createClient({ url: REDIS });
    await c.connect();
    await c.flushDb();
    await c.quit();
    cache ??= redisCache(REDIS, () => {});
    // espera conectar: os testes querem exercitar o Redis, não o plano B
    for (let i = 0; i < 50 && (await cache.hit('pronto', 1)) && !(await cache.get('pronto')); i++) await new Promise((r) => setTimeout(r, 20));
  } else {
    cache = memoryCache();
  }
}

afterAll(async () => {
  if (PG) await db.close();
  if (REDIS) await cache.close();
});

/** Primeiro valor da primeira linha, como booleano (SQLite devolve 1, Postgres devolve true). */
const flag = async (sql: string, ...params: string[]) => Boolean(Object.values((await db.get<object>(sql, ...params))!)[0]);

/** Google de mentira: o `code` escolhe a conta; o nonce é o que a API mandou no authUrl. */
let googleAccounts: Map<string, Omit<GoogleProfile, 'nonce'>>;
let lastNonce = '';
const fakeGoogle: OAuthProvider = {
  authUrl({ state, nonce, codeChallenge, redirectUri }) {
    lastNonce = nonce;
    return `https://google.test/auth?state=${state}&challenge=${codeChallenge}&redirect=${encodeURIComponent(redirectUri)}`;
  },
  async exchange({ code }) {
    const g = googleAccounts.get(code);
    if (!g) throw new Error('code inválido');
    return { ...g, nonce: lastNonce };
  },
};

/** Faz a próxima consulta que casar com o padrão falhar uma vez (Postgres oscilando no meio de um pedido). */
let failNext: RegExp | null = null;
const flaky = (d: DB): DB => {
  const check = (sql: string) => {
    if (failNext && failNext.test(sql)) {
      failNext = null;
      throw new Error('conexão perdida');
    }
  };
  return {
    engine: d.engine,
    get: (sql, ...p) => (check(sql), d.get(sql, ...p)),
    all: (sql, ...p) => (check(sql), d.all(sql, ...p)),
    run: (sql, ...p) => (check(sql), d.run(sql, ...p)),
    close: () => d.close(),
  };
};

async function start(payments: Payments | null = fakePayments) {
  failNext = null;
  await freshStores();
  mails = [];
  checkouts = new Map();
  googleAccounts = new Map();
  const app = createApp({
    db: flaky(db),
    cache,
    payments,
    google: fakeGoogle,
    adminEmails: ['Chefe@Exemplo.com'],
    mailer: { send: async (m) => void mails.push(m) },
    baseUrl: 'https://site.test',
    adminToken: ADMIN,
    log: () => {},
  });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), redirect: 'manual' });
const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers, redirect: 'manual' });
const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
/** Token do último e-mail com link de login para `to` (o link aponta para /entrar#t=...). */
const tokenFor = (to?: string) => {
  const m = [...mails].reverse().find((x) => !to || x.to === to);
  return m?.text.match(/\/entrar#t=([\w-]+)/)?.[1] ?? '';
};
/** O clique em "Entrar" na página /entrar. */
const useLink = (token: string, cookie?: string) => post('/api/login/verificar', { token }, cookie ? { cookie } : {});
/** Pede o link e entra: devolve o cookie da sessão. */
const loginAs = async (email: string) => {
  await post('/api/login', { email });
  return cookieOf(await useLink(tokenFor(email)));
};
const paid = (id: string, email: string, pi = 'pi_1'): CheckoutInfo => ({ id, paid: true, email, amount: 19700, currency: 'brl', paymentIntent: pi, product: 'curso-completo' });

beforeEach(() => start());
afterEach(() => new Promise<void>((r) => server.close(() => r())));

describe('login por link no e-mail', () => {
  it('manda o link, entra uma vez só e sai', async () => {
    expect((await post('/api/login', { email: ' Ana@Exemplo.com ' })).status).toBe(200);
    expect(mails[0].to).toBe('ana@exemplo.com');
    expect(mails[0].text).toContain('https://site.test/entrar#t=');
    // pedir o link não cria a conta: só usar o link cria
    expect(await db.get('select count(*) as n from users')).toEqual({ n: 0 });
    const t = tokenFor();

    const r = await useLink(t);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, volta: '/conta?ok=1' });
    const c = cookieOf(r);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax; Secure/);
    expect(await (await get('/api/me', { cookie: c })).json()).toMatchObject({ email: 'ana@exemplo.com', access: false, payments: true, admin: false });

    expect((await useLink(t)).status).toBe(400); // uso único
    await post('/api/logout', {}, { cookie: c });
    expect((await (await get('/api/me', { cookie: c })).json()).email).toBeNull();
  });

  it('abrir o link (GET, como um scanner de e-mail) não gasta o token; o destino é preservado', async () => {
    await post('/api/login', { email: 'vai@e.co', volta: '/licoes/cache#passo-3' });
    const t = tokenFor();
    const g = await get(`/api/login/verificar?token=${t}`);
    expect(g.headers.get('location')).toBe(`/entrar#t=${t}`);
    expect(await (await useLink(t)).json()).toEqual({ ok: true, volta: '/licoes/cache#passo-3' });
    await post('/api/login', { email: 'vai@e.co', volta: '//malicioso.test' });
    expect((await (await useLink(tokenFor())).json()).volta).toBe('/conta?ok=1');
  });

  it('limita pedidos de link por e-mail, mesmo vindos de IPs diferentes', async () => {
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await post('/api/login', { email: 'alvo@e.co' }, { 'x-forwarded-for': `10.0.0.${i}` })).status);
    expect(codes).toEqual([200, 200, 200, 429]);
    expect(mails).toHaveLength(3);
  });

  it('sair de todos os aparelhos derruba todas as sessões', async () => {
    const a = await loginAs('jo@e.co');
    const b = await loginAs('jo@e.co');
    expect((await (await get('/api/me', { cookie: a })).json()).email).toBe('jo@e.co');
    expect((await post('/api/logout/todos', {}, { cookie: b })).status).toBe(200);
    expect((await (await get('/api/me', { cookie: a })).json()).email).toBeNull();
    expect((await (await get('/api/me', { cookie: b })).json()).email).toBeNull();
  });

  it('páginas do app (forward_auth em /api/sessao): sem sessão vai para o login e volta para a página', async () => {
    const r = await get('/api/sessao', { 'x-forwarded-uri': '/licoes/cache?x=1' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(`/entrar?volta=${encodeURIComponent('/licoes/cache?x=1')}`);
    // destino de outro site não passa: volta para o painel
    expect((await get('/api/sessao', { 'x-forwarded-uri': '//malicioso.test' })).headers.get('location')).toBe('/entrar?volta=%2Fapp');
    const c = await loginAs('sessao@e.co');
    // com conta (mesmo sem comprar) a página abre
    expect((await get('/api/sessao', { cookie: c, 'x-forwarded-uri': '/lab' })).status).toBe(204);
    await post('/api/logout', {}, { cookie: c });
    expect((await get('/api/sessao', { cookie: c })).status).toBe(302);
  });

  it('em inglês (ADR 0017): e-mail, link, volta do login e erros no idioma da página', async () => {
    expect((await post('/api/login', { email: 'en@e.co', volta: '/en/lessons/cache', lang: 'en' })).status).toBe(200);
    const m = mails.find((x) => x.to === 'en@e.co')!;
    expect(m.text).toContain('https://site.test/en/sign-in#t=');
    expect(m.text).toContain('To sign in');
    const token = m.text.match(/#t=([\w-]+)/)![1];
    expect(await (await post('/api/login/verificar', { token })).json()).toMatchObject({ volta: '/en/lessons/cache' });
    // sessão: as páginas do app em /en/ mandam para o login em inglês
    const r = await get('/api/sessao', { 'x-forwarded-uri': '/en/lab' });
    expect(r.headers.get('location')).toBe(`/en/sign-in?volta=${encodeURIComponent('/en/lab')}`);
    // erros no idioma do cabeçalho x-lang
    expect(await (await post('/api/login', { email: 'nada' }, { 'x-lang': 'en' })).json()).toEqual({ error: 'Invalid email.' });
  });

  it('recusa e-mail inválido, POST sem JSON e excesso de tentativas', async () => {
    expect((await post('/api/login', { email: 'nada' })).status).toBe(400);
    expect((await fetch(base + '/api/login', { method: 'POST', body: 'email=a@b.co' })).status).toBe(415);
    for (let i = 0; i < 4; i++) await post('/api/login', { email: `a${i}@b.co` });
    expect((await post('/api/login', { email: 'a9@b.co' })).status).toBe(429);
  });
});

describe('pagamento', () => {
  it('retorno do checkout pago libera o curso e já entra na conta', async () => {
    checkouts.set('cs_1', paid('cs_1', 'bia@exemplo.com'));
    const r = await get('/api/checkout/sucesso?session_id=cs_1');
    expect(r.headers.get('location')).toBe('/conta?bemvindo=1');
    expect(await (await get('/api/me', { cookie: cookieOf(r) })).json()).toMatchObject({ email: 'bia@exemplo.com', access: true });
    // conteúdo pago (/conteudo/* no Caddy): 204 com acesso, 403 sem sessão
    expect((await get('/api/acesso', { cookie: cookieOf(r) })).status).toBe(204);
    expect((await get('/api/acesso')).status).toBe(403);
  });

  it('Pix ainda não pago fica pendente até o webhook', async () => {
    checkouts.set('cs_2', { ...paid('cs_2', 'caio@exemplo.com'), paid: false });
    expect((await get('/api/checkout/sucesso?session_id=cs_2')).headers.get('location')).toBe('/assinar?pendente=1');
    nextEvent = { type: 'paid', checkout: paid('cs_2', 'caio@exemplo.com', 'pi_2') };
    expect((await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' })).status).toBe(200);
    // retorno e webhook repetidos não duplicam a compra
    await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' });
    expect(await db.get('select count(*) as n from purchases')).toEqual({ n: 1 });
    expect(await flag('select paid_at is not null from users where email = ?', 'caio@exemplo.com')).toBe(true);
  });

  it('reembolso revoga o acesso; webhook com assinatura errada é recusado', async () => {
    nextEvent = { type: 'paid', checkout: paid('cs_3', 'duda@exemplo.com', 'pi_3') };
    await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' });
    nextEvent = { type: 'refunded', paymentIntent: 'pi_3' };
    await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' });
    expect(await flag('select revoked_at is not null from users where email = ?', 'duda@exemplo.com')).toBe(true);
    expect((await post('/api/stripe/webhook', {}, { 'stripe-signature': 'falsa' })).status).toBe(400);
  });

  it('checkout usa o e-mail da conta; sem Stripe configurado responde 503', async () => {
    const c = await loginAs('eva@exemplo.com');
    expect(await (await post('/api/checkout', {}, { cookie: c })).json()).toEqual({ url: 'https://checkout.test/?email=eva@exemplo.com' });
    expect((await get('/api/checkout/sucesso?session_id=../../x')).headers.get('location')).toBe('/assinar');
    server.close();
    await start(null);
    expect((await post('/api/checkout', {})).status).toBe(503);
  });
});

describe('liberação manual e link de desenvolvimento', () => {
  it('painel libera e revoga o acesso de um e-mail', async () => {
    const auth = { authorization: `Bearer ${ADMIN}` };
    expect((await post('/api/admin/acesso', { email: 'f@e.co', access: true })).status).toBe(401);
    expect((await post('/api/admin/acesso', { email: 'f@e.co', access: true }, auth)).status).toBe(200);
    expect(await flag('select paid_at is not null and revoked_at is null from users where email = ?', 'f@e.co')).toBe(true);
    await post('/api/admin/acesso', { email: 'f@e.co', access: false }, auth);
    expect(await flag('select revoked_at is not null from users where email = ?', 'f@e.co')).toBe(true);
  });

  it('painel separa cortesias de vendas', async () => {
    const auth = { authorization: `Bearer ${ADMIN}` };
    await post('/api/admin/acesso', { email: 'cortesia@e.co', access: true }, auth);
    checkouts.set('cs_v', paid('cs_v', 'venda@e.co'));
    await get('/api/checkout/sucesso?session_id=cs_v');
    expect(await (await get('/api/admin/resumo', auth)).json()).toMatchObject({ paying: 1, courtesy: 1 });
  });

  it('o link de login só volta na resposta quando ligado explicitamente', async () => {
    expect(await (await post('/api/login', { email: 'g@e.co' })).json()).toEqual({ ok: true });
  });
});

describe('sugestões e painel', () => {
  it('guarda a sugestão e o painel lista e muda o status', async () => {
    expect((await post('/api/sugestoes', { lesson: 'cache', step: 2, kind: 'texto', text: 'O passo 3 diz LRU mas mostra LFU.' })).status).toBe(201);
    expect((await post('/api/sugestoes', { lesson: '../x', text: 'qualquer coisa longa' })).status).toBe(400);
    expect((await post('/api/sugestoes', { lesson: 'cache', text: 'curto' })).status).toBe(400);

    expect((await get('/api/admin/resumo')).status).toBe(401);
    expect((await get('/api/admin/resumo', { authorization: 'Bearer errado' })).status).toBe(401);
    const auth = { authorization: `Bearer ${ADMIN}` };
    const r = await (await get('/api/admin/resumo', auth)).json();
    expect(r.suggestionsOpen).toBe(1);
    expect(r.suggestions[0]).toMatchObject({ lesson: 'cache', step: 2, kind: 'texto', status: 'nova' });

    expect((await post(`/api/admin/sugestoes/${r.suggestions[0].id}`, { status: 'feita' }, auth)).status).toBe(200);
    expect((await post('/api/admin/sugestoes/999', { status: 'feita' }, auth)).status).toBe(404);
    expect((await (await get('/api/admin/resumo', auth)).json()).suggestionsOpen).toBe(0);
  });
});

describe('acesso ao painel admin', () => {
  it('a página /admin (forward_auth em /api/admin/porta) só abre para e-mail de ADMIN_EMAILS', async () => {
    // sem sessão: login e volta para o painel
    const r = await get('/api/admin/porta', { 'x-forwarded-uri': '/admin' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(`/entrar?volta=${encodeURIComponent('/admin')}`);
    // o token de scripts não abre a página
    expect((await get('/api/admin/porta', { authorization: `Bearer ${ADMIN}` })).status).toBe(302);
    // logado sem ser admin: volta para o app, sem ver o painel
    const aluno = await loginAs('aluno@e.co');
    const a = await get('/api/admin/porta', { cookie: aluno, 'x-forwarded-uri': '/admin' });
    expect(a.status).toBe(302);
    expect(a.headers.get('location')).toBe('/app');
    // e-mail da lista, em qualquer caixa
    const chefe = await loginAs('chefe@exemplo.com');
    expect((await get('/api/admin/porta', { cookie: chefe })).status).toBe(204);
    expect((await get('/api/admin/resumo', { cookie: chefe })).status).toBe(200);
  });

  it('a API do painel: 401 sem sessão, 403 para quem não é admin, token só com o valor certo', async () => {
    const aluno = await loginAs('aluno@e.co');
    expect((await get('/api/admin/resumo')).status).toBe(401);
    expect((await get('/api/admin/resumo', { cookie: aluno })).status).toBe(403);
    expect((await post('/api/admin/acesso', { email: 'aluno@e.co', access: true }, { cookie: aluno })).status).toBe(403);
    expect((await post('/api/admin/sugestoes/1', { status: 'feita' }, { cookie: aluno })).status).toBe(403);
    expect((await get('/api/admin/resumo', { cookie: aluno, authorization: 'Bearer errado' })).status).toBe(403);
    expect((await get('/api/admin/resumo', { cookie: aluno, authorization: `Bearer ${ADMIN}` })).status).toBe(200);
    expect(await (await get('/api/me', { cookie: aluno })).json()).toMatchObject({ admin: false, access: false });
  });
});

describe('cache de sessão', () => {
  it('mudança de acesso vale na hora, mesmo com a sessão já no cache', async () => {
    const auth = { authorization: `Bearer ${ADMIN}` };
    const c = await loginAs('hugo@e.co');
    expect((await get('/api/acesso', { cookie: c })).status).toBe(403); // agora a sessão está no cache
    await post('/api/admin/acesso', { email: 'hugo@e.co', access: true }, auth);
    expect((await get('/api/acesso', { cookie: c })).status).toBe(204);
    await post('/api/admin/acesso', { email: 'hugo@e.co', access: false }, auth);
    expect((await get('/api/acesso', { cookie: c })).status).toBe(403);
    await post('/api/logout', {}, { cookie: c });
    expect((await get('/api/me', { cookie: c })).status).toBe(200);
    expect((await (await get('/api/me', { cookie: c })).json()).email).toBeNull();
  });

  it('dois cliques no mesmo link de login viram uma sessão só', async () => {
    await post('/api/login', { email: 'iris@e.co' });
    const t = tokenFor();
    const rs = await Promise.all([useLink(t), useLink(t), useLink(t)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 400, 400]);
  });
});

describe('cache', () => {
  it('memória: expira e conta por janela', async () => {
    let t = 0;
    const c = memoryCache(100, () => t);
    await c.set('a', '1', 10);
    expect(await c.get('a')).toBe('1');
    t = 10_000;
    expect(await c.get('a')).toBeNull();
    expect([await c.hit('k', 5), await c.hit('k', 5)]).toEqual([1, 2]);
    t = 15_000;
    expect(await c.hit('k', 5)).toBe(1);
  });

  it('Redis fora do ar: a API segue, sem cache e com contadores em memória', async () => {
    const c = redisCache('redis://127.0.0.1:1', () => {});
    expect(await c.get('x')).toBeNull();
    await c.set('x', '1', 10);
    expect([await c.hit('k', 60), await c.hit('k', 60)]).toEqual([1, 2]);
    await c.close();
  });
});

/** Faz o vaivém com o Google de mentira e devolve a resposta final da API. */
async function googleLogin(code: string, volta?: string, tamper?: (state: string) => string) {
  const r = await get('/api/auth/google' + (volta ? `?volta=${encodeURIComponent(volta)}` : ''));
  const loc = new URL(r.headers.get('location')!);
  const state = loc.searchParams.get('state')!;
  const oauth = (r.headers.getSetCookie().find((c) => c.startsWith('sqe_oauth=')) ?? '').split(';')[0];
  return get(`/api/auth/google/callback?code=${code}&state=${tamper ? tamper(state) : state}`, { cookie: oauth });
}
const sessionOf = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith('sqe_session='))!.split(';')[0];
const ana = { sub: 'g-ana', email: 'Ana@Exemplo.com', emailVerified: true, name: 'Ana Souza', picture: 'https://lh3.googleusercontent.com/a/ana' };

describe('login com Google', () => {
  it('entra, cria o perfil com nome e foto e volta para onde estava', async () => {
    googleAccounts.set('c1', ana);
    const r = await googleLogin('c1', '/licoes/cache#passo-3');
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/licoes/cache#passo-3');
    const me = await (await get('/api/me', { cookie: sessionOf(r) })).json();
    expect(me).toMatchObject({ email: 'ana@exemplo.com', googleLogin: true, admin: false });
    expect(me.profile).toMatchObject({ name: 'Ana Souza', avatarUrl: ana.picture, google: true });
  });

  it('cai na mesma conta de quem comprou com o mesmo e-mail', async () => {
    checkouts.set('cs_g', paid('cs_g', 'ana@exemplo.com'));
    await get('/api/checkout/sucesso?session_id=cs_g');
    googleAccounts.set('c2', ana);
    const r = await googleLogin('c2');
    expect(r.headers.get('location')).toBe('/conta?ok=1');
    expect(await (await get('/api/me', { cookie: sessionOf(r) })).json()).toMatchObject({ email: 'ana@exemplo.com', access: true });
    expect(await db.get('select count(*) as n from users')).toEqual({ n: 1 });
  });

  it('recusa state trocado, e-mail não verificado e volta para outro site', async () => {
    googleAccounts.set('c3', ana);
    expect((await googleLogin('c3', undefined, (s) => s + 'x')).headers.get('location')).toBe('/conta?erro=google');
    expect((await get('/api/auth/google/callback?code=c3&state=abc')).headers.get('location')).toBe('/conta?erro=google');
    googleAccounts.set('c4', { ...ana, sub: 'g-x', email: 'x@e.co', emailVerified: false });
    expect((await googleLogin('c4')).headers.get('location')).toBe('/conta?erro=google');
    expect((await googleLogin('c3', '//malicioso.test/')).headers.get('location')).toBe('/conta?ok=1');
    expect((await googleLogin('c3', 'https://malicioso.test/')).headers.get('location')).toBe('/conta?ok=1');
  });
});

describe('admin pelo e-mail do .env', () => {
  it('quem entra com um e-mail de ADMIN_EMAILS usa o painel e vê o curso todo, sem senha', async () => {
    googleAccounts.set('chefe', { sub: 'g-chefe', email: 'chefe@exemplo.com', emailVerified: true, name: null, picture: null });
    const c = sessionOf(await googleLogin('chefe'));
    expect(await (await get('/api/me', { cookie: c })).json()).toMatchObject({ admin: true, access: true });
    expect((await get('/api/admin/resumo', { cookie: c })).status).toBe(200);
    expect((await get('/api/acesso', { cookie: c })).status).toBe(204);
    googleAccounts.set('c5', ana);
    expect((await get('/api/admin/resumo', { cookie: sessionOf(await googleLogin('c5')) })).status).toBe(403);
  });
});

describe('perfil, progresso e exclusão da conta', () => {
  it('edita o perfil e esconde a foto', async () => {
    googleAccounts.set('c6', ana);
    const c = sessionOf(await googleLogin('c6'));
    expect((await post('/api/perfil', { name: '  Ana  S.  ', headline: 'Engenheira de dados', showAvatar: false }, { cookie: c })).status).toBe(200);
    expect((await (await get('/api/me', { cookie: c })).json()).profile).toMatchObject({ name: 'Ana S.', headline: 'Engenheira de dados', avatarUrl: null, hasAvatar: true });
    expect((await post('/api/perfil', { name: 'x' })).status).toBe(401);
  });

  it('guarda e devolve o progresso da conta', async () => {
    googleAccounts.set('c7', ana);
    const c = sessionOf(await googleLogin('c7'));
    expect(await (await get('/api/progresso', { cookie: c })).json()).toMatchObject({ data: null });
    const data = { v: 1, seen: { cache: 3 }, challenges: {}, quiz: {}, done: {} };
    expect((await post('/api/progresso', { data }, { cookie: c })).status).toBe(200);
    expect((await (await get('/api/progresso', { cookie: c })).json()).data).toEqual(data);
    expect((await post('/api/progresso', { data: { v: 2 } }, { cookie: c })).status).toBe(400);
    expect((await post('/api/progresso', { data: { v: 1, x: 'a'.repeat(70_000) } }, { cookie: c })).status).toBe(413);
    expect((await get('/api/progresso')).status).toBe(401);
  });

  it('exclui a conta com confirmação, mantendo a compra anônima', async () => {
    checkouts.set('cs_x', paid('cs_x', 'ana@exemplo.com'));
    const c = sessionOf(await get('/api/checkout/sucesso?session_id=cs_x'));
    expect((await post('/api/conta/excluir', { confirm: 'outro@e.co' }, { cookie: c })).status).toBe(400);
    expect((await post('/api/conta/excluir', { confirm: 'ANA@exemplo.com' }, { cookie: c })).status).toBe(200);
    expect((await (await get('/api/me', { cookie: c })).json()).email).toBeNull();
    expect(await db.get('select count(*) as n from purchases')).toEqual({ n: 1 });
    expect(await db.get("select count(*) as n from users where email = 'ana@exemplo.com'")).toEqual({ n: 0 });
  });
});

describe('pagamento à prova de falhas', () => {
  const hook = async (ev: PaymentEvent) => {
    nextEvent = ev;
    return (await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' })).json();
  };
  const access = async (email: string) =>
    Boolean(Object.values((await db.get<object>('select paid_at is not null and revoked_at is null as a from users where email = ?', email)) ?? { a: false })[0]);

  it('checkout de outro produto da conta Stripe não libera o curso', async () => {
    await hook({ eventId: 'evt_p', type: 'paid', checkout: { ...paid('cs_p', 'p@e.co'), product: 'ebook' } });
    expect(await access('p@e.co')).toBe(false);
    checkouts.set('cs_p2', { ...paid('cs_p2', 'p2@e.co'), product: null });
    expect((await get('/api/checkout/sucesso?session_id=cs_p2')).headers.get('location')).toBe('/assinar?pendente=1');
  });

  it('evento repetido é aplicado uma vez; pagamento reenviado depois do reembolso não religa', async () => {
    const ev: PaymentEvent = { eventId: 'evt_1', type: 'paid', checkout: paid('cs_r', 'r@e.co', 'pi_r') };
    await hook(ev);
    expect(await hook(ev)).toEqual({ received: true, duplicate: true });
    await hook({ eventId: 'evt_2', type: 'refunded', paymentIntent: 'pi_r' });
    expect(await access('r@e.co')).toBe(false);
    // o Stripe reenvia um evento de pagamento antigo (outro id): continua sem acesso
    await hook({ eventId: 'evt_3', type: 'paid', checkout: paid('cs_r', 'r@e.co', 'pi_r') });
    expect(await access('r@e.co')).toBe(false);
    checkouts.set('cs_r', paid('cs_r', 'r@e.co', 'pi_r'));
    expect(cookieOf(await get('/api/checkout/sucesso?session_id=cs_r'))).toBe('');
  });

  it('reembolso que chega antes do pagamento (fora de ordem) impede a liberação', async () => {
    await hook({ eventId: 'evt_a', type: 'refunded', paymentIntent: 'pi_o' });
    await hook({ eventId: 'evt_b', type: 'paid', checkout: paid('cs_o', 'o@e.co', 'pi_o') });
    expect(await access('o@e.co')).toBe(false);
  });

  it('reembolso de uma compra mantém o acesso se outra continua paga', async () => {
    await hook({ eventId: 'evt_c', type: 'paid', checkout: paid('cs_d1', 'd@e.co', 'pi_d1') });
    await hook({ eventId: 'evt_d', type: 'paid', checkout: paid('cs_d2', 'd@e.co', 'pi_d2') });
    await hook({ eventId: 'evt_e', type: 'refunded', paymentIntent: 'pi_d1' });
    expect(await access('d@e.co')).toBe(true);
  });

  it('o retorno do checkout entra na conta uma vez só (o link fica no histórico)', async () => {
    checkouts.set('cs_u', paid('cs_u', 'u@e.co', 'pi_u'));
    const first = await get('/api/checkout/sucesso?session_id=cs_u');
    expect(cookieOf(first)).toMatch(/^sqe_session=.+/);
    const again = await get('/api/checkout/sucesso?session_id=cs_u');
    expect(again.headers.get('location')).toBe('/conta?bemvindo=1');
    expect(cookieOf(again)).toBe('');
  });

  it('falha no meio do webhook: o reenvio do Stripe libera (Pix não se perde)', async () => {
    const ev: PaymentEvent = { eventId: 'evt_f', type: 'paid', checkout: paid('cs_f', 'f@e.co', 'pi_f') };
    failNext = /insert into purchases/;
    nextEvent = ev;
    expect((await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' })).status).toBe(500);
    expect(await hook(ev)).toEqual({ received: true });
    expect(await access('f@e.co')).toBe(true);
    expect(await hook(ev)).toEqual({ received: true, duplicate: true });
  });

  it('contestação suspende o acesso; contestação ganha devolve', async () => {
    await hook({ eventId: 'evt_k1', type: 'paid', checkout: paid('cs_k', 'k@e.co', 'pi_k') });
    await hook({ eventId: 'evt_k2', type: 'disputed', paymentIntent: 'pi_k' });
    expect(await access('k@e.co')).toBe(false);
    // um evento de pagamento atrasado não religa durante a disputa
    await hook({ eventId: 'evt_k3', type: 'paid', checkout: paid('cs_k', 'k@e.co', 'pi_k') });
    expect(await access('k@e.co')).toBe(false);
    await hook({ eventId: 'evt_k4', type: 'dispute_won', paymentIntent: 'pi_k' });
    expect(await access('k@e.co')).toBe(true);
  });
});

describe('retorno do checkout e contas existentes', () => {
  it('checkout anônimo com o e-mail de uma conta existente não entra nela; o dono recebe o link', async () => {
    const dono = await loginAs('vitima@e.co');
    await post('/api/progresso', { data: { v: 1, seen: { cache: 3 } } }, { cookie: dono });
    checkouts.set('cs_h', paid('cs_h', 'vitima@e.co', 'pi_h'));
    const r = await get('/api/checkout/sucesso?session_id=cs_h');
    expect(r.headers.get('location')).toBe('/conta?bemvindo=1&link=1');
    expect(cookieOf(r)).toBe('');
    // a compra vale (o acesso é do dono do e-mail) e o e-mail de boas-vindas leva o link de entrada
    const welcome = mails.filter((m) => m.to === 'vitima@e.co' && /Obrigado pela compra/.test(m.text));
    expect(welcome).toHaveLength(1);
    expect(welcome[0].text).toContain('https://site.test/entrar#t=');
    expect((await get('/api/acesso', { cookie: dono })).status).toBe(204);
  });

  it('conta criada pelo checkout: quem pagou entra; quando o dono do e-mail prova que é dele, as sessões do checkout caem', async () => {
    checkouts.set('cs_n', paid('cs_n', 'novo@e.co', 'pi_n'));
    const comprador = cookieOf(await get('/api/checkout/sucesso?session_id=cs_n'));
    expect((await get('/api/acesso', { cookie: comprador })).status).toBe(204);
    const dono = await loginAs('novo@e.co');
    expect((await (await get('/api/me', { cookie: comprador })).json()).email).toBeNull();
    expect((await get('/api/acesso', { cookie: dono })).status).toBe(204);
  });

  it('quem já está logado com o mesmo e-mail só volta para a conta; o webhook depois não repete o e-mail', async () => {
    const c = await loginAs('logada@e.co');
    checkouts.set('cs_l', paid('cs_l', 'logada@e.co', 'pi_l'));
    const r = await get('/api/checkout/sucesso?session_id=cs_l', { cookie: c });
    expect(r.headers.get('location')).toBe('/conta?bemvindo=1');
    expect(cookieOf(r)).toBe('');
    expect((await get('/api/acesso', { cookie: c })).status).toBe(204);
    nextEvent = { eventId: 'evt_l', type: 'paid', checkout: paid('cs_l', 'logada@e.co', 'pi_l') };
    await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' });
    expect(mails.filter((m) => /Obrigado pela compra/.test(m.text))).toHaveLength(1);
  });

  it('Pix confirmado só pelo webhook manda o e-mail de boas-vindas com um link que entra na conta', async () => {
    nextEvent = { eventId: 'evt_x', type: 'paid', checkout: paid('cs_px', 'pix@e.co', 'pi_px') };
    await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: 'pix@e.co' });
    const r = await useLink(tokenFor('pix@e.co'));
    expect(await r.json()).toEqual({ ok: true, volta: '/conta?bemvindo=1' });
    expect((await get('/api/acesso', { cookie: cookieOf(r) })).status).toBe(204);
  });

  it('e-mail de boas-vindas falhando não desfaz a compra', async () => {
    const failing = createApp({
      db,
      cache,
      payments: fakePayments,
      mailer: { send: async () => { throw new Error('smtp fora'); } },
      baseUrl: 'https://site.test',
      adminToken: ADMIN,
      log: () => {},
    });
    server.close();
    server = createServer(failing);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    nextEvent = { eventId: 'evt_m', type: 'paid', checkout: paid('cs_m', 'm@e.co', 'pi_m') };
    expect((await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' })).status).toBe(200);
    expect(await flag('select paid_at is not null from users where email = ?', 'm@e.co')).toBe(true);
  });
});
