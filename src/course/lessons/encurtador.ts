import { COL, cache, db, lb, pool, queue, server, spread, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/**
 * Estudo de caso (roteiro 2, item 7): um encurtador de URL, do quadro branco à produção.
 * Cada passo é uma decisão do projeto, com a técnica de uma lição anterior.
 */

/** Redirecionar: ler a URL longa pelo código curto. 4 instâncias leves do app atrás de um LB. */
const APP: NodeParams = { concurrency: 32, serviceMs: 5 };
/** Banco do projeto: ~400 leituras/s, escrita custa o dobro. */
const DB: NodeParams = { concurrency: 8, serviceMs: 20 };

function redirects(cacheCapacity: number, rps = 1000): NodeSpec[] {
  return [
    users('users', { target: 'lb', rps, keys: 50_000, zipf: 1.1 }),
    lb('lb', { targets: ['a', 'b', 'c', 'd'], strategy: 'least-conn' }),
    ...pool(4, { ...APP, downstream: 'cache' }),
    cache('cache', { downstream: 'db', capacity: cacheCapacity, ttlMs: 300_000 }),
    db('db', DB),
  ];
}

/** Criar links: só escritas, divididas por shards do código curto. */
const SHARDS = ['s1', 's2', 's3', 's4', 's5', 's6'];
const SHARD_Y = spread(6, 82);
function creations(shardCount: number): NodeSpec[] {
  return [
    users('users', { target: 'r', rps: 250, writeRatio: 1, keys: 1_000_000, zipf: 0.01 }, { label: 'Criação de links' }),
    server('r', { concurrency: 128, serviceMs: 3, heavyFactor: 1, queueLimit: 200, shards: SHARDS, shardCount, shardStrategy: 'hash-mod' }, { label: 'Roteador' }),
    ...SHARDS.map((id, i) => db(id, { concurrency: 4, serviceMs: 25 }, { label: `Shard ${i + 1}`, x: COL.data, y: SHARD_Y[i] })),
  ];
}

/** Contar cliques: o redirecionamento grava cada clique. Síncrono (no caminho) ou por fila. */
function clicks(async: boolean, workers = 2): NodeSpec[] {
  return [
    users('users', { target: 'app', rps: 300 }),
    server('app', { concurrency: 64, serviceMs: 5, downstream: async ? 'q' : 'analytics', queueLimit: 200 }, { label: 'Redirecionador' }),
    ...(async
      ? [queue('q', { worker: 'w' }, { label: 'Fila de cliques' }), worker('w', { concurrency: workers, serviceMs: 40 }, { label: 'Contador de cliques' })]
      : [server('analytics', { concurrency: 8, serviceMs: 40, queueLimit: 200 }, { label: 'Contador de cliques', x: COL.data })]),
  ];
}

const capSlider = { type: 'slider' as const, node: 'cache', param: 'capacity' as const, label: 'Capacidade do cache', min: 0, max: 20_000, step: 500, unit: ' links' };

export const lesson: Lesson = {
  slug: 'encurtador',
  chapter: 'casos',
  title: 'Projeto: encurtador de URL',
  summary: 'Um projeto de ponta a ponta: estimar a carga, escalar os redirecionamentos com cache, dividir as escritas em shards e tirar a contagem de cliques do caminho do usuário.',
  minutes: 20,
  level: 'avançado',
  goals: [
    'Estimar carga e armazenamento antes de desenhar',
    'Escalar leituras com cache dimensionado pelos dados',
    'Escalar escritas com shards',
    'Tirar trabalho secundário do caminho com uma fila',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Os números antes do desenho',
      body: [
        'O produto: encurtar links e redirecionar quem clica. Comece pelas contas. São 10 milhões de links novos por mês (~4 por segundo, com picos de 250) e 100 cliques por link criado: ~400 redirecionamentos por segundo em média, **1.000 no pico**. É um sistema de leitura, 100 para 1.',
        'Armazenamento: cada link tem ~500 bytes; em 5 anos são 600 milhões de links, ~300 GB. Cabe num banco, mas não na memória de um servidor. E os links populares se repetem muito: poucos milhares concentram a maior parte dos cliques.',
        'Aqui está a versão inicial: quatro instâncias do app, todas lendo direto do banco, que aguenta ~400 leituras por segundo. Veja o que acontece no pico.',
      ],
      callout: {
        kind: 'dica',
        text: 'Em entrevistas e em projetos reais, as contas de ordem de grandeza (pedidos por segundo, bytes, proporção leitura/escrita) decidem a arquitetura antes de qualquer diagrama.',
      },
      scenario: { nodes: redirects(0) },
      watch: ['p95', 'errorRate', 'dbRps', 'throughput'],
      highlight: ['db'],
    },
    {
      kind: 'desafio',
      title: 'Redirecionar no pico',
      body: [
        'O cache entre o app e o banco já existe, mas está com capacidade zero. Como os cliques se concentram em poucos links, um cache relativamente pequeno absorve a maior parte das leituras.',
        'Dimensione o cache para que o pico de 1.000 redirecionamentos por segundo passe com folga no banco.',
      ],
      callout: { kind: 'dica', text: 'Você não precisa caber os 600 milhões de links: só os quentes. Suba aos poucos e olhe o acerto e a carga no banco.' },
      scenario: { nodes: redirects(0) },
      watch: ['hitRate', 'dbRps', 'p95', 'errorRate'],
      controls: [capSlider],
      challenge: {
        goal: 'p95 abaixo de 100 ms, erros abaixo de 1% e o banco abaixo de 250 consultas por segundo.',
        conditions: [
          { label: 'p95 < 100 ms', test: (s) => s.p95 != null && s.p95 < 100 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'banco < 250/s', test: (s) => s.dbRps < 250 },
        ],
        holdMs: 4000,
        solution: [{ node: 'cache', param: 'capacity', value: 10_000 }],
        wrong: [[]],
      },
      highlight: ['cache'],
    },
    {
      kind: 'desafio',
      title: 'Criar links no pico',
      body: [
        'Criar um link é uma escrita, e escritas não se resolvem com cache nem com réplicas. No pico de criação, 250 links por segundo, um banco só não dá conta: cada shard grava ~80 por segundo.',
        'O código curto é uma ótima chave de partição: toda leitura e toda escrita o conhecem. Divida os links em shards por hash do código.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Gerar o código curto sem colisão também é uma decisão: contador por shard, faixas de ids reservadas por servidor ou hash com verificação. Cada uma troca simplicidade por coordenação.',
      },
      scenario: { nodes: creations(1) },
      watch: ['p95', 'errorRate', 'shardSkew', 'cost'],
      controls: [{ type: 'slider', node: 'r', param: 'shardCount', label: 'Shards em uso', min: 1, max: 6, step: 1 }],
      challenge: {
        goal: 'Com 250 links criados por segundo: erros abaixo de 1% e p95 abaixo de 200 ms.',
        conditions: [
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 },
        ],
        holdMs: 4000,
        solution: [{ node: 'r', param: 'shardCount', value: 5 }],
        wrong: [[], [{ node: 'r', param: 'shardCount', value: 2 }]],
      },
      highlight: ['r'],
    },
    {
      kind: 'problema',
      title: 'Contar cliques sem atrasar o clique',
      body: [
        'O time de produto quer estatísticas: cliques por link, por país, por hora. A primeira versão grava cada clique de forma síncrona, antes de redirecionar. O contador leva ~40 ms e aguenta ~200 por segundo; chegam 300.',
        'Agora o redirecionamento, que era o caminho mais rápido do sistema, depende do contador: o p95 dispara e os redirecionamentos falham. Uma estatística atrasou o produto principal.',
      ],
      callout: { kind: 'alerta', text: 'Trabalho que o usuário não espera ver na hora não deveria estar no caminho da resposta dele.' },
      scenario: { nodes: clicks(false) },
      watch: ['p95', 'errorRate', 'throughput', 'p50'],
      highlight: ['analytics'],
    },
    {
      kind: 'solucao',
      title: 'Cliques numa fila',
      body: [
        'O redirecionador agora só publica o clique numa fila e responde. O contador consome no próprio ritmo. O p95 dos redirecionamentos volta para a casa das dezenas de milissegundos.',
        'Mas a fila só esconde o atraso se os consumidores derem conta na média. Com 2 workers, o backlog cresce até encher a fila, e aí os redirecionamentos voltam a falhar. São 300 cliques/s × 40 ms ≈ 12 workers ocupados: suba para uns 15 e veja o backlog zerar. As estatísticas ficam um pouco atrasadas, e isso é aceitável para elas.',
      ],
      callout: { kind: 'dica', text: 'Clique contado em dobro distorce a estatística: o contador precisa ser idempotente (lição de idempotência).' },
      scenario: { nodes: clicks(true, 2) },
      watch: ['p95', 'backlog', 'jobLatency', 'errorRate'],
      controls: [{ type: 'slider', node: 'w', param: 'concurrency', label: 'Workers do contador', min: 1, max: 20, step: 1 }],
      highlight: ['q', 'w'],
    },
  ],
  quiz: [
    {
      q: '10 milhões de links novos por mês e 100 cliques por link. Quantos redirecionamentos por segundo, em média?',
      options: ['~4', '~40', '~400', '~4.000'],
      answer: 2,
      why: '10⁹ cliques por mês ÷ ~2,6 milhões de segundos ≈ 385 por segundo. O pico costuma ser algumas vezes a média.',
    },
    {
      q: 'Por que um cache pequeno resolve os redirecionamentos de 600 milhões de links?',
      options: [
        'Porque o cache comprime os links',
        'Porque os cliques se concentram em poucos links populares',
        'Porque os links expiram rápido',
        'Porque o banco é lento só para escritas',
      ],
      answer: 1,
      why: 'Com acesso concentrado (Zipf), alguns milhares de links respondem pela maioria dos cliques. O cache só precisa deles.',
    },
    {
      q: 'Qual é a melhor chave de partição para os links?',
      options: ['A data de criação', 'O código curto', 'O país do criador', 'O tamanho da URL longa'],
      answer: 1,
      why: 'Toda leitura (redirecionar) e toda escrita (criar) usam o código. Por data, os links novos (os mais acessados) cairiam no mesmo shard.',
    },
  ],
};
