import { server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/**
 * Servir um modelo de linguagem (roteiro 3, item 2). Cada pedido gera ~150 tokens; a GPU gera
 * ~5 ms por token e processa o prompt em ~50 ms. Uma GPU custa ~US$ 1.800/mês.
 */
const GPU: NodeParams = { concurrency: 1, batchMax: 1, batchWaitMs: 0, msPerToken: 5, prefillMs: 50, queueLimit: 200, costPerMonth: 1800 };

function serving(rps: number, gpu: NodeParams = {}): NodeSpec[] {
  return [
    users('users', { target: 'gpu', rps, tokensOut: 150, timeoutMs: 30_000 }, { label: 'Usuários do chat' }),
    server('gpu', { ...GPU, ...gpu }, { label: 'Servidor do modelo (GPU)' }),
  ];
}

const batchSlider = { type: 'slider' as const, node: 'gpu', param: 'batchMax' as const, label: 'Tamanho máximo do lote', min: 1, max: 32, step: 1 };
const gpuSlider = { type: 'slider' as const, node: 'gpu', param: 'concurrency' as const, label: 'GPUs', min: 1, max: 4, step: 1 };

export const lesson: Lesson = {
  slug: 'servindo-modelos',
  chapter: 'ia',
  title: 'Servindo modelos de linguagem',
  summary: 'Uma GPU gera tokens de um pedido por vez muito abaixo do que aguenta. Lotes multiplicam a vazão; o preço é latência, e o custo por token decide a conta.',
  minutes: 14,
  level: 'avançado',
  goals: [
    'Por que a latência de um modelo se mede em segundos e em tokens',
    'Batching: muitos pedidos por passo da GPU',
    'Esperar o lote encher custa latência quando há pouco tráfego',
    'Custo por milhão de tokens como métrica de capacidade',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Um pedido por vez',
      body: [
        'Um modelo gera a resposta token a token: ~150 tokens a ~5 ms cada, mais ~50 ms para ler o prompt. Cada pedido leva ~800 ms de GPU. Atendendo um por vez, uma GPU de US$ 1.800 por mês faz pouco mais de um pedido por segundo.',
        'Chegam 4 por segundo. A fila cresce sem parar, e os pedidos estouram o timeout de 30 s. A GPU está "100% ocupada", mas a maior parte do chip está parada: gerar um token para um pedido usa uma fração pequena do que ela pode calcular de uma vez.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Em modelos, a latência tem duas partes: o tempo até o primeiro token (ler o prompt) e o tempo por token (gerar a resposta). Respostas longas são lentas por natureza.',
      },
      scenario: { nodes: serving(4), windowMs: 10_000 },
      watch: ['p95', 'errorRate', 'tokenRate', 'costPerMTok'],
      resources: ['gpu'],
      highlight: ['gpu'],
    },
    {
      kind: 'solucao',
      title: 'Lotes',
      body: [
        'O [[batching]] junta vários pedidos e gera um token para **todos** a cada passo da GPU. O passo fica só um pouco mais lento (~4% por pedido a mais no lote), e a vazão se multiplica.',
        'Aumente o lote. Com 8, a fila some e os tokens por segundo vão de quase nada para ~650; o custo por milhão de tokens cai junto. Repare no p95: cada lote só termina quando a resposta **mais longa** dele termina, então ninguém sai antes do mais demorado.',
      ],
      callout: {
        kind: 'dica',
        text: 'Servidores modernos fazem batching contínuo: um pedido entra e sai do lote a cada token, sem esperar o mais longo. É a mesma ideia, sem a cauda do lote fixo.',
      },
      scenario: { nodes: serving(4), windowMs: 10_000 },
      watch: ['tokenRate', 'p95', 'errorRate', 'costPerMTok'],
      controls: [batchSlider],
      resources: ['gpu'],
      highlight: ['gpu'],
    },
    {
      kind: 'experimento',
      title: 'Esperar o lote encher',
      body: [
        'De madrugada chega um pedido a cada 2 segundos. Um lote de 16 nunca enche. Se a GPU esperar o lote encher, o primeiro pedido fica parado esperando companhia.',
        'Aumente a espera máxima pelo lote: cada milissegundo de espera vai direto para a latência, e a vazão quase não muda, porque não há quem juntar. Com pouco tráfego, o certo é rodar o que tiver; a espera só se paga com tráfego alto.',
      ],
      callout: { kind: 'alerta', text: 'Batching troca latência por vazão. A troca só vale quando há fila; sem fila, é latência jogada fora.' },
      scenario: { nodes: serving(0.5, { batchMax: 16, batchWaitMs: 0 }), windowMs: 10_000 },
      watch: ['p50', 'p95', 'tokenRate', 'costPerMTok'],
      controls: [{ type: 'slider', node: 'gpu', param: 'batchWaitMs', label: 'Espera máxima pelo lote', min: 0, max: 2000, step: 100, unit: 'ms' }],
      resources: ['gpu'],
      highlight: ['gpu'],
    },
    {
      kind: 'desafio',
      title: 'O chat no horário de pico',
      body: [
        '8 pedidos por segundo no pico. Escolha quantas GPUs ligar e o tamanho do lote.',
        'As respostas precisam chegar rápido o bastante, e a conta por milhão de tokens não pode passar de US$ 1,50. Cada GPU custa US$ 1.800 por mês.',
      ],
      callout: { kind: 'dica', text: 'Lote grande demais numa GPU só cria uma fila de lotes; GPUs demais com lote pequeno pagam caro pelo mesmo token.' },
      scenario: { nodes: serving(8, { batchMax: 4 }), windowMs: 10_000 },
      watch: ['p95', 'errorRate', 'costPerMTok', 'tokenRate'],
      controls: [gpuSlider, batchSlider],
      resources: ['gpu'],
      challenge: {
        goal: 'p95 abaixo de 6,5 s, erros abaixo de 1% e até US$ 1,50 por milhão de tokens.',
        conditions: [
          { label: 'p95 < 6,5 s', test: (s) => s.p95 != null && s.p95 < 6500 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'até US$ 1,50 / M tokens', test: (s) => s.costPerMTok != null && s.costPerMTok <= 1.5 },
        ],
        holdMs: 6000,
        solution: [
          { node: 'gpu', param: 'concurrency', value: 2 },
          { node: 'gpu', param: 'batchMax', value: 16 },
        ],
        wrong: [[], [{ node: 'gpu', param: 'batchMax', value: 32 }], [{ node: 'gpu', param: 'concurrency', value: 4 }]],
      },
      highlight: ['gpu'],
    },
  ],
  quiz: [
    {
      q: 'Por que uma GPU atendendo um pedido por vez desperdiça capacidade?',
      options: [
        'Porque a GPU esfria entre pedidos',
        'Porque gerar um token de um pedido usa uma fração pequena do que ela calcula de uma vez',
        'Porque o prompt é lido duas vezes',
        'Porque a memória da GPU fica cheia',
      ],
      answer: 1,
      why: 'O passo de geração é limitado pela leitura dos pesos do modelo, não pelo cálculo. Fazer o passo para vários pedidos ao mesmo tempo custa quase o mesmo.',
    },
    {
      q: 'Com lote fixo, quando um pedido curto termina?',
      options: ['Assim que gera seus tokens', 'Quando o pedido mais longo do lote termina', 'No fim do timeout', 'Depois do próximo lote'],
      answer: 1,
      why: 'O lote fixo só devolve todos juntos. Batching contínuo resolve isso deixando cada pedido sair quando acaba.',
    },
    {
      q: 'Uma GPU de US$ 1.800/mês gera 650 tokens por segundo, o tempo todo. Quanto custa, aproximadamente, um milhão de tokens?',
      options: ['~US$ 0,01', '~US$ 1', '~US$ 100', '~US$ 1.800'],
      answer: 1,
      why: '650 × 2,6 milhões de segundos ≈ 1,7 bilhão de tokens por mês; 1.800 ÷ 1.700 ≈ US$ 1 por milhão.',
    },
  ],
};
