#!/usr/bin/env node
/**
 * Imagens de compartilhamento (og:image, 1200×630, JPEG) da home e de cada lição, em public/og/.
 * Lê títulos e resumos do site construído (dist/), então rode depois de `npm run build`:
 *
 *   npm run build && node scripts/og-images.mjs
 *
 * Usa o Chromium do Playwright (PW_CHROMIUM_PATH, se o baixado não servir). As imagens são commitadas:
 * o build do Docker não precisa de navegador. Rode de novo quando entrar ou mudar uma lição.
 */
import { readFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const out = join(root, 'public/og');
if (!existsSync(join(dist, 'index.html'))) throw new Error('og-images: rode `npm run build` antes.');
mkdirSync(out, { recursive: true });

const hues = Object.fromEntries([...readFileSync(join(root, 'src/styles/tokens.css'), 'utf8').matchAll(/--(hue-[a-z]+):\s*(#[0-9a-f]+)/g)].map((m) => [m[1], m[2]]));
const decode = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const meta = (html, prop) => decode(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`).exec(html)?.[1] ?? '');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const pages = [
  {
    file: 'home',
    color: hues['hue-blue'],
    kicker: 'Curso interativo de system design',
    title: 'Não leia sobre escala. Quebre um sistema e veja o que acontece.',
    text: 'Cada lição é uma simulação ao vivo: filas, réplicas, cache e falhas reagindo aos seus parâmetros.',
  },
];
for (const slug of readdirSync(join(dist, 'licoes'))) {
  const f = join(dist, 'licoes', slug, 'index.html');
  if (!existsSync(f)) continue;
  const html = readFileSync(f, 'utf8');
  const num = /lesson-head__num">(\d+)</.exec(html)?.[1] ?? '';
  const chapter = decode(/<span>(\d\d · [^<]+)<\/span>/.exec(html)?.[1] ?? '');
  const hue = /--chapter:var\(--(hue-[a-z]+)\)/.exec(html)?.[1];
  pages.push({
    file: slug,
    color: hues[hue] ?? hues['hue-blue'],
    kicker: `Lição ${num} · ${chapter.replace(/^\d\d · /, '')}`,
    title: meta(html, 'og:title').replace(/ · Sistemas que Escalam$/, ''),
    text: meta(html, 'og:description'),
  });
}

const page = (p) => `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; width: 1200px; height: 630px; background: #0a0c10; color: #e8ebf1; font-family: Inter, 'Helvetica Neue', Arial, sans-serif; }
  .wrap { box-sizing: border-box; height: 100%; padding: 72px 80px; display: flex; flex-direction: column;
    background: radial-gradient(900px 500px at 100% 0%, ${p.color}26, transparent 70%), linear-gradient(#0a0c10, #0d1016); }
  .kicker { font: 600 26px/1 'JetBrains Mono', Menlo, monospace; color: ${p.color}; letter-spacing: .02em; }
  h1 { margin: 28px 0 0; font-size: ${p.title.length > 40 ? 64 : 84}px; line-height: 1.04; letter-spacing: -.035em; font-weight: 700; max-width: 1000px; }
  p { margin: 28px 0 0; font-size: 30px; line-height: 1.4; color: #b4bccb; max-width: 980px; }
  .foot { margin-top: auto; display: flex; align-items: center; gap: 16px; font-size: 26px; font-weight: 650; }
  .foot em { font-style: normal; color: #7d8699; font-weight: 500; }
  .dots { margin-left: auto; display: flex; gap: 10px; } .dots i { width: 14px; height: 14px; border-radius: 50%; background: ${p.color}; opacity: .9 }
  .dots i:nth-child(2) { opacity: .55 } .dots i:nth-child(3) { opacity: .25 }
</style></head><body><div class="wrap">
  <div class="kicker">${esc(p.kicker)}</div>
  <h1>${esc(p.title)}</h1>
  <p>${esc(p.text)}</p>
  <div class="foot">
    <svg width="44" height="44" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#1b2030"/><circle cx="9" cy="16" r="3.2" fill="#7c9cff"/><circle cx="23" cy="9" r="3.2" fill="#45d483"/><circle cx="23" cy="23" r="3.2" fill="#45d483"/><path d="M12 15l8-5M12 17l8 5" stroke="#7d8699" stroke-width="1.8" stroke-linecap="round"/></svg>
    <span>Sistemas <em>que Escalam</em></span>
    <span class="dots"><i></i><i></i><i></i></span>
  </div>
</div></body></html>`;

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const p of pages) {
  await tab.setContent(page(p));
  await tab.screenshot({ path: join(out, `${p.file}.jpg`), type: 'jpeg', quality: 86 });
}
await browser.close();
console.log(`og-images: ${pages.length} imagens em public/og/`);
