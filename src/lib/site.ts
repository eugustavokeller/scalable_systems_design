/**
 * Dados públicos do negócio, definidos no build (variáveis PUBLIC_* no .env da VPS, passadas ao
 * Dockerfile). No build com acesso pago (PUBLIC_PAYWALL=1), astro.config.mjs recusa construir sem o
 * preço, o e-mail de suporte e quem vende: a página de compra e as políticas dependem deles.
 */
const env = import.meta.env;
const v = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null);

/** E-mail de suporte: aparece no rodapé, nas políticas e no e-mail de compra. */
export const SUPPORT_EMAIL = v(env.PUBLIC_SUPPORT_EMAIL) ?? 'contato@example.com';
/** Quem vende (pessoa ou empresa) e o CPF/CNPJ: o Decreto 7.962/2013 pede os dois visíveis no site. */
export const SELLER_NAME = v(env.PUBLIC_SELLER_NAME) ?? 'Sistemas que Escalam';
export const SELLER_DOC = v(env.PUBLIC_SELLER_DOC);

/** Autor do curso (seção "Quem fez" da home). Troque o texto em AUTHOR_BIO pela sua apresentação. */
export const AUTHOR_NAME = v(env.PUBLIC_AUTHOR_NAME) ?? 'Gustavo Keller';
export const AUTHOR_BIO =
  v(env.PUBLIC_AUTHOR_BIO) ??
  'Escreveu o motor de simulação deste curso e cada uma das lições, para ensinar system design do jeito que ele gostaria de ter aprendido: mexendo e vendo quebrar.';
export const AUTHOR_URL = v(env.PUBLIC_AUTHOR_URL);
/** Apresentação do autor em inglês (PUBLIC_AUTHOR_BIO_EN); a padrão, traduzida, se não houver. */
const AUTHOR_BIO_EN =
  v(env.PUBLIC_AUTHOR_BIO_EN) ??
  (v(env.PUBLIC_AUTHOR_BIO)
    ? null
    : 'Wrote this course’s simulation engine and every lesson, to teach system design the way it is best learned: by tinkering and watching things break.');
export const authorBio = (lang: 'pt' | 'en') => (lang === 'en' ? (AUTHOR_BIO_EN ?? AUTHOR_BIO) : AUTHOR_BIO);

/** Data da última revisão das políticas (termos, privacidade, reembolso). */
export const POLICIES_UPDATED = '20 de novembro de 2026';
export const POLICIES_UPDATED_EN = 'November 21, 2026';

/** Dias para desistir da compra com reembolso integral (o CDC, art. 49, garante pelo menos 7). */
export const REFUND_DAYS = 7;

/**
 * Analytics sem cookie (Plausible ou Umami), opcional. PUBLIC_ANALYTICS_SRC é a URL do script;
 * PUBLIC_ANALYTICS_SITE é o domínio (Plausible: data-domain) ou o id do site (Umami: data-website-id).
 */
export const ANALYTICS_SRC = v(env.PUBLIC_ANALYTICS_SRC);
export const ANALYTICS_SITE = v(env.PUBLIC_ANALYTICS_SITE);
