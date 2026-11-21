import type { Lang } from '@/i18n';
import en from './glossary/en.json';

/**
 * Glossário. Cada lição pode ter seu próprio arquivo em ./glossary/<slug>.ts
 * exportando `terms`. Chaves sempre em minúsculas; use [[termo]] no texto.
 *
 * Inglês (ADR 0017): ./glossary/en.json leva cada termo em português ao par [termo, definição] em
 * inglês. O texto em inglês das lições usa [[termo em inglês]].
 */
const modules = import.meta.glob<{ terms: Record<string, string> }>('./glossary/*.ts', { eager: true });

export const GLOSSARY: Record<string, string> = Object.assign({}, ...Object.values(modules).map((m) => m.terms));

/** Termo em português → [termo, definição] em inglês. */
export const GLOSSARY_EN_PAIRS = en as unknown as Record<string, [string, string]>;

const GLOSSARY_EN: Record<string, string> = Object.fromEntries(Object.values(GLOSSARY_EN_PAIRS).map(([t, d]) => [t.toLowerCase(), d]));

export const glossaryIn = (lang: Lang): Record<string, string> => (lang === 'en' ? GLOSSARY_EN : GLOSSARY);
