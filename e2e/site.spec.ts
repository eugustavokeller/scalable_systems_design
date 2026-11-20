import { expect, test, type Page } from '@playwright/test';

// o site de verdade tem a API em /api; no preview estático ela não existe e o 404 sujaria o console
test.beforeEach(async ({ page }) => {
  await page.route('**/api/me', (r) => r.fulfill({ json: { email: null, access: false, payments: false } }));
});

/** Junta os erros de console e de página para cada teste. */
function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('home lista as lições e o mapa do curso', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Mapa do curso' })).toBeVisible();
  expect(await page.locator('a.lesson-card').count()).toBeGreaterThan(15);
  expect(errors).toEqual([]);
});

test('toda lição abre, simula e não tem erro no console', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/');
  const slugs = await page.locator('a.lesson-card').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
  for (const href of slugs) {
    const errors = trackErrors(page);
    await page.goto(href);
    await expect(page.locator('h1')).toBeVisible();
    // o relógio da simulação anda
    const clock = page.locator('.stage__clock');
    await expect(clock).toBeVisible();
    const t0 = await clock.textContent();
    await expect(clock).not.toHaveText(t0 ?? '', { timeout: 5000 });
    expect(errors, href).toEqual([]);
    page.removeAllListeners('console');
    page.removeAllListeners('pageerror');
  }
});

test('um desafio se resolve com a solução mostrada', async ({ page }) => {
  // no build com acesso pago este passo é do curso completo (o paywall.spec cobre esse caso)
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  test.skip(env.PUBLIC_PAYWALL === '1', 'passo pago no build com acesso pago');
  await page.goto('/licoes/cache#passo-4');
  await page.getByRole('button', { name: 'Mostrar uma solução' }).click();
  await page.getByRole('radio', { name: '1,5×' }).click();
  await expect(page.getByText('Desafio cumprido')).toBeVisible({ timeout: 40_000 });
});

test('laboratório: missão cumprida com a solução de referência', async ({ page }) => {
  await page.goto('/lab');
  await page.getByRole('radio', { name: 'Missões' }).click();
  await page.getByRole('button', { name: /O banco no limite/ }).click();
  await page.getByRole('button', { name: 'Ver uma solução' }).click();
  await page.getByRole('button', { name: 'Pular 10 s' }).click();
  await expect(page.getByText(/Missão cumprida/)).toBeVisible({ timeout: 30_000 });
});

test('laboratório: montar e compartilhar por link', async ({ page }) => {
  await page.goto('/lab');
  await page.getByRole('button', { name: 'Montar a partir deste' }).click();
  await page.getByRole('button', { name: '+ Cache' }).click();
  await expect(page.getByText('Cache 1 não encaminha para ninguém: tudo vira erro.')).toBeVisible();
  await page.getByRole('button', { name: 'Copiar link' }).click();
  await expect(page).toHaveURL(/#t=/);
  await page.reload();
  await expect(page.getByText('Topologia aberta a partir de um link.')).toBeVisible();
});

test('glossário mostra termos e a folha de consulta', async ({ page }) => {
  await page.goto('/glossario');
  await expect(page.getByRole('heading', { name: 'Folha de consulta', exact: true })).toBeVisible();
  await expect(page.getByText('R + W > N', { exact: true })).toBeVisible();
});
