import { COL, cache, db, limiter, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeSpec } from '@/lib/sim/types';

/**
 * Estudo de caso (roteiro 3, item 5): um assistente de chat sobre a documentação de um produto.
 * Pergunta → limite por tokens → cache de respostas → orquestrador → embedding → busca vetorial
 * (com índice aproximado) → modelo na GPU. Junta as lições de IA, cache, rate limiting e custo.
 */
interface Assistant {
  gpus?: number;
  batch?: number;
  cacheItems?: number;
  abuse?: boolean;
  maxTokens?: number;
}

function assistant(o: Assistant = {}): NodeSpec[] {
  return [
    users('n', { target: 'rl', rps: 6, tokensOut: 200, timeoutMs: 30_000, keys: 5000, zipf: 1.1 }, { label: 'Usuários do chat', group: 'chat', y: 200 }),
    ...(o.abuse
      ? [users('x', { target: 'rl', rps: 0.5, tokensOut: 2000, timeoutMs: 60_000, keys: 100_000, zipf: 0.1 }, { label: 'Integração que pede textos longos', group: 'abuso', y: 360 })]
      : []),
    limiter('rl', { downstream: 'cache', enabled: false, perClientTokens: 1500, burst: 4000 }, { label: 'Limite por tokens' }),
    cache('cache', { downstream: 'app', capacity: o.cacheItems ?? 0, ttlMs: 600_000 }, { label: 'Cache de respostas', x: COL.app - 110 }),
    server('app', { concurrency: 128, serviceMs: 5, pipeline: ['embed', 'vdb', 'llm'], queueLimit: 200 }, { label: 'Orquestrador', x: COL.cache - 60 }),
    server('embed', { concurrency: 8, serviceMs: 20 }, { label: 'Embedding', x: COL.data, y: 120 }),
    db('vdb', { concurrency: 8, serviceMs: 2, rows: 2_000_000, indexed: true }, { label: 'Banco de vetores (ANN)', x: COL.data, y: 280 }),
    server(
      'llm',
      {
        concurrency: o.gpus ?? 1,
        batchMax: o.batch ?? 1,
        batchWaitMs: 0,
        msPerToken: 5,
        prefillMs: 150,
        queueLimit: 16,
        costPerMonth: 1800,
        ...(o.maxTokens ? { maxTokens: o.maxTokens } : {}),
      },
      { label: 'Modelo (GPUs)', x: COL.data, y: 440 },
    ),
  ];
}

const gpuSlider = { type: 'slider' as const, node: 'llm', param: 'concurrency' as const, label: 'GPUs', min: 1, max: 4, step: 1 };
const batchSlider = { type: 'slider' as const, node: 'llm', param: 'batchMax' as const, label: 'Tamanho máximo do lote', min: 1, max: 32, step: 1 };
const cacheSlider = { type: 'slider' as const, node: 'cache', param: 'capacity' as const, label: 'Respostas no cache', min: 0, max: 4000, step: 250 };
const chat = (s: { byGroup: Record<string, { p95: number | null; errorRate: number }> }) => s.byGroup.chat;

export const lesson: Lesson = {
  slug: 'assistente',
  chapter: 'casos',
  title: 'Projeto: assistente de chat com IA',
  summary: 'Um assistente que responde perguntas sobre a documentação, do primeiro protótipo à conta do mês: GPUs e lotes, cache de respostas e proteção contra quem pede textos enormes.',
  minutes: 20,
  level: 'avançado',
  goals: [
    'Estimar GPUs a partir de usuários, perguntas e tokens',
    'Dimensionar lotes e GPUs para o pico',
    'Cortar o custo por token com cache de respostas',
    'Proteger os usuários de um cliente que pede respostas enormes',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Do protótipo à produção',
      body: [
        'O protótipo funcionava com o time testando. Em produção: ~20 mil usuários ativos no pico, uma pergunta a cada ~1 hora por usuário: 20.000 ÷ 3.600 s ≈ 6 perguntas por segundo, ~200 tokens por resposta. O pipeline já tem busca vetorial com índice aproximado (lição de RAG).',
        'Mas a GPU atende um pedido por vez, e cada um leva mais de 1 s de geração. São 6 por segundo para uma capacidade de menos de 1: a fila enche e tudo falha. Cada passo deste projeto resolve uma parte, com uma técnica que você já viu.',
      ],
      callout: {
        kind: 'dica',
        text: 'Conta de partida: perguntas/s × tokens por resposta = tokens/s necessários. 6 × 200 = 1.200 tokens/s. Quanto uma GPU gera, com que lote?',
      },
      scenario: { nodes: assistant(), windowMs: 10_000 },
      watch: ['p95@chat', 'errorRate@chat', 'tokenRate', 'cost'],
      resources: ['llm'],
      highlight: ['llm'],
    },
    {
      kind: 'desafio',
      title: 'Gerar no pico',
      body: [
        'Escolha quantas GPUs e o tamanho do lote. A resposta precisa começar a chegar em poucos segundos, e o orçamento de infraestrutura é de US$ 5.000 por mês.',
      ],
      callout: { kind: 'dica', text: 'Lotes grandes multiplicam a vazão de cada GPU, mas cada lote espera a resposta mais longa. Duas GPUs com lotes de 16 é um bom ponto de partida.' },
      scenario: { nodes: assistant(), windowMs: 10_000 },
      warmupMs: 15_000,
      watch: ['p95@chat', 'errorRate@chat', 'cost', 'costPerMTok'],
      controls: [gpuSlider, batchSlider],
      resources: ['llm'],
      challenge: {
        goal: 'p95 do chat abaixo de 6 s, erros abaixo de 1% e custo até US$ 5.000/mês.',
        conditions: [
          { label: 'p95 (chat) < 6 s', test: (s) => (chat(s)?.p95 ?? Infinity) < 6000 },
          { label: 'erros (chat) < 1%', test: (s) => (chat(s)?.errorRate ?? 100) < 1 },
          { label: 'custo ≤ US$ 5.000', test: (s) => s.cost <= 5000 },
        ],
        holdMs: 6000,
        solution: [
          { node: 'llm', param: 'concurrency', value: 2 },
          { node: 'llm', param: 'batchMax', value: 16 },
        ],
        wrong: [
          [],
          [{ node: 'llm', param: 'batchMax', value: 16 }],
          [
            { node: 'llm', param: 'concurrency', value: 3 },
            { node: 'llm', param: 'batchMax', value: 8 },
          ],
        ],
      },
      highlight: ['llm'],
    },
    {
      kind: 'desafio',
      title: 'Cortar a conta',
      body: [
        'Funciona, mas o financeiro olhou o custo por milhão de tokens. Muitas perguntas são repetidas ("como trocar a senha?", "qual o limite do plano?"), e cada uma passa pela GPU de novo.',
        'Use o cache de respostas para precisar de menos GPU, mantendo o chat rápido. O cache leva alguns segundos para esquentar: dê tempo a ele.',
      ],
      callout: { kind: 'dica', text: 'Cada acerto no cache é uma geração a menos. Com GPU sobrando, desligue uma.' },
      scenario: { nodes: assistant({ gpus: 2, batch: 16 }), windowMs: 10_000 },
      // começa com a fila do jeito que estaria em produção: os primeiros segundos de uma simulação nova parecem rápidos só porque os pedidos lentos ainda não terminaram
      warmupMs: 15_000,
      watch: ['costPerMTok', 'hitRate', 'p95@chat', 'cost'],
      controls: [cacheSlider, gpuSlider],
      resources: ['llm'],
      challenge: {
        goal: 'Até US$ 1,00 por milhão de tokens, com p95 do chat abaixo de 8 s e erros abaixo de 1%.',
        conditions: [
          { label: 'até US$ 1,00 / M tokens', test: (s) => s.costPerMTok != null && s.costPerMTok <= 1 },
          { label: 'p95 (chat) < 8 s', test: (s) => (chat(s)?.p95 ?? Infinity) < 8000 },
          { label: 'erros (chat) < 1%', test: (s) => (chat(s)?.errorRate ?? 100) < 1 },
        ],
        holdMs: 6000,
        solution: [
          { node: 'cache', param: 'capacity', value: 2000 },
          { node: 'llm', param: 'concurrency', value: 1 },
        ],
        wrong: [[]],
      },
      highlight: ['cache'],
    },
    {
      kind: 'desafio',
      title: 'A integração que pede romances',
      body: [
        'Um cliente ligou uma integração que pede respostas de ~2.000 tokens, uma a cada 2 segundos. Pelo número de pedidos, é nada. Mas cada lote que pega um desses leva mais de 10 s, e o chat de todo mundo trava junto.',
        'Proteja os usuários do chat. Cuidado: um limite de tokens por cliente baixo demais também barra o próprio chat, que gera ~1.200 tokens por segundo.',
      ],
      callout: { kind: 'dica', text: 'Duas ferramentas da lição de tokens: o teto por resposta e o limite por cliente. Uma delas resolve sozinha.' },
      scenario: { nodes: assistant({ gpus: 1, batch: 16, cacheItems: 2000, abuse: true }), windowMs: 10_000 },
      // aquecimento curto: o suficiente para a integração já ter travado o chat, sem deixar a fila em espiral
      warmupMs: 6000,
      watch: ['p95@chat', 'errorRate@chat', 'p95@abuso', 'costPerMTok'],
      controls: [
        { type: 'slider', node: 'llm', param: 'maxTokens', label: 'Máximo de tokens por resposta', min: 100, max: 3000, step: 100 },
        { type: 'toggle', node: 'rl', param: 'enabled', label: 'Limite de tokens por cliente' },
        { type: 'slider', node: 'rl', param: 'perClientTokens', label: 'Tokens por segundo por cliente', min: 200, max: 3000, step: 100 },
      ],
      resources: ['llm'],
      challenge: {
        goal: 'Com a integração ligada: p95 do chat abaixo de 7 s e erros do chat abaixo de 1%.',
        conditions: [
          { label: 'p95 (chat) < 7 s', test: (s) => (chat(s)?.p95 ?? Infinity) < 7000 },
          { label: 'erros (chat) < 1%', test: (s) => (chat(s)?.errorRate ?? 100) < 1 },
        ],
        holdMs: 6000,
        solution: [{ node: 'llm', param: 'maxTokens', value: 200 }],
        wrong: [
          [],
          [
            { node: 'rl', param: 'enabled', value: true },
            { node: 'rl', param: 'perClientTokens', value: 500 },
          ],
        ],
      },
      highlight: ['rl', 'llm'],
    },
  ],
  quiz: [
    {
      q: '20 mil usuários ativos, uma pergunta por hora cada, 200 tokens por resposta. Quantos tokens por segundo o sistema precisa gerar?',
      options: ['~200', '~1.300', '~20.000', '~4 milhões'],
      answer: 1,
      why: '20.000 perguntas por hora ÷ 3.600 s ≈ 5,6 perguntas/s; × 200 tokens ≈ 1.100 tokens/s, na casa de ~1.300. Por minuto seriam ~333 perguntas/s: sessenta vezes mais GPU.',
    },
    {
      q: 'Qual mudança costuma reduzir mais o custo por token de um assistente de documentação?',
      options: ['GPUs maiores', 'Cache de respostas para perguntas repetidas', 'Lotes menores', 'Mais réplicas do banco de vetores'],
      answer: 1,
      why: 'Perguntas sobre documentação se repetem muito. Cada acerto evita uma geração inteira, a parte mais cara do pipeline.',
    },
    {
      q: 'Por que um limite de tokens por cliente baixo demais pode piorar o chat?',
      options: [
        'Porque o limite atrasa o cache',
        'Porque o próprio chat, somado, também passa do limite e é barrado',
        'Porque o limite só conta pedidos',
        'Porque desliga o batching',
      ],
      answer: 1,
      why: 'Limites por cliente precisam caber o uso legítimo. Abaixo dele, o "porteiro" barra quem deveria proteger.',
    },
  ],
};
