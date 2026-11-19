import { COL, server, spread, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/** Dez backends iguais: ~20 ms por pedido, mas 1 em cada 100 pega uma pausa de 500 ms (GC, disco). */
const BACKENDS = Array.from({ length: 10 }, (_, i) => `b${i + 1}`);
const YS = spread(10, 46);

function fanout(page: NodeParams, rps = 40): NodeSpec[] {
  return [
    users('users', { target: 'page', rps }),
    server('page', { concurrency: 128, serviceMs: 5, queueLimit: 200, fanout: BACKENDS, ...page }, { label: 'Página' }),
    ...BACKENDS.map((id, i) =>
      server(id, { concurrency: 8, serviceMs: 20, stallRatio: 0.01, stallMs: 500 }, { label: `Serviço ${i + 1}`, x: COL.data, y: YS[i] }),
    ),
  ];
}

const nSlider = { type: 'slider' as const, node: 'page', param: 'fanoutCount' as const, label: 'Serviços chamados por página', min: 1, max: 10, step: 1 };
const hedgeSlider = (min = 10) => ({
  type: 'slider' as const,
  node: 'page',
  param: 'hedgeMs' as const,
  label: 'Pedir reserva depois de',
  min,
  max: 300,
  step: 5,
  unit: 'ms',
});

export const lesson: Lesson = {
  slug: 'cauda-em-escala',
  chapter: 'fundamentos',
  title: 'A cauda em escala',
  summary: 'Quando uma página depende de muitos serviços, o raro de cada um vira o comum do usuário. E como um pedido de reserva corta essa cauda.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    'Por que uma pausa em 1% dos pedidos importa',
    'Fan-out: a chance de esperar o mais lento cresce com o número de chamadas',
    'Pedido de reserva (hedging): mandar de novo e usar a primeira resposta',
    'O custo do pedido de reserva cedo demais',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'O raro de cada um',
      body: [
        'Um serviço responde em ~20 ms, mas 1 pedido em cada 100 pega uma pausa de meio segundo (uma coleta de lixo, um disco lento). Com a página chamando só ele, o p95 fica perto de 90 ms. A pausa existe, mas mora além do p95.',
        'Agora a página precisa de **dez** serviços assim, chamados em paralelo, e só fica pronta quando o último responde. Suba o número de serviços e veja o p95 da página passar de 500 ms. Nenhum serviço piorou.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Com N chamadas, a chance de pegar pelo menos uma pausa é 1 − 0,99ᴺ: 10% com 10 serviços, 63% com 100. O p99 de cada peça vira o p50 do todo.',
      },
      scenario: { nodes: fanout({ fanoutCount: 1 }) },
      watch: ['p50', 'p95', 'p99', 'throughput'],
      controls: [nSlider],
      highlight: ['page'],
    },
    {
      kind: 'experimento',
      title: 'Esperar o último',
      body: [
        'Com dez serviços, a mediana da página mal mudou: a maioria das páginas não pega pausa nenhuma. Mas uma em cada dez pega, e por isso o p95 é praticamente o tempo da pausa.',
        'O p95 da página com dez serviços (~560 ms) é praticamente a pausa inteira. Melhorar a média dos serviços não ajuda: é a [[amplificação da cauda]], e o que importa passa a ser a cauda de cada peça.',
      ],
      callout: {
        kind: 'ideia',
        text: 'É por isso que times de plataforma medem p99 e p99,9 dos serviços internos: num sistema com fan-out, eles viram a latência típica de quem está em cima.',
      },
      scenario: { nodes: fanout({ fanoutCount: 10 }) },
      watch: ['p50', 'p95', 'p99', 'throughput'],
      controls: [nSlider],
      highlight: ['page'],
    },
    {
      kind: 'tecnica',
      title: 'Pedido de reserva',
      body: [
        'A pausa é por pedido, não por servidor: uma segunda cópia do mesmo pedido quase nunca pega pausa também. Então, se a resposta de um serviço não chegou num tempo razoável, a página manda **outra cópia** e usa a que voltar primeiro. É o [[pedido de reserva]] (hedged request).',
        'Ligue a reserva em 40 ms, um pouco acima do p95 normal de cada serviço. O p95 da página despenca de ~560 para ~110 ms, e só ~7% das chamadas precisam de cópia.',
      ],
      callout: {
        kind: 'dica',
        text: 'Dispare a reserva perto do p95 do serviço chamado: só os ~5% mais lentos ganham cópia, e a carga extra fica pequena.',
      },
      scenario: { nodes: fanout({ fanoutCount: 10, hedgeMs: 300 }) },
      watch: ['p95', 'p99', 'hedgeRate', 'p50'],
      controls: [hedgeSlider()],
      highlight: ['page'],
    },
    {
      kind: 'experimento',
      title: 'Reserva cedo demais',
      body: [
        'Mais tráfego agora: 160 páginas por segundo, os serviços a ~50% de uso. Ponha a reserva em 10 ms, antes até da resposta normal. Quase toda chamada ganha cópia, a carga nos serviços dobra, eles saturam, e agora **todas** as respostas ficam lentas: a mediana triplica.',
        'Volte para 80 ms: o p95 fica perto de 150 ms com ~1% de cópias. Com os serviços mais ocupados, o p95 deles subiu, e o ponto certo da reserva subiu junto. O pedido de reserva é um remédio para o raro; aplicado no comum, ele vira a doença.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Em produção, limite a reserva a um orçamento (ex.: no máximo 5% de chamadas extras) e cancele a cópia perdedora quando o serviço permitir.',
      },
      scenario: { nodes: fanout({ fanoutCount: 10, hedgeMs: 80 }, 160) },
      watch: ['p50', 'p95', 'hedgeRate', 'throughput'],
      controls: [hedgeSlider(5)],
      highlight: ['b1'],
    },
    {
      kind: 'desafio',
      title: 'Corte a cauda sem pagar caro',
      body: [
        '120 páginas por segundo, dez serviços por página. Escolha quando pedir a reserva.',
        'O p95 da página precisa ficar abaixo de 150 ms, e no máximo 10% das chamadas podem ganhar cópia.',
      ],
      callout: { kind: 'dica', text: 'Cedo demais estoura a carga extra; tarde demais não corta a pausa. O p95 normal de cada serviço é de ~35 ms.' },
      scenario: { nodes: fanout({ fanoutCount: 10, hedgeMs: 300 }, 120) },
      watch: ['p95', 'hedgeRate', 'p50', 'p99'],
      controls: [hedgeSlider(5)],
      challenge: {
        goal: 'p95 da página abaixo de 150 ms com no máximo 10% de pedidos de reserva.',
        conditions: [
          { label: 'p95 < 150 ms', test: (s) => s.p95 != null && s.p95 < 150 },
          { label: 'reservas ≤ 10%', test: (s) => s.hedgeRate != null && s.hedgeRate <= 0.1 },
        ],
        holdMs: 4000,
        solution: [{ node: 'page', param: 'hedgeMs', value: 50 }],
        wrong: [[], [{ node: 'page', param: 'hedgeMs', value: 10 }], [{ node: 'page', param: 'hedgeMs', value: 200 }]],
      },
      highlight: ['page'],
    },
  ],
  quiz: [
    {
      q: 'Cada serviço tem 1% de respostas lentas. Uma página chama 50 deles em paralelo. Aproximadamente que fração das páginas fica lenta?',
      options: ['1%', '5%', '~40%', '50%'],
      answer: 2,
      why: '1 − 0,99⁵⁰ ≈ 0,39. Basta um dos 50 ser lento para a página esperar.',
    },
    {
      q: 'Por que o pedido de reserva funciona contra pausas raras?',
      options: [
        'Porque a segunda cópia vai para um servidor mais rápido',
        'Porque a pausa é rara e independente: a cópia quase nunca pega pausa também',
        'Porque ele cancela a pausa do primeiro pedido',
        'Porque ele reduz a carga nos serviços',
      ],
      answer: 1,
      why: 'Se 1% dos pedidos pausa, a chance de as duas cópias pausarem é ~0,01%. A primeira resposta quase sempre é rápida.',
    },
    {
      q: 'Qual é o melhor momento para disparar o pedido de reserva?',
      options: ['Imediatamente, junto com o primeiro', 'Perto do p95 do serviço chamado', 'Só depois do timeout', 'Perto da média do serviço'],
      answer: 1,
      why: 'Perto do p95, só os ~5% mais lentos ganham cópia. Antes disso a carga extra cresce rápido; muito depois, a cauda já aconteceu.',
    },
  ],
};
