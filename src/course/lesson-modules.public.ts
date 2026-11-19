import type { Lesson } from './types';

/**
 * Lições do site público com acesso pago (PUBLIC_PAYWALL=1): geradas por scripts/split-lessons.mjs.
 * Nas pagas, os passos depois da prévia são stubs só com título; a lição completa é carregada sob
 * demanda de /conteudo/<slug>.js, que só quem tem acesso consegue baixar.
 */
export const modules = import.meta.glob<{ lesson: Lesson }>('./generated/*.ts', { eager: true });
