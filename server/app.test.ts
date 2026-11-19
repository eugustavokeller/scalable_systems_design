import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, type DB } from './db.ts';
import { createApp, type CheckoutInfo, type PaymentEvent, type Payments } from './app.ts';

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

async function start(payments: Payments | null = fakePayments) {
  db = openDb(':memory:');
  mails = [];
  checkouts = new Map();
  const app = createApp({ db, payments, mailer: { send: async (m) => void mails.push(m) }, baseUrl: 'https://site.test', adminToken: ADMIN, log: () => {} });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), redirect: 'manual' });
const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers, redirect: 'manual' });
const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const paid = (id: string, email: string, pi = 'pi_1'): CheckoutInfo => ({ id, paid: true, email, amount: 19700, currency: 'brl', paymentIntent: pi });

beforeEach(() => start());
afterEach(() => new Promise<void>((r) => server.close(() => r())));

describe('login por link no e-mail', () => {
  it('manda o link, entra uma vez só e sai', async () => {
    expect((await post('/api/login', { email: ' Ana@Exemplo.com ' })).status).toBe(200);
    const link = mails[0].text.match(/https:\/\/site\.test(\S+)/)![1];
    expect(mails[0].to).toBe('ana@exemplo.com');

    const r = await get(link);
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/conta?ok=1');
    const c = cookieOf(r);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax; Secure/);
    expect(await (await get('/api/me', { cookie: c })).json()).toEqual({ email: 'ana@exemplo.com', access: false, payments: true });

    expect((await get(link)).headers.get('location')).toBe('/conta?erro=link'); // uso único
    await post('/api/logout', {}, { cookie: c });
    expect((await (await get('/api/me', { cookie: c })).json()).email).toBeNull();
  });

  it('recusa e-mail inválido, POST sem JSON e excesso de tentativas', async () => {
    expect((await post('/api/login', { email: 'nada' })).status).toBe(400);
    expect((await fetch(base + '/api/login', { method: 'POST', body: 'email=a@b.co' })).status).toBe(415);
    for (let i = 0; i < 4; i++) await post('/api/login', { email: 'a@b.co' });
    expect((await post('/api/login', { email: 'a@b.co' })).status).toBe(429);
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
    expect(db.prepare('select count(*) n from purchases').get()).toEqual({ n: 1 });
    expect(db.prepare('select paid_at is not null p from users where email = ?').get('caio@exemplo.com')).toEqual({ p: 1 });
  });

  it('reembolso revoga o acesso; webhook com assinatura errada é recusado', async () => {
    nextEvent = { type: 'paid', checkout: paid('cs_3', 'duda@exemplo.com', 'pi_3') };
    await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' });
    nextEvent = { type: 'refunded', paymentIntent: 'pi_3' };
    await post('/api/stripe/webhook', {}, { 'stripe-signature': 'ok' });
    expect(db.prepare('select revoked_at is not null r from users where email = ?').get('duda@exemplo.com')).toEqual({ r: 1 });
    expect((await post('/api/stripe/webhook', {}, { 'stripe-signature': 'falsa' })).status).toBe(400);
  });

  it('checkout usa o e-mail da conta; sem Stripe configurado responde 503', async () => {
    await post('/api/login', { email: 'eva@exemplo.com' });
    const c = cookieOf(await get(mails[0].text.match(/https:\/\/site\.test(\S+)/)![1]));
    expect(await (await post('/api/checkout', {}, { cookie: c })).json()).toEqual({ url: 'https://checkout.test/?email=eva@exemplo.com' });
    expect((await get('/api/checkout/sucesso?session_id=../../x')).headers.get('location')).toBe('/assinar');
    server.close();
    await start(null);
    expect((await post('/api/checkout', {})).status).toBe(503);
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
