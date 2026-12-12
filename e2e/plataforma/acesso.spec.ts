import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import Stripe from 'stripe';

/**
 * Ponta a ponta contra o ambiente Docker: Caddy + API + Postgres + Redis + Mailpit.
 * `npm run test:plataforma` sobe o ambiente com deploy/compose.e2e.yml (Stripe com chaves falsas)
 * e roda estes testes. Os webhooks são assinados com o mesmo segredo, como o Stripe faria.
 */
const MAILPIT = 'http://localhost:8025';
const WEBHOOK_SECRET = 'whsec_e2e_somente_local';
const ADMIN = 'admin@teste.dev';
const PAID_LESSON = '/licoes/cache#passo-4'; // depois da prévia: só com conta e perfil (ADR 0020)
const PAID_TITLE = 'Alivie o banco';
const stripe = new Stripe('sk_test_e2e_sem_rede');
const run = Date.now().toString(36);
const email = (who: string) => `${who}-${run}@teste.dev`;
const compose = (cmd: string) => execSync(`docker compose -f compose.dev.yml ${cmd}`, { stdio: 'pipe' }).toString();

/** Zera os contadores do limite por IP no Redis: os testes entram muitas vezes do mesmo IP. */
const resetLimits = () => compose(`exec -T redis redis-cli eval "for _,k in ipairs(redis.call('keys','rl:*')) do redis.call('del',k) end" 0`);

async function loginLink(req: APIRequestContext, to: string): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const list = await (await req.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
    if (list.messages?.length) {
      const msg = await (await req.get(`${MAILPIT}/api/v1/message/${list.messages[0].ID}`)).json();
      const u = new URL(msg.Text.match(/http\S+/)[0]);
      return u.pathname + u.search + u.hash;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`e-mail para ${to} não chegou no Mailpit`);
}

/** Entra pelo link do e-mail, como o aluno faria. A sessão fica no contexto do navegador. */
async function login(page: Page, to: string) {
  expect((await page.request.post('/api/login', { data: { email: to } })).status()).toBe(200);
  await page.goto(await loginLink(page.request, to));
  // o link abre /entrar; só o clique gasta o token (scanners de e-mail que abrem o link não)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/conta/);
}

/** Completa o perfil (ADR 0020): libera o curso inteiro. */
async function completeProfile(page: Page) {
  const r = await page.request.post('/api/perfil', {
    data: { name: 'Ada Lovelace', country: 'BR', role: 'backend', level: 'pleno', goal: 'entrevista', acceptTerms: true },
  });
  expect(r.status()).toBe(200);
}

const me = async (page: Page) => (await page.request.get('/api/me')).json();
const conteudo = async (page: Page) => (await page.request.get('/conteudo/cache.js')).status();

let seq = 0;
async function webhook(req: APIRequestContext, type: string, object: Record<string, unknown>, id = `evt_${run}_${++seq}`, secret = WEBHOOK_SECRET) {
  const payload = JSON.stringify({ id, object: 'event', type, data: { object } });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  const r = await req.post('/api/stripe/webhook', { data: payload, headers: { 'content-type': 'application/json', 'stripe-signature': signature } });
  return { status: r.status(), body: await r.json() };
}
const checkoutPaid = (userId: number, pi: string, produto = 'contribuicao') => ({
  id: `cs_test_${pi}`,
  object: 'checkout.session',
  payment_status: 'paid',
  client_reference_id: String(userId),
  customer: `cus_${pi}`,
  amount_total: 500,
  currency: 'usd',
  payment_intent: pi,
  metadata: { produto, usuario: String(userId) },
});
const refund = (pi: string) => ({ id: `ch_${pi}`, object: 'charge', payment_intent: pi, refunded: true });

test.beforeEach(() => {
  resetLimits();
});

test('visitante: o app pede login (e volta para a página), lição completa 403, APIs de conta e painel fechadas', async ({ page }) => {
  for (const path of ['/app', '/lab', '/glossario', '/progresso']) {
    const r = await page.request.get(path, { maxRedirects: 0 });
    expect(r.status(), path).toBe(302);
    expect(r.headers().location, path).toBe(`/entrar?volta=${encodeURIComponent(path)}`);
  }
  // o site público abre sem conta
  for (const path of ['/', '/apoie', '/entrar', '/termos']) expect((await page.request.get(path)).status(), path).toBe(200);
  // as lições são públicas como prévia (para o Google); o resto da lição não sai sem conta
  expect((await page.request.get('/licoes/cache')).status()).toBe(200);
  expect(await conteudo(page)).toBe(403);
  expect((await page.request.get('/api/progresso')).status()).toBe(401);
  expect((await page.request.get('/api/admin/resumo')).status()).toBe(401);
  // o painel nem sai do servidor sem sessão de admin
  const adm = await page.request.get('/admin', { maxRedirects: 0 });
  expect(adm.status()).toBe(302);
  expect(adm.headers().location).toBe(`/entrar?volta=${encodeURIComponent('/admin')}`);
});

test('logado sem perfil: lição de abertura inteira, as outras só com a prévia e o pedido de perfil', async ({ page }) => {
  await login(page, email('previa'));
  await page.goto(PAID_LESSON);
  await expect(page.getByText('Completar o perfil').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: PAID_TITLE })).toHaveCount(0);
  await page.goto('/licoes/latencia-e-vazao#passo-4'); // a lição de abertura
  await expect(page.getByText('Completar o perfil')).toHaveCount(0);
  expect((await page.request.get('/conteudo/gargalo.js')).status()).toBe(403);
  // o app pede o perfil e volta
  const r = await page.request.get('/lab', { maxRedirects: 0 });
  expect(r.headers().location).toBe(`/conta?completar=1&volta=${encodeURIComponent('/lab')}`);
});

test('login por link: entra, o link vale uma vez, sai; o limite por IP segura tentativa em massa', async ({ page }) => {
  const to = email('link');
  expect((await page.request.post('/api/login', { data: { email: to } })).status()).toBe(200);
  const link = await loginLink(page.request, to);
  await page.goto(link);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  // conta nova: a página de conta pede o perfil
  await expect(page.getByText('complete o perfil para liberar o curso')).toBeVisible();
  expect((await me(page)).email).toBe(to);
  await page.goto(link);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText('não vale mais')).toBeVisible();
  await page.goto('/conta');
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  // quem sai volta para o site público
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Entrar', exact: true })).toBeVisible();
  expect((await me(page)).email).toBeNull();

  resetLimits();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await page.request.post('/api/login', { data: { email: email(`massa${i}`) } })).status());
  expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
});

test('o perfil libera o curso; contribuir só dá extras; reembolso tira os extras', async ({ page }) => {
  const to = email('perfil-livre');
  await login(page, to);
  expect(await me(page)).toMatchObject({ email: to, access: false, profileComplete: false });
  expect(await conteudo(page)).toBe(403); // e fica no cache de sessão
  await completeProfile(page);
  expect(await me(page)).toMatchObject({ access: true, profileComplete: true });
  expect(await conteudo(page)).toBe(200);
  await page.goto(PAID_LESSON);
  await expect(page.getByRole('heading', { name: PAID_TITLE })).toBeVisible({ timeout: 15_000 });

  // a conta vai no checkout (client_reference_id); o id vem do banco do ambiente Docker
  const id = Number(compose(`exec -T postgres psql -U sqe -d sqe -tAc "select id from users where email = '${to}'"`).trim());
  // assinatura errada e outro produto da mesma conta Stripe não contam
  expect((await webhook(page.request, 'checkout.session.completed', checkoutPaid(id, `pi_${run}_x`), undefined, 'whsec_errado')).status).toBe(400);
  await webhook(page.request, 'checkout.session.completed', checkoutPaid(id, `pi_${run}_e`, 'ebook'));
  expect((await me(page)).supporter.level).toBe(0);

  const pi = `pi_${run}_ok`;
  const paidEvent = `evt_${run}_pago`;
  expect((await webhook(page.request, 'checkout.session.completed', checkoutPaid(id, pi), paidEvent)).body).toEqual({ received: true });
  expect((await me(page)).supporter).toMatchObject({ total: 500, level: 1 });
  // o Stripe reenvia: o mesmo evento não é aplicado duas vezes
  expect((await webhook(page.request, 'checkout.session.completed', checkoutPaid(id, pi), paidEvent)).body).toEqual({ received: true, duplicate: true });

  await webhook(page.request, 'charge.refunded', refund(pi));
  expect((await me(page)).supporter.level).toBe(0);
  expect(await conteudo(page)).toBe(200); // o curso continua livre
});

test('progresso fica na conta: outro navegador entra e encontra o mesmo progresso', async ({ browser }) => {
  const to = email('progresso');
  const a = await browser.newPage();
  await login(a, to);
  await a.goto('/licoes/latencia-e-vazao#passo-3');
  await a.waitForTimeout(500);
  await a.goto('/licoes/cache#passo-1');
  await expect.poll(async () => (await (await a.request.get('/api/progresso')).json()).data?.seen, { timeout: 10_000 }).toMatchObject({ 'latencia-e-vazao': 2, cache: 0 });

  await completeProfile(a);
  const b = await (await browser.newContext()).newPage();
  resetLimits();
  await login(b, to);
  await b.goto('/progresso');
  await expect.poll(() => b.evaluate(() => JSON.parse(localStorage.getItem('dss:progress') ?? '{}').seen), { timeout: 10_000 }).toMatchObject({
    'latencia-e-vazao': 2,
    cache: 0,
  });
  await expect(b.getByText('salvo na sua conta')).toBeVisible();
});

test('admin vem do .env: abre o painel; aluno não vê o painel', async ({ page, browser }) => {
  const aluno = await (await browser.newContext()).newPage();
  await login(aluno, email('aluno'));
  // aluno logado não vê o painel: vai para o app
  const adm = await aluno.request.get('/admin', { maxRedirects: 0 });
  expect(adm.status()).toBe(302);
  expect(adm.headers().location).toBe('/app');
  expect((await aluno.request.get('/api/admin/resumo')).status()).toBe(403);

  await login(page, ADMIN);
  expect(await me(page)).toMatchObject({ admin: true, access: true });
  await page.goto('/admin');
  // casca própria: sem a barra lateral do app
  await expect(page.locator('.adm__bar')).toBeVisible();
  await expect(page.locator('.sidebar')).toHaveCount(0);
});

test('perfil salvo no banco aparece no certificado e a conta pode ser excluída', async ({ page }) => {
  const to = email('perfil');
  await login(page, to);
  await page.getByLabel('Nome').fill('Ada Lovelace');
  await page.getByLabel('País').selectOption('BR');
  await page.getByLabel('Área').selectOption('backend');
  await page.getByLabel('Nível').selectOption('pleno');
  await page.getByLabel('Objetivo principal').selectOption('entrevista');
  await page.getByLabel(/O que você faz/).fill('Analista de sistemas');
  await page.getByRole('checkbox', { name: /Li e aceito/ }).check();
  await page.getByRole('button', { name: 'Salvar perfil' }).click();
  await expect(page.getByText('Perfil salvo.')).toBeVisible();
  expect((await me(page)).profile).toMatchObject({ name: 'Ada Lovelace', headline: 'Analista de sistemas', complete: true });
  // LGPD: baixar meus dados
  const dados = await (await page.request.get('/api/conta/dados')).json();
  expect(dados.account).toMatchObject({ email: to, country: 'BR' });

  await page.getByText('Excluir minha conta').click();
  await page.getByLabel(/Para confirmar/).fill(to);
  await page.getByRole('button', { name: 'Excluir para sempre' }).click();
  await expect(page.getByText('Conta excluída.')).toBeVisible();
  expect((await me(page)).email).toBeNull();
});

test('persistência: sessão e acesso sobrevivem a reiniciar a API e a perder o Redis inteiro', async ({ page }) => {
  const to = email('restart');
  await login(page, to);
  await completeProfile(page);
  expect(await conteudo(page)).toBe(200);

  compose('restart redis api');
  await expect.poll(async () => (await page.request.get('/api/health')).status(), { timeout: 30_000 }).toBe(200);
  expect(await conteudo(page)).toBe(200); // cache vazio: veio do Postgres

  compose('stop redis');
  try {
    await expect.poll(async () => (await (await page.request.get('/api/health')).json()).cache, { timeout: 10_000 }).toBe('redis:fora');
    expect(await me(page)).toMatchObject({ email: to, access: true }); // degradado, não fora do ar
    expect(await conteudo(page)).toBe(200);
  } finally {
    compose('start redis');
  }
});
