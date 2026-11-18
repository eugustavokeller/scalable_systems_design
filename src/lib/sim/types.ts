/**
 * Tipos do motor de simulação.
 *
 * Diferente do site original (que tinha métricas fixas por passo), aqui cada
 * número é CALCULADO por uma simulação de eventos discretos. O autor da lição
 * descreve a topologia e os parâmetros; o resto emerge.
 */

export type NodeKind =
  | 'client'
  | 'lb'
  | 'server'
  | 'cache'
  | 'db'
  | 'queue'
  | 'worker'
  | 'limiter';

export type ReqKind = 'read' | 'write' | 'heavy';

export type LbStrategy = 'round-robin' | 'least-conn' | 'random' | 'p2c';
export type RetryPolicy = 'none' | 'immediate' | 'backoff';

/** Todos os parâmetros possíveis. Cada tipo de nó usa um subconjunto. */
export interface NodeParams {
  // --- client ---
  /** Requisições lógicas por segundo geradas por este cliente. */
  rps?: number;
  /** Fração de escritas (0..1). */
  writeRatio?: number;
  /** Fração de requisições pesadas (0..1). */
  heavyRatio?: number;
  /** Tamanho do espaço de chaves (para cache / réplicas). */
  keys?: number;
  /** Expoente de Zipf: quanto maior, mais concentrado o acesso. */
  zipf?: number;
  timeoutMs?: number;
  retry?: RetryPolicy;
  maxAttempts?: number;
  /** Latência de rede (ida) entre o cliente e o primeiro salto. */
  netMs?: number;
  /** Para onde o nó envia: client → target. */
  target?: string;

  // --- lb ---
  strategy?: LbStrategy;
  targets?: string[];
  lbMs?: number;
  healthChecks?: boolean;
  checkEveryMs?: number;
  unhealthyAfter?: number;

  // --- server / db / worker ---
  concurrency?: number;
  serviceMs?: number;
  heavyFactor?: number;
  writeFactor?: number;
  queueLimit?: number;
  downstream?: string;
  /** Leituras são distribuídas entre estes nós (réplicas). */
  readFrom?: string[];
  /** Escritas vão para este nó (primário). */
  writeTo?: string;
  costPerMonth?: number;
  /** db réplica: id do primário e atraso de replicação. */
  replicaOf?: string;
  lagMs?: number;

  // --- cache ---
  capacity?: number;
  ttlMs?: number;
  hitMs?: number;

  // --- queue ---
  maxBacklog?: number;
  worker?: string;
  enqueueMs?: number;

  // --- limiter ---
  enabled?: boolean;
  perClientRps?: number;
  burst?: number;
}

export interface NodeSpec {
  id: string;
  kind: NodeKind;
  label: string;
  /** Posição no viewBox 1000 × 560. */
  x: number;
  y: number;
  params: NodeParams;
  down?: boolean;
  /** Rótulo do grupo de clientes (ex.: "abusivo"), usado em métricas por origem. */
  group?: string;
}

export interface Scenario {
  nodes: NodeSpec[];
  seed?: number;
  /** Janela das métricas, em ms de simulação. */
  windowMs?: number;
}

export interface Req {
  id: number;
  logicalId: number;
  origin: string;
  kind: ReqKind;
  key: number;
  born: number;
  attempt: number;
}

export type ReplyCode = 'ok' | 'down' | '503' | '429' | 'timeout' | 'full' | 'lb-down';
export type Reply = (ok: boolean, code?: ReplyCode) => void;

/** Um salto visual entre dois nós — consumido pelo renderizador. */
export interface Hop {
  from: string;
  to: string;
  kind: ReqKind | 'ping' | 'job';
  dir: 'req' | 'res';
  ok: boolean;
  /** Tempo de simulação em que o salto começou. */
  t: number;
}

export interface NodeMetrics {
  util: number; // 0..1
  queue: number;
  rps: number;
  down: boolean;
  healthy?: boolean;
  hitRate?: number;
  stale?: number;
  backlog?: number;
  limited?: number;
  active?: number;
}

export interface Snapshot {
  t: number;
  offered: number;
  throughput: number;
  errorRate: number; // %
  p50: number | null;
  p95: number | null;
  p99: number | null;
  amplification: number;
  cost: number;
  hitRate: number | null;
  staleRate: number | null;
  backlog: number | null;
  jobLatency: number | null;
  dbRps: number;
  byGroup: Record<string, { errorRate: number; throughput: number; p95: number | null }>;
  nodes: Record<string, NodeMetrics>;
}

export type MetricKey = Exclude<keyof Snapshot, 't' | 'byGroup' | 'nodes'>;
