import { expect, test } from '@playwright/test';

/**
 * Cadastro para ver a lição inteira (ADR 0020): só faz sentido no site construído com PUBLIC_PAYWALL=1
 * (`PUBLIC_PAYWALL=1 npm run build`, depois `npm run test:e2e`). A API é simulada aqui.
 */
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
test.skip(env.PUBLIC_PAYWALL !== '1', 'só no build com o cadastro ligado');

// os dois casos estão logados: sem perfil completo (sem acesso) e com perfil completo
const me = (access: boolean) => ({ email: 'aluno@example.com', access, profileComplete: access, emailVerified: true, payments: true });

test('sem perfil: o passo fechado pede para completar o perfil e o conteúdo não é baixado', async ({ page }) => {
  const paid: string[] = [];
  page.on('request', (r) => r.url().includes('/conteudo/') && paid.push(r.url()));
  await page.route('**/api/me', (r) => r.fulfill({ json: me(false) }));
  await page.goto('/licoes/cache#passo-3');
  await expect(page.getByText('Completar o perfil')).toBeVisible();
  expect(paid).toEqual([]);
});

test('com perfil: o passo fechado é carregado sob demanda e roda', async ({ page }) => {
  await page.route('**/api/me', (r) => r.fulfill({ json: me(true) }));
  await page.goto('/licoes/cache#passo-4');
  await expect(page.getByRole('heading', { name: 'Alivie o banco' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Mostrar uma solução')).toBeVisible();
  await expect(page.getByText('Completar o perfil')).toHaveCount(0);
});

test('o bundle público não leva o texto dos passos fechados', async ({ page }) => {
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

// "Apoie o projeto" fica na barra lateral para todo mundo, com ou sem perfil (o curso é livre)
for (const access of [true, false]) {
  test(`${access ? 'com' : 'sem'} perfil: a barra lateral mostra o apoio`, async ({ page }) => {
    await page.route('**/api/me', (r) => r.fulfill({ json: me(access) }));
    await page.goto('/conta');
    await expect(page.locator('.sidenav__buy')).toBeVisible();
  });
}
