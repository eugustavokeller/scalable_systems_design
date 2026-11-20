import { COL, db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Modelagem (roteiro 5): o mesmo dado em dois modelos. `sql` é normalizado (ler um pedido junta três
 * tabelas, ~14 ms; escrever muda uma linha). `doc` é um documento desnormalizado (ler é um acesso,
 * ~3 ms; escrever reescreve as cópias espalhadas, ~45 ms).
 */
const SQL: NodeParams = { concurrency: 16, serviceMs: 14, writeFactor: 0.5, queueLimit: 400 };
const DOC: NodeParams = { concurrency: 16, serviceMs: 3, writeFactor: 15, queueLimit: 400 };
const bancos = () => [
  db('sql', SQL, { label: 'Relacional (normalizado)', x: COL.data, y: 180 }),
  db('doc', DOC, { label: 'Documentos (desnormalizado)', x: COL.data, y: 380 }),
];
const MODEL = [
  { value: 'sql', label: 'Relacional normalizado' },
  { value: 'doc', label: 'Documento desnormalizado' },
];

const umApp = (reads: number, writes: number, model = 'sql'): Scenario => ({
  nodes: [
    users('ler', { target: 'app', rps: reads }, { label: 'Leituras', group: 'leitura', y: 200 }),
    users('esc', { target: 'app', rps: writes, writeRatio: 1 }, { label: 'Escritas', group: 'escrita', y: 360 }),
    server('app', { concurrency: 256, serviceMs: 3, queueLimit: 400, downstream: model }, { label: 'App' }),
    ...bancos(),
  ],
});

export const lesson: Lesson = {
  slug: 'modelagem',
  chapter: 'dados',
  title: 'Modelagem e escolha do banco',
  summary: 'Relacional, documento, chave-valor: o modelo certo é o que deixa barata a consulta que mais acontece. Normalizar, desnormalizar, e por que sistemas grandes usam mais de um banco.',
  minutes: 13,
  level: 'intermediário',
  goals: [
    'Normalizar: escrever barato, ler com joins',
    'Desnormalizar: ler barato, escrever em vários lugares',
    'Escolher pelo padrão de acesso, não pela moda',
    'Um banco por necessidade (persistência poliglota)',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Três joins por leitura',
      body: [
        'Um app mostra pedidos com o cliente e os itens. No modelo relacional **normalizado**, cada informação mora num lugar só: tabela de pedidos, de clientes, de itens. Ler um pedido junta as três (~14 ms). Escrever muda uma linha (~7 ms).',
        'O app recebe 1.200 leituras e 50 escritas por segundo. Os joins ocupam quase todas as conexões do banco, e o p95 das leituras sobe. O modelo é bom; ele só não combina com esse padrão de acesso.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Os modelos mais comuns: relacional (tabelas e joins, transações fortes), documento (um objeto inteiro por chave), chave-valor (só busca por chave, escala fácil), colunas largas (escritas enormes por partição), grafo (relações profundas) e séries temporais (métricas por tempo).',
      },
      scenario: umApp(1200, 50),
      watch: ['p95@leitura', 'p95@escrita', 'errorRate', 'throughput'],
      resources: ['sql'],
      highlight: ['sql'],
    },
    {
      kind: 'solucao',
      title: 'O documento que a tela lê',
      body: [
        'Desnormalizar é guardar o dado no formato em que ele é lido: um documento por pedido, com o nome do cliente e os itens dentro. Ler é um acesso só (~3 ms), sem join.',
        'Troque para o banco de documentos. O p95 das leituras despenca. Repare no preço: as escritas ficaram bem mais caras (~45 ms), porque mudar o nome de um cliente reescreve cada pedido em que ele aparece copiado.',
      ],
      callout: { kind: 'dica', text: 'Desnormalizar não é exclusivo do NoSQL: uma coluna calculada, uma tabela de resumo ou uma view materializada no Postgres fazem o mesmo papel.' },
      scenario: umApp(1200, 50),
      watch: ['p95@leitura', 'p95@escrita', 'errorRate', 'throughput'],
      controls: [{ type: 'select', node: 'app', param: 'downstream', label: 'Modelo de dados', options: MODEL }],
      resources: ['doc'],
      highlight: ['app'],
    },
    {
      kind: 'experimento',
      title: 'Quando escrever é o comum',
      body: [
        'Agora o padrão inverte: um carrinho de compras, com 400 escritas e 400 leituras por segundo. No modelo de documentos, cada escrita reescreve as cópias, e são as escritas que enchem o banco.',
        'Compare os dois modelos aqui. O relacional, que perdia no passo anterior, ganha. Nenhum modelo é melhor em geral: o que manda é qual operação acontece mais e qual precisa ser rápida.',
      ],
      callout: { kind: 'alerta', text: 'Desnormalizar também traz o risco das cópias divergirem: se uma escrita falhar no meio, o nome do cliente fica diferente em pedidos diferentes. Transações e consistência viram problema seu.' },
      scenario: umApp(400, 400, 'doc'),
      watch: ['p95@escrita', 'p95@leitura', 'errorRate', 'throughput'],
      controls: [{ type: 'select', node: 'app', param: 'downstream', label: 'Modelo de dados', options: MODEL }],
      highlight: ['app'],
    },
    {
      kind: 'tecnica',
      title: 'Critérios para escolher',
      body: [
        'Antes do banco, escreva as consultas: quais são, quantas por segundo, qual latência cada uma precisa e o que precisa de transação. Relacional é o padrão seguro quando há relações, transações e consultas que ainda vão surgir. Documento e chave-valor brilham quando a consulta principal é "me dê o objeto X" e precisa escalar muito.',
        'Este app de catálogo tem a leitura pela chave como consulta dominante, a 1.500 por segundo. Troque o modelo e confirme com os números, sem palpite.',
      ],
      callout: {
        kind: 'dica',
        text: 'Pergunte também: preciso de joins ad hoc (relatórios)? De transação entre vários registros? De escrever muito mais do que um servidor aguenta? As respostas costumam escolher o banco por você.',
      },
      scenario: umApp(1500, 20),
      watch: ['p95@leitura', 'p95@escrita', 'errorRate', 'throughput'],
      controls: [{ type: 'select', node: 'app', param: 'downstream', label: 'Modelo de dados', options: MODEL }],
      highlight: ['app'],
    },
    {
      kind: 'desafio',
      title: 'Um banco para cada serviço',
      body: [
        'A loja tem dois serviços: o **catálogo**, com 1.000 leituras por segundo e quase nenhuma escrita, e o **carrinho**, com 250 escritas por segundo. Hoje os dois usam o mesmo banco relacional, e o catálogo está lento.',
        'Escolha o modelo de cada serviço para os dois ficarem rápidos. Os dois bancos já existem.',
      ],
      callout: { kind: 'dica', text: 'Cada serviço tem um padrão de acesso. Usar bancos diferentes para necessidades diferentes tem nome: persistência poliglota.' },
      scenario: {
        nodes: [
          users('cat', { target: 'appCat', rps: 1000 }, { label: 'Catálogo', group: 'catalogo', y: 200 }),
          users('cart', { target: 'appCart', rps: 250, writeRatio: 1 }, { label: 'Carrinho', group: 'carrinho', y: 360 }),
          server('appCat', { concurrency: 256, serviceMs: 3, queueLimit: 400, downstream: 'sql' }, { label: 'Serviço de catálogo', y: 200 }),
          server('appCart', { concurrency: 256, serviceMs: 3, queueLimit: 400, downstream: 'sql' }, { label: 'Serviço de carrinho', y: 360 }),
          ...bancos(),
        ],
      },
      watch: ['p95@catalogo', 'p95@carrinho', 'errorRate', 'throughput'],
      controls: [
        { type: 'select', node: 'appCat', param: 'downstream', label: 'Banco do catálogo', options: MODEL },
        { type: 'select', node: 'appCart', param: 'downstream', label: 'Banco do carrinho', options: MODEL },
      ],
      challenge: {
        goal: 'p95 do catálogo abaixo de 60 ms e do carrinho abaixo de 80 ms, sem erros.',
        conditions: [
          { label: 'p95 (catálogo) < 60 ms', test: (s) => (s.byGroup.catalogo?.p95 ?? Infinity) < 60 },
          { label: 'p95 (carrinho) < 80 ms', test: (s) => (s.byGroup.carrinho?.p95 ?? Infinity) < 80 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'appCat', param: 'downstream', value: 'doc' },
          { node: 'appCart', param: 'downstream', value: 'sql' },
        ],
        wrong: [
          [],
          [
            { node: 'appCat', param: 'downstream', value: 'doc' },
            { node: 'appCart', param: 'downstream', value: 'doc' },
          ],
          [
            { node: 'appCat', param: 'downstream', value: 'sql' },
            { node: 'appCart', param: 'downstream', value: 'doc' },
          ],
        ],
      },
      highlight: ['appCat', 'appCart'],
    },
  ],
  quiz: [
    {
      q: 'Num modelo normalizado, o que costuma ser barato e o que costuma ser caro?',
      options: ['Ler é barato, escrever é caro', 'Escrever é barato (um lugar só), ler pode exigir joins', 'Os dois são caros', 'Os dois são baratos'],
      answer: 1,
      why: 'Cada dado mora num lugar: atualizar é simples, mas montar a visão completa exige juntar tabelas.',
    },
    {
      q: 'Qual é o principal risco de desnormalizar?',
      options: ['Leituras lentas', 'Cópias do mesmo dado ficarem diferentes, e escritas mais caras', 'Não poder usar índices', 'O banco não aceitar documentos grandes'],
      answer: 1,
      why: 'O dado aparece em vários lugares, e cada mudança precisa atualizar todos, de preferência sem falhar no meio.',
    },
    {
      q: 'Qual pergunta ajuda mais a escolher o banco?',
      options: ['Qual banco a empresa X usa?', 'Quais consultas acontecem mais, quantas por segundo e com que latência e garantias?', 'Qual é o mais novo?', 'Qual tem mais estrelas no GitHub?'],
      answer: 1,
      why: 'O modelo certo é o que deixa barata a operação dominante, com as garantias de que ela precisa.',
    },
  ],
};
