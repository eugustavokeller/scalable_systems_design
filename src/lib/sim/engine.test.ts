import { describe, expect, it } from 'vitest';
import { Sim } from './engine';
import type { NodeSpec } from './types';

const run = (nodes: NodeSpec[], ms = 20_000, tweak?: (s: Sim) => void) => {
  const s = new Sim({ nodes, windowMs: 5000 });
  tweak?.(s);
  s.advance(ms);
  return { sim: s, snap: s.snapshot() };
};

const client = (params: NodeSpec['params'] = {}): NodeSpec => ({
  id: 'users',
  kind: 'client',
  label: 'Usuários',
  x: 0,
  y: 0,
  params: { target: 'lb', ...params },
});
const server = (id: string, params: NodeSpec['params'] = {}): NodeSpec => ({
  id,
  kind: 'server',
  label: id,
  x: 0,
  y: 0,
  params,
});
const lb = (params: NodeSpec['params'] = {}): NodeSpec => ({
  id: 'lb',
  kind: 'lb',
  label: 'LB',
  x: 0,
  y: 0,
  params: { targets: ['a', 'b', 'c'], ...params },
});

describe('Sim', () => {
  it('é determinístico com o mesmo seed', () => {
    const nodes = [client({ rps: 80 }), lb(), server('a'), server('b'), server('c')];
    expect(run(nodes).snap.p95).toEqual(run(nodes).snap.p95);
  });

  it('servidor único saturado gera latência alta e erros; três servidores resolvem', () => {
    const one = run([client({ rps: 150, target: 'a' }), server('a')]).snap;
    const three = run([client({ rps: 150 }), lb(), server('a'), server('b'), server('c')]).snap;
    expect(one.errorRate).toBeGreaterThan(10);
    expect(three.errorRate).toBeLessThan(1);
    expect(three.p95!).toBeLessThan(one.p95!);
  });

  it('least-conn lida melhor que round robin quando um servidor é mais fraco', () => {
    const mk = (strategy: 'round-robin' | 'least-conn') =>
      run(
        [client({ rps: 150 }), lb({ strategy }), server('a'), server('b'), server('c', { concurrency: 2, serviceMs: 70 })],
        30_000,
      ).snap;
    expect(mk('least-conn').p95!).toBeLessThan(mk('round-robin').p95!);
  });

  it('health checks tiram o servidor morto do pool', () => {
    const nodes = [client({ rps: 60 }), lb({ healthChecks: true }), server('a'), server('b'), { ...server('c'), down: true }];
    const without = run(nodes.map((n) => (n.id === 'lb' ? lb({ healthChecks: false }) : n))).snap;
    const withHc = run(nodes).snap;
    expect(without.errorRate).toBeGreaterThan(20);
    expect(withHc.errorRate).toBeLessThan(1);
  });

  it('cache maior → taxa de acerto maior e menos carga no banco', () => {
    const mk = (capacity: number) =>
      run([
        client({ rps: 100, target: 'app' }),
        server('app', { downstream: 'cache' }),
        { id: 'cache', kind: 'cache', label: 'cache', x: 0, y: 0, params: { capacity, downstream: 'db' } },
        { id: 'db', kind: 'db', label: 'db', x: 0, y: 0, params: {} },
      ]).snap;
    const small = mk(20);
    const big = mk(800);
    expect(big.hitRate!).toBeGreaterThan(small.hitRate!);
    expect(big.dbRps).toBeLessThan(small.dbRps);
  });

  it('falha metaestável: retries mantêm o colapso após um soluço; fila curta + backoff recupera', () => {
    const mk = (retry: 'none' | 'immediate' | 'backoff', queueLimit: number) => {
      const s = new Sim({
        windowMs: 5000,
        nodes: [client({ rps: 75, target: 'a', retry, maxAttempts: 4, timeoutMs: 500 }), server('a', { queueLimit })],
      });
      s.advance(5000);
      s.setParam('a', 'serviceMs', 150); // soluço de 3 s
      s.advance(3000);
      s.setParam('a', 'serviceMs', 40);
      s.advance(25_000);
      return s.snapshot();
    };
    expect(mk('none', 64).errorRate).toBeLessThan(2);
    const storm = mk('immediate', 64);
    expect(storm.errorRate).toBeGreaterThan(50);
    expect(storm.amplification).toBeGreaterThan(3);
    expect(mk('backoff', 8).errorRate).toBeLessThan(2);
  });

  it('fila responde rápido mesmo com workers lentos', () => {
    const { snap } = run([
      client({ rps: 20, target: 'q' }),
      { id: 'q', kind: 'queue', label: 'fila', x: 0, y: 0, params: { worker: 'w' } },
      { id: 'w', kind: 'worker', label: 'worker', x: 0, y: 0, params: { concurrency: 8, serviceMs: 300 } },
    ]);
    expect(snap.p95!).toBeLessThan(100);
    expect(snap.jobLatency).not.toBeNull();
  });

  it('rate limiter protege usuários normais de um cliente abusivo', () => {
    const nodes = (enabled: boolean): NodeSpec[] => [
      { ...client({ rps: 20, target: 'rl' }), group: 'normal' },
      { ...client({ rps: 300, target: 'rl' }), id: 'bot', group: 'bot' },
      { id: 'rl', kind: 'limiter', label: 'rl', x: 0, y: 0, params: { enabled, downstream: 'a', perClientRps: 25 } },
      server('a', { concurrency: 6 }),
    ];
    const off = run(nodes(false)).snap;
    const on = run(nodes(true)).snap;
    expect(on.byGroup.normal.errorRate).toBeLessThan(off.byGroup.normal.errorRate);
    expect(on.byGroup.normal.errorRate).toBeLessThan(2);
  });

  it('réplicas com atraso produzem leituras desatualizadas', () => {
    const { snap } = run([
      client({ rps: 120, target: 'app', writeRatio: 0.2, keys: 50 }),
      server('app', { readFrom: ['r1'], writeTo: 'p' }),
      { id: 'p', kind: 'db', label: 'p', x: 0, y: 0, params: {} },
      { id: 'r1', kind: 'db', label: 'r1', x: 0, y: 0, params: { replicaOf: 'p', lagMs: 800 } },
    ]);
    expect(snap.staleRate!).toBeGreaterThan(0.05);
  });
});
