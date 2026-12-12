/**
 * Cadastro para ver as lições inteiras (ADR 0020). Ligado só quando o build tem PUBLIC_PAYWALL=1 (o
 * Dockerfile liga); em `npm run dev` tudo fica aberto para quem escreve conteúdo. O curso é livre:
 * "acesso" é ter conta com e-mail provado e perfil completo, nunca pagamento.
 */
export const PAYWALL = import.meta.env.PUBLIC_PAYWALL === '1';

/**
 * Lições inteiras sem conta: só a primeira, como amostra do formato (simulação, desafio e quiz).
 * Todo o resto mostra a prévia abaixo, aberta ao Google. A lição completa (/conteudo/*) sai com conta e perfil.
 */
export const FREE_LESSONS: string[] = ['latencia-e-vazao'];

/** Nas outras lições, quantos passos dá para ver antes de pedir a conta. */
export const PREVIEW_STEPS = 2;

export const isFreeLesson = (slug: string) => FREE_LESSONS.includes(slug);

/** O passo `index` (o quiz é index = total de passos) está bloqueado para quem não tem conta com perfil? */
export const stepLocked = (o: { paywall: boolean; access: boolean; slug: string; index: number }) =>
  o.paywall && !o.access && !isFreeLesson(o.slug) && o.index >= PREVIEW_STEPS;
