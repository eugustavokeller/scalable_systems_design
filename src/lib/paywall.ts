import type { ChapterId } from '@/course/types';

/**
 * Regras do acesso pago. Ligado só quando o build tem PUBLIC_PAYWALL=1 (o Dockerfile liga);
 * em `npm run dev` tudo fica aberto para quem escreve conteúdo.
 */
export const PAYWALL = import.meta.env.PUBLIC_PAYWALL === '1';

/** Capítulos inteiros grátis. */
export const FREE_CHAPTERS: ChapterId[] = ['fundamentos'];

/** Nas outras lições, quantos passos dá para ver antes do pedido de pagamento. */
export const PREVIEW_STEPS = 2;

/** Preço exibido na página de compra (o valor cobrado de verdade é o do Stripe). */
export const PRICE_LABEL = (import.meta.env.PUBLIC_PRICE_LABEL as string | undefined) || null;

export const isFreeLesson = (chapter: ChapterId) => FREE_CHAPTERS.includes(chapter);

/** O passo `index` (o quiz é index = total de passos) está bloqueado para quem não comprou? */
export const stepLocked = (o: { paywall: boolean; access: boolean; chapter: ChapterId; index: number }) =>
  o.paywall && !o.access && !isFreeLesson(o.chapter) && o.index >= PREVIEW_STEPS;
