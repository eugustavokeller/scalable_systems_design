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

/**
 * Plano para times (ADR 0019): preço POR ASSENTO exibido (PUBLIC_TEAM_SEAT_LABEL, em reais, e
 * PUBLIC_TEAM_SEAT_LABEL_EN, em dólares). O cobrado é o STRIPE_TEAM_PRICE_ID(_EN). Sem o rótulo, a
 * seção de times não aparece. O total da tela sai do número no rótulo ("US$ 29" → 29 × assentos).
 */
const TEAM_LABEL = (import.meta.env.PUBLIC_TEAM_SEAT_LABEL as string | undefined) || null;
const TEAM_LABEL_EN = (import.meta.env.PUBLIC_TEAM_SEAT_LABEL_EN as string | undefined) || null;
export const TEAM_MIN_SEATS = 3;
export const TEAM_MAX_SEATS = 200;
export function teamSeat(lang: 'pt' | 'en') {
  const label = lang === 'en' ? (TEAM_LABEL_EN ?? TEAM_LABEL) : TEAM_LABEL;
  return label ? seatPricing(label, lang) : null;
}
/** Rótulo do assento e o total para N assentos, no formato do próprio rótulo. */
export function seatPricing(label: string, lang: 'pt' | 'en'): { label: string; total: (seats: number) => string } {
  const m = /^(.*?)(\d[\d.,]*)\s*$/.exec(label.trim());
  // "R$ 149" ou "R$ 149,90" (vírgula decimal) e "US$ 29" ou "US$ 1,290.50" (vírgula de milhar)
  const raw = m?.[2] ?? '';
  const decimalComma = /,\d{1,2}$/.test(raw) || /\.\d{3}$/.test(raw);
  const value = decimalComma ? Number(raw.replace(/\./g, '').replace(',', '.')) : Number(raw.replace(/,/g, ''));
  return {
    label,
    total: (seats) =>
      m && Number.isFinite(value)
        ? `${m[1]}${(value * seats).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { minimumFractionDigits: Number.isInteger(value * seats) ? 0 : 2, maximumFractionDigits: 2 })}`
        : `${seats} × ${label}`,
  };
}
