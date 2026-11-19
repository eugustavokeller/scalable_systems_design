import { describe, expect, it } from 'vitest';
import { Sim } from './engine';
import type { NodeParams, NodeSpec } from './types';

/** ADR 0004: coordenador de quórum (N réplicas, W, R, read repair) e quorumStaleRate. */

const node = (id: string, kind: NodeSpec['kind'], params: NodeParams, group?: string): NodeSpec => ({
  id,
  kind,
  label: id,
  x: 0,
  y: 0,
  params,
  group,
});
const R = ['r1', 'r2', 'r3'];

function quorum(coord: NodeParams, replica: Record<string, NodeParams> = {}) {
  return new Sim({
    nodes: [
      node('rd', 'client', { target: 'c', rps: 150, keys: 300, zipf: 1 }, 'leitura'),
      node('wr', 'client', { target: 'c', rps: 40, writeRatio: 1, keys: 300, zipf: 1 }, 'escrita'),
      node('c', 'server', { concurrency: 256, serviceMs: 2, queueLimit: 200, replicas: R, ...coord }),
      ...R.map((id) => node(id, 'db', { concurrency: 8, serviceMs: 12, ...(replica[id] ?? {}) })),
    ],
  });
}

/** Avança com snapshots a cada segundo; `at` roda ações em instantes absolutos. */
function play(sim: Sim, untilMs: number, at: Record<number, (s: Sim) => void> = {}) {
  let worstStale = 0;
  for (let t = sim.now + 1000; t <= untilMs; t += 1000) {
    at[t]?.(sim);
    sim.advanceTo(t);
    worstStale = Math.max(worstStale, sim.snapshot().quorumStaleRate ?? 0);
  }
  return { snap: sim.snapshot(), worstStale };
}

/** r3 cai aos 4 s e volta aos 10 s. */
const flap = { 4000: (s: Sim) => s.setDown('r3', true), 10_000: (s: Sim) => s.setDown('r3', false) };

describe('quórum', () => {
  it('sem coordenador, quorumStaleRate é null', () => {
    const sim = new Sim({ nodes: [node('u', 'client', { target: 'a' }), node('a', 'server', {})] });
    expect(play(sim, 3000).snap.quorumStaleRate).toBeNull();
  });

  it('W = N: uma réplica fora derruba todas as escritas', () => {
    const sim = quorum({ writeQuorum: 3, readQuorum: 1 });
    const s = play(sim, 9000, { 4000: (x) => x.setDown('r3', true) }).snap;
    expect(s.byGroup.escrita.errorRate).toBeGreaterThan(95);
    expect(s.byGroup.leitura.errorRate).toBe(0);
  });

  it('W = N − 1: as escritas sobrevivem a uma réplica fora', () => {
    const sim = quorum({ writeQuorum: 2, readQuorum: 2 });
    const s = play(sim, 9000, { 4000: (x) => x.setDown('r3', true) }).snap;
    expect(s.byGroup.escrita.errorRate).toBe(0);
    expect(s.byGroup.leitura.errorRate).toBe(0);
  });

  it('R + W ≤ N: a réplica que voltou serve leituras velhas', () => {
    expect(play(quorum({ writeQuorum: 2, readQuorum: 1 }), 16_000, flap).worstStale).toBeGreaterThan(0.03);
  });

  it('R + W > N: nenhuma leitura velha, mesmo com a réplica caindo e voltando', () => {
    for (const [w, r] of [
      [2, 2],
      [3, 1],
      [1, 3],
    ]) {
      const { worstStale } = play(quorum({ writeQuorum: w, readQuorum: r }), 16_000, flap);
      expect(worstStale, `W=${w} R=${r}`).toBe(0);
    }
  });

  it('R = N: uma réplica fora derruba todas as leituras', () => {
    const s = play(quorum({ writeQuorum: 1, readQuorum: 3 }), 9000, { 4000: (x) => x.setDown('r3', true) }).snap;
    expect(s.byGroup.leitura.errorRate).toBeGreaterThan(95);
  });

  it('réplica lenta: W = N segue a lenta, W = N − 1 a ignora', () => {
    const slow = { r3: { serviceMs: 30 } };
    const all = play(quorum({ writeQuorum: 3, readQuorum: 1 }, slow), 12_000).snap.byGroup.escrita.p95!;
    const most = play(quorum({ writeQuorum: 2, readQuorum: 2 }, slow), 12_000).snap.byGroup.escrita.p95!;
    expect(all).toBeGreaterThan(most * 1.3);
  });

  it('read repair conserta a réplica que voltou mais rápido', () => {
    const late = (rr: boolean) => {
      const sim = quorum({ writeQuorum: 2, readQuorum: 1, readRepair: rr });
      play(sim, 18_000, flap);
      return play(sim, 22_000).worstStale;
    };
    expect(late(true)).toBeLessThan(late(false));
  });
});
