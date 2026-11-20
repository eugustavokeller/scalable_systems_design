import { COL, queue, server, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Log particionado (roteiro 4): eventos de pedidos (criado, pago, enviado, cancelado) num broker
 * estilo Kafka. A chave é o id do pedido; ~60 pedidos ativos ao mesmo tempo.
 */
const log = (rps: number, q: NodeParams = {}, cons: NodeParams = {}, poison = 0): Scenario => ({
  windowMs: 6000,
  nodes: [
    users('app', { target: 'api', rps, keys: 60, zipf: 0.6, poisonRatio: poison }, { label: 'Eventos de pedidos' }),
    server('api', { concurrency: 32, serviceMs: 5, downstream: 'log' }, { label: 'API' }),
    queue('log', { worker: 'cons', partitions: 0, maxDeliveries: 0, ...q }, { label: 'Tópico "pedidos"' }),
    worker('cons', { concurrency: 8, serviceMs: 25, ...cons }, { label: 'Consumidores', x: COL.data }),
  ],
});

const partSlider = { type: 'slider' as const, node: 'log', param: 'partitions' as const, label: 'Partições (0 = fila comum)', min: 0, max: 16, step: 1 };
const dlqSlider = { type: 'slider' as const, node: 'log', param: 'maxDeliveries' as const, label: 'Tentativas antes da DLQ (0 = sem DLQ)', min: 0, max: 10, step: 1 };

export const lesson: Lesson = {
  slug: 'particoes',
  chapter: 'comunicacao',
  title: 'Partições, ordem e mensagens mortas',
  summary: 'Como um log particionado (estilo Kafka) garante ordem por chave, por que o paralelismo para no número de partições e o que fazer com a mensagem que nunca dá certo.',
  minutes: 14,
  level: 'avançado',
  goals: [
    'Por que vários consumidores embaralham a ordem',
    'Partição por chave: ordem dentro dela, paralelismo entre elas',
    'Consumidores além das partições ficam parados',
    'Mensagem envenenada e fila de mensagens mortas',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Cancelado antes de criado',
      body: [
        'Cada pedido gera uma sequência de eventos: criado, pago, enviado, às vezes cancelado. Eles entram numa fila comum, e 8 consumidores pegam o próximo livre. Cada evento leva ~25 ms para processar, às vezes bem mais.',
        'Dois eventos do mesmo pedido podem cair em consumidores diferentes ao mesmo tempo, e o segundo pode terminar antes do primeiro. Olhe **Fora de ordem**: uma parte dos eventos é aplicada depois de um mais novo do mesmo pedido. "Pago" depois de "cancelado" reabre um pedido que não existe mais.',
      ],
      callout: { kind: 'alerta', text: 'Uma fila com vários consumidores entrega em ordem, mas não processa em ordem. Ordem só vale enquanto existe um consumidor por vez para cada chave.' },
      scenario: log(60),
      watch: ['outOfOrderRate', 'backlog', 'jobLatency', 'throughput'],
      highlight: ['log', 'cons'],
    },
    {
      kind: 'solucao',
      title: 'Uma partição por chave',
      body: [
        'Um log particionado divide o tópico em N partes, e cada parte é uma [[partição]]. A chave da mensagem (o id do pedido) decide a partição por hash, e cada partição é lida por um consumidor de cada vez, em ordem. Todos os eventos de um pedido caem na mesma partição e saem na ordem em que entraram.',
        'Suba as partições para 8. Os eventos fora de ordem vão a zero. Pedidos diferentes continuam em paralelo, cada um na sua partição.',
      ],
      callout: { kind: 'dica', text: 'A garantia é só por chave. Entre pedidos diferentes não há ordem, e quase nunca é preciso: ordem global exigiria uma partição só, e um consumidor só.' },
      scenario: log(60),
      watch: ['outOfOrderRate', 'backlog', 'jobLatency', 'throughput'],
      controls: [partSlider],
      highlight: ['log'],
    },
    {
      kind: 'experimento',
      title: 'Consumidores parados',
      body: [
        'O tráfego dobrou: 120 eventos por segundo, ~3 consumidores ocupados em média, mas cada partição só anda um evento por vez. O tópico tem 3 partições e há 8 consumidores. Só 3 trabalham: cada partição tem um dono, e os outros 5 ficam esperando. A fila cresce.',
        'Suba as partições. Com 12, todos os consumidores têm o que fazer e a fila some. Repare no card do tópico, na **pior partição**: as chaves não se espalham por igual, e uma partição quente atrasa antes das outras.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Mudar o número de partições depois muda a partição de cada chave e quebra a ordem durante a troca. Por isso tópicos costumam nascer com mais partições do que precisam.',
      },
      scenario: log(120, { partitions: 3 }),
      watch: ['backlog', 'jobLatency', 'outOfOrderRate', 'throughput'],
      controls: [partSlider],
      highlight: ['log', 'cons'],
    },
    {
      kind: 'tecnica',
      title: 'A mensagem envenenada',
      body: [
        'Uma em cada 500 mensagens está malformada: o consumidor falha toda vez que tenta. Como a entrega é pelo menos uma vez, ela volta para a frente da partição e é tentada de novo, para sempre. Tudo o que está atrás dela, na mesma partição, para. Olhe a fila e o tempo do job crescerem.',
        'Defina um limite de tentativas: depois de 3 falhas, a mensagem vai para a [[dlq]] (fila de mensagens mortas) e a partição segue. Alguém (ou um alerta) olha a DLQ depois, com calma.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Pular a mensagem quebra a ordem daquele pedido: o próximo evento dele vai ser processado sem o anterior. A DLQ precisa de dono, e o consumidor precisa saber lidar com o buraco.',
      },
      scenario: log(60, { partitions: 8 }, {}, 0.002),
      watch: ['backlog', 'jobLatency', 'dlqRate', 'throughput'],
      controls: [dlqSlider],
      highlight: ['log'],
    },
    {
      kind: 'desafio',
      title: 'Um tópico de produção',
      body: [
        'Pico: 120 eventos por segundo, 8 consumidores, uma fila comum (sem partições) e uma mensagem envenenada a cada 500.',
        'Configure o tópico para que nenhum evento seja processado fora de ordem, a fila fique curta e cada evento seja processado em menos de 1 s.',
      ],
      callout: { kind: 'dica', text: 'Três problemas, dois controles: ordem e paralelismo vêm das partições; a mensagem envenenada, do limite de tentativas.' },
      scenario: log(120, {}, {}, 0.002),
      warmupMs: 8000,
      watch: ['outOfOrderRate', 'backlog', 'jobLatency', 'dlqRate'],
      controls: [partSlider, dlqSlider],
      challenge: {
        goal: 'Nenhum evento fora de ordem, menos de 50 mensagens na fila e tempo do job (p95) abaixo de 1 s.',
        conditions: [
          { label: 'fora de ordem = 0', test: (s) => s.outOfOrderRate === 0 },
          { label: 'fila < 50', test: (s) => (s.backlog ?? Infinity) < 50 },
          { label: 'tempo do job p95 < 1 s', test: (s) => s.jobLatency != null && s.jobLatency < 1000 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'log', param: 'partitions', value: 16 },
          { node: 'log', param: 'maxDeliveries', value: 3 },
        ],
        wrong: [
          [],
          [{ node: 'log', param: 'partitions', value: 16 }],
          [{ node: 'log', param: 'maxDeliveries', value: 3 }],
          [
            { node: 'log', param: 'partitions', value: 3 },
            { node: 'log', param: 'maxDeliveries', value: 3 },
          ],
        ],
      },
      highlight: ['log', 'cons'],
    },
  ],
  quiz: [
    {
      q: 'Um tópico tem 6 partições e o grupo de consumidores tem 10 instâncias. Quantas processam mensagens ao mesmo tempo?',
      options: ['10', '6', '16', 'Depende da carga'],
      answer: 1,
      why: 'Cada partição é lida por no máximo um consumidor do grupo. As 4 instâncias a mais ficam paradas, de reserva.',
    },
    {
      q: 'Qual garantia de ordem um log particionado dá?',
      options: [
        'Ordem global entre todas as mensagens do tópico',
        'Ordem entre as mensagens da mesma chave (mesma partição)',
        'Nenhuma ordem',
        'Ordem só quando há um consumidor',
      ],
      answer: 1,
      why: 'A chave escolhe a partição, e cada partição é processada em ordem por um consumidor de cada vez.',
    },
    {
      q: 'Por que uma mensagem que sempre falha é pior num log particionado do que numa fila comum?',
      options: [
        'Porque ela é apagada',
        'Porque ela volta para a frente da partição e bloqueia todas as mensagens atrás dela',
        'Porque ela vai para outra partição',
        'Não é pior',
      ],
      answer: 1,
      why: 'Para manter a ordem, a partição não pode pular a mensagem. Sem limite de tentativas, ela para tudo atrás dela.',
    },
  ],
};
