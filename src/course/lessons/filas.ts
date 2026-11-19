import { queue, server, users, worker } from '../builders';
import type { Lesson } from '../types';

/** API rápida que só enfileira; o trabalho pesado fica com os workers. */
const asyncFlow = (rps: number, w: { concurrency: number; serviceMs: number }, maxBacklog?: number) => [
  users('users', { target: 'api', rps }),
  server('api', { serviceMs: 15, downstream: 'q' }, { label: 'API' }),
  queue('q', { worker: 'w', ...(maxBacklog ? { maxBacklog } : {}) }),
  worker('w', w),
];

export const lesson: Lesson = {
  slug: 'filas',
  chapter: 'comunicacao',
  title: 'Filas e trabalho assíncrono',
  summary: 'Tirar o trabalho lento do caminho do usuário: responder agora, processar depois, e o que isso custa.',
  minutes: 14,
  level: 'intermediário',
  goals: [
    'Por que trabalho lento dentro da requisição derruba a API',
    'Responder rápido e deixar o trabalho para workers',
    'Ler o backlog: quando a fila só cresce, faltam workers',
    'Entrega pelo menos uma vez, idempotência e filas limitadas',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'O usuário esperando o e-mail sair',
      body: [
        'Ao finalizar uma compra, a API gera a nota fiscal em PDF e envia o e-mail de confirmação **antes** de responder. Isso leva quase um segundo por pedido, e cada pedido ocupa um dos 4 slots do servidor durante todo esse tempo.',
        'Com 8 compras por segundo o servidor só dá conta de umas 4. A fila interna enche, a espera passa do [[timeout]] do cliente e em poucos segundos praticamente toda compra falha. O servidor continua 100% ocupado, só que processando pedidos de clientes que já desistiram.',
        'Diminua o tempo do trabalho ou a carga e veja quanto falta para o sistema respirar.',
      ],
      callout: {
        kind: 'alerta',
        text: 'O usuário não precisa esperar o PDF ficar pronto. Ele precisa saber que o pedido foi aceito.',
      },
      scenario: {
        nodes: [
          users('users', { target: 'app', rps: 8 }),
          server('app', { serviceMs: 900 }, { label: 'Servidor (PDF + e-mail)' }),
        ],
      },
      watch: ['p95', 'errorRate', 'throughput'],
      controls: [
        { type: 'slider', node: 'users', param: 'rps', label: 'Compras por segundo', min: 1, max: 20, step: 1, unit: '/s' },
        { type: 'slider', node: 'app', param: 'serviceMs', label: 'Trabalho por pedido', min: 100, max: 1500, step: 50, unit: 'ms' },
      ],
      highlight: ['app'],
      resources: ['app'],
    },
    {
      kind: 'solucao',
      title: 'Responda agora, processe depois',
      body: [
        'A API passa a fazer só o essencial: valida, grava uma mensagem na [[fila de mensagens]] e responde **202 Aceito**. Um processo separado, o [[worker]], tira mensagens da fila e faz o trabalho pesado no ritmo dele.',
        'Repare nas duas latências: a da API (p95) cai para dezenas de milissegundos, e o **tempo do job** mede quanto o trabalho real demora do clique até ficar pronto. Elas agora são independentes.',
      ],
      callout: {
        kind: 'ideia',
        text: 'A fila desacopla quem produz de quem consome: um pode ficar mais lento, cair ou escalar sem o outro perceber na hora.',
      },
      scenario: { nodes: asyncFlow(8, { concurrency: 8, serviceMs: 700 }) },
      watch: ['p95', 'jobLatency', 'backlog', 'errorRate'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Compras por segundo', min: 1, max: 20, step: 1, unit: '/s' }],
      highlight: ['q', 'w'],
    },
    {
      kind: 'desafio',
      title: 'Workers que não dão conta',
      body: [
        'Agora só há 2 workers, cada um levando 700 ms por job: capacidade de uns 3 jobs por segundo para 8 chegando. A API continua rápida (ela só enfileira), mas o [[backlog]] cresce sem parar e o tempo do job explode.',
        'Esse é o modo de falha traiçoeiro das filas: nenhum erro aparece, nenhum alarme de latência da API dispara, e mesmo assim o e-mail chega uma hora depois. Monitore o backlog e o tempo do job, não só a API.',
      ],
      callout: { kind: 'dica', text: 'Regra de bolso: workers necessários ≈ chegada × tempo por job. Aqui, 8/s × 0,7 s ≈ 6, mais folga.' },
      scenario: { nodes: asyncFlow(8, { concurrency: 2, serviceMs: 700 }) },
      watch: ['backlog', 'jobLatency', 'p95', 'cost'],
      controls: [{ type: 'slider', node: 'w', param: 'concurrency', label: 'Workers', min: 1, max: 16, step: 1 }],
      challenge: {
        goal: 'Mantenha o backlog abaixo de 30 mensagens e o tempo do job abaixo de 3 s.',
        conditions: [
          { label: 'backlog < 30', test: (s) => s.backlog != null && s.backlog < 30 },
          { label: 'tempo do job < 3 s', test: (s) => s.jobLatency != null && s.jobLatency < 3000 },
        ],
        holdMs: 4000,
        solution: [{ node: 'w', param: 'concurrency', value: 10 }],
      },
      highlight: ['w'],
      resources: ['w'],
    },
    {
      kind: 'experimento',
      title: 'A fila como amortecedor de picos',
      body: [
        'Uma campanha dispara e, por 3 segundos, chegam 50 pedidos por segundo, contra uma capacidade de 20 nos workers. Num sistema síncrono, isso seria uma onda de timeouts.',
        'Com a fila, o excesso vira backlog: a API segue respondendo rápido, o tempo do job sobe durante o pico e o backlog é drenado logo depois. Você dimensiona os workers pela **média**, não pelo pico, desde que o pico seja curto.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Amortecer só funciona se o pico acaba. Uma carga permanentemente acima da capacidade é só um backlog crescendo devagar.',
      },
      scenario: { nodes: asyncFlow(5, { concurrency: 8, serviceMs: 400 }) },
      script: [
        { at: 2000, label: 'Pico: 50 pedidos/s', run: (sim) => sim.setParam('users', 'rps', 50) },
        { at: 5000, label: 'Fim do pico', run: (sim) => sim.setParam('users', 'rps', 5) },
      ],
      watch: ['backlog', 'jobLatency', 'p95', 'errorRate'],
      controls: [{ type: 'slider', node: 'w', param: 'concurrency', label: 'Workers', min: 1, max: 16, step: 1 }],
      highlight: ['q'],
    },
    {
      kind: 'experimento',
      title: 'Um worker morre no meio do job',
      body: [
        'Os workers caem por alguns segundos. Os jobs que estavam em execução não foram confirmados, então a fila os devolve e eles serão entregues de novo quando os workers voltarem. Nada se perde: o backlog só cresce enquanto ninguém consome.',
        'O preço dessa garantia, chamada [[at-least-once]], é que um job pode rodar **duas vezes**: o worker pode ter enviado o e-mail e morrido antes de confirmar. Por isso o processamento precisa de [[idempotência]], como uma chave por pedido que o worker consulta antes de agir.',
        'Derrube e religue os workers você mesmo e acompanhe o backlog.',
      ],
      callout: {
        kind: 'dica',
        text: '“Exatamente uma vez” de ponta a ponta quase sempre é, na prática, pelo menos uma vez mais um consumidor idempotente.',
      },
      scenario: { nodes: asyncFlow(6, { concurrency: 6, serviceMs: 500 }) },
      script: [
        { at: 2000, label: 'Workers caem', run: (sim) => sim.setDown('w', true) },
        { at: 5000, label: 'Workers voltam', run: (sim) => sim.setDown('w', false) },
      ],
      watch: ['backlog', 'jobLatency', 'errorRate', 'p95'],
      controls: [{ type: 'down', node: 'w', label: 'Workers' }],
      highlight: ['w'],
    },
    {
      kind: 'desafio',
      title: 'Fila sem limite é promessa vazia',
      body: [
        'Os produtores mandam 20 jobs por segundo, para workers que fazem 10. A fila aceita tudo (o limite padrão é 5000 mensagens), então a API responde “aceito” para jobs que só vão rodar daqui a vários minutos. Ninguém fica sabendo que o sistema está atrasado.',
        'Limitar o tamanho da fila é uma forma de [[backpressure]]: quando ela enche, a API recusa na hora (ex.: **503**, “tente mais tarde”), e o produtor pode desacelerar, guardar para depois ou avisar o usuário. Recusar cedo é mais honesto que aceitar e não cumprir.',
      ],
      callout: {
        kind: 'ideia',
        text: 'O tamanho máximo da fila é, na prática, o atraso máximo que você aceita: limite ≈ capacidade × atraso tolerável.',
      },
      scenario: { nodes: asyncFlow(20, { concurrency: 4, serviceMs: 400 }) },
      watch: ['jobLatency', 'backlog', 'errorRate', 'p95'],
      controls: [
        { type: 'slider', node: 'q', param: 'maxBacklog', label: 'Tamanho máximo da fila', min: 10, max: 5000, step: 10 },
      ],
      challenge: {
        goal: 'Sem mexer nos workers, garanta que nenhum job aceito espere mais de 5 s (p95), que o backlog fique abaixo de 60 e que a fila recuse o excesso (503) em vez de escondê-lo.',
        conditions: [
          { label: 'tempo do job < 5 s', test: (s) => s.jobLatency != null && s.jobLatency < 5000 },
          { label: 'backlog < 60', test: (s) => s.backlog != null && s.backlog < 60 },
          { label: 'recusa o excesso (503 > 5%)', test: (s) => s.errorRate > 5 },
        ],
        holdMs: 4000,
        solution: [{ node: 'q', param: 'maxBacklog', value: 20 }],
      },
      highlight: ['q'],
    },
  ],
  quiz: [
    {
      q: 'Depois de mover o envio de e-mails para uma fila, a latência da API caiu, mas clientes reclamam que a confirmação chega horas depois. Qual métrica mostra o problema?',
      options: ['p95 da API', 'Taxa de erros da API', 'Backlog e tempo do job', 'Custo mensal'],
      answer: 2,
      why: 'A API só enfileira, então continua rápida. Quando faltam workers, o atraso aparece no backlog crescente e no tempo do job.',
    },
    {
      q: 'Chegam 30 jobs/s e cada job leva 0,5 s num worker. Quantos workers, no mínimo, evitam que o backlog cresça para sempre?',
      options: ['5', '15', '30', '60'],
      answer: 1,
      why: 'Capacidade de um worker = 1 / 0,5 s = 2 jobs/s. Para 30 jobs/s são 15 workers, e na prática um pouco mais para ter folga.',
    },
    {
      q: 'Um worker enviou a cobrança ao gateway de pagamento e caiu antes de confirmar a mensagem. O que acontece numa fila at-least-once?',
      options: [
        'A mensagem se perde',
        'A mensagem volta para a fila e pode cobrar o cliente de novo, a menos que o worker seja idempotente',
        'A fila descobre que a cobrança já foi feita e descarta a mensagem',
        'O produtor recebe um erro e reenvia',
      ],
      answer: 1,
      why: 'A fila só sabe que não houve confirmação. Ela reentrega, e evitar o efeito duplicado é responsabilidade do consumidor (ex.: chave de idempotência).',
    },
    {
      q: 'Por que limitar o tamanho de uma fila em vez de deixá-la crescer à vontade?',
      options: [
        'Para economizar disco, o único motivo real',
        'Para que a fila processe mais rápido',
        'Para transformar sobrecarga em recusa imediata, em vez de aceitar trabalho que vai atrasar indefinidamente',
        'Para garantir entrega exatamente uma vez',
      ],
      answer: 2,
      why: 'Uma fila limitada aplica backpressure: o produtor descobre na hora que o sistema está cheio e pode reagir, em vez de receber uma promessa que não será cumprida a tempo.',
    },
  ],
};

