import { COL, cache, db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeSpec } from '@/lib/sim/types';

/**
 * RAG (roteiro 3, item 2): cada pergunta passa por um pipeline em sequência. Embedding (~20 ms),
 * busca no banco de vetores (varredura ou índice aproximado) e geração na GPU (lotes de até 8).
 * Na frente, um cache de respostas para perguntas repetidas.
 */
interface Rag {
  rows?: number;
  ann?: boolean;
  cacheItems?: number;
  rps?: number;
}

function rag(o: Rag = {}): NodeSpec[] {
  return [
    users('users', { target: 'cache', rps: o.rps ?? 3, tokensOut: 150, timeoutMs: 30_000, keys: 5000, zipf: 1.1 }, { label: 'Perguntas' }),
    cache('cache', { downstream: 'app', capacity: o.cacheItems ?? 0, ttlMs: 600_000 }, { label: 'Cache de respostas', x: COL.edge }),
    server('app', { concurrency: 64, serviceMs: 5, pipeline: ['embed', 'vdb', 'llm'], queueLimit: 200 }, { label: 'Orquestrador', x: COL.app }),
    server('embed', { concurrency: 8, serviceMs: 20 }, { label: 'Embedding', x: COL.data, y: 120 }),
    db('vdb', { concurrency: 8, serviceMs: 2, rows: o.rows ?? 500_000, indexed: o.ann ?? false, queueLimit: 200 }, { label: 'Banco de vetores', x: COL.data, y: 280 }),
    server(
      'llm',
      { concurrency: 1, batchMax: 8, batchWaitMs: 0, msPerToken: 5, prefillMs: 150, queueLimit: 24, costPerMonth: 1800 },
      { label: 'Modelo (GPU)', x: COL.data, y: 440 },
    ),
  ];
}

const annToggle = { type: 'toggle' as const, node: 'vdb', param: 'indexed' as const, label: 'Índice aproximado (ANN)' };
const cacheSlider = { type: 'slider' as const, node: 'cache', param: 'capacity' as const, label: 'Respostas guardadas no cache', min: 0, max: 4000, step: 250 };

export const lesson: Lesson = {
  slug: 'rag',
  chapter: 'ia',
  title: 'RAG: buscar antes de gerar',
  summary: 'Uma pergunta vira três serviços em sequência: embedding, busca vetorial e geração. Onde vai o tempo, por que a busca exata não escala e quando um cache evita a GPU.',
  minutes: 13,
  level: 'avançado',
  goals: [
    'O pipeline de RAG e a latência somada de cada etapa',
    'Busca vetorial exata (O(n)) contra índice aproximado',
    'Cache de respostas: a pergunta repetida não precisa da GPU',
    'Ler o gargalo de um pipeline pelos recursos de cada etapa',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Onde vai o tempo',
      body: [
        'Num sistema de [[RAG]], a pergunta vira um vetor (embedding), o banco de vetores acha os trechos de documento mais parecidos, e o modelo gera a resposta com esses trechos no prompt. São três chamadas em sequência: a latência é a **soma** delas.',
        'O banco de vetores compara a pergunta com **todos** os 500 mil vetores, uma busca exata. Com o modelo, a pergunta leva ~3,5 s. Cresça a base de documentos: a busca é O(n), e com 2 milhões de vetores ela sozinha passa a dominar tudo.',
      ],
      callout: { kind: 'dica', text: 'Em pipelines, olhe cada etapa separada: o p95 total esconde qual delas cresceu.' },
      scenario: { nodes: rag(), windowMs: 10_000 },
      watch: ['p95', 'p50', 'errorRate', 'throughput'],
      controls: [{ type: 'slider', node: 'vdb', param: 'rows', label: 'Vetores na base', min: 100_000, max: 2_000_000, step: 100_000 }],
      resources: ['vdb', 'llm'],
      highlight: ['vdb'],
    },
    {
      kind: 'solucao',
      title: 'Um índice aproximado',
      body: [
        'Bancos de vetores usam índices aproximados ([[ANN]], como HNSW): em vez de comparar com tudo, navegam por um grafo até a vizinhança da pergunta, em tempo próximo de O(log n). A troca é que a resposta pode não ser **exatamente** a mais próxima, só muito provavelmente uma das mais próximas.',
        'A base tem 2 milhões de vetores e a busca exata leva segundos. Ligue o índice: o p95 cai para perto de 4 s, e agora quem domina o tempo é a geração no modelo.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Em RAG, "aproximado" costuma ser bom o bastante: o modelo recebe vários trechos, e trocar o 3º mais parecido pelo 4º raramente muda a resposta.',
      },
      scenario: { nodes: rag({ rows: 2_000_000 }), windowMs: 10_000 },
      watch: ['p95', 'p50', 'errorRate', 'throughput'],
      controls: [annToggle],
      resources: ['vdb', 'llm'],
      highlight: ['vdb'],
    },
    {
      kind: 'tecnica',
      title: 'A pergunta repetida',
      body: [
        'Em suporte e documentação, muitas perguntas se repetem ("como redefinir a senha?"). Um cache de respostas na frente do pipeline devolve a resposta pronta, sem embedding, sem busca e **sem GPU**.',
        'Aumente o cache. Com algumas centenas de respostas guardadas, uma boa parte das perguntas volta em ~40 ms, e a GPU fica livre para as perguntas novas. O custo por milhão de tokens servidos também cai.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Respostas em cache envelhecem quando os documentos mudam, e caches "semânticos" (que aceitam perguntas parecidas, não iguais) podem devolver a resposta de outra pergunta. Defina TTL e o que conta como "a mesma pergunta".',
      },
      scenario: { nodes: rag({ rows: 2_000_000, ann: true }), windowMs: 10_000 },
      watch: ['p50', 'hitRate', 'p95', 'costPerMTok'],
      controls: [cacheSlider],
      resources: ['llm'],
      highlight: ['cache'],
    },
    {
      kind: 'desafio',
      title: 'O assistente na segunda-feira',
      body: [
        'Segunda de manhã: 6 perguntas por segundo, base de 2 milhões de vetores com busca exata, cache desligado e uma GPU.',
        'Faça o assistente responder dentro do prazo sem comprar mais GPU.',
      ],
      callout: { kind: 'dica', text: 'Uma GPU com lotes de 8 aguenta ~4 perguntas novas por segundo. De onde vem o resto?' },
      scenario: { nodes: rag({ rows: 2_000_000, rps: 6 }), windowMs: 10_000 },
      // começa com a fila já formada: sem isso, os primeiros segundos parecem rápidos só porque os pedidos lentos ainda não terminaram
      warmupMs: 12_000,
      watch: ['p95', 'errorRate', 'hitRate', 'costPerMTok'],
      controls: [annToggle, cacheSlider],
      resources: ['vdb', 'llm'],
      challenge: {
        goal: 'p95 abaixo de 4,5 s e erros abaixo de 1% com 6 perguntas por segundo.',
        conditions: [
          { label: 'p95 < 4,5 s', test: (s) => s.p95 != null && s.p95 < 4500 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
        ],
        holdMs: 6000,
        solution: [
          { node: 'vdb', param: 'indexed', value: true },
          { node: 'cache', param: 'capacity', value: 2000 },
        ],
        wrong: [[], [{ node: 'vdb', param: 'indexed', value: true }], [{ node: 'cache', param: 'capacity', value: 2000 }]],
      },
      highlight: ['llm'],
    },
  ],
  quiz: [
    {
      q: 'Num pipeline de RAG, embedding leva 20 ms, a busca 400 ms e a geração 2 s. Qual é a latência da pergunta?',
      options: ['2 s', '~2,4 s', '400 ms', '~800 ms'],
      answer: 1,
      why: 'As etapas são em sequência: a latência é a soma. Paralelizar só ajuda entre etapas independentes.',
    },
    {
      q: 'O que o índice aproximado (ANN) troca por velocidade?',
      options: ['Memória por disco', 'A garantia de achar exatamente os vizinhos mais próximos', 'O tamanho do vetor', 'A qualidade do modelo'],
      answer: 1,
      why: 'ANN acha vizinhos muito prováveis em tempo quase logarítmico, sem garantir os exatos. Para RAG, quase sempre basta.',
    },
    {
      q: 'Por que um cache de respostas ajuda tanto um sistema de RAG?',
      options: [
        'Porque deixa a busca vetorial exata',
        'Porque a pergunta repetida não passa pela GPU, que é a etapa mais cara e mais lenta',
        'Porque reduz o tamanho dos embeddings',
        'Porque aumenta o lote da GPU',
      ],
      answer: 1,
      why: 'A geração domina custo e latência. Cada acerto no cache é uma geração a menos, e libera a GPU para perguntas novas.',
    },
  ],
};
