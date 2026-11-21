/**
 * Regras do acesso pago. Ligado só quando o build tem PUBLIC_PAYWALL=1 (o Dockerfile liga);
 * em `npm run dev` tudo fica aberto para quem escreve conteúdo.
 */
export const PAYWALL = import.meta.env.PUBLIC_PAYWALL === '1';

/**
 * Lições inteiras grátis: só a primeira, como amostra do formato (simulação, desafio e quiz).
 * Todo o resto mostra a prévia abaixo. O servidor só entrega a lição completa (/conteudo/*) a quem tem acesso.
 */
export const FREE_LESSONS: string[] = ['latencia-e-vazao'];

/** Nas outras lições, quantos passos dá para ver antes do pedido de pagamento. */
export const PREVIEW_STEPS = 1;

/** Preço exibido na página de compra (o valor cobrado de verdade é o do Stripe). */
export const PRICE_LABEL = (import.meta.env.PUBLIC_PRICE_LABEL as string | undefined) || null;

/**
 * Preço exibido em cada idioma. O inglês mostra PUBLIC_PRICE_LABEL_EN (ex.: "US$ 49", o preço do
 * STRIPE_PRICE_ID_EN); sem ele, o mesmo preço do português (o checkout cobra o preço em reais).
 */
const PRICE_LABEL_EN = (import.meta.env.PUBLIC_PRICE_LABEL_EN as string | undefined) || null;
export const priceLabel = (lang: 'pt' | 'en') => (lang === 'en' ? (PRICE_LABEL_EN ?? PRICE_LABEL) : PRICE_LABEL);

export const isFreeLesson = (slug: string) => FREE_LESSONS.includes(slug);

/** O passo `index` (o quiz é index = total de passos) está bloqueado para quem não comprou? */
export const stepLocked = (o: { paywall: boolean; access: boolean; slug: string; index: number }) =>
  o.paywall && !o.access && !isFreeLesson(o.slug) && o.index >= PREVIEW_STEPS;
