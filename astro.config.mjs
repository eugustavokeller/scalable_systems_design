import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

/**
 * Endereço público do site. Usado no link canônico, nas tags Open Graph, no sitemap e no robots.txt.
 * Defina `SITE_URL` no provedor de hospedagem (ex.: https://sistemasqueescalam.com.br).
 */
const site = process.env.SITE_URL || 'https://example.com';

export default defineConfig({
  site,
  integrations: [react()],
  trailingSlash: 'ignore',
});
