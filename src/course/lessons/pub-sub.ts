import { COL, queue, server, spread, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/** Assinantes do evento "pedido pago": tempo por job e workers padrão. */
const SUBS = [
  { id: 'email', label: 'E-mail', ms: 300, workers: 4 },
  { id: 'estoque', label: 'Estoque', ms: 40, workers: 2 },
  { id: 'analytics', label: 'Analytics', ms: 600, workers: 6 },
  { id: 'fraude', label: 'Antifraude', ms: 200, workers: 4 },
] as const;
type SubId = (typeof SUBS)[number]['id'];
const YS4 = spread(4, 120);
const YS3 = spread(3, 150);

/** Checkout síncrono: chama os três serviços em paralelo e espera todos. */
function direct(analytics: NodeParams = {}, analyticsDown = false): NodeSpec[] {
  return [
    users('users', { target: 'chk', rps: 8 }, { label: 'Compradores' }),
    server('chk', { concurrency: 64, serviceMs: 10, fanout: ['email', 'estoque', 'analytics'] }, { label: 'Checkout' }),
    server('email', { concurrency: 8, serviceMs: 300 }, { label: 'E-mail', x: COL.data, y: YS3[0] }),
    server('estoque', { concurrency: 8, serviceMs: 40 }, { label: 'Estoque', x: COL.data, y: YS3[1] }),
    server(
      'analytics',
      { concurrency: 8, serviceMs: 600, stallRatio: 0.02, stallMs: 2000, ...analytics },
      { label: 'Analytics', x: COL.data, y: YS3[2], down: analyticsDown },
    ),
  ];
}

/** Checkout publica o evento: uma fila por assinante, cada uma com seus workers. */
function events(workers: Partial<Record<SubId, number>> = {}, subscribers = 3, analyticsDown = false): NodeSpec[] {
  return [
    users('users', { target: 'chk', rps: 8 }, { label: 'Compradores' }),
    server('chk', { concurrency: 64, serviceMs: 10, fanout: SUBS.map((s) => `q-${s.id}`), fanoutCount: subscribers }, { label: 'Checkout' }),
    ...SUBS.map((s, i) => queue(`q-${s.id}`, { worker: `w-${s.id}` }, { label: `Fila ${s.label.toLowerCase()}`, y: YS4[i] })),
    ...SUBS.map((s, i) =>
      worker(
        `w-${s.id}`,
        { concurrency: workers[s.id] ?? s.workers, serviceMs: s.ms },
        { label: s.label, x: COL.data, y: YS4[i], down: s.id === 'analytics' && analyticsDown },
      ),
    ),
  ];
}

const workersSlider = (id: SubId, label: string) => ({
  type: 'slider' as const,
  node: `w-${id}`,
  param: 'concurrency' as const,
  label: `Workers de ${label}`,
  min: 1,
  max: 10,
  step: 1,
});

export const lesson: Lesson = {
  slug: 'pub-sub',
  chapter: 'comunicacao',
  title: 'Publicar e assinar',
  summary: 'Quando um evento interessa a vários serviços: parar de chamar cada um, publicar o evento e deixar cada assinante seguir no próprio ritmo.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    'Por que chamar todos os interessados prende o checkout ao mais lento',
    'Publicar um evento numa fila por assinante',
    'Ler o atraso por assinante, não só o total',
    'Adicionar assinantes sem mexer em quem publica',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'O checkout chama todo mundo',
      body: [
        'Quando um pedido é pago, três serviços precisam saber: e-mail (manda o recibo), estoque (baixa os itens) e analytics (registra a venda). O checkout chama os três em paralelo e só responde ao comprador quando todos respondem.',
        'O analytics é lento e às vezes trava por 2 s. O p95 do checkout é o do analytics, e parte das compras estoura o timeout. Derrube o analytics: **nenhuma** compra conclui, por causa de um relatório que ninguém está olhando agora.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Quem chama N serviços e espera todos tem a latência do mais lento e a disponibilidade do produto de todas: 99,9% × 99,9% × 99,9% ≈ 99,7%.',
      },
      scenario: { nodes: direct() },
      watch: ['p95', 'errorRate', 'throughput', 'p99'],
      controls: [{ type: 'down', node: 'analytics', label: 'Analytics' }],
      highlight: ['analytics'],
    },
    {
      kind: 'solucao',
      title: 'Publicar o evento',
      body: [
        'O checkout para de chamar os serviços e **publica** o evento "pedido pago". Cada interessado é um [[assinante]] com a sua própria fila: o checkout só espera os enfileiramentos, que levam milissegundos.',
        'O p95 do checkout cai para dezenas de milissegundos. Derrube os workers de analytics: as compras continuam. Os eventos de analytics se acumulam na fila dele (olhe o nó no diagrama) e serão processados quando ele voltar.',
      ],
      callout: {
        kind: 'dica',
        text: 'O nome técnico é [[pub/sub]]: quem publica não sabe quem assina. Kafka, SNS + SQS e RabbitMQ com exchanges fazem isso com uma fila (ou partição) por grupo de consumidores.',
      },
      scenario: { nodes: events() },
      watch: ['p95', 'errorRate', 'backlog', 'jobLatency'],
      controls: [{ type: 'down', node: 'w-analytics', label: 'Workers de analytics' }],
      highlight: ['chk'],
    },
    {
      kind: 'experimento',
      title: 'O assinante que ficou para trás',
      body: [
        'O analytics agora tem só 3 workers, metade do que precisa: 8 eventos/s × 0,6 s ≈ 5 workers ocupados o tempo todo. A fila dele cresce sem parar e o atraso dele passa de 9 s.',
        'Olhe as outras filas no diagrama: e-mail e estoque seguem em dia. Isso é o desacoplamento funcionando, e também o seu risco: o **Tempo do job** global mistura todo mundo. Acompanhe o atraso de cada assinante, senão um deles fica horas para trás sem ninguém notar.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Em produção, o alerta mais útil de um assinante é o atraso (consumer lag): há quanto tempo está o evento mais antigo que ele ainda não processou.',
      },
      scenario: { nodes: events({ analytics: 3 }) },
      watch: ['backlog', 'jobLatency', 'p95', 'errorRate'],
      controls: [workersSlider('analytics', 'analytics')],
      highlight: ['q-analytics'],
    },
    {
      kind: 'tecnica',
      title: 'Um assinante novo',
      body: [
        'O time de risco quer analisar cada compra. Com chamadas diretas, isso seria mudar o checkout, testar e fazer deploy, e o checkout passaria a depender de mais um serviço.',
        'Com eventos, basta criar uma fila nova assinando o mesmo evento. Ative o quarto assinante: o checkout nem percebe, e a antifraude começa a receber tudo. O custo é operacional: cada assinante é mais uma fila para monitorar e mais um consumidor que precisa de [[idempotência]].',
      ],
      callout: {
        kind: 'ideia',
        text: 'Publicar eventos inverte a dependência: o checkout não conhece mais os interessados. Isso facilita crescer, mas torna mais difícil responder "o que acontece quando um pedido é pago?" lendo um só lugar.',
      },
      scenario: { nodes: events({}, 3) },
      watch: ['p95', 'backlog', 'jobLatency', 'errorRate'],
      controls: [{ type: 'slider', node: 'chk', param: 'fanoutCount', label: 'Assinantes do evento', min: 3, max: 4, step: 1 }],
      highlight: ['q-fraude'],
    },
    {
      kind: 'desafio',
      title: 'Todos em dia',
      body: [
        'Quatro assinantes, 8 compras por segundo. Dois deles estão subdimensionados e acumulando eventos. Ajuste os workers para que todas as filas fiquem em dia.',
      ],
      callout: { kind: 'dica', text: 'Workers necessários ≈ eventos por segundo × tempo de cada job, mais folga. Faça a conta para cada assinante.' },
      scenario: { nodes: events({ email: 1, analytics: 2 }, 4) },
      watch: ['backlog', 'jobLatency', 'p95', 'errorRate'],
      controls: [workersSlider('email', 'e-mail'), workersSlider('analytics', 'analytics'), workersSlider('fraude', 'antifraude')],
      challenge: {
        goal: 'Backlog total abaixo de 10 eventos e o p95 do tempo do job abaixo de 2 s em todas as filas.',
        conditions: [
          { label: 'backlog < 10', test: (s) => s.backlog != null && s.backlog < 10 },
          {
            label: 'cada fila em dia (< 2 s)',
            test: (s) => SUBS.every((x) => (s.nodes[`q-${x.id}`]?.jobP95 ?? Infinity) < 2000),
          },
        ],
        holdMs: 4000,
        solution: [
          { node: 'w-email', param: 'concurrency', value: 4 },
          { node: 'w-analytics', param: 'concurrency', value: 8 },
        ],
        wrong: [
          [],
          [{ node: 'w-email', param: 'concurrency', value: 4 }],
          [{ node: 'w-analytics', param: 'concurrency', value: 8 }],
        ],
      },
      highlight: ['q-email', 'q-analytics'],
    },
  ],
  quiz: [
    {
      q: 'O checkout chama e-mail, estoque e analytics e espera os três. O analytics cai. O que acontece?',
      options: ['Só os relatórios param', 'As compras falham, porque o checkout espera o analytics', 'O e-mail fica mais lento', 'Nada, o checkout ignora quem caiu'],
      answer: 1,
      why: 'Quem espera todos tem a disponibilidade do produto de todos. Um serviço secundário fora derruba o fluxo principal.',
    },
    {
      q: 'Com uma fila por assinante, o analytics fica para trás. O que acontece com o e-mail?',
      options: ['Fica para trás também', 'Segue em dia, porque tem a própria fila e os próprios workers', 'Para de receber eventos', 'Recebe os eventos do analytics'],
      answer: 1,
      why: 'Cada assinante consome no próprio ritmo. É por isso que o atraso precisa ser acompanhado por assinante.',
    },
    {
      q: 'Qual é o custo de adicionar assinantes a um evento?',
      options: [
        'O checkout fica mais lento a cada assinante',
        'Mais filas e consumidores para operar, e o fluxo completo fica espalhado em vários lugares',
        'Os eventos passam a ser entregues só uma vez',
        'Nenhum',
      ],
      answer: 1,
      why: 'Publicar é barato para quem publica. O custo vai para a operação (monitorar cada fila) e para o entendimento do sistema.',
    },
  ],
};
