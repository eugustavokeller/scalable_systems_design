import { COL, limiter, server, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Multi-tenancy e células (roteiro 5): três clientes (inquilinos) de um SaaS. No modelo
 * compartilhado, todos passam pelo mesmo limitador e pela mesma frota. Em células, cada grupo de
 * inquilinos tem uma pilha própria e independente.
 */
const saas = (o: { a?: string; b?: string; c?: string; lim?: NodeParams; c1?: NodeParams } = {}): Scenario => ({
  windowMs: 5000,
  nodes: [
    users('ta', { target: o.a ?? 'lim', rps: 60 }, { label: 'Inquilino A', group: 'tenant_a', y: 150 }),
    users('tb', { target: o.b ?? 'lim', rps: 60 }, { label: 'Inquilino B', group: 'tenant_b', y: 280 }),
    users('tc', { target: o.c ?? 'lim', rps: 60 }, { label: 'Inquilino C', group: 'tenant_c', y: 410 }),
    limiter('lim', { downstream: 'shared', enabled: false, perClientRps: 120, burst: 120, ...o.lim }, { label: 'Limite por inquilino', y: 280 }),
    server('shared', { concurrency: 16, serviceMs: 40, queueLimit: 100, costPerMonth: 560 }, { label: 'Frota compartilhada', y: 280 }),
    server('c1', { concurrency: 8, serviceMs: 40, queueLimit: 50, costPerMonth: 280, ...o.c1 }, { label: 'Célula 1', x: COL.data, y: 200 }),
    server('c2', { concurrency: 8, serviceMs: 40, queueLimit: 50, costPerMonth: 280 }, { label: 'Célula 2', x: COL.data, y: 380 }),
  ],
});
const spike: ScriptEvent[] = [{ at: 2000, label: 'Inquilino C roda uma importação gigante', run: (sim) => sim.setParam('tc', 'rps', 420) }];
const cellBug: ScriptEvent[] = [{ at: 2000, label: 'Deploy com bug chega à célula 1', run: (sim) => sim.setParam('c1', 'failRatio', 0.5) }];
const DEST = [
  { value: 'lim', label: 'Frota compartilhada' },
  { value: 'c1', label: 'Célula 1' },
  { value: 'c2', label: 'Célula 2' },
];
const dest = (node: string, label: string) => ({ type: 'select' as const, node, param: 'target' as const, label, options: DEST });
const err = (g: string) => `errorRate@${g}` as const;

export const lesson: Lesson = {
  slug: 'celulas',
  chapter: 'confiabilidade',
  title: 'Multi-tenancy e células',
  summary: 'Muitos clientes na mesma infraestrutura: o vizinho barulhento, limites por inquilino e a arquitetura em células, que troca eficiência por um raio de explosão pequeno.',
  minutes: 12,
  level: 'avançado',
  goals: [
    'O vizinho barulhento num sistema compartilhado',
    'Limites e cotas por inquilino',
    'Células: pilhas independentes para grupos de clientes',
    'O raio de explosão de uma falha',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'O vizinho barulhento',
      body: [
        'Um SaaS atende três empresas na mesma frota, cada uma com ~60 pedidos por segundo. Compartilhar é eficiente: a folga de um cobre o pico de outro.',
        'Até que o inquilino C dispara uma importação gigante, com 420 pedidos por segundo. A frota enche, e os inquilinos A e B, que não fizeram nada de diferente, passam a ter erros. Para eles, o seu sistema caiu.',
      ],
      callout: { kind: 'alerta', text: 'Em multi-tenancy, isolamento de dados (um cliente nunca ver o dado de outro) é obrigação; isolamento de desempenho também precisa ser projetado, ou um cliente vira o problema de todos.' },
      scenario: saas(),
      script: spike,
      watch: [err('tenant_a'), err('tenant_b'), err('tenant_c'), 'throughput'],
      highlight: ['shared'],
    },
    {
      kind: 'solucao',
      title: 'Cota por inquilino',
      body: [
        'Cada inquilino recebe uma cota: no máximo 120 pedidos por segundo cada um. Ligue o limite. O excesso do C é recusado com 429 (e ele pode reprocessar mais devagar), enquanto A e B voltam ao normal.',
        'Em produção, as cotas costumam vir do plano contratado, e o mesmo vale para outros recursos: armazenamento, conexões, jobs em fila.',
      ],
      callout: { kind: 'dica', text: 'Importações e relatórios grandes deveriam ir para uma fila com workers por inquilino, não para a mesma frota que atende cliques.' },
      scenario: saas(),
      script: spike,
      watch: [err('tenant_a'), err('tenant_b'), err('tenant_c'), 'throughput'],
      controls: [{ type: 'toggle', node: 'lim', param: 'enabled', label: 'Limite por inquilino' }],
      highlight: ['lim'],
    },
    {
      kind: 'tecnica',
      title: 'Células',
      body: [
        'Cota resolve o excesso de carga, mas não um deploy com bug, um dado envenenado ou um banco que cai: na frota compartilhada, isso atinge todo mundo. A arquitetura em **células** divide os clientes em grupos, e cada grupo tem uma pilha inteira só dele (servidores, banco, fila). Uma célula com problema só afeta os clientes dela.',
        'Os três inquilinos já estão distribuídos: A e B na célula 1, C na célula 2. Um deploy com bug chega à célula 1. Veja C seguir normal. Depois tente colocar todos na frota compartilhada para comparar: no próximo deploy ruim, todos cairiam juntos.',
      ],
      callout: { kind: 'ideia', text: 'Deploys passam a ser feitos célula por célula, como um canário em escala: a primeira célula a receber a versão é a que tem menos clientes ou os internos.' },
      scenario: saas({ a: 'c1', b: 'c1', c: 'c2' }),
      script: cellBug,
      watch: [err('tenant_a'), err('tenant_b'), err('tenant_c'), 'cost'],
      controls: [dest('tc', 'Onde fica o inquilino C')],
      highlight: ['c1', 'c2'],
    },
    {
      kind: 'experimento',
      title: 'O preço do isolamento',
      body: [
        'Células desperdiçam: cada uma precisa de folga própria, e a folga de uma não socorre a outra. Coloque o inquilino C, com a importação gigante, numa célula de 8 vagas: ele sofre sozinho, porque não tem mais a frota grande para absorver o pico.',
        'É a troca de sempre, agora em escala: eficiência do compartilhado contra raio de explosão pequeno. Os clientes grandes costumam ganhar células próprias; os pequenos dividem.',
      ],
      callout: { kind: 'dica', text: 'Uma camada fina na frente (o roteador de células) sabe em que célula está cada cliente. Ela precisa ser simples e muito confiável, porque é a única coisa que todos compartilham.' },
      scenario: saas({ a: 'c1', b: 'c1', c: 'c2' }),
      script: spike,
      watch: [err('tenant_c'), err('tenant_a'), 'p95', 'cost'],
      controls: [dest('tc', 'Onde fica o inquilino C')],
      highlight: ['c2'],
    },
    {
      kind: 'desafio',
      title: 'Proteja quem não fez nada',
      body: [
        'Tudo ao mesmo tempo: o inquilino C começa uma importação gigante. Hoje todos estão na frota compartilhada, sem cota.',
        'Garanta que A e B não sintam nada, e que C ainda consiga processar parte da importação.',
      ],
      callout: { kind: 'dica', text: 'Dá para resolver com cota, com células, ou com as duas. Olhe também quanto do C passa.' },
      scenario: saas(),
      script: spike,
      watch: [err('tenant_a'), err('tenant_b'), 'throughput@tenant_c', 'cost'],
      controls: [
        { type: 'toggle', node: 'lim', param: 'enabled', label: 'Limite por inquilino' },
        dest('ta', 'Inquilino A'),
        dest('tb', 'Inquilino B'),
        dest('tc', 'Inquilino C'),
      ],
      challenge: {
        goal: 'Erros de A e de B abaixo de 1%, e o inquilino C processando mais de 100 pedidos por segundo.',
        conditions: [
          { label: 'erros (A) < 1%', test: (s) => (s.byGroup.tenant_a?.errorRate ?? 100) < 1 },
          { label: 'erros (B) < 1%', test: (s) => (s.byGroup.tenant_b?.errorRate ?? 100) < 1 },
          { label: 'C > 100/s', test: (s) => (s.byGroup.tenant_c?.throughput ?? 0) > 100 },
          { label: 'depois do pico começar', test: (s) => s.t >= 5000 },
        ],
        holdMs: 4000,
        solution: [{ node: 'lim', param: 'enabled', value: true }],
        wrong: [
          [],
          [
            { node: 'ta', param: 'target', value: 'c1' },
            { node: 'tb', param: 'target', value: 'c1' },
            { node: 'tc', param: 'target', value: 'c1' },
          ],
        ],
      },
      highlight: ['lim'],
    },
  ],
  quiz: [
    {
      q: 'O que é o problema do vizinho barulhento?',
      options: ['Um servidor com ventoinha alta', 'Um inquilino consumindo recursos compartilhados a ponto de degradar os outros', 'Um cliente que manda muitos e-mails ao suporte', 'Latência de rede entre zonas'],
      answer: 1,
      why: 'Sem isolamento de desempenho, a carga de um cliente vira a indisponibilidade de outros.',
    },
    {
      q: 'Qual é a principal vantagem de uma arquitetura em células?',
      options: ['Ela custa menos', 'Uma falha numa célula atinge só os clientes daquela célula', 'Ela elimina a necessidade de deploys', 'Todos os clientes compartilham a folga'],
      answer: 1,
      why: 'Cada célula é independente: o raio de explosão de um bug, de uma sobrecarga ou de um dado ruim fica limitado.',
    },
    {
      q: 'Qual é o custo das células?',
      options: ['Nenhum', 'Menos eficiência: cada célula precisa de folga própria, que não socorre as outras', 'Mais latência para todos', 'Dados de clientes misturados'],
      answer: 1,
      why: 'Isolamento é o oposto do compartilhamento: perde-se a capacidade de uma parte absorver o pico de outra.',
    },
  ],
};
