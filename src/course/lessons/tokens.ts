import { COL, limiter, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/**
 * Tokens como unidade de carga (roteiro 3, item 2). Usuários normais pedem respostas curtas
 * (~150 tokens); um cliente pede relatórios longos (~1.500). Todos dividem a mesma GPU, com
 * lotes fixos de até 8: o lote só termina quando a resposta mais longa termina.
 */
const GPU: NodeParams = { concurrency: 1, batchMax: 8, batchWaitMs: 0, msPerToken: 5, prefillMs: 50, queueLimit: 60, costPerMonth: 1800 };

function shared(gpu: NodeParams = {}, gate: NodeParams = {}, heavyRps = 0.6): NodeSpec[] {
  return [
    users('n', { target: 'rl', rps: 3, tokensOut: 150, timeoutMs: 30_000 }, { label: 'Usuários (respostas curtas)', group: 'normal', y: 200 }),
    users('p', { target: 'rl', rps: heavyRps, tokensOut: 1500, timeoutMs: 60_000 }, { label: 'Cliente de relatórios', group: 'pesado', y: 360 }),
    limiter('rl', { downstream: 'gpu', enabled: false, perClientTokens: 600, burst: 3000, ...gate }, { label: 'Limite por tokens' }),
    server('gpu', { ...GPU, ...gpu }, { label: 'Modelo (GPU)' }),
  ];
}

/** Duas GPUs separadas: uma para respostas curtas, outra para as longas. */
function split(heavyRps = 0.6): NodeSpec[] {
  return [
    users('n', { target: 'gpu', rps: 3, tokensOut: 150, timeoutMs: 30_000 }, { label: 'Usuários (respostas curtas)', group: 'normal', y: 200 }),
    users('p', { target: 'gpu-longo', rps: heavyRps, tokensOut: 1500, timeoutMs: 60_000 }, { label: 'Cliente de relatórios', group: 'pesado', y: 360 }),
    server('gpu', GPU, { label: 'GPU: respostas curtas', y: 200 }),
    server('gpu-longo', GPU, { label: 'GPU: respostas longas', y: 360, x: COL.app }),
  ];
}

const capSlider = { type: 'slider' as const, node: 'gpu', param: 'maxTokens' as const, label: 'Máximo de tokens por resposta', min: 100, max: 2000, step: 50 };

export const lesson: Lesson = {
  slug: 'tokens',
  chapter: 'ia',
  title: 'Tokens: a unidade de carga',
  summary: 'Num serviço de modelos, um pedido não é igual a outro: o que pesa são os tokens. Respostas longas travam o lote, e limites contam tokens, não pedidos.',
  minutes: 12,
  level: 'avançado',
  goals: [
    'Por que uma resposta longa atrasa todas as do mesmo lote',
    'Limite de tokens por resposta',
    'Isolar o tráfego pesado numa GPU separada',
    'Limitar por tokens, não por pedidos',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Uma resposta longa segura o lote',
      body: [
        'Usuários do chat pedem respostas curtas, ~150 tokens. Um cliente corporativo gera relatórios de ~1.500 tokens, menos de um pedido por segundo. Pelo número de pedidos, ele é pequeno.',
        'Mas com lotes fixos, cada lote só termina quando a resposta mais longa termina. Todo lote que pega um relatório leva ~10 s, e os usuários do chat presos nele esperam junto. O p95 dos usuários normais vai para dezenas de segundos.',
      ],
      callout: { kind: 'alerta', text: 'Em serviços de modelos, pedidos por segundo é uma métrica enganosa. A carga real é tokens por segundo, e ela pode vir de poucos pedidos.' },
      scenario: { nodes: shared(), windowMs: 10_000 },
      watch: ['p95@normal', 'errorRate@normal', 'p95@pesado', 'tokenRate'],
      resources: ['gpu'],
      highlight: ['p', 'gpu'],
    },
    {
      kind: 'solucao',
      title: 'Um teto por resposta',
      body: [
        'O primeiro remédio é um limite de tokens por resposta (o `max_tokens` das APIs de modelos). Baixe o máximo: perto de 300 tokens, os lotes voltam a terminar em ~2 s e o p95 dos usuários normais cai para ~3 s.',
        'O preço é do produto: o relatório sai cortado. Limites por resposta protegem a fila, mas quem precisa de respostas longas precisa de outro caminho.',
      ],
      callout: { kind: 'dica', text: 'Para respostas longas de verdade, o melhor é gerar em segundo plano (fila e workers) e avisar quando ficar pronto, em vez de prender uma conexão por minutos.' },
      scenario: { nodes: shared(), windowMs: 10_000 },
      watch: ['p95@normal', 'p95@pesado', 'errorRate@normal', 'tokenRate'],
      controls: [capSlider],
      resources: ['gpu'],
      highlight: ['gpu'],
    },
    {
      kind: 'tecnica',
      title: 'Uma GPU para os longos',
      body: [
        'Outra saída é separar: as respostas longas vão para uma GPU só delas. É o [[bulkhead]] aplicado a modelos: o relatório lento não divide lote com o chat.',
        'Aumente os relatórios por segundo. A GPU dos longos sofre, mas os usuários do chat nem percebem. O custo é uma GPU a mais, que pode ficar ociosa boa parte do tempo.',
      ],
      callout: { kind: 'ideia', text: 'Batching contínuo reduz muito esse problema, mas não elimina: respostas longas ocupam lugar no lote por mais tempo e disputam a memória da GPU.' },
      scenario: { nodes: split(), windowMs: 10_000 },
      watch: ['p95@normal', 'p95@pesado', 'errorRate@pesado', 'cost'],
      controls: [{ type: 'slider', node: 'p', param: 'rps', label: 'Relatórios por segundo', min: 0.2, max: 1.5, step: 0.1, unit: '/s' }],
      resources: ['gpu', 'gpu-longo'],
      highlight: ['gpu-longo'],
    },
    {
      kind: 'desafio',
      title: 'Proteja o chat',
      body: [
        'De volta à GPU compartilhada, sem orçamento para outra. O cliente de relatórios dobrou: 1,2 por segundo.',
        'Use o teto de tokens por resposta e o limite de tokens por cliente para que os usuários do chat respondam rápido, sem cortar tanto que a GPU fique gerando quase nada.',
      ],
      callout: { kind: 'dica', text: 'Um limite por pedidos deixaria passar o cliente de relatórios: são poucos pedidos. Quem pesa são os tokens.' },
      scenario: { nodes: shared({}, {}, 1.2), windowMs: 10_000 },
      watch: ['p95@normal', 'errorRate@normal', 'tokenRate', 'errorRate@pesado'],
      controls: [
        capSlider,
        { type: 'toggle', node: 'rl', param: 'enabled', label: 'Limite de tokens por cliente' },
        { type: 'slider', node: 'rl', param: 'perClientTokens', label: 'Tokens por segundo por cliente', min: 100, max: 2000, step: 50 },
      ],
      challenge: {
        goal: 'Usuários do chat: p95 abaixo de 4 s e erros abaixo de 1%, com a GPU gerando pelo menos 300 tokens por segundo.',
        conditions: [
          { label: 'p95 (chat) < 4 s', test: (s) => (s.byGroup.normal?.p95 ?? Infinity) < 4000 },
          { label: 'erros (chat) < 1%', test: (s) => (s.byGroup.normal?.errorRate ?? 100) < 1 },
          { label: '≥ 300 tokens/s', test: (s) => (s.tokenRate ?? 0) >= 300 },
        ],
        holdMs: 6000,
        solution: [{ node: 'gpu', param: 'maxTokens', value: 200 }],
        wrong: [[], [{ node: 'gpu', param: 'maxTokens', value: 800 }]],
      },
      highlight: ['rl', 'gpu'],
    },
  ],
  quiz: [
    {
      q: 'Um cliente faz 1 pedido por segundo; outro, 20. Qual pesa mais na GPU?',
      options: ['O de 20 pedidos, sempre', 'Depende dos tokens: 1 pedido de 5.000 tokens pesa mais que 20 de 100', 'O de 1 pedido, sempre', 'Os dois pesam igual'],
      answer: 1,
      why: 'O custo de geração é por token. Contar pedidos esconde clientes com poucas respostas muito longas.',
    },
    {
      q: 'Por que, com lote fixo, uma resposta longa atrasa as curtas?',
      options: [
        'Porque a GPU processa os tokens em ordem alfabética',
        'Porque o lote inteiro só termina quando a resposta mais longa termina',
        'Porque respostas longas usam outra GPU',
        'Porque o cache fica cheio',
      ],
      answer: 1,
      why: 'Todos os pedidos do lote saem juntos. Batching contínuo deixa cada um sair ao terminar.',
    },
    {
      q: 'Qual é o custo de baixar o máximo de tokens por resposta?',
      options: ['Nenhum', 'Respostas cortadas para quem precisava de respostas longas', 'Mais latência para todos', 'Mais memória na GPU'],
      answer: 1,
      why: 'O teto protege a fila, mas corta o produto. Quem precisa de respostas longas deve ir para outro caminho (fila, outra GPU).',
    },
  ],
};
