import { EventHeap } from './heap';
import { expo, mulberry32, percentile, serviceTime, zipfSampler } from './random';
import type {
  Hop,
  NodeKind,
  NodeMetrics,
  NodeParams,
  NodeSpec,
  Reply,
  ReplyCode,
  Req,
  ReqKind,
  Scenario,
  Snapshot,
} from './types';

export const DEFAULTS: Record<NodeKind, NodeParams> = {
  client: {
    rps: 60,
    writeRatio: 0,
    heavyRatio: 0,
    keys: 2000,
    zipf: 1,
    timeoutMs: 2000,
    retry: 'none',
    maxAttempts: 3,
    netMs: 20,
  },
  lb: { strategy: 'round-robin', lbMs: 1, healthChecks: false, checkEveryMs: 400, unhealthyAfter: 2, costPerMonth: 20 },
  server: { concurrency: 4, serviceMs: 40, heavyFactor: 12, writeFactor: 1.5, queueLimit: 64, costPerMonth: 140 },
  db: { concurrency: 8, serviceMs: 25, heavyFactor: 4, writeFactor: 2, queueLimit: 200, costPerMonth: 400, lagMs: 0 },
  worker: { concurrency: 2, serviceMs: 200, heavyFactor: 1, writeFactor: 1, queueLimit: 0, costPerMonth: 90 },
  cache: { capacity: 200, ttlMs: 30_000, hitMs: 1, costPerMonth: 60 },
  queue: { maxBacklog: 5000, enqueueMs: 2, costPerMonth: 30 },
  limiter: { enabled: true, perClientRps: 20, burst: 20 },
};

const INTERNAL_HOP_MS = 1;

interface Completion {
  t: number;
  lat: number;
  ok: boolean;
  group: string;
  attempts: number;
}

/** Contadores cumulativos por nó; métricas por nó são deltas entre snapshots. */
interface Counters {
  handled: number;
  busyIntegral: number;
  hits: number;
  misses: number;
  stale: number;
  reads: number;
  limited: number;
}

abstract class SimNode {
  down: boolean;
  c: Counters = { handled: 0, busyIntegral: 0, hits: 0, misses: 0, stale: 0, reads: 0, limited: 0 };
  constructor(
    readonly sim: Sim,
    readonly spec: NodeSpec,
  ) {
    this.down = !!spec.down;
  }
  get id() {
    return this.spec.id;
  }
  get p(): NodeParams {
    return this.spec.params;
  }
  abstract handle(req: Req, reply: Reply): void;
  /** Chamado quando o nó cai ou volta. */
  setDown(down: boolean) {
    this.down = down;
  }
  start() {}
  queueLen() {
    return 0;
  }
  busy() {
    return 0;
  }
  capacity() {
    return 1;
  }
}

/** Servidor, banco ou worker: N slots de execução + fila limitada. */
class Station extends SimNode {
  private running = new Set<{ reply: Reply }>();
  private waiting: { req: Req; reply: Reply }[] = [];
  private lastTouch = 0;
  private rr = 0;
  /** db primário: último instante em que cada chave foi escrita. */
  lastWrite = new Map<number, number>();

  busy() {
    return this.running.size;
  }
  capacity() {
    return this.p.concurrency ?? 1;
  }
  queueLen() {
    return this.waiting.length;
  }
  hasFree() {
    return !this.down && this.running.size < this.capacity();
  }

  private touch() {
    const now = this.sim.now;
    this.c.busyIntegral += this.running.size * (now - this.lastTouch);
    this.lastTouch = now;
  }

  handle(req: Req, reply: Reply) {
    if (this.down) return reply(false, 'down');
    this.c.handled++;
    if (this.running.size < this.capacity()) this.run(req, reply);
    else if (this.waiting.length < (this.p.queueLimit ?? 0)) this.waiting.push({ req, reply });
    else reply(false, '503');
  }

  private run(req: Req, reply: Reply) {
    this.touch();
    const job = { reply };
    this.running.add(job);
    const p = this.p;
    const factor = req.kind === 'heavy' ? (p.heavyFactor ?? 1) : req.kind === 'write' ? (p.writeFactor ?? 1) : 1;
    const dur = serviceTime(this.sim.rng, (p.serviceMs ?? 10) * factor);

    const finish = (ok: boolean, code?: ReplyCode) => {
      if (!this.running.has(job)) return; // morreu no meio (crash)
      this.touch();
      this.running.delete(job);
      if (ok) this.afterWork(req);
      reply(ok, code);
      this.pump();
    };

    this.sim.after(dur, () => {
      if (!this.running.has(job)) return;
      const next = this.route(req);
      if (!next) return finish(true);
      this.sim.send(this.id, next, req, finish);
    });
  }

  private afterWork(req: Req) {
    if (this.spec.kind !== 'db') return;
    if (req.kind === 'write') this.lastWrite.set(req.key, this.sim.now);
    else if (this.p.replicaOf) {
      this.c.reads++;
      const primary = this.sim.node(this.p.replicaOf) as Station | undefined;
      const w = primary?.lastWrite.get(req.key);
      if (w !== undefined && this.sim.now - w < (this.p.lagMs ?? 0)) this.c.stale++;
    } else this.c.reads++;
  }

  private route(req: Req): string | undefined {
    const p = this.p;
    if (req.kind === 'write' && p.writeTo) return p.writeTo;
    if (req.kind !== 'write' && p.readFrom?.length) {
      const alive = p.readFrom.filter((id) => !this.sim.node(id)?.down);
      const pool = alive.length ? alive : p.readFrom;
      return pool[this.rr++ % pool.length];
    }
    return p.downstream;
  }

  private pump() {
    while (this.running.size < this.capacity() && this.waiting.length) {
      const w = this.waiting.shift()!;
      this.run(w.req, w.reply);
    }
  }

  setDown(down: boolean) {
    if (down && !this.down) {
      this.touch();
      const dead = [...this.running, ...this.waiting];
      this.running.clear();
      this.waiting = [];
      for (const j of dead) j.reply(false, 'down');
    }
    super.setDown(down);
  }

  utilIntegral() {
    this.touch();
    return this.c.busyIntegral;
  }
}

class LoadBalancer extends SimNode {
  private rr = 0;
  active = new Map<string, number>();
  healthy = new Map<string, boolean>();
  private fails = new Map<string, number>();

  start() {
    for (const t of this.p.targets ?? []) {
      this.active.set(t, 0);
      this.healthy.set(t, true);
    }
    const loop = () => {
      if (this.p.healthChecks && !this.down) {
        for (const t of this.p.targets ?? []) {
          const target = this.sim.node(t);
          const alive = !!target && !target.down;
          this.sim.emit({ from: this.id, to: t, kind: 'ping', dir: 'req', ok: alive, t: this.sim.now });
          const f = alive ? 0 : (this.fails.get(t) ?? 0) + 1;
          this.fails.set(t, f);
          this.healthy.set(t, alive || f < (this.p.unhealthyAfter ?? 2));
        }
      } else if (!this.p.healthChecks) {
        for (const t of this.p.targets ?? []) this.healthy.set(t, true);
      }
      this.sim.after(this.p.checkEveryMs ?? 400, loop);
    };
    this.sim.after(0, loop);
  }

  private pick(): string | undefined {
    const pool = (this.p.targets ?? []).filter((t) => this.healthy.get(t) !== false);
    if (!pool.length) return undefined;
    const act = (t: string) => this.active.get(t) ?? 0;
    switch (this.p.strategy) {
      case 'random':
        return pool[Math.floor(this.sim.rng() * pool.length)];
      case 'p2c': {
        const a = pool[Math.floor(this.sim.rng() * pool.length)];
        const b = pool[Math.floor(this.sim.rng() * pool.length)];
        return act(a) <= act(b) ? a : b;
      }
      case 'least-conn': {
        const start = this.rr++;
        let best = pool[start % pool.length];
        for (let i = 1; i < pool.length; i++) {
          const t = pool[(start + i) % pool.length];
          if (act(t) < act(best)) best = t;
        }
        return best;
      }
      default:
        return pool[this.rr++ % pool.length];
    }
  }

  handle(req: Req, reply: Reply) {
    if (this.down) return reply(false, 'lb-down');
    this.c.handled++;
    const t = this.pick();
    if (!t) return reply(false, '503');
    this.active.set(t, (this.active.get(t) ?? 0) + 1);
    this.sim.after(this.p.lbMs ?? 0, () =>
      this.sim.send(this.id, t, req, (ok, code) => {
        this.active.set(t, Math.max(0, (this.active.get(t) ?? 1) - 1));
        reply(ok, code);
      }),
    );
  }
}

class Cache extends SimNode {
  /** Map preserva ordem de inserção → LRU barato (delete + set ao acessar). */
  private store = new Map<number, number>();

  queueLen() {
    return this.store.size;
  }

  handle(req: Req, reply: Reply) {
    const down = this.p.downstream;
    if (!down) return reply(false, '503');
    this.c.handled++;
    if (this.down) return this.sim.send(this.id, down, req, reply); // bypass: tudo vai ao banco
    if (req.kind === 'write') {
      this.store.delete(req.key);
      return this.sim.send(this.id, down, req, reply);
    }
    const exp = this.store.get(req.key);
    if (exp !== undefined && exp > this.sim.now) {
      this.c.hits++;
      this.store.delete(req.key);
      this.store.set(req.key, exp);
      return this.sim.after(this.p.hitMs ?? 1, () => reply(true));
    }
    this.c.misses++;
    this.sim.send(this.id, down, req, (ok, code) => {
      if (ok && !this.down && (this.p.capacity ?? 0) > 0) {
        this.store.delete(req.key);
        this.store.set(req.key, this.sim.now + (this.p.ttlMs ?? 0));
        while (this.store.size > (this.p.capacity ?? 0)) {
          this.store.delete(this.store.keys().next().value!);
        }
      }
      reply(ok, code);
    });
  }

  setDown(down: boolean) {
    if (down) this.store.clear(); // cache volta vazio (cold start)
    super.setDown(down);
  }
}

class Queue extends SimNode {
  private backlog: { req: Req; enq: number }[] = [];
  private inflight = 0;

  queueLen() {
    return this.backlog.length;
  }

  handle(req: Req, reply: Reply) {
    if (this.down) return reply(false, 'down');
    if (this.backlog.length >= (this.p.maxBacklog ?? Infinity)) return reply(false, 'full');
    this.c.handled++;
    this.backlog.push({ req, enq: this.sim.now });
    this.sim.after(this.p.enqueueMs ?? 1, () => reply(true));
    this.dispatch();
  }

  private dispatch() {
    const w = this.sim.node(this.p.worker ?? '') as Station | undefined;
    if (!w) return;
    while (this.backlog.length && !w.down && this.inflight < w.capacity()) {
      const item = this.backlog.shift()!;
      this.inflight++;
      this.sim.send(this.id, w.id, { ...item.req, kind: item.req.kind }, (ok) => {
        this.inflight--;
        if (ok) this.sim.recordJob(this.sim.now - item.req.born);
        else this.backlog.unshift(item); // at-least-once: volta para a fila
        this.sim.after(ok ? 0 : 50, () => this.dispatch());
      });
    }
  }

  start() {
    // Re-tenta despachar periodicamente (ex.: worker voltou depois de cair).
    const loop = () => {
      this.dispatch();
      this.sim.after(100, loop);
    };
    this.sim.after(100, loop);
  }
}

class Limiter extends SimNode {
  private buckets = new Map<string, { tokens: number; at: number }>();

  handle(req: Req, reply: Reply) {
    const down = this.p.downstream;
    if (!down) return reply(false, '503');
    this.c.handled++;
    if (this.p.enabled) {
      const rate = this.p.perClientRps ?? 10;
      const burst = this.p.burst ?? rate;
      const b = this.buckets.get(req.origin) ?? { tokens: burst, at: this.sim.now };
      b.tokens = Math.min(burst, b.tokens + ((this.sim.now - b.at) / 1000) * rate);
      b.at = this.sim.now;
      this.buckets.set(req.origin, b);
      if (b.tokens < 1) {
        this.c.limited++;
        return reply(false, '429');
      }
      b.tokens -= 1;
    }
    this.sim.send(this.id, down, req, reply);
  }
}

class Client extends SimNode {
  private nextKey!: () => number;
  private logical = 0;

  start() {
    this.nextKey = zipfSampler(this.p.keys ?? 1000, this.p.zipf ?? 1, this.sim.rng);
    const loop = () => {
      const rps = this.p.rps ?? 0;
      if (rps <= 0 || this.down) return this.sim.after(100, loop);
      this.fire();
      this.sim.after(expo(this.sim.rng, 1000 / rps), loop);
    };
    this.sim.after(expo(this.sim.rng, 1000 / Math.max(1, this.p.rps ?? 1)), loop);
  }

  handle(_req: Req, reply: Reply) {
    reply(false, '503');
  }

  private fire() {
    const r = this.sim.rng();
    const kind: ReqKind =
      r < (this.p.heavyRatio ?? 0) ? 'heavy' : r < (this.p.heavyRatio ?? 0) + (this.p.writeRatio ?? 0) ? 'write' : 'read';
    const born = this.sim.now;
    const logicalId = ++this.logical;
    const key = this.nextKey();
    this.attempt({ id: this.sim.nextId(), logicalId, origin: this.id, kind, key, born, attempt: 1 });
  }

  private attempt(req: Req) {
    let settled = false;
    const settle = (ok: boolean) => {
      if (settled) return;
      settled = true;
      const p = this.p;
      if (!ok && p.retry !== 'none' && req.attempt < (p.maxAttempts ?? 1)) {
        const delay = p.retry === 'immediate' ? 0 : 100 * 2 ** (req.attempt - 1) * (0.5 + this.sim.rng());
        this.sim.after(delay, () => this.attempt({ ...req, id: this.sim.nextId(), attempt: req.attempt + 1 }));
        return;
      }
      this.sim.recordFinal({
        t: this.sim.now,
        lat: this.sim.now - req.born,
        ok,
        group: this.spec.group ?? 'default',
        attempts: req.attempt,
      });
    };
    this.sim.recordAttempt();
    const target = this.p.target;
    if (!target) return settle(false);
    this.sim.after(this.p.timeoutMs ?? 2000, () => settle(false));
    this.sim.send(this.id, target, req, (ok) => settle(ok));
  }
}

const KINDS: Record<NodeKind, new (sim: Sim, spec: NodeSpec) => SimNode> = {
  client: Client,
  lb: LoadBalancer,
  server: Station,
  db: Station,
  worker: Station,
  cache: Cache,
  queue: Queue,
  limiter: Limiter,
};

export class Sim {
  now = 0;
  rng: () => number;
  attempts = 0;
  readonly windowMs: number;
  private heap = new EventHeap();
  private nodes = new Map<string, SimNode>();
  private finals: Completion[] = [];
  private jobs: { t: number; lat: number }[] = [];
  private ids = 0;
  private hopSink: Hop[] = [];
  private prev = new Map<string, { t: number; c: Counters; util: number; rps: number }>();

  constructor(scenario: Scenario) {
    this.rng = mulberry32(scenario.seed ?? 7);
    this.windowMs = scenario.windowMs ?? 3000;
    for (const raw of scenario.nodes) {
      const spec: NodeSpec = { ...raw, params: { ...DEFAULTS[raw.kind], ...raw.params } };
      this.nodes.set(spec.id, new KINDS[spec.kind](this, spec));
    }
    for (const n of this.nodes.values()) n.start();
  }

  node(id: string) {
    return this.nodes.get(id);
  }
  nextId() {
    return ++this.ids;
  }

  after(dt: number, fn: () => void) {
    this.heap.push(this.now + Math.max(0, dt), fn);
  }

  emit(h: Hop) {
    if (this.hopSink.length < 4000) this.hopSink.push(h);
  }

  /** Esvazia os saltos acumulados desde a última chamada (para animação). */
  drainHops(): Hop[] {
    const h = this.hopSink;
    this.hopSink = [];
    return h;
  }

  private hopMs(from: string) {
    const n = this.nodes.get(from);
    return n?.spec.kind === 'client' ? (n.p.netMs ?? 20) : INTERNAL_HOP_MS;
  }

  /** Envia `req` de `from` para `to`, simulando latência de rede de ida e volta. */
  send(from: string, to: string, req: Req, reply: Reply) {
    const target = this.nodes.get(to);
    const leg = this.hopMs(from);
    const kind = this.nodes.get(from)?.spec.kind === 'queue' ? 'job' : req.kind;
    this.emit({ from, to, kind, dir: 'req', ok: true, t: this.now });
    this.after(leg, () => {
      if (!target) return this.after(leg, () => reply(false, 'down'));
      target.handle(req, (ok, code) => {
        this.emit({ from: to, to: from, kind, dir: 'res', ok, t: this.now });
        this.after(leg, () => reply(ok, code));
      });
    });
  }

  recordAttempt() {
    this.attempts++;
  }
  recordFinal(c: Completion) {
    this.finals.push(c);
  }
  recordJob(lat: number) {
    this.jobs.push({ t: this.now, lat });
  }

  /** Avança a simulação até `t` (ms), processando todos os eventos no caminho. */
  advanceTo(t: number) {
    for (;;) {
      const e = this.heap.peek();
      if (!e || e.t > t) break;
      this.heap.pop();
      this.now = e.t;
      e.fn();
    }
    this.now = t;
  }
  advance(dt: number) {
    this.advanceTo(this.now + dt);
  }

  // ---- controle em tempo real ------------------------------------------------

  setParam<K extends keyof NodeParams>(id: string, key: K, value: NodeParams[K]) {
    const n = this.nodes.get(id);
    if (n) n.spec.params[key] = value;
  }
  getParam<K extends keyof NodeParams>(id: string, key: K): NodeParams[K] | undefined {
    return this.nodes.get(id)?.spec.params[key];
  }
  setDown(id: string, down: boolean) {
    this.nodes.get(id)?.setDown(down);
  }
  isDown(id: string) {
    return !!this.nodes.get(id)?.down;
  }

  // ---- métricas --------------------------------------------------------------

  snapshot(): Snapshot {
    const now = this.now;
    const from = now - this.windowMs;
    this.finals = this.finals.filter((f) => f.t > from);
    this.jobs = this.jobs.filter((j) => j.t > from);

    const span = Math.min(this.windowMs, Math.max(now, 1)) / 1000;
    const all = this.finals;
    const okCount = all.filter((f) => f.ok).length;
    const lats = all.map((f) => f.lat).sort((a, b) => a - b);

    const byGroup: Snapshot['byGroup'] = {};
    for (const g of new Set(all.map((f) => f.group))) {
      const fs = all.filter((f) => f.group === g);
      const ok = fs.filter((f) => f.ok).length;
      byGroup[g] = {
        errorRate: fs.length ? ((fs.length - ok) / fs.length) * 100 : 0,
        throughput: ok / span,
        p95: percentile(fs.map((f) => f.lat).sort((a, b) => a - b), 95),
      };
    }


    const nodes: Record<string, NodeMetrics> = {};
    let cost = 0;
    let hits = 0;
    let misses = 0;
    let stale = 0;
    let reads = 0;
    let backlog: number | null = null;
    let dbRps = 0;

    for (const n of this.nodes.values()) {
      const prev = this.prev.get(n.id) ?? { t: 0, c: { ...EMPTY }, util: 0, rps: 0 };
      if (n instanceof Station) n.utilIntegral();
      const dt = Math.max(1, now - prev.t);
      const d = (k: keyof Counters) => n.c[k] - prev.c[k];
      const instUtil = n instanceof Station ? d('busyIntegral') / (dt * n.capacity()) : 0;
      const instRps = (d('handled') / dt) * 1000;
      const a = prev.t === 0 ? 1 : 0.45;
      const util = prev.util + (instUtil - prev.util) * a;
      const rps = prev.rps + (instRps - prev.rps) * a;
      this.prev.set(n.id, { t: now, c: { ...n.c }, util, rps });

      const m: NodeMetrics = { util: Math.min(1, util), queue: n.queueLen(), rps, down: n.down };
      if (n instanceof LoadBalancer) {
        m.active = [...n.active.values()].reduce((s, v) => s + v, 0);
      }
      if (n instanceof Cache) {
        const h = d('hits');
        const mi = d('misses');
        m.hitRate = h + mi ? h / (h + mi) : 0;
        hits += h;
        misses += mi;
      }
      if (n.spec.kind === 'db') {
        dbRps += rps;
        if (n.p.replicaOf) {
          m.stale = d('reads') ? d('stale') / d('reads') : 0;
          stale += d('stale');
        }
        reads += d('reads');
      }
      if (n instanceof Queue) {
        m.backlog = n.queueLen();
        backlog = (backlog ?? 0) + n.queueLen();
      }
      if (n instanceof Limiter) m.limited = (d('limited') / dt) * 1000;
      // custo do que está ligado: desligar um reserva economiza; ligar custa.
      cost += n.spec.kind === 'client' || n.down ? 0 : (n.p.costPerMonth ?? 0);
      nodes[n.id] = m;
    }
    for (const n of this.nodes.values()) {
      if (n instanceof LoadBalancer) {
        for (const [t, h] of n.healthy) if (nodes[t]) nodes[t].healthy = h;
      }
    }

    const jobLats = this.jobs.map((j) => j.lat).sort((a, b) => a - b);

    return {
      t: now,
      offered: all.length / span,
      throughput: okCount / span,
      errorRate: all.length ? ((all.length - okCount) / all.length) * 100 : 0,
      p50: percentile(lats, 50),
      p95: percentile(lats, 95),
      p99: percentile(lats, 99),
      // tentativas por requisição lógica concluída (robusto mesmo com latência > janela)
      amplification: all.length ? all.reduce((a, f) => a + f.attempts, 0) / all.length : 1,
      cost,
      hitRate: hits + misses ? hits / (hits + misses) : null,
      staleRate: reads ? stale / reads : null,
      backlog,
      jobLatency: percentile(jobLats, 95),
      dbRps,
      byGroup,
      nodes,
    };
  }
}

const EMPTY: Counters = { handled: 0, busyIntegral: 0, hits: 0, misses: 0, stale: 0, reads: 0, limited: 0 };

/** Arestas derivadas dos parâmetros — o autor não precisa declarar links à mão. */
export interface Edge {
  from: string;
  to: string;
  style: 'sync' | 'async' | 'repl';
}

export function edgesOf(scn: Scenario): Edge[] {
  const out: Edge[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string | undefined, style: Edge['style'] = 'sync') => {
    if (!to) return;
    const k = `${from}>${to}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ from, to, style });
  };
  for (const n of scn.nodes) {
    const p = n.params;
    add(n.id, p.target);
    for (const t of p.targets ?? []) add(n.id, t);
    add(n.id, p.downstream);
    for (const t of p.readFrom ?? []) add(n.id, t);
    add(n.id, p.writeTo);
    add(n.id, p.worker, 'async');
    if (p.replicaOf) add(p.replicaOf, n.id, 'repl');
  }
  return out;
}
