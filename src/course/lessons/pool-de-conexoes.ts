import { db, lb, server, spread, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/** Quatro instâncias iguais do app atrás de um LB, todas falando com o mesmo banco. */
const APPS = ['a1', 'a2', 'a3', 'a4'];
const YS = spread(4, 120);

function fleet(app: NodeParams, rps = 400, bank: NodeParams = {}): NodeSpec[] {
  return [
    users('users', { target: 'lb', rps }),
    lb('lb', { targets: APPS, strategy: 'least-conn' }),
    ...APPS.map((id, i) => server(id, { concurrency: 32, serviceMs: 5, queueLimit: 100, downstream: 'db', ...app }, { label: `App ${i + 1}`, y: YS[i] })),
    db('db', { machine: 'medium', concurrency: 200, serviceMs: 10, cpuShare: 0.5, queueLimit: 200, maxConnections: 100, ...bank }),
  ];
}

/** Um slider só ajusta o pool das quatro instâncias juntas (é a mesma configuração em todas). */
const poolSliders = (max = 40) =>
  APPS.map((id, i) => ({
    type: 'slider' as const,
    node: id,
    param: 'poolSize' as const,
    label: `Pool do App ${i + 1}`,
    min: 1,
    max,
    step: 1,
  }));

export const lesson: Lesson = {
  slug: 'pool-de-conexoes',
  chapter: 'dados',
  title: 'Pool de conexões',
  summary: 'Conexões com o banco são caras de abrir e limitadas no total. Como um pool as reaproveita, por que pequeno demais trava o app e por que grande demais derruba o banco.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    'Por que abrir uma conexão por pedido custa caro',
    'Pool pequeno: o app espera conexão com o banco ocioso',
    'Pool grande: a soma das instâncias passa do limite do banco',
    'Dimensionar o pool pelo banco, não pelo app',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Uma conexão por pedido',
      body: [
        'Cada pedido abre uma conexão nova com o banco: aperto de mão TCP, TLS, autenticação. São ~30 ms antes da primeira consulta, em todo pedido, somados à latência que o usuário vê.',
        'Um [[pool de conexões]] abre as conexões uma vez e as reaproveita: o pedido pega uma livre, usa e devolve. Compare o p50 com o passo seguinte, que já usa pool.',
      ],
      callout: { kind: 'ideia', text: 'Abrir conexão também custa ao banco: cada uma é um processo ou thread, com memória própria. Por isso o banco limita quantas aceita.' },
      scenario: { nodes: fleet({ connectMs: 30 }) },
      watch: ['p50', 'p95', 'errorRate', 'throughput'],
      highlight: ['db'],
      resources: ['a1'],
    },
    {
      kind: 'problema',
      title: 'Pool pequeno demais',
      body: [
        'Cada instância tem um pool de **uma** conexão. As consultas levam ~12 ms com a rede: uma conexão serve no máximo ~80 por segundo, e cada instância recebe 100. Os pedidos esperam na fila do pool, estouram a espera máxima e viram erro.',
        'Olhe o banco: CPU folgada. O banco aguentaria muito mais; quem trava é o app, sem conexão para usar. Suba o pool das instâncias e veja a espera sumir.',
      ],
      callout: { kind: 'alerta', text: 'Banco ocioso com o app lento e "esperando conexão" nos logs: o gargalo é o pool, não o banco.' },
      scenario: { nodes: fleet({ poolSize: 1 }) },
      watch: ['p95', 'errorRate', 'throughput', 'p50'],
      controls: poolSliders(10),
      highlight: ['a1'],
      resources: ['a1', 'db'],
    },
    {
      kind: 'problema',
      title: 'Pool grande demais',
      body: [
        'Alguém aumentou o pool para 40 "por garantia". Cada instância abre as 40 conexões ao iniciar e as mantém, ociosas ou não. Quatro instâncias pedem 160 conexões, e o banco aceita 100.',
        'O App 3 só consegue 20, e o App 4 nenhuma: todo pedido que cai nele falha, com o banco folgado. Diminua os pools até a soma caber no banco. O mesmo acontece quando o autoscaling sobe instâncias novas: cada uma traz o seu pool.',
      ],
      callout: { kind: 'dica', text: 'Conexões totais = instâncias × pool. Calcule com o máximo de instâncias que o autoscaling pode ligar, não com as que estão ligadas agora.' },
      scenario: { nodes: fleet({ poolSize: 40 }) },
      watch: ['errorRate', 'p95', 'throughput', 'p50'],
      controls: poolSliders(),
      highlight: ['a4', 'db'],
      resources: ['a3', 'a4'],
    },
    {
      kind: 'tecnica',
      title: 'Dimensionar pelo banco',
      body: [
        'Quantas conexões o banco realmente usa ao mesmo tempo? Pela lei de Little: 400 consultas/s × ~12 ms ≈ 5 conexões ocupadas, somando todas as instâncias. Um pool de 3 a 5 por instância já sobra.',
        'Mais conexões do que o banco tem núcleos para atender não aumentam a vazão: só põem mais consultas disputando a mesma CPU. Uma regra de partida conhecida é núcleos do banco × 2, dividido entre as instâncias. Experimente pools de 2 a 10 e compare o p95.',
      ],
      callout: { kind: 'ideia', text: 'Com muitas instâncias, um proxy de conexões (como o PgBouncer) junta os pools de todas num só, perto do banco.' },
      scenario: { nodes: fleet({ poolSize: 4 }) },
      watch: ['p95', 'p50', 'errorRate', 'throughput'],
      controls: poolSliders(12),
      resources: ['a1', 'db'],
    },
    {
      kind: 'desafio',
      title: 'O pool certo',
      body: [
        'Dia de pico: 600 consultas por segundo e um banco que aceita só 40 conexões. As quatro instâncias estão com pool de 15 e uma delas não consegue conectar.',
        'Escolha o pool de cada instância para que nenhuma fique sem conexão e nenhuma fique esperando.',
      ],
      callout: { kind: 'dica', text: 'Duas contas: a soma dos pools cabe em 40? E cada instância tem conexões para ~150 consultas/s de ~12 ms?' },
      scenario: { nodes: fleet({ poolSize: 15 }, 600, { maxConnections: 40 }) },
      watch: ['errorRate', 'p95', 'throughput', 'p50'],
      controls: poolSliders(20),
      resources: ['a4', 'db'],
      challenge: {
        goal: 'Erros abaixo de 1% e p95 abaixo de 100 ms com 600 consultas por segundo.',
        conditions: [
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 100 ms', test: (s) => s.p95 != null && s.p95 < 100 },
        ],
        holdMs: 4000,
        solution: APPS.map((id) => ({ node: id, param: 'poolSize' as const, value: 6 })),
        wrong: [
          [],
          APPS.map((id) => ({ node: id, param: 'poolSize' as const, value: 1 })),
          APPS.map((id) => ({ node: id, param: 'poolSize' as const, value: 20 })),
        ],
      },
      highlight: ['db'],
    },
  ],
  quiz: [
    {
      q: 'O app está lento, os logs dizem "timeout esperando conexão" e o banco está com 20% de CPU. Qual é o gargalo?',
      options: ['O banco', 'O pool de conexões do app', 'A rede', 'O load balancer'],
      answer: 1,
      why: 'O banco tem folga, mas o app não tem conexões livres para mandar as consultas. Aumentar o pool (dentro do limite do banco) resolve.',
    },
    {
      q: '10 instâncias, pool de 30 cada, banco com limite de 200 conexões. O que acontece?',
      options: ['Nada, o pool só abre o que precisa', 'Algumas instâncias não conseguem conectar', 'O banco fica mais rápido', 'O limite sobe sozinho'],
      answer: 1,
      why: '10 × 30 = 300 conexões pedidas para 200 disponíveis. Pools costumam abrir e manter suas conexões; as últimas instâncias ficam sem.',
    },
    {
      q: 'Por que um pool gigante não deixa o banco mais rápido?',
      options: [
        'Porque conexões ociosas consomem CPU',
        'Porque a vazão é limitada pelos núcleos do banco; mais conexões só disputam a mesma CPU',
        'Porque o pool tem um limite fixo de 10',
        'Porque o load balancer recusa',
      ],
      answer: 1,
      why: 'Acima do que o banco consegue processar em paralelo, conexões a mais viram fila dentro do banco, com custo de memória e troca de contexto.',
    },
  ],
};
