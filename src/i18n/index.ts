/**
 * Idiomas do site (ADR 0017). O português fica na raiz, sem prefixo; os outros idiomas ganham um
 * prefixo (`/en/`) e caminhos no próprio idioma. Os slugs das lições são os mesmos em todos os
 * idiomas: são a chave do progresso, do certificado e do conteúdo pago.
 *
 * Adicionar um idioma: um dicionário em ./<lang>.ts, uma coluna em ROUTES, as páginas em
 * src/pages/<lang>/ (finas, só chamam as views) e as traduções das lições (src/course/i18n/<lang>/).
 */
import { pt, type Dict } from './pt';
import { en } from './en';

export type Lang = 'pt' | 'en';
export const LANGS: Lang[] = ['pt', 'en'];
export const DEFAULT_LANG: Lang = 'pt';

/** `<html lang>`, hreflang e Intl. */
export const HTML_LANG: Record<Lang, string> = { pt: 'pt-BR', en: 'en' };
export const OG_LOCALE: Record<Lang, string> = { pt: 'pt_BR', en: 'en_US' };
/** Idioma do hreflang `x-default`: o domínio (breakthesystems.com) é em inglês. */
export const X_DEFAULT: Lang = 'en';
/** Nome do curso em cada idioma. */
export const BRAND: Record<Lang, string> = { pt: 'Sistemas que Escalam', en: 'Break the Systems' };

const DICTS: Record<Lang, Dict> = { pt, en };
export const dict = (lang: Lang): Dict => DICTS[lang];
export type { Dict };

/** Caminho de cada página em cada idioma. */
export const ROUTES = {
  home: { pt: '/', en: '/en/' },
  signin: { pt: '/entrar', en: '/en/sign-in' },
  buy: { pt: '/apoie', en: '/en/support' },
  terms: { pt: '/termos', en: '/en/terms' },
  privacy: { pt: '/privacidade', en: '/en/privacy' },
  refund: { pt: '/reembolso', en: '/en/refund' },
  app: { pt: '/app', en: '/en/app' },
  lab: { pt: '/lab', en: '/en/lab' },
  glossary: { pt: '/glossario', en: '/en/glossary' },
  progress: { pt: '/progresso', en: '/en/progress' },
  certificate: { pt: '/certificado', en: '/en/certificate' },
  verify: { pt: '/verificar', en: '/en/verify' },
  account: { pt: '/conta', en: '/en/account' },
  /** públicas de aquisição (ADR 0018) */
  challenge: { pt: '/desafio', en: '/en/challenge' },
  interview: { pt: '/entrevista-system-design', en: '/en/system-design-interview' },
  /** prefixo das lições: /licoes/<slug> */
  lessons: { pt: '/licoes', en: '/en/lessons' },
} as const satisfies Record<string, Record<Lang, string>>;
export type RouteKey = keyof typeof ROUTES;

export const path = (lang: Lang, key: RouteKey) => ROUTES[key][lang];
export const lessonPath = (lang: Lang, slug: string) => `${ROUTES.lessons[lang]}/${slug}`;
/** Login que volta para `back` depois de entrar. */
export const signinPath = (lang: Lang, back?: string) => (back ? `${path(lang, 'signin')}?volta=${encodeURIComponent(back)}` : path(lang, 'signin'));

/** Idioma de um caminho (`/en/...` é inglês; o resto, português). */
export const langOf = (pathname: string): Lang => (pathname === '/en' || pathname.startsWith('/en/') ? 'en' : 'pt');

const strip = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/**
 * O mesmo lugar no outro idioma: `/licoes/cache` ↔ `/en/lessons/cache`, `/apoie` ↔ `/en/support`.
 * Caminho sem par (ex.: /admin) leva ao início do outro idioma.
 */
export function translatePath(pathname: string, to: Lang): string {
  const from = langOf(pathname);
  const p = strip(pathname);
  const lessons = strip(ROUTES.lessons[from]);
  if (p.startsWith(`${lessons}/`)) return `${ROUTES.lessons[to]}${p.slice(lessons.length)}`;
  for (const r of Object.values(ROUTES)) if (strip(r[from]) === p) return r[to];
  return from === to ? pathname : ROUTES.home[to];
}

/** Locale do Intl (datas, números com toLocaleString). */
export const intl = (lang: Lang) => HTML_LANG[lang];

/** Decimal no formato do idioma: 1,5 em português, 1.5 em inglês. */
export const decimal = (lang: Lang, v: number, digits: number) => {
  const s = v.toFixed(digits);
  return lang === 'pt' ? s.replace('.', ',') : s;
};

/** Número com separador de milhar do idioma. */
export const numberFmt = (lang: Lang, v: number) => v.toLocaleString(intl(lang));

/** Horas do curso a partir dos minutos: "43,5" ou "43.5". */
export const hoursOf = (lang: Lang, minutes: number) => decimal(lang, Math.round(minutes / 6) / 10, 1).replace(/[.,]0$/, '');
