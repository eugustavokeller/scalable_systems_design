import { describe, expect, it } from 'vitest';
import { Sim } from './engine';
import type { NodeParams, NodeSpec } from './types';

/** ADR 0007: pausas raras, fan-out paralelo e pedidos de reserva (hedging). */

const node = (id: string, kind: NodeSpec['kind'], params: NodeParams): NodeSpec => ({ id, kind, label: id, x: 0, y: 0, params });
const B = Array.from({ length: 10 }, (_, i) => `b${i + 1}`);

function page(p: NodeParams = {}, rps = 40) {
  return new Sim({
    nodes: [
      node('users', 'client', { target: 'page', rps }),
      node('page', 'server', { concurrency: 128, serviceMs: 5, queueLimit: 200, fanout: B, ...p }),
      ...B.map((id) => node(id, 'server', { concurrency: 8, serviceMs: 20, stallRatio: 0.01, stallMs: 500 })),
    ],
  });
}

/** Médias de p50, p95 e hedgeRate depois do aquecimento, com snapshots a cada segundo. */
function avg(sim: Sim, ms = 30_000) {
  const rows: { p50: number; p95: number; hedge: number; util: number }[] = [];
  for (let t = 1000; t <= ms; t += 1000) {
    sim.advanceTo(t);
    const s = sim.snapshot();
    if (t > 5000) rows.push({ p50: s.p50!, p95: s.p95!, hedge: s.hedgeRate ?? 0, util: s.nodes.b1.util });
  }
  const m = (k: keyof (typeof rows)[0]) => rows.reduce((a, r) => a + r[k], 0) / rows.length;
  return { p50: m('p50'), p95: m('p95'), hedge: m('hedge'), util: m('util') };
}

describe('fan-out e cauda', () => {
  it('sem fan-out, hedgeRate é null', () => {
    const sim = new Sim({ nodes: [node('u', 'client', { target: 'a' }), node('a', 'server', {})] });
    sim.advance(4000);
    expect(sim.snapshot().hedgeRate).toBeNull();
  });

  it('stallRatio 0 não muda nenhum número (não consome o RNG)', () => {
    const run = (extra: NodeParams) => {
      const sim = new Sim({ nodes: [node('u', 'client', { target: 'a' }), node('a', 'server', extra)] });
      sim.advance(8000);
      return sim.snapshot();
    };
    expect(run({ stallRatio: 0 }).p95).toBe(run({}).p95);
  });

  it('a pausa de 1% quase não afeta o p95 de um backend, mas domina o de 10', () => {
    const one = avg(page({ fanoutCount: 1 })).p95;
    const ten = avg(page({ fanoutCount: 10 })).p95;
    expect(one).toBeLessThan(150);
    expect(ten).toBeGreaterThan(400);
  });

  it('pedido de reserva corta a cauda com pouca carga extra', () => {
    const r = avg(page({ hedgeMs: 40 }));
    expect(r.p95).toBeLessThan(150);
    expect(r.hedge).toBeLessThan(0.15);
  });

  it('reserva cedo demais multiplica a carga e satura os backends', () => {
    const early = avg(page({ hedgeMs: 10 }, 160));
    const none = avg(page({}, 160));
    expect(early.hedge).toBeGreaterThan(0.8);
    expect(early.util).toBeGreaterThan(none.util * 1.5);
    expect(early.p50).toBeGreaterThan(none.p50 * 2);
  });
});
