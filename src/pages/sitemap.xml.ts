import type { APIRoute } from 'astro';
import { PAYWALL } from '@/lib/paywall';

/**
 * Só o site público. O app (lições, Laboratório, glossário, painel) exige conta: o buscador não entra
 * e as páginas dele levam noindex. A landing lista o programa inteiro, que é o que pode ser indexado.
 */
const PAGES = ['/', ...(PAYWALL ? ['/assinar'] : []), '/termos', '/privacidade', '/reembolso'];

export const GET: APIRoute = ({ site }) => {
  const base = site!.href.replace(/\/$/, '');
  const urls = PAGES.map((p) => `  <url><loc>${base}${p}</loc></url>`).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
