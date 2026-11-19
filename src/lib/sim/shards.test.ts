import { describe, expect, it } from 'vitest';
import { Sim, shardOf } from './engine';
import type { NodeParams, NodeSpec } from './types';

/** ADR 0003: roteador de shards, busca em todos os shards e métricas. */

const node = (id: string, kind: NodeSpec['kind'], params: NodeParams): NodeSpec => ({ id, kind, label: id, x: 0, y: 0, params });
const S = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];

function cluster(users: NodeParams = {}, router: NodeParams = {}) {
  return new Sim({
    nodes: [
      node('users', 'client', { target: 'r', rps: 300, writeRatio: 0.6, zipf: 0, ...users }),
      node('r', 'server', { concurrency: 128, serviceMs: 2, heavyFactor: 1, queueLimit: 200, shards: S, shardCount: 4, ...router }),
      ...S.map((id) => node(id, 'db', {})),
    ],
  });
}

function runFor(sim: Sim, ms: number) {
  const end = sim.now + ms;
  for (let t = sim.now + 1000; t < end; t += 1000) {
    sim.advanceTo(t);
    sim.snapshot();
  }
  sim.advanceTo(end);
  return sim.snapshot();
}

describe('shardOf', () => {
  const four = S.slice(0, 4);
  const spread = (strategy: 'hash-mod' | 'consistent' | 'range') => {
    const c = new Map<string, number>();
    for (let k = 0; k < 2000; k++) {
      const o = shardOf(k, four, strategy);
      c.set(o, (c.get(o) ?? 0) + 1);
    }
    return [...c.values()];
  };

  it('todas as estratégias usam só os shards em uso e cobrem todos', () => {
    for (const st of ['hash-mod', 'consistent', 'range'] as const) {
      const v = spread(st);
      expect(v.length).toBe(4);
      expect(Math.max(...v) / (2000 / 4)).toBeLessThan(1.3);
    }
  });

  it('range mantém chaves vizinhas juntas', () => {
    expect(shardOf(0, four, 'range')).toBe('s1');
    expect(shardOf(1, four, 'range')).toBe('s1');
    expect(shardOf(1999, four, 'range')).toBe('s4');
  });
});

describe('roteador de shards', () => {
  it('sem roteador, as métricas de shard ficam null', () => {
    const sim = new Sim({ nodes: [node('users', 'client', { target: 'a' }), node('a', 'server', {})] });
    const s = runFor(sim, 3000);
    expect(s.shardSkew).toBeNull();
    expect(s.movedRate).toBeNull();
    expect(s.scatterP95).toBeNull();
  });

  it('um banco só satura com escritas; quatro shards dão conta', () => {
    expect(runFor(cluster({}, { shardCount: 1 }), 12_000).errorRate).toBeGreaterThan(10);
    const s = runFor(cluster(), 12_000);
    expect(s.errorRate).toBe(0);
    expect(s.p95!).toBeLessThan(250);
  });

  it('hash equilibra; faixa com acesso concentrado desequilibra', () => {
    expect(runFor(cluster(), 10_000).shardSkew!).toBeLessThan(1.3);
    expect(runFor(cluster({ zipf: 1.2 }, { shardStrategy: 'range' }), 10_000).shardSkew!).toBeGreaterThan(2);
  });

  it('shards fora de uso não recebem carga nem custam', () => {
    const s = runFor(cluster(), 6000);
    expect(s.nodes.s5.rps).toBe(0);
    expect(s.nodes.s5.inactive).toBe(true);
    expect(s.nodes.s1.inactive).toBeUndefined();
    const s8 = runFor(cluster({}, { shardCount: 8 }), 6000);
    expect(s8.cost).toBeGreaterThan(s.cost);
  });
});

describe('movedRate', () => {
  const reshard = (strategy: 'hash-mod' | 'consistent') => {
    const sim = cluster({}, { shardStrategy: strategy });
    expect(runFor(sim, 3000).movedRate).toBe(0);
    sim.setParam('r', 'shardCount', 5);
    return runFor(sim, 2000).movedRate!;
  };

  it('de 4 para 5 shards: hash % N move ~80% das chaves', () => {
    const m = reshard('hash-mod');
    expect(m).toBeGreaterThan(0.7);
    expect(m).toBeLessThan(0.9);
  });

  it('de 4 para 5 shards: hash consistente move ~1/5', () => {
    const m = reshard('consistent');
    expect(m).toBeGreaterThan(0.1);
    expect(m).toBeLessThan(0.35);
  });
});

describe('busca em todos os shards', () => {
  it('vai a todos os shards em uso e mede o scatterP95', () => {
    const s = runFor(cluster({ scatterRatio: 0.2 }), 10_000);
    expect(s.scatterP95).not.toBeNull();
    // toda busca passa por todos os shards: a carga deles não fica só nas chaves
    for (const id of S.slice(0, 4)) expect(s.nodes[id].rps).toBeGreaterThan(0);
  });

  it('a busca espera o mais lento: com mais shards, o p95 dela não melhora', () => {
    const few = runFor(cluster({ scatterRatio: 0.3, rps: 150 }, { shardCount: 2 }), 12_000).scatterP95!;
    const many = runFor(cluster({ scatterRatio: 0.3, rps: 150 }, { shardCount: 8 }), 12_000).scatterP95!;
    expect(many).toBeGreaterThan(few * 0.9);
  });

  it('scatterRatio 0 não consome o RNG (mesmos números de antes)', () => {
    const a = runFor(cluster(), 8000);
    const b = runFor(cluster({ scatterRatio: 0 }), 8000);
    expect(b.p95).toBe(a.p95);
    expect(b.throughput).toBe(a.throughput);
  });
});
