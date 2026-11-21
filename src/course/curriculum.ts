// lições completas ou, no site com acesso pago, as versões com prévia (alias em astro.config.mjs)
import { modules, textsEn } from '@lesson-modules';
import type { Lang } from '@/i18n';
import { CHAPTER_TEXT, localizeLesson, type LessonText } from './localize';
import type { Chapter, Lesson } from './types';

export const CHAPTERS: Chapter[] = [
  { id: 'fundamentos', num: '01', title: 'Fundamentos', blurb: 'Latência, vazão, HTTP, APIs, requisitos e qual recurso acaba primeiro.', hue: 'var(--hue-sand)' },
  { id: 'escala', num: '02', title: 'Escala', blurb: 'Mais máquinas, balanceamento, cache e CDN.', hue: 'var(--hue-teal)' },
  { id: 'dados', num: '03', title: 'Dados', blurb: 'Modelagem, réplicas, consistência, partições, quórum, líderes e concorrência.', hue: 'var(--hue-violet)' },
  { id: 'comunicacao', num: '04', title: 'Comunicação', blurb: 'Filas, idempotência, eventos, outbox e logs particionados.', hue: 'var(--hue-amber)' },
  { id: 'arquitetura', num: '05', title: 'Arquitetura', blurb: 'Monólito ou serviços, gateways, eventos como fonte da verdade.', hue: 'var(--hue-slate)' },
  { id: 'confiabilidade', num: '06', title: 'Confiabilidade', blurb: 'Deploys, descarte de carga, limites, timeouts e falhas em cascata.', hue: 'var(--hue-rose)' },
  { id: 'ia', num: '07', title: 'Sistemas com IA', blurb: 'Servir modelos, RAG e o custo de cada token.', hue: 'var(--hue-blue)' },
  { id: 'casos', num: '08', title: 'Estudos de caso', blurb: 'Projetos de ponta a ponta que juntam tudo.', hue: 'var(--hue-green)' },
];

/** Ordem do curso. Adicionar uma lição = criar o arquivo + colocar o slug aqui. */
export const ORDER = [
  'latencia-e-vazao',
  'requisicao',
  'apis',
  'cauda-em-escala',
  'gargalo',
  'requisitos',
  'complexidade',
  'escala-vertical-horizontal',
  'balanceamento-de-carga',
  'autoscaling',
  'cache',
  'cdn',
  'object-storage',
  'modelagem',
  'replicacao',
  'consistencia',
  'sharding',
  'quorum',
  'lider',
  'relogios',
  'pool-de-conexoes',
  'concorrencia',
  'busca',
  'backup',
  'filas',
  'idempotencia',
  'pub-sub',
  'outbox',
  'particoes',
  'sagas',
  'monolito',
  'cqrs',
  'serverless',
  'slo',
  'observabilidade',
  'deploy',
  'load-shedding',
  'rate-limiting',
  'autenticacao',
  'timeouts-e-retries',
  'circuit-breaker',
  'bulkhead',
  'celulas',
  'testes-de-carga',
  'multi-regiao',
  'servindo-modelos',
  'rag',
  'tokens',
  'encurtador',
  'feed',
  'chat',
  'pagamentos',
  'reservas',
  'notificacoes',
  'streaming',
  'assistente',
] as const;


const bySlug = new Map<string, Lesson>();
for (const m of Object.values(modules)) bySlug.set(m.lesson.slug, m.lesson);

export const LESSONS: Lesson[] = ORDER.map((s) => bySlug.get(s)).filter((l): l is Lesson => !!l);

/** Traduções por idioma e slug (o nome do arquivo é o slug). */
const TEXTS: Record<Exclude<Lang, 'pt'>, Map<string, LessonText>> = {
  en: new Map(Object.entries(textsEn).map(([f, t]) => [f.replace(/^.*\/|\.json$/g, ''), t])),
};

export const lessonText = (slug: string, lang: Lang) => (lang === 'pt' ? undefined : TEXTS[lang].get(slug));

const localized = new Map<string, Lesson[]>();
/** As lições no idioma da página (português: as originais). */
export function lessonsIn(lang: Lang): Lesson[] {
  if (lang === 'pt') return LESSONS;
  let ls = localized.get(lang);
  if (!ls) localized.set(lang, (ls = LESSONS.map((l) => localizeLesson(l, lessonText(l.slug, lang), lang))));
  return ls;
}

export const getLesson = (slug: string, lang: Lang = 'pt') => (lang === 'pt' ? bySlug.get(slug) : lessonsIn(lang).find((l) => l.slug === slug));

/** Capítulos com título e descrição no idioma. */
export const chaptersIn = (lang: Lang): Chapter[] => (lang === 'pt' ? CHAPTERS : CHAPTERS.map((c) => ({ ...c, ...CHAPTER_TEXT[lang][c.id] })));

export const lessonsOf = (chapter: Chapter['id'], lang: Lang = 'pt') => lessonsIn(lang).filter((l) => l.chapter === chapter);

export function neighbors(slug: string, lang: Lang = 'pt') {
  const ls = lessonsIn(lang);
  const i = ls.findIndex((l) => l.slug === slug);
  return { prev: ls[i - 1], next: ls[i + 1] };
}
