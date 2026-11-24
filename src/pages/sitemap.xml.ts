import type { APIRoute } from 'astro';
import { PAYWALL } from '@/lib/paywall';
import { HTML_LANG, LANGS, X_DEFAULT, path, type RouteKey } from '@/i18n';

/**
 * Só o site público. O app (lições, Laboratório, glossário, painel) exige conta: o buscador não entra
 * e as páginas dele levam noindex. A landing lista o programa inteiro, que é o que pode ser indexado.
 * Cada página aparece em cada idioma, com as versões dos outros idiomas (hreflang).
 */
const PAGES: RouteKey[] = ['home', 'interview', 'challenge', ...(PAYWALL ? (['buy'] as RouteKey[]) : []), 'terms', 'privacy', 'refund'];

export const GET: APIRoute = ({ site }) => {
  const base = site!.href.replace(/\/$/, '');
  const urls = PAGES.flatMap((p) => {
    const alt = [
      ...LANGS.map((l) => `    <xhtml:link rel="alternate" hreflang="${HTML_LANG[l]}" href="${base}${path(l, p)}"/>`),
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${base}${path(X_DEFAULT, p)}"/>`,
    ].join('\n');
    return LANGS.map((l) => `  <url>\n    <loc>${base}${path(l, p)}</loc>\n${alt}\n  </url>`);
  }).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
