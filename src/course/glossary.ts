/**
 * Glossário. Cada lição pode ter seu próprio arquivo em ./glossary/<slug>.ts
 * exportando `terms`. Chaves sempre em minúsculas; use [[termo]] no texto.
 */
const modules = import.meta.glob<{ terms: Record<string, string> }>('./glossary/*.ts', { eager: true });

export const GLOSSARY: Record<string, string> = Object.assign({}, ...Object.values(modules).map((m) => m.terms));
