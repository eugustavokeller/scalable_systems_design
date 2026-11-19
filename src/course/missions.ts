import { cache, db, lb, pool, queue, server, users, worker } from './builders';
import type { Condition, ScriptEvent } from './types';
import type { Scenario } from '@/lib/sim/types';

/**
 * Missões do Laboratório (roteiro 2, item 3): uma topologia inicial, metas medidas e uma
 * solução de referência. O aluno monta a própria arquitetura no modo "Montar"; qualquer
 * topologia que cumpra as metas vale. `missions.test.ts` confere que o início não cumpre e
 * a referência cumpre, pela mesma regra do player.
 */
export interface Mission {
  id: string;
  title: string;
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

export const MISSIONS: Mission[] = [
  {
    id: 'mil-rps',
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
];

export const getMission = (id: string) => MISSIONS.find((m) => m.id === id);
