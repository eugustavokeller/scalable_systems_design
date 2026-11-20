import { COL, db, lb, pool, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Serverless (roteiro 5): uma função que sobe instâncias sob demanda e cobra por invocação, contra
 * uma frota de servidores sempre ligados. O tráfego é um dia comprimido: madrugada vazia, pico curto.
 */
const DAY = 30_000;
const app = (o: { target?: string; rps?: number; peak?: number; fn?: NodeParams; banco?: NodeParams } = {}): Scenario => ({
  windowMs: DAY,
  nodes: [
    users('users', { target: o.target ?? 'lb', rps: o.rps ?? 0, rpsPeak: o.peak ?? 120, dayMs: DAY }, { label: 'Usuários' }),
    lb('lb', { targets: ['a', 'b'], strategy: 'least-conn', idleOff: true }, { label: 'Load balancer' }),
    ...pool(2, { concurrency: 8, serviceMs: 60, queueLimit: 60, downstream: 'db', costPerMonth: 300 }),
    server('fn', { serverless: true, maxInstances: 500, coldStartMs: 800, idleMs: 8000, minInstances: 0, serviceMs: 60, downstream: 'db', ...o.fn }, { label: 'Função', x: COL.cache, y: 420 }),
    db('db', { concurrency: 32, serviceMs: 8, maxConnections: 20, ...o.banco }, { label: 'Banco', x: COL.data }),
  ],
});
const targetSelect = {
  type: 'select' as const,
  node: 'users',
  param: 'target' as const,
  label: 'Quem atende',
  options: [
    { value: 'lb', label: 'Servidores sempre ligados' },
    { value: 'fn', label: 'Função serverless' },
  ],
};

export const lesson: Lesson = {
  slug: 'serverless',
  chapter: 'arquitetura',
  title: 'Serverless',
  summary: 'Funções que sobem sob demanda e cobram por uso: ótimas para tráfego irregular, com três armadilhas: o cold start, o custo em volume alto e a explosão de conexões no banco.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    'Pagar por uso em vez de por servidor ligado',
    'Cold start e instâncias provisionadas',
    'Quando o custo por invocação passa do servidor',
    'Funções demais para conexões de menos',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Servidores esperando o pico',
      body: [
        'Uma API interna tem tráfego muito irregular: nada de madrugada, um pico de 120 pedidos por segundo à tarde. Dois servidores ficam ligados o dia todo para aguentar o pico, a US$ 300 cada.',
        'Olhe o custo e a vazão média: na maior parte do "dia" (30 s aqui), os servidores estão parados, e a conta é a mesma.',
      ],
      callout: { kind: 'ideia', text: 'Autoscaling ajuda, mas com mínimo de um servidor e boots de minutos. Serverless leva a ideia ao extremo: zero instâncias quando não há tráfego, e uma por pedido simultâneo no pico.' },
      scenario: app(),
      warmupMs: DAY,
      watch: ['cost', 'throughput', 'p95', 'errorRate'],
      highlight: ['a', 'b'],
    },
    {
      kind: 'solucao',
      title: 'Pagar por invocação',
      body: [
        'Mande o tráfego para a função. O provedor sobe uma instância por pedido simultâneo, até centenas, e as derruba quando ficam ociosas. A cobrança é por invocação (e pelo tempo de execução): sem tráfego, custo perto de zero.',
        'Compare o custo. Para esse padrão de tráfego, a função sai bem mais barata, e escala o pico sem ninguém dimensionar nada.',
      ],
      callout: { kind: 'dica', text: 'A função não guarda estado entre invocações: sessão, arquivos e cache vão para serviços externos. É a mesma disciplina do servidor stateless, levada a sério.' },
      scenario: app(),
      warmupMs: DAY,
      watch: ['cost', 'throughput', 'p95', 'coldStartRate'],
      controls: [targetSelect],
      highlight: ['fn'],
    },
    {
      kind: 'experimento',
      title: 'O primeiro pedido espera',
      body: [
        'Agora o tráfego é baixo e espaçado: ~3 pedidos por segundo. As instâncias ficam ociosas, são desligadas, e cada pedido que chega depois disso espera uma instância nova subir: ~0,8 s de **cold start** (baixar o código, iniciar o runtime, abrir conexões).',
        'Olhe o p99 e a fração de cold starts. Deixe instâncias provisionadas (sempre quentes): o cold start some, e o preço volta a ser fixo, um pouco como ter servidores.',
      ],
      callout: { kind: 'alerta', text: 'Runtimes com inicialização pesada (frameworks grandes, JVM sem ajustes) pioram o cold start. Código enxuto e dependências mínimas valem mais aqui do que em servidores.' },
      scenario: app({ target: 'fn', rps: 2, peak: 4 }),
      warmupMs: DAY,
      watch: ['p99', 'coldStartRate', 'p50', 'cost'],
      controls: [{ type: 'slider', node: 'fn', param: 'minInstances', label: 'Instâncias provisionadas', min: 0, max: 10, step: 1 }],
      highlight: ['fn'],
    },
    {
      kind: 'tecnica',
      title: 'Funções demais, conexões de menos',
      body: [
        'O pico agora é de 600 pedidos por segundo. A função escala sem reclamar, para dezenas de instâncias, e cada uma abre a própria conexão com o banco, que aceita 20. Acima disso, o banco recusa ("too many connections") e os erros aparecem justamente no pico.',
        'A saída é um pool compartilhado na frente do banco (um proxy de conexões, como RDS Proxy ou PgBouncer): as funções pedem conexão ao proxy, que mantém poucas abertas com o banco. Aqui, limite as conexões simultâneas da função ao banco.',
      ],
      callout: { kind: 'dica', text: 'O mesmo vale para APIs de terceiros com limite de taxa: escalar sem limite é uma forma rápida de virar o vizinho barulhento de alguém.' },
      scenario: app({ target: 'fn', peak: 600, fn: { poolSize: 0, poolWaitMs: 2000 } }),
      warmupMs: DAY,
      watch: ['errorRate', 'p95', 'throughput', 'cost'],
      controls: [{ type: 'slider', node: 'fn', param: 'poolSize', label: 'Conexões do proxy com o banco (0 = uma por instância)', min: 0, max: 20, step: 2 }],
      highlight: ['fn', 'db'],
    },
    {
      kind: 'desafio',
      title: 'A API do parceiro',
      body: [
        'Uma integração recebe chamadas de um parceiro em rajadas: até 400 por segundo no pico, quase nada no resto do dia. Hoje dois servidores atendem, e no pico eles não dão conta.',
        'Atenda o pico sem erros, com p95 baixo e a conta abaixo de US$ 1.000 por mês.',
      ],
      callout: { kind: 'dica', text: 'Quem atende, e como a função fala com o banco?' },
      scenario: app({ peak: 400, fn: { poolSize: 0, poolWaitMs: 2000 } }),
      warmupMs: DAY,
      watch: ['errorRate', 'p95', 'cost', 'coldStartRate'],
      controls: [
        targetSelect,
        { type: 'slider', node: 'fn', param: 'poolSize', label: 'Conexões do proxy com o banco (0 = uma por instância)', min: 0, max: 20, step: 2 },
      ],
      challenge: {
        goal: 'No dia inteiro: erros abaixo de 1%, p95 abaixo de 300 ms e custo abaixo de US$ 1.000 por mês.',
        conditions: [
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 300 ms', test: (s) => s.p95 != null && s.p95 < 300 },
          { label: 'custo < US$ 1.000', test: (s) => s.cost < 1000 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'users', param: 'target', value: 'fn' },
          { node: 'fn', param: 'poolSize', value: 16 },
        ],
        wrong: [[], [{ node: 'users', param: 'target', value: 'fn' }]],
      },
      highlight: ['users', 'fn'],
    },
  ],
  quiz: [
    {
      q: 'Para que tipo de tráfego serverless costuma ser mais vantajoso?',
      options: ['Alto e constante o dia inteiro', 'Irregular, com longos períodos sem uso e picos imprevisíveis', 'Conexões abertas o tempo todo (WebSocket)', 'Processamento de horas sem parar'],
      answer: 1,
      why: 'Paga-se só pelo uso. Com tráfego alto e constante, servidores ligados costumam sair mais baratos.',
    },
    {
      q: 'O que é cold start?',
      options: ['Um banco recém-reiniciado', 'O tempo para uma instância nova da função subir antes de atender o pedido', 'Um cache vazio', 'O primeiro deploy do dia'],
      answer: 1,
      why: 'Sem instância quente livre, o pedido espera o runtime iniciar e o código carregar.',
    },
    {
      q: 'Por que funções que escalam muito podem derrubar o banco?',
      options: ['Porque funções são lentas', 'Porque cada instância abre conexões próprias, e o banco tem um limite de conexões', 'Porque funções não usam índices', 'Porque o banco não aceita HTTPS'],
      answer: 1,
      why: 'Escalar a função multiplica as conexões. Um proxy de conexões mantém o número de conexões reais sob controle.',
    },
  ],
};
