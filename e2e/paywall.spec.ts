import { expect, test } from '@playwright/test';

/**
 * Acesso pago: só faz sentido no site construído com PUBLIC_PAYWALL=1
 * (`PUBLIC_PAYWALL=1 npm run build`, depois `npm run test:e2e`). A API é simulada aqui.
 */
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
test.skip(env.PUBLIC_PAYWALL !== '1', 'só no build com acesso pago');

// o app só abre com conta: os dois casos estão logados, com e sem a compra
const me = (access: boolean) => ({ email: 'aluno@example.com', access, payments: true });

test('sem acesso: o passo pago mostra o pedido de compra e o conteúdo não é baixado', async ({ page }) => {
  const paid: string[] = [];
  page.on('request', (r) => r.url().includes('/conteudo/') && paid.push(r.url()));
  await page.route('**/api/me', (r) => r.fulfill({ json: me(false) }));
  await page.goto('/licoes/cache#passo-3');
  await expect(page.getByText('fazem parte do curso completo')).toBeVisible();
  expect(paid).toEqual([]);
});

test('com acesso: o passo pago é carregado sob demanda e roda', async ({ page }) => {
  await page.route('**/api/me', (r) => r.fulfill({ json: me(true) }));
  await page.goto('/licoes/cache#passo-4');
  await expect(page.getByRole('heading', { name: 'Alivie o banco' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Mostrar uma solução')).toBeVisible();
  await expect(page.getByText('fazem parte do curso completo')).toHaveCount(0);
});

test('o bundle público não leva o texto dos passos pagos', async ({ page }) => {
  await page.route('**/api/me', (r) => r.fulfill({ json: me(false) }));
  await page.goto('/licoes/cache');
  await page.waitForLoadState('networkidle');
  // todo JavaScript baixado pela página (inclui os pedaços importados pelos módulos)
  const scripts = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .filter((n) => n.endsWith('.js') && !n.includes('/conteudo/')),
  );
  expect(scripts.length).toBeGreaterThan(1);
  for (const src of scripts) {
    const body = await (await page.request.get(src)).text();
    expect(body, src).not.toContain('O cache estava absorvendo');
  }
});

// "Curso completo" é oferta de compra: some da barra lateral para quem já comprou, em qualquer página do app
for (const path of ['/conta', '/progresso', '/lab', '/app']) {
  test(`com acesso: ${path} não oferece o curso completo`, async ({ page }) => {
    await page.route('**/api/me', (r) => r.fulfill({ json: me(true) }));
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-access', '1');
    await expect(page.locator('.sidenav__buy')).toBeHidden();
  });
}

test('sem acesso: a barra lateral oferece o curso completo', async ({ page }) => {
  await page.route('**/api/me', (r) => r.fulfill({ json: me(false) }));
  await page.goto('/conta');
  await expect(page.locator('.sidenav__buy')).toBeVisible();
});
