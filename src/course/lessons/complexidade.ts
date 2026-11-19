import { db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/**
 * Big O aplicado (roteiro 3, item 1): o custo de uma consulta pelo tamanho da tabela e pelo número
 * de consultas por pedido. Varredura ~2 µs por linha (O(n)); índice ~0,1 ms por nível (O(log n)).
 */
function app(table: NodeParams, appParams: NodeParams = {}, rps = 50): NodeSpec[] {
  return [
    users('users', { target: 'app', rps }),
    server('app', { concurrency: 32, serviceMs: 5, downstream: 'db', queueLimit: 100, ...appParams }, { label: 'App' }),
    db('db', { concurrency: 8, serviceMs: 2, queueLimit: 200, ...table }, { label: 'Banco (tabela de pedidos)' }),
  ];
}

const rowsSlider = (max: number) => ({
  type: 'slider' as const,
  node: 'db',
  param: 'rows' as const,
  label: 'Linhas na tabela',
  min: 10_000,
  max,
  step: 10_000,
});
const indexToggle = { type: 'toggle' as const, node: 'db', param: 'indexed' as const, label: 'Índice na coluna buscada' };
const callsSlider = { type: 'slider' as const, node: 'app', param: 'callsPerRequest' as const, label: 'Consultas por pedido', min: 1, max: 30, step: 1 };

export const lesson: Lesson = {
  slug: 'complexidade',
  chapter: 'fundamentos',
  title: 'Como o custo cresce',
  summary: 'Big O na prática: por que a mesma consulta fica lenta quando a tabela cresce, o que um índice muda, e o padrão N+1 que multiplica as idas ao banco.',
  minutes: 13,
  level: 'intermediário',
  goals: [
    'Ler O(1), O(log n) e O(n) como "quanto piora quando os dados crescem"',
    'Varredura completa contra índice',
    'O custo do índice nas escritas',
    'N+1: muitas consultas pequenas em vez de uma',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'A tabela cresceu',
      body: [
        'A busca de pedidos por cliente funcionava bem no lançamento. Sem índice, o banco lê **todas** as linhas para achar as do cliente: é uma [[varredura completa]], e o tempo dela é proporcional ao tamanho da tabela, O(n).',
        'Com 10 mil linhas, ~20 ms. Arraste para 60 mil: o p95 passa de 250 ms. Em 100 mil, cada consulta leva 200 ms, o banco não dá conta das 50 por segundo e tudo falha. Nada mudou no código: só os dados cresceram.',
      ],
      callout: {
        kind: 'alerta',
        text: 'O(n) não aparece no teste com a base de desenvolvimento. Aparece meses depois, em produção, quando a tabela tem 100 vezes mais linhas.',
      },
      scenario: { nodes: app({ rows: 10_000 }) },
      watch: ['p95', 'errorRate', 'throughput', 'p50'],
      controls: [rowsSlider(120_000)],
      resources: ['db'],
      highlight: ['db'],
    },
    {
      kind: 'solucao',
      title: 'Um índice',
      body: [
        'Um [[índice]] (uma árvore B) guarda a coluna ordenada: achar um valor leva um passo por nível da árvore, e o número de níveis cresce com o logaritmo do tamanho, O(log n). De 10 mil para 5 milhões de linhas, a árvore ganha só ~9 níveis.',
        'A tabela está com 60 mil linhas e o p95 em ~280 ms. Ligue o índice: a consulta cai para ~2 ms. Agora arraste a tabela até 5 milhões: o p95 nem se mexe.',
      ],
      callout: {
        kind: 'ideia',
        text: 'O(1) é uma tabela hash (cache, chave-valor); O(log n), uma árvore (índices); O(n), uma varredura; O(n²), um laço dentro de outro, como um JOIN sem índice. A diferença entre eles é pequena com poucos dados e enorme com muitos.',
      },
      scenario: { nodes: app({ rows: 60_000, indexed: false }) },
      watch: ['p95', 'errorRate', 'throughput', 'p50'],
      controls: [indexToggle, rowsSlider(5_000_000)],
      resources: ['db'],
      highlight: ['db'],
    },
    {
      kind: 'problema',
      title: 'Uma consulta por item',
      body: [
        'A tela de pedidos mostra 20 pedidos, e para cada um o código busca o nome do produto: 1 consulta para a lista e mais 20, uma de cada vez. É o padrão das [[consultas N+1]]. Cada consulta é rápida (~2 ms com índice), mas cada uma também paga a ida e a volta pela rede e uma vaga no banco.',
        'Com 1 consulta por pedido, o p95 fica em ~57 ms. Suba para 20: ~180 ms, e o banco trabalha 20 vezes mais. Um ORM faz isso sem avisar quando você acessa um relacionamento dentro de um laço.',
      ],
      callout: {
        kind: 'dica',
        text: 'A saída é buscar tudo de uma vez: um JOIN ou um "WHERE id IN (...)". Mesmo resultado, uma ida ao banco em vez de 21.',
      },
      scenario: { nodes: app({ rows: 1_000_000, indexed: true }, { callsPerRequest: 1 }) },
      watch: ['p95', 'p50', 'dbRps', 'errorRate'],
      controls: [callsSlider],
      resources: ['db'],
      highlight: ['app', 'db'],
    },
    {
      kind: 'desafio',
      title: 'A tela de pedidos',
      body: [
        'Produção hoje: 2 milhões de pedidos na tabela, sem índice na coluna buscada, e a tela faz 25 consultas por pedido. Nada responde.',
        'Use as duas ferramentas desta lição para a tela responder rápido.',
      ],
      callout: { kind: 'dica', text: 'Uma resolve o O(n) de cada consulta; a outra, o número de consultas. Só uma não basta.' },
      scenario: { nodes: app({ rows: 2_000_000, indexed: false }, { callsPerRequest: 25 }, 40) },
      watch: ['p95', 'errorRate', 'dbRps', 'throughput'],
      controls: [indexToggle, callsSlider],
      resources: ['db'],
      challenge: {
        goal: 'p95 abaixo de 100 ms e erros abaixo de 1%.',
        conditions: [
          { label: 'p95 < 100 ms', test: (s) => s.p95 != null && s.p95 < 100 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'db', param: 'indexed', value: true },
          { node: 'app', param: 'callsPerRequest', value: 1 },
        ],
        wrong: [[], [{ node: 'db', param: 'indexed', value: true }], [{ node: 'app', param: 'callsPerRequest', value: 1 }]],
      },
      highlight: ['db'],
    },
  ],
  quiz: [
    {
      q: 'Uma consulta sem índice leva 20 ms com 10 mil linhas. Quanto leva, aproximadamente, com 1 milhão?',
      options: ['20 ms', '~40 ms', '~2 s', '~20 s'],
      answer: 2,
      why: 'Varredura é O(n): 100 vezes mais linhas, ~100 vezes mais tempo.',
    },
    {
      q: 'Com índice (árvore B), a tabela vai de 1 milhão para 1 bilhão de linhas. O que acontece com a busca?',
      options: ['Fica 1.000 vezes mais lenta', 'Ganha só alguns níveis a mais: quase não muda', 'Fica mais rápida', 'Passa a ser O(n)'],
      answer: 1,
      why: 'O(log n): log2 de 10⁶ ≈ 20 e de 10⁹ ≈ 30. Dez níveis a mais para mil vezes mais dados.',
    },
    {
      q: 'Uma página faz 1 consulta para listar 50 itens e mais 1 por item. Qual é o problema e a correção?',
      options: [
        'Falta cache; adicionar Redis',
        'N+1: 51 idas ao banco; buscar tudo numa consulta só (JOIN ou IN)',
        'O banco é pequeno; trocar de máquina',
        'Falta índice; criar índice em todas as colunas',
      ],
      answer: 1,
      why: 'Cada ida ao banco paga rede e uma vaga. Juntar em uma consulta troca 51 viagens por uma.',
    },
  ],
};
