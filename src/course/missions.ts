import { COL, cache, db, ids, lb, limiter, pool, queue, server, spread, users, worker } from './builders';
import type { Condition, ScriptEvent } from './types';
import type { NodeParams, Scenario, Snapshot } from '@/lib/sim/types';

/**
 * Missões do Laboratório (roteiro 2, item 3): uma topologia inicial, metas medidas e uma
 * solução de referência. O aluno monta a própria arquitetura no modo "Montar"; qualquer
 * topologia que cumpra as metas vale. `missions.test.ts` confere que o início não cumpre e
 * a referência cumpre, pela mesma regra do player.
 */
/** Nível de dificuldade: a lista do Laboratório agrupa e filtra por ele. */
export type MissionLevel = 'iniciante' | 'intermediario' | 'avancado';
export const MISSION_LEVELS: MissionLevel[] = ['iniciante', 'intermediario', 'avancado'];

export interface Mission {
  id: string;
  title: string;
  level: MissionLevel;
  brief: string;
  /** Dica curta mostrada junto das metas. */
  hint: string;
  start: Scenario;
  conditions: Condition[];
  /** Por quanto tempo (ms de simulação) as metas precisam valer juntas. */
  holdMs: number;
  script?: ScriptEvent[];
  /** Uma topologia que cumpre as metas (testes e "ver uma solução"). */
  reference: Scenario;
}

const DB = { concurrency: 4, serviceMs: 25 };

const grp = (s: Snapshot, g: string) => s.byGroup[g];
const errsOf = (s: Snapshot, g: string) => grp(s, g)?.errorRate ?? 100;
const p95Of = (s: Snapshot, g: string) => grp(s, g)?.p95 ?? Infinity;

/** Três clientes legítimos (grupo `normal`) e um script abusivo (grupo `bot`), todos para `target`. */
const crowd = (target: string) => {
  const ys = spread(4, 115);
  return [
    ...['A', 'B', 'C'].map((n, i) => users(`u${n.toLowerCase()}`, { target, rps: 15 }, { label: `Cliente ${n}`, y: ys[i], group: 'normal' })),
    users('bot', { target, rps: 400 }, { label: 'Script abusivo', y: ys[3], group: 'bot' }),
  ];
};

/** Loja do frete: só o checkout (pedidos pesados) chama o frete. */
const loja = (p: NodeParams) =>
  server(
    'app',
    { concurrency: 16, serviceMs: 20, heavyFactor: 1, queueLimit: 64, downstream: 'frete', downstreamKinds: ['heavy'], callConcurrency: 16, breakerThreshold: 50, breakerOpenMs: 3000, ...p },
    { label: 'Loja' },
  );
const lojaUsers = () => [
  users('cat', { target: 'app', rps: 60 }, { label: 'Catálogo', group: 'catalogo', y: 200 }),
  users('chk', { target: 'app', rps: 30, heavyRatio: 1 }, { label: 'Checkout', group: 'checkout', y: 360 }),
];
const frete = () => server('frete', { concurrency: 8, serviceMs: 60, heavyFactor: 1, queueLimit: 200 }, { label: 'Serviço de frete', x: COL.data });

/** Um dia acelerado: de 150 a 500 pedidos/s em degraus de 50 a cada 4 s, e o pico fica. */
const dia: ScriptEvent[] = Array.from({ length: 7 }, (_, i) => ({
  at: 4000 + i * 4000,
  label: i === 0 ? 'Começa o horário de pico' : 'Tráfego subindo',
  run: (sim) => sim.setParam('users', 'rps', 200 + i * 50),
}));

export const MISSIONS: Mission[] = [
  {
    id: 'mil-rps',
    level: 'iniciante',
    title: 'Mil pedidos por segundo',
    brief: 'Um servidor sozinho recebe 1.000 pedidos por segundo e aguenta uns 100. Monte uma arquitetura que atenda todo mundo.',
    hint: 'Um load balancer na frente de vários servidores. Quantos? Cada um faz ~100/s.',
    start: { nodes: [users('users', { target: 'a', rps: 1000 }), server('a', {}, { label: 'Servidor A' })] },
    conditions: [
      { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
      { label: 'p95 < 250 ms', test: (s) => s.p95 != null && s.p95 < 250 },
      { label: 'custo ≤ US$ 1.800', test: (s) => s.cost <= 1800 },
    ],
    holdMs: 2500,
    reference: {
      nodes: [
        users('users', { target: 'lb', rps: 1000 }),
        lb('lb', { targets: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'], strategy: 'least-conn', healthChecks: true }),
        ...pool(12),
      ],
    },
  },
  {
    id: 'banco-no-limite',
    level: 'iniciante',
    title: 'O banco no limite',
    brief: 'O app está folgado, mas o banco recebe 400 leituras por segundo e aguenta ~160. Tire carga do banco sem trocar a máquina dele.',
    hint: 'A maioria das leituras se repete. Algo entre o app e o banco pode responder por ele.',
    start: {
      nodes: [
        users('users', { target: 'app', rps: 400 }),
        server('app', { concurrency: 64, serviceMs: 5, downstream: 'db' }, { label: 'App' }),
        db('db', DB),
      ],
    },
    conditions: [
      { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
      { label: 'p95 < 150 ms', test: (s) => s.p95 != null && s.p95 < 150 },
      { label: 'banco < 120 consultas/s', test: (s) => s.dbRps < 120 },
    ],
    holdMs: 2500,
    reference: {
      nodes: [
        users('users', { target: 'app', rps: 400 }),
        server('app', { concurrency: 64, serviceMs: 5, downstream: 'cache' }, { label: 'App' }),
        cache('cache', { downstream: 'db', capacity: 1000 }),
        db('db', DB),
      ],
    },
  },
  {
    id: 'sobreviva-a-queda',
    level: 'intermediario',
    title: 'Sobreviva a uma queda',
    brief: 'Dois servidores atrás de um balanceador, 150 pedidos por segundo. Aos 5 s, o Servidor A cai e não volta. Os usuários não podem perceber.',
    hint: 'Duas coisas: o balanceador precisa notar quem caiu, e quem sobra precisa aguentar tudo (N+1).',
    start: {
      nodes: [users('users', { target: 'lb', rps: 150 }), lb('lb', { targets: ['a', 'b'] }), ...pool(2)],
    },
    script: [{ at: 5000, label: 'Servidor A cai', run: (sim) => sim.setDown('a', true) }],
    conditions: [
      { label: 'depois da queda', test: (s) => s.t >= 3000 + 8000 },
      { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
      { label: 'p95 < 300 ms', test: (s) => s.p95 != null && s.p95 < 300 },
    ],
    holdMs: 2500,
    reference: {
      nodes: [users('users', { target: 'lb', rps: 150 }), lb('lb', { targets: ['a', 'b', 'c'], healthChecks: true, strategy: 'least-conn' }), ...pool(3)],
    },
  },
  {
    id: 'trabalho-pesado',
    level: 'intermediario',
    title: 'Tire o trabalho pesado do caminho',
    brief: 'Cada pedido gera um PDF que leva ~700 ms dentro da API, e chegam 8 por segundo. A API vive sem vagas e os usuários esperam. Responda rápido e gere os PDFs depois.',
    hint: 'Uma fila e workers. Quantos workers? Chegada × tempo por job, com folga.',
    start: {
      nodes: [users('users', { target: 'api', rps: 8 }), server('api', { serviceMs: 700, heavyFactor: 1 }, { label: 'API' })],
    },
    conditions: [
      { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
      { label: 'p95 da API < 100 ms', test: (s) => s.p95 != null && s.p95 < 100 },
      { label: 'PDF pronto em < 3 s (p95)', test: (s) => s.jobLatency != null && s.jobLatency < 3000 },
    ],
    holdMs: 2500,
    reference: {
      nodes: [
        users('users', { target: 'api', rps: 8 }),
        server('api', { serviceMs: 15, downstream: 'q' }, { label: 'API' }),
        queue('q', { worker: 'w' }),
        worker('w', { concurrency: 8, serviceMs: 700 }),
      ],
    },
  },
  {
    id: 'maquina-certa',
    level: 'iniciante',
    title: 'A máquina certa',
    brief: 'Um servidor numa máquina pequena (2 vCPU) recebe 150 pedidos por segundo. Ele tem vagas sobrando, mas a CPU não dá conta. Escolha uma máquina que aguente, sem estourar o orçamento.',
    hint: 'Cada pedido gasta ~40 ms de CPU. Quantos núcleos 150 pedidos por segundo ocupam? Dá para crescer na vertical ou na horizontal.',
    start: { nodes: [users('users', { target: 'api', rps: 150 }), server('api', { machine: 'small', concurrency: 12 }, { label: 'API' })] },
    conditions: [
      { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
      { label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 },
      { label: 'custo ≤ US$ 300', test: (s) => s.cost <= 300 },
    ],
    holdMs: 2500,
    reference: { nodes: [users('users', { target: 'api', rps: 150 }), server('api', { machine: 'large', concurrency: 12 }, { label: 'API' })] },
  },
  {
    id: 'cliente-abusivo',
    level: 'intermediario',
    title: 'Um cliente abusivo',
    brief: 'Três clientes fazem 15 pedidos por segundo cada. Um script mal escrito manda 400 por segundo direto na API, que aguenta ~100, e derruba todo mundo. Proteja os clientes legítimos sem bloquear ninguém na mão.',
    hint: 'Um rate limiter entre os clientes e a API, com um limite por cliente. Some o que cada um pode mandar e compare com ~100/s.',
    start: { nodes: [...crowd('api'), server('api', {}, { label: 'API' })] },
    conditions: [
      { label: 'o script continua atacando', test: (s) => s.offered >= 400 },
      { label: 'erros (normais) < 1%', test: (s) => errsOf(s, 'normal') < 1 },
      { label: 'p95 (normais) < 250 ms', test: (s) => p95Of(s, 'normal') < 250 },
    ],
    holdMs: 3000,
    reference: { nodes: [...crowd('rl'), limiter('rl', { downstream: 'api', perClientRps: 20 }), server('api', {}, { label: 'API' })] },
  },
  {
    id: 'tempestade-de-retries',
    level: 'intermediario',
    title: 'A tempestade de retries',
    brief: 'Aos 2 s a API fica lenta por 3 s e depois volta ao normal. Mas o sistema não volta: os clientes repetem na hora cada pedido que estoura o timeout, e a fila longa só guarda trabalho que ninguém mais espera. Faça o sistema se recuperar sozinho.',
    hint: 'Duas alavancas: retries espaçados (backoff) e uma fila curta, que recusa na hora o que não terminaria antes do timeout.',
    start: {
      nodes: [users('users', { target: 'a', rps: 75, retry: 'immediate', maxAttempts: 4, timeoutMs: 500 }), server('a', { queueLimit: 64 }, { label: 'API' })],
    },
    script: [
      { at: 2000, label: 'Soluço: serviço fica lento', run: (sim) => sim.setParam('a', 'serviceMs', 150) },
      { at: 5000, label: 'Causa resolvida', run: (sim) => sim.setParam('a', 'serviceMs', 40) },
    ],
    conditions: [
      { label: 'depois da causa resolvida', test: (s) => s.t >= 3000 + 5000 },
      { label: 'erros < 2%', test: (s) => s.errorRate < 2 },
      { label: 'tentativas < 1,2×', test: (s) => s.amplification < 1.2 },
      { label: 'vazão útil > 60/s', test: (s) => s.throughput > 60 },
    ],
    holdMs: 3000,
    reference: {
      nodes: [users('users', { target: 'a', rps: 75, retry: 'backoff', maxAttempts: 4, timeoutMs: 500 }), server('a', { queueLimit: 8 }, { label: 'API' })],
    },
  },
  {
    id: 'frete-travado',
    level: 'avancado',
    title: 'O frete travou na Black Friday',
    brief: 'Catálogo e checkout passam pela mesma loja; só o checkout chama o serviço de frete. Aos 2 s o frete trava e não volta. Hoje a loja espera para sempre, sem breaker e sem fallback, e o catálogo cai junto. Mantenha os dois de pé e o checkout rápido.',
    hint: 'Selecione a Loja: timeout na chamada protege as vagas, o breaker corta a espera e o fallback troca o erro por uma resposta degradada.',
    start: { nodes: [...lojaUsers(), loja({ callTimeoutMs: 5000, breaker: false, fallback: false }), frete()] },
    script: [{ at: 2000, label: 'Frete trava', run: (sim) => sim.setParam('frete', 'serviceMs', 3000) }],
    conditions: [
      { label: 'depois da trava', test: (s) => s.t >= 3000 + 2000 },
      { label: 'erros (catálogo) < 1%', test: (s) => errsOf(s, 'catalogo') < 1 },
      { label: 'erros (checkout) < 1%', test: (s) => errsOf(s, 'checkout') < 1 },
      { label: 'p95 (checkout) < 150 ms', test: (s) => p95Of(s, 'checkout') < 150 },
    ],
    holdMs: 4000,
    reference: { nodes: [...lojaUsers(), loja({ callTimeoutMs: 300, breaker: true, fallback: true }), frete()] },
  },
  {
    id: 'pico-no-orcamento',
    level: 'avancado',
    title: 'O pico dentro do orçamento',
    brief: 'Dez servidores ficam ligados o dia todo para aguentar o pico de 500 pedidos por segundo, e a conta passa de US$ 1.400. O tráfego sobe aos poucos a partir dos 4 s. Aguente o pico sem erro gastando no máximo US$ 1.000 por mês.',
    hint: 'Quantos servidores o pico precisa de fato? Desligar o excesso na mão funciona; o autoscaling do load balancer faz isso sozinho, se a utilização alvo não for folgada demais.',
    start: {
      nodes: [
        users('users', { target: 'lb', rps: 150 }),
        lb('lb', { targets: ids(10), strategy: 'least-conn', healthChecks: true, autoscale: false, asMin: 2, asMax: 10, asTarget: 0.6, asBootMs: 8000 }),
        ...pool(10),
      ],
    },
    script: dia,
    conditions: [
      { label: 'no pico (≥ 480 pedidos/s)', test: (s) => s.offered >= 480 },
      { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
      { label: 'p95 < 300 ms', test: (s) => s.p95 != null && s.p95 < 300 },
      { label: 'custo ≤ US$ 1.000', test: (s) => s.cost <= 1000 },
    ],
    holdMs: 4000,
    reference: {
      nodes: [
        users('users', { target: 'lb', rps: 150 }),
        lb('lb', { targets: ids(10), strategy: 'least-conn', healthChecks: true, autoscale: true, asMin: 3, asMax: 10, asTarget: 0.75, asBootMs: 8000 }),
        ...pool(10),
      ],
    },
  },
  {
    id: 'black-friday',
    level: 'avancado',
    title: 'Black Friday do zero',
    brief: 'Um app sozinho na frente de um banco recebe 600 pedidos por segundo de leitura. O servidor aguenta ~100 e o banco ~160. Monte a arquitetura inteira: atenda todo mundo, poupe o banco e caiba no orçamento.',
    hint: 'Uma camada não basta: servidores atrás de um load balancer, todos chamando o mesmo cache na frente do banco. E o cache precisa ter espaço para as chaves mais pedidas.',
    start: {
      nodes: [users('users', { target: 'app', rps: 600 }), server('app', { downstream: 'db' }, { label: 'App' }), db('db', DB)],
    },
    conditions: [
      { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
      { label: 'p95 < 250 ms', test: (s) => s.p95 != null && s.p95 < 250 },
      { label: 'banco < 120 consultas/s', test: (s) => s.dbRps < 120 },
      { label: 'custo ≤ US$ 1.800', test: (s) => s.cost <= 1800 },
    ],
    holdMs: 3000,
    reference: {
      nodes: [
        users('users', { target: 'lb', rps: 600 }),
        lb('lb', { targets: ids(8), strategy: 'least-conn', healthChecks: true }),
        ...pool(8, { downstream: 'cache' }),
        cache('cache', { downstream: 'db', capacity: 2000 }),
        db('db', DB),
      ],
    },
  },
];

export const getMission = (id: string) => MISSIONS.find((m) => m.id === id);
