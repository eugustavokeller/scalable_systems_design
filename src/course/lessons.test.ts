import { describe, expect, it, vi } from 'vitest';

// as simulações de desafio somam dezenas de segundos de tempo simulado: com a máquina ocupada, 5 s não bastam
vi.setConfig({ testTimeout: 90_000 });
import { Sim } from '@/lib/sim/engine';
import { metricValue } from '@/lib/metrics';
import type { Snapshot } from '@/lib/sim/types';
import { GLOSSARY } from './glossary';
import { LESSONS, ORDER } from './curriculum';
import { playerHoldMs, type Answer, type Challenge, type Step } from './types';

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


/** Tempo máximo (simulado) para a solução resolver, e para o estado inicial e as respostas erradas não resolverem (falsos positivos tardios já apareceram aos ~98 s). */
const SOLVE_MAX_MS = 60_000;
const NEVER_MAX_MS = 120_000;

/** Uma jogada do aluno: cadência dos snapshots, quando a resposta entra e se ele aperta "Pular 10 s" logo no início. */
interface PlayerRun {
  /** Tempo simulado entre snapshots: 250 ms reais × velocidade (0,4× = 100 ms; 1,5× = 375 ms). */
  stepMs: number;
  /** Quando a resposta entra, em ms simulados depois do aquecimento. */
  offsetMs: number;
  /** Se > 0, o aluno aperta "Pular 10 s" (`fastForward`) logo depois de aplicar a resposta do início. */
  skipMs?: number;
}

/**
 * Julga um desafio como o player (`useSimulation` + `useChallenge`): aquecimento; o `script` do passo roda
 * nos instantes `at` depois do aquecimento, tanto nos frames quanto no "Pular 10 s" (`runTo` espelha o
 * `advanceScripted` do hook); o aluno aplica `answer` depois de `offsetMs`; um snapshot chega a cada
 * `stepMs` (o primeiro logo após o aquecimento) e o desafio vale quando as condições se mantêm por
 * `playerHoldMs`. Devolve true se resolveu em até `maxMs`.
 */
function playerSolves(step: Step, answer: Answer, run: PlayerRun, maxMs = SOLVE_MAX_MS) {
  const { stepMs, offsetMs, skipMs = 0 } = run;
  const ch = step.challenge!;
  const hold = playerHoldMs(ch);
  const sim = new Sim(step.scenario);
  // 3000 = aquecimento padrão do player (`useSimulation.ts`, `warmupMs = 3000`); mantenha os dois iguais.
  sim.advance(step.warmupMs ?? 3000);
  sim.drainHops();
  const t0 = sim.now;
  const pending = [...(step.script ?? [])].sort((a, b) => a.at - b.at);
  const runTo = (target: number) => {
    while (pending.length && t0 + pending[0].at <= target) {
      const ev = pending.shift()!;
      sim.advanceTo(t0 + ev.at);
      ev.run(sim);
    }
    sim.advanceTo(target);
  };
  const apply = () => {
    for (const a of answer) {
      if (a.param === 'down') sim.setDown(a.node, a.value as boolean);
      else sim.setParam(a.node, a.param, a.value as never);
    }
  };
  let applied = false;
  let since: number | null = null;
  const judge = () => {
    const s = sim.snapshot();
    if (ch.conditions.every((c) => c.test(s))) {
      since ??= s.t;
      return s.t - since >= hold;
    }
    since = null;
    return false;
  };
  if (judge()) return true;
  if (skipMs > 0) {
    if (offsetMs === 0) {
      apply();
      applied = true;
    }
    runTo(sim.now + skipMs);
    sim.drainHops();
    if (judge()) return true;
  }
  while (sim.now < t0 + offsetMs + maxMs) {
    if (!applied && sim.now >= t0 + offsetMs) {
      apply();
      applied = true;
    }
    runTo(sim.now + stepMs);
    if (judge()) return true;
  }
  return false;
}

/**
 * 0,4× e 1,5× com um snapshot a cada 250 ms reais; a resposta entra no início e, a 1,5×, depois de 4 s;
 * e a variante em que o aluno aplica a resposta e aperta "Pular 10 s" logo ao abrir o passo.
 */
const PLAYER_RUNS: PlayerRun[] = [
  { stepMs: 100, offsetMs: 0 },
  { stepMs: 375, offsetMs: 0 },
  { stepMs: 375, offsetMs: 4000 },
  { stepMs: 375, offsetMs: 0, skipMs: 10_000 },
];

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
        for (const r of step.resources ?? []) expect(ids.has(r), `recursos → ${r}`).toBe(true);
        const s = play(step, 8000).snapshot();
        for (const k of step.watch) {
          const v = metricValue(s, k);
          expect(v === null || Number.isFinite(v), `${k} = ${v}`).toBe(true);
        }
      });

      if (step.challenge) {
        const ch = step.challenge;
        it(`passo ${i + 1}: desafio não começa resolvido`, () => {
          expect(holds(play(step, 15_000), ch)).toBe(false);
        });
        it(`passo ${i + 1}: o estado inicial não resolve pela regra do player (hold ${playerHoldMs(ch)} ms)`, () => {
          for (const r of PLAYER_RUNS) {
            expect(playerSolves(step, [], r, NEVER_MAX_MS), `passo ${i + 1}, ${JSON.stringify(r)}`).toBe(false);
          }
        });
        it(`passo ${i + 1}: desafio é resolvível com a solução`, () => {
          expect(holds(play(step, 15_000, ch.solution), ch)).toBe(true);
        });
        it(`passo ${i + 1}: a solução resolve pela regra do player (hold ${playerHoldMs(ch)} ms)`, () => {
          for (const r of PLAYER_RUNS) {
            expect(playerSolves(step, ch.solution, r), `passo ${i + 1}, ${JSON.stringify(r)}`).toBe(true);
          }
        });
        (ch.wrong ?? []).forEach((w, k) => {
          it(`passo ${i + 1}: resposta errada ${k + 1} (${w.length ? w.map((a) => `${a.param}=${a.value}`).join(', ') : 'estado inicial'}) não resolve pela regra do player`, () => {
            for (const r of PLAYER_RUNS) {
              expect(playerSolves(step, w, r, NEVER_MAX_MS), `${JSON.stringify(r)}`).toBe(false);
            }
          });
        });
      }
    });
  });
}
