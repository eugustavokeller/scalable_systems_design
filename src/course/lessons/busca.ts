import { COL, cache, db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Busca (roteiro 5): procurar texto no banco principal varre a tabela. Um índice de busca separado
 * (índice invertido, estilo Elasticsearch) responde rápido, mas é uma cópia que chega atrasada.
 * O índice é modelado como uma réplica (`replicaOf`) com atraso de sincronização.
 */
const loja = (app: NodeParams = {}, indice: NodeParams = {}, rps = 120, writeRatio = 0.1): Scenario => ({
  windowMs: 5000,
  nodes: [
    users('users', { target: 'app', rps, writeRatio, keys: 3000, zipf: 1.1 }, { label: 'Buscas e edições' }),
    server('app', { concurrency: 64, serviceMs: 5, queueLimit: 200, downstream: 'db', writeTo: 'db', ...app }, { label: 'API de produtos' }),
    cache('auto', { capacity: 0, ttlMs: 10_000, downstream: 'idx' }, { label: 'Cache de buscas', y: 160 }),
    db('db', { concurrency: 16, serviceMs: 3, rows: 300_000, indexed: false, queueLimit: 200 }, { label: 'Banco principal', x: COL.data, y: 400 }),
    db('idx', { concurrency: 16, serviceMs: 6, replicaOf: 'db', lagMs: 2000, ...indice }, { label: 'Índice de busca', x: COL.data, y: 160 }),
  ],
});
const routeSelect = {
  type: 'select' as const,
  node: 'app',
  param: 'downstream' as const,
  label: 'Quem responde a busca',
  options: [
    { value: 'db', label: 'Banco principal (LIKE)' },
    { value: 'idx', label: 'Índice de busca' },
  ],
};
/** Buscas no índice (ou no cache na frente dele); as edições sempre vão ao banco (`writeTo`). */
const SPLIT: NodeParams = { downstream: 'idx' };
const SPLIT_CACHE: NodeParams = { downstream: 'auto' };
const lagSlider = { type: 'slider' as const, node: 'idx', param: 'lagMs' as const, label: 'Atraso da sincronização do índice', min: 100, max: 5000, step: 100, unit: 'ms' };

export const lesson: Lesson = {
  slug: 'busca',
  chapter: 'dados',
  title: 'Busca e índice invertido',
  summary: 'Procurar texto não é consultar por chave. Por que o banco principal sofre com busca, como um índice invertido responde em milissegundos, e o preço: uma cópia que precisa ser sincronizada.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    "Por que `LIKE '%texto%'` varre a tabela",
    'Índice invertido: da palavra para os documentos',
    'Sincronizar o índice: atraso e resultados velhos',
    'Autocomplete e cache de buscas populares',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'LIKE em 300 mil produtos',
      body: [
        "A busca da loja faz `WHERE nome LIKE '%tenis azul%'` no banco principal. O índice comum (árvore B) só ajuda quando se sabe o começo do texto; com `%` no início, o banco lê as 300 mil linhas em cada busca.",
        'Com 120 buscas por segundo, o banco não dá conta: cada uma leva centenas de milissegundos, a fila cresce e as edições de produto, que usam o mesmo banco, ficam lentas junto.',
      ],
      callout: { kind: 'ideia', text: 'E mesmo rápida, essa busca seria ruim: não acha "tênis" sem acento, não entende plural, não ordena por relevância.' },
      scenario: loja(),
      watch: ['p95', 'errorRate', 'dbRps', 'throughput'],
      resources: ['db'],
      highlight: ['db'],
    },
    {
      kind: 'solucao',
      title: 'Da palavra para os documentos',
      body: [
        'Um [[índice invertido]] guarda, para cada palavra (já normalizada: sem acento, no singular), a lista dos documentos que a contêm. Buscar "tênis azul" vira juntar duas listas prontas, em milissegundos, e ainda dá para ordenar por relevância.',
        'Mande as buscas para o índice de busca, mantendo as edições no banco principal. O p95 despenca e o banco fica só com o que é dele.',
      ],
      callout: { kind: 'dica', text: 'Elasticsearch, OpenSearch e Solr são índices invertidos distribuídos. Para começar, o próprio Postgres tem busca de texto com índice GIN, que resolve muitos casos sem um sistema novo.' },
      scenario: loja(),
      watch: ['p95', 'errorRate', 'dbRps', 'staleRate'],
      controls: [routeSelect],
      highlight: ['idx'],
    },
    {
      kind: 'tecnica',
      title: 'Uma cópia que chega atrasada',
      body: [
        'O índice é outra cópia dos dados, e cópias atrasam. As edições vão ao banco principal e chegam ao índice depois, por um pipeline (o outbox ou a leitura do log do banco, como na lição de outbox). Até lá, a busca mostra o preço antigo, ou não acha o produto novo.',
        'Olhe **Leituras velhas**: as buscas que pegaram um produto editado há pouco. Diminua o atraso da sincronização e veja a fração cair. Atualizar o índice a cada mudança custa mais trabalho de indexação; por isso, muitos sistemas aceitam um segundo de atraso.',
      ],
      callout: { kind: 'alerta', text: 'Nunca use o índice de busca como fonte da verdade para decisões (estoque, preço no checkout). Ele serve para achar; a confirmação vem do banco principal.' },
      scenario: loja(SPLIT),
      watch: ['staleRate', 'p95', 'dbRps', 'errorRate'],
      controls: [lagSlider],
      highlight: ['idx'],
    },
    {
      kind: 'experimento',
      title: 'Autocomplete',
      body: [
        'O autocomplete dispara uma busca a cada letra digitada, e as buscas se concentram muito: "tên", "têni", "tênis" se repetem entre milhares de pessoas. Agora são 400 buscas por segundo.',
        'Ligue o cache de buscas na frente do índice (dê capacidade a ele): os prefixos populares respondem da memória e o índice recebe só a cauda. O cache também é uma cópia: o que ele guarda pode ficar velho até o TTL vencer.',
      ],
      callout: { kind: 'dica', text: 'No navegador, esperar ~150 ms depois da última tecla antes de buscar (debounce) corta a maior parte dessas chamadas de graça.' },
      scenario: loja(SPLIT_CACHE, { concurrency: 2, lagMs: 1000 }, 400),
      watch: ['p95', 'hitRate', 'errorRate', 'throughput'],
      controls: [{ type: 'slider', node: 'auto', param: 'capacity', label: 'Capacidade do cache de buscas', min: 0, max: 2000, step: 50 }],
      highlight: ['auto'],
    },
    {
      kind: 'desafio',
      title: 'A busca da loja',
      body: [
        'Tudo junto: 300 buscas por segundo, edições de produto o tempo todo, e hoje a busca ainda vai ao banco principal. O índice sincroniza a cada 3 s.',
        'Deixe a busca rápida e com poucos resultados desatualizados (o produto editado ainda com o preço antigo).',
      ],
      callout: { kind: 'dica', text: 'Quem responde a busca? E quão atrasado o índice pode estar?' },
      scenario: { ...loja({}, { concurrency: 8, lagMs: 3000 }, 300, 0.02), windowMs: 10_000 },
      warmupMs: 8000,
      watch: ['p95', 'staleRate', 'errorRate', 'hitRate'],
      controls: [routeSelect, lagSlider],
      challenge: {
        goal: 'p95 abaixo de 80 ms, sem erros e menos de 10% de resultados velhos.',
        conditions: [
          { label: 'p95 < 80 ms', test: (s) => s.p95 != null && s.p95 < 80 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
          { label: 'resultados velhos < 10%', test: (s) => s.staleRate != null && s.staleRate < 0.1 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'app', param: 'downstream', value: 'idx' },
          { node: 'idx', param: 'lagMs', value: 100 },
        ],
        wrong: [[], [{ node: 'app', param: 'downstream', value: 'idx' }]],
      },
      highlight: ['app'],
    },
  ],
  quiz: [
    {
      q: "Por que `LIKE '%azul%'` não usa o índice comum da coluna?",
      options: [
        'Porque índices não funcionam com texto',
        'Porque a árvore B ordena pelo começo do texto, e o % no início esconde o começo',
        'Porque a palavra é curta',
        'Porque LIKE é sempre lento',
      ],
      answer: 1,
      why: 'Sem o prefixo, não há onde começar na árvore: o banco precisa ler todas as linhas.',
    },
    {
      q: 'O que um índice invertido guarda?',
      options: ['Os documentos em ordem alfabética', 'Para cada termo, a lista dos documentos que o contêm', 'Uma cópia comprimida do banco', 'As buscas mais feitas'],
      answer: 1,
      why: 'Buscar vira juntar listas de documentos por termo, em vez de ler cada documento.',
    },
    {
      q: 'Qual é o principal custo de ter um índice de busca separado?',
      options: ['Ele não ordena por relevância', 'É outra cópia dos dados, que precisa ser sincronizada e fica atrasada', 'Ele não escala', 'Ele não aceita acentos'],
      answer: 1,
      why: 'Toda cópia traz o problema da consistência: o índice mostra o mundo de alguns instantes atrás.',
    },
  ],
};
