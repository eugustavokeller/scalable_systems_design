// lições completas ou, no site com acesso pago, as versões com prévia (alias em astro.config.mjs)
import { modules } from '@lesson-modules';
import type { Chapter, Lesson } from './types';

export const CHAPTERS: Chapter[] = [
  { id: 'fundamentos', num: '01', title: 'Fundamentos', blurb: 'Latência, vazão, a cauda e qual recurso acaba primeiro.', hue: 'var(--hue-sand)' },
  { id: 'escala', num: '02', title: 'Escala', blurb: 'Mais máquinas, balanceamento, cache e CDN.', hue: 'var(--hue-teal)' },
  { id: 'dados', num: '03', title: 'Dados', blurb: 'Réplicas, consistência, partições e quórum.', hue: 'var(--hue-violet)' },
  { id: 'comunicacao', num: '04', title: 'Comunicação', blurb: 'Filas, idempotência e eventos.', hue: 'var(--hue-amber)' },
  { id: 'confiabilidade', num: '05', title: 'Confiabilidade', blurb: 'Limites, timeouts e falhas em cascata.', hue: 'var(--hue-rose)' },
  { id: 'ia', num: '06', title: 'Sistemas com IA', blurb: 'Servir modelos, RAG e o custo de cada token.', hue: 'var(--hue-blue)' },
  { id: 'casos', num: '07', title: 'Estudos de caso', blurb: 'Projetos de ponta a ponta que juntam tudo.', hue: 'var(--hue-green)' },
];

/** Ordem do curso. Adicionar uma lição = criar o arquivo + colocar o slug aqui. */
export const ORDER = [
  'latencia-e-vazao',
  'cauda-em-escala',
  'gargalo',
  'complexidade',
  'escala-vertical-horizontal',
  'balanceamento-de-carga',
  'autoscaling',
  'cache',
  'cdn',
  'replicacao',
  'consistencia',
  'sharding',
  'quorum',
  'pool-de-conexoes',
  'filas',
  'idempotencia',
  'pub-sub',
  'sagas',
  'slo',
  'rate-limiting',
  'timeouts-e-retries',
  'circuit-breaker',
  'bulkhead',
  'multi-regiao',
  'servindo-modelos',
  'rag',
  'tokens',
  'encurtador',
  'assistente',
] as const;


const bySlug = new Map<string, Lesson>();
for (const m of Object.values(modules)) bySlug.set(m.lesson.slug, m.lesson);

export const LESSONS: Lesson[] = ORDER.map((s) => bySlug.get(s)).filter((l): l is Lesson => !!l);

export const getLesson = (slug: string) => bySlug.get(slug);

export const lessonsOf = (chapter: Chapter['id']) => LESSONS.filter((l) => l.chapter === chapter);

export function neighbors(slug: string) {
  const i = LESSONS.findIndex((l) => l.slug === slug);
  return { prev: LESSONS[i - 1], next: LESSONS[i + 1] };
}
