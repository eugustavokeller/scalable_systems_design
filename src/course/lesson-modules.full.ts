import type { LessonText } from './localize';
import type { Lesson } from './types';

/** Lições completas: desenvolvimento, testes e builds sem acesso pago. */
export const modules = import.meta.glob<{ lesson: Lesson }>('./lessons/*.ts', { eager: true });

/** Traduções completas das lições em inglês (ADR 0017). */
export const textsEn = import.meta.glob<LessonText>('./i18n/en/*.json', { eager: true, import: 'default' });
