import { ORDER } from '../src/course/order.ts';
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

let lastCheckout: Parameters<Payments['createCheckout']>[0] | null;
const fakePayments: Payments = {
  async createCheckout(o) {
    lastCheckout = o;
    return { url: `https://checkout.test/?email=${o.email}&amount=${o.amount}${o.monthly ? '&mensal=1' : ''}` };
  },
  async portal({ customer, returnUrl }) {
    return { url: `https://portal.test/?c=${customer}&volta=${encodeURIComponent(returnUrl)}` };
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
    await db.run('truncate users, login_tokens, login_links, sessions, purchases, suggestions, stripe_events, progress, events, teams, team_members restart identity cascade');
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

let humanOk: boolean | null = null;
let alerts: string[] = [];
async function start(payments: Payments | null = fakePayments) {
  failNext = null;
  lastCheckout = null;
  await freshStores();
  mails = [];
  alerts = [];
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
    verifyHuman: humanOk === null ? null : async (t) => humanOk === true && t === 'humano',
    notify: async (text) => void alerts.push(text),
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
/** Contribuição paga da conta `userId` (o checkout leva a conta em client_reference_id). */
const paid = (id: string, userId: number, pi = 'pi_1', amount = 500): CheckoutInfo => ({
  id,
  paid: true,
  userId,
  email: null,
  amount,
  currency: 'usd',
  paymentIntent: pi,
  customer: 'cus_1',
  subscription: null,
  product: 'contribuicao',
});
const PROFILE = { name: 'Ana Souza', country: 'br', role: 'backend', level: 'pleno', goal: 'entrevista', acceptTerms: true };
const idOf = async (email: string) => (await db.get<{ id: number }>('select id from users where email = ?', email))!.id;
/** Entra e completa o perfil: a conta passa a ler o curso inteiro. */
const memberAs = async (email: string) => {
  const c = await loginAs(email);
  await post('/api/perfil', PROFILE, { cookie: c });
  return c;
};
const hook = async (ev: PaymentEvent) => {
  nextEvent = ev;
  return (await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' })).json();
};

beforeEach(() => {
  humanOk = null;
  return start();
});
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
    // conta nova, sem perfil: passa por ele e depois volta para a lição (ADR 0020)
    expect(await (await useLink(t)).json()).toEqual({ ok: true, volta: `/conta?completar=1&volta=${encodeURIComponent('/licoes/cache#passo-3')}` });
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
    // com conta mas sem perfil (ADR 0020): completa o perfil e volta para a página
    const incompleta = await get('/api/sessao', { cookie: c, 'x-forwarded-uri': '/lab' });
    expect(incompleta.status).toBe(302);
    expect(incompleta.headers.get('location')).toBe(`/conta?completar=1&volta=${encodeURIComponent('/lab')}`);
    await post('/api/perfil', PROFILE, { cookie: c });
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
    expect(await (await post('/api/login/verificar', { token })).json()).toMatchObject({ volta: `/en/account?completar=1&volta=${encodeURIComponent('/en/lessons/cache')}` });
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

describe('link de desenvolvimento', () => {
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

describe('analytics próprio e funil (ADR 0018)', () => {
  it('grava eventos sem cookie, uma vez por visita e dia, e o painel monta o funil', async () => {
    const auth = { authorization: `Bearer ${ADMIN}` };
    for (const v of ['visitaum1', 'visitaum1', 'visitadois2', 'visitatres3']) expect((await post('/api/evento', { e: 'landing', ref: 'pt', v })).status).toBe(204);
    await post('/api/evento', { e: 'missao', ref: 'publica:mil-rps', v: 'visitaum1' });
    // nomes fora da lista e eventos que só a API grava são recusados
    expect((await post('/api/evento', { e: 'qualquer', v: 'visitaum1' })).status).toBe(400);
    expect((await post('/api/evento', { e: 'checkout', v: 'visitaum1' })).status).toBe(400);
    // referência estranha vira vazia em vez de entrar no banco
    await post('/api/evento', { e: 'paywall', ref: '<script>', v: 'visitaum1' });
    expect(await flag("select ref = '' from events where name = 'paywall'")).toBe(true);
    // conta nova, checkout aberto (gravado pela API) e compra
    const c = await memberAs('funil@e.co');
    await post('/api/checkout', { v: 'visitaum1', amount: 500 }, { cookie: c });
    checkouts.set('cs_f', paid('cs_f', await idOf('funil@e.co')));
    await get('/api/checkout/sucesso?session_id=cs_f');
    await post('/api/progresso', { data: { v: 1, seen: { cache: 3, filas: 0 }, done: { cache: true }, challenges: {}, quiz: {} } }, { cookie: c });

    expect((await get('/api/admin/funil')).status).toBe(401);
    const f = await (await get('/api/admin/funil?dias=7', auth)).json();
    expect(f.funnel.map((x: { n: number }) => x.n)).toEqual([3, 1, 1, 1, 1, 1]);
    expect(f.lessons.cache).toEqual({ started: 1, done: 1, steps: { 3: 1 } });
    expect(f.lessons.filas).toMatchObject({ started: 1, done: 0 });
  });
});

describe('link do desafio da semana', () => {
  it('responde a página com as tags do resultado e conta a visita; caminho inválido volta ao desafio', async () => {
    const r = await get('/en/r/2026-W48/mil-rps/840');
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('I solved this week’s challenge for US$ 840');
    expect(html).toContain('https://site.test/og/challenge-mil-rps.jpg');
    expect(await flag("select count(*) = 1 from events where name = 'desafio_visto' and ref = 'mil-rps'")).toBe(true);
    const bad = await get('/r/2026-W48/<x>/840');
    expect(bad.status).toBe(303);
    expect(bad.headers.get('location')).toBe('/desafio');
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
    const c = await loginAs('hugo@e.co');
    expect((await get('/api/acesso', { cookie: c })).status).toBe(403); // agora a sessão está no cache
    await post('/api/perfil', PROFILE, { cookie: c });
    expect((await get('/api/acesso', { cookie: c })).status).toBe(204);
    await post('/api/perfil', { ...PROFILE, goal: 'nada' }, { cookie: c });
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
    expect(r.headers.get('location')).toBe(`/conta?completar=1&volta=${encodeURIComponent('/licoes/cache#passo-3')}`);
    // com o perfil completo, entrar de novo volta direto para a lição
    await post('/api/perfil', PROFILE, { cookie: sessionOf(r) });
    expect((await googleLogin('c1', '/licoes/cache#passo-3')).headers.get('location')).toBe('/licoes/cache#passo-3');
    const me = await (await get('/api/me', { cookie: sessionOf(r) })).json();
    expect(me).toMatchObject({ email: 'ana@exemplo.com', googleLogin: true, admin: false });
    expect(me.profile).toMatchObject({ name: 'Ana Souza', avatarUrl: ana.picture, google: true });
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

  it('exclui a conta com confirmação, mantendo a contribuição anônima', async () => {
    const c = await memberAs('ana@exemplo.com');
    checkouts.set('cs_x', paid('cs_x', await idOf('ana@exemplo.com')));
    await get('/api/checkout/sucesso?session_id=cs_x');
    expect((await post('/api/conta/excluir', { confirm: 'outro@e.co' }, { cookie: c })).status).toBe(400);
    expect((await post('/api/conta/excluir', { confirm: 'ANA@exemplo.com' }, { cookie: c })).status).toBe(200);
    expect((await (await get('/api/me', { cookie: c })).json()).email).toBeNull();
    expect(await db.get('select count(*) as n from purchases')).toEqual({ n: 1 });
    expect(await db.get("select count(*) as n from users where email = 'ana@exemplo.com'")).toEqual({ n: 0 });
  });
});

describe('curso livre com cadastro (ADR 0020)', () => {
  it('o curso abre com e-mail provado e perfil completo, com os termos da versão atual', async () => {
    const c = await loginAs('bia@e.co');
    expect(await (await get('/api/me', { cookie: c })).json()).toMatchObject({ access: false, emailVerified: true, profileComplete: false });
    expect((await get('/api/acesso', { cookie: c })).status).toBe(403);
    // sem aceitar os termos não completa
    await post('/api/perfil', { ...PROFILE, acceptTerms: false }, { cookie: c });
    expect((await get('/api/acesso', { cookie: c })).status).toBe(403);
    await post('/api/perfil', PROFILE, { cookie: c });
    const me = await (await get('/api/me', { cookie: c })).json();
    expect(me).toMatchObject({ access: true, profileComplete: true });
    expect(me.profile).toMatchObject({ name: 'Ana Souza', country: 'BR', role: 'backend', level: 'pleno', goal: 'entrevista', termsAccepted: true, marketing: false });
    expect((await get('/api/acesso', { cookie: c })).status).toBe(204);
    // desmarcar depois não apaga o aceite já dado
    await post('/api/perfil', { ...PROFILE, acceptTerms: false }, { cookie: c });
    expect((await get('/api/acesso', { cookie: c })).status).toBe(204);
  });

  it('opções fora da lista não entram no banco', async () => {
    const c = await loginAs('lista@e.co');
    await post('/api/perfil', { ...PROFILE, country: 'Brasil', role: '<script>', level: 'mestre', source: 'tv' }, { cookie: c });
    const p = (await (await get('/api/me', { cookie: c })).json()).profile;
    expect(p).toMatchObject({ country: null, role: null, level: null, source: null, complete: false });
  });

  it('pagar não libera nada: só o perfil libera', async () => {
    const c = await loginAs('so-paga@e.co');
    await hook({ eventId: 'evt_s', type: 'paid', checkout: paid('cs_s', await idOf('so-paga@e.co')) });
    expect((await get('/api/acesso', { cookie: c })).status).toBe(403);
    expect((await (await get('/api/me', { cookie: c })).json()).supporter).toMatchObject({ total: 500, level: 1 });
  });
});

describe('contribuições (ADR 0020)', () => {
  it('checkout exige conta com e-mail provado e valor de US$ 1 a US$ 1.000; mensal vai como assinatura', async () => {
    expect((await post('/api/checkout', { amount: 500, currency: 'usd' })).status).toBe(401);
    const c = await memberAs('cora@e.co');
    expect((await post('/api/checkout', { amount: 99, currency: 'usd' }, { cookie: c })).status).toBe(400);
    expect((await post('/api/checkout', { amount: 100_001, currency: 'usd' }, { cookie: c })).status).toBe(400);
    expect((await post('/api/checkout', { amount: 2.5, currency: 'usd' }, { cookie: c })).status).toBe(400);
    expect(await (await post('/api/checkout', { amount: 100, currency: 'usd' }, { cookie: c })).json()).toEqual({ url: 'https://checkout.test/?email=cora@e.co&amount=100' });
    expect(lastCheckout).toMatchObject({ userId: await idOf('cora@e.co'), email: 'cora@e.co', amount: 100, currency: 'usd', monthly: false });
    await post('/api/checkout', { amount: 300, monthly: true, lang: 'en' }, { cookie: c });
    expect(lastCheckout).toMatchObject({ amount: 300, currency: 'usd', monthly: true, lang: 'en', cancelUrl: 'https://site.test/en/support?cancelado=1' });
  });

  it('cartão do Brasil paga em reais: de R$ 5 a R$ 5.000, e o site em português começa em reais', async () => {
    const c = await memberAs('rita@e.co');
    expect((await post('/api/checkout', { amount: 499, currency: 'brl' }, { cookie: c })).status).toBe(400);
    expect((await post('/api/checkout', { amount: 500_001, currency: 'brl' }, { cookie: c })).status).toBe(400);
    expect((await post('/api/checkout', { amount: 500, currency: 'brl' }, { cookie: c })).status).toBe(200);
    expect(lastCheckout).toMatchObject({ amount: 500, currency: 'brl' });
    // sem moeda: português vai em reais
    await post('/api/checkout', { amount: 2500 }, { cookie: c });
    expect(lastCheckout).toMatchObject({ amount: 2500, currency: 'brl' });
    // moeda desconhecida cai no padrão do idioma
    await post('/api/checkout', { amount: 2500, currency: 'eur', lang: 'en' }, { cookie: c });
    expect(lastCheckout).toMatchObject({ currency: 'usd' });
  });

  it('reais e dólares somam juntos no nível de apoiador (R$ 5 por dólar)', async () => {
    const c = await memberAs('sol@e.co');
    const id = await idOf('sol@e.co');
    await hook({ eventId: 'evt_brl1', type: 'paid', checkout: { ...paid('cs_brl1', id, 'pi_brl1', 10_000), currency: 'brl' } });
    expect((await (await get('/api/me', { cookie: c })).json()).supporter).toMatchObject({ total: 2000, level: 1 });
    await hook({ eventId: 'evt_usd1', type: 'paid', checkout: paid('cs_usd1', id, 'pi_usd1', 500) });
    expect((await (await get('/api/me', { cookie: c })).json()).supporter).toMatchObject({ total: 2500, count: 2, level: 2 });
    expect(mails.some((m) => m.to === 'sol@e.co' && m.text.includes('R$ 100,00'))).toBe(true);
  });

  it('sem Stripe configurado responde 503', async () => {
    server.close();
    await start(null);
    const c = await memberAs('sem@e.co');
    expect((await post('/api/checkout', { amount: 500 }, { cookie: c })).status).toBe(503);
  });

  it('retorno do checkout registra, agradece uma vez e soma os extras; outro produto não conta', async () => {
    const c = await memberAs('dani@e.co');
    const id = await idOf('dani@e.co');
    checkouts.set('cs_1', paid('cs_1', id, 'pi_1', 500));
    expect((await get('/api/checkout/sucesso?session_id=cs_1')).headers.get('location')).toBe('/apoie?obrigado=1');
    expect((await get('/api/checkout/sucesso?session_id=cs_1')).headers.get('location')).toBe('/apoie?obrigado=1');
    // o webhook do mesmo checkout não repete o agradecimento
    await hook({ eventId: 'evt_1', type: 'paid', checkout: paid('cs_1', id, 'pi_1', 500) });
    expect(mails.filter((m) => m.to === 'dani@e.co' && m.text.includes('US$ 5.00'))).toHaveLength(1);
    await hook({ eventId: 'evt_2', type: 'paid', checkout: paid('cs_2', id, 'pi_2', 2500) });
    expect((await (await get('/api/me', { cookie: c })).json()).supporter).toEqual({ total: 3000, count: 2, level: 2, monthly: false });
    await hook({ eventId: 'evt_3', type: 'paid', checkout: { ...paid('cs_3', id, 'pi_3'), product: 'ebook' } });
    checkouts.set('cs_4', { ...paid('cs_4', id), product: null });
    expect((await get('/api/checkout/sucesso?session_id=cs_4')).headers.get('location')).toBe('/apoie?pendente=1');
    expect(await db.get('select count(*) as n from purchases')).toEqual({ n: 2 });
  });

  it('meses seguintes da mensal acham a conta pelo cliente do Stripe; o portal abre para quem tem mensal', async () => {
    const c = await memberAs('mia@e.co');
    const id = await idOf('mia@e.co');
    expect((await post('/api/contribuicao/gerenciar', {}, { cookie: c })).status).toBe(404);
    await hook({ eventId: 'evt_m1', type: 'paid', checkout: { ...paid('cs_m', id, 'pi_m1', 300), product: 'contribuicao-mensal', customer: 'cus_mia', subscription: 'sub_1' } });
    // fatura do mês seguinte: sem a conta no evento, achada pelo cliente
    await hook({ eventId: 'evt_m2', type: 'paid', checkout: { ...paid('in_2', 0, 'pi_m2', 300), userId: null, product: 'contribuicao-mensal', customer: 'cus_mia', subscription: 'sub_1' } });
    expect((await (await get('/api/me', { cookie: c })).json()).supporter).toEqual({ total: 600, count: 2, level: 1, monthly: true });
    expect(mails.filter((m) => m.to === 'mia@e.co' && m.text.includes('por mês'))).toHaveLength(1);
    const r = await (await post('/api/contribuicao/gerenciar', {}, { cookie: c })).json();
    expect(r.url).toBe(`https://portal.test/?c=cus_mia&volta=${encodeURIComponent('https://site.test/conta')}`);
  });

  it('evento repetido é aplicado uma vez; reembolso tira, reenvio antigo não volta, fora de ordem não conta', async () => {
    const c = await memberAs('rui@e.co');
    const id = await idOf('rui@e.co');
    const ev: PaymentEvent = { eventId: 'evt_r', type: 'paid', checkout: paid('cs_r', id, 'pi_r') };
    await hook(ev);
    expect(await hook(ev)).toEqual({ received: true, duplicate: true });
    await hook({ eventId: 'evt_r2', type: 'refunded', paymentIntent: 'pi_r' });
    await hook({ eventId: 'evt_r3', type: 'paid', checkout: paid('cs_r', id, 'pi_r') });
    expect((await (await get('/api/me', { cookie: c })).json()).supporter.level).toBe(0);
    // reembolso que chega antes do pagamento
    await hook({ eventId: 'evt_o1', type: 'refunded', paymentIntent: 'pi_o' });
    await hook({ eventId: 'evt_o2', type: 'paid', checkout: paid('cs_o', id, 'pi_o') });
    expect((await (await get('/api/me', { cookie: c })).json()).supporter.total).toBe(0);
  });

  it('contestação tira os extras e a vitória devolve; falha no meio do webhook é refeita no reenvio', async () => {
    const c = await memberAs('kai@e.co');
    const id = await idOf('kai@e.co');
    const ev: PaymentEvent = { eventId: 'evt_f', type: 'paid', checkout: paid('cs_k', id, 'pi_k') };
    failNext = /insert into purchases/;
    nextEvent = ev;
    expect((await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' })).status).toBe(500);
    expect(await hook(ev)).toEqual({ received: true });
    await hook({ eventId: 'evt_k2', type: 'disputed', paymentIntent: 'pi_k' });
    expect((await (await get('/api/me', { cookie: c })).json()).supporter.level).toBe(0);
    await hook({ eventId: 'evt_k3', type: 'dispute_won', paymentIntent: 'pi_k' });
    expect((await (await get('/api/me', { cookie: c })).json()).supporter.level).toBe(1);
    nextEvent = ev;
    expect((await post('/api/stripe/webhook', {}, { 'stripe-signature': 'errada' })).status).toBe(400);
  });

  it('pagamento sem conta conhecida não é registrado', async () => {
    expect(await hook({ eventId: 'evt_x', type: 'paid', checkout: { ...paid('cs_x', 999), customer: 'cus_ninguem' } })).toEqual({ received: true });
    expect(await db.get('select count(*) as n from purchases')).toEqual({ n: 0 });
  });
});

describe('meus dados, mural e anti-robô (ADR 0020)', () => {
  it('baixar meus dados traz conta, perfil, progresso, contribuições e sugestões', async () => {
    const c = await memberAs('lia@e.co');
    await post('/api/progresso', { data: { v: 1, seen: { cache: 2 }, challenges: {}, quiz: {}, done: {} } }, { cookie: c });
    await post('/api/sugestoes', { lesson: 'cache', kind: 'texto', text: 'Uma sugestão de texto longa.' }, { cookie: c });
    await hook({ eventId: 'evt_l', type: 'paid', checkout: paid('cs_l', await idOf('lia@e.co')) });
    expect((await get('/api/conta/dados')).status).toBe(401);
    const r = await get('/api/conta/dados', { cookie: c });
    expect(r.headers.get('content-disposition')).toContain('attachment');
    const d = await r.json();
    expect(d.account).toMatchObject({ email: 'lia@e.co', name: 'Ana Souza', country: 'BR', termsVersion: expect.any(String) });
    expect(d.progress.data.seen).toEqual({ cache: 2 });
    expect(d.contributions).toHaveLength(1);
    expect(d.suggestions).toHaveLength(1);
  });

  it('mural mostra só o nome de quem pediu para aparecer e contribuiu', async () => {
    const a = await memberAs('a@mural.co');
    await post('/api/perfil', { ...PROFILE, name: 'Apoiadora', onWall: true }, { cookie: a });
    await memberAs('b@mural.co');
    await hook({ eventId: 'evt_w1', type: 'paid', checkout: paid('cs_w1', await idOf('a@mural.co'), 'pi_w1', 3000) });
    await hook({ eventId: 'evt_w2', type: 'paid', checkout: paid('cs_w2', await idOf('b@mural.co'), 'pi_w2') });
    expect(await (await get('/api/apoiadores')).json()).toEqual({ supporters: [{ name: 'Apoiadora', gold: true }] });
  });

  it('com Turnstile ligado, o pedido de link exige a prova de que é uma pessoa', async () => {
    server.close();
    humanOk = true;
    await start();
    expect((await post('/api/login', { email: 'robo@e.co' })).status).toBe(400);
    expect((await post('/api/login', { email: 'robo@e.co', human: 'falso' })).status).toBe(400);
    expect((await post('/api/login', { email: 'gente@e.co', human: 'humano' })).status).toBe(200);
    expect(mails).toHaveLength(1);
  });

  it('o limite por IP usa o X-Client-IP que o Caddy define, não o X-Forwarded-For de quem pede', async () => {
    const codes = [];
    // o atacante troca o X-Forwarded-For a cada pedido, mas o Caddy manda o IP real
    for (let i = 0; i < 6; i++) codes.push((await post('/api/login', { email: `ip${i}@e.co` }, { 'x-forwarded-for': `9.9.9.${i}`, 'x-client-ip': '1.2.3.4' })).status);
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

describe('certificado verificável (ADR 0021)', () => {
  const allDone = () => ({ v: 1, seen: {}, challenges: {}, quiz: {}, done: Object.fromEntries(ORDER.map((s) => [s, true])) });
  const saveProgress = (c: string, data: unknown) =>
    fetch(base + '/api/progresso', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ data }) });
  const FACTS = { quizPct: 95, challengesDone: 60, challengesTotal: 64, level: 'Arquitetura que escala', minutes: 760, mastery: true };

  it('só emite com o curso inteiro salvo na conta; o código confere em público, sem conta', async () => {
    expect((await post('/api/certificado', FACTS)).status).toBe(401);
    const c = await memberAs('cert@e.co');
    await saveProgress(c, { ...allDone(), done: { [ORDER[0]]: true } });
    const falta = await post('/api/certificado', FACTS, { cookie: c });
    expect(falta.status).toBe(400);
    expect((await falta.json()).error).toContain('ainda não está completo');

    await saveProgress(c, allDone());
    const ok = await (await post('/api/certificado', FACTS, { cookie: c })).json();
    expect(ok.code).toMatch(/^BTS-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(ok.url).toBe(`https://site.test/verificar?c=${ok.code}`);

    const v = await (await get(`/api/certificado/${ok.code}`)).json();
    expect(v).toMatchObject({ valid: true, name: 'Ana Souza', lessons: ORDER.length, quizPct: 95, challenges: '60/64', mastery: true, supporter: 0 });
    // minúsculas e espaços no código digitado também conferem
    expect((await get(`/api/certificado/${ok.code.toLowerCase()}`)).status).toBe(200);
    expect(await (await get('/api/certificado/BTS-AAAA-AAAA')).json()).toEqual({ valid: false });

    // emitir de novo mantém o código e a data; o nome acompanha o perfil
    await post('/api/perfil', { ...PROFILE, name: 'Ana S. Lima' }, { cookie: c });
    const again = await (await post('/api/certificado', FACTS, { cookie: c })).json();
    expect(again).toMatchObject({ code: ok.code, issuedAt: ok.issuedAt, name: 'Ana S. Lima' });
  });

  it('domínio só com 90% ou mais; selo de apoiador aparece e some com o reembolso; conta excluída invalida', async () => {
    const c = await memberAs('cert2@e.co');
    const id = await idOf('cert2@e.co');
    await saveProgress(c, allDone());
    const { code } = await (await post('/api/certificado', { ...FACTS, quizPct: 80, mastery: true }, { cookie: c })).json();
    expect((await (await get(`/api/certificado/${code}`)).json()).mastery).toBe(false);

    await hook({ eventId: 'evt_c1', type: 'paid', checkout: paid('cs_c1', id, 'pi_c1', 2500) });
    expect((await (await get(`/api/certificado/${code}`)).json()).supporter).toBe(2);
    await hook({ eventId: 'evt_c2', type: 'refunded', paymentIntent: 'pi_c1' });
    expect((await (await get(`/api/certificado/${code}`)).json()).supporter).toBe(0);

    await post('/api/conta/excluir', { confirm: 'cert2@e.co' }, { cookie: c });
    expect((await get(`/api/certificado/${code}`)).status).toBe(404);
  });
});

describe('aviso de inscrição no Telegram (ADR 0022)', () => {
  it('avisa uma vez, quando o perfil fica completo; editar depois não avisa de novo; o e-mail não vai', async () => {
    const c = await loginAs('nova@e.co');
    expect(alerts).toHaveLength(0);
    await post('/api/perfil', { name: 'Bia' }, { cookie: c });
    expect(alerts).toHaveLength(0);
    await post('/api/perfil', PROFILE, { cookie: c });
    await new Promise((r) => setTimeout(r, 20));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain('Ana Souza');
    expect(alerts[0]).toContain('Total de inscritos: 1');
    expect(alerts[0]).not.toContain('nova@e.co');
    await post('/api/perfil', { ...PROFILE, name: 'Ana S.' }, { cookie: c });
    await new Promise((r) => setTimeout(r, 20));
    expect(alerts).toHaveLength(1);
  });
});

describe('limites por pessoa (ADR 0022)', () => {
  it('teto geral de 300 pedidos por minuto por IP; o forward_auth do Caddy não conta', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 301; i++) codes.push((await get('/api/apoiadores', { 'x-client-ip': '7.7.7.7' })).status);
    expect(codes.slice(0, 300).every((c) => c === 200)).toBe(true);
    expect(codes[300]).toBe(429);
    // outro IP segue normal, e a checagem de acesso das páginas não é barrada
    expect((await get('/api/apoiadores', { 'x-client-ip': '8.8.8.8' })).status).toBe(200);
    expect((await get('/api/acesso', { 'x-client-ip': '7.7.7.7' })).status).not.toBe(429);
  });

  it('checkout: no máximo 10 por hora por conta, mesmo trocando de IP', async () => {
    const c = await memberAs('muitos@e.co');
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await post('/api/checkout', { amount: 500, currency: 'usd' }, { cookie: c, 'x-client-ip': `9.9.9.${i}` })).status);
    expect(codes.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});
