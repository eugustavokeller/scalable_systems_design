import type { Lang } from './i18n.ts';

/**
 * Desafio da semana do lado da API (ADR 0018): a página do link compartilhado (/r/<semana>/<missão>/<custo>)
 * precisa do título de cada missão para as tags Open Graph. A API não importa src/, então os títulos e o
 * rodízio ficam aqui; server/challenges.test.ts confere que batem com src/course/missions.ts e practice.ts.
 */
export const CHALLENGE_TITLES: Record<string, Record<Lang, string>> = {
  'pico-no-orcamento': { pt: 'O pico dentro do orçamento', en: 'The peak within budget' },
  'mil-rps': { pt: 'Mil pedidos por segundo', en: 'A thousand requests per second' },
  'banco-no-limite': { pt: 'O banco no limite', en: 'The database at its limit' },
  'black-friday': { pt: 'Black Friday do zero', en: 'Black Friday from scratch' },
  'maquina-certa': { pt: 'A máquina certa', en: 'The right machine' },
  'frete-travado': { pt: 'O frete travou na Black Friday', en: 'Shipping froze on Black Friday' },
  'trabalho-pesado': { pt: 'Tire o trabalho pesado do caminho', en: 'Get the heavy work out of the way' },
  'cliente-abusivo': { pt: 'Um cliente abusivo', en: 'An abusive client' },
  'sobreviva-a-queda': { pt: 'Sobreviva a uma queda', en: 'Survive a crash' },
  'tempestade-de-retries': { pt: 'A tempestade de retries', en: 'The retry storm' },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (n: number, lang: Lang) => `US$ ${n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US')}`;

const TEXT = {
  pt: {
    brand: 'Sistemas que Escalam',
    title: (cost: string) => `Resolvi o desafio da semana com ${cost}`,
    desc: (mission: string, week: string) => `Desafio de system design ${week}: "${mission}". Cumpra as metas da simulação gastando menos. Consegue bater?`,
    kicker: (week: string) => `Desafio da semana · ${week}`,
    beat: 'Tentar bater',
    old: 'Esta semana já acabou, mas o desafio de agora está aberto.',
    challenge: '/desafio',
    og: (id: string) => `/og/desafio-${id}.jpg`,
  },
  en: {
    brand: 'Break the Systems',
    title: (cost: string) => `I solved this week’s challenge for ${cost}`,
    desc: (mission: string, week: string) => `System design challenge ${week}: "${mission}". Meet the simulation’s goals spending less. Can you beat it?`,
    kicker: (week: string) => `Weekly challenge · ${week}`,
    beat: 'Try to beat it',
    old: 'That week is over, but the current challenge is open.',
    challenge: '/en/challenge',
    og: (id: string) => `/og/challenge-${id}.jpg`,
  },
};

/** /r/2026-W48/mil-rps/840 (ou /en/r/...). null: não é um resultado válido. */
export function parseResultPath(path: string): { lang: Lang; week: string; mission: string; cost: number } | null {
  const m = /^(\/en)?\/r\/(\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3]))\/([a-z-]{3,40})\/(\d{1,6})$/.exec(path);
  if (!m || !CHALLENGE_TITLES[m[3]]) return null;
  const cost = Number(m[4]);
  if (cost <= 0) return null;
  return { lang: m[1] ? 'en' : 'pt', week: m[2], mission: m[3], cost };
}

/**
 * HTML do resultado: tags Open Graph para a prévia (o robô do LinkedIn, X ou WhatsApp não roda JS)
 * e um cartão com o botão para tentar bater. Sem script: a CSP do site não precisa de exceção.
 */
export function resultPage(o: { lang: Lang; week: string; mission: string; cost: number; baseUrl: string; current: boolean }): string {
  const t = TEXT[o.lang];
  const cost = money(o.cost, o.lang);
  const mission = CHALLENGE_TITLES[o.mission][o.lang];
  const title = esc(t.title(cost));
  const desc = esc(t.desc(mission, o.week));
  const url = `${o.baseUrl}${o.lang === 'en' ? '/en' : ''}/r/${o.week}/${o.mission}/${o.cost}`;
  const img = `${o.baseUrl}${t.og(o.mission)}`;
  const beat = `${t.challenge}${o.current ? `?m=${o.mission}&de=${o.cost}` : ''}`;
  return `<!doctype html>
<html lang="${o.lang === 'en' ? 'en' : 'pt-BR'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ${esc(t.brand)}</title>
<meta name="description" content="${desc}">
<meta name="robots" content="noindex">
<link rel="canonical" href="${esc(url)}">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(t.brand)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${desc}">
<meta name="twitter:image" content="${esc(img)}">
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #101110; color: #f0f1eb; font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 560px; margin: 24px; padding: 32px; border: 1px solid #2c3128; border-radius: 18px; background: #161915; }
  .k { color: #c5f36a; font: 500 13px/1 ui-monospace, monospace; letter-spacing: .08em; text-transform: uppercase; }
  h1 { margin: 14px 0 8px; font-size: 30px; line-height: 1.15; letter-spacing: -.02em; }
  p { color: #b4b9ae; }
  a.b { display: inline-block; margin-top: 12px; padding: 12px 18px; border-radius: 10px; background: #c5f36a; color: #151712; font-weight: 700; text-decoration: none; }
</style>
</head>
<body>
<main>
  <div class="k">${esc(t.kicker(o.week))}</div>
  <h1>${title}</h1>
  <p>${desc}</p>
  ${o.current ? '' : `<p>${esc(t.old)}</p>`}
  <a class="b" href="${esc(beat)}">${esc(t.beat)} →</a>
</main>
</body>
</html>`;
}

/** Semana ISO em UTC, igual a weekKey de src/course/practice.ts. */
export function weekKey(d = new Date()): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}
