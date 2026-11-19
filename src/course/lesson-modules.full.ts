import type { Lesson } from './types';

/** Lições completas: desenvolvimento, testes e builds sem acesso pago. */
export const modules = import.meta.glob<{ lesson: Lesson }>('./lessons/*.ts', { eager: true });
