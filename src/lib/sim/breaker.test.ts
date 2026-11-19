import { describe, expect, it } from 'vitest';
import { Sim } from './engine';
import type { NodeParams, NodeSpec } from './types';

/** ADR 0002: dependência por tipo de pedido, timeout interno, circuit breaker e fallback. */

const node = (id: string, kind: NodeSpec['kind'], params: NodeParams, group?: string): NodeSpec => ({
  id,
  kind,
  label: id,
  x: 0,
  y: 0,
  params,
  group,
});

/** Catálogo (não usa o frete) e checkout (usa) no mesmo app. */
function shop(app: NodeParams = {}, frete: NodeParams = {}) {
  return new Sim({
    nodes: [
      node('cat', 'client', { target: 'app', rps: 50 }, 'catalogo'),
      node('chk', 'client', { target: 'app', rps: 15, heavyRatio: 1 }, 'checkout'),
      node('app', 'server', {
        concurrency: 16,
        serviceMs: 20,
        heavyFactor: 1,
        queueLimit: 64,
        downstream: 'frete',
        downstreamKinds: ['heavy'],
        ...app,
      }),
      node('frete', 'server', { concurrency: 8, serviceMs: 60, heavyFactor: 1, queueLimit: 200, ...frete }),
    ],
  });
}

/** Avança com snapshots a cada segundo (como o player) e devolve o último. */
function runFor(sim: Sim, ms: number) {
  const end = sim.now + ms;
  for (let t = sim.now + 1000; t < end; t += 1000) {
    sim.advanceTo(t);
    sim.snapshot();
  }
  sim.advanceTo(end);
  return sim.snapshot();
}

describe('downstreamKinds', () => {
  it('só os tipos listados chamam o downstream', () => {
    const s = runFor(shop(), 10_000);
    // o frete recebe só o checkout (≈ 15/s), não as 65/s do app
    expect(s.nodes.frete.rps).toBeGreaterThan(10);
    expect(s.nodes.frete.rps).toBeLessThan(22);
    expect(s.byGroup.catalogo.errorRate).toBe(0);
    expect(s.byGroup.checkout.errorRate).toBe(0);
  });
});

describe('falha em cascata e timeout interno', () => {
  it('sem timeout, o frete lento derruba o catálogo, que nem o usa', () => {
    const s = runFor(shop({}, { serviceMs: 3000 }), 15_000);
    expect(s.byGroup.catalogo.errorRate).toBeGreaterThan(50);
  });

  it('com callTimeoutMs, o catálogo volta e o checkout falha rápido', () => {
    const s = runFor(shop({ callTimeoutMs: 300 }, { serviceMs: 3000 }), 15_000);
    expect(s.byGroup.catalogo.errorRate).toBeLessThan(2);
    expect(s.byGroup.checkout.errorRate).toBeGreaterThan(90);
    expect(s.byGroup.checkout.p95!).toBeLessThan(600);
  });
});

describe('circuit breaker', () => {
  const opts = { callTimeoutMs: 300, breaker: true, breakerMinCalls: 10, breakerOpenMs: 2000, breakerProbes: 3 };

  it('começa fechado e não abre com a dependência saudável', () => {
    const s = runFor(shop(opts), 10_000);
    expect(s.nodes.app.breaker).toBe('closed');
    expect(s.nodes.app.breakerOpens).toBe(0);
  });

  it('abre com a dependência lenta e corta a carga nela', () => {
    const sim = shop(opts, { serviceMs: 3000 });
    const s = runFor(sim, 8000);
    expect(s.nodes.app.breakerOpens).toBeGreaterThan(0);
    // aberto, o frete só recebe sondas: bem menos que as 15/s do checkout
    expect(s.nodes.frete.rps).toBeLessThan(5);
  });

  it('aberto, recusa sem chamar; meio aberto, deixa passar no máximo breakerProbes', () => {
    const sim = shop({ ...opts, breakerOpenMs: 1_000_000 }, { serviceMs: 3000 });
    runFor(sim, 5000);
    expect(runFor(sim, 1000).nodes.app.breaker).toBe('open');
    const s = runFor(sim, 3000);
    expect(s.nodes.frete.rps).toBeLessThan(0.5);
  });

  it('fecha de novo quando as sondas passam', () => {
    const sim = shop(opts, { serviceMs: 3000 });
    runFor(sim, 6000);
    sim.setParam('frete', 'serviceMs', 60);
    const s = runFor(sim, 8000);
    expect(s.nodes.app.breaker).toBe('closed');
    expect(s.byGroup.checkout.errorRate).toBeLessThan(2);
  });

  it('com o breaker aberto, a falha custa ~0 ms em vez do timeout', () => {
    const sim = shop({ ...opts, breakerOpenMs: 1_000_000 }, { serviceMs: 3000 });
    runFor(sim, 6000);
    const s = runFor(sim, 4000);
    expect(s.byGroup.checkout.p95!).toBeLessThan(150);
  });
});

describe('fallback', () => {
  it('com o frete fora, o checkout responde degradado e sem erro', () => {
    const sim = shop({ callTimeoutMs: 300, fallback: true });
    sim.setDown('frete', true);
    const s = runFor(sim, 10_000);
    expect(s.byGroup.checkout.errorRate).toBeLessThan(1);
    // checkout ≈ 15 de 65 pedidos/s
    expect(s.degradedRate!).toBeGreaterThan(0.15);
    expect(s.degradedRate!).toBeLessThan(0.32);
  });

  it('degradedRate é null sem fallback e 0 com fallback e dependência saudável', () => {
    expect(runFor(shop(), 5000).degradedRate).toBeNull();
    expect(runFor(shop({ fallback: true }), 5000).degradedRate).toBe(0);
  });
});

describe('falha metaestável e breaker', () => {
  /** Checkout pesado com retry imediato: um soluço no frete o enterra sem breaker. */
  function storm(breaker: boolean) {
    const sim = new Sim({
      nodes: [
        node('cat', 'client', { target: 'app', rps: 40 }, 'catalogo'),
        node('chk', 'client', { target: 'app', rps: 70, heavyRatio: 1, retry: 'immediate', maxAttempts: 4 }, 'checkout'),
        node('app', 'server', {
          concurrency: 64,
          serviceMs: 10,
          heavyFactor: 1,
          downstream: 'frete',
          downstreamKinds: ['heavy'],
          callTimeoutMs: 400,
          breaker,
        }),
        node('frete', 'server', { concurrency: 8, serviceMs: 60, heavyFactor: 1, queueLimit: 400 }),
      ],
    });
    runFor(sim, 5000);
    sim.setParam('frete', 'serviceMs', 200);
    runFor(sim, 3000);
    sim.setParam('frete', 'serviceMs', 60);
    return runFor(sim, 14_000);
  }

  it('sem breaker, segue caído depois de a causa sumir', () => {
    expect(storm(false).byGroup.checkout.errorRate).toBeGreaterThan(90);
  });

  it('com breaker, o tempo aberto esvazia a fila e o sistema volta', () => {
    expect(storm(true).byGroup.checkout.errorRate).toBeLessThan(2);
  });
});

describe('bulkhead (callConcurrency)', () => {
  it('timeout longo não impede a cascata; o bulkhead impede', () => {
    const slow = { serviceMs: 3000 };
    expect(runFor(shop({ callTimeoutMs: 2000 }, slow), 15_000).byGroup.catalogo.errorRate).toBeGreaterThan(20);
    const s = runFor(shop({ callTimeoutMs: 2000, callConcurrency: 4 }, slow), 15_000);
    expect(s.byGroup.catalogo.errorRate).toBeLessThan(1);
    expect(s.nodes.app.rejected!).toBeGreaterThan(5);
  });

  it('bulkhead pequeno demais recusa tráfego normal', () => {
    const s = runFor(shop({ callConcurrency: 1 }, { serviceMs: 400, concurrency: 32 }), 10_000);
    expect(s.byGroup.checkout.errorRate).toBeGreaterThan(30);
    expect(s.byGroup.catalogo.errorRate).toBe(0);
  });

  it('com fallback, a recusa vira resposta degradada', () => {
    const s = runFor(shop({ callTimeoutMs: 2000, callConcurrency: 4, fallback: true }, { serviceMs: 3000 }), 12_000);
    expect(s.degradedRate!).toBeGreaterThan(0.1);
  });
});
