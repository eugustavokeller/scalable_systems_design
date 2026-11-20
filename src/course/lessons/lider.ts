import { COL, db, server, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Eleição de líder (roteiro 4): dois servidores de app (zona A e zona B) escrevem no banco líder.
 * Um coordenador implícito (ZooKeeper, etcd) recebe heartbeats e elege outro quando o líder some.
 * Os parâmetros da eleição ficam no app da zona A (o primeiro que declara `leaders`).
 */
const LEADERS = ['db1', 'db2'];
const cluster = (eleicao: NodeParams = {}, windowMs = 10_000): Scenario => ({
  windowMs,
  nodes: [
    users('ua', { target: 'appA', rps: 60, writeRatio: 1, timeoutMs: 1500 }, { label: 'Usuários zona A', group: 'zona_a', y: 180 }),
    users('ub', { target: 'appB', rps: 60, writeRatio: 1, timeoutMs: 1500 }, { label: 'Usuários zona B', group: 'zona_b', y: 380 }),
    server('appA', { concurrency: 64, serviceMs: 5, queueLimit: 200, leaders: LEADERS, ...eleicao }, { label: 'App zona A', y: 180 }),
    server('appB', { concurrency: 64, serviceMs: 5, queueLimit: 200, leaders: LEADERS }, { label: 'App zona B', y: 380 }),
    db('db1', { concurrency: 16, serviceMs: 10 }, { label: 'Banco 1', x: COL.data, y: 180 }),
    db('db2', { concurrency: 16, serviceMs: 10 }, { label: 'Banco 2', x: COL.data, y: 380 }),
  ],
});

const crash: ScriptEvent[] = [{ at: 2000, label: 'Banco 1 cai', run: (sim) => sim.setDown('db1', true) }];
const timeoutSlider = {
  type: 'slider' as const,
  node: 'appA',
  param: 'electionTimeoutMs' as const,
  label: 'Timeout da eleição',
  min: 200,
  max: 5000,
  step: 100,
  unit: 'ms',
};
const leaseToggle = { type: 'toggle' as const, node: 'appA', param: 'leases' as const, label: 'Leases (o líder só escreve com a lease válida)' };

export const lesson: Lesson = {
  slug: 'lider',
  chapter: 'dados',
  title: 'Eleição de líder e split brain',
  summary: 'Quem decide que o líder morreu, e quando. Failover automático, o timeout que confunde pausa com morte, e o líder antigo que continua escrevendo do outro lado de uma partição.',
  minutes: 15,
  level: 'avançado',
  goals: [
    'Failover automático: detectar, eleger, promover',
    'O timeout da eleição: rápido demais confunde pausa com queda',
    'Split brain: dois líderes aceitando escrita',
    'Leases: o líder antigo para sozinho antes do novo começar',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'O líder caiu e ninguém percebeu',
      body: [
        'O banco 1 é o líder: todas as escritas das duas zonas vão para ele. O banco 2 tem uma cópia e está pronto para assumir, mas só alguém pode promovê-lo, e hoje esse alguém é uma pessoa de plantão.',
        'O banco 1 cai. As escritas das duas zonas falham, 100%, até a pessoa acordar, entender o que houve e promover o outro. Isso leva minutos, num dia bom.',
      ],
      callout: { kind: 'dica', text: 'A lição de replicação mostrou o [[failover]] feito à mão. Aqui o objetivo é a máquina decidir sozinha, e decidir certo.' },
      scenario: cluster(),
      script: crash,
      watch: ['errorRate@zona_a', 'errorRate@zona_b', 'throughput', 'failovers'],
      highlight: ['db1', 'db2'],
    },
    {
      kind: 'solucao',
      title: 'Heartbeat e eleição',
      body: [
        'Um coordenador (ZooKeeper, etcd, ou o próprio cluster com Raft) recebe um [[heartbeat]] do líder a cada 100 ms. Se passa o **timeout da eleição** sem nenhum, ele elege o banco 2, aumenta a **época** (o número do mandato) e avisa os apps. O banco 2 leva meio segundo para assumir.',
        'O cenário já tem um timeout de 3 s. As escritas voltam sozinhas: a queda dura o timeout mais a promoção. Baixe o timeout para 1 s e veja a janela de erros encolher.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Com replicação assíncrona, o que o líder antigo confirmou e ainda não tinha mandado para o banco 2 se perde no failover. Failover automático é rápido, não é de graça.',
      },
      scenario: cluster({ electionTimeoutMs: 3000 }),
      script: crash,
      watch: ['errorRate@zona_a', 'errorRate@zona_b', 'failovers', 'throughput'],
      controls: [timeoutSlider],
      highlight: ['db1', 'db2'],
    },
    {
      kind: 'experimento',
      title: 'Pausa não é morte',
      body: [
        'O banco 1 tem pausas de coleta de lixo: a cada 5 s, ele para por 0,8 s. Não caiu, só parou. Com um timeout de 0,5 s, o coordenador não sabe a diferença: elege o outro a cada pausa. Olhe os **failovers**.',
        'E repare em **Escritas em split brain**: as escritas que estavam paradas dentro do banco 1 terminam quando ele acorda, e ele ainda se acha líder. Duas máquinas aceitaram escrita no mesmo mandato. Suba o timeout para 1,5 s: as pausas deixam de virar eleição.',
      ],
      callout: { kind: 'ideia', text: 'O timeout precisa ser maior que a pior pausa normal (GC, disco, rede) e menor que a indisponibilidade que você aceita. Os dois limites puxam para lados opostos.' },
      scenario: cluster({ electionTimeoutMs: 500, pauseEveryMs: 5000, pauseMs: 800 }),
      watch: ['failovers', 'splitBrainRate', 'errorRate', 'p95'],
      controls: [timeoutSlider],
      highlight: ['db1'],
    },
    {
      kind: 'tecnica',
      title: 'Do outro lado da partição',
      body: [
        'Agora a rede se divide a cada 10 s, por 4 s: o banco 1 e o app da zona A ficam de um lado, o coordenador, o banco 2 e o app da zona B do outro. O coordenador para de ouvir o banco 1 e elege o 2. A zona B passa a escrever nele.',
        'Mas a zona A não ouve o coordenador e continua escrevendo no banco 1, que também não sabe que perdeu o cargo. Dois líderes, duas versões dos dados: isso é [[split brain]]. Ligue as **leases**: o líder só aceita escrita enquanto a lease que o coordenador renova vale (1 s), e a eleição espera essa lease vencer. O split brain vai a zero; o preço é que a zona A fica sem escrita durante a partição.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Leases dependem de relógios que andam no mesmo ritmo. A defesa mais forte é o fencing token: a época vai junto em cada escrita, e o armazenamento recusa qualquer escrita de uma época antiga.',
      },
      scenario: cluster({ electionTimeoutMs: 1500, isolateEveryMs: 10_000, isolateMs: 4000, isolatedWith: ['appA'], leases: false }),
      watch: ['splitBrainRate', 'errorRate@zona_a', 'errorRate@zona_b', 'failovers'],
      controls: [leaseToggle],
      highlight: ['db1', 'appA'],
    },
    {
      kind: 'desafio',
      title: 'Um líder de cada vez',
      body: [
        'Produção: pausas de GC de 1,2 s a cada 5 s no líder, e uma partição de rede de 4 s a cada 15 s. O timeout da eleição está em 0,4 s e não há leases.',
        'Ajuste a eleição para que nunca haja dois líderes aceitando escrita, sem eleições a cada pausa, e com a zona B (o lado da maioria) quase sempre escrevendo.',
      ],
      callout: { kind: 'dica', text: 'Duas decisões: o timeout precisa separar pausa de queda, e o líder antigo precisa parar sozinho antes de o novo começar.' },
      scenario: cluster({ electionTimeoutMs: 400, pauseEveryMs: 5000, pauseMs: 1200, isolateEveryMs: 15_000, isolateMs: 4000, isolatedWith: ['appA'], leases: false }, 20_000),
      warmupMs: 16_000,
      watch: ['splitBrainRate', 'failovers', 'errorRate@zona_b', 'errorRate@zona_a'],
      controls: [timeoutSlider, leaseToggle],
      challenge: {
        goal: 'Nenhuma escrita em split brain, no máximo 2 failovers na janela (20 s) e erros da zona B abaixo de 30%.',
        conditions: [
          { label: 'split brain = 0', test: (s) => s.splitBrainRate === 0 },
          { label: 'failovers ≤ 2', test: (s) => (s.failovers ?? Infinity) <= 2 },
          { label: 'erros (zona B) < 30%', test: (s) => (s.byGroup.zona_b?.errorRate ?? 100) < 30 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'appA', param: 'electionTimeoutMs', value: 2000 },
          { node: 'appA', param: 'leases', value: true },
        ],
        wrong: [[], [{ node: 'appA', param: 'electionTimeoutMs', value: 2000 }], [{ node: 'appA', param: 'leases', value: true }]],
      },
      highlight: ['db1', 'db2', 'appA'],
    },
  ],
  quiz: [
    {
      q: 'Por que um timeout de eleição curto demais é perigoso?',
      options: [
        'Porque o failover fica lento',
        'Porque pausas normais (GC, disco) viram eleições, e o líder pausado pode voltar achando que ainda manda',
        'Porque o coordenador cai',
        'Porque os heartbeats param',
      ],
      answer: 1,
      why: 'O coordenador não distingue um líder lento de um morto. Cada pausa maior que o timeout vira uma eleição, com risco de dois líderes.',
    },
    {
      q: 'Numa partição, o líder antigo fica isolado com alguns clientes. Sem leases nem fencing, o que acontece?',
      options: [
        'Ele para de aceitar escritas na hora',
        'Ele continua aceitando escritas desses clientes enquanto o outro lado elege um líder novo: split brain',
        'Os clientes dele são redirecionados ao líder novo',
        'O coordenador o desliga remotamente',
      ],
      answer: 1,
      why: 'Do lado isolado ninguém sabe da eleição. Os dois lados aceitam escrita, e os dados divergem.',
    },
    {
      q: 'Com leases, qual é o custo de evitar o split brain?',
      options: [
        'Nenhum',
        'O lado isolado fica sem escrita, e a eleição espera a lease do antigo vencer',
        'As leituras ficam velhas',
        'É preciso desligar a replicação',
      ],
      answer: 1,
      why: 'É o CAP na prática: durante a partição, o lado minoritário escolhe consistência e para de escrever.',
    },
  ],
};
