import { COL, db, server, spread, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/** Cada shard é um banco como o de `replicacao`: ~160 leituras/s, escrita custa o dobro. */
const DB: NodeParams = { concurrency: 4, serviceMs: 25 };
const SHARDS = ['s1', 's2', 's3', 's4', 's5', 's6'];
const YS = spread(SHARDS.length, 82);

/** users → roteador → 6 bancos, dos quais `shardCount` estão em uso. */
function cluster(client: NodeParams, router: NodeParams): NodeSpec[] {
  return [
    users('users', { target: 'r', rps: 200, writeRatio: 0.5, zipf: 0.9, ...client }),
    server('r', { concurrency: 128, serviceMs: 3, heavyFactor: 1, queueLimit: 200, shards: SHARDS, shardCount: 1, ...router }, { label: 'Roteador' }),
    ...SHARDS.map((id, i) => db(id, DB, { label: `Shard ${i + 1}`, x: COL.data, y: YS[i] })),
  ];
}

const shardSlider = { type: 'slider' as const, node: 'r', param: 'shardCount' as const, label: 'Shards em uso', min: 1, max: 6, step: 1 };

const STRATEGY = [
  { value: 'range', label: 'Por faixa' },
  { value: 'hash-mod', label: 'Hash % N' },
  { value: 'consistent', label: 'Hash consistente' },
];
const strategySelect = { type: 'select' as const, node: 'r', param: 'shardStrategy' as const, label: 'Como escolher o dono', options: STRATEGY };

/** Teto de custo do desafio final: 5 shards cabem, 6 não. */
const BUDGET = 2200;

export const lesson: Lesson = {
  slug: 'sharding',
  chapter: 'dados',
  title: 'Sharding',
  summary: 'Dividir os dados entre bancos para escalar escritas, e o que a escolha do dono de cada chave custa: shards quentes, migrações e buscas que perguntam a todos.',
  minutes: 16,
  level: 'avançado',
  goals: [
    'Por que réplicas não escalam escritas e partições escalam',
    'Partição por faixa contra partição por hash',
    'Chave quente: o limite que nenhuma partição resolve',
    'Hash consistente para mudar o número de shards sem mover tudo',
    'O custo das buscas que perguntam a todos os shards',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Escritas não cabem num banco',
      body: [
        'Um banco só, 120 pedidos por segundo. Só de leitura, ele dá conta (aguenta ~160/s). Agora suba a fração de escritas: cada escrita custa o dobro de uma leitura, e com metade de escritas o banco passa do limite. Fila, timeout, erros.',
        'Na lição de replicação, a saída para leituras foi copiar o banco. Para escritas isso não serve: toda réplica precisa aplicar **todas** as escritas, então cada cópia carrega o mesmo peso que o primário.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Réplicas dividem leituras. Escritas só se dividem dividindo os **dados**: cada banco cuida de uma parte das chaves.',
      },
      scenario: { nodes: cluster({ rps: 120, writeRatio: 0 }, { shardCount: 1 }) },
      watch: ['p95', 'errorRate', 'throughput', 'dbRps'],
      controls: [{ type: 'slider', node: 'users', param: 'writeRatio', label: 'Fração de escritas', min: 0, max: 0.6, step: 0.05 }],
      highlight: ['s1'],
    },
    {
      kind: 'solucao',
      title: 'Dividir as chaves',
      body: [
        'O [[sharding]] dá a cada banco um pedaço das chaves. Um roteador olha a chave de cada pedido (o id do usuário, do pedido, do produto) e manda para o dono dela. Cada [[shard]] só vê as escritas das suas chaves.',
        'São 200 pedidos/s, metade escritas: o dobro do que um banco aguenta. Aumente os shards e veja o p95 cair. Com 3, cada um recebe um terço da carga e sobra folga. Os outros bancos do diagrama estão desligados e não custam.',
      ],
      callout: {
        kind: 'dica',
        text: 'A chave de partição é a decisão mais difícil de desfazer no sistema. Escolha a chave que aparece em quase toda consulta.',
      },
      scenario: { nodes: cluster({}, { shardCount: 1 }) },
      watch: ['p95', 'errorRate', 'shardSkew', 'cost'],
      controls: [shardSlider],
      highlight: ['r'],
    },
    {
      kind: 'problema',
      title: 'Faixas e o shard quente',
      body: [
        'Quem é o dono de cada chave? A ideia mais simples é por [[partição por faixa]]: chaves 0 a 499 no shard 1, 500 a 999 no shard 2, e assim por diante. Buscar uma faixa de chaves vizinhas fica fácil, porque elas moram juntas.',
        'O problema é que acesso real não é uniforme: as chaves mais usadas aqui são as de número baixo (pense em ids sequenciais, em que os registros recentes são os mais acessados). Com 4 shards por faixa, quase tudo cai no shard 1. Veja o **desequilíbrio**: o shard mais carregado recebe mais de 3× a média.',
        'Troque para hash. O [[hash de partição]] embaralha as chaves: vizinhas vão para shards diferentes, e a carga se espalha.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Por faixa, um shard novo para os dados mais recentes vira o shard quente no dia em que entra. Datas e ids crescentes são as chaves mais perigosas.',
      },
      scenario: { nodes: cluster({ zipf: 1.1 }, { shardCount: 4, shardStrategy: 'range' }) },
      watch: ['shardSkew', 'p95', 'errorRate', 'throughput'],
      controls: [strategySelect],
      highlight: ['s1'],
    },
    {
      kind: 'experimento',
      title: 'A chave mais quente do mundo',
      body: [
        'O hash espalha **chaves**, não **acessos**. Se uma única chave recebe metade do tráfego (a conta de uma celebridade, o produto da promoção), ela tem um dono só, e esse dono recebe metade de tudo.',
        'Suba a concentração de acesso (zipf) até 1,8. O p95 dispara e o desequilíbrio passa de 2×. Agora aumente os shards: o desequilíbrio **piora**, porque a média cai e o shard da chave quente continua com a mesma carga. Mais shards não resolvem uma [[chave quente]].',
      ],
      callout: {
        kind: 'ideia',
        text: 'Saídas para a chave quente: um cache na frente dela, réplicas só daquele shard, ou dividir a chave (`produto#1`…`produto#8`) e juntar na leitura. Todas custam complexidade.',
      },
      scenario: { nodes: cluster({ zipf: 0.9 }, { shardCount: 4, shardStrategy: 'hash-mod' }) },
      watch: ['shardSkew', 'p95', 'errorRate', 'cost'],
      controls: [
        { type: 'slider', node: 'users', param: 'zipf', label: 'Concentração de acesso (zipf)', min: 0.5, max: 2, step: 0.1 },
        shardSlider,
      ],
      highlight: ['r'],
    },
    {
      kind: 'tecnica',
      title: 'Adicionar um shard sem mover tudo',
      body: [
        'O sistema cresceu e você vai de 4 para 5 shards. Com `hash % N`, o dono de uma chave é o resto da divisão do hash por N. Mudou o N, mudou o resto de quase todas: **~80%** das chaves trocam de dono e precisam ser copiadas. Mude o slider e veja **Chaves a migrar**.',
        'O [[hash consistente]] põe shards e chaves num anel: cada chave pertence ao próximo shard no sentido horário. Um shard novo só rouba as chaves do trecho que ele ocupa, **~1/N** delas. Troque a estratégia, volte a 4 shards e repita a mudança para 5.',
      ],
      callout: {
        kind: 'dica',
        text: 'Cada shard aparece no anel em dezenas de posições (nós virtuais). Com uma posição só, os trechos ficariam desiguais e um shard novo roubaria tudo de um único vizinho.',
      },
      scenario: { nodes: cluster({ zipf: 0.9 }, { shardCount: 4, shardStrategy: 'hash-mod' }) },
      watch: ['movedRate', 'shardSkew', 'p95', 'cost'],
      controls: [shardSlider, { ...strategySelect, options: STRATEGY.slice(1) }],
      highlight: ['r'],
    },
    {
      kind: 'problema',
      title: 'A busca que pergunta a todos',
      body: [
        'Buscar pela chave é barato: um shard responde. Mas "todos os pedidos acima de R$ 500" não tem chave. O roteador precisa perguntar a **todos** os shards e esperar o último: é o [[scatter-gather]].',
        'Aqui, 10% das leituras são buscas assim, e cada uma varre todos os shards em uso. Com 3 shards, a busca leva ~260 ms no p95. Suba para 6: as escritas ficam mais folgadas, mas a busca fica mais lenta (~330 ms), porque agora espera o mais lento de 6. E cada busca vira 6 consultas.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Escolha a chave de partição pelas consultas mais frequentes. Para as outras, um índice secundário em outro lugar (outro banco, um motor de busca) costuma ser melhor que perguntar a todos.',
      },
      scenario: { nodes: cluster({ scatterRatio: 0.1 }, { shardCount: 3, shardStrategy: 'hash-mod' }) },
      watch: ['scatterP95', 'p95', 'errorRate', 'cost'],
      controls: [shardSlider],
      highlight: ['r'],
    },
    {
      kind: 'desafio',
      title: 'Escolha os shards',
      body: [
        '360 pedidos/s, metade escritas, acesso concentrado nas chaves mais baixas e 5% de buscas em todos os shards. Hoje são 2 shards por faixa, e tudo está falhando.',
        `O orçamento é de US$ ${BUDGET.toLocaleString('pt-BR')} por mês. Poucos shards não aguentam; shards demais estouram o orçamento e deixam a busca mais lenta.`,
      ],
      callout: {
        kind: 'dica',
        text: 'Resolva a distribuição antes do número: com a estratégia errada, nenhuma quantidade de shards basta.',
      },
      scenario: { nodes: cluster({ rps: 360, zipf: 0.6, scatterRatio: 0.05 }, { shardCount: 2, shardStrategy: 'range' }) },
      watch: ['p95', 'errorRate', 'scatterP95', 'cost'],
      controls: [{ ...strategySelect, options: STRATEGY.slice(0, 2) }, shardSlider],
      challenge: {
        goal: `Erros abaixo de 1%, p95 abaixo de 500 ms, busca em todos abaixo de 800 ms e custo de até US$ ${BUDGET.toLocaleString('pt-BR')}/mês.`,
        conditions: [
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 500 ms', test: (s) => s.p95 != null && s.p95 < 500 },
          { label: 'busca p95 < 800 ms', test: (s) => s.scatterP95 != null && s.scatterP95 < 800 },
          { label: `custo ≤ US$ ${BUDGET}`, test: (s) => s.cost <= BUDGET },
        ],
        holdMs: 4000,
        solution: [
          { node: 'r', param: 'shardStrategy', value: 'hash-mod' },
          { node: 'r', param: 'shardCount', value: 5 },
        ],
        wrong: [
          [],
          [{ node: 'r', param: 'shardCount', value: 5 }],
          [{ node: 'r', param: 'shardStrategy', value: 'hash-mod' }],
          [
            { node: 'r', param: 'shardStrategy', value: 'hash-mod' },
            { node: 'r', param: 'shardCount', value: 4 },
          ],
          [
            { node: 'r', param: 'shardStrategy', value: 'hash-mod' },
            { node: 'r', param: 'shardCount', value: 6 },
          ],
        ],
      },
      highlight: ['r'],
    },
  ],
  quiz: [
    {
      q: 'O primário está saturado por escritas. Por que adicionar réplicas de leitura não resolve?',
      options: [
        'Porque réplicas são mais lentas que o primário',
        'Porque toda réplica precisa aplicar todas as escritas, então cada cópia carrega a mesma carga de escrita',
        'Porque réplicas só funcionam com cache',
        'Porque o roteador não sabe mandar escritas para réplicas',
      ],
      answer: 1,
      why: 'Copiar dados divide leituras. Para dividir escritas é preciso dividir os dados: cada shard recebe só as escritas das suas chaves.',
    },
    {
      q: 'Os pedidos usam ids crescentes e os mais recentes são os mais acessados. Qual partição concentra a carga num shard só?',
      options: ['Por hash', 'Por faixa de id', 'Hash consistente', 'Nenhuma, todas espalham igual'],
      answer: 1,
      why: 'Por faixa, ids vizinhos moram juntos, então os recentes (os quentes) caem todos no mesmo shard. O hash embaralha os vizinhos.',
    },
    {
      q: 'Uma única chave recebe 40% do tráfego. O que acontece ao dobrar o número de shards?',
      options: [
        'A carga dessa chave se divide entre os novos shards',
        'Nada muda para essa chave: ela continua com um dono só, e o desequilíbrio aumenta',
        'O hash consistente distribui a chave entre vários shards',
        'A chave passa a ser replicada automaticamente',
      ],
      answer: 1,
      why: 'Partição divide chaves, não acessos a uma mesma chave. Chave quente pede cache, réplicas daquele shard ou dividir a própria chave.',
    },
    {
      q: 'Por que usar hash consistente em vez de hash % N?',
      options: [
        'Porque ele espalha melhor as chaves quentes',
        'Porque ao mudar o número de shards só ~1/N das chaves troca de dono, em vez de quase todas',
        'Porque ele elimina as buscas em todos os shards',
        'Porque ele é mais rápido de calcular',
      ],
      answer: 1,
      why: 'Com hash % N, mudar N muda o resto de quase toda chave. No anel, um shard novo só pega o trecho dele.',
    },
    {
      q: 'Uma busca sem a chave de partição vai a todos os 20 shards. O que define a latência dela?',
      options: ['O shard mais rápido', 'A média dos shards', 'O shard mais lento dos 20', 'Só o roteador'],
      answer: 2,
      why: 'Ela só termina quando o último responde. Quanto mais shards, maior a chance de um deles estar na cauda naquele instante.',
    },
  ],
};
