import type { Lang } from '@/i18n';
import { label } from '@/i18n/labels';
import type { NodeSpec, Scenario } from '@/lib/sim/types';
import type { Chapter, Control, Lesson, Step } from './types';

/**
 * Tradução de uma lição (ADR 0017). A lição em português (src/course/lessons/<slug>.ts) é a fonte
 * única de tudo que é lógica: cenários, desafios, soluções e testes. A tradução é só texto e fica em
 * src/course/i18n/<lang>/<slug>.json, no formato `LessonText`. Os rótulos curtos (nós, controles,
 * metas, eventos do roteiro) vêm do dicionário global de src/i18n/labels.ts.
 *
 * `source` é o hash do texto em português no momento da tradução: se o português mudar, o teste
 * (i18n.test.ts) acusa a tradução velha.
 */
export interface StepText {
  title: string;
  /** Ausente nos passos pagos da versão pública (só título). */
  body?: string[];
  callout?: string;
  goal?: string;
}

export interface QuizText {
  q: string;
  options: string[];
  why: string;
}

export interface LessonText {
  source: string;
  title: string;
  summary: string;
  goals: string[];
  steps: StepText[];
  quiz: QuizText[];
}

/** O texto traduzível de uma lição em português (o que um tradutor precisa ver). */
export function extractText(l: Lesson): Omit<LessonText, 'source'> {
  return {
    title: l.title,
    summary: l.summary,
    goals: l.goals,
    steps: l.steps.map((s) => ({
      title: s.title,
      body: s.body,
      ...(s.callout ? { callout: s.callout.text } : {}),
      ...(s.challenge ? { goal: s.challenge.goal } : {}),
    })),
    quiz: l.quiz.map((q) => ({ q: q.q, options: q.options, why: q.why })),
  };
}

/** FNV-1a de 32 bits: hash curto e estável, igual no Node e no navegador. */
export function hashText(v: unknown): string {
  const s = JSON.stringify(v);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export const sourceHash = (l: Lesson) => hashText(extractText(l));

const nodeLabels = (nodes: NodeSpec[], lang: Lang): NodeSpec[] => nodes.map((n) => ({ ...n, label: label(n.label, lang) }));

/** Rótulos dos nós traduzidos (a simulação não usa rótulo: só o desenho). */
export const localizeScenario = (s: Scenario, lang: Lang): Scenario => (lang === 'pt' ? s : { ...s, nodes: nodeLabels(s.nodes, lang) });

export const localizeControls = (cs: Control[], lang: Lang): Control[] =>
  lang === 'pt'
    ? cs
    : cs.map((c) =>
        c.type === 'select'
          ? { ...c, label: label(c.label, lang), options: c.options.map((o) => ({ ...o, label: label(o.label, lang) })) }
          : { ...c, label: label(c.label, lang) },
      );

function localizeStep(s: Step, t: StepText | undefined, lang: Lang): Step {
  return {
    ...s,
    title: t?.title ?? s.title,
    body: t?.body ?? s.body,
    callout: s.callout && { ...s.callout, text: t?.callout ?? s.callout.text },
    scenario: localizeScenario(s.scenario, lang),
    controls: s.controls && localizeControls(s.controls, lang),
    challenge: s.challenge && {
      ...s.challenge,
      goal: t?.goal ?? s.challenge.goal,
      conditions: s.challenge.conditions.map((c) => ({ ...c, label: label(c.label, lang) })),
    },
    script: s.script?.map((e) => ({ ...e, label: label(e.label, lang) })),
  };
}

/**
 * A lição no idioma pedido. Sem tradução (`text` ausente), devolve o português com `untranslated`
 * para a página avisar. Os passos pagos da versão pública continuam stubs (o texto não vem junto).
 */
export function localizeLesson(l: Lesson, text: LessonText | undefined, lang: Lang): Lesson {
  if (lang === 'pt') return l;
  return {
    ...l,
    title: text?.title ?? l.title,
    summary: text?.summary ?? l.summary,
    goals: text?.goals ?? l.goals,
    steps: l.steps.map((s, i) => localizeStep(s, text?.steps[i], lang)),
    quiz: l.quiz.map((q, i) => {
      const t = text?.quiz[i];
      return t ? { ...q, q: t.q, options: t.options, why: t.why } : q;
    }),
    ...(text ? {} : { untranslated: true }),
  };
}

/** Textos dos capítulos fora do português. */
export const CHAPTER_TEXT: Record<Exclude<Lang, 'pt'>, Record<Chapter['id'], { title: string; blurb: string }>> = {
  en: {
    fundamentos: { title: 'Fundamentals', blurb: 'Latency, throughput, HTTP, APIs, requirements and which resource runs out first.' },
    escala: { title: 'Scale', blurb: 'More machines, load balancing, caching and CDNs.' },
    dados: { title: 'Data', blurb: 'Modeling, replicas, consistency, partitions, quorums, leaders and concurrency.' },
    comunicacao: { title: 'Communication', blurb: 'Queues, idempotency, events, outbox and partitioned logs.' },
    arquitetura: { title: 'Architecture', blurb: 'Monolith or services, gateways, events as the source of truth.' },
    confiabilidade: { title: 'Reliability', blurb: 'Deploys, load shedding, limits, timeouts and cascading failures.' },
    ia: { title: 'AI systems', blurb: 'Serving models, RAG and the cost of every token.' },
    casos: { title: 'Case studies', blurb: 'End-to-end designs that bring it all together.' },
  },
};
