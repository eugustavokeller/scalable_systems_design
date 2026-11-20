import { COL, lb, server, spread, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Monólito e microsserviços (roteiro 5). O monólito atende o catálogo (leve) e a busca (pesada) no
 * mesmo processo. Um gateway na frente pode mandar os pedidos pesados para um serviço separado.
 */
const loja = (gw: NodeParams = {}, mono: NodeParams = {}, busca: NodeParams = {}, cat = 200, bus = 20): Scenario => ({
  nodes: [
    users('cat', { target: 'gw', rps: cat }, { label: 'Catálogo', group: 'catalogo', y: 200 }),
    users('bus', { target: 'gw', rps: bus, heavyRatio: 1 }, { label: 'Busca', group: 'busca', y: 360 }),
    server('gw', { concurrency: 256, serviceMs: 1, queueLimit: 400, downstream: 'mono', heavyTo: '', ...gw }, { label: 'Gateway', x: 290 }),
    server('mono', { concurrency: 8, serviceMs: 20, heavyFactor: 15, queueLimit: 100, costPerMonth: 300, ...mono }, { label: 'Monólito', y: 200 }),
    server('busca', { concurrency: 8, serviceMs: 20, heavyFactor: 15, queueLimit: 100, costPerMonth: 150, ...busca }, { label: 'Serviço de busca', x: COL.data, y: 360 }),
  ],
});

const ROTA = [
  { value: '', label: 'Tudo no monólito' },
  { value: 'busca', label: 'Busca no serviço próprio' },
];
const rotaSelect = { type: 'select' as const, node: 'gw', param: 'heavyTo' as const, label: 'Para onde vai a busca', options: ROTA };

const CADEIA = ['s1', 's2', 's3', 's4', 's5'];
const CY = spread(5, 90);
const CADEIAS = [
  { value: 's1', label: '1 serviço' },
  { value: 's1,s2', label: '2 serviços' },
  { value: 's1,s2,s3', label: '3 serviços' },
  { value: 's1,s2,s3,s4,s5', label: '5 serviços' },
];

export const lesson: Lesson = {
  slug: 'monolito',
  chapter: 'arquitetura',
  title: 'Monólito e microsserviços',
  summary: 'Separar em serviços compra escala e isolamento independentes, e cobra em rede, falhas parciais e operação. Quando vale, como medir o preço e como migrar aos poucos.',
  minutes: 14,
  level: 'intermediário',
  goals: [
    'O que um monólito faz bem e onde ele aperta',
    'Separar o que escala e falha diferente',
    'O preço de cada salto de rede',
    'Migrar aos poucos (strangler fig)',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Um vizinho barulhento no mesmo processo',
      body: [
        'A loja é um **monólito**: um processo só, com o catálogo, a busca, o carrinho. Camadas bem separadas por dentro (apresentação, regras, dados), um deploy, uma base de código. Para um time pequeno, é a escolha mais produtiva.',
        'Mas a busca ficou pesada (~300 ms por consulta) e divide as mesmas 8 vagas com o catálogo, que é leve. Com 20 buscas por segundo, as vagas acabam e o catálogo, que não tem nada a ver com isso, fica lento junto.',
      ],
      callout: { kind: 'ideia', text: 'Um monólito modular (módulos com fronteiras claras, cada um com seus dados) dá boa parte do benefício de serviços sem a rede. Muitas vezes é o melhor primeiro passo.' },
      scenario: loja(),
      watch: ['p95@catalogo', 'p95@busca', 'errorRate', 'cost'],
      highlight: ['mono'],
    },
    {
      kind: 'solucao',
      title: 'Separar o que escala diferente',
      body: [
        'Tire a busca do monólito: um serviço próprio, com as próprias máquinas, e o gateway manda os pedidos de busca para ele. Agora cada parte escala e cai sozinha.',
        'Mude a rota da busca. O catálogo volta a responder rápido, porque o monólito ficou só com o trabalho leve. Depois mexa nas vagas do serviço de busca: dá para dimensionar só ele, sem pagar por mais monólitos.',
      ],
      callout: {
        kind: 'dica',
        text: 'Bons motivos para separar: partes com carga ou perfil de recurso muito diferente, times que precisam fazer deploy sem esperar os outros, e falhas que não podem derrubar o resto. "Está na moda" não é um deles.',
      },
      scenario: loja(),
      watch: ['p95@catalogo', 'p95@busca', 'errorRate', 'cost'],
      controls: [rotaSelect, { type: 'slider', node: 'busca', param: 'concurrency', label: 'Vagas do serviço de busca', min: 2, max: 32, step: 1 }],
      highlight: ['gw', 'busca'],
    },
    {
      kind: 'experimento',
      title: 'Cada salto cobra',
      body: [
        'O preço vem na conta da rede. Um pedido que antes era uma chamada de função agora atravessa vários serviços em sequência. Cada um soma latência, e cada um falha um pouco: aqui, 0,5% das vezes.',
        'Aumente a cadeia de 1 para 5 serviços. A latência cresce a cada salto, e a disponibilidade multiplica: 0,995⁵ ≈ 97,5%, ou seja, 2,5% de erros sem nenhum serviço "fora do ar".',
      ],
      callout: { kind: 'alerta', text: 'Microsserviços pedem timeouts, retries idempotentes, circuit breakers, tracing e deploy independente. Sem isso, você tem um monólito distribuído: todos os problemas dos dois, nenhuma vantagem.' },
      scenario: {
        nodes: [
          users('users', { target: 'gw', rps: 80 }),
          server('gw', { concurrency: 128, serviceMs: 2, pipeline: CADEIA, sagaOrder: 's1' }, { label: 'Gateway', x: 290 }),
          ...CADEIA.map((id, i) => server(id, { concurrency: 32, serviceMs: 15, failRatio: 0.005 }, { label: `Serviço ${i + 1}`, x: COL.data, y: CY[i] })),
        ],
        windowMs: 10_000,
      },
      watch: ['errorRate', 'p50', 'p95', 'throughput'],
      controls: [{ type: 'select', node: 'gw', param: 'sagaOrder', label: 'Serviços em sequência', options: CADEIAS }],
      highlight: ['gw'],
    },
    {
      kind: 'tecnica',
      title: 'Migrar aos poucos',
      body: [
        'Reescrever tudo de uma vez é o jeito mais arriscado de migrar. O padrão **strangler fig** (figueira estranguladora) põe um gateway na frente do sistema antigo e move uma rota de cada vez para o código novo. Se algo der errado, a rota volta.',
        'O serviço novo de busca foi ao ar com um bug: recusa 8% dos pedidos. Mande a busca para ele e veja os erros; volte para o monólito e eles somem. É barato errar quando a mudança é uma rota.',
      ],
      callout: {
        kind: 'dica',
        text: 'Ao integrar com um sistema legado, uma camada de tradução (Anti-Corruption Layer) impede que o modelo antigo vaze para o código novo. O gateway e essa camada são o que tornam a migração gradual possível.',
      },
      scenario: loja({}, {}, { failRatio: 0.08 }),
      watch: ['errorRate@busca', 'p95@catalogo', 'p95@busca', 'throughput'],
      controls: [rotaSelect],
      highlight: ['gw'],
    },
    {
      kind: 'desafio',
      title: 'Black Friday da busca',
      body: [
        'A busca dobrou: 40 consultas por segundo, e o catálogo tem 250 pedidos por segundo. Tudo no monólito. Um segundo monólito custa US$ 300 por mês; o serviço de busca, US$ 15 por vaga.',
        'Deixe o catálogo e a busca rápidos gastando até US$ 750 por mês na frota.',
      ],
      callout: { kind: 'dica', text: 'Quanto a busca ocupa? 40/s × ~0,3 s = 12 vagas. Quem precisa crescer: o monólito inteiro, ou só a busca?' },
      scenario: {
        nodes: [
          users('cat', { target: 'gw', rps: 250 }, { label: 'Catálogo', group: 'catalogo', y: 200 }),
          users('bus', { target: 'gw', rps: 40, heavyRatio: 1 }, { label: 'Busca', group: 'busca', y: 360 }),
          server('gw', { concurrency: 256, serviceMs: 1, queueLimit: 400, downstream: 'lbm', heavyTo: '' }, { label: 'Gateway', x: 290 }),
          lb('lbm', { targets: ['mono', 'mono2'], activeTargets: 1, strategy: 'least-conn' }, { label: 'LB dos monólitos', x: 470, y: 160 }),
          server('mono', { concurrency: 8, serviceMs: 20, heavyFactor: 15, queueLimit: 100, costPerMonth: 300 }, { label: 'Monólito', x: COL.data, y: 120 }),
          server('mono2', { concurrency: 8, serviceMs: 20, heavyFactor: 15, queueLimit: 100, costPerMonth: 300 }, { label: 'Monólito 2', x: COL.data, y: 240 }),
          server('busca', { concurrency: 8, serviceMs: 20, heavyFactor: 15, queueLimit: 100, costPerSlot: 15 }, { label: 'Serviço de busca', x: COL.data, y: 400 }),
        ],
      },
      watch: ['p95@catalogo', 'p95@busca', 'errorRate', 'cost'],
      controls: [
        rotaSelect,
        { type: 'slider', node: 'busca', param: 'concurrency', label: 'Vagas do serviço de busca (US$ 15 cada)', min: 2, max: 32, step: 1 },
        { type: 'slider', node: 'lbm', param: 'activeTargets', label: 'Monólitos ligados (US$ 300 cada)', min: 1, max: 2, step: 1 },
      ],
      challenge: {
        goal: 'p95 do catálogo abaixo de 150 ms, da busca abaixo de 1 s, erros abaixo de 1% e custo até US$ 750.',
        conditions: [
          { label: 'p95 (catálogo) < 150 ms', test: (s) => (s.byGroup.catalogo?.p95 ?? Infinity) < 150 },
          { label: 'p95 (busca) < 1 s', test: (s) => (s.byGroup.busca?.p95 ?? Infinity) < 1000 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'custo ≤ US$ 750', test: (s) => s.cost <= 750 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'gw', param: 'heavyTo', value: 'busca' },
          { node: 'busca', param: 'concurrency', value: 16 },
        ],
        wrong: [
          [],
          [{ node: 'lbm', param: 'activeTargets', value: 2 }],
          [{ node: 'gw', param: 'heavyTo', value: 'busca' }],
        ],
      },
      highlight: ['gw'],
    },
  ],
  quiz: [
    {
      q: 'Uma requisição passa por 4 serviços em sequência, cada um com 99,9% de disponibilidade. Qual a disponibilidade da requisição?',
      options: ['99,9%', '~99,6%', '~96%', '~99,99%'],
      answer: 1,
      why: '0,999⁴ ≈ 0,996. Disponibilidades em série se multiplicam.',
    },
    {
      q: 'Qual destes é um bom motivo para extrair um serviço do monólito?',
      options: [
        'Todo sistema moderno usa microsserviços',
        'Uma parte tem carga ou recurso muito diferente do resto e precisa escalar ou falhar sozinha',
        'Para ter mais repositórios',
        'Para não precisar de testes',
      ],
      answer: 1,
      why: 'Separar compra escala e isolamento independentes. Sem essa necessidade, só sobra o custo.',
    },
    {
      q: 'O que é o padrão strangler fig?',
      options: [
        'Reescrever o sistema todo e trocar num fim de semana',
        'Colocar um gateway na frente do sistema antigo e mover funcionalidades para o novo uma rota de cada vez',
        'Desligar o sistema antigo aos poucos sem substituí-lo',
        'Duplicar o banco de dados',
      ],
      answer: 1,
      why: 'A migração vira uma sequência de mudanças pequenas e reversíveis.',
    },
  ],
};
