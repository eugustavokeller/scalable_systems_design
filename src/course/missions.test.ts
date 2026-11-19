import { describe, expect, it } from 'vitest';
import { Sim } from '@/lib/sim/engine';
import type { Scenario } from '@/lib/sim/types';
import { MISSIONS, type Mission } from './missions';

/** Julga uma topologia como o Laboratório: aquecimento de 3 s, roteiro, snapshot a cada 250 ms, metas mantidas por holdMs. */
function solves(m: Mission, scenario: Scenario, maxMs = 60_000) {
  const sim = new Sim(structuredClone(scenario));
  sim.advance(3000);
  const t0 = sim.now;
  const pending = [...(m.script ?? [])].sort((a, b) => a.at - b.at);
  let since: number | null = null;
  while (sim.now < t0 + maxMs) {
    const target = sim.now + 250;
    while (pending.length && t0 + pending[0].at <= target) {
      const ev = pending.shift()!;
      sim.advanceTo(t0 + ev.at);
      ev.run(sim);
    }
    sim.advanceTo(target);
    const s = sim.snapshot();
    if (m.conditions.every((c) => c.test(s))) {
      since ??= s.t;
      if (s.t - since >= m.holdMs) return true;
    } else since = null;
  }
  return false;
}

describe('missões do Laboratório', () => {
  for (const m of MISSIONS) {
    it(`${m.id}: o início não cumpre as metas`, () => {
      expect(solves(m, m.start)).toBe(false);
    });
    it(`${m.id}: a solução de referência cumpre`, () => {
      expect(solves(m, m.reference)).toBe(true);
    });
  }
  it('ids únicos', () => {
    expect(new Set(MISSIONS.map((m) => m.id)).size).toBe(MISSIONS.length);
  });
});
