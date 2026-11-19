import { defineConfig } from '@playwright/test';

/**
 * Ponta a ponta da plataforma contra o ambiente Docker (compose.dev.yml + deploy/compose.e2e.yml):
 * Caddy, API, Postgres, Redis e Mailpit de verdade. Rode com `npm run test:plataforma`.
 * Em série: os testes mexem em contadores e containers compartilhados.
 */
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

export default defineConfig({
  testDir: 'e2e/plataforma',
  timeout: 90_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: env.PLATAFORMA_URL ?? 'http://localhost:8080',
    trace: 'off',
    launchOptions: env.PW_CHROMIUM_PATH ? { executablePath: env.PW_CHROMIUM_PATH } : {},
  },
});
