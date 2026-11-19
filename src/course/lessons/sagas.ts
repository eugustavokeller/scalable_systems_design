import { COL, server, spread, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/**
 * Sagas (roteiro 3, item 3): um pedido passa por três serviços, cada um com o próprio banco.
 * Não há transação entre eles: se o pagamento é recusado depois do estoque reservado, alguém
 * precisa desfazer a reserva.
 */
const STEPS = ['estoque', 'pagamento', 'entrega'];
const YS = spread(3, 150);

function shop(orch: NodeParams = {}, fail: Partial<Record<'estoque' | 'pagamento' | 'entrega', number>> = {}): NodeSpec[] {
  const failDefault = { estoque: 0.02, pagamento: 0.1, entrega: 0 };
  return [
    users('users', { target: 'checkout', rps: 50 }, { label: 'Compradores' }),
    server('checkout', { concurrency: 64, serviceMs: 5, pipeline: STEPS, compensate: false, queueLimit: 200, ...orch }, { label: 'Checkout (orquestrador)' }),
    ...STEPS.map((id, i) =>
      server(
        id,
        { concurrency: 16, serviceMs: 20, failRatio: fail[id as keyof typeof fail] ?? failDefault[id as keyof typeof failDefault] },
        { label: `Serviço de ${id}`, x: COL.data, y: YS[i] },
      ),
    ),
  ];
}

const compToggle = { type: 'toggle' as const, node: 'checkout', param: 'compensate' as const, label: 'Compensar etapas quando uma falha' };
const ORDERS = [
  { value: 'estoque,pagamento,entrega', label: 'Estoque → pagamento → entrega' },
  { value: 'pagamento,estoque,entrega', label: 'Pagamento → estoque → entrega' },
];

const estoqueCai: ScriptEvent[] = [
  { at: 4000, label: 'Serviço de estoque cai', run: (sim) => sim.setDown('estoque', true) },
  { at: 9000, label: 'Serviço de estoque volta', run: (sim) => sim.setDown('estoque', false) },
];

export const lesson: Lesson = {
  slug: 'sagas',
  chapter: 'comunicacao',
  title: 'Sagas: transações entre serviços',
  summary: 'Quando um pedido passa por vários serviços, não existe um "desfazer tudo" automático. Sagas desfazem etapa por etapa, e a ordem das etapas decide quanto trabalho vai para o lixo.',
  minutes: 13,
  level: 'avançado',
  goals: [
    'Por que não há transação entre serviços com bancos separados',
    'Saga: cada etapa tem uma compensação',
    'Compensações também falham',
    'Ordenar as etapas para compensar menos',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Três serviços, nenhuma transação',
      body: [
        'O checkout reserva o estoque, cobra o cartão e agenda a entrega. Cada serviço tem o próprio banco: não existe um BEGIN e COMMIT que valha para os três.',
        'Um em cada dez cartões é recusado. Quando isso acontece **depois** da reserva, o item fica reservado para um pedido que nunca vai sair: estoque fantasma. Olhe **Pedidos inconsistentes**: ~10% dos pedidos deixam sujeira em outro serviço.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Existe o two-phase commit (2PC), que trava os três bancos até todos concordarem. Ele funciona, mas segura locks durante a rede e para tudo se o coordenador cair. Entre serviços, raramente compensa.',
      },
      scenario: { nodes: shop() },
      watch: ['inconsistentRate', 'errorRate', 'p95', 'throughput'],
      highlight: ['pagamento'],
    },
    {
      kind: 'solucao',
      title: 'Cada etapa sabe se desfazer',
      body: [
        'Uma [[saga]] é uma sequência de etapas em que cada uma tem uma **compensação**: liberar a reserva, estornar o pagamento, cancelar a entrega. Se a etapa 2 falha, o orquestrador chama a compensação da etapa 1.',
        'Ligue as compensações. Os pedidos inconsistentes vão a zero; os erros continuam (o cartão foi recusado de verdade), mas agora o sistema volta a um estado coerente. Repare em **Compensações/s**: é trabalho feito e desfeito.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Compensar não é voltar no tempo. Entre a reserva e a liberação, outro cliente pode ter visto o item como esgotado. Sagas dão consistência eventual, não isolamento.',
      },
      scenario: { nodes: shop() },
      watch: ['inconsistentRate', 'compensationRate', 'errorRate', 'p95'],
      controls: [compToggle],
      highlight: ['checkout'],
    },
    {
      kind: 'problema',
      title: 'A compensação também falha',
      body: [
        'Aos 4 s, o serviço de estoque cai por 5 segundos. Os pedidos com cartão recusado precisam liberar a reserva, mas o estoque não responde: a compensação falha e o pedido fica inconsistente mesmo com a saga ligada.',
        'Por isso, compensações de verdade vão para uma fila e são repetidas até dar certo, e precisam de [[idempotência]]: liberar a mesma reserva duas vezes não pode devolver dois itens.',
      ],
      callout: { kind: 'dica', text: 'Guarde o estado de cada saga (em que etapa está, o que já foi desfeito). Se o orquestrador cair, outro precisa conseguir continuar de onde ele parou.' },
      scenario: { nodes: shop({ compensate: true }) },
      script: estoqueCai,
      watch: ['inconsistentRate', 'errorRate', 'compensationRate', 'p95'],
      controls: [{ type: 'down', node: 'estoque', label: 'Serviço de estoque' }],
      highlight: ['estoque'],
    },
    {
      kind: 'desafio',
      title: 'Compensar menos',
      body: [
        'O cartão é recusado em 10% dos pedidos; o estoque falta em 2%. Hoje o checkout reserva o estoque primeiro e só depois cobra, então quase todo cartão recusado gera uma compensação.',
        'Deixe os pedidos consistentes e reduza o trabalho jogado fora.',
      ],
      callout: { kind: 'dica', text: 'Coloque primeiro a etapa que mais falha e é mais barata de falhar: se ela recusar, não há nada para desfazer.' },
      // janela de 10 s: com ~1 inconsistência por segundo, uma janela curta pode ficar vazia por acaso
      scenario: { nodes: shop(), windowMs: 10_000 },
      watch: ['inconsistentRate', 'compensationRate', 'errorRate', 'p95'],
      controls: [compToggle, { type: 'select', node: 'checkout', param: 'sagaOrder', label: 'Ordem das etapas', options: ORDERS }],
      challenge: {
        goal: 'Nenhum pedido inconsistente e menos de 2 compensações por segundo.',
        conditions: [
          { label: 'inconsistentes = 0%', test: (s) => s.inconsistentRate === 0 },
          { label: 'compensações < 2/s', test: (s) => s.compensationRate != null && s.compensationRate < 2 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'checkout', param: 'compensate', value: true },
          { node: 'checkout', param: 'sagaOrder', value: 'pagamento,estoque,entrega' },
        ],
        wrong: [
          [],
          [{ node: 'checkout', param: 'compensate', value: true }],
          [{ node: 'checkout', param: 'sagaOrder', value: 'pagamento,estoque,entrega' }],
        ],
      },
      highlight: ['checkout'],
    },
  ],
  quiz: [
    {
      q: 'Por que não dá para usar uma transação de banco comum num pedido que passa por três serviços?',
      options: [
        'Porque transações são lentas',
        'Porque cada serviço tem o próprio banco, e uma transação vale dentro de um banco só',
        'Porque serviços não usam SQL',
        'Porque o load balancer não deixa',
      ],
      answer: 1,
      why: 'BEGIN/COMMIT valem num banco. Entre bancos, a alternativa é 2PC (caro e frágil) ou uma saga com compensações.',
    },
    {
      q: 'O que é uma compensação numa saga?',
      options: ['Um retry da etapa que falhou', 'Uma ação que desfaz o efeito de uma etapa que já deu certo', 'Um desconto para o cliente', 'Um lock no banco'],
      answer: 1,
      why: 'Liberar a reserva, estornar o pagamento: cada etapa tem a sua forma de ser desfeita.',
    },
    {
      q: 'O pagamento falha em 10% dos pedidos e o estoque em 2%. Qual ordem gera menos compensações?',
      options: ['Estoque antes do pagamento', 'Pagamento antes do estoque', 'Tanto faz', 'Os dois em paralelo'],
      answer: 1,
      why: 'Com o pagamento primeiro, a falha mais comum acontece antes de qualquer etapa aplicada, e não há nada a desfazer.',
    },
  ],
};
