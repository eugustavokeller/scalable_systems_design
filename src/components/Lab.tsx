import { useEffect, useMemo, useRef, useState } from 'react';
import { MISSIONS, MISSION_LEVELS, getMission, type Mission, type MissionLevel } from '@/course/missions';
import { playerHoldMs } from '@/course/types';
import { progress, useProgress } from '@/lib/progress';
import { COL, cache, db, ids, lb, limiter, pool, queue, server, spread, users, worker } from '@/course/builders';
import type { Control } from '@/course/types';
import type { NodeKind, NodeSpec, Scenario, WatchKey } from '@/lib/sim/types';
import { ControlList } from './Controls';
import { Icon } from './Icon';
import { MetricStrip } from './Metrics';
import { ResourceBars } from './Resources';
import { MACHINES } from '@/lib/sim/machines';
import {
  ADDABLE,
  KIND_LABEL,
  addNode,
  candidates,
  decodeScenario,
  encodeScenario,
  linkFields,
  parseScenario,
  removeNode,
  serialize,
  setLink,
  warnings,
  type LinkField,
} from './labEditor';
import { SimView } from './SimView';
import { DiagramExport } from './DiagramExport';
import { SPEEDS, useSimulation } from './useSimulation';
import { dict } from '@/i18n';
import { label as tr } from '@/i18n/labels';
import { withLang, useLang, useT } from '@/i18n/react';
import { localizeControls } from '@/course/localize';
import { track } from '@/lib/track';

interface Preset {
  id: string;
  name: string;
  blurb: string;
  scenario: Scenario;
}

/** Posições verticais das 3 réplicas da topologia `sessoes`, calculadas uma vez. */
const SESSOES_Y = spread(3, 150);
/** Posições verticais dos 6 shards da topologia `shards`. */
const SHARDS_Y = spread(6, 82);
const SHARD_IDS = ['s1', 's2', 's3', 's4', 's5', 's6'];
/** Réplicas sem líder da topologia `quorum`. */
const QUORUM_IDS = ['r1', 'r2', 'r3'];
const QUORUM_Y = spread(3, 150);
/** Backends da topologia `fanout`. */
const FANOUT_IDS = Array.from({ length: 10 }, (_, i) => `b${i + 1}`);
const FANOUT_Y = spread(10, 46);
/** Assinantes da topologia `eventos`. */
const EVENT_SUBS = [
  { id: 'email', label: 'E-mail', ms: 300, workers: 4 },
  { id: 'estoque', label: 'Estoque', ms: 40, workers: 2 },
  { id: 'analytics', label: 'Analytics', ms: 600, workers: 6 },
  { id: 'fraude', label: 'Antifraude', ms: 200, workers: 4 },
];
const EVENT_Y = spread(4, 120);
/** Gateways da topologia `chat`. */
const CHAT_GW = ['g1', 'g2', 'g3', 'g4'];
const CHAT_Y = spread(4, 110);

export const PRESETS: Preset[] = [
  {
    id: 'monolito',
    name: 'Monólito',
    blurb: 'Um servidor, um banco. O ponto de partida de todo sistema.',
    scenario: {
      nodes: [
        users('users', { target: 'app', rps: 60, writeRatio: 0.1 }),
        server('app', { downstream: 'db' }, { label: 'App' }),
        db('db'),
      ],
    },
  },
  {
    id: 'pool',
    name: 'Pool + LB',
    blurb: 'Escala horizontal com balanceador e health checks.',
    scenario: {
      nodes: [
        users('users', { target: 'lb', rps: 180, writeRatio: 0.1 }),
        lb('lb', { targets: ['a', 'b', 'c'], strategy: 'least-conn', healthChecks: true }),
        ...pool(3, { downstream: 'db' }),
        db('db', { concurrency: 16 }),
      ],
    },
  },
  {
    id: 'cache',
    name: 'Com cache',
    blurb: 'Cache-aside na frente de um banco lento.',
    scenario: {
      nodes: [
        users('users', { target: 'lb', rps: 160, writeRatio: 0.05 }),
        lb('lb', { targets: ['a', 'b'], strategy: 'least-conn', healthChecks: true }),
        ...pool(2, { downstream: 'cache', concurrency: 8 }),
        cache('cache', { downstream: 'db', capacity: 300 }),
        db('db', { serviceMs: 60 }),
      ],
    },
  },
  {
    id: 'replicas',
    name: 'Réplicas de leitura',
    blurb: 'Primário para escritas, réplicas para leituras e o atraso entre eles.',
    scenario: {
      nodes: [
        users('users', { target: 'lb', rps: 220, writeRatio: 0.15, keys: 300 }),
        lb('lb', { targets: ['a', 'b'], strategy: 'least-conn', healthChecks: true }),
        ...pool(2, { readFrom: ['r1', 'r2'], writeTo: 'p', concurrency: 10 }),
        db('p', { serviceMs: 30 }, { label: 'Primário', y: 150 }),
        db('r1', { replicaOf: 'p', lagMs: 300, serviceMs: 30 }, { label: 'Réplica 1', y: 280 }),
        db('r2', { replicaOf: 'p', lagMs: 300, serviceMs: 30 }, { label: 'Réplica 2', y: 410 }),
      ],
    },
  },
  {
    id: 'async',
    name: 'Assíncrono',
    blurb: 'A API enfileira, os workers processam no seu ritmo.',
    scenario: {
      nodes: [
        users('users', { target: 'api', rps: 40 }),
        server('api', { downstream: 'q', serviceMs: 10 }, { label: 'API', x: 330 }),
        queue('q', { worker: 'w' }, { x: 600 }),
        worker('w', { concurrency: 6, serviceMs: 250 }, { x: 870 }),
      ],
    },
  },
  {
    id: 'borda',
    name: 'Borda protegida',
    blurb: 'Rate limiting por cliente contra um script abusivo.',
    scenario: {
      nodes: [
        users('users', { target: 'rl', rps: 40 }, { group: 'normal', y: 190 }),
        users('bot', { target: 'rl', rps: 260 }, { label: 'Script abusivo', group: 'bot', y: 370 }),
        limiter('rl', { downstream: 'lb', perClientRps: 50, burst: 50 }),
        lb('lb', { targets: ['a', 'b', 'c'], strategy: 'least-conn' }, { x: 500 }),
        ...pool(3).map((n) => ({ ...n, x: 780 })),
      ],
    },
  },
  {
    id: 'sessoes',
    name: 'Réplicas e sessões',
    blurb: 'Cada usuário vê a própria escrita? Janela no primário, réplica em dia e sessão fixa.',
    scenario: {
      nodes: [
        users('users', {
          target: 'app',
          rps: 150,
          writeRatio: 0.1,
          keys: 200,
          zipf: 1.2,
          sessions: 12,
          followReadMs: 50,
        }),
        server(
          'app',
          {
            readFrom: ['r1', 'r2', 'r3'],
            writeTo: 'p',
            readRouting: 'round-robin',
            rywMode: 'off',
            rywWindowMs: 0,
            concurrency: 32,
            serviceMs: 5,
          },
          { label: 'App' },
        ),
        db('p', { serviceMs: 24, concurrency: 4 }, { label: 'Primário', x: COL.cache }),
        ...[100, 600, 1500].map((lagMs, i) =>
          db(`r${i + 1}`, { replicaOf: 'p', lagMs, serviceMs: 24, concurrency: 4 }, { label: `Réplica ${i + 1}`, y: SESSOES_Y[i] }),
        ),
      ],
    },
  },
  {
    id: 'dependencia',
    name: 'Dependência instável',
    blurb: 'Só o checkout chama o frete. Derrube o frete e veja o catálogo cair junto, até ligar timeout, breaker e fallback.',
    scenario: {
      nodes: [
        users('cat', { target: 'app', rps: 50 }, { label: 'Catálogo', group: 'catalogo', y: 200 }),
        users('chk', { target: 'app', rps: 20, heavyRatio: 1 }, { label: 'Checkout', group: 'checkout', y: 360 }),
        server(
          'app',
          {
            concurrency: 16,
            serviceMs: 20,
            heavyFactor: 1,
            queueLimit: 64,
            downstream: 'frete',
            downstreamKinds: ['heavy'],
            callTimeoutMs: 5000,
            callConcurrency: 16,
            breaker: false,
            breakerThreshold: 50,
            breakerOpenMs: 3000,
            fallback: false,
          },
          { label: 'Loja' },
        ),
        server('frete', { concurrency: 8, serviceMs: 60, heavyFactor: 1, queueLimit: 200 }, { label: 'Serviço de frete', x: COL.data }),
      ],
    },
  },
  {
    id: 'shards',
    name: 'Shards',
    blurb: 'Escritas divididas entre bancos. Troque a estratégia, mude o número de shards e esquente uma chave.',
    scenario: {
      nodes: [
        users('users', { target: 'r', rps: 200, writeRatio: 0.5, zipf: 0.9, scatterRatio: 0 }),
        server(
          'r',
          { concurrency: 128, serviceMs: 3, heavyFactor: 1, queueLimit: 200, shards: SHARD_IDS, shardCount: 3, shardStrategy: 'hash-mod' },
          { label: 'Roteador' },
        ),
        ...SHARD_IDS.map((id, i) => db(id, { concurrency: 4, serviceMs: 25 }, { label: `Shard ${i + 1}`, x: COL.data, y: SHARDS_Y[i] })),
      ],
    },
  },
  {
    id: 'quorum',
    name: 'Quórum',
    blurb: 'Réplicas sem líder. Ajuste W e R, derrube uma réplica e veja disponibilidade e leituras velhas mudarem.',
    scenario: {
      nodes: [
        users('rd', { target: 'c', rps: 150, keys: 300, zipf: 1 }, { label: 'Leituras', group: 'leitura', y: 200 }),
        users('wr', { target: 'c', rps: 40, writeRatio: 1, keys: 300, zipf: 1 }, { label: 'Escritas', group: 'escrita', y: 360 }),
        server(
          'c',
          { concurrency: 256, serviceMs: 2, queueLimit: 200, replicas: QUORUM_IDS, writeQuorum: 2, readQuorum: 2, readRepair: false },
          { label: 'Coordenador' },
        ),
        ...QUORUM_IDS.map((id, i) => db(id, { concurrency: 8, serviceMs: 12 }, { label: `Réplica ${i + 1}`, x: COL.data, y: QUORUM_Y[i] })),
      ],
    },
  },
  {
    id: 'autoscaling',
    name: 'Autoscaling',
    blurb: 'Até 10 servidores que ligam e desligam pela utilização. Mude a carga de repente e veja o tempo de boot cobrar o preço.',
    scenario: {
      nodes: [
        users('users', { target: 'lb', rps: 150 }),
        lb('lb', { targets: ids(10), strategy: 'least-conn', autoscale: true, asMin: 2, asMax: 10, asTarget: 0.6, asBootMs: 20_000 }),
        ...pool(10),
      ],
    },
  },
  {
    id: 'pagamentos',
    name: 'Pagamentos',
    blurb: 'Retries e fila com prazo de confirmação. Encontre de onde vêm os efeitos duplicados e elimine-os.',
    scenario: {
      nodes: [
        users('users', { target: 'api', rps: 6, timeoutMs: 300, retry: 'backoff', maxAttempts: 3 }, { label: 'App' }),
        server('api', { concurrency: 16, serviceMs: 220, downstream: 'q' }, { label: 'API' }),
        queue('q', { worker: 'w', visibilityMs: 600 }, { label: 'Fila' }),
        worker('w', { concurrency: 8, serviceMs: 700, idempotent: false, dedupTtlMs: 60_000 }, { label: 'Workers', x: COL.data }),
      ],
    },
  },
  {
    id: 'fanout',
    name: 'Fan-out',
    blurb: 'Uma página que chama dez serviços. Veja a pausa rara de cada um virar a cauda de todos, e corte com pedidos de reserva.',
    scenario: {
      nodes: [
        users('users', { target: 'page', rps: 40 }),
        server('page', { concurrency: 128, serviceMs: 5, queueLimit: 200, fanout: FANOUT_IDS, fanoutCount: 10, hedgeMs: 300 }, { label: 'Página' }),
        ...FANOUT_IDS.map((id, i) =>
          server(id, { concurrency: 8, serviceMs: 20, stallRatio: 0.01, stallMs: 500 }, { label: `Serviço ${i + 1}`, x: COL.data, y: FANOUT_Y[i] }),
        ),
      ],
    },
  },
  {
    id: 'eventos',
    name: 'Eventos',
    blurb: 'O checkout publica "pedido pago" e cada assinante consome da própria fila. Derrube um, subdimensione outro, ative um novo.',
    scenario: {
      nodes: [
        users('users', { target: 'chk', rps: 8 }, { label: 'Compradores' }),
        server('chk', { concurrency: 64, serviceMs: 10, fanout: EVENT_SUBS.map((s) => `q-${s.id}`), fanoutCount: 3 }, { label: 'Checkout' }),
        ...EVENT_SUBS.map((s, i) => queue(`q-${s.id}`, { worker: `w-${s.id}` }, { label: `Fila ${s.label.toLowerCase()}`, y: EVENT_Y[i] })),
        ...EVENT_SUBS.map((s, i) => worker(`w-${s.id}`, { concurrency: s.workers, serviceMs: s.ms }, { label: s.label, x: COL.data, y: EVENT_Y[i] })),
      ],
    },
  },
  // ---- roteiro 4 (ADR 0014) ----
  {
    id: 'sobrecarga',
    name: 'Sobrecarga',
    blurb: 'Checkout e relatórios disputando uma API acima da capacidade. Encurte a fila, descarte vencidos, descarte baixa prioridade.',
    scenario: {
      nodes: [
        users('chk', { target: 'api', rps: 85, timeoutMs: 1000 }, { label: 'Checkout', group: 'checkout', y: 200 }),
        users('rel', { target: 'api', rps: 12, heavyRatio: 1, timeoutMs: 1000 }, { label: 'Relatórios', group: 'relatorios', y: 360 }),
        server('api', { concurrency: 4, serviceMs: 40, heavyFactor: 6, queueLimit: 500, dropExpired: false, shedLowPriority: false }, { label: 'API' }),
      ],
    },
  },
  {
    id: 'outbox',
    name: 'Outbox',
    blurb: 'Gravar o pedido e publicar o evento: duas escritas. Broker instável, confirmações perdidas, relay e consumidor idempotente.',
    scenario: {
      windowMs: 10_000,
      nodes: [
        users('users', { target: 'api', rps: 40, writeRatio: 1, keys: 100_000, zipf: 0.5 }, { label: 'Compradores' }),
        server('api', { concurrency: 32, serviceMs: 5, pipeline: ['db', 'broker'], outbox: false }, { label: 'API de pedidos' }),
        db('db', { concurrency: 8, serviceMs: 20, relayEveryMs: 200 }, { label: 'Banco de pedidos', y: 180 }),
        queue('broker', { worker: 'estoque', failRatio: 0.03, ackLossRatio: 0.03 }, { label: 'Broker', y: 380 }),
        worker('estoque', { concurrency: 4, serviceMs: 40, idempotent: false }, { label: 'Estoque', x: COL.data, y: 380 }),
      ],
    },
  },
  {
    id: 'linha-quente',
    name: 'Linha quente',
    blurb: 'Todo mundo comprando o mesmo ingresso. Sem controle, com lock ou otimista; encurte a transação e divida a linha.',
    scenario: {
      nodes: [
        users('users', { target: 'app', rps: 150, writeRatio: 1, keys: 1 }, { label: 'Compradores' }),
        server('app', { concurrency: 128, serviceMs: 5, queueLimit: 200, downstream: 'db' }, { label: 'App de ingressos' }),
        db('db', { concurrency: 32, serviceMs: 10, writeFactor: 1, queueLimit: 200, cc: 'none', lockHoldMs: 30, keySplit: 1 }, { label: 'Banco' }),
      ],
    },
  },
  {
    id: 'deploy',
    name: 'Deploy',
    blurb: 'Deploys contínuos numa frota de 4 servidores, com SLO. Ondas, drenagem, servidor extra e canário contra uma versão com bug.',
    scenario: {
      slo: { latencyMs: 500, target: 0.99, budgetWindowMs: 60_000 },
      windowMs: 15_000,
      nodes: [
        users('users', { target: 'lb', rps: 360 }),
        lb('lb', {
          targets: ids(5),
          deployEveryMs: 3000,
          deployBootMs: 4000,
          deployBatch: 4,
          drain: false,
          canary: false,
          canaryMs: 2000,
          deploySurge: 1,
          useSurge: false,
          releaseFail: 0.1,
        }),
        ...pool(5, { concurrency: 4, serviceMs: 40, queueLimit: 40 }),
      ],
    },
  },
  {
    id: 'feed',
    name: 'Feed',
    blurb: 'Timelines prontas no cache, fan-out na escrita e celebridades que travam a fila. Experimente o modelo híbrido.',
    scenario: {
      windowMs: 10_000,
      nodes: [
        users('leit', { target: 'tl', rps: 400, keys: 5000, zipf: 1.1 }, { label: 'Quem lê', group: 'leitura', y: 150 }),
        users('aut', { target: 'posts', rps: 30, heavyRatio: 0.02 }, { label: 'Quem posta', group: 'post', y: 420 }),
        server('tl', { concurrency: 128, serviceMs: 3, queueLimit: 200, fanout: ['tlc', 'celeb'], fanoutCount: 1 }, { label: 'Timeline', y: 150 }),
        cache('tlc', { capacity: 5000, ttlMs: 60_000, downstream: 'tldb' }, { label: 'Timelines prontas', y: 90 }),
        db('tldb', { concurrency: 16, serviceMs: 15 }, { label: 'Banco de timelines', y: 90 }),
        db('celeb', { concurrency: 16, serviceMs: 15 }, { label: 'Posts de celebridades', x: COL.cache, y: 240 }),
        server('posts', { concurrency: 32, serviceMs: 10, downstream: 'fan', heavyBypass: false }, { label: 'API de posts', y: 420 }),
        queue('fan', { worker: 'fw' }, { label: 'Fila de fan-out', y: 420 }),
        worker('fw', { concurrency: 12, serviceMs: 40, heavyFactor: 1000, costPerSlot: 90 }, { label: 'Workers de fan-out', y: 420 }),
      ],
    },
  },
  {
    id: 'particoes',
    name: 'Log particionado',
    blurb: 'Eventos de pedidos num tópico estilo Kafka. Partições, consumidores, ordem por chave e uma mensagem envenenada.',
    scenario: {
      windowMs: 6000,
      nodes: [
        users('app', { target: 'api', rps: 120, keys: 60, zipf: 0.6, poisonRatio: 0.002 }, { label: 'Eventos de pedidos' }),
        server('api', { concurrency: 32, serviceMs: 5, downstream: 'log' }, { label: 'API' }),
        queue('log', { worker: 'cons', partitions: 0, maxDeliveries: 0 }, { label: 'Tópico "pedidos"' }),
        worker('cons', { concurrency: 8, serviceMs: 25 }, { label: 'Consumidores', x: COL.data }),
      ],
    },
  },
  {
    id: 'lider',
    name: 'Líder',
    blurb: 'Dois bancos candidatos a líder, pausas de GC e partições de rede. Ajuste o timeout da eleição e ligue as leases.',
    scenario: {
      windowMs: 20_000,
      nodes: [
        users('ua', { target: 'appA', rps: 60, writeRatio: 1, timeoutMs: 1500 }, { label: 'Usuários zona A', group: 'zona_a', y: 180 }),
        users('ub', { target: 'appB', rps: 60, writeRatio: 1, timeoutMs: 1500 }, { label: 'Usuários zona B', group: 'zona_b', y: 380 }),
        server(
          'appA',
          {
            concurrency: 64,
            serviceMs: 5,
            queueLimit: 200,
            leaders: ['db1', 'db2'],
            electionTimeoutMs: 400,
            pauseEveryMs: 5000,
            pauseMs: 1200,
            isolateEveryMs: 15_000,
            isolateMs: 4000,
            isolatedWith: ['appA'],
            leases: false,
          },
          { label: 'App zona A', y: 180 },
        ),
        server('appB', { concurrency: 64, serviceMs: 5, queueLimit: 200, leaders: ['db1', 'db2'] }, { label: 'App zona B', y: 380 }),
        db('db1', { concurrency: 16, serviceMs: 10 }, { label: 'Banco 1', x: COL.data, y: 180 }),
        db('db2', { concurrency: 16, serviceMs: 10 }, { label: 'Banco 2', x: COL.data, y: 380 }),
      ],
    },
  },
  {
    id: 'chat',
    name: 'Chat',
    blurb: '3.000 conexões abertas em gateways limitados por memória. Derrube um gateway e veja a tempestade de reconexões.',
    scenario: {
      windowMs: 6000,
      nodes: [
        users('app', { target: 'lb', connections: 600, rps: 100, reconnect: 'immediate', timeoutMs: 2000 }, { label: 'Usuários online', group: 'mensagens' }),
        lb('lb', { targets: CHAT_GW, strategy: 'p2c', healthChecks: true, activeTargets: 3 }),
        ...CHAT_GW.map((id, i) =>
          server(
            id,
            { concurrency: 16, serviceMs: 4, heavyFactor: 25, queueLimit: 64, ramGb: 2.1, baseRamGb: 0.5, memPerConnMb: 5.8, oomKill: true, downstream: 'chat' },
            { label: `Gateway ${i + 1}`, y: CHAT_Y[i] },
          ),
        ),
        server('chat', { concurrency: 32, serviceMs: 8, queueLimit: 200 }, { label: 'Serviço de chat', x: COL.data }),
      ],
    },
  },
];

const SHARD_STRATEGY = [
  { value: 'range', label: 'Por faixa' },
  { value: 'hash-mod', label: 'Hash % N' },
  { value: 'consistent', label: 'Consistente' },
];

const READ_ROUTING = [
  { value: 'round-robin', label: 'Rodízio' },
  { value: 'sticky', label: 'Sessão fixa' },
];

const RYW_MODE = [
  { value: 'off', label: 'Sem garantia' },
  { value: 'primary-window', label: 'Janela no primário' },
  { value: 'caught-up', label: 'Réplica em dia' },
];

const RECONNECT = [
  { value: 'immediate', label: 'Na hora' },
  { value: 'jitter', label: 'Espera sorteada' },
];

const CC_OPTIONS = [
  { value: 'none', label: 'Sem controle' },
  { value: 'lock', label: 'Lock' },
  { value: 'optimistic', label: 'Otimista' },
];

const RETRY = [
  { value: 'none', label: 'Sem retry' },
  { value: 'immediate', label: 'Imediato' },
  { value: 'backoff', label: 'Backoff' },
];

/** Esquema de controles gerado por tipo de nó: qualquer topologia ganha um inspetor. */
const MACHINE_OPTIONS = MACHINES.map((m) => ({ value: m.id, label: m.label }));

export function controlsFor(n: NodeSpec, hasSessions = false): Control[] {
  const id = n.id;
  const down: Control = { type: 'down', node: id, label: n.label };
  /** Máquina do catálogo (ADR 0009): trocar aplica vCPU, RAM, rede, disco e custo. */
  const machine: Control = { type: 'select', node: id, param: 'machine', label: 'Máquina', options: MACHINE_OPTIONS };
  const map: Record<NodeKind, Control[]> = {
    client: [
      { type: 'slider', node: id, param: 'rps', label: 'Pedidos por segundo', min: 0, max: 600, step: 10, unit: '/s' },
      { type: 'slider', node: id, param: 'writeRatio', label: 'Fração de escritas', min: 0, max: 0.6, step: 0.05 },
      { type: 'slider', node: id, param: 'heavyRatio', label: 'Fração de pedidos pesados', min: 0, max: 0.3, step: 0.02 },
      { type: 'slider', node: id, param: 'timeoutMs', label: 'Timeout', min: 100, max: 5000, step: 100, unit: 'ms' },
      { type: 'select', node: id, param: 'retry', label: 'Retry', options: RETRY },
      ...(n.params.scatterRatio != null
        ? ([
            { type: 'slider', node: id, param: 'zipf', label: 'Concentração de acesso (zipf)', min: 0.5, max: 2, step: 0.1 },
            { type: 'slider', node: id, param: 'scatterRatio', label: 'Buscas em todos os shards', min: 0, max: 0.3, step: 0.05 },
          ] as Control[])
        : []),
      ...(n.params.sessions
        ? [{ type: 'slider', node: id, param: 'followReadMs', label: 'Recarregar depois de salvar', min: 0, max: 1000, step: 50, unit: 'ms' } as Control]
        : []),
      ...(n.params.connections
        ? [{ type: 'select', node: id, param: 'reconnect', label: 'Reconexão', options: RECONNECT } as Control]
        : []),
    ],
    lb: [
      {
        type: 'select',
        node: id,
        param: 'strategy',
        label: 'Estratégia',
        options: [
          { value: 'round-robin', label: 'Round robin' },
          { value: 'least-conn', label: 'Menos conexões' },
          { value: 'p2c', label: '2 escolhas' },
        ],
      },
      { type: 'toggle', node: id, param: 'healthChecks', label: 'Health checks' },
      ...(n.params.autoscale != null
        ? ([
            { type: 'toggle', node: id, param: 'autoscale', label: 'Autoscaling' },
            { type: 'slider', node: id, param: 'asMin', label: 'Mínimo ligados', min: 1, max: n.params.targets?.length ?? 10, step: 1 },
            { type: 'slider', node: id, param: 'asTarget', label: 'Utilização alvo', min: 0.3, max: 0.9, step: 0.05 },
            { type: 'slider', node: id, param: 'asBootMs', label: 'Tempo de boot', min: 2000, max: 60_000, step: 1000, unit: 'ms' },
          ] as Control[])
        : []),
      ...(n.params.activeTargets != null
        ? [{ type: 'slider', node: id, param: 'activeTargets', label: 'Servidores ligados', min: 1, max: n.params.targets?.length ?? 4, step: 1 } as Control]
        : []),
      ...(n.params.deployEveryMs != null
        ? ([
            { type: 'slider', node: id, param: 'deployBatch', label: 'Servidores por onda', min: 1, max: n.params.targets?.length ?? 4, step: 1 },
            { type: 'toggle', node: id, param: 'drain', label: 'Drenar antes de reiniciar' },
            { type: 'toggle', node: id, param: 'canary', label: 'Canário' },
            ...(n.params.deploySurge ? [{ type: 'toggle', node: id, param: 'useSurge', label: 'Servidor extra no deploy' }] : []),
            { type: 'slider', node: id, param: 'releaseFail', label: 'Falhas da versão nova', min: 0, max: 0.5, step: 0.05 },
          ] as Control[])
        : []),
      down,
    ],
    server: [
      machine,
      { type: 'slider', node: id, param: 'concurrency', label: 'Vagas (pedidos simultâneos)', min: 1, max: 32, step: 1 },
      { type: 'slider', node: id, param: 'serviceMs', label: 'Tempo por pedido', min: 5, max: 400, step: 5, unit: 'ms' },
      { type: 'slider', node: id, param: 'queueLimit', label: 'Limite da fila', min: 0, max: 200, step: 4 },
      ...(hasSessions && n.params.readFrom?.length
        ? ([
            { type: 'select', node: id, param: 'readRouting', label: 'Roteamento das leituras', options: READ_ROUTING },
            { type: 'select', node: id, param: 'rywMode', label: 'Garantia de leitura da própria escrita', options: RYW_MODE },
            { type: 'slider', node: id, param: 'rywWindowMs', label: 'Janela no primário', min: 0, max: 3000, step: 100, unit: 'ms' },
          ] as Control[])
        : []),
      ...(n.params.replicas?.length
        ? ([
            { type: 'slider', node: id, param: 'writeQuorum', label: 'W (confirmações por escrita)', min: 1, max: n.params.replicas.length, step: 1 },
            { type: 'slider', node: id, param: 'readQuorum', label: 'R (respostas por leitura)', min: 1, max: n.params.replicas.length, step: 1 },
            { type: 'toggle', node: id, param: 'readRepair', label: 'Read repair' },
          ] as Control[])
        : []),
      ...(n.params.fanout?.length
        ? ([
            { type: 'slider', node: id, param: 'fanoutCount', label: 'Serviços chamados', min: 1, max: n.params.fanout.length, step: 1 },
            { type: 'slider', node: id, param: 'hedgeMs', label: 'Pedir reserva depois de', min: 5, max: 300, step: 5, unit: 'ms' },
          ] as Control[])
        : []),
      ...(n.params.dropExpired != null || n.params.shedLowPriority != null
        ? ([
            { type: 'toggle', node: id, param: 'dropExpired', label: 'Descartar vencidos' },
            { type: 'toggle', node: id, param: 'shedLowPriority', label: 'Descartar baixa prioridade' },
          ] as Control[])
        : []),
      ...(n.params.outbox != null ? [{ type: 'toggle', node: id, param: 'outbox', label: 'Outbox' } as Control] : []),
      ...(n.params.heavyBypass != null ? [{ type: 'toggle', node: id, param: 'heavyBypass', label: 'Pesados sem fan-out' } as Control] : []),
      ...(n.params.electionTimeoutMs != null
        ? ([
            { type: 'slider', node: id, param: 'electionTimeoutMs', label: 'Timeout da eleição', min: 200, max: 5000, step: 100, unit: 'ms' },
            { type: 'toggle', node: id, param: 'leases', label: 'Leases' },
          ] as Control[])
        : []),
      ...(n.params.stallRatio != null
        ? ([
            { type: 'slider', node: id, param: 'stallRatio', label: 'Pedidos com pausa', min: 0, max: 0.1, step: 0.005 },
            { type: 'slider', node: id, param: 'stallMs', label: 'Duração da pausa', min: 50, max: 2000, step: 50, unit: 'ms' },
          ] as Control[])
        : []),
      ...(n.params.shards?.length
        ? ([
            { type: 'slider', node: id, param: 'shardCount', label: 'Shards em uso', min: 1, max: n.params.shards.length, step: 1 },
            { type: 'select', node: id, param: 'shardStrategy', label: 'Como escolher o dono', options: SHARD_STRATEGY },
          ] as Control[])
        : []),
      ...(n.params.callTimeoutMs != null || n.params.breaker != null
        ? ([
            { type: 'slider', node: id, param: 'callTimeoutMs', label: 'Timeout da chamada', min: 100, max: 5000, step: 100, unit: 'ms' },
            { type: 'slider', node: id, param: 'callConcurrency', label: 'Vagas para a dependência (bulkhead)', min: 1, max: 32, step: 1 },
            { type: 'toggle', node: id, param: 'breaker', label: 'Circuit breaker' },
            { type: 'slider', node: id, param: 'breakerThreshold', label: 'Limiar do breaker', min: 1, max: 90, step: 1, unit: '%' },
            { type: 'slider', node: id, param: 'breakerOpenMs', label: 'Tempo aberto', min: 500, max: 10_000, step: 500, unit: 'ms' },
            { type: 'toggle', node: id, param: 'fallback', label: 'Fallback' },
          ] as Control[])
        : []),
      down,
    ],
    worker: [
      machine,
      { type: 'slider', node: id, param: 'concurrency', label: 'Workers', min: 1, max: 40, step: 1 },
      { type: 'slider', node: id, param: 'serviceMs', label: 'Tempo por job', min: 20, max: 1000, step: 10, unit: 'ms' },
      ...(n.params.idempotent != null
        ? ([
            { type: 'toggle', node: id, param: 'idempotent', label: 'Idempotente' },
            { type: 'slider', node: id, param: 'dedupTtlMs', label: 'Prazo da chave', min: 100, max: 60_000, step: 100, unit: 'ms' },
          ] as Control[])
        : []),
      down,
    ],
    db: [
      machine,
      { type: 'slider', node: id, param: 'concurrency', label: 'Conexões', min: 1, max: 64, step: 1 },
      { type: 'slider', node: id, param: 'serviceMs', label: 'Tempo por consulta', min: 2, max: 300, step: 2, unit: 'ms' },
      ...(n.params.replicaOf
        ? [{ type: 'slider', node: id, param: 'lagMs', label: 'Atraso de replicação', min: 0, max: 3000, step: 50, unit: 'ms' } as Control]
        : []),
      ...(n.params.cc != null
        ? ([
            { type: 'select', node: id, param: 'cc', label: 'Controle de concorrência', options: CC_OPTIONS },
            { type: 'slider', node: id, param: 'lockHoldMs', label: 'Tempo extra com a transação aberta', min: 0, max: 60, step: 5, unit: 'ms' },
            { type: 'slider', node: id, param: 'keySplit', label: 'Dividir a linha em', min: 1, max: 8, step: 1 },
          ] as Control[])
        : []),
      ...(n.params.relayEveryMs != null
        ? [{ type: 'slider', node: id, param: 'relayEveryMs', label: 'Intervalo do relay', min: 100, max: 3000, step: 100, unit: 'ms' } as Control]
        : []),
      down,
    ],
    cache: [
      machine,
      { type: 'slider', node: id, param: 'capacity', label: 'Capacidade (itens)', min: 0, max: 2000, step: 20 },
      { type: 'slider', node: id, param: 'ttlMs', label: 'TTL', min: 500, max: 60000, step: 500, unit: 'ms' },
      down,
    ],
    queue: [
      { type: 'slider', node: id, param: 'maxBacklog', label: 'Tamanho máximo', min: 10, max: 10000, step: 10 },
      ...(n.params.partitions != null
        ? ([
            { type: 'slider', node: id, param: 'partitions', label: 'Partições (0 = fila comum)', min: 0, max: 16, step: 1 },
            { type: 'slider', node: id, param: 'maxDeliveries', label: 'Tentativas antes da DLQ (0 = sem)', min: 0, max: 10, step: 1 },
          ] as Control[])
        : []),
      ...(n.params.visibilityMs != null
        ? [{ type: 'slider', node: id, param: 'visibilityMs', label: 'Prazo de confirmação', min: 200, max: 5000, step: 100, unit: 'ms' } as Control]
        : []),
    ],
    limiter: [
      { type: 'toggle', node: id, param: 'enabled', label: 'Limitar' },
      { type: 'slider', node: id, param: 'perClientRps', label: 'Taxa por cliente', min: 1, max: 200, step: 1, unit: '/s' },
      { type: 'slider', node: id, param: 'burst', label: 'Rajada (burst)', min: 1, max: 200, step: 1 },
    ],
  };
  return map[n.kind];
}

function hasSessions(s: Scenario) {
  return s.nodes.some((n) => n.kind === 'client' && !!n.params.sessions);
}

function metricsFor(s: Scenario): WatchKey[] {
  const has = (f: (p: Scenario['nodes'][number]['params']) => unknown) => s.nodes.some((n) => f(n.params) != null);
  if (has((p) => p.connections)) return ['connectedRate', 'p95@mensagens', 'errorRate@conexoes', 'errorRate@mensagens', 'cost'];
  if (has((p) => p.leaders)) return ['splitBrainRate', 'failovers', 'errorRate@zona_a', 'errorRate@zona_b', 'p95'];
  if (has((p) => p.partitions)) return ['outOfOrderRate', 'backlog', 'jobLatency', 'dlqRate', 'throughput'];
  if (has((p) => p.cc)) return ['lostUpdateRate', 'conflictRate', 'lockWaitP95', 'errorRate', 'p95', 'throughput'];
  if (has((p) => p.outbox)) return ['lostEventRate', 'ghostEventRate', 'duplicateRate', 'jobLatency', 'errorRate'];
  if (has((p) => p.deployEveryMs)) return ['errorRate', 'burnRate', 'budgetLeft', 'p95', 'cost'];
  if (has((p) => p.heavyBypass)) return ['p95@leitura', 'jobLatency', 'backlog', 'hitRate', 'cost'];
  if (has((p) => p.dropExpired)) return ['errorRate@checkout', 'p95@checkout', 'wastedRate', 'errorRate@relatorios', 'throughput'];
  if (s.nodes.some((n) => n.kind === 'queue') && s.nodes.some((n) => n.params.fanout?.length))
    return ['p95', 'errorRate', 'backlog', 'jobLatency', 'throughput'];
  if (s.nodes.some((n) => n.params.fanout?.length)) return ['p50', 'p95', 'p99', 'hedgeRate', 'throughput'];
  if (s.nodes.some((n) => n.params.visibilityMs != null)) return ['duplicateRate', 'amplification', 'backlog', 'jobLatency', 'errorRate', 'p95'];
  if (s.nodes.some((n) => n.params.replicas?.length))
    return ['p95@escrita', 'p95@leitura', 'errorRate@escrita', 'errorRate@leitura', 'quorumStaleRate', 'dbRps'];
  if (s.nodes.some((n) => n.params.shards?.length)) return ['p95', 'errorRate', 'shardSkew', 'movedRate', 'scatterP95', 'cost'];
  if (s.nodes.some((n) => n.params.downstreamKinds))
    return ['errorRate@catalogo', 'errorRate@checkout', 'p95@checkout', 'degradedRate', 'p95', 'throughput'];
  if (hasSessions(s)) return ['p95', 'errorRate', 'rywRate', 'monotonicRate', 'primaryReadRate', 'staleRate', 'throughput'];
  const kinds = new Set(s.nodes.map((n) => n.kind));
  const keys: WatchKey[] = ['p95', 'errorRate', 'throughput'];
  if (kinds.has('cache')) keys.push('hitRate', 'dbRps');
  if (s.nodes.some((n) => n.params.replicaOf)) keys.push('staleRate');
  if (kinds.has('queue')) keys.push('backlog', 'jobLatency');
  keys.push('p99', 'amplification', 'cost');
  return keys.slice(0, 7);
}

/** Topologia montada pelo aluno, guardada só neste navegador (conveniência; pode não existir). */
const CUSTOM_KEY = 'dss:lab-custom';
const loadCustom = (): Scenario | null => {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    return raw ? (JSON.parse(raw) as Scenario) : null;
  } catch {
    return null;
  }
};
const saveCustom = (s: Scenario | null) => {
  try {
    if (s) localStorage.setItem(CUSTOM_KEY, JSON.stringify(s));
    else localStorage.removeItem(CUSTOM_KEY);
  } catch {
    /* armazenamento bloqueado: a topologia vale só nesta visita */
  }
};

export interface LabProps {
  /** Onde o Laboratório está (ref do funil, ADR 0018): no app, numa página pública ou no desafio da semana. */
  where?: 'lab' | 'publica' | 'desafio';
  /** Só estas missões, sem os modelos prontos (página pública e desafio). */
  missions?: string[];
  /** Missão que já abre começada. No app, também vem de `?missao=<id>` (botão do fim da lição). */
  initial?: string;
  /** Chamado quando a missão é cumprida, com o custo mensal da arquitetura naquele instante e se a solução de referência foi aberta. */
  onSolved?: (m: Mission, cost: number, sawSolution: boolean) => void;
}

function Lab({ where = 'lab', missions: only, initial, onSolved }: LabProps) {
  const lang = useLang();
  const T = dict(lang);
  const t = T.lab;
  const L = (x: string) => tr(x, lang);
  const [presetId, setPresetId] = useState(PRESETS[1].id);
  const [runs, setRuns] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(0.4);
  const preset = PRESETS.find((p) => p.id === presetId)!;
  const [selected, setSelected] = useState<string | null>('users');
  /** Topologia em edição (modo "Montar"); null = modelo pronto. */
  const [custom, setCustom] = useState<{ scenario: Scenario; version: number } | null>(null);
  /** Missão ativa (roteiro 2, item 3) e a aba de cima: modelos prontos ou missões. */
  const [missionId, setMissionId] = useState<string | null>(null);
  const [tab, setTab] = useState<'modelos' | 'missoes'>(only ? 'missoes' : 'modelos');
  const list = only ? MISSIONS.filter((m) => only.includes(m.id)) : MISSIONS;
  const mission = missionId ? getMission(missionId) ?? null : null;
  /** Mensagem curta depois de copiar, exportar ou importar. */
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    // missão pedida (prop, ou ?missao= vindo do fim de uma lição): abre na aba de missões, já começada
    const asked = getMission(initial ?? new URLSearchParams(window.location.search).get('missao') ?? '');
    if (asked && list.includes(asked)) {
      setTab('missoes');
      startMission(asked);
      return;
    }
    // páginas públicas: começa limpo, sem a topologia montada no app
    if (only) {
      startMission(list[0]);
      return;
    }
    // link compartilhado (#t=…) tem prioridade sobre a topologia guardada neste navegador
    const shared = decodeScenario(window.location.hash);
    if (shared) {
      setCustom({ scenario: shared, version: 1 });
      saveCustom(shared);
      setNotice(t.fromLink);
      return;
    }
    const saved = parseScenario(loadCustom());
    if (saved) setCustom({ scenario: saved, version: 1 });
  }, []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const scenario = custom?.scenario ?? preset.scenario;
  const sim = useSimulation({
    scenario,
    speed,
    playing,
    script: mission?.script,
    resetKey: `${presetId}:${runs}:${custom ? `c${custom.version}` : 'p'}:${missionId ?? ''}`,
  });
  const node = scenario.nodes.find((n) => n.id === selected) ?? null;
  const metricKeys = useMemo(() => metricsFor(scenario), [scenario]);
  const api = { sim: sim.simRef.current, setParam: sim.setParam, setDown: sim.setDown };

  /** Aplica uma edição sobre a topologia atual, guardando antes o que foi ajustado ao vivo. */
  const edit = (fn: (s: Scenario) => Scenario) => {
    const live = sim.simRef.current;
    const base: Scenario = {
      ...scenario,
      nodes: scenario.nodes.map((n) => ({ ...n, params: { ...(live?.node(n.id)?.p ?? n.params) }, down: live ? live.isDown(n.id) : n.down })),
    };
    const next = fn(base);
    saveCustom(next);
    setCustom((c) => ({ scenario: next, version: (c?.version ?? 0) + 1 }));
  };
  const startEditing = () => edit((s) => s);
  /** A topologia atual com os ajustes feitos ao vivo (para link e arquivo). */
  const current = (): Scenario => {
    const live = sim.simRef.current;
    return { ...scenario, nodes: scenario.nodes.map((n) => ({ ...n, params: { ...(live?.node(n.id)?.p ?? n.params) }, down: live ? live.isDown(n.id) : n.down })) };
  };
  const canvasRef = useRef<HTMLDivElement>(null);
  const copyLink = async () => {
    const hash = encodeScenario(current());
    const url = `${window.location.origin}${window.location.pathname}#${hash}`;
    // o endereço da página também passa a carregar a topologia (dá para copiar da barra)
    history.replaceState(null, '', `#${hash}`);
    try {
      await navigator.clipboard.writeText(url);
      setNotice(t.copied);
    } catch {
      setNotice(t.copyBar);
    }
  };
  const exportFile = () => {
    const blob = new Blob([JSON.stringify(serialize(current()), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = t.fileName;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importFile = async (file: File | undefined) => {
    if (!file || file.size > 200_000) return setNotice(t.tooBig);
    try {
      const parsed = parseScenario(JSON.parse(await file.text()));
      if (!parsed) return setNotice(t.invalid);
      saveCustom(parsed);
      setCustom((c) => ({ scenario: parsed, version: (c?.version ?? 0) + 1 }));
      setSelected(parsed.nodes[0].id);
      setNotice(t.imported(parsed.nodes.length));
    } catch {
      setNotice(t.invalid);
    }
  };
  const startMission = (m: Mission, scenario = m.start) => {
    const copy = structuredClone(scenario);
    if (scenario === m.start) track('missao', `${where}:${m.id}`);
    if (!only) saveCustom(copy);
    setCustom((c) => ({ scenario: copy, version: (c?.version ?? 0) + 1 }));
    setMissionId(m.id);
    setSelected(copy.nodes[0].id);
    solutionShown.current = scenario === m.reference ? m.id : null;
  };
  /** Missão em que o aluno abriu "ver uma solução": o desafio da semana não conta esse resultado. */
  const solutionShown = useRef<string | null>(null);
  const stopEditing = () => {
    setMissionId(null);
    saveCustom(null);
    setCustom(null);
    if (window.location.hash.includes('t=')) history.replaceState(null, '', window.location.pathname);
    setSelected(preset.scenario.nodes[0].id);
  };
  const issues = custom ? warnings(custom.scenario, t.warn, (n) => L(n.label)) : [];

  return (
    <div className="lab">
      <div className="segmented lab__tabs" role="radiogroup" aria-label={t.open} hidden={!!only}>
        <button type="button" role="radio" aria-checked={tab === 'modelos'} className={tab === 'modelos' ? 'is-on' : ''} onClick={() => setTab('modelos')}>
          {t.presets}
        </button>
        <button type="button" role="radio" aria-checked={tab === 'missoes'} className={tab === 'missoes' ? 'is-on' : ''} onClick={() => setTab('missoes')}>
          {t.missions}
        </button>
      </div>
      {tab === 'missoes' && list.length > 1 && <MissionList missions={list} active={missionId} onStart={(m) => startMission(m)} />}
      <div className="lab__presets" role="tablist" aria-label={t.topologies} hidden={tab !== 'modelos'}>
        {PRESETS.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={p.id === presetId}
            className={`preset${p.id === presetId ? ' is-on' : ''}`}
            onClick={() => {
              setPresetId(p.id);
              setSelected(p.scenario.nodes[0].id);
              setMissionId(null);
              if (custom) {
                saveCustom(null);
                setCustom(null);
              }
            }}
          >
            <b>{L(p.name)}</b>
            <span>{L(p.blurb)}</span>
          </button>
        ))}
      </div>

      <div className="lab__grid">
        <section className="card stage">
          <div className="stage__bar">
            <div className="stage__status">
              <span className={`live${playing ? ' is-on' : ''}`} />
              {custom ? t.building : t.clickHint}
            </div>
            <div className="stage__tools">
              <button type="button" className="iconbtn" onClick={() => setPlaying((p) => !p)} title={playing ? t.pause : t.resume}>
                <Icon name={playing ? 'pause' : 'play'} size={15} />
              </button>
              <div className="segmented segmented--sm" role="radiogroup" aria-label={T.lesson.speed}>
                {SPEEDS.map((s, i) => (
                  <button key={s.v} type="button" role="radio" aria-checked={speed === s.v} className={speed === s.v ? 'is-on' : ''} title={T.sim.speeds[i]} onClick={() => setSpeed(s.v)}>
                    {lang === 'pt' ? s.label : s.label.replace(',', '.')}
                  </button>
                ))}
              </div>
              <button type="button" className="iconbtn" onClick={() => sim.fastForward(10_000)} title={t.skip}>
                <Icon name="zap" size={15} />
              </button>
              <button type="button" className="iconbtn" onClick={() => setRuns((r) => r + 1)} title={t.restart}>
                <Icon name="reset" size={15} />
              </button>
              {only ? null : custom ? (
                <button type="button" className="btn btn--sm" onClick={stopEditing}>
                  {t.backToPresets}
                </button>
              ) : (
                <button type="button" className="btn btn--sm btn--primary" onClick={startEditing}>
                  {t.buildFrom}
                </button>
              )}
            </div>
          </div>
          {custom && (
            <div className="builder" role="toolbar" aria-label={t.addAria}>
              <span className="builder__share" hidden={!!only}>
                <button type="button" className="btn btn--sm" onClick={copyLink}>
                  {t.copyLink}
                </button>
                <button type="button" className="btn btn--sm" onClick={exportFile}>
                  {t.export}
                </button>
                <label className="btn btn--sm">
                  {t.import}
                  <input type="file" accept="application/json,.json" hidden onChange={(e) => importFile(e.target.files?.[0])} />
                </label>
              </span>
              <span className="builder__label">{t.add}</span>
              {ADDABLE.map((k) => (
                <button
                  key={k}
                  type="button"
                  className="chip builder__add"
                  onClick={() => {
                    let added = '';
                    edit((s) => {
                      const r = addNode(s, k, t.kind);
                      added = r.id;
                      return r.scenario;
                    });
                    setSelected(added);
                  }}
                >
                  + {t.kind[k] ?? KIND_LABEL[k]}
                </button>
              ))}
            </div>
          )}
          {mission && (
            <MissionPanel
              key={`${mission.id}:${custom?.version ?? 0}:${runs}`}
              mission={mission}
              snap={sim.snap}
              onSolution={() => startMission(mission, mission.reference)}
              onSolved={(cost, sawSolution) => {
                track('missao_ok', `${where}:${mission.id}`);
                onSolved?.(mission, cost, sawSolution);
              }}
              sawSolution={solutionShown.current === mission.id}
            />
          )}
          {notice && (
            <p className="builder__notice" role="status">
              {notice}
            </p>
          )}
          {issues.length > 0 && (
            <ul className="builder__issues" aria-live="polite">
              {issues.slice(0, 4).map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <div className="stage__canvas" ref={canvasRef}>
            <SimView
              scenario={scenario}
              simRef={sim.simRef}
              snap={sim.snap}
              epoch={sim.epoch}
              speed={speed}
              selected={selected}
              onSelect={setSelected}
            />
          </div>
          <DiagramExport stage={canvasRef} />
        </section>

        <aside className="card inspector" aria-live="polite">
          {node ? (
            <>
              <p className="eyebrow">{t.inspector}</p>
              <h2 className="narrative__title">{L(node.label)}</h2>
              <InspectorStats id={node.id} snap={sim.snap} />
              <ResourceBars metrics={sim.snap?.nodes[node.id]} params={sim.simRef.current?.node(node.id)?.p ?? node.params} />
              {custom && (
                <LinkEditor
                  scenario={custom.scenario}
                  id={node.id}
                  onLink={(param, value) => edit((s) => setLink(s, node.id, param, value))}
                  onRemove={() => {
                    edit((s) => removeNode(s, node.id));
                    setSelected(null);
                  }}
                />
              )}
              <ControlList key={`${node.id}:${custom?.version ?? 0}`} controls={localizeControls(controlsFor(node, hasSessions(scenario)), lang)} api={api} />
            </>
          ) : (
            <p className="muted">{t.select}</p>
          )}
        </aside>

        <div className="player__metrics">
          <MetricStrip keys={metricKeys} snap={sim.snap} history={sim.history} />
        </div>
      </div>
    </div>
  );
}

/** Lista de missões agrupada por nível, com um filtro (todas ou um nível só) e o placar de cada nível. */
function MissionList({ missions: MISSIONS, active, onStart }: { missions: Mission[]; active: string | null; onStart: (m: Mission) => void }) {
  const lang = useLang();
  const t = useT().lab;
  const p = useProgress();
  const [level, setLevel] = useState<MissionLevel | 'todas'>('todas');
  const isDone = (m: Mission) => !!p.challenges[`lab:${m.id}`];
  const groups = MISSION_LEVELS.map((lv) => ({ lv, items: MISSIONS.filter((m) => m.level === lv) })).filter((g) => g.items.length > 0);
  const shown = level === 'todas' ? groups : groups.filter((g) => g.lv === level);
  return (
    <div className="missions">
      <div className="segmented segmented--sm missions__filter" role="radiogroup" aria-label={t.levelFilter}>
        {(['todas', ...groups.map((g) => g.lv)] as const).map((lv) => {
          const items = lv === 'todas' ? MISSIONS : groups.find((g) => g.lv === lv)!.items;
          return (
            <button key={lv} type="button" role="radio" aria-checked={level === lv} className={level === lv ? 'is-on' : ''} onClick={() => setLevel(lv)}>
              {lv === 'todas' ? t.allLevels : t.levels[lv]}{' '}
              <small>
                {items.filter(isDone).length}/{items.length}
              </small>
            </button>
          );
        })}
      </div>
      {shown.map((g) => (
        <section key={g.lv} className={`missions__level missions__level--${g.lv}`} aria-label={t.levels[g.lv]}>
          <header className="missions__head">
            <b>{t.levels[g.lv]}</b>
            <span>{t.levelBlurb[g.lv]}</span>
            <small>{t.levelDone(g.items.filter(isDone).length, g.items.length)}</small>
          </header>
          <div className="lab__presets">
            {g.items.map((m) => (
              <button key={m.id} type="button" className={`preset${active === m.id ? ' is-on' : ''}`} onClick={() => onStart(m)}>
                <b>
                  {tr(m.title, lang)} {isDone(m) && <span className="chip chip--good">{t.done}</span>}
                </b>
                <span>{tr(m.brief, lang)}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Metas da missão ao vivo: cada condição, a estabilidade exigida e o "cumprida" salvo no navegador. */
function MissionPanel({
  mission,
  snap,
  onSolution,
  onSolved,
  sawSolution,
}: {
  mission: Mission;
  snap: ReturnType<typeof useSimulation>['snap'];
  onSolution: () => void;
  onSolved?: (cost: number, sawSolution: boolean) => void;
  sawSolution: boolean;
}) {
  const lang = useLang();
  const T = useT();
  const t = T.lab;
  const L = (x: string) => tr(x, lang);
  const since = useRef<number | null>(null);
  const [held, setHeld] = useState(0);
  const [solved, setSolved] = useState(false);
  const pass = snap ? mission.conditions.map((c) => c.test(snap)) : mission.conditions.map(() => false);
  useEffect(() => {
    if (!snap || solved) return;
    if (pass.every(Boolean)) {
      since.current ??= snap.t;
      const h = Math.min(1, (snap.t - since.current) / playerHoldMs(mission));
      setHeld(h);
      if (h >= 1) {
        setSolved(true);
        progress.mission(mission.id);
        onSolved?.(Math.round(snap.cost), sawSolution);
      }
    } else {
      since.current = null;
      setHeld(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap]);
  return (
    <div className={`challenge mission${solved ? ' is-solved' : ''}`}>
      <div className="challenge__head">
        <Icon name={solved ? 'check' : 'target'} size={16} stroke={2.2} />
        <b>{solved ? t.missionDone(L(mission.title)) : t.mission(L(mission.title))}</b>
      </div>
      <p>{L(mission.brief)}</p>
      <ul className="challenge__conds">
        {mission.conditions.map((c, i) => (
          <li key={c.label} className={pass[i] ? 'is-pass' : ''}>
            <Icon name={pass[i] ? 'check' : 'x'} size={13} stroke={2.4} />
            {L(c.label)}
          </li>
        ))}
      </ul>
      {!solved && (
        <div className="challenge__hold" aria-label={T.lesson.hold}>
          <span style={{ width: `${held * 100}%` }} />
        </div>
      )}
      <p className="muted mission__hint">
        {t.hint}
        {L(mission.hint)}
      </p>
      {!solved && (
        <button type="button" className="linkbtn" onClick={onSolution}>
          {t.seeSolution}
        </button>
      )}
    </div>
  );
}


/** Ligações do nó selecionado e o botão de remover (modo "Montar"). Mudar a topologia reinicia a simulação. */
function LinkEditor({
  scenario,
  id,
  onLink,
  onRemove,
}: {
  scenario: Scenario;
  id: string;
  onLink: (param: LinkField['param'], value: string | string[] | undefined) => void;
  onRemove: () => void;
}) {
  const lang = useLang();
  const t = useT().lab;
  const L = (x: string) => tr(x, lang);
  const node = scenario.nodes.find((n) => n.id === id);
  if (!node) return null;
  const p = node.params as Record<string, unknown>;
  const linkLabel = (f: LinkField) => (f.param === 'downstream' && node.kind !== 'server' ? t.links.downstreamFwd : t.links[f.param]);
  return (
    <div className="builder__links">
      {linkFields(node.kind).map((f) => {
        const opts = candidates(scenario, id, f);
        if (f.multi) {
          const cur = (p[f.param] as string[] | undefined) ?? [];
          return (
            <fieldset key={f.param} className="ctl">
              <legend className="ctl__label">{linkLabel(f)}</legend>
              {opts.length === 0 && <span className="muted">{t.compatible}</span>}
              {opts.map((o) => (
                <label key={o.id} className="builder__check">
                  <input
                    type="checkbox"
                    checked={cur.includes(o.id)}
                    onChange={(e) => onLink(f.param, e.target.checked ? [...cur, o.id] : cur.filter((t) => t !== o.id))}
                  />
                  {L(o.label)}
                </label>
              ))}
            </fieldset>
          );
        }
        return (
          <label key={f.param} className="ctl">
            <span className="ctl__label">{linkLabel(f)}</span>
            <select className="ctl__select" value={(p[f.param] as string | undefined) ?? ''} onChange={(e) => onLink(f.param, e.target.value || undefined)}>
              <option value="">{t.nobody}</option>
              {opts.map((o) => (
                <option key={o.id} value={o.id}>
                  {L(o.label)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <button type="button" className="btn btn--sm builder__remove" onClick={onRemove}>
        {t.remove(L(node.label))}
      </button>
    </div>
  );
}

function InspectorStats({ id, snap }: { id: string; snap: ReturnType<typeof useSimulation>['snap'] }) {
  const T = useT();
  const t = T.lab.stats;
  const m = snap?.nodes[id];
  if (!m) return null;
  const rows: [string, string][] = [
    [t.state, m.down ? T.sim.down : m.healthy === false ? T.sim.outOfPool : T.sim.up],
    [t.rps, Math.round(m.rps).toString()],
  ];
  if (m.util) rows.push([t.util, `${Math.round(m.util * 100)}%`]);
  if (m.queue) rows.push([t.queue, String(m.queue)]);
  if (m.hitRate != null) rows.push([t.hit, `${Math.round(m.hitRate * 100)}%`]);
  if (m.limited != null) rows.push([t.limited, Math.round(m.limited).toString()]);
  if (m.ryw != null) rows.push([t.ryw, `${Math.round(m.ryw * 100)}%`]);
  if (m.monotonic != null) rows.push([t.monotonic, `${Math.round(m.monotonic * 100)}%`]);
  if (m.rejected != null) rows.push([t.rejected, Math.round(m.rejected).toString()]);
  if (m.breaker) rows.push([t.breaker, T.lab.breaker[m.breaker]]);
  if (m.breakerOpens != null) rows.push([t.opens, String(m.breakerOpens)]);
  return (
    <dl className="stats">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default withLang(Lab);
