import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { modules, textsEn } from '@/course/lesson-modules.full';
import { extractText, localizeLesson, sourceHash, type LessonText } from '@/course/localize';
import { GLOSSARY, GLOSSARY_EN_PAIRS, glossaryIn } from '@/course/glossary';
import { ERRORS_EN } from '../../server/i18n';
import { labLabels } from '@/components/labLabels';
import { allLabels } from './collect';
import { translateLabel } from './labels';
import { localizeNote } from './notes';
import { LANGS, ROUTES, langOf, translatePath } from './index';

/**
 * Traduções (ADR 0017). Falha quando:
 *  - um rótulo curto da simulação não tem tradução (src/i18n/labels.en.ts);
 *  - uma lição não tem tradução, tem estrutura diferente da original, ou o português mudou depois
 *    da tradução (`source` diferente). Para atualizar: `npm run i18n:extract` gera em i18n-work/ o
 *    texto em português das lições pendentes, já com o `source` novo.
 */
const lessons = Object.values(modules).map((m) => m.lesson);
const texts = new Map(Object.entries(textsEn).map(([f, t]) => [f.replace(/^.*\/|\.json$/g, ''), t as LessonText]));
const terms = (s: string) => [...s.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1].toLowerCase());

describe('rotas', () => {
  it('cada página tem par nos dois idiomas, ida e volta', () => {
    for (const r of Object.values(ROUTES))
      for (const a of LANGS)
        for (const b of LANGS) {
          expect(translatePath(r[a], b)).toBe(r[b]);
          expect(langOf(r[b])).toBe(b);
        }
    expect(translatePath('/licoes/cache', 'en')).toBe('/en/lessons/cache');
    expect(translatePath('/en/lessons/cache', 'pt')).toBe('/licoes/cache');
  });
});

describe('rótulos curtos', () => {
  it('todo rótulo do curso, das missões e do Laboratório tem tradução', () => {
    const missing = allLabels(labLabels()).filter((l) => translateLabel(l) === null);
    expect(missing).toEqual([]);
  });
  it('linhas de estado do motor saem em inglês', () => {
    expect(localizeNote('1,2k na fila · pior partição 40 · DLQ 3', 'en')).toBe('1.2k queued · worst partition 40 · DLQ 3');
    expect(localizeNote('líder · época 2', 'en')).toBe('leader · term 2');
  });
});

describe('glossário em inglês', () => {
  it('todo termo em português tem par em inglês, sem nomes repetidos', () => {
    expect(Object.keys(GLOSSARY).filter((k) => !GLOSSARY_EN_PAIRS[k])).toEqual([]);
    const names = Object.values(GLOSSARY_EN_PAIRS).map(([t]) => t.toLowerCase());
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });
});

describe('erros da API', () => {
  it('toda mensagem de erro da API tem tradução', () => {
    const msgs = new Set<string>();
    for (const f of readdirSync('server').filter((f) => f.endsWith('.ts') && !f.includes('test'))) {
      for (const m of readFileSync(`server/${f}`, 'utf8').matchAll(/HttpError\(\d+, ['`]([^'`]+)['`]/g)) msgs.add(m[1]);
    }
    expect([...msgs].filter((m) => !ERRORS_EN[m])).toEqual([]);
  });
});

describe('lições em inglês', () => {
  const glossaryEn = glossaryIn('en');
  for (const l of lessons) {
    describe(l.slug, () => {
      const t = texts.get(l.slug);
      it('tem tradução', () => {
        expect(t, `falta src/course/i18n/en/${l.slug}.json (npm run i18n:extract)`).toBeTruthy();
      });
      if (!t) return;
      it('a tradução está em dia com o português', () => {
        expect(t.source, `o português de ${l.slug} mudou: atualize a tradução e o source (npm run i18n:extract)`).toBe(sourceHash(l));
      });
      it('tem a mesma estrutura da original', () => {
        const pt = extractText(l);
        expect(t.goals.length).toBe(pt.goals.length);
        expect(t.steps.length).toBe(pt.steps.length);
        t.steps.forEach((s, i) => {
          expect(s.body?.length, `passo ${i + 1}: parágrafos`).toBe(pt.steps[i].body?.length);
          expect(!!s.callout, `passo ${i + 1}: destaque`).toBe(!!pt.steps[i].callout);
          expect(!!s.goal, `passo ${i + 1}: meta do desafio`).toBe(!!pt.steps[i].goal);
        });
        expect(t.quiz.length).toBe(pt.quiz.length);
        t.quiz.forEach((q, i) => expect(q.options.length, `pergunta ${i + 1}`).toBe(pt.quiz[i].options.length));
      });
      it('termos [[glossário]] existem no glossário em inglês', () => {
        const all = [
          ...t.steps.flatMap((s) => [...(s.body ?? []), s.callout ?? '', s.goal ?? '']),
          ...t.quiz.flatMap((q) => [q.q, q.why, ...q.options]),
        ].flatMap(terms);
        expect(all.filter((x) => !glossaryEn[x])).toEqual([]);
      });
      it('a lição traduzida mantém cenários e desafios da original', () => {
        const en = localizeLesson(l, t, 'en');
        en.steps.forEach((s, i) => {
          expect(s.scenario.nodes.map((n) => n.id)).toEqual(l.steps[i].scenario.nodes.map((n) => n.id));
          expect(s.challenge?.solution).toEqual(l.steps[i].challenge?.solution);
        });
        expect(en.quiz.map((q) => q.answer)).toEqual(l.quiz.map((q) => q.answer));
      });
    });
  }
});
