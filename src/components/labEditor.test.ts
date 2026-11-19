import { describe, expect, it } from 'vitest';
import { Sim } from '@/lib/sim/engine';
import { addNode, candidates, linkFields, removeNode, setLink, warnings } from './labEditor';
import type { Scenario } from '@/lib/sim/types';

describe('editor de topologia do Laboratório', () => {
  it('monta users → lb → 2 servidores → banco e a simulação roda', () => {
    let s: Scenario = { nodes: [] };
    let r = addNode(s, 'client');
    s = r.scenario;
    const users = r.id;
    r = addNode(s, 'lb');
    s = r.scenario;
    const lb = r.id;
    r = addNode(s, 'server');
    s = r.scenario;
    const a = r.id;
    r = addNode(s, 'server');
    s = r.scenario;
    const b = r.id;
    r = addNode(s, 'db');
    s = r.scenario;
    const db = r.id;
    s = setLink(s, users, 'target', lb);
    s = setLink(s, lb, 'targets', [a, b]);
    s = setLink(s, a, 'downstream', db);
    s = setLink(s, b, 'downstream', db);
    expect(warnings(s)).toEqual([]);
    const sim = new Sim(s);
    sim.advance(8000);
    const snap = sim.snapshot();
    expect(snap.throughput).toBeGreaterThan(40);
    expect(snap.errorRate).toBe(0);
    // dois servidores empilhados na mesma coluna, sem sobreposição
    const ys = s.nodes.filter((n) => n.kind === 'server').map((n) => n.y);
    expect(new Set(ys).size).toBe(2);
  });

  it('remover um nó limpa as referências a ele', () => {
    let s: Scenario = { nodes: [] };
    let r = addNode(s, 'lb');
    s = r.scenario;
    const lb = r.id;
    r = addNode(s, 'server');
    s = r.scenario;
    const a = r.id;
    s = setLink(s, lb, 'targets', [a]);
    s = removeNode(s, a);
    expect(s.nodes.find((n) => n.id === lb)!.params.targets).toEqual([]);
    expect(warnings(s).some((w) => w.includes('não tem para quem distribuir'))).toBe(true);
  });

  it('só oferece ligações que fazem sentido', () => {
    let s: Scenario = { nodes: [] };
    const q = addNode(s, 'queue');
    s = q.scenario;
    s = addNode(s, 'server').scenario;
    s = addNode(s, 'worker').scenario;
    const f = linkFields('queue')[0];
    expect(candidates(s, q.id, f).map((n) => n.kind)).toEqual(['worker']);
  });
});
