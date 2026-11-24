#!/usr/bin/env node
/**
 * Imagens de compartilhamento (og:image, 1200×630, JPEG) da home e de cada lição, em public/og/.
 * Lê títulos e resumos do site construído (dist/), então rode depois de `npm run build`:
 *
 *   npm run build && node scripts/og-images.mjs
 *
 * Só as páginas de aquisição (desafio da semana, uma por missão, e a trilha de entrevista), sem build:
 *
 *   node scripts/og-images.mjs --aquisicao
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
const ACQ = process.argv.includes('--aquisicao');
if (!ACQ && !existsSync(join(dist, 'index.html'))) throw new Error('og-images: rode `npm run build` antes.');
mkdirSync(out, { recursive: true });

const hues = Object.fromEntries([...readFileSync(join(root, 'src/styles/tokens.css'), 'utf8').matchAll(/--(hue-[a-z]+):\s*(#[0-9a-f]+)/g)].map((m) => [m[1], m[2]]));
const decode = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const meta = (html, prop) => decode(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`).exec(html)?.[1] ?? '');
// identidade visual (tokens.css, tema escuro) e as fontes do site embutidas: a página é montada em about:blank
const LIME = '#c5f36a';
const font = (pkg, file) => `url(data:font/woff2;base64,${readFileSync(join(root, 'node_modules', pkg, 'files', file)).toString('base64')}) format('woff2')`;
const FONTS = `
  @font-face { font-family: Manrope; font-weight: 200 800; src: ${font('@fontsource-variable/manrope', 'manrope-latin-wght-normal.woff2')}; }
  @font-face { font-family: 'DM Sans'; font-weight: 100 1000; src: ${font('@fontsource-variable/dm-sans', 'dm-sans-latin-wght-normal.woff2')}; }
  @font-face { font-family: 'DM Mono'; font-weight: 500; src: ${font('@fontsource/dm-mono', 'dm-mono-latin-500-normal.woff2')}; }`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const pages = [
  {
    file: 'home',
    color: LIME,
    kicker: 'Curso interativo de system design',
    title: 'Não leia sobre escala. Quebre um sistema e veja o que acontece.',
    text: 'Cada lição é uma simulação ao vivo: filas, réplicas, cache e falhas reagindo aos seus parâmetros.',
  },
];
// páginas de aquisição (ADR 0018): títulos das missões vêm da API (server/challenges.ts, conferidos por teste)
const { CHALLENGE_TITLES } = await import('../server/challenges.ts');
const EN = { brand: 'Break the Systems', pill: '● live simulation' };
const acq = [
  { file: 'desafio', color: LIME, kicker: 'Desafio da semana', title: 'Cumpra as metas. Gaste menos.', text: 'Uma missão de arquitetura por semana, numa simulação ao vivo. Quanto custa a sua solução?' },
  { file: 'challenge-en', color: LIME, kicker: 'Weekly challenge', title: 'Meet the goals. Spend less.', text: 'One architecture mission per week, in a live simulation. What does your solution cost?', ...EN },
  {
    file: 'entrevista',
    color: hues['hue-violet'] ?? LIME,
    kicker: 'Trilha de entrevista',
    title: 'Entrevista de system design em 2 semanas',
    text: '56 lições com simulação ao vivo, 10 missões de arquitetura e uma pergunta de entrevista por dia.',
  },
  {
    file: 'interview-en',
    color: hues['hue-violet'] ?? LIME,
    kicker: 'Interview track',
    title: 'System design interview in 2 weeks',
    text: '56 lessons with live simulations, 10 architecture missions and one interview question per day.',
    ...EN,
  },
  ...Object.entries(CHALLENGE_TITLES).flatMap(([id, t]) => [
    { file: `desafio-${id}`, color: LIME, kicker: 'Desafio da semana', title: t.pt, text: 'Cumpri as metas desta missão numa simulação ao vivo. Consegue gastar menos que eu?' },
    { file: `challenge-${id}`, color: LIME, kicker: 'Weekly challenge', title: t.en, text: 'I met this mission’s goals in a live simulation. Can you spend less than me?', ...EN },
  ]),
];
if (ACQ) pages.length = 0;
pages.push(...acq);
for (const slug of ACQ ? [] : readdirSync(join(dist, 'licoes'))) {
  const f = join(dist, 'licoes', slug, 'index.html');
  if (!existsSync(f)) continue;
  const html = readFileSync(f, 'utf8');
  const num = /Lição (\d+) de/.exec(html)?.[1] ?? '';
  const chapter = decode(/href="\/#cap-[a-z-]+">(\d\d · [^<]+)<\/a>/.exec(html)?.[1] ?? '');
  const hue = /--chapter:var\(--(hue-[a-z]+)\)/.exec(html)?.[1];
  pages.push({
    file: slug,
    color: hues[hue] ?? hues['hue-blue'],
    kicker: `Lição ${num} · ${chapter.replace(/^\d\d · /, '')}`,
    title: meta(html, 'og:title').replace(/ · Sistemas que Escalam$/, ''),
    text: meta(html, 'og:description'),
  });
}

const page = (p) => `<!doctype html><html><head><meta charset="utf-8"><style>${FONTS}
  body { margin: 0; width: 1200px; height: 630px; background: #101110; color: #f0f1eb; font-family: 'DM Sans', Arial, sans-serif; }
  .wrap { position: relative; overflow: hidden; box-sizing: border-box; height: 100%; padding: 72px 80px; display: flex; flex-direction: column;
    background: radial-gradient(900px 520px at 100% 0%, ${p.color}22, transparent 70%), linear-gradient(120deg, #181c17, #101110 60%); }
  .wrap::after { content: ''; position: absolute; width: 520px; height: 520px; right: -150px; top: -190px; border-radius: 50%;
    border: 1px solid #3a4530; box-shadow: 0 0 0 60px #c5f36a08, 0 0 0 130px #c5f36a05; }
  .kicker { font: 500 24px/1 'DM Mono', Menlo, monospace; color: ${p.color}; letter-spacing: .08em; text-transform: uppercase; }
  h1 { margin: 30px 0 0; font-family: Manrope, sans-serif; font-size: ${p.title.length > 40 ? 66 : 88}px; line-height: 1.02; letter-spacing: -.045em; font-weight: 780; max-width: 1000px; }
  p { margin: 28px 0 0; font-size: 29px; line-height: 1.45; color: #b4b9ae; max-width: 960px; }
  .foot { margin-top: auto; display: flex; align-items: center; gap: 16px; font: 800 27px Manrope, sans-serif; letter-spacing: -.03em; }
  .foot small { display: block; margin-top: 4px; font: 500 14px 'DM Mono', monospace; letter-spacing: .14em; color: #868c83; }
  .mark { width: 50px; height: 50px; border-radius: 13px; background: #c5f36a; display: grid; place-items: center; color: #151712; }
  .pill { margin-left: auto; padding: 10px 16px; border-radius: 99px; border: 1px solid #3a4530; background: #1b2018; color: #c5f36a; font: 500 18px 'DM Mono', monospace; }
</style></head><body><div class="wrap">
  <div class="kicker">${esc(p.kicker)}</div>
  <h1>${esc(p.title)}</h1>
  <p>${esc(p.text)}</p>
  <div class="foot">
    <span class="mark"><svg width="28" height="28" viewBox="0 0 32 32"><circle cx="8" cy="16" r="3.6" fill="currentColor"/><circle cx="24" cy="8" r="3.6" fill="currentColor"/><circle cx="24" cy="24" r="3.6" fill="currentColor"/><path d="M11 14.5l9.5-5M11 17.5l9.5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></span>
    <span>${esc(p.brand ?? 'Sistemas que Escalam')}<small>SYSTEM DESIGN</small></span>
    <span class="pill">${esc(p.pill ?? '● simulação ao vivo')}</span>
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
