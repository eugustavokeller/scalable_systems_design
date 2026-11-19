import { describe, expect, it } from 'vitest';
import { Sim } from './engine';
import type { NodeParams, NodeSpec } from './types';

/** ADR 0009: CPU, RAM, rede e disco por nó, com uso medido e efeito só quando declarados. */

const node = (id: string, kind: NodeSpec['kind'], params: NodeParams): NodeSpec => ({ id, kind, label: id, x: 0, y: 0, params });

function run(nodes: NodeSpec[], ms = 15_000) {
  const sim = new Sim({ nodes });
  for (let t = 1000; t <= ms; t += 1000) {
    sim.advanceTo(t);
    if (t < ms) sim.snapshot();
  }
  return sim.snapshot();
}

const app = (client: NodeParams, server: NodeParams) => [
  node('users', 'client', { target: 'a', ...client }),
  node('a', 'server', { concurrency: 8, serviceMs: 40, queueLimit: 200, ...server }),
];

describe('recursos', () => {
  it('sem recursos declarados, só a CPU aparece (vcpu = vagas) e sem efeito', () => {
    const s = run(app({ rps: 100 }, {}));
    expect(s.nodes.a.res?.cpu).toBeGreaterThan(0.3);
    expect(s.nodes.a.res?.ram).toBeUndefined();
    expect(s.nodes.a.res?.net).toBeUndefined();
  });

  it('CPU: menos núcleos que o trabalho estica o serviço e passa de 100%', () => {
    const plenty = run(app({ rps: 100 }, { vcpu: 8 }));
    const few = run(app({ rps: 100 }, { vcpu: 2 }));
    expect(few.nodes.a.res!.cpu!).toBeGreaterThan(1);
    expect(few.p95!).toBeGreaterThan(plenty.p95! * 2);
    expect(few.nodes.a.bottleneck).toBe('cpu');
  });

  it('CPU: serviço que espera E/S tem vagas cheias com CPU baixa', () => {
    const s = run(app({ rps: 190 }, { cpuShare: 0.1 }));
    expect(s.nodes.a.util).toBeGreaterThan(0.8);
    expect(s.nodes.a.res!.cpu!).toBeLessThan(0.2);
  });

  it('RAM: fila longa com pedidos pesados em memória passa de 100% e entra em swap', () => {
    const ok = run(app({ rps: 190 }, { ramGb: 4, memPerReqMb: 8 }));
    const tight = run(app({ rps: 190 }, { ramGb: 0.6, memPerReqMb: 8 }));
    expect(tight.nodes.a.res!.ram!).toBeGreaterThan(1);
    expect(tight.p95!).toBeGreaterThan(ok.p95! * 2);
    expect(tight.nodes.a.bottleneck).toBe('ram');
  });

  it('rede: respostas grandes saturam a banda e a latência sobe com CPU sobrando', () => {
    const small = run(app({ rps: 100, respKb: 2 }, { netMbps: 100 }));
    const big = run(app({ rps: 100, respKb: 120 }, { netMbps: 100 }));
    expect(big.nodes.a.res!.net!).toBeGreaterThan(0.85);
    expect(big.p95!).toBeGreaterThan(small.p95! + 50);
    expect(big.nodes.a.bottleneck).toBe('net');
  });

  it('disco: escritas acima dos IOPS deixam o banco lento com CPU sobrando', () => {
    const db = (iops: number) =>
      run([
        node('users', 'client', { target: 'd', rps: 300, writeRatio: 1 }),
        node('d', 'db', { concurrency: 32, serviceMs: 10, writeFactor: 1, diskIops: iops, queueLimit: 400 }),
      ]);
    const fast = db(5000);
    const slow = db(200);
    expect(slow.nodes.d.res!.disk!).toBeGreaterThan(0.9);
    expect(slow.p95!).toBeGreaterThan(fast.p95! * 2);
    expect(slow.nodes.d.bottleneck).toBe('disk');
  });
});

describe('catálogo de máquinas', () => {
  it('machine aplica vCPU, RAM, rede, disco e custo; valor explícito vence', () => {
    const sim = new Sim({ nodes: [node('a', 'server', { machine: 'small', ramGb: 16 })] });
    const p = sim.node('a')!.p;
    expect(p.vcpu).toBe(2);
    expect(p.ramGb).toBe(16);
    expect(p.costPerMonth).toBe(35);
  });

  it('trocar de máquina ao vivo muda a capacidade e o custo', () => {
    const sim = new Sim({ nodes: [node('users', 'client', { target: 'a', rps: 100 }), node('a', 'server', { concurrency: 8, serviceMs: 40, queueLimit: 200, machine: 'small' })] });
    for (let t = 1000; t <= 8000; t += 1000) {
      sim.advanceTo(t);
      sim.snapshot();
    }
    const small = sim.snapshot();
    sim.setParam('a', 'machine', 'large');
    for (let t = 9000; t <= 20_000; t += 1000) {
      sim.advanceTo(t);
      sim.snapshot();
    }
    const large = sim.snapshot();
    expect(sim.node('a')!.p.vcpu).toBe(8);
    expect(large.cost).toBeGreaterThan(small.cost);
    expect(large.p95!).toBeLessThan(small.p95! / 2);
  });
});

describe('RAM do cache e máquina por réplica', () => {
  const cached = (cache: NodeParams) =>
    run([
      node('users', 'client', { target: 'c', rps: 200, keys: 20_000, zipf: 0.9, respKb: 2 }),
      node('c', 'cache', { downstream: 'd', capacity: 20_000, ttlMs: 600_000, ...cache }),
      node('d', 'db', { concurrency: 32, serviceMs: 20 }),
    ], 30_000);

  it('a RAM limita quantos itens o cache guarda, e o acerto cai', () => {
    const big = cached({ ramGb: 32, itemKb: 500 });
    const small = cached({ ramGb: 1, itemKb: 500 });
    expect(small.nodes.c.res!.ram!).toBeLessThanOrEqual(1.01);
    expect(small.nodes.c.res!.ram!).toBeGreaterThan(0.9);
    expect(small.hitRate!).toBeLessThan(big.hitRate! - 0.1);
  });

  it('uma réplica numa máquina fraca vira o gargalo das leituras', () => {
    const cluster = (weak?: string) =>
      run([
        node('users', 'client', { target: 'app', rps: 400 }),
        node('app', 'server', { concurrency: 64, serviceMs: 5, readFrom: ['r1', 'r2'], writeTo: 'p' }),
        node('p', 'db', { concurrency: 4, serviceMs: 25 }),
        node('r1', 'db', { replicaOf: 'p', concurrency: 4, serviceMs: 25, machine: 'medium' }),
        node('r2', 'db', { replicaOf: 'p', concurrency: 4, serviceMs: 25, machine: weak ?? 'medium' }),
      ]);
    const even = cluster();
    const uneven = cluster('micro');
    expect(uneven.nodes.r2.bottleneck).toBe('cpu');
    expect(uneven.p95!).toBeGreaterThan(even.p95! * 2);
  });
});

describe('pool de conexões', () => {
  const apps = ['a1', 'a2'];
  const fleet = (app: NodeParams, dbp: NodeParams = {}) => [
    node('users', 'client', { target: 'lb', rps: 300 }),
    node('lb', 'lb', { targets: apps, strategy: 'least-conn' }),
    ...apps.map((id) => node(id, 'server', { concurrency: 32, serviceMs: 5, queueLimit: 100, downstream: 'db', ...app })),
    node('db', 'db', { concurrency: 200, serviceMs: 10, queueLimit: 200, ...dbp }),
  ];

  it('abrir conexão a cada pedido soma o connectMs à latência', () => {
    const plain = run(fleet({}));
    const connect = run(fleet({ connectMs: 30 }));
    expect(connect.p50!).toBeGreaterThan(plain.p50! + 20);
  });

  it('pool pequeno demais faz o app esperar e falhar com o banco folgado', () => {
    const s = run(fleet({ poolSize: 1 }));
    expect(s.errorRate).toBeGreaterThan(5);
    expect(s.nodes.a1.pool!.waiting).toBeGreaterThan(0);
  });

  it('soma dos pools acima do maxConnections deixa a última instância sem conexão', () => {
    const s = run(fleet({ poolSize: 30 }, { maxConnections: 40 }));
    expect(s.nodes.a1.pool!.size).toBe(30);
    expect(s.nodes.a2.pool!.size).toBe(10);
    const none = run(fleet({ poolSize: 40 }, { maxConnections: 40 }));
    expect(none.nodes.a2.pool!.size).toBe(0);
    expect(none.errorRate).toBeGreaterThan(30);
  });
});

describe('SLO', () => {
  const slo = { latencyMs: 200, target: 0.99, budgetWindowMs: 60_000 };
  it('sem SLO, as métricas ficam null', () => {
    const s = run(app({ rps: 50 }, {}));
    expect(s.sloGood).toBeNull();
    expect(s.burnRate).toBeNull();
  });
  it('fila conta como pedido ruim mesmo sem erro, e o orçamento fica negativo', () => {
    const sim = new Sim({ nodes: app({ rps: 135 }, { concurrency: 8, serviceMs: 60 }), slo });
    for (let t = 1000; t <= 20_000; t += 1000) {
      sim.advanceTo(t);
      sim.snapshot();
    }
    const s = sim.snapshot();
    expect(s.errorRate).toBe(0);
    expect(s.sloGood!).toBeLessThan(0.5);
    expect(s.burnRate!).toBeGreaterThan(10);
    expect(s.budgetLeft!).toBeLessThan(0);
  });
});

describe('sagas', () => {
  const saga = (orch: NodeParams) => [
    node('users', 'client', { target: 'o', rps: 50 }),
    node('o', 'server', { concurrency: 64, serviceMs: 5, pipeline: ['a', 'b'], queueLimit: 200, ...orch }),
    node('a', 'server', { concurrency: 16, serviceMs: 10 }),
    node('b', 'server', { concurrency: 16, serviceMs: 10, failRatio: 0.2 }),
  ];
  it('sem compensação, falha na etapa 2 deixa a etapa 1 aplicada', () => {
    const s = run(saga({}), 12_000);
    expect(s.inconsistentRate!).toBeGreaterThan(0.1);
  });
  it('com compensação, nada fica inconsistente e as compensações aparecem', () => {
    const s = run(saga({ compensate: true }), 12_000);
    expect(s.inconsistentRate).toBe(0);
    expect(s.compensationRate!).toBeGreaterThan(5);
  });
  it('pipeline sem regra de falha nem compensação não é saga', () => {
    const s = run([node('users', 'client', { target: 'o', rps: 20 }), node('o', 'server', { pipeline: ['a'] }), node('a', 'server', {})], 5000);
    expect(s.inconsistentRate).toBeNull();
  });
});
