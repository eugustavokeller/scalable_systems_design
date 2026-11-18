import { describe, expect, it } from 'vitest';
import { Sim } from '@/lib/sim/engine';
import type { Snapshot } from '@/lib/sim/types';
import { GLOSSARY } from './glossary';
import { LESSONS, ORDER } from './curriculum';
import type { Challenge, Step } from './types';

/** Roda um passo do jeito que o player roda: aquecimento + script + tempo extra. */
function play(step: Step, extraMs: number, solution?: Challenge['solution']) {
  const sim = new Sim(step.scenario);
  if (solution) {
    for (const s of solution) {
      if (s.param === 'down') sim.setDown(s.node, s.value as boolean);
      else sim.setParam(s.node, s.param, s.value as never);
    }
  }
  sim.advance(step.warmupMs ?? 3000);
  const t0 = sim.now;
  for (const ev of [...(step.script ?? [])].sort((a, b) => a.at - b.at)) {
    sim.advanceTo(t0 + ev.at);
    ev.run(sim);
  }
  sim.advanceTo(Math.max(sim.now, t0 + extraMs));
  return sim;
}

/** Snapshots a cada 500 ms durante `holdMs` — todas precisam passar. */
function holds(sim: Sim, ch: Challenge) {
  const snaps: Snapshot[] = [];
  for (let t = 0; t <= (ch.holdMs ?? 3000); t += 500) {
    sim.advance(500);
    snaps.push(sim.snapshot());
  }
  return snaps.every((s) => ch.conditions.every((c) => c.test(s)));
}

describe('currículo', () => {
  it('nenhum termo do glossário é definido em dois arquivos', () => {
    const files = import.meta.glob<{ terms: Record<string, string> }>('./glossary/*.ts', { eager: true });
    const seen = new Map<string, string>();
    for (const [file, m] of Object.entries(files)) {
      for (const k of Object.keys(m.terms)) {
        expect(seen.get(k), `"${k}" em ${file} e ${seen.get(k)}`).toBeUndefined();
        expect(k, 'chaves em minúsculas').toBe(k.toLowerCase());
        seen.set(k, file);
      }
    }
  });

  it('toda lição em ORDER existe', () => {
    expect(LESSONS.map((l) => l.slug)).toEqual([...ORDER]);
  });
});

for (const lesson of LESSONS) {
  describe(lesson.slug, () => {
    it('tem metadados e quiz válidos', () => {
      expect(lesson.steps.length).toBeGreaterThanOrEqual(4);
      expect(lesson.quiz.length).toBeGreaterThanOrEqual(3);
      for (const q of lesson.quiz) {
        expect(q.answer).toBeGreaterThanOrEqual(0);
        expect(q.answer).toBeLessThan(q.options.length);
      }
    });

    it('termos [[glossário]] existem', () => {
      const text = lesson.steps.flatMap((s) => [...s.body, s.callout?.text ?? '']).join(' ');
      for (const m of text.matchAll(/\[\[([^\]]+)\]\]/g)) {
        expect(GLOSSARY[m[1].toLowerCase()], `termo ausente: ${m[1]}`).toBeTruthy();
      }
    });

    lesson.steps.forEach((step, i) => {
      it(`passo ${i + 1} (“${step.title}”) roda e referencia nós válidos`, () => {
        const ids = new Set(step.scenario.nodes.map((n) => n.id));
        for (const c of step.controls ?? []) expect(ids.has(c.node), `controle → ${c.node}`).toBe(true);
        for (const h of step.highlight ?? []) expect(ids.has(h)).toBe(true);
        const s = play(step, 8000).snapshot();
        for (const k of step.watch) {
          const v = s[k];
          expect(v === null || Number.isFinite(v), `${k} = ${v}`).toBe(true);
        }
      });

      if (step.challenge) {
        const ch = step.challenge;
        it(`passo ${i + 1}: desafio não começa resolvido`, () => {
          expect(holds(play(step, 15_000), ch)).toBe(false);
        });
        it(`passo ${i + 1}: desafio é resolvível com a solução`, () => {
          expect(holds(play(step, 15_000, ch.solution), ch)).toBe(true);
        });
      }
    });
  });
}
