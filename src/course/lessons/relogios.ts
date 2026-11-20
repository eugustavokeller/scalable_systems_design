import { COL, db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Relógios e ordem (roteiro 5): duas zonas editam os mesmos documentos. Cada servidor carimba a
 * escrita com o próprio relógio; o banco guarda a de maior carimbo ("a última escrita vence").
 * O relógio da zona B está atrasado.
 */
const docs = (b: NodeParams = {}, banco: NodeParams = {}): Scenario => ({
  windowMs: 6000,
  nodes: [
    users('ua', { target: 'appA', rps: 50, writeRatio: 1, keys: 30, zipf: 0.8 }, { label: 'Editores zona A', group: 'zona_a', y: 200 }),
    users('ub', { target: 'appB', rps: 50, writeRatio: 1, keys: 30, zipf: 0.8 }, { label: 'Editores zona B', group: 'zona_b', y: 380 }),
    server('appA', { concurrency: 64, serviceMs: 5, downstream: 'db', clockSkewMs: 0 }, { label: 'App zona A', y: 200 }),
    server('appB', { concurrency: 64, serviceMs: 5, downstream: 'db', clockSkewMs: -300, ...b }, { label: 'App zona B', y: 380 }),
    db('db', { concurrency: 32, serviceMs: 8, ordering: 'wall', ...banco }, { label: 'Banco de documentos', x: COL.data }),
  ],
});
const skewSlider = { type: 'slider' as const, node: 'appB', param: 'clockSkewMs' as const, label: 'Relógio da zona B (atraso)', min: -500, max: 0, step: 10, unit: 'ms' };
const orderSelect = {
  type: 'select' as const,
  node: 'db',
  param: 'ordering' as const,
  label: 'Quem é a última escrita',
  options: [
    { value: 'wall', label: 'Maior carimbo de relógio' },
    { value: 'logical', label: 'Versão de um contador único' },
  ],
};

export const lesson: Lesson = {
  slug: 'relogios',
  chapter: 'dados',
  title: 'Relógios e ordem',
  summary: 'Relógios de máquinas diferentes nunca concordam. Por que "a última escrita vence" pelo horário perde dados, quanto o NTP ajuda, e como versões e relógios lógicos ordenam sem confiar no horário.',
  minutes: 12,
  level: 'avançado',
  goals: [
    'Por que relógios de máquinas diferentes divergem',
    'Última escrita vence: a perda silenciosa',
    'Sincronizar (NTP) ajuda, mas não zera',
    'Ordem por versão e relógios lógicos',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'A edição que voltou no tempo',
      body: [
        'Duas zonas editam os mesmos documentos. O banco resolve conflitos do jeito mais comum: **a última escrita vence**, e "última" é a de maior carimbo de horário. Só que o relógio do servidor da zona B está 300 ms atrasado.',
        'Uma edição feita na zona B **depois** de uma da zona A recebe um horário menor e é descartada em silêncio. Ninguém vê erro. Olhe **Atualizações perdidas**: edições reais que sumiram.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Relógios de máquinas derivam milissegundos por minuto, saltam quando são corrigidos e podem até andar para trás. Usar horário para ordenar eventos entre máquinas é apostar que nada disso aconteceu.',
      },
      scenario: docs(),
      watch: ['lostUpdateRate', 'errorRate', 'throughput', 'p95'],
      highlight: ['appB', 'db'],
    },
    {
      kind: 'experimento',
      title: 'Sincronizar os relógios',
      body: [
        'O NTP mantém os relógios perto do relógio de referência, tipicamente a alguns milissegundos numa rede boa, às vezes dezenas. Diminua o atraso da zona B e veja as perdas caírem.',
        'Elas caem, mas não zeram enquanto houver qualquer diferença: duas edições do mesmo documento separadas por menos que o erro do relógio continuam sendo ordenadas errado.',
      ],
      callout: { kind: 'ideia', text: 'O Spanner do Google usa relógios atômicos e GPS, e ainda assim espera a margem de incerteza passar antes de confirmar cada escrita. É o tamanho do problema.' },
      scenario: docs(),
      watch: ['lostUpdateRate', 'errorRate', 'throughput', 'p95'],
      controls: [skewSlider],
      highlight: ['appB'],
    },
    {
      kind: 'solucao',
      title: 'Ordem sem relógio',
      body: [
        'A saída é não perguntar ao relógio. Um contador único por documento (a versão no banco, ou um líder que numera as escritas) dá uma ordem que todos concordam. Também existem os **relógios lógicos** (Lamport): cada evento carrega um número que só cresce, e quem recebe passa a usar um número maior que o que viu.',
        'Troque para a versão de um contador único. As perdas vão a zero. O preço aqui é uma ida ao contador por escrita (o p95 sobe um pouco); em sistemas com líder, é o próprio líder quem numera.',
      ],
      callout: {
        kind: 'dica',
        text: 'Quando duas escritas são realmente concorrentes (ninguém viu a outra), não há "última" certa. Vetores de versão detectam esse caso e devolvem as duas para a aplicação, ou uma estrutura (CRDT) as funde sozinha.',
      },
      scenario: docs(),
      watch: ['lostUpdateRate', 'p95', 'errorRate', 'throughput'],
      controls: [orderSelect],
      highlight: ['db'],
    },
    {
      kind: 'tecnica',
      title: 'Para que serve o relógio, então',
      body: [
        'Horário continua útil para o que tolera erro: mostrar "editado há 5 minutos", expirar um cache, medir duração na mesma máquina (com relógio monotônico, que nunca anda para trás). O que ele não deve fazer é decidir sozinho qual de duas escritas vale.',
        'Este cenário tem as duas coisas: o horário ainda carimba cada edição para mostrar na tela, mas a ordem vem da versão. Repare que agora o atraso da zona B pode ser qualquer um, sem perda.',
      ],
      callout: { kind: 'alerta', text: 'Timeouts, leases e TTLs dependem de relógios que andam no mesmo ritmo (não no mesmo horário). Um relógio que salta pode expirar uma lease cedo demais, como na lição de eleição de líder.' },
      scenario: docs({}, { ordering: 'logical' }),
      watch: ['lostUpdateRate', 'p95', 'errorRate', 'throughput'],
      controls: [skewSlider],
      highlight: ['db'],
    },
    {
      kind: 'desafio',
      title: 'O editor de documentos',
      body: [
        'O editor compartilhado está perdendo parágrafos: as duas zonas editam os mesmos documentos e o relógio da zona B atrasou 400 ms.',
        'Faça nenhuma edição se perder, mantendo as escritas rápidas.',
      ],
      callout: { kind: 'dica', text: 'Acertar o relógio diminui o problema; mudar quem decide a ordem acaba com ele.' },
      scenario: docs({ clockSkewMs: -400 }),
      watch: ['lostUpdateRate', 'p95', 'errorRate', 'throughput'],
      controls: [skewSlider, orderSelect],
      challenge: {
        goal: 'Nenhuma atualização perdida, p95 abaixo de 150 ms e sem erros.',
        conditions: [
          { label: 'atualizações perdidas = 0', test: (s) => s.lostUpdateRate === 0 },
          { label: 'p95 < 150 ms', test: (s) => s.p95 != null && s.p95 < 150 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
        ],
        holdMs: 4000,
        solution: [{ node: 'db', param: 'ordering', value: 'logical' }],
        wrong: [[], [{ node: 'appB', param: 'clockSkewMs', value: -20 }]],
      },
      highlight: ['db'],
    },
  ],
  quiz: [
    {
      q: 'Por que "a última escrita vence pelo horário" pode perder dados sem erro nenhum?',
      options: [
        'Porque o banco recusa escritas antigas com erro',
        'Porque uma escrita feita depois, numa máquina com relógio atrasado, recebe horário menor e é descartada',
        'Porque relógios são sempre iguais',
        'Porque o NTP apaga escritas',
      ],
      answer: 1,
      why: 'O banco acredita no carimbo. Se o relógio mente, a escrita mais nova perde para a mais velha, em silêncio.',
    },
    {
      q: 'O que um relógio lógico (Lamport) garante?',
      options: [
        'Que o horário de todas as máquinas é igual',
        'Que, se um evento causou outro, o número do primeiro é menor que o do segundo',
        'Que não existem escritas concorrentes',
        'Que a latência é menor',
      ],
      answer: 1,
      why: 'Ele respeita a causalidade sem depender do horário: quem recebe um número passa a usar um maior.',
    },
    {
      q: 'Para que tipo de uso o relógio de parede continua adequado?',
      options: [
        'Decidir qual de duas escritas concorrentes vale',
        'Mostrar quando algo aconteceu e expirar caches, onde um erro pequeno não importa',
        'Ordenar transações financeiras entre datacenters',
        'Gerar ids únicos entre máquinas sem coordenação',
      ],
      answer: 1,
      why: 'Erros de milissegundos não importam para "editado há 5 minutos"; importam para decidir qual dado fica.',
    },
  ],
};
