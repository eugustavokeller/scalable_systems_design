import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { fileURLToPath } from 'node:url';

/**
 * Endereço público do site. Usado no link canônico, nas tags Open Graph, no sitemap e no robots.txt.
 * Defina `SITE_URL` no provedor de hospedagem (ex.: https://sistemasqueescalam.com.br).
 */
const site = process.env.SITE_URL || 'https://example.com';

export default defineConfig({
  site,
  integrations: [react()],
  trailingSlash: 'ignore',
  // em desenvolvimento, `npm run api` sobe a API em :8787 e o Astro repassa /api para ela
  vite: {
    server: { proxy: { '/api': 'http://localhost:8787' } },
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
