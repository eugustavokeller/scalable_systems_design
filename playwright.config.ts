import { defineConfig } from '@playwright/test';

/** Variáveis de ambiente sem depender dos tipos do Node (o projeto não os instala). */
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/**
 * Testes de navegador (roteiro 2, item 9): o site construído (`astro build` + `astro preview`),
 * em Chromium. `PW_CHROMIUM_PATH` aponta para um Chromium já instalado, quando a versão baixada
 * pelo Playwright não estiver disponível.
 */
export default defineConfig({
  testDir: 'e2e',
  // e2e/plataforma roda contra o Docker, com outra configuração (playwright.plataforma.config.ts)
  testIgnore: 'plataforma/**',
  timeout: 60_000,
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4399',
    trace: 'off',
    launchOptions: env.PW_CHROMIUM_PATH ? { executablePath: env.PW_CHROMIUM_PATH } : {},
  },
  webServer: {
    command: 'npm run build && npx astro preview --port 4399',
    url: 'http://localhost:4399',
    reuseExistingServer: !env.CI,
    timeout: 180_000,
  },
});
