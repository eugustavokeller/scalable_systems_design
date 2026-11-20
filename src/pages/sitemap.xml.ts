import type { APIRoute } from 'astro';
import { LESSONS } from '@/course/curriculum';

/** Sitemap gerado no build a partir do currículo: lição nova entra sozinha. */
const PAGES = ['/', '/lab', '/glossario', '/progresso', '/assinar', '/termos', '/privacidade', '/reembolso', ...LESSONS.map((l) => `/licoes/${l.slug}`)];

export const GET: APIRoute = ({ site }) => {
  const base = site!.href.replace(/\/$/, '');
  const urls = PAGES.map((p) => `  <url><loc>${base}${p}</loc></url>`).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
