import { lb, pool, server, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeSpec, Slo } from '@/lib/sim/types';

/** Um pedido é bom se deu certo em até 300 ms. A janela de 60 s faz o papel dos "30 dias". */
const SLO_99: Slo = { latencyMs: 300, target: 0.99, budgetWindowMs: 60_000 };
const SLO_95: Slo = { latencyMs: 300, target: 0.95, budgetWindowMs: 60_000 };
/** Passo 1: limite mais justo, para a fila aparecer no SLI antes de aparecer nos erros. */
const SLO_FAST: Slo = { latencyMs: 200, target: 0.99, budgetWindowMs: 60_000 };

/** Quatro servidores atrás de um LB; o D é o que vai dar problema. */
const fleet = (strategy: 'round-robin' | 'least-conn' | 'random' | 'p2c' = 'round-robin'): NodeSpec[] => [
  users('users', { target: 'lb', rps: 80 }),
  lb('lb', { targets: ['a', 'b', 'c', 'd'], strategy }),
  ...pool(4, { concurrency: 4, serviceMs: 60 }),
];

/** Incidentes: o Servidor D fica lento (400 ms) por 8 s a cada 20 s. */
const incidents: ScriptEvent[] = Array.from({ length: 10 }, (_, i): ScriptEvent[] => [
  { at: 5000 + i * 20_000, label: 'Servidor D fica lento', run: (sim) => sim.setParam('d', 'serviceMs', 400) },
  { at: 13_000 + i * 20_000, label: 'Servidor D volta ao normal', run: (sim) => sim.setParam('d', 'serviceMs', 60) },
]).flat();

const STRATEGY = [
  { value: 'round-robin', label: 'Round robin' },
  { value: 'random', label: 'Aleatório' },
  { value: 'least-conn', label: 'Menos conexões' },
];

export const lesson: Lesson = {
  slug: 'slo',
  chapter: 'confiabilidade',
  title: 'SLOs e orçamento de erros',
  summary: 'Escolher o que medir, prometer um número e gastar o orçamento de erros com consciência: a régua que decide quando correr e quando parar para consertar.',
  minutes: 13,
  level: 'intermediário',
  goals: [
    'SLI: o que conta como um pedido bom',
    'SLO: a promessa, e o orçamento de erros que ela deixa',
    'Burn rate: a velocidade com que o orçamento acaba',
    'Usar o orçamento para decidir, não só para medir',
  ],
  steps: [
    {
      kind: 'problema',
      title: '99,9% de quê?',
      body: [
        'O painel diz 0% de erros e o suporte recebe reclamações de lentidão. "Sem erro" não é o que o usuário sente. Um [[SLI]] define o que é um pedido **bom** do ponto de vista dele: aqui, deu certo **e** respondeu em até 200 ms.',
        'Suba a carga. Com 125 pedidos/s, os bons caem para ~95%; com 135, para quase zero, e os erros **continuam em 0%**: a fila deixa os pedidos lentos, mas não os derruba. Para o usuário, um pedido de 2 s é quase tão ruim quanto um erro.',
      ],
      callout: { kind: 'dica', text: 'Bons SLIs medem o que o usuário vê: disponibilidade e latência na borda, não a CPU de um servidor interno.' },
      scenario: { nodes: [users('users', { target: 'a', rps: 80 }), server('a', { concurrency: 8, serviceMs: 60, queueLimit: 100 })], slo: SLO_FAST },
      watch: ['sloGood', 'errorRate', 'p95', 'throughput'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 40, max: 150, step: 5, unit: '/s' }],
      highlight: ['a'],
    },
    {
      kind: 'tecnica',
      title: 'O orçamento de erros',
      body: [
        'O [[SLO]] é a promessa: 99% dos pedidos bons na janela. O 1% que sobra é o [[orçamento de erros]]: a quantidade de pedidos ruins que você **pode** gastar, com deploys, experimentos ou incidentes, sem quebrar a promessa.',
        'A cada 20 s, o Servidor D fica lento por 8 s. Com round robin, um quarto dos pedidos cai nele. Veja o orçamento derreter: no primeiro incidente ele já fica negativo. A promessa foi quebrada, e o recado para o time é claro: parar de lançar coisa nova e consertar a confiabilidade.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Cada nove custa mais caro: 99% permite ~7 horas fora por mês; 99,9%, ~43 minutos; 99,99%, ~4 minutos. Prometa o que o usuário precisa, não o máximo possível.',
      },
      scenario: { nodes: fleet(), slo: SLO_99 },
      script: incidents,
      watch: ['budgetLeft', 'sloGood', 'burnRate', 'errorRate'],
      highlight: ['d'],
    },
    {
      kind: 'tecnica',
      title: 'Burn rate',
      body: [
        'O orçamento diz quanto sobra; o [[burn rate]] diz **com que velocidade** ele está acabando. Burn rate 1× gasta o orçamento exatamente no prazo da janela. 10× acaba com ele em um décimo do tempo.',
        'Ajuste o quanto o Servidor D fica lento. Com ~150 ms, o burn rate fica abaixo de 1×: dá para conviver e consertar na semana. Com 400 ms, ele passa de 5×: isso é para acordar alguém agora. A mesma métrica separa o incêndio do vazamento lento.',
      ],
      callout: {
        kind: 'dica',
        text: 'Alertas por burn rate costumam ter dois níveis: queima rápida (ex.: 14× em 1 h) chama alguém na hora; queima lenta (ex.: 1× por 3 dias) vira um chamado para o time.',
      },
      scenario: { nodes: fleet(), slo: SLO_95 },
      watch: ['burnRate', 'sloGood', 'budgetLeft', 'p95'],
      controls: [{ type: 'slider', node: 'd', param: 'serviceMs', label: 'Tempo do Servidor D', min: 60, max: 400, step: 10, unit: 'ms' }],
      highlight: ['d'],
    },
    {
      kind: 'desafio',
      title: 'Defenda o orçamento',
      body: [
        'SLO de 95% de pedidos bons. O Servidor D continua ficando lento por 8 s a cada 20 s, e o conserto definitivo dele vai demorar. Enquanto isso, mude como o balanceador distribui a carga para que o orçamento sobreviva aos incidentes.',
      ],
      callout: { kind: 'dica', text: 'Qual estratégia percebe que um servidor está demorando para devolver os pedidos? (Lição de balanceamento.)' },
      scenario: { nodes: fleet(), slo: SLO_95 },
      script: incidents,
      watch: ['budgetLeft', 'burnRate', 'sloGood', 'p95'],
      controls: [{ type: 'select', node: 'lb', param: 'strategy', label: 'Estratégia do balanceador', options: STRATEGY }],
      challenge: {
        goal: 'Depois do primeiro incidente: orçamento restante acima de 30% e burn rate abaixo de 2×.',
        conditions: [
          // aquecimento 3 s + incidente aos 5 s por 8 s: só vale depois dele
          { label: 'depois do primeiro incidente', test: (s) => s.t >= 3000 + 13_000 },
          { label: 'orçamento > 30%', test: (s) => s.budgetLeft != null && s.budgetLeft > 0.3 },
          { label: 'burn rate < 2×', test: (s) => s.burnRate != null && s.burnRate < 2 },
        ],
        holdMs: 6000,
        solution: [{ node: 'lb', param: 'strategy', value: 'least-conn' }],
        wrong: [[], [{ node: 'lb', param: 'strategy', value: 'random' }]],
      },
      highlight: ['lb', 'd'],
    },
  ],
  quiz: [
    {
      q: 'O painel mostra 0% de erros, mas metade dos pedidos leva mais de 2 s. O SLI "pedidos bons" está…',
      options: ['Em 100%, porque não há erros', 'Baixo, se o SLI conta latência acima do limite como ruim', 'Indefinido', 'Em 50% de erros'],
      answer: 1,
      why: 'Um SLI de latência conta pedidos lentos como ruins. Por isso disponibilidade sozinha não basta.',
    },
    {
      q: 'SLO de 99,9% num mês de 30 dias. Aproximadamente quanto tempo de indisponibilidade total cabe no orçamento?',
      options: ['~4 minutos', '~43 minutos', '~7 horas', '~3 dias'],
      answer: 1,
      why: '0,1% de 43.200 minutos ≈ 43 minutos. Cada nove a mais divide o orçamento por dez.',
    },
    {
      q: 'O burn rate está em 10×. O que isso quer dizer?',
      options: [
        'Que 10% dos pedidos falharam',
        'Que, nesse ritmo, o orçamento do mês inteiro acaba em cerca de 3 dias',
        'Que o SLO subiu dez vezes',
        'Que há 10 alertas abertos',
      ],
      answer: 1,
      why: 'Burn rate é velocidade: 10× gasta o orçamento de 30 dias em ~3 dias. É sinal para agir agora.',
    },
  ],
};
