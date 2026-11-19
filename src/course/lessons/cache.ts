import { cache, db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams } from '@/lib/sim/types';
import { MACHINES } from '@/lib/sim/machines';

/** Servidor de aplicação leve: o gargalo da lição é o banco, não o app. */
const APP: NodeParams = { concurrency: 32, serviceMs: 8 };
/** Banco modesto: ~160 leituras/s antes de saturar. */
const DB: NodeParams = { concurrency: 4, serviceMs: 25 };

/** users → app → cache → banco (cache-aside). */
const withCache = (client: NodeParams = {}, c: NodeParams = {}) => [
  users('users', { target: 'app', rps: 250, ...client }),
  server('app', { ...APP, downstream: 'cache' }, { label: 'App' }),
  cache('cache', { downstream: 'db', ...c }),
  db('db', DB),
];

const capacitySlider = {
  type: 'slider' as const,
  node: 'cache',
  param: 'capacity' as const,
  label: 'Capacidade do cache',
  min: 0,
  max: 1500,
  step: 50,
  unit: ' chaves',
};

export const lesson: Lesson = {
  slug: 'cache',
  chapter: 'escala',
  title: 'Cache',
  summary: 'Guardar perto o que é lido muito, e entender o que acontece quando essa memória some.',
  minutes: 14,
  level: 'intermediário',
  goals: [
    'Como funciona o cache-aside e por que ele alivia o banco',
    'Por que a taxa de acerto depende da distribuição de acesso e da capacidade',
    'O preço do TTL: dados frescos contra acertos',
    'O que acontece quando o cache cai e volta vazio',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Todo pedido vai ao banco',
      body: [
        'O app é leve, mas cada pedido faz uma consulta ao banco. Esse banco aguenta umas **160 consultas por segundo**; passou disso, a fila cresce, a latência explode e os pedidos estouram o timeout.',
        'Suba a carga e repare: o **App** quase não trabalha, quem satura é o **Banco**. Escalar o app aqui não adiantaria nada.',
      ],
      callout: { kind: 'alerta', text: 'A maioria dessas consultas pede os **mesmos** dados de novo e de novo. O banco recalcula respostas que acabou de dar.' },
      scenario: {
        nodes: [
          users('users', { target: 'app', rps: 220 }),
          server('app', { ...APP, downstream: 'db' }, { label: 'App' }),
          db('db', DB),
        ],
      },
      watch: ['p95', 'errorRate', 'dbRps', 'throughput'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 40, max: 300, step: 10, unit: '/s' }],
      highlight: ['db'],
      resources: ['db'],
    },
    {
      kind: 'solucao',
      title: 'Cache-aside: pergunte à memória primeiro',
      body: [
        'No padrão [[cache-aside]], o app consulta o cache antes do banco. Se a chave está lá (um **acerto**), a resposta sai em ~1 ms. Se não está (uma **falha**), o app vai ao banco e guarda o resultado no cache para a próxima vez.',
        'Mesma carga do passo anterior, agora com um cache de 200 chaves. Observe a [[taxa de acerto]] e quanto da carga deixou de chegar ao banco. Depois zere a capacidade para ver o cache “desligado”.',
      ],
      callout: { kind: 'ideia', text: 'Cada acerto é uma consulta que o banco **não** precisa fazer. Com 70% de acerto, o banco vê só 30% das leituras.' },
      scenario: { nodes: withCache() },
      watch: ['hitRate', 'dbRps', 'p95', 'errorRate'],
      controls: [capacitySlider, { type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 40, max: 400, step: 10, unit: '/s' }],
      highlight: ['cache'],
    },
    {
      kind: 'experimento',
      title: 'Por que o cache funciona: acesso concentrado',
      body: [
        'Usuários não leem chaves ao acaso. Uma minoria de itens (a home, o produto em promoção, o perfil famoso) recebe a maior parte dos acessos. Esse padrão segue uma [[distribuição zipf]].',
        'O controle de concentração muda isso: em **0** todas as 2.000 chaves são igualmente prováveis; em **1,2** algumas dezenas dominam. Com acesso uniforme, um cache de 200 chaves cobre só 10% do que é pedido e o banco volta a afogar.',
      ],
      callout: { kind: 'dica', text: 'Antes de colocar cache, meça a distribuição de acesso. Cache sobre dados lidos uma vez só é custo e complexidade.' },
      scenario: { nodes: withCache() },
      watch: ['hitRate', 'dbRps', 'errorRate', 'p95'],
      controls: [
        { type: 'slider', node: 'users', param: 'zipf', label: 'Concentração do acesso (zipf)', min: 0, max: 1.5, step: 0.1 },
        capacitySlider,
      ],
    },
    {
      kind: 'desafio',
      title: 'Alivie o banco',
      body: [
        'O cache tem espaço para só 50 chaves. Quando está cheio, ele descarta a chave usada há mais tempo ([[LRU]]) para abrir espaço, e com tão pouco espaço descarta chaves quentes que logo serão pedidas de novo.',
        'Aumente a capacidade até o banco respirar. Depois de mexer, espere alguns segundos: um cache novo começa como [[cache frio]] e só esquenta conforme as falhas vão sendo preenchidas.',
      ],
      callout: { kind: 'dica', text: 'A curva tem retorno decrescente: as primeiras centenas de chaves valem muito, as últimas cobrem itens que quase ninguém lê.' },
      scenario: { nodes: withCache({}, { capacity: 50 }) },
      watch: ['dbRps', 'hitRate', 'p95', 'errorRate'],
      controls: [capacitySlider],
      challenge: {
        goal: 'Leve a carga no banco para menos de 75 consultas/s, com p95 abaixo de 150 ms.',
        conditions: [
          { label: 'banco < 75/s', test: (s) => s.dbRps < 75 },
          { label: 'p95 < 150 ms', test: (s) => s.p95 != null && s.p95 < 150 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
        ],
        holdMs: 3000,
        solution: [{ node: 'cache', param: 'capacity', value: 1000 }],
      },
    },
    {
      kind: 'tecnica',
      title: 'TTL e escritas: frescor tem preço',
      body: [
        'Dado em cache é uma cópia, e cópias envelhecem. O [[TTL]] diz por quanto tempo uma entrada vale: TTL curto = dado mais fresco, mas mais falhas e mais carga no banco. TTL longo = mais acertos, mas o usuário pode ver um preço ou estoque desatualizado.',
        'Aqui, cada escrita passa pelo cache e faz [[invalidação]] da chave: apaga a entrada para que a próxima leitura busque o valor novo. Isso evita servir dado velho, mas toda escrita vira uma falha futura. Suba as escritas e baixe o TTL e veja o acerto cair.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Invalidar é mais seguro que atualizar o cache na escrita: duas escritas concorrentes podem deixar o cache com o valor errado para sempre (até o TTL).',
      },
      scenario: { nodes: withCache({ writeRatio: 0.05 }, { capacity: 400, ttlMs: 10_000 }) },
      watch: ['hitRate', 'dbRps', 'p95', 'errorRate'],
      controls: [
        { type: 'slider', node: 'cache', param: 'ttlMs', label: 'TTL', min: 500, max: 60_000, step: 500, unit: ' ms' },
        { type: 'slider', node: 'users', param: 'writeRatio', label: 'Fração de escritas', min: 0, max: 0.3, step: 0.05 },
      ],
      highlight: ['cache'],
    },
    {
      kind: 'problema',
      title: 'O cache caiu',
      body: [
        'O cache estava absorvendo mais de 80% das leituras, e o banco foi dimensionado para os 20% que sobravam. Quando o cache cai, **todo** o tráfego desce direto para o banco, que recebe de uma vez bem mais do que aguenta.',
        'O estrago se espalha: cada pedido segura uma vaga no App enquanto espera o banco, então o App também enche e começa a recusar. E quando o cache volta, ele volta **vazio**: por alguns segundos quase tudo ainda é falha, e as falhas simultâneas na mesma chave quente formam uma [[thundering herd]].',
      ],
      callout: {
        kind: 'alerta',
        text: 'Se o banco só aguenta a carga **com** o cache, o cache deixou de ser otimização e virou dependência crítica. Trate-o como tal: réplicas, aquecimento antes de entrar no ar e coalescência de falhas na mesma chave.',
      },
      scenario: { nodes: withCache({}, { capacity: 1000 }) },
      warmupMs: 15_000,
      script: [
        { at: 3000, label: 'Cache cai', run: (sim) => sim.setDown('cache', true) },
        { at: 9000, label: 'Cache volta vazio', run: (sim) => sim.setDown('cache', false) },
      ],
      watch: ['errorRate', 'p95', 'dbRps', 'hitRate'],
      controls: [{ type: 'down', node: 'cache', label: 'Cache' }],
      highlight: ['cache', 'db'],
      resources: ['db'],
    },
    {
      kind: 'experimento',
      title: 'Um cache maior que a memória',
      body: [
        'O cache guarda relatórios prontos de ~20 MB cada, e está configurado para 1.500 deles: 30 GB. Mas ele roda numa máquina pequena, de 4 GB. Como um Redis com limite de memória, ele não entra em swap: **descarta** itens para caber. Na prática, guarda só uns 175.',
        'Olhe a RAM do cache cravada em 100% e o acerto em ~60%. A configuração diz 1.500, mas quem manda é a memória. Troque a máquina: na de memória (32 GB) os 1.500 cabem, o acerto sobe para ~90% e o banco recebe um quarto das leituras.',
      ],
      callout: {
        kind: 'dica',
        text: 'Capacidade de cache se mede em bytes, não em itens. Itens = memória livre ÷ tamanho médio do item; e itens grandes são os primeiros a merecer compressão.',
      },
      scenario: { nodes: withCache({}, { capacity: 1500, itemKb: 20_000, machine: 'small' }) },
      watch: ['hitRate', 'dbRps', 'p95', 'cost'],
      controls: [
        {
          type: 'select',
          node: 'cache',
          param: 'machine',
          label: 'Máquina do cache',
          options: MACHINES.map((m) => ({ value: m.id, label: `${m.label} · US$ ${m.costPerMonth}` })),
        },
      ],
      highlight: ['cache'],
      resources: ['cache'],
    },
  ],
  quiz: [
    {
      q: 'No cache-aside, o que acontece numa falha (a chave não está no cache)?',
      options: [
        'O pedido retorna erro e o cliente tenta de novo',
        'O app lê do banco e grava o resultado no cache',
        'O cache bloqueia até o banco empurrar o dado para ele',
        'O app lê do banco e nunca grava no cache',
      ],
      answer: 1,
      why: 'Quem preenche o cache é o próprio app, sob demanda: lê do banco e guarda a resposta para os próximos pedidos da mesma chave.',
    },
    {
      q: 'Um cache de 500 chaves tem 90% de acerto num sistema e 15% em outro, com o mesmo tamanho de dados. A diferença mais provável é…',
      options: [
        'O segundo usa TTL longo demais',
        'O segundo tem banco mais lento',
        'O primeiro tem acesso muito concentrado em poucas chaves; o segundo, quase uniforme',
        'O primeiro usa LRU e o segundo não',
      ],
      answer: 2,
      why: 'Taxa de acerto depende de quanto do tráfego cai no conjunto de chaves que cabe no cache. Com acesso uniforme, 500 chaves cobrem uma fatia pequena do que é pedido.',
    },
    {
      q: 'Você baixou o TTL de 60 s para 1 s para os usuários verem preços atualizados. Qual efeito colateral esperar?',
      options: [
        'Nenhum, TTL só afeta memória',
        'Menos acertos e mais carga no banco',
        'Mais acertos, porque o cache fica mais limpo',
        'Erros de consistência entre réplicas',
      ],
      answer: 1,
      why: 'Cada entrada expira mais rápido, então mais leituras viram falhas e vão ao banco. Frescor e taxa de acerto puxam em sentidos opostos.',
    },
    {
      q: 'Por que um cache que volta de uma queda pode causar mais problema que a própria queda?',
      options: [
        'Porque ele volta com dados corrompidos',
        'Porque ele volta vazio e as falhas simultâneas nas chaves quentes martelam o banco',
        'Porque o LRU precisa ser recalculado',
        'Porque o TTL é zerado e tudo expira duas vezes',
      ],
      answer: 1,
      why: 'Cache frio = quase tudo é falha. Muitos pedidos pela mesma chave quente vão ao banco ao mesmo tempo (thundering herd) até o cache esquentar.',
    },
  ],
};
