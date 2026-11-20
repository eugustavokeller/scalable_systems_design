import { COL, db, queue, server, users, worker } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Event sourcing e CQRS (roteiro 5). Comandos gravam eventos no banco de escrita (com outbox) e um
 * projetor monta o modelo de leitura a partir deles. Consultas vão ao modelo que o seletor escolher.
 */
const loja = (qry: NodeParams = {}, proj: NodeParams = {}, reads = 250, writes = 100): Scenario => ({
  windowMs: 6000,
  nodes: [
    users('esc', { target: 'cmd', rps: writes, writeRatio: 1, keys: 100_000, zipf: 0.5 }, { label: 'Comandos (pedidos)', group: 'escrita', y: 160 }),
    users('ler', { target: 'qry', rps: reads, heavyRatio: 1 }, { label: 'Consultas (painéis)', group: 'leitura', y: 420 }),
    server('cmd', { concurrency: 64, serviceMs: 4, pipeline: ['wdb', 'eventos'], outbox: true }, { label: 'Comandos', y: 160 }),
    server('qry', { concurrency: 128, serviceMs: 3, heavyFactor: 1, queueLimit: 300, downstream: 'wdb', ...qry }, { label: 'Consultas', y: 420 }),
    db('wdb', { concurrency: 16, serviceMs: 6, heavyFactor: 10, writeFactor: 1, relayEveryMs: 100, queueLimit: 300 }, { label: 'Banco de escrita (eventos)', x: COL.data, y: 160 }),
    queue('eventos', { worker: 'pw' }, { label: 'Eventos', x: COL.cache, y: 290 }),
    worker('pw', { concurrency: 4, serviceMs: 20, ...proj }, { label: 'Projetor', x: COL.data, y: 290 }),
    db('rm', { concurrency: 16, serviceMs: 3, heavyFactor: 1 }, { label: 'Modelo de leitura', x: COL.data, y: 420 }),
  ],
});
const qrySelect = {
  type: 'select' as const,
  node: 'qry',
  param: 'downstream' as const,
  label: 'De onde as consultas leem',
  options: [
    { value: 'wdb', label: 'Do banco de escrita (joins)' },
    { value: 'rm', label: 'Do modelo de leitura (projeção)' },
  ],
};
const projSlider = { type: 'slider' as const, node: 'pw', param: 'concurrency' as const, label: 'Projetores', min: 1, max: 16, step: 1 };
const rebuild: ScriptEvent[] = [
  { at: 1000, label: 'Projeção nova: reprocessar o histórico', run: (sim) => sim.setDown('pw', true) },
  { at: 9000, label: 'Projetor volta e começa o replay', run: (sim) => sim.setDown('pw', false) },
];

export const lesson: Lesson = {
  slug: 'cqrs',
  chapter: 'arquitetura',
  title: 'Event sourcing e CQRS',
  summary: 'Separar quem escreve de quem lê: comandos gravam fatos, projeções montam as telas. O ganho em escala e histórico, e o preço em atraso, replays e complexidade.',
  minutes: 13,
  level: 'avançado',
  goals: [
    'CQRS: modelos diferentes para escrever e para ler',
    'Projeções e consistência eventual',
    'Event sourcing: o log de eventos como fonte da verdade',
    'Reconstruir projeções com replay',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Um modelo para tudo',
      body: [
        'O sistema de pedidos usa um banco só para tudo. Os comandos (criar pedido, pagar) são escritas curtas. As consultas dos painéis juntam pedidos, clientes e pagamentos (~60 ms de joins cada), e são 250 por segundo.',
        'As consultas ocupam o banco, e os comandos, que são o negócio, esperam na mesma fila. Olhe o p95 das escritas: elas pagam pelas leituras dos outros.',
      ],
      callout: { kind: 'ideia', text: 'Os comandos já gravam cada mudança como um evento ("pedido criado", "pedido pago") e o publicam com outbox, como na lição de outbox. Um projetor consome esses eventos. Falta usá-los.' },
      scenario: loja(),
      watch: ['p95@escrita', 'p95@leitura', 'errorRate', 'jobLatency'],
      resources: ['wdb'],
      highlight: ['wdb'],
    },
    {
      kind: 'solucao',
      title: 'Ler de outro lugar',
      body: [
        'CQRS (Command Query Responsibility Segregation) separa os dois lados. O lado de escrita valida e grava. O lado de leitura é um **modelo de leitura**: tabelas já no formato de cada painel, montadas pelo projetor a partir dos eventos. Consultar vira ler uma linha pronta.',
        'Mande as consultas para o modelo de leitura. As escritas ficam rápidas de novo e as leituras também, cada lado no próprio banco, cada um dimensionado para a própria carga.',
      ],
      callout: { kind: 'alerta', text: 'O modelo de leitura é eventual: ele está atrasado o tempo do projetor. Quem acabou de criar um pedido pode não vê-lo no painel por alguns instantes. A tela precisa saber lidar com isso.' },
      scenario: loja(),
      watch: ['p95@escrita', 'p95@leitura', 'errorRate', 'jobLatency'],
      controls: [qrySelect],
      highlight: ['qry', 'rm'],
    },
    {
      kind: 'experimento',
      title: 'O atraso da projeção',
      body: [
        'O atraso do modelo de leitura é o **Tempo do job**: do comando até o evento ser projetado. Com 100 eventos por segundo e 20 ms cada, 2 projetores ficam no limite, e o atraso cresce.',
        'Ajuste os projetores e veja o atraso. Ele nunca é zero (o relay e a fila sempre somam algo), mas pode ser frações de segundo.',
      ],
      callout: { kind: 'dica', text: 'Para ler a própria escrita logo depois, o app pode devolver a versão nova no comando e mostrá-la até a projeção alcançar, ou ler do lado de escrita só naquele instante.' },
      scenario: loja({ downstream: 'rm' }, { concurrency: 2 }),
      watch: ['jobLatency', 'backlog', 'p95@leitura', 'p95@escrita'],
      controls: [projSlider],
      highlight: ['pw'],
    },
    {
      kind: 'tecnica',
      title: 'O log é a verdade',
      body: [
        'Em **event sourcing**, o estado não é gravado: só os eventos. O saldo de uma conta é a soma de todos os depósitos e saques. Isso dá histórico completo de graça (auditoria, "como estava ontem?") e permite criar projeções novas a qualquer momento, reprocessando o log desde o começo.',
        'Uma projeção nova entra no ar: o projetor fica 8 s parado enquanto é implantado e depois reprocessa o histórico acumulado. Veja a fila crescer e esvaziar. Suba os projetores para o replay acabar mais rápido.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Logs longos deixam o replay lento; snapshots periódicos (o estado num ponto, mais os eventos depois dele) resolvem. E eventos são para sempre: mudar o formato deles exige versionar, como numa API pública.',
      },
      scenario: loja({ downstream: 'rm' }, { concurrency: 4 }),
      script: rebuild,
      watch: ['backlog', 'jobLatency', 'p95@leitura', 'p95@escrita'],
      controls: [projSlider],
      highlight: ['pw', 'eventos'],
    },
    {
      kind: 'desafio',
      title: 'Painéis em tempo quase real',
      body: [
        'Fim de mês: 300 consultas pesadas e 120 comandos por segundo, tudo lendo do banco de escrita, com 2 projetores.',
        'Deixe comandos e consultas rápidos, com o painel no máximo 1 s atrás dos pedidos.',
      ],
      callout: { kind: 'dica', text: 'Separe a leitura e garanta que o projetor dê conta: 120 eventos/s × 20 ms.' },
      scenario: loja({}, { concurrency: 2 }, 300, 120),
      watch: ['p95@escrita', 'p95@leitura', 'jobLatency', 'errorRate'],
      controls: [qrySelect, projSlider],
      challenge: {
        goal: 'p95 das escritas e das leituras abaixo de 80 ms, e atraso da projeção (p95) abaixo de 1 s.',
        conditions: [
          { label: 'p95 (escritas) < 80 ms', test: (s) => (s.byGroup.escrita?.p95 ?? Infinity) < 80 },
          { label: 'p95 (leituras) < 80 ms', test: (s) => (s.byGroup.leitura?.p95 ?? Infinity) < 80 },
          { label: 'atraso da projeção < 1 s', test: (s) => s.jobLatency != null && s.jobLatency < 1000 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'qry', param: 'downstream', value: 'rm' },
          { node: 'pw', param: 'concurrency', value: 6 },
        ],
        wrong: [[], [{ node: 'qry', param: 'downstream', value: 'rm' }], [{ node: 'pw', param: 'concurrency', value: 6 }]],
      },
      highlight: ['qry', 'pw'],
    },
  ],
  quiz: [
    {
      q: 'O que o CQRS separa?',
      options: ['Leitura e escrita em servidores diferentes do mesmo modelo', 'O modelo que recebe comandos do modelo que responde consultas', 'Os dados por cliente', 'O código do frontend e do backend'],
      answer: 1,
      why: 'Cada lado tem o modelo e o banco que servem à sua carga; o de leitura é montado a partir do de escrita.',
    },
    {
      q: 'Em event sourcing, como se obtém o saldo atual de uma conta?',
      options: ['Lendo a coluna saldo', 'Aplicando em ordem os eventos da conta (ou um snapshot mais os eventos depois dele)', 'Perguntando ao modelo de leitura', 'Não é possível'],
      answer: 1,
      why: 'O estado é derivado do log de eventos, que é a fonte da verdade.',
    },
    {
      q: 'Qual é o principal custo de ler de uma projeção?',
      options: ['Ela é mais lenta que o banco de escrita', 'Ela está atrasada em relação aos comandos (consistência eventual)', 'Ela não pode ter índices', 'Ela só funciona com NoSQL'],
      answer: 1,
      why: 'Entre o comando e a projeção há o relay, a fila e o projetor. A tela precisa conviver com esse atraso.',
    },
  ],
};
