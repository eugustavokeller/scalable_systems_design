import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

// build com acesso pago (produção): sem preço, contato e quem vende, a página de compra e as
// políticas sairiam incompletas. Melhor o build falhar do que vender sem preço (src/lib/site.ts).
const env = { ...loadEnv(process.env.NODE_ENV ?? 'production', process.cwd(), 'PUBLIC_'), ...process.env };
if (env.PUBLIC_PAYWALL === '1') {
  const missing = ['PUBLIC_SUPPORT_EMAIL', 'PUBLIC_SELLER_NAME', 'PUBLIC_SELLER_DOC'].filter((k) => !env[k]?.trim());
  if (missing.length) throw new Error(`Build com PUBLIC_PAYWALL=1 precisa de ${missing.join(', ')} (veja deploy/env.example).`);
}

/**
 * Endereço público do site. Usado no link canônico, nas tags Open Graph, no sitemap e no robots.txt.
 * Defina `SITE_URL` no provedor de hospedagem (ex.: https://breakthesystems.com).
 */
const site = process.env.SITE_URL || 'https://breakthesystems.com';

export default defineConfig({
  site,
  integrations: [react()],
  trailingSlash: 'ignore',
  // CSP com hash de cada script inline (meta no HTML): script injetado não roda. O style-src que o
  // Astro gera sai no pós-build (scripts/csp-meta.mjs), porque as páginas usam style="--chapter:..."
  // e hash de <style> desligaria o 'unsafe-inline'. O resto da política vem do Caddy (deploy/site.caddy).
  experimental: {
    csp: {
      scriptDirective: {
        resources: [
          "'self'",
          ...(env.PUBLIC_ANALYTICS_SRC ? [new URL(env.PUBLIC_ANALYTICS_SRC).origin] : []),
          // anti-robô do login (ADR 0020): o script do Turnstile vem do Cloudflare
          ...(env.PUBLIC_TURNSTILE_SITEKEY ? ['https://challenges.cloudflare.com'] : []),
        ],
      },
    },
  },
  // em desenvolvimento, `npm run api` sobe a API em :8787 e o Astro repassa /api para ela
  vite: {
    server: { proxy: { '/api': 'http://localhost:8787', '^/(en/)?r/': 'http://localhost:8787' } },
    // `astro preview` do build com acesso pago também fala com a API local (teste do bloqueio sem Caddy)
    preview: { proxy: { '/api': 'http://localhost:8787' } },
    // acesso pago: o site público só leva a prévia das lições pagas (scripts/split-lessons.mjs)
    resolve: {
      alias: {
        '@lesson-modules': fileURLToPath(
          new URL(process.env.PUBLIC_PAYWALL === '1' ? './src/course/lesson-modules.public.ts' : './src/course/lesson-modules.full.ts', import.meta.url),
        ),
      },
    },
  },
});
