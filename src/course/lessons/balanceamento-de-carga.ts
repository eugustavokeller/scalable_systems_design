import { lb, pool, users } from '../builders';
import type { Lesson } from '../types';

const STRATEGIES = [
  { value: 'round-robin', label: 'Round robin' },
  { value: 'least-conn', label: 'Menos conexões' },
  { value: 'p2c', label: 'Duas escolhas aleatórias' },
  { value: 'random', label: 'Aleatório' },
];

const weakC = { c: { label: 'Servidor C (antigo)', params: { concurrency: 2, serviceMs: 70 } } };

export const lesson: Lesson = {
  slug: 'balanceamento-de-carga',
  chapter: 'escala',
  title: 'Balanceamento de carga',
  summary: 'Uma porta de entrada para muitos servidores, e as regras que decidem quem atende cada pedido.',
  minutes: 12,
  level: 'iniciante',
  goals: [
    'Por que mais servidores não ajudam sem um balanceador',
    'Round robin vs. menos conexões, e quando cada um falha',
    'Health checks para contornar servidores mortos',
    'Por que o próprio balanceador precisa ser redundante',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Três servidores, um endereço',
      body: [
        'Compramos mais dois servidores, mas o DNS só aponta para o **Servidor A**. Todo o tráfego cai nele enquanto B e C ficam parados, e você paga pelos três.',
        'Aumente a carga e veja o A saturar: a fila cresce, a latência dispara e os pedidos começam a falhar.',
      ],
      callout: { kind: 'alerta', text: 'Capacidade que o tráfego não alcança é só custo.' },
      scenario: { nodes: [users('users', { target: 'a', rps: 130 }), ...pool(3)] },
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 20, max: 250, step: 10, unit: '/s' }],
      highlight: ['a'],
    },
    {
      kind: 'solucao',
      title: 'Um load balancer na frente',
      body: [
        'O [[load balancer]] vira o único endereço público. O cliente fala só com ele, e ele repassa cada pedido para um servidor do **pool** e devolve a resposta.',
        'A mesma carga, agora dividida por três. Os servidores podem entrar e sair do pool sem que o cliente perceba.',
      ],
      callout: { kind: 'ideia', text: 'O balanceador desacopla “quantos servidores existem” de “qual endereço o cliente conhece”.' },
      scenario: { nodes: [users('users', { target: 'lb', rps: 130 }), lb('lb', { targets: ['a', 'b', 'c'] }), ...pool(3)] },
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 20, max: 400, step: 10, unit: '/s' }],
      highlight: ['lb'],
    },
    {
      kind: 'tecnica',
      title: 'Round robin: cada um na sua vez',
      body: [
        'A regra mais simples é o [[round robin]]: A, B, C, A, B, C… Em câmera lenta dá pra seguir cada pedido.',
        'É barato e justo **se** os servidores forem iguais e os pedidos custarem mais ou menos o mesmo. Guarde esse “se”.',
      ],
      callout: { kind: 'dica', text: 'Round robin **ponderado** dá fatias maiores a máquinas maiores (ex.: 2 : 1 : 1).' },
      scenario: {
        nodes: [users('users', { target: 'lb', rps: 6 }), lb('lb', { targets: ['a', 'b', 'c'] }), ...pool(3)],
      },
      speed: 0.12,
      warmupMs: 0,
      watch: ['p50', 'throughput'],
      controls: [{ type: 'select', node: 'lb', param: 'strategy', label: 'Estratégia', options: STRATEGIES }],
    },
    {
      kind: 'problema',
      title: 'Quando os servidores não são iguais',
      body: [
        'O Servidor C é uma máquina antiga: metade dos núcleos e quase o dobro do tempo por pedido. O round robin não sabe disso e continua mandando um terço do tráfego para ele.',
        'C satura e acumula fila, enquanto A e B ainda têm folga. O **p95** é definido pelo pior servidor, não pela média.',
      ],
      callout: { kind: 'alerta', text: 'Round robin conta pedidos, não trabalho. Ele não sabe o quão ocupado cada servidor está.' },
      scenario: {
        nodes: [users('users', { target: 'lb', rps: 150 }), lb('lb', { targets: ['a', 'b', 'c'] }), ...pool(3, {}, weakC)],
      },
      watch: ['p95', 'p99', 'errorRate', 'throughput'],
      highlight: ['c'],
      resources: ['c'],
    },
    {
      kind: 'desafio',
      title: 'Adapte-se à carga real',
      body: [
        'Com [[menos conexões]], o balanceador conta quantos pedidos estão abertos em cada servidor e manda o próximo para o menos ocupado. Um servidor lento segura conexões por mais tempo, então recebe menos trabalho novo **automaticamente**.',
        '“Duas escolhas aleatórias” (power of two choices) sorteia dois servidores e usa o menos ocupado. Funciona quase tão bem quanto e escala para milhares de backends.',
      ],
      scenario: {
        nodes: [users('users', { target: 'lb', rps: 150 }), lb('lb', { targets: ['a', 'b', 'c'] }), ...pool(3, {}, weakC)],
      },
      watch: ['p95', 'errorRate', 'throughput'],
      controls: [{ type: 'select', node: 'lb', param: 'strategy', label: 'Estratégia', options: STRATEGIES }],
      challenge: {
        goal: 'Deixe o p95 abaixo de 200 ms sem erros, sem trocar o hardware.',
        conditions: [
          { label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
        ],
        holdMs: 4000,
        solution: [{ node: 'lb', param: 'strategy', value: 'least-conn' }],
      },
    },
    {
      kind: 'experimento',
      title: 'Health checks contornam falhas',
      body: [
        'O Servidor C caiu. Sem [[health check]], o balanceador continua mandando um terço dos pedidos para uma máquina morta, e um terço dos usuários vê erro.',
        'Ligue os health checks: a cada poucos segundos o balanceador faz um `GET /health` em cada servidor e tira do pool quem falha seguidas vezes. Depois, derrube e religue servidores à vontade.',
      ],
      callout: { kind: 'ideia', text: 'Health checks + capacidade de sobra = nenhum servidor sozinho é ponto único de falha.' },
      scenario: {
        nodes: [
          users('users', { target: 'lb', rps: 120 }),
          lb('lb', { targets: ['a', 'b', 'c'], strategy: 'least-conn' }),
          ...pool(3, {}, { c: { down: true } }),
        ],
      },
      watch: ['errorRate', 'p95', 'throughput'],
      controls: [
        { type: 'toggle', node: 'lb', param: 'healthChecks', label: 'Health checks' },
        { type: 'down', node: 'a', label: 'Servidor A' },
        { type: 'down', node: 'b', label: 'Servidor B' },
        { type: 'down', node: 'c', label: 'Servidor C' },
      ],
      challenge: {
        goal: 'Zere os erros com o Servidor C ainda fora do ar.',
        conditions: [{ label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 }],
        holdMs: 3000,
        solution: [{ node: 'lb', param: 'healthChecks', value: true }],
      },
    },
    {
      kind: 'problema',
      title: 'Quem balanceia o balanceador?',
      body: [
        'Tiramos um ponto único de falha e criamos outro: agora **todo** pedido passa pelo balanceador. Derrube-o: os servidores continuam saudáveis, mas ninguém chega neles.',
        'Na prática, rodam-se dois balanceadores (ativo e reserva) que compartilham um IP virtual e trocam heartbeats. Ou se usa um balanceador gerenciado (AWS ALB, Google Cloud LB), que já é redundante entre zonas.',
      ],
      callout: { kind: 'alerta', text: 'Tudo de que todo pedido depende precisa ser redundante.' },
      scenario: {
        nodes: [
          users('users', { target: 'lb', rps: 120 }),
          lb('lb', { targets: ['a', 'b', 'c'], strategy: 'least-conn', healthChecks: true }),
          ...pool(3),
        ],
      },
      watch: ['errorRate', 'throughput'],
      controls: [{ type: 'down', node: 'lb', label: 'Load balancer' }],
      highlight: ['lb'],
    },
  ],
  quiz: [
    {
      q: 'Seus servidores têm hardware diferente e os pedidos variam muito de custo. Qual estratégia tende a dar o menor p95?',
      options: ['Round robin', 'Menos conexões', 'Hash do IP do cliente', 'Aleatório'],
      answer: 1,
      why: 'Menos conexões reage ao estado real: um servidor lento ou ocupado segura conexões e por isso recebe menos trabalho novo.',
    },
    {
      q: 'Um servidor morreu e 1/3 dos usuários vê erro, embora existam outros dois saudáveis. O que está faltando?',
      options: ['Mais servidores', 'Um cache', 'Health checks no balanceador', 'Round robin ponderado'],
      answer: 2,
      why: 'Sem health checks o balanceador não sabe que o servidor morreu e continua mandando a fatia dele para lá.',
    },
    {
      q: 'Por que colocar um único load balancer na frente não resolve a disponibilidade sozinho?',
      options: [
        'Porque ele adiciona latência demais',
        'Porque ele vira um ponto único de falha',
        'Porque ele não suporta HTTPS',
        'Porque round robin é injusto',
      ],
      answer: 1,
      why: 'Todo pedido passa por ele. Se cair, o sistema inteiro cai, por isso se usa um par ativo/reserva ou um LB gerenciado.',
    },
  ],
};
