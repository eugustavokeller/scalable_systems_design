import { COL, db, lb, pool, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Requisitos e estimativa (roteiro 5): um dia comprimido (`dayMs`), da madrugada ao pico. Cada
 * servidor faz ~100 pedidos/s. A janela das métricas cobre o dia inteiro, então sempre pega o pico.
 */
const DAY = 30_000;
const frota = (servers: number, client: NodeParams = {}): Scenario => ({
  windowMs: DAY,
  nodes: [
    users('users', { target: 'lb', rps: 0, rpsPeak: 460, dayMs: DAY, ...client }),
    lb('lb', { targets: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], strategy: 'least-conn', activeTargets: servers }),
    ...pool(8, { concurrency: 4, serviceMs: 40, queueLimit: 40 }),
  ],
});

/** Uma requisição passa por três camadas; cada uma gasta parte do orçamento de latência. */
const camadas = (banco: NodeParams = {}): Scenario => ({
  nodes: [
    users('users', { target: 'gw', rps: 80 }),
    server('gw', { concurrency: 64, serviceMs: 10, downstream: 'app' }, { label: 'Gateway', x: 290 }),
    server('app', { concurrency: 32, serviceMs: 30, downstream: 'db' }, { label: 'App' }),
    db('db', { concurrency: 32, serviceMs: 5, rows: 200_000, indexed: false, ...banco }, { label: 'Banco', x: COL.data }),
  ],
});

const serversSlider = { type: 'slider' as const, node: 'lb', param: 'activeTargets' as const, label: 'Servidores ligados', min: 1, max: 8, step: 1 };

export const lesson: Lesson = {
  slug: 'requisitos',
  chapter: 'fundamentos',
  title: 'Requisitos e estimativa',
  summary: 'Antes do desenho, os números: o que o sistema faz, quão rápido e disponível precisa ser, quanto tráfego chega no pico e como transformar isso em máquinas e em um orçamento de latência.',
  minutes: 12,
  level: 'iniciante',
  goals: [
    'Separar requisitos funcionais e não funcionais',
    'Ir de usuários por dia a pedidos por segundo',
    'Dimensionar pelo pico, não pela média',
    'Dividir um orçamento de latência entre as camadas',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Dimensionado para a média',
      body: [
        'Todo projeto começa com duas listas. Os **requisitos funcionais** dizem o que o sistema faz: criar conta, postar, buscar. Os **não funcionais** dizem como: responder em menos de 250 ms, ficar no ar 99,9% do tempo, aguentar o pico de sexta à noite. São os não funcionais que decidem a arquitetura.',
        'Este serviço tem 1 milhão de usuários ativos por dia, cada um fazendo ~20 pedidos: 20 milhões ÷ 86.400 s ≈ 230 pedidos por segundo em média. Alguém dividiu por 100 (o que um servidor aguenta) e ligou 3 servidores. O simulador comprime um dia em 30 s: veja a madrugada tranquila e o pico da noite, com o dobro da média, derrubando tudo.',
      ],
      callout: {
        kind: 'dica',
        text: 'Atalho para as contas: um dia tem ~86.400 s, quase 100 mil. 1 milhão de eventos por dia ≈ 12 por segundo. Depois, multiplique pelo fator de pico do seu produto.',
      },
      scenario: frota(3),
      warmupMs: DAY,
      watch: ['errorRate', 'p95', 'throughput', 'cost'],
      highlight: ['lb'],
    },
    {
      kind: 'solucao',
      title: 'Pelo pico, com folga',
      body: [
        'A conta certa usa o pico: 2 × 230 ≈ 460 pedidos por segundo. Com 100 por servidor, seriam 4,6 servidores. Com 5, cada um passa de 90% de ocupação no pico, e a fila (lei de Little) estica o p95. Um alvo comum é 60 a 75% no pico.',
        'Mexa nos servidores ligados e procure o menor número sem erros e com p95 baixo no dia inteiro. Repare que a métrica olha os últimos 30 s, ou seja, um dia completo: não adianta passar só na madrugada.',
      ],
      callout: { kind: 'ideia', text: 'Autoscaling tira o custo da madrugada, mas o pico ainda precisa caber em alguém. E sobe com atraso: ele segue a curva, não a antecipa.' },
      scenario: frota(3),
      warmupMs: DAY,
      watch: ['errorRate', 'p95', 'throughput', 'cost'],
      controls: [serversSlider],
      highlight: ['lb'],
    },
    {
      kind: 'tecnica',
      title: 'Orçamento de latência',
      body: [
        'O requisito "p95 abaixo de 250 ms" vale para a requisição inteira, e ela passa por várias camadas. Divida o orçamento antes de construir: gateway ~10 ms, app ~40 ms, banco o resto, com margem para a rede. Quando uma camada estoura a parte dela, você sabe onde olhar.',
        'Aqui o banco varre 200 mil linhas em cada consulta e sozinho gasta ~400 ms. Ligue o índice: o banco cai para poucos milissegundos e o p95 total volta para dentro do orçamento.',
      ],
      callout: {
        kind: 'dica',
        text: 'Estime também o armazenamento: 20 milhões de pedidos por dia × 1 KB de log = 20 GB/dia, ~7 TB por ano. Números assim decidem retenção, particionamento e custo antes da primeira linha de código.',
      },
      scenario: camadas(),
      watch: ['p95', 'p50', 'throughput', 'errorRate'],
      controls: [{ type: 'toggle', node: 'db', param: 'indexed', label: 'Índice na coluna consultada' }],
      highlight: ['db'],
    },
    {
      kind: 'experimento',
      title: 'Daqui a seis meses',
      body: [
        'O produto cresce 10% ao mês: em seis meses, o tráfego é 1,1⁶ ≈ 1,8 vez o de hoje. Um sistema dimensionado exatamente para hoje vai cair justamente quando o produto estiver dando certo.',
        'Com 6 servidores, aumente o pico para o de daqui a seis meses (~830/s) e veja onde quebra. Planejar capacidade é decidir com antecedência: comprar, autoescalar ou mudar a arquitetura.',
      ],
      callout: { kind: 'alerta', text: 'Sazonalidade também conta: Black Friday, final de campeonato, dia de pagamento. O pico do ano pode ser várias vezes o pico de um dia comum.' },
      scenario: frota(6),
      warmupMs: DAY,
      watch: ['errorRate', 'p95', 'throughput', 'cost'],
      controls: [{ type: 'slider', node: 'users', param: 'rpsPeak', label: 'Pico do dia', min: 200, max: 900, step: 10, unit: '/s' }, serversSlider],
      highlight: ['users'],
    },
    {
      kind: 'desafio',
      title: 'Do requisito ao número',
      body: [
        'Requisitos: 1 milhão de usuários por dia, ~20 pedidos cada, pico de 2× a média, p95 abaixo de 250 ms, menos de 1% de erros. A empresa aprovou até US$ 900 por mês para esta frota.',
        'Ligue o número certo de servidores: o suficiente para o pico, sem passar do orçamento.',
      ],
      callout: { kind: 'dica', text: 'Média ≈ 230/s, pico ≈ 460/s, ~100/s por servidor, e uma folga para a fila não crescer no pico.' },
      scenario: frota(3),
      warmupMs: DAY,
      watch: ['errorRate', 'p95', 'cost', 'throughput'],
      controls: [serversSlider],
      challenge: {
        goal: 'No dia inteiro: erros abaixo de 1%, p95 abaixo de 250 ms e custo de até US$ 900 por mês.',
        conditions: [
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 250 ms', test: (s) => s.p95 != null && s.p95 < 250 },
          { label: 'custo ≤ US$ 900', test: (s) => s.cost <= 900 },
        ],
        holdMs: 4000,
        solution: [{ node: 'lb', param: 'activeTargets', value: 6 }],
        wrong: [[], [{ node: 'lb', param: 'activeTargets', value: 4 }], [{ node: 'lb', param: 'activeTargets', value: 8 }]],
      },
      highlight: ['lb'],
    },
  ],
  quiz: [
    {
      q: 'Qual destes é um requisito não funcional?',
      options: ['O usuário pode editar o perfil', 'A busca responde em menos de 300 ms no p95', 'O app envia um e-mail de boas-vindas', 'O pedido tem endereço de entrega'],
      answer: 1,
      why: 'Funcionais dizem o que o sistema faz; não funcionais, com que qualidade: latência, disponibilidade, segurança, escala.',
    },
    {
      q: '10 milhões de usuários por dia fazem 5 pedidos cada. Qual a média de pedidos por segundo, aproximadamente?',
      options: ['~60', '~580', '~5.800', '~50.000'],
      answer: 1,
      why: '50 milhões ÷ 86.400 s ≈ 580 por segundo. O pico vai ser um múltiplo disso.',
    },
    {
      q: 'Por que não dimensionar os servidores exatamente para o pico, com 100% de ocupação?',
      options: [
        'Porque servidores a 100% gastam mais energia',
        'Porque perto de 100% a fila cresce sem limite e a latência explode; e o pico real oscila acima da estimativa',
        'Porque o load balancer não deixa',
        'Não há problema, é o mais econômico',
      ],
      answer: 1,
      why: 'A espera na fila cresce como 1 ÷ (1 − ocupação). Folga no pico é o que mantém a latência sob controle.',
    },
  ],
};
