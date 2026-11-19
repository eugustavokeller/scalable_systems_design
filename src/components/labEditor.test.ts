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

import { decodeScenario, encodeScenario, parseScenario, serialize } from './labEditor';

describe('guardar e compartilhar topologias', () => {
  const sample = (): Scenario => {
    let s: Scenario = { nodes: [] };
    const u = addNode(s, 'client');
    s = u.scenario;
    const a = addNode(s, 'server');
    s = a.scenario;
    s = setLink(s, u.id, 'target', a.id);
    // como o editor captura do motor: padrões misturados
    const sim = new Sim(s);
    return { nodes: s.nodes.map((n) => ({ ...n, params: { ...sim.node(n.id)!.p, ...(n.id === a.id ? { machine: 'small' } : {}) } })) };
  };

  it('link: codifica e decodifica a mesma topologia, sem os padrões', () => {
    const s = sample();
    const hash = `#${encodeScenario(s)}`;
    expect(hash.length).toBeLessThan(800);
    const back = decodeScenario(hash)!;
    expect(back.nodes.map((n) => n.id)).toEqual(s.nodes.map((n) => n.id));
    expect(back.nodes[1].params.machine).toBe('small');
    expect(back.nodes[1].params.serviceMs).toBeUndefined(); // igual ao padrão: fica de fora
    expect(new Sim(back).node('client-1')!.p.target).toBe('server-1');
  });

  it('arquivo: serialize + parse ida e volta', () => {
    const s = sample();
    const back = parseScenario(JSON.parse(JSON.stringify(serialize(s))))!;
    expect(back.nodes).toHaveLength(2);
  });

  it('rejeita conteúdo inválido ou hostil', () => {
    expect(parseScenario(null)).toBeNull();
    expect(parseScenario({ nodes: [] })).toBeNull();
    expect(parseScenario({ nodes: [{ id: 'a', kind: 'mainframe', params: {} }] })).toBeNull();
    expect(parseScenario({ nodes: [{ id: 'a b<script>', kind: 'server', params: {} }] })).toBeNull();
    expect(parseScenario({ nodes: Array.from({ length: 41 }, (_, i) => ({ id: `n${i}`, kind: 'server', params: {} })) })).toBeNull();
    const ok = parseScenario({ nodes: [{ id: 'a', kind: 'server', params: { serviceMs: 10, evil: { nested: 1 }, fn: 'x' } }] })!;
    expect(ok.nodes[0].params).toEqual({ serviceMs: 10, fn: 'x' });
    expect(decodeScenario('#t=@@@')).toBeNull();
  });
});
