import { EventHeap } from './heap';
import { MACHINE_FIELDS, machineParams } from './machines';
import { expo, mulberry32, percentile, serviceTime, zipfSampler } from './random';
import type {
  BreakerState,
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
  ShardStrategy,
  Slo,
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
/** Varredura: ~2 µs por linha lida (1 milhão de linhas ≈ 2 s). */
const SCAN_US_PER_ROW = 2;
/** Índice (árvore B): ~0,1 ms por nível; log2(1 milhão) ≈ 20 níveis ≈ 2 ms. */
const INDEX_MS_PER_LEVEL = 0.1;

// ---- limites do rastreamento de sessão e do histórico de versões ------------------
/** Histórico por chave no primário: sobra além do maior `lagMs` das réplicas (ms). */
const HISTORY_MARGIN_MS = 1000;
/** Teto de entradas do histórico por chave (a mais antiga cai primeiro). */
const HISTORY_MAX_PER_KEY = 64;
/** Sessões rastreadas ao mesmo tempo (as menos usadas caem primeiro). */
const MAX_TRACKED_SESSIONS = 20_000;
/** Sessão sem uso por este tempo de simulação é esquecida. */
const SESSION_IDLE_MS = 120_000;
/** Chaves lembradas por sessão em `ownWrites` e em `seen` (a mais antiga cai primeiro). */
const MAX_KEYS_PER_SESSION = 256;
/** Constante que separa o RNG das sessões do RNG principal (`seed ^ SESSION_STREAM`). */
const SESSION_STREAM = 0x5e5510;

/** Estado de uma sessão (origin + id), vive no `Sim`. Só existe quando o cliente tem `sessions`. */
interface SessionState {
  /** Último uso (tempo de simulação), para a poda por idade. */
  touched: number;
  /** Instante da última escrita commitada da sessão, em qualquer chave (-Infinity se ainda não escreveu). */
  lastTs: number;
  /** Última versão que a sessão escreveu em cada chave. */
  ownWrites: Map<number, number>;
  /** Maior versão que a sessão já leu em cada chave. */
  seen: Map<number, number>;
}

/** Uma leitura concluída num db (janela móvel). Contadores 0/1 para somar rápido. */
interface ReadEvent {
  t: number;
  node: string;
  primary: 0 | 1;
  sess: 0 | 1;
  rywDen: 0 | 1;
  rywNum: 0 | 1;
  monoDen: 0 | 1;
  monoNum: 0 | 1;
}

const setCapped = (m: Map<number, number>, k: number, v: number) => {
  m.delete(k); // reinsere no fim: a ordem do Map vira "mais antigo primeiro"
  m.set(k, v);
  if (m.size > MAX_KEYS_PER_SESSION) m.delete(m.keys().next().value!);
};

interface Completion {
  t: number;
  lat: number;
  ok: boolean;
  group: string;
  attempts: number;
  /** Resposta ok degradada (fallback). */
  degraded?: boolean;
  /** Busca em todos os shards. */
  scatter?: boolean;
  /** Tokens gerados (pedido bem-sucedido com tokens). */
  tokens?: number;
}

// ---- sharding -------------------------------------------------------------------
/** Nós virtuais por shard no anel do hash consistente. */
const VNODES = 64;

/** Hash inteiro fixo (sem RNG) de uma chave numérica. */
const hashKey = (k: number) => {
  let h = Math.imul(k ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
};

/** Hash de texto (FNV-1a) para as posições dos nós virtuais no anel. */
const hashStr = (str: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
  return hashKey(h >>> 0);
};

/** Anéis do hash consistente, por conjunto de shards em uso. */
const rings = new Map<string, { pos: number; id: string }[]>();
function ringOf(active: string[]) {
  const k = active.join('|');
  let r = rings.get(k);
  if (!r) {
    r = active.flatMap((id) => Array.from({ length: VNODES }, (_, v) => ({ pos: hashStr(`${id}#${v}`), id })));
    r.sort((a, b) => a.pos - b.pos);
    rings.set(k, r);
  }
  return r;
}

/** Dono de `key` entre os shards em uso. */
export function shardOf(key: number, active: string[], strategy: ShardStrategy = 'hash-mod', keySpace = 2000): string {
  const n = active.length;
  if (strategy === 'range') return active[Math.min(n - 1, Math.max(0, Math.floor((key * n) / keySpace)))];
  const h = hashKey(key);
  if (strategy === 'hash-mod') return active[h % n];
  const r = ringOf(active);
  let lo = 0;
  let hi = r.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (r[mid].pos < h) lo = mid + 1;
    else hi = mid;
  }
  return r[lo % r.length].id;
}

/**
 * Circuit breaker de um `server` para um próximo salto. Não usa o RNG.
 * closed: avalia a taxa de falha na janela móvel; open: recusa tudo por `breakerOpenMs`;
 * half-open: deixa passar `breakerProbes` sondas; todas ok fecha, uma falha reabre.
 */
class Breaker {
  state: BreakerState = 'closed';
  private calls: { t: number; ok: boolean }[] = [];
  private openedAt = 0;
  private probesSent = 0;
  private probesOk = 0;
  /** Instantes de abertura (para `breakerOpens` na janela). */
  opens: number[] = [];

  constructor(private readonly p: () => NodeParams) {}

  /** `false` = recusar; `'probe'` = sonda do meio aberto; `'call'` = chamada normal. */
  allow(now: number): false | 'probe' | 'call' {
    const p = this.p();
    if (this.state === 'open') {
      if (now - this.openedAt < (p.breakerOpenMs ?? 3000)) return false;
      this.state = 'half-open';
      this.probesSent = 0;
      this.probesOk = 0;
    }
    if (this.state === 'half-open') {
      if (this.probesSent >= (p.breakerProbes ?? 3)) return false;
      this.probesSent++;
      return 'probe';
    }
    return 'call';
  }

  record(kind: 'probe' | 'call', ok: boolean, now: number) {
    const p = this.p();
    if (kind === 'probe') {
      if (this.state !== 'half-open') return;
      if (!ok) return this.open(now);
      if (++this.probesOk >= (p.breakerProbes ?? 3)) {
        this.state = 'closed';
        this.calls = [];
      }
      return;
    }
    if (this.state !== 'closed') return; // resposta atrasada de antes de abrir
    const from = now - (p.breakerWindowMs ?? 2000);
    this.calls.push({ t: now, ok });
    while (this.calls.length && this.calls[0].t <= from) this.calls.shift();
    if (this.calls.length < (p.breakerMinCalls ?? 20)) return;
    const fails = this.calls.reduce((a, c) => a + (c.ok ? 0 : 1), 0);
    if ((fails / this.calls.length) * 100 > (p.breakerThreshold ?? 50)) this.open(now);
  }

  private open(now: number) {
    this.state = 'open';
    this.openedAt = now;
    this.calls = [];
    this.opens.push(now);
  }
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
  rejected: number;
  /** ms de CPU gastos (tempo de serviço × cpuShare). */
  cpuMs: number;
}

/** Média móvel exponencial de uma taxa (por ms), com constante de 1 s. */
class Rate {
  private v = 0;
  private t = 0;
  get(now: number) {
    return this.v * Math.exp(-(now - this.t) / 1000);
  }
  add(now: number, amount: number) {
    this.v = this.get(now) + amount / 1000;
    this.t = now;
  }
}

abstract class SimNode {
  down: boolean;
  c: Counters = { handled: 0, busyIntegral: 0, hits: 0, misses: 0, stale: 0, reads: 0, limited: 0, rejected: 0, cpuMs: 0 };
  /** Bits enviados por ms e operações de disco por ms (médias móveis), para os recursos. */
  net = new Rate();
  io = new Rate();

  /** Uso da RAM (fração), ou undefined sem `ramGb`. */
  ramUsage(): number | undefined {
    const p = this.p;
    if (p.ramGb == null) return undefined;
    const reqs = this.busy() + (this instanceof Cache ? 0 : this.queueLen());
    const items = this instanceof Cache ? this.queueLen() : 0;
    const gb = (p.baseRamGb ?? 0.5) + (reqs * (p.memPerReqMb ?? 2)) / 1024 + (items * (p.itemKb ?? 4)) / 1048576;
    return gb / p.ramGb;
  }

  /** Uso da rede de saída (fração), ou undefined sem `netMbps`. */
  netUsage(now: number): number | undefined {
    const mbps = this.p.netMbps;
    return mbps == null ? undefined : (this.net.get(now) * 1000) / (mbps * 1e6);
  }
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
  /**
   * db primário: histórico curto de escritas por chave, pares (ts, version) em ordem
   * crescente. A última entrada é sempre a versão atual da chave. Entradas antigas caem
   * quando a seguinte já é visível a todas as réplicas (idade > maior lagMs + margem)
   * ou quando passam de HISTORY_MAX_PER_KEY. Dois limites conhecidos:
   * - se o lagMs subir ao vivo muito acima do que o histórico guarda, a poda por idade já
   *   descartou versões que a réplica ainda não deveria ver, e ela "enxerga" uma versão um
   *   pouco mais nova;
   * - se uma chave receber mais de HISTORY_MAX_PER_KEY escritas dentro do atraso, o teto
   *   descarta versões que a réplica ainda enxerga como atuais: `versionAt` devolve 0 (ou uma
   *   versão antiga) e a réplica parece mais VELHA, o que pode gerar voltas no tempo falsas.
   *   Não ocorre nos cenários atuais (o teste de limites confere que o histórico fica < 64).
   */
  private history = new Map<number, { ts: number; v: number }[]>();
  /** db primário: contador de versões (version = ++seq a cada escrita concluída). */
  private seq = 0;

  busy() {
    return this.running.size;
  }
  capacity() {
    return this.p.concurrency ?? 1;
  }
  queueLen() {
    return this.waiting.length + this.batchQueue.length;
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
    if ((this.p.batchMax ?? 0) > 0) return this.enqueueBatch(req, reply);
    // banco com limite de conexões: acima dele, recusa na hora ("too many connections")
    const maxConn = this.p.maxConnections;
    if (maxConn != null && this.running.size + this.waiting.length >= maxConn) return reply(false, 'full');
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
    // custo da consulta pelo tamanho da tabela: varredura O(n) ou índice O(log n); escritas com índice também o atualizam
    const rows = p.rows;
    const dataMs =
      rows != null && this.spec.kind === 'db'
        ? p.indexed
          ? INDEX_MS_PER_LEVEL * Math.log2(Math.max(2, rows)) * (req.kind === 'write' ? 2 : 1)
          : req.kind === 'write'
            ? 0
            : (SCAN_US_PER_ROW * rows) / 1000
        : 0;
    let dur = serviceTime(this.sim.rng, (p.serviceMs ?? 10) * factor + dataMs);
    // recursos (ADR 0009): CPU gasta; contenção de CPU, swap e disco só com o recurso declarado
    const share = p.cpuShare ?? 1;
    this.c.cpuMs += dur * share;
    let stretch = 1;
    if (p.vcpu != null) stretch = Math.max(1, (this.running.size * share) / p.vcpu);
    if ((this.ramUsage() ?? 0) > 1) stretch *= 4;
    if (this.spec.kind === 'db') {
      const now = this.sim.now;
      this.io.add(now, 1);
      // disco como um dispositivo compartilhado: a espera cresce como numa fila perto de 100% de uso
      if (p.diskIops != null) stretch *= Math.min(20, 1 / Math.max(0.05, 1 - (this.io.get(now) * 1000) / p.diskIops));
    }
    dur *= stretch;
    // pausa rara (GC, disco): só consome o RNG quando configurada
    const sr = p.stallRatio ?? 0;
    if (sr > 0 && this.sim.rng() < sr) dur += p.stallMs ?? 500;

    // recusa de negócio (cartão negado, sem estoque): só sorteia quando configurada; compensações não falham por regra
    const rejectedByRule = (p.failRatio ?? 0) > 0 && !req.compensation && this.sim.rng() < p.failRatio!;
    const finish = (ok: boolean, code?: ReplyCode) => {
      if (!this.running.has(job)) return; // morreu no meio (crash)
      if (rejectedByRule && ok) {
        ok = false;
        code = '503';
      }
      this.touch();
      this.running.delete(job);
      if (ok) this.afterWork(req);
      reply(ok, code);
      this.pump();
    };

    this.sim.after(dur, () => {
      if (!this.running.has(job)) return;
      if (p.fanout?.length) return this.fanoutCall(req, finish);
      const steps = p.sagaOrder ? p.sagaOrder.split(',').map((x) => x.trim()).filter(Boolean) : p.pipeline;
      if (steps?.length) return this.saga(steps, req, finish);
      if (p.replicas?.length) return this.quorumCall(req, finish);
      if (p.shards?.length) return this.shardCall(req, finish);
      const next = this.route(req);
      if (!next) return finish(true);
      // N+1: várias chamadas em sequência ao próximo salto, uma depois da outra
      const n = Math.max(1, Math.round(p.callsPerRequest ?? 1));
      if (n === 1) return this.call(next, req, finish);
      let left = n;
      const one = (ok: boolean, code?: ReplyCode) => {
        if (!ok || --left === 0) return finish(ok, code);
        this.call(next, req, one);
      };
      this.call(next, req, one);
    });
  }

  /** Fan-out: chama os `fanoutCount` primeiros em paralelo, cada um com pedido de reserva opcional. */
  private fanoutCall(req: Req, finish: (ok: boolean, code?: ReplyCode) => void) {
    const p = this.p;
    const all = p.fanout!;
    const targets = all.slice(0, Math.max(1, Math.min(all.length, Math.round(p.fanoutCount ?? all.length))));
    let pending = targets.length;
    let allOk = true;
    for (const t of targets) {
      let settled = false;
      let hedged = false;
      const leg = (ok: boolean) => {
        if (settled) return;
        settled = true;
        this.sim.recordFanoutLeg(hedged);
        allOk &&= ok;
        if (--pending === 0) finish(allOk, allOk ? undefined : '503');
      };
      this.sim.send(this.id, t, { ...req, id: this.sim.nextId() }, leg);
      const h = p.hedgeMs;
      if (h != null) {
        this.sim.after(h, () => {
          if (settled) return;
          hedged = true;
          this.sim.send(this.id, t, { ...req, id: this.sim.nextId() }, leg);
        });
      }
    }
  }

  /**
   * Pipeline / saga (roteiro 3, item 3): etapas em sequência. Se a etapa k falha, com `compensate`
   * as etapas 0..k-1 são desfeitas em ordem inversa (uma chamada de compensação a cada uma); sem
   * compensação, elas ficam aplicadas e a saga termina inconsistente.
   */
  private saga(steps: string[], req: Req, finish: (ok: boolean, code?: ReplyCode) => void) {
    const isSaga = steps.some((id) => (this.sim.node(id)?.p.failRatio ?? 0) > 0) || this.p.compensate != null;
    let i = 0;
    const stage = (ok: boolean, code?: ReplyCode) => {
      if (ok && i < steps.length) return this.call(steps[i++], req, stage);
      if (ok) {
        if (isSaga) this.sim.recordSaga('ok', 0);
        return finish(true, code);
      }
      const done = steps.slice(0, i - 1); // etapas que já tinham dado certo
      if (!done.length || !isSaga) {
        if (isSaga) this.sim.recordSaga('ok', 0);
        return finish(false, code);
      }
      if (!this.p.compensate) {
        this.sim.recordSaga('inconsistent', 0);
        return finish(false, code);
      }
      // desfaz de trás para frente; se uma compensação falhar, a saga fica inconsistente
      let j = done.length;
      let allUndone = true;
      const undo = (cok: boolean) => {
        if (!cok) allUndone = false;
        if (j === 0) {
          this.sim.recordSaga(allUndone ? 'ok' : 'inconsistent', done.length);
          return finish(false, code);
        }
        this.call(done[--j], { ...req, id: this.sim.nextId(), kind: 'write', compensation: true }, undo);
      };
      undo(true);
    };
    stage(true);
  }

  /** Réplica de quórum: maior versão aplicada por chave. */
  private qStore = new Map<number, number>();
  /** Coordenador de quórum: contador de versões e última versão confirmada ao cliente por chave. */
  private qSeq = 0;
  private qAcked = new Map<number, number>();

  /** Coordenador: manda a todas as N réplicas e responde com W (escrita) ou R (leitura) respostas. */
  private quorumCall(req: Req, finish: (ok: boolean, code?: ReplyCode) => void) {
    const p = this.p;
    const reps = p.replicas!;
    const n = reps.length;
    const isWrite = req.kind === 'write';
    const majority = Math.floor(n / 2) + 1;
    const need = Math.max(1, Math.min(n, Math.round((isWrite ? p.writeQuorum : p.readQuorum) ?? majority)));
    const v = isWrite ? ++this.qSeq : 0;
    const floor = isWrite ? 0 : (this.qAcked.get(req.key) ?? 0);
    const seen: { id: string; served: number }[] = [];
    let ok = 0;
    let fail = 0;
    let done = false;
    for (const id of reps) {
      const copy: Req = { ...req, id: this.sim.nextId(), quorum: true, ...(isWrite ? { qv: v } : {}) };
      this.sim.send(this.id, id, copy, (good) => {
        if (good) {
          ok++;
          if (!isWrite) seen.push({ id, served: copy.qServed ?? 0 });
        } else fail++;
        // read repair: depois que todas responderam (inclusive as que chegaram depois do quórum),
        // reescreve a versão mais nova nas que responderam com uma mais velha
        if (!isWrite && p.readRepair && ok + fail === n && seen.length > 1) {
          const best = Math.max(...seen.map((x) => x.served));
          for (const x of seen) {
            if (x.served >= best) continue;
            const fix: Req = { ...req, id: this.sim.nextId(), kind: 'write', quorum: true, qv: best };
            this.sim.send(this.id, x.id, fix, () => {});
          }
        }
        if (done) return;
        if (ok >= need) {
          done = true;
          if (isWrite) this.qAcked.set(req.key, Math.max(this.qAcked.get(req.key) ?? 0, v));
          else this.sim.recordQuorumRead(Math.max(...seen.map((x) => x.served)) < floor);
          finish(true);
        } else if (fail > n - need) {
          done = true;
          finish(false, '503');
        }
      });
    }
  }

  /** Réplica de quórum: aplica a escrita ou registra a versão servida na própria cópia do pedido. */
  private quorumWork(req: Req) {
    if (req.kind === 'write') {
      if ((this.qStore.get(req.key) ?? 0) < (req.qv ?? 0)) this.qStore.set(req.key, req.qv!);
    } else req.qServed = this.qStore.get(req.key) ?? 0;
  }

  /** Shards em uso (os primeiros `shardCount`). */
  activeShards(): string[] {
    const all = this.p.shards ?? [];
    const n = Math.max(1, Math.min(all.length, Math.round(this.p.shardCount ?? all.length)));
    return all.slice(0, n);
  }

  /** Última configuração de shards vista e a fração de chaves que mudou de dono nela (`movedRate`). */
  private shardCfg?: { active: string[]; strategy: ShardStrategy; keySpace: number };
  movedFrac = 0;

  /** Recalcula `movedFrac` se a configuração mudou desde a última vez: compara o dono de cada chave. */
  checkReshard() {
    const cfg = { active: this.activeShards(), strategy: this.p.shardStrategy ?? 'hash-mod', keySpace: this.p.keySpace ?? 2000 };
    const old = this.shardCfg;
    this.shardCfg = cfg;
    if (!old || (old.strategy === cfg.strategy && old.keySpace === cfg.keySpace && old.active.join('|') === cfg.active.join('|'))) return;
    let moved = 0;
    for (let k = 0; k < cfg.keySpace; k++) {
      if (shardOf(k, old.active, old.strategy, old.keySpace) !== shardOf(k, cfg.active, cfg.strategy, cfg.keySpace)) moved++;
    }
    this.movedFrac = moved / cfg.keySpace;
  }

  /** Roteador de shards: busca vai a todos; o resto, ao dono da chave. */
  private shardCall(req: Req, finish: (ok: boolean, code?: ReplyCode) => void) {
    const active = this.activeShards();
    if (req.scatter) {
      let pending = active.length;
      let allOk = true;
      for (const s of active) {
        this.sim.send(this.id, s, req, (ok) => {
          allOk &&= ok;
          if (--pending === 0) finish(allOk, allOk ? undefined : '503');
        });
      }
      return;
    }
    this.checkReshard();
    this.sim.send(this.id, shardOf(req.key, active, this.p.shardStrategy, this.p.keySpace), req, finish);
  }

  /** Chamadas ao próximo salto esperando resposta (para o bulkhead). */
  private callsInFlight = 0;

  /** Breakers por próximo salto (só com `breaker`). */
  breakers = new Map<string, Breaker>();

  /**
   * Chamada ao próximo salto. Sem `callTimeoutMs`, `breaker` e `fallback` é exatamente o
   * `send` de sempre (nenhum evento a mais no heap).
   */
  /** Pool de conexões: em uso e fila de espera por conexão. */
  poolBusy = 0;
  poolQueue: { go: () => void; timer: { dead: boolean } }[] = [];

  /**
   * Chamada ao próximo salto passando pelo pool de conexões (roteiro 2, item 5). Sem pool e sem
   * `connectMs`, é exatamente a chamada de antes.
   */
  private call(next: string, req: Req, finish: (ok: boolean, code?: ReplyCode) => void) {
    const p = this.p;
    const size = this.effectivePool(next);
    if ((p.poolSize ?? 0) > 0 && size === 0) return finish(false, 'full'); // não conseguiu abrir nenhuma conexão
    if (size > 0) {
      const go = () => {
        this.poolBusy++;
        this.callNow(next, req, (ok, code) => {
          this.poolBusy--;
          // libera a conexão para o próximo da fila (o que ainda não desistiu)
          while (this.poolQueue.length) {
            const w = this.poolQueue.shift()!;
            if (w.timer.dead) continue;
            w.timer.dead = true;
            w.go();
            break;
          }
          finish(ok, code);
        });
      };
      if (this.poolBusy < size) return go();
      const timer = { dead: false };
      this.poolQueue.push({ go, timer });
      this.sim.after(p.poolWaitMs ?? 1000, () => {
        if (timer.dead) return;
        timer.dead = true;
        finish(false, 'timeout');
      });
      return;
    }
    if (p.connectMs != null) return this.sim.after(p.connectMs, () => this.callNow(next, req, finish));
    this.callNow(next, req, finish);
  }

  /**
   * Conexões que este pool realmente conseguiu abrir. Pools abrem todas as conexões no início e
   * as mantêm; se a soma dos pools que apontam para um banco passa do `maxConnections` dele,
   * quem chegou depois (ordem do cenário) fica só com o que sobrou, às vezes nada.
   */
  effectivePool(next: string): number {
    const size = this.p.poolSize ?? 0;
    if (size <= 0) return 0;
    const max = this.sim.node(next)?.p.maxConnections;
    if (max == null) return size;
    let left = max;
    for (const n of this.sim.allNodes()) {
      if (!(n instanceof Station) || (n.p.poolSize ?? 0) <= 0 || n.p.downstream !== next) continue;
      const got = Math.min(n.p.poolSize!, left);
      if (n === this) return got;
      left -= got;
    }
    return size;
  }

  private callNow(next: string, req: Req, finish: (ok: boolean, code?: ReplyCode) => void) {
    const p = this.p;
    if (p.callTimeoutMs == null && !p.breaker && !p.fallback && p.callConcurrency == null) return this.sim.send(this.id, next, req, finish);
    const fail = (code: ReplyCode) => {
      if (!p.fallback) return finish(false, code);
      this.sim.after(p.fallbackMs ?? 2, () => finish(true, 'degraded'));
    };
    let br: Breaker | undefined;
    let kind: 'probe' | 'call' = 'call';
    if (p.breaker) {
      br = this.breakers.get(next);
      if (!br) this.breakers.set(next, (br = new Breaker(() => this.p)));
      const a = br.allow(this.sim.now);
      if (!a) return fail('open');
      kind = a;
    }
    // bulkhead: no máximo `callConcurrency` chamadas esperando o próximo salto ao mesmo tempo
    if (p.callConcurrency != null) {
      if (this.callsInFlight >= p.callConcurrency) {
        this.c.rejected++;
        return fail('full');
      }
      this.callsInFlight++;
    }
    const counted = p.callConcurrency != null;
    let done = false;
    const cb = (ok: boolean, code?: ReplyCode) => {
      if (done) return;
      done = true;
      if (counted) this.callsInFlight--;
      br?.record(kind, ok, this.sim.now);
      if (ok) finish(true, code);
      else fail(code ?? '503');
    };
    if (p.callTimeoutMs != null) this.sim.after(p.callTimeoutMs, () => cb(false, 'timeout'));
    this.sim.send(this.id, next, req, cb);
  }

  /** Última versão da chave (0 = nunca escrita). */
  latestVersion(key: number) {
    const h = this.history.get(key);
    return h ? h[h.length - 1].v : 0;
  }

  /** Versão que uma réplica com atraso `lag` serve para `key` em `now`: escritas com now − ts ≥ lag. */
  versionAt(key: number, now: number, lag: number) {
    const h = this.history.get(key);
    if (!h) return 0;
    for (let i = h.length - 1; i >= 0; i--) if (now - h[i].ts >= lag) return h[i].v;
    return 0;
  }

  private commit(req: Req) {
    const now = this.sim.now;
    const v = ++this.seq;
    let h = this.history.get(req.key);
    if (!h) this.history.set(req.key, (h = []));
    h.push({ ts: now, v });
    const horizon = this.sim.maxLagOf(this.id) + HISTORY_MARGIN_MS;
    while (h.length > 1 && (now - h[1].ts >= horizon || h.length > HISTORY_MAX_PER_KEY)) h.shift();
    if (req.session !== undefined) this.sim.sessionCommit(req.origin, req.session, req.key, now, v);
  }

  /** Chaves de idempotência já aplicadas (`origin|logicalId` → instante), na ordem de aplicação. */
  private applied = new Map<string, number>();

  /** true se a operação já foi aplicada aqui e ainda está lembrada (não aplica de novo). */
  private alreadyApplied(req: Req) {
    if (!this.p.idempotent) return false;
    const k = `${req.origin}|${req.logicalId}`;
    const now = this.sim.now;
    const at = this.applied.get(k);
    if (at !== undefined && now - at < (this.p.dedupTtlMs ?? Infinity)) return true;
    this.applied.delete(k);
    this.applied.set(k, now);
    if (this.applied.size > 100_000) this.applied.delete(this.applied.keys().next().value!);
    return false;
  }

  private afterWork(req: Req) {
    // efeito: escrita concluída num db ou job concluído num worker (cópias de quórum não contam)
    if (!req.quorum && ((this.spec.kind === 'db' && req.kind === 'write') || this.spec.kind === 'worker')) {
      if (this.alreadyApplied(req)) return;
      this.sim.recordEffect(req);
    }
    if (this.spec.kind !== 'db') return;
    if (req.quorum) return this.quorumWork(req);
    if (req.kind === 'write') return this.commit(req);
    this.c.reads++;
    const now = this.sim.now;
    const primary = this.p.replicaOf ? (this.sim.node(this.p.replicaOf) as Station | undefined) : undefined;
    let served: number;
    if (this.p.replicaOf) {
      // leitura velha = versão servida < última versão do primário (mesma regra de antes: escrita há < lagMs)
      served = primary?.versionAt(req.key, now, this.p.lagMs ?? 0) ?? 0;
      if (served < (primary?.latestVersion(req.key) ?? 0)) this.c.stale++;
    } else served = this.latestVersion(req.key);
    this.sim.recordRead(this.id, req, served, !this.p.replicaOf);
  }

  private route(req: Req): string | undefined {
    const p = this.p;
    if (req.kind === 'write' && p.writeTo) return p.writeTo;
    if (req.kind !== 'write' && p.readFrom?.length) return this.routeRead(req, p.readFrom);
    if (p.downstreamKinds && !p.downstreamKinds.includes(req.kind)) return undefined;
    return p.downstream;
  }

  /**
   * Leitura com `readFrom`. Sem sessão (ou sem os parâmetros novos) é exatamente o
   * rodízio de sempre, com o mesmo `rr`.
   */
  private routeRead(req: Req, readFrom: string[]): string {
    const p = this.p;
    const alive = readFrom.filter((id) => !this.sim.node(id)?.down);
    const pool = alive.length ? alive : readFrom;
    const sess = req.session;
    const sticky = sess !== undefined && p.readRouting === 'sticky';
    // ordem de preferência entre as réplicas vivas (a preferida primeiro)
    const ordered = (): string[] => {
      if (sticky) {
        const start = sess % readFrom.length;
        return readFrom.map((_, i) => readFrom[(start + i) % readFrom.length]).filter((id) => !this.sim.node(id)?.down);
      }
      if (!alive.length) return [];
      const start = this.rr++ % alive.length;
      return alive.map((_, i) => alive[(start + i) % alive.length]);
    };
    const plain = () => {
      if (!sticky) return pool[this.rr++ % pool.length];
      // sticky: a preferida; se estiver fora, a próxima viva em ordem circular; sem nenhuma viva, a preferida (falha com down)
      return ordered()[0] ?? readFrom[sess! % readFrom.length];
    };

    const mode = p.rywMode ?? 'off';
    if (sess === undefined || mode === 'off') return plain();
    const st = this.sim.session(req.origin, sess);
    if (!st) return plain();
    const since = this.sim.now - st.lastTs;

    if (mode === 'primary-window') {
      // dentro da janela vai ao primário, mesmo fora do ar: o custo de disponibilidade é medível
      if (p.writeTo && since < (p.rywWindowMs ?? 0)) return p.writeTo;
      return plain();
    }
    // caught-up: primeira réplica viva (na ordem do roteamento) cuja posição já alcançou a última escrita da sessão
    const first = ordered();
    for (const id of first) {
      const n = this.sim.node(id);
      const lag = n?.p.replicaOf ? (n.p.lagMs ?? 0) : 0;
      if (since >= lag) return id; // posição = now − lag ≥ lastTs
    }
    return p.writeTo ?? (first[0] ?? readFrom[0]);
  }

  // ---- batching de GPU (roteiro 3, item 2) ---------------------------------------------
  private batchQueue: { req: Req; reply: Reply; enq: number }[] = [];
  private batchTimer = false;
  private batchesRunning = 0;

  private enqueueBatch(req: Req, reply: Reply) {
    if (this.batchQueue.length >= (this.p.queueLimit ?? 0) + (this.p.batchMax ?? 1) * this.capacity()) return reply(false, '503');
    this.c.handled++;
    this.batchQueue.push({ req, reply, enq: this.sim.now });
    this.tryBatch();
  }

  /**
   * Cada GPU (vaga) roda um lote por vez. Um lote sai quando enche (`batchMax`) ou quando o pedido
   * mais antigo já esperou `batchWaitMs`. Duração: prefill + maior saída do lote × ms por token,
   * com ~4% a mais por pedido extra no lote (a GPU paraleliza, mas não de graça).
   */
  private tryBatch() {
    const p = this.p;
    const max = Math.max(1, Math.round(p.batchMax ?? 1));
    const wait = p.batchWaitMs ?? 0;
    while (!this.down && this.batchesRunning < this.capacity() && this.batchQueue.length) {
      const oldest = this.batchQueue[0];
      if (this.batchQueue.length < max && this.sim.now - oldest.enq < wait) {
        if (!this.batchTimer) {
          this.batchTimer = true;
          this.sim.after(oldest.enq + wait - this.sim.now, () => {
            this.batchTimer = false;
            this.tryBatch();
          });
        }
        return;
      }
      const batch = this.batchQueue.splice(0, max);
      // teto de tokens por resposta, lido na hora de rodar (vale também para quem já estava na fila)
      const cap = p.maxTokens;
      if (cap != null) for (const b of batch) if (b.req.tokens != null && b.req.tokens > cap) b.req.tokens = cap;
      const longest = Math.max(...batch.map((b) => b.req.tokens ?? 1));
      const dur = (p.prefillMs ?? 50) + longest * (p.msPerToken ?? 20) * (1 + 0.04 * (batch.length - 1));
      this.touch();
      const job = { reply: () => {} };
      this.running.add(job);
      this.batchesRunning++;
      this.sim.after(dur, () => {
        if (!this.running.has(job)) return; // GPU caiu no meio
        this.touch();
        this.running.delete(job);
        this.batchesRunning--;
        for (const b of batch) b.reply(true);
        this.tryBatch();
      });
    }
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
  /** Autoscaling: quantos dos `targets` (os primeiros) estão ligados e quantos estão iniciando. */
  on = 0;
  booting = 0;
  private lastScale = -Infinity;
  private provisioned = false;
  private lastBusy = new Map<string, number>();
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
    if (this.p.autoscale) {
      this.on = Math.max(1, Math.min(this.p.targets?.length ?? 1, this.p.asMin ?? 1));
      const scale = () => {
        this.autoscaleTick();
        this.sim.after(this.p.asEveryMs ?? 1000, scale);
      };
      this.sim.after(this.p.asEveryMs ?? 1000, scale);
    }
  }

  /** Servidores que o LB usa: todos, ou os `on` primeiros com autoscaling. */
  pool(): string[] {
    const all = this.p.targets ?? [];
    return this.p.autoscale ? all.slice(0, this.on) : all;
  }

  /**
   * Autoscaler: mede a utilização média dos ligados no último intervalo e calcula quantos
   * seriam precisos para ficar no alvo. Sobe na hora (os novos atendem depois de `asBootMs`);
   * desce direto para o necessário, mas só depois do cooldown desde a última mudança.
   */
  private autoscaleTick() {
    const p = this.p;
    if (!p.autoscale) return;
    const all = p.targets ?? [];
    const max = Math.min(all.length, p.asMax ?? all.length);
    const min = Math.max(1, Math.min(max, p.asMin ?? 1));
    let util = 0;
    const live = this.pool();
    const dt = p.asEveryMs ?? 1000;
    for (const id of live) {
      const n = this.sim.node(id) as Station | undefined;
      if (!n) continue;
      const busy = n.utilIntegral();
      util += (busy - (this.lastBusy.get(id) ?? busy)) / (dt * n.capacity());
      this.lastBusy.set(id, busy);
    }
    util = live.length ? util / live.length : 0;
    // primeira decisão: o mínimo já estava ligado antes do início (provisionado com antecedência)
    if (!this.provisioned) {
      this.provisioned = true;
      this.on = Math.max(this.on, min);
    }
    const target = Math.max(0.05, Math.min(1, p.asTarget ?? 0.6));
    const want = Math.max(min, Math.min(max, Math.ceil((this.on * util) / target)));
    const now = this.sim.now;
    if (want > this.on + this.booting) {
      const add = want - this.on - this.booting;
      this.booting += add;
      this.lastScale = now;
      this.sim.after(p.asBootMs ?? 20_000, () => {
        this.booting -= add;
        this.on = Math.min(max, this.on + add);
      });
    } else if (want < this.on && this.booting === 0 && now - this.lastScale >= (p.asCooldownMs ?? 20_000)) {
      this.on = Math.max(min, want);
      this.lastScale = now;
    }
    // máximo reduzido ao vivo desliga na hora; mínimo aumentado sobe pelo caminho normal (com boot)
    if (this.on > max) this.on = max;
  }

  private pick(): string | undefined {
    const pool = this.pool().filter((t) => this.healthy.get(t) !== false);
    if (!pool.length) return undefined;
    const act = (t: string) => this.active.get(t) ?? 0;
    switch (this.p.strategy) {
      case 'failover':
        return pool[0];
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

  /**
   * Itens que cabem: a `capacity` configurada, limitada pela RAM quando a máquina a declara
   * (como o `maxmemory` de um Redis: o cache descarta itens em vez de entrar em swap).
   */
  effectiveCapacity() {
    const cap = this.p.capacity ?? 0;
    const ram = this.p.ramGb;
    if (ram == null) return cap;
    const free = Math.max(0, ram - (this.p.baseRamGb ?? 0.5));
    return Math.min(cap, Math.floor((free * 1048576) / (this.p.itemKb ?? 4)));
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
      const cap = this.effectiveCapacity();
      if (ok && !this.down && cap > 0) {
        this.store.delete(req.key);
        this.store.set(req.key, this.sim.now + (this.p.ttlMs ?? 0));
        while (this.store.size > cap) {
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
      let settled = false;
      const settle = (ok: boolean) => {
        if (settled) return;
        settled = true;
        this.inflight--;
        if (ok) this.sim.recordJob(this.sim.now - item.req.born, this.id);
        else this.backlog.unshift(item); // at-least-once: volta para a fila
        this.sim.after(ok ? 0 : 50, () => this.dispatch());
      };
      // visibility timeout: sem confirmação no prazo, o job volta para a fila (o worker original segue rodando)
      const vis = this.p.visibilityMs;
      if (vis != null) this.sim.after(vis, () => settle(false));
      this.sim.send(this.id, w.id, { ...item.req, kind: item.req.kind }, settle);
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
      const byTokens = this.p.perClientTokens != null;
      const rate = byTokens ? this.p.perClientTokens! : (this.p.perClientRps ?? 10);
      const burst = this.p.burst ?? rate;
      const cost = byTokens ? (req.tokens ?? 1) : 1;
      const b = this.buckets.get(req.origin) ?? { tokens: burst, at: this.sim.now };
      b.tokens = Math.min(burst, b.tokens + ((this.sim.now - b.at) / 1000) * rate);
      b.at = this.sim.now;
      this.buckets.set(req.origin, b);
      if (b.tokens < cost) {
        this.c.limited++;
        return reply(false, '429');
      }
      b.tokens -= cost;
    }
    this.sim.send(this.id, down, req, reply);
  }
}

class Client extends SimNode {
  private nextKey!: () => number;
  private logical = 0;
  /** Sorteio de sessão: fluxo próprio, derivado da seed, para não deslocar o RNG principal. */
  private sessRng?: () => number;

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
    const req: Req = { id: this.sim.nextId(), logicalId, origin: this.id, kind, key, born, attempt: 1 };
    if (this.p.respKb != null) req.respKb = this.p.respKb;
    // tokens de saída: só sorteia quando configurado (não mexe no RNG das lições antigas)
    const tk = this.p.tokensOut;
    if (tk != null && tk > 0) req.tokens = Math.max(1, Math.round(serviceTime(this.sim.rng, tk)));
    const sr = this.p.scatterRatio ?? 0;
    // a busca sem chave varre cada shard: custa como um pedido pesado em cada um
    if (sr > 0 && kind === 'read' && this.sim.rng() < sr) {
      req.scatter = true;
      req.kind = 'heavy';
    }
    const n = this.p.sessions ?? 0;
    if (n > 0) {
      this.sessRng ??= mulberry32(((this.sim.seed ^ SESSION_STREAM) + hashId(this.id)) >>> 0);
      req.session = Math.floor(this.sessRng() * n);
      if (kind !== 'write') this.stampOwn(req);
    }
    this.attempt(req);
  }

  /** Leitura com sessão: guarda o piso de versão (o que a sessão já tinha escrito ao emitir). */
  private stampOwn(req: Req) {
    const own = this.sim.ownVersion(req.origin, req.session!, req.key);
    if (own !== undefined) req.own = own;
  }

  /** "Recarregar a página": lê a mesma chave, pela mesma sessão, depois de uma escrita confirmada. */
  private followRead(w: Req) {
    this.sim.after(this.p.followReadMs ?? 0, () => {
      const req: Req = {
        id: this.sim.nextId(),
        logicalId: ++this.logical,
        origin: this.id,
        kind: 'read',
        key: w.key,
        born: this.sim.now,
        attempt: 1,
        session: w.session,
        followUp: true,
      };
      this.stampOwn(req);
      this.attempt(req);
    });
  }

  private attempt(req: Req) {
    let settled = false;
    const settle = (ok: boolean, degraded = false) => {
      if (settled) return;
      settled = true;
      const p = this.p;
      if (!ok && p.retry !== 'none' && req.attempt < (p.maxAttempts ?? 1)) {
        const delay = p.retry === 'immediate' ? 0 : 100 * 2 ** (req.attempt - 1) * (0.5 + this.sim.rng());
        this.sim.after(delay, () => this.attempt({ ...req, id: this.sim.nextId(), attempt: req.attempt + 1 }));
        return;
      }
      if (ok && req.kind === 'write' && req.session !== undefined && !req.followUp && (p.followReadMs ?? 0) > 0) {
        this.followRead(req);
      }
      this.sim.recordFinal({
        t: this.sim.now,
        lat: this.sim.now - req.born,
        ok,
        group: this.spec.group ?? 'default',
        attempts: req.attempt,
        ...(degraded && ok ? { degraded: true } : {}),
        ...(req.scatter ? { scatter: true } : {}),
        ...(ok && req.tokens ? { tokens: req.tokens } : {}),
      });
    };
    this.sim.recordAttempt();
    const target = this.p.target;
    if (!target) return settle(false);
    this.sim.after(this.p.timeoutMs ?? 2000, () => settle(false));
    this.sim.send(this.id, target, req, (ok, code) => settle(ok, code === 'degraded'));
  }
}

/** Hash simples do id do cliente, para clientes diferentes terem fluxos de sessão diferentes. */
const hashId = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return h;
};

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
  readonly seed: number;
  attempts = 0;
  readonly windowMs: number;
  private heap = new EventHeap();
  private nodes = new Map<string, SimNode>();
  private finals: Completion[] = [];
  private jobs: { t: number; lat: number; q?: string }[] = [];
  private ids = 0;
  private hopSink: Hop[] = [];
  private prev = new Map<string, { t: number; c: Counters; util: number; rps: number }>();
  /** Estado das sessões, na ordem do último uso (o mais antigo primeiro). Chave: `origin|session`. */
  private sessions = new Map<string, SessionState>();
  private readLog: ReadEvent[] = [];
  private readLogCap = 20_000;

  constructor(scenario: Scenario) {
    this.seed = scenario.seed ?? 7;
    this.rng = mulberry32(this.seed);
    this.windowMs = scenario.windowMs ?? 3000;
    this.slo = scenario.slo;
    for (const raw of scenario.nodes) {
      // máquina do catálogo entre os padrões e os valores explícitos do nó (que vencem)
      const spec: NodeSpec = { ...raw, params: { ...DEFAULTS[raw.kind], ...machineParams(raw.params.machine), ...raw.params } };
      this.explicit.set(raw.id, new Set(Object.keys(raw.params)));
      this.nodes.set(spec.id, new KINDS[spec.kind](this, spec));
    }
    for (const n of this.nodes.values()) n.start();
  }

  node(id: string) {
    return this.nodes.get(id);
  }
  allNodes() {
    return this.nodes.values();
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
    return n?.spec.kind === 'client' ? (n.p.netMs ?? 20) : (n?.p.linkMs ?? INTERNAL_HOP_MS);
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
        // rede de saída do nó (ADR 0009): tempo de envio que cresce perto da banda cheia
        let tx = 0;
        const mbps = target.p.netMbps;
        if (mbps != null) {
          const bits = (req.respKb ?? 2) * 8192;
          target.net.add(this.now, bits);
          const rho = target.netUsage(this.now) ?? 0;
          tx = bits / (mbps * 1000) / Math.max(0.05, 1 - rho);
        }
        this.after(leg + tx, () => reply(ok, code));
      });
    });
  }

  // ---- sessões e leituras ----------------------------------------------------

  /** Maior `lagMs` entre as réplicas de `primaryId` (0 se não houver). */
  maxLagOf(primaryId: string) {
    let m = 0;
    for (const n of this.nodes.values()) if (n.p.replicaOf === primaryId) m = Math.max(m, n.p.lagMs ?? 0);
    return m;
  }

  /** Estado da sessão, ou `undefined` se ela ainda não foi vista. Marca como usada. */
  session(origin: string, session: number, create = false): SessionState | undefined {
    const k = `${origin}|${session}`;
    let st = this.sessions.get(k);
    if (st) {
      this.sessions.delete(k);
      this.sessions.set(k, st);
    } else if (create) {
      st = { touched: this.now, lastTs: -Infinity, ownWrites: new Map(), seen: new Map() };
      this.sessions.set(k, st);
      if (this.sessions.size > MAX_TRACKED_SESSIONS) this.sessions.delete(this.sessions.keys().next().value!);
    }
    if (st) st.touched = this.now;
    // poda por idade: só olha o mais antigo (a ordem do Map é a do último uso)
    for (const [ok, o] of this.sessions) {
      if (this.now - o.touched < SESSION_IDLE_MS) break;
      this.sessions.delete(ok);
    }
    return st;
  }

  ownVersion(origin: string, session: number, key: number) {
    return this.sessions.get(`${origin}|${session}`)?.ownWrites.get(key);
  }

  /** Chamado no commit do primário: a escrita aconteceu, mesmo que o cliente já tenha estourado o timeout. */
  sessionCommit(origin: string, session: number, key: number, ts: number, version: number) {
    const st = this.session(origin, session, true)!;
    st.lastTs = ts;
    setCapped(st.ownWrites, key, version);
  }

  /** Chamado em `afterWork` do db que serviu a leitura: classifica e registra na janela móvel. */
  recordRead(node: string, req: Req, served: number, primary: boolean) {
    const ev: ReadEvent = { t: this.now, node, primary: primary ? 1 : 0, sess: 0, rywDen: 0, rywNum: 0, monoDen: 0, monoNum: 0 };
    if (req.session !== undefined) {
      ev.sess = 1;
      if (req.own !== undefined) {
        ev.rywDen = 1;
        if (served < req.own) ev.rywNum = 1;
      }
      const st = this.session(req.origin, req.session, true)!;
      const seen = st.seen.get(req.key);
      if (seen !== undefined) {
        ev.monoDen = 1;
        if (served < seen) ev.monoNum = 1;
      }
      if (seen === undefined || served > seen) setCapped(st.seen, req.key, served);
    }
    this.readLog.push(ev);
    if (this.readLog.length > this.readLogCap) {
      const from = this.now - this.windowMs;
      this.readLog = this.readLog.filter((e) => e.t > from);
      this.readLogCap = Math.max(20_000, this.readLog.length * 2);
    }
  }

  /** Efeitos por operação lógica e a janela de primeiros efeitos e duplicados (para `duplicateRate`). */
  private effects = new Map<string, number>();
  private effectLog: { t: number; dup: 0 | 1 }[] = [];
  recordEffect(req: Req) {
    const k = `${req.origin}|${req.logicalId}`;
    const c = (this.effects.get(k) ?? 0) + 1;
    this.effects.set(k, c);
    if (this.effects.size > 200_000) this.effects.delete(this.effects.keys().next().value!);
    if (c <= 2) this.effectLog.push({ t: this.now, dup: c === 2 ? 1 : 0 });
    if (this.effectLog.length > 50_000) this.effectLog = this.effectLog.filter((e) => e.t > this.now - this.windowMs);
  }

  private fanoutLog: { t: number; hedged: 0 | 1 }[] = [];
  recordFanoutLeg(hedged: boolean) {
    this.fanoutLog.push({ t: this.now, hedged: hedged ? 1 : 0 });
    if (this.fanoutLog.length > 100_000) this.fanoutLog = this.fanoutLog.filter((e) => e.t > this.now - this.windowMs);
  }

  private sagaLog: { t: number; bad: 0 | 1; comp: number }[] = [];
  recordSaga(outcome: 'ok' | 'inconsistent', compensations: number) {
    this.sagaLog.push({ t: this.now, bad: outcome === 'inconsistent' ? 1 : 0, comp: compensations });
    if (this.sagaLog.length > 100_000) this.sagaLog = this.sagaLog.filter((e) => e.t > this.now - this.windowMs);
  }

  private quorumLog: { t: number; stale: 0 | 1 }[] = [];
  recordQuorumRead(stale: boolean) {
    this.quorumLog.push({ t: this.now, stale: stale ? 1 : 0 });
    if (this.quorumLog.length > 50_000) this.quorumLog = this.quorumLog.filter((e) => e.t > this.now - this.windowMs);
  }

  recordAttempt() {
    this.attempts++;
  }
  recordFinal(c: Completion) {
    this.finals.push(c);
    if (this.slo) {
      this.sloLog.push({ t: c.t, good: c.ok && c.lat <= this.slo.latencyMs ? 1 : 0 });
      if (this.sloLog.length > 200_000) this.sloLog = this.sloLog.filter((e) => e.t > this.now - this.slo!.budgetWindowMs);
    }
  }
  /** SLO do cenário e o histórico de pedidos bons/ruins na janela do orçamento. */
  private slo?: Slo;
  private sloLog: { t: number; good: 0 | 1 }[] = [];
  recordJob(lat: number, q?: string) {
    this.jobs.push({ t: this.now, lat, q });
  }

  /** Tokens por segundo e custo por milhão de tokens (só com clientes que geram tokens). */
  private tokenMetrics(all: Completion[], span: number, cost: number): Pick<Snapshot, 'tokenRate' | 'costPerMTok'> {
    const hasTokens = [...this.nodes.values()].some((n) => n.spec.kind === 'client' && (n.p.tokensOut ?? 0) > 0);
    if (!hasTokens) return { tokenRate: null, costPerMTok: null };
    const rate = all.reduce((a, f) => a + (f.tokens ?? 0), 0) / span;
    const perMonth = rate * 30 * 24 * 3600;
    return { tokenRate: rate, costPerMTok: perMonth > 0 ? (cost / perMonth) * 1e6 : null };
  }

  /** SLI na janela das métricas, burn rate e orçamento restante na janela do orçamento. */
  private sloMetrics(): Pick<Snapshot, 'sloGood' | 'burnRate' | 'budgetLeft'> {
    const slo = this.slo;
    if (!slo) return { sloGood: null, burnRate: null, budgetLeft: null };
    const now = this.now;
    this.sloLog = this.sloLog.filter((e) => e.t > now - slo.budgetWindowMs);
    const recent = this.sloLog.filter((e) => e.t > now - this.windowMs);
    const good = recent.length ? recent.reduce((a, e) => a + e.good, 0) / recent.length : null;
    const allowed = 1 - slo.target;
    const total = this.sloLog.length;
    const bad = total - this.sloLog.reduce((a, e) => a + e.good, 0);
    return {
      sloGood: good,
      burnRate: good == null ? null : (1 - good) / allowed,
      // orçamento: erros permitidos na janela = (1 − alvo) × pedidos da janela
      budgetLeft: total ? 1 - bad / Math.max(1e-9, allowed * total) : 1,
    };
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

  /** Parâmetros declarados no cenário de cada nó (não são sobrescritos por troca de máquina). */
  private explicit = new Map<string, Set<string>>();

  setParam<K extends keyof NodeParams>(id: string, key: K, value: NodeParams[K]) {
    const n = this.nodes.get(id);
    if (!n) return;
    n.spec.params[key] = value;
    if (key === 'machine') {
      // trocar de máquina aplica vCPU, RAM, rede, disco e custo, menos o que o cenário fixou
      const m = machineParams(value as string);
      const fixed = this.explicit.get(id) ?? new Set();
      for (const f of MACHINE_FIELDS) if (!fixed.has(f) && m[f] != null) n.spec.params[f] = m[f] as never;
    }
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
    this.quorumLog = this.quorumLog.filter((e) => e.t > from);
    this.effectLog = this.effectLog.filter((e) => e.t > from);
    this.fanoutLog = this.fanoutLog.filter((e) => e.t > from);
    this.sagaLog = this.sagaLog.filter((e) => e.t > from);
    const dups = this.effectLog.reduce((a, e) => a + e.dup, 0);
    const firsts = this.effectLog.length - dups;
    this.readLog = this.readLog.filter((e) => e.t > from);

    // Leituras de sessão e no primário: somas na janela móvel, no total e por nó.
    const tot = { reads: 0, primary: 0, rywDen: 0, rywNum: 0, monoDen: 0, monoNum: 0 };
    const perNode = new Map<string, { sess: number; rywDen: number; rywNum: number; monoDen: number; monoNum: number }>();
    for (const e of this.readLog) {
      tot.reads++;
      tot.primary += e.primary;
      tot.rywDen += e.rywDen;
      tot.rywNum += e.rywNum;
      tot.monoDen += e.monoDen;
      tot.monoNum += e.monoNum;
      if (e.sess) {
        const a = perNode.get(e.node) ?? { sess: 0, rywDen: 0, rywNum: 0, monoDen: 0, monoNum: 0 };
        a.sess++;
        a.rywDen += e.rywDen;
        a.rywNum += e.rywNum;
        a.monoDen += e.monoDen;
        a.monoNum += e.monoNum;
        perNode.set(e.node, a);
      }
    }

    const span = Math.min(this.windowMs, Math.max(now, 1)) / 1000;
    const all = this.finals;
    const okCount = all.filter((f) => f.ok).length;
    const lats = all.map((f) => f.lat).sort((a, b) => a - b);

    const byGroup: Snapshot['byGroup'] = {};
    for (const g of new Set(all.map((f) => f.group))) {
      const fs = all.filter((f) => f.group === g);
      const ok = fs.filter((f) => f.ok).length;
      const gl = fs.map((f) => f.lat).sort((a, b) => a - b);
      byGroup[g] = {
        errorRate: fs.length ? ((fs.length - ok) / fs.length) * 100 : 0,
        throughput: ok / span,
        p50: percentile(gl, 50),
        p95: percentile(gl, 95),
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
    let hasFallback = false;
    // shards fora de uso: não custam e aparecem como "sem uso"
    const routers = [...this.nodes.values()].filter((n): n is Station => n instanceof Station && !!n.p.shards?.length);
    const inactive = new Set<string>();
    for (const r of routers) {
      const act = new Set(r.activeShards());
      for (const id of r.p.shards!) if (!act.has(id)) inactive.add(id);
    }
    // autoscaling: servidores desligados não custam; os que estão iniciando custam, mas não atendem
    for (const n of this.nodes.values()) {
      if (!(n instanceof LoadBalancer) || !n.p.autoscale) continue;
      const all = n.p.targets ?? [];
      for (const id of all.slice(n.on + n.booting)) inactive.add(id);
    }
    // fan-out: alvos além do `fanoutCount` também ficam "sem uso" (e, se forem filas, os workers delas)
    for (const n of this.nodes.values()) {
      const all = n.p.fanout;
      if (!all?.length) continue;
      const k = Math.max(1, Math.min(all.length, Math.round(n.p.fanoutCount ?? all.length)));
      for (const id of all.slice(k)) {
        inactive.add(id);
        const w = this.nodes.get(id)?.p.worker;
        if (w) inactive.add(w);
      }
    }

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
        if (n.p.autoscale) m.scaled = { on: n.on, booting: n.booting };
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
        const sn = perNode.get(n.id);
        if (sn) {
          m.ryw = sn.rywDen ? sn.rywNum / sn.rywDen : null;
          m.monotonic = sn.monoDen ? sn.monoNum / sn.monoDen : null;
        }
      }
      if (n instanceof Queue) {
        m.jobP95 = percentile(
          this.jobs.filter((j) => j.q === n.id).map((j) => j.lat).sort((a, b) => a - b),
          95,
        );
        m.backlog = n.queueLen();
        backlog = (backlog ?? 0) + n.queueLen();
      }
      if (n instanceof Limiter) m.limited = (d('limited') / dt) * 1000;
      if (n.p.callConcurrency != null) m.rejected = (d('rejected') / dt) * 1000;
      if (n instanceof Station && (n.p.poolSize ?? 0) > 0)
        m.pool = { busy: n.poolBusy, size: n.p.downstream ? n.effectivePool(n.p.downstream) : n.p.poolSize!, waiting: n.poolQueue.filter((w) => !w.timer.dead).length };
      if (n instanceof Station || n instanceof Cache) {
        const res: NonNullable<NodeMetrics['res']> = {};
        // GPU com batching: uso = fração do tempo com lote rodando; demais: CPU gasta ÷ núcleos
        if (n instanceof Station && (n.p.batchMax ?? 0) > 0) res.gpu = util;
        else if (n instanceof Station) res.cpu = d('cpuMs') / (dt * (n.p.vcpu ?? n.capacity()));
        const ram = n.ramUsage();
        if (ram != null) res.ram = ram;
        const net = n.netUsage(now);
        if (net != null) res.net = net;
        if (n.p.diskIops != null && n.spec.kind === 'db') res.disk = (n.io.get(now) * 1000) / n.p.diskIops;
        m.res = res;
        let top: NodeMetrics['bottleneck'];
        let best = 0.85;
        for (const k of ['cpu', 'gpu', 'ram', 'net', 'disk'] as const) {
          const v = res[k];
          if (v != null && v >= best) {
            best = v;
            top = k;
          }
        }
        // "gargalo" só para máquinas declaradas: sem recursos, a CPU mostrada é só a ocupação das vagas
        const declared = n.p.vcpu != null || n.p.ramGb != null || n.p.netMbps != null || res.disk != null || res.gpu != null;
        if (top && declared) m.bottleneck = top;
      }
      if (n instanceof Station && n.p.breaker) {
        let state: BreakerState = 'closed';
        let opens = 0;
        for (const b of n.breakers.values()) {
          b.opens = b.opens.filter((t) => t > from);
          opens += b.opens.length;
          // o pior estado entre os próximos saltos (normalmente há um só)
          if (b.state === 'open' || (b.state === 'half-open' && state === 'closed')) state = b.state;
        }
        m.breaker = state;
        m.breakerOpens = opens;
      }
      if (n.p.fallback) hasFallback = true;
      // custo do que está ligado: desligar um reserva economiza; ligar custa.
      if (inactive.has(n.id)) m.inactive = true;
      // GPUs com batching: o custo é por GPU (cada vaga é uma placa)
      const units = n instanceof Station && (n.p.batchMax ?? 0) > 0 ? n.capacity() : 1;
      cost += n.spec.kind === 'client' || n.down || inactive.has(n.id) ? 0 : (n.p.costPerMonth ?? 0) * units;
      nodes[n.id] = m;
    }
    for (const n of this.nodes.values()) {
      if (n instanceof LoadBalancer) {
        for (const [t, h] of n.healthy) if (nodes[t]) nodes[t].healthy = h;
      }
    }

    const jobLats = this.jobs.map((j) => j.lat).sort((a, b) => a - b);

    let shardSkew: number | null = null;
    if (routers.length) {
      const loads = routers[0].activeShards().map((id) => nodes[id]?.rps ?? 0);
      const mean = loads.reduce((a, b) => a + b, 0) / loads.length;
      shardSkew = mean > 0 ? Math.max(...loads) / mean : 1;
    }
    const scatterLats = all.filter((f) => f.scatter).map((f) => f.lat).sort((a, b) => a - b);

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
      rywRate: tot.rywDen ? tot.rywNum / tot.rywDen : null,
      monotonicRate: tot.monoDen ? tot.monoNum / tot.monoDen : null,
      primaryReadRate: tot.reads ? tot.primary / tot.reads : null,
      hedgeRate: [...this.nodes.values()].some((n) => n.p.fanout?.length)
        ? this.fanoutLog.length
          ? this.fanoutLog.reduce((a, e) => a + e.hedged, 0) / this.fanoutLog.length
          : 0
        : null,
      ...this.tokenMetrics(all, span, cost),
      inconsistentRate: this.sagaLog.length ? this.sagaLog.reduce((a, e) => a + e.bad, 0) / this.sagaLog.length : null,
      compensationRate: this.sagaLog.length ? this.sagaLog.reduce((a, e) => a + e.comp, 0) / span : null,
      ...this.sloMetrics(),
      duplicateRate: this.effectLog.length ? Math.min(1, dups / Math.max(1, firsts)) : null,
      quorumStaleRate: [...this.nodes.values()].some((n) => n.p.replicas?.length)
        ? this.quorumLog.length
          ? this.quorumLog.reduce((a, e) => a + e.stale, 0) / this.quorumLog.length
          : 0
        : null,
      shardSkew,
      movedRate: routers.length ? (routers[0].checkReshard(), routers[0].movedFrac) : null,
      scatterP95: percentile(scatterLats, 95),
      degradedRate: hasFallback ? (okCount ? all.filter((f) => f.degraded).length / okCount : 0) : null,
      backlog,
      jobLatency: percentile(jobLats, 95),
      dbRps,
      byGroup,
      nodes,
    };
  }
}

const EMPTY: Counters = { handled: 0, busyIntegral: 0, hits: 0, misses: 0, stale: 0, reads: 0, limited: 0, rejected: 0, cpuMs: 0 };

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
    for (const t of p.shards ?? []) add(n.id, t);
    for (const t of p.replicas ?? []) add(n.id, t);
    for (const t of p.fanout ?? []) add(n.id, t);
    for (const t of p.pipeline ?? []) add(n.id, t);
    for (const t of p.readFrom ?? []) add(n.id, t);
    add(n.id, p.writeTo);
    add(n.id, p.worker, 'async');
    if (p.replicaOf) add(p.replicaOf, n.id, 'repl');
  }
  return out;
}
