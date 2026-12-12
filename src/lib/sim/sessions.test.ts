import { describe, expect, it } from 'vitest';
import { Sim } from './engine';
import type { NodeParams, NodeSpec, Scenario, Snapshot } from './types';
import fixtures from './__fixtures__/regression.json';

/**
 * Sessões, versões e garantias de leitura (ADR 0001, seção 2). Cenário-base:
 * users → app → (r1, r2, r3 | primário p), com o app folgado e cada banco ~160 leituras/s.
 */

const node = (id: string, kind: NodeSpec['kind'], params: NodeParams, down = false): NodeSpec => ({
  id,
  kind,
  label: id,
  x: 0,
  y: 0,
  params,
  down,
});
const DB: NodeParams = { concurrency: 4, serviceMs: 25 };

interface Cfg {
  client?: NodeParams;
  app?: NodeParams;
  lags?: number[];
  down?: string[];
  seed?: number;
  windowMs?: number;
}

const BASE: NodeParams = { rps: 150, writeRatio: 0.1, keys: 200, zipf: 1.2, sessions: 12, followReadMs: 0 };

function world(c: Cfg = {}) {
  const lags = c.lags ?? [100, 400, 800];
  const reps = lags.map((l, i) => node(`r${i + 1}`, 'db', { ...DB, replicaOf: 'p', lagMs: l }, c.down?.includes(`r${i + 1}`)));
  return new Sim({
    seed: c.seed ?? 7,
    windowMs: c.windowMs ?? 10_000,
    nodes: [
      node('users', 'client', { target: 'app', ...BASE, ...c.client }),
      node('app', 'server', { concurrency: 64, serviceMs: 5, readFrom: reps.map((r) => r.id), writeTo: 'p', ...c.app }),
      node('p', 'db', DB),
      ...reps,
    ],
  });
}

const run = (c: Cfg = {}, ms = 20_000) => {
  const s = world(c);
  s.advance(ms);
  return s.snapshot();
};

const num = (v: number | null) => {
  expect(v, 'métrica sem denominador (null)').not.toBeNull();
  return v as number;
};

/** Arredonda todos os números a 12 algarismos significativos (estruturas aninhadas). */
const round12 = (v: unknown): unknown =>
  typeof v === 'number'
    ? Number.isFinite(v)
      ? Number(v.toPrecision(12))
      : v
    : Array.isArray(v)
      ? v.map(round12)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round12(x)]))
        : v;

describe('regressão: sem os parâmetros novos, nada muda', () => {
  interface Case {
    name: string;
    scenario: Scenario;
    snaps: Snapshot[];
  }
  const cases = fixtures as unknown as Case[];

  it('as fixtures cobrem os 8 passos das 8 lições atuais', () => {
    expect(new Set(cases.map((c) => c.name.split('#')[0])).size).toBe(8);
    expect(cases.length).toBeGreaterThanOrEqual(40);
  });

  // As fixtures foram geradas com o motor ANTES da mudança (seed e passos das lições, snapshots em 4 s, 8 s e 12 s).
  it.each(cases.map((c) => [c.name, c] as const))('%s: snapshots idênticos', (_name, c) => {
    const sim = new Sim(c.scenario);
    for (const golden of c.snaps) {
      sim.advanceTo(golden.t);
      const now = sim.snapshot() as unknown as Record<string, unknown>;
      // métricas por nó criadas depois das fixtures (ADR 0008: jobP95; ADR 0009: res e bottleneck) não fazem parte da comparação
      for (const m of Object.values(now.nodes as Record<string, Record<string, unknown>>)) {
        delete m.jobP95;
        delete m.res;
        delete m.bottleneck;
      }
      // p50 por grupo (lição de CDN) também é posterior às fixtures
      for (const g of Object.values(now.byGroup as Record<string, Record<string, unknown>>)) delete g.p50;
      const kept: Record<string, unknown> = {};
      for (const k of Object.keys(golden)) kept[k] = now[k];
      // 12 algarismos significativos: a última casa do float muda com a versão do Node (ordem das somas no V8),
      // sem que o motor mude; diferença de verdade em qualquer métrica aparece muito antes disso
      expect(round12(kept)).toEqual(round12(golden));
      // sem sessão, as métricas de sessão ficam null; a do primário passa a existir sem mudar o resto
      expect(now.rywRate).toBeNull();
      expect(now.monotonicRate).toBeNull();
    }
  });

  it('sessions com rywMode off e sem followReadMs não muda nenhum número antigo (RNG separado)', () => {
    const old = (s: Snapshot) => ({ ...s, nodes: undefined, rywRate: 0, monotonicRate: 0, primaryReadRate: 0 });
    for (const readRouting of [undefined, 'round-robin' as const]) {
      const a = run({ client: { sessions: undefined }, app: { readRouting } });
      const b = run({ client: { sessions: 12 }, app: { readRouting } });
      expect(old(b)).toEqual(old(a));
      expect(b.primaryReadRate).toBe(a.primaryReadRate);
      expect(a.rywRate).toBeNull();
      expect(b.rywRate).not.toBeNull();
    }
  });

  it('primaryReadRate vale sem sessão e é 0 quando só réplicas leem', () => {
    const s = run({ client: { sessions: undefined } });
    expect(s.primaryReadRate).toBe(0);
    expect(s.rywRate).toBeNull();
    expect(s.monotonicRate).toBeNull();
  });
});

describe('garantias de sessão', () => {
  it('lagMs = 0 em todas as réplicas: nenhuma violação', () => {
    const s = run({ lags: [0, 0, 0], client: { followReadMs: 50 } });
    expect(num(s.rywRate)).toBe(0);
    expect(num(s.monotonicRate)).toBe(0);
    expect(s.staleRate).toBe(0);
  });

  it('mesmo lagMs fixo em todas e rodízio: monotonicRate = 0 (a posição só avança)', () => {
    for (const seed of [7, 8, 9]) {
      const s = run({ lags: [400, 400, 400], seed });
      expect(num(s.monotonicRate)).toBe(0);
      expect(s.staleRate!).toBeGreaterThan(0.1); // há leitura velha, só não há volta no tempo
    }
  });

  it('atrasos diferentes e rodízio: monotonicRate > 0; sticky sem queda: 0', () => {
    for (const seed of [7, 8, 9]) {
      const rr = run({ seed });
      const sticky = run({ seed, app: { readRouting: 'sticky' } });
      expect(num(rr.monotonicRate)).toBeGreaterThan(0.03);
      expect(num(sticky.monotonicRate)).toBe(0);
    }
  });

  it('followReadMs < lagMs sem garantia: rywRate > 0; primary-window ≥ maior lagMs: 0', () => {
    const client = { followReadMs: 100, writeRatio: 0.1, sessions: 200, zipf: 0.6, keys: 2000, rps: 250 };
    const lags = [300, 300, 300];
    const off = run({ client, lags });
    const win = run({ client, lags, app: { rywMode: 'primary-window', rywWindowMs: 300 } });
    expect(num(off.rywRate)).toBeGreaterThan(0.5);
    expect(num(win.rywRate)).toBe(0);
    // staleRate global fica baixo enquanto a sessão perde a própria escrita (passo 1 da lição)
    expect(off.staleRate!).toBeLessThan(0.2);
    expect(off.rywRate!).toBeGreaterThan(off.staleRate! * 4);
  });

  it('janela menor que o tempo até a releitura não protege (as violações voltam)', () => {
    const client = { followReadMs: 100, sessions: 200, zipf: 0.6, keys: 2000, rps: 250 };
    const lags = [300, 300, 300];
    const short = run({ client, lags, app: { rywMode: 'primary-window', rywWindowMs: 50 } });
    expect(num(short.rywRate)).toBeGreaterThan(0.5);
  });

  it('caught-up: rywRate = 0 e menos leitura no primário que primary-window com janela = maior atraso', () => {
    const client = { followReadMs: 100, writeRatio: 0.05, rps: 120 };
    for (const seed of [7, 8, 9]) {
      const cu = run({ client, seed, app: { rywMode: 'caught-up' } });
      const win = run({ client, seed, app: { rywMode: 'primary-window', rywWindowMs: 800 } });
      expect(num(cu.rywRate)).toBe(0);
      expect(num(win.rywRate)).toBe(0);
      expect(num(cu.primaryReadRate)).toBeLessThan(num(win.primaryReadRate) * 0.5);
    }
  });

  it('caught-up com todas as réplicas atrasadas manda tudo ao primário', () => {
    const s = run({ lags: [3000, 3000, 3000], client: { followReadMs: 100, writeRatio: 0.2 }, app: { rywMode: 'caught-up' } });
    expect(num(s.rywRate)).toBe(0);
    expect(num(s.primaryReadRate)).toBeGreaterThan(0.5);
  });

  it('caught-up sozinho (rodízio) não garante leituras monotônicas; com sticky o resíduo é bem menor', () => {
    const client = { followReadMs: 100, writeRatio: 0.05, rps: 120 };
    let rr = 0;
    let sticky = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      rr += num(run({ client, seed, app: { rywMode: 'caught-up' } }).monotonicRate);
      sticky += num(run({ client, seed, app: { rywMode: 'caught-up', readRouting: 'sticky' } }).monotonicRate);
    }
    expect(rr / 5).toBeGreaterThan(0.015);
    expect(sticky / 5).toBeLessThan(rr / 5 / 3);
  });

  it('sticky não resolve read-your-writes', () => {
    const client = { followReadMs: 100 };
    const s = run({ client, app: { readRouting: 'sticky' } });
    expect(num(s.rywRate)).toBeGreaterThan(0.1);
  });
});

describe('sticky com réplica fora', () => {
  it('sem erro de leitura, e só as sessões da réplica morta trocam de réplica', () => {
    const sim = world({ app: { readRouting: 'sticky' }, client: { sessions: 12 }, windowMs: 5000 });
    const hits = { before: new Map<number, Set<string>>(), after: new Map<number, Set<string>>() };
    let phase: 'before' | 'after' = 'before';
    for (const id of ['r1', 'r2', 'r3']) {
      const n = sim.node(id)!;
      const orig = n.handle.bind(n);
      n.handle = (req, reply) => {
        if (req.session !== undefined) {
          const m = hits[phase];
          if (!m.has(req.session)) m.set(req.session, new Set());
          m.get(req.session)!.add(id);
        }
        orig(req, reply);
      };
    }
    sim.advance(10_000);
    phase = 'after';
    sim.setDown('r2', true);
    const handled = (id: string) => sim.node(id)!.c.handled;
    const [h1, h3] = [handled('r1'), handled('r3')];
    sim.advance(10_000);

    // (só as requisições em voo no instante da queda morrem; a janela de 5 s já as descartou)
    const snap = sim.snapshot();
    expect(snap.errorRate).toBe(0);
    for (let s = 0; s < 12; s++) {
      const preferred = `r${(s % 3) + 1}`;
      expect([...hits.before.get(s)!], `sessão ${s} antes`).toEqual([preferred]);
      // r2 morreu: suas sessões vão para a próxima viva na ordem (r3); as outras não se mexem
      expect([...hits.after.get(s)!], `sessão ${s} depois`).toEqual([preferred === 'r2' ? 'r3' : preferred]);
    }
    // a vizinha absorve a carga extra
    expect(handled('r3') - h3).toBeGreaterThan((handled('r1') - h1) * 1.5);
  });

  it('com todas as réplicas fora a leitura falha (sem inventar réplica)', () => {
    const s = run({ app: { readRouting: 'sticky' }, down: ['r1', 'r2', 'r3'] }, 5000);
    expect(s.errorRate).toBeGreaterThan(50);
  });

  it('sticky com uma réplica que sobe e desce volta à preferida', () => {
    const sim = world({ app: { readRouting: 'sticky' }, windowMs: 3000 });
    sim.advance(3000);
    sim.setDown('r1', true);
    sim.advance(3000);
    sim.setDown('r1', false);
    const h = sim.node('r1')!.c.handled;
    sim.advance(5000);
    expect(sim.snapshot().errorRate).toBe(0);
    expect((sim.node('r1')!.c.handled - h) / 5).toBeGreaterThan(30); // ~45 leituras/s, como antes da queda
  });
});

describe('primary-window com o primário fora', () => {
  /** Conta as leituras que falham no app e o instante delas. */
  function withPrimaryDown(app: NodeParams) {
    const sim = world({ app, client: { sessions: 20, writeRatio: 0.1, rps: 80 } });
    const app$ = sim.node('app')!;
    const fails: { t: number; code?: string }[] = [];
    const orig = app$.handle.bind(app$);
    app$.handle = (req, reply) =>
      orig(req, (ok, code) => {
        if (!ok && req.kind === 'read' && sim.isDown('p')) fails.push({ t: sim.now, code });
        reply(ok, code);
      });
    sim.advance(10_000);
    sim.setDown('p', true);
    sim.advance(8000);
    return fails;
  }

  it('as leituras dentro da janela falham com down; depois da janela voltam às réplicas', () => {
    const fails = withPrimaryDown({ rywMode: 'primary-window', rywWindowMs: 2000 });
    const early = fails.filter((f) => f.t < 10_000 + 2500);
    const late = fails.filter((f) => f.t >= 10_000 + 2500);
    expect(early.length).toBeGreaterThan(5);
    expect(fails.every((f) => f.code === 'down')).toBe(true);
    expect(late.length).toBe(0);
  });

  it('sem a garantia (off) ou com janela 0, ler não depende do primário', () => {
    expect(withPrimaryDown({ rywMode: 'off' }).length).toBe(0);
    expect(withPrimaryDown({ rywMode: 'primary-window', rywWindowMs: 0 }).length).toBe(0);
  });

  it('caught-up: só falha a leitura sem réplica em dia (cai no primário)', () => {
    const fails = withPrimaryDown({ rywMode: 'caught-up' });
    expect(fails.every((f) => f.code === 'down')).toBe(true);
    // com lags de 100 a 800 ms, as réplicas alcançam a última escrita em poucas centenas de ms
    expect(fails.filter((f) => f.t >= 10_000 + 2500).length).toBe(0);
  });
});

describe('controle ao vivo e carga', () => {
  it('mudar rywMode e rywWindowMs ao vivo muda as métricas sem reiniciar', () => {
    const sim = world({ client: { followReadMs: 100 } });
    sim.advance(15_000);
    const off = sim.snapshot();
    sim.setParam('app', 'rywMode', 'primary-window');
    sim.setParam('app', 'rywWindowMs', 1000);
    sim.advance(15_000); // a janela móvel (10 s) esvazia o passado
    const on = sim.snapshot();
    expect(sim.now).toBe(30_000);
    expect(num(off.rywRate)).toBeGreaterThan(0.1);
    expect(num(on.rywRate)).toBe(0);
    expect(num(on.primaryReadRate)).toBeGreaterThan(0.3);
  });

  it('mudar readRouting ao vivo: sticky zera as voltas no tempo', () => {
    const sim = world();
    sim.advance(15_000);
    expect(num(sim.snapshot().monotonicRate)).toBeGreaterThan(0.03);
    sim.setParam('app', 'readRouting', 'sticky');
    sim.advance(15_000);
    expect(num(sim.snapshot().monotonicRate)).toBe(0);
  });

  it('followReadMs soma carga: cada escrita confirmada gera uma leitura (≈ rps × (1 + writeRatio))', () => {
    const off = run({ client: { followReadMs: 0, writeRatio: 0.2 } });
    const on = run({ client: { followReadMs: 100, writeRatio: 0.2 } });
    expect(on.offered / off.offered).toBeGreaterThan(1.12);
    expect(on.offered / off.offered).toBeLessThan(1.28);
  });

  it('métricas por nó: réplicas expõem ryw e monotonic só quando há sessão', () => {
    const withS = run({ client: { followReadMs: 100 } });
    for (const id of ['r1', 'r2', 'r3']) {
      expect(withS.nodes[id].ryw).not.toBeUndefined();
      expect(withS.nodes[id].monotonic).not.toBeUndefined();
    }
    expect(withS.nodes.r3.ryw!).toBeGreaterThan(withS.nodes.r1.ryw!); // r3 (800 ms) perde mais que r1 (100 ms)
    const without = run({ client: { sessions: undefined } });
    expect(without.nodes.r1.ryw).toBeUndefined();
  });

  it('lagMs ao vivo: aumentar o atraso faz a réplica "voltar no tempo", mesmo com sticky', () => {
    const sim = world({ app: { readRouting: 'sticky' }, lags: [100, 100, 100], windowMs: 1500 });
    sim.advance(15_000);
    expect(num(sim.snapshot().monotonicRate)).toBe(0);
    for (const id of ['r1', 'r2', 'r3']) sim.setParam(id, 'lagMs', 1200);
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      sim.advance(100);
      peak = Math.max(peak, sim.snapshot().monotonicRate ?? 0);
    }
    expect(peak).toBeGreaterThan(0);
  });
});

describe('determinismo e limites', () => {
  it('a mesma seed dá o mesmo resultado com sessões (todos os modos); outra seed, outro', () => {
    const modes: NodeParams[] = [
      {},
      { readRouting: 'sticky' },
      { rywMode: 'primary-window', rywWindowMs: 500 },
      { rywMode: 'caught-up', readRouting: 'sticky' },
    ];
    for (const app of modes) {
      const a = run({ app, client: { followReadMs: 100 } });
      const b = run({ app, client: { followReadMs: 100 } });
      expect(b).toEqual(a);
    }
    const x = run({ client: { followReadMs: 100 }, seed: 1 });
    const y = run({ client: { followReadMs: 100 }, seed: 2 });
    expect(x.rywRate).not.toBe(y.rywRate);
  });

  it('o histórico por chave e o estado de sessão ficam limitados', () => {
    const sim = world({ client: { rps: 400, writeRatio: 0.5, keys: 20, zipf: 0.5, sessions: 50 } });
    sim.advance(60_000);
    const hist = (sim.node('p') as unknown as { history: Map<number, unknown[]> }).history;
    const maxLen = Math.max(...[...hist.values()].map((h) => h.length));
    // maior lagMs 800 + margem 1000 ms, ~10 escritas/s por chave: bem abaixo do teto de 64
    expect(maxLen).toBeLessThan(64);
    const sessions = (sim as unknown as { sessions: Map<string, unknown> }).sessions;
    expect(sessions.size).toBeLessThanOrEqual(50);
  });
});
