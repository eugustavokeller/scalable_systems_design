import { describe, expect, it } from 'vitest';
import { Sim } from './engine';
import type { NodeParams, NodeSpec } from './types';

/** ADR 0005: efeitos por operação, idempotência, prazo da chave e visibility timeout. */

const node = (id: string, kind: NodeSpec['kind'], params: NodeParams): NodeSpec => ({ id, kind, label: id, x: 0, y: 0, params });

const payment = (client: NodeParams = {}, bank: NodeParams = {}) =>
  new Sim({
    nodes: [
      node('users', 'client', { target: 'api', rps: 30, writeRatio: 1, timeoutMs: 300, retry: 'backoff', maxAttempts: 3, ...client }),
      node('api', 'server', { concurrency: 32, serviceMs: 10, downstream: 'db' }),
      node('db', 'db', { concurrency: 16, serviceMs: 120, writeFactor: 1, ...bank }),
    ],
  });

const jobs = (q: NodeParams, w: NodeParams = {}) =>
  new Sim({
    nodes: [
      node('users', 'client', { target: 'api', rps: 8 }),
      node('api', 'server', { serviceMs: 15, downstream: 'q' }),
      node('q', 'queue', { worker: 'w', ...q }),
      node('w', 'worker', { concurrency: 8, serviceMs: 700, ...w }),
    ],
  });

/** Maior duplicateRate visto depois do aquecimento, com snapshots a cada segundo. */
function worstDup(sim: Sim, ms = 20_000) {
  let worst = 0;
  for (let t = 1000; t <= ms; t += 1000) {
    sim.advanceTo(t);
    const d = sim.snapshot().duplicateRate;
    if (t > 4000) worst = Math.max(worst, d ?? 0);
  }
  return worst;
}

describe('efeitos e idempotência', () => {
  it('sem escritas nem jobs, duplicateRate é null', () => {
    const sim = new Sim({ nodes: [node('u', 'client', { target: 'a' }), node('a', 'server', {})] });
    sim.advance(5000);
    expect(sim.snapshot().duplicateRate).toBeNull();
  });

  it('retry depois de timeout aplica a escrita duas vezes', () => {
    expect(worstDup(payment())).toBeGreaterThan(0.01);
  });

  it('com timeout acima da cauda, não há duplicados', () => {
    expect(worstDup(payment({ timeoutMs: 2000 }))).toBe(0);
  });

  it('com chave de idempotência no banco, nenhum duplicado, e os retries continuam', () => {
    const sim = payment({}, { idempotent: true });
    expect(worstDup(sim)).toBe(0);
    expect(sim.snapshot().amplification).toBeGreaterThan(1);
  });

  it('chave que expira antes do retry deixa duplicados passarem', () => {
    expect(worstDup(payment({}, { idempotent: true, dedupTtlMs: 100 }))).toBeGreaterThan(0.01);
  });

  it('prazo da fila menor que o job: o job roda duas vezes; maior: uma', () => {
    expect(worstDup(jobs({ visibilityMs: 600 }))).toBeGreaterThan(0.2);
    expect(worstDup(jobs({ visibilityMs: 3000 }))).toBe(0);
  });

  it('worker idempotente zera duplicados, mas não o desperdício de capacidade', () => {
    const sim = jobs({ visibilityMs: 600 }, { idempotent: true });
    expect(worstDup(sim)).toBe(0);
    const ok = jobs({ visibilityMs: 3000 });
    worstDup(ok);
    expect(sim.snapshot().jobLatency!).toBeGreaterThan(ok.snapshot().jobLatency! * 1.5);
  });
});
