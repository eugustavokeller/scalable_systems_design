import { COL, lb, server, spread, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { LbStrategy, NodeParams, NodeSpec } from '@/lib/sim/types';

/**
 * Multi-região (roteiro 3, item 4). Usuários no Brasil; região principal em São Paulo (perto) e
 * uma segunda em Virgínia, ~60 ms mais longe em cada sentido. Um balanceador global (DNS ou
 * anycast) escolhe a região, com health checks.
 */
const SP = ['sp1', 'sp2', 'sp3', 'sp4'];
const US = ['us1', 'us2', 'us3', 'us4', 'us5', 'us6'];
const SP_Y = spread(4, 70);
const US_Y = spread(6, 60).map((y) => y + 140);

interface World {
  strategy?: LbStrategy;
  /** Servidores ligados em Virgínia (fixos: alvo de utilização 100% faz o "autoscaler" só manter o mínimo). */
  usOn?: number;
  checkEveryMs?: number;
  withUs?: boolean;
}

function world(o: World = {}): NodeSpec[] {
  const withUs = o.withUs ?? true;
  const glb: NodeParams = {
    targets: withUs ? ['lb-sp', 'lb-us'] : ['lb-sp'],
    strategy: o.strategy ?? 'failover',
    healthChecks: true,
    checkEveryMs: o.checkEveryMs ?? 1000,
    unhealthyAfter: 2,
  };
  return [
    users('users', { target: 'glb', rps: 300 }, { label: 'Usuários no Brasil' }),
    lb('glb', glb, { label: 'Balanceador global' }),
    lb('lb-sp', { targets: SP, strategy: 'least-conn' }, { label: 'Região São Paulo', x: COL.app - 120, y: 150 }),
    ...SP.map((id, i) => server(id, {}, { label: `SP ${i + 1}`, x: COL.data, y: SP_Y[i] - 140 })),
    ...(withUs
      ? [
          lb(
            'lb-us',
            { targets: US, strategy: 'least-conn', linkMs: 60, autoscale: true, asMin: o.usOn ?? 2, asMax: US.length, asTarget: 1 },
            { label: 'Região Virgínia', x: COL.app - 120, y: 410 },
          ),
          ...US.map((id, i) => server(id, {}, { label: `Virgínia ${i + 1}`, x: COL.data, y: US_Y[i] })),
        ]
      : []),
  ];
}

/** A região de São Paulo inteira cai aos 5 s e não volta. */
const regionDown: ScriptEvent[] = [
  { at: 5000, label: 'Região São Paulo fora do ar', run: (sim) => ['lb-sp', ...SP].forEach((id) => sim.setDown(id, true)) },
];

const usSlider = { type: 'slider' as const, node: 'lb-us', param: 'asMin' as const, label: 'Servidores ligados em Virgínia', min: 1, max: 6, step: 1 };
const checkSlider = { type: 'slider' as const, node: 'glb', param: 'checkEveryMs' as const, label: 'Intervalo do health check', min: 100, max: 3000, step: 100, unit: 'ms' };

export const lesson: Lesson = {
  slug: 'multi-regiao',
  chapter: 'confiabilidade',
  title: 'Multi-região e failover',
  summary: 'Quando a região inteira cai: ativo-passivo, ativo-ativo, quanto tempo leva para perceber e quanta capacidade a outra região precisa ter.',
  minutes: 14,
  level: 'avançado',
  goals: [
    'Por que uma região é um ponto único de falha',
    'Ativo-passivo: a região reserva e o tempo para perceber a falha',
    'Ativo-ativo: latência de quem é atendido longe, em troca de failover sem susto',
    'Dimensionar a região reserva para a carga inteira',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'A região inteira',
      body: [
        'Quatro servidores, health checks, tudo redundante, dentro de **uma** região de nuvem. Aos 5 s, a região de São Paulo sai do ar: uma falha de energia, de rede ou um erro de configuração do provedor.',
        'Toda a redundância estava no mesmo lugar. 100% dos pedidos falham até a região voltar, e não há nada a fazer além de esperar.',
      ],
      callout: { kind: 'alerta', text: 'Regiões caem algumas vezes por ano nos grandes provedores. Se o produto não pode ficar horas fora, uma região só é um ponto único de falha.' },
      scenario: { nodes: world({ withUs: false }) },
      script: regionDown,
      watch: ['errorRate', 'throughput', 'p95', 'cost'],
      highlight: ['lb-sp'],
    },
    {
      kind: 'solucao',
      title: 'Ativo-passivo',
      body: [
        'Uma segunda região, em Virgínia, fica de reserva. O balanceador global manda tudo para São Paulo enquanto ela responde aos health checks; quando ela falha duas vezes seguidas, ele passa a mandar para Virgínia. É o [[failover]] entre regiões.',
        'Repare em duas coisas. A troca não é instantânea: por ~2 s os pedidos ainda vão para a região morta. E a reserva tem só 2 servidores, porque ficar ociosa custa caro: ela recebe 300 pedidos por segundo e aguenta 200. Suba os servidores de Virgínia até a região reserva dar conta.',
      ],
      callout: { kind: 'dica', text: 'A reserva precisa aguentar a carga **inteira**, não a média. Reserva pequena transforma uma queda total numa queda parcial demorada.' },
      scenario: { nodes: world({ usOn: 2 }) },
      script: regionDown,
      watch: ['errorRate', 'p95', 'throughput', 'cost'],
      controls: [usSlider],
      resources: ['us1'],
      highlight: ['lb-us'],
    },
    {
      kind: 'tecnica',
      title: 'Quanto tempo para perceber',
      body: [
        'O tempo até o failover é intervalo do health check × falhas exigidas. Com checagem a cada 1 s e 2 falhas, são ~2 s de erros. Diminua o intervalo: a janela de erros encolhe.',
        'Checagem rápida demais tem outro custo: um soluço de rede de meio segundo vira uma troca de região inteira, e voltar também leva tempo. Na vida real, failover de região costuma ser decidido em dezenas de segundos ou por uma pessoa, justamente para não trocar à toa.',
      ],
      callout: { kind: 'ideia', text: 'RTO (Recovery Time Objective) é quanto tempo o sistema pode ficar fora; RPO (Recovery Point Objective), quantos dados podem se perder. Com replicação assíncrona entre regiões, as escritas do último atraso de replicação somem no failover.' },
      scenario: { nodes: world({ usOn: 4 }) },
      script: regionDown,
      watch: ['errorRate', 'p95', 'throughput', 'cost'],
      controls: [checkSlider],
      highlight: ['glb'],
    },
    {
      kind: 'tecnica',
      title: 'Ativo-ativo',
      body: [
        'Em vez de deixar Virgínia ociosa, as duas regiões atendem o tempo todo: o balanceador divide a carga. O failover vira "parar de mandar para uma delas", e a outra já está quente.',
        'O custo aparece antes da falha: metade dos usuários é atendida em Virgínia, ~120 ms mais longe, e o p95 de todos sobe. Quando São Paulo cai, a mudança é pequena. Em produtos globais, o ativo-ativo costuma servir cada usuário na região mais próxima, e aí essa latência some.',
      ],
      callout: { kind: 'alerta', text: 'Ativo-ativo com escrita nas duas regiões traz de volta os problemas de dados: conflitos, consistência e quórum entre continentes. Muitas vezes só a leitura é ativa-ativa.' },
      scenario: { nodes: world({ usOn: 4, strategy: 'least-conn' }) },
      script: regionDown,
      watch: ['p95', 'errorRate', 'p50', 'cost'],
      highlight: ['glb'],
    },
    {
      kind: 'desafio',
      title: 'A reserva certa',
      body: [
        'Ativo-passivo, São Paulo cai aos 5 s e não volta. Ajuste a região reserva e a detecção.',
        'Depois da queda, os usuários precisam ser bem atendidos por Virgínia, sem gastar mais de US$ 1.300 por mês com tudo ligado.',
      ],
      callout: { kind: 'dica', text: 'Cada servidor aguenta ~100 pedidos/s e custa US$ 140. A reserva precisa de quantos para 300/s?' },
      scenario: { nodes: world({ usOn: 2 }) },
      script: regionDown,
      watch: ['errorRate', 'p95', 'cost', 'throughput'],
      controls: [usSlider, checkSlider],
      challenge: {
        goal: 'Depois da queda: erros abaixo de 1%, p95 abaixo de 300 ms e custo de até US$ 1.300/mês.',
        conditions: [
          // aquecimento 3 s + queda aos 5 s + ~4 s para detectar e a janela das métricas limpar
          { label: 'depois da queda', test: (s) => s.t >= 3000 + 5000 + 4000 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 300 ms', test: (s) => s.p95 != null && s.p95 < 300 },
          { label: 'custo ≤ US$ 1.300', test: (s) => s.cost <= 1300 },
        ],
        holdMs: 4000,
        solution: [{ node: 'lb-us', param: 'asMin', value: 4 }],
        wrong: [[], [{ node: 'lb-us', param: 'asMin', value: 2 }]],
      },
      highlight: ['lb-us'],
    },
  ],
  quiz: [
    {
      q: 'Por que quatro servidores com health checks na mesma região não protegem contra uma falha de região?',
      options: [
        'Porque health checks são lentos',
        'Porque todos dependem da mesma energia, rede e plano de controle da região',
        'Porque quatro servidores é pouco',
        'Porque o load balancer não sabe de regiões',
      ],
      answer: 1,
      why: 'A redundância precisa estar fora do que pode falhar junto. Dentro de uma região, uma falha da própria região derruba todas as cópias.',
    },
    {
      q: 'Health check a cada 2 s, trocando de região depois de 3 falhas. Quanto tempo, no mínimo, de erros numa queda?',
      options: ['~2 s', '~6 s', '~0 s', '~30 s'],
      answer: 1,
      why: 'Intervalo × falhas exigidas: 2 s × 3 ≈ 6 s até o balanceador desistir da região que caiu.',
    },
    {
      q: 'Qual é a principal desvantagem do ativo-ativo em relação ao ativo-passivo?',
      options: [
        'Failover mais lento',
        'Custo e complexidade o tempo todo: duas regiões quentes, latência maior para quem é atendido longe e dados em dois lugares',
        'Não aguenta a queda de uma região',
        'Não funciona com health checks',
      ],
      answer: 1,
      why: 'O ativo-ativo paga antes da falha (latência, custo, consistência) para que a falha seja quase um não evento.',
    },
  ],
};
