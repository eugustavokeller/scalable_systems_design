import { COL, db, server, spread, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';
import { MACHINES } from '@/lib/sim/machines';

/** App folgado: aqui o gargalo é sempre o banco. */
const APP: NodeParams = { concurrency: 64, serviceMs: 5 };
/** Cada banco aguenta ~160 leituras/s (escritas custam o dobro). */
const DB: NodeParams = { concurrency: 4, serviceMs: 25 };

const primary = (y = 280) => db('primary', DB, { label: 'Primário', x: COL.cache, y });

/** Réplicas r1..rn na coluna de dados, todas copiando o primário. */
function replicas(n: number, lagMs: number, down: string[] = []): NodeSpec[] {
  const ys = spread(n, 150);
  return Array.from({ length: n }, (_, i) => {
    const id = `r${i + 1}`;
    return db(id, { ...DB, replicaOf: 'primary', lagMs }, { label: `Réplica ${i + 1}`, x: COL.data, y: ys[i], down: down.includes(id) });
  });
}

/** users → app → (leituras: réplicas, escritas: primário). */
function cluster(client: NodeParams, n: number, lagMs: number, down: string[] = []): NodeSpec[] {
  const reps = replicas(n, lagMs, down);
  return [
    users('users', { target: 'app', ...client }),
    server('app', { ...APP, readFrom: reps.map((r) => r.id), writeTo: 'primary' }, { label: 'App' }),
    primary(),
    ...reps,
  ];
}

const rpsSlider = (max: number) => ({
  type: 'slider' as const,
  node: 'users',
  param: 'rps' as const,
  label: 'Pedidos por segundo',
  min: 50,
  max,
  step: 10,
  unit: '/s',
});

const writeSlider = (max: number) => ({
  type: 'slider' as const,
  node: 'users',
  param: 'writeRatio' as const,
  label: 'Fração de escritas',
  min: 0,
  max,
  step: 0.05,
});

export const lesson: Lesson = {
  slug: 'replicacao',
  chapter: 'dados',
  title: 'Replicação',
  summary: 'Cópias do banco para dividir as leituras, e o preço de ler uma cópia que ainda não sabe da última escrita.',
  minutes: 14,
  level: 'intermediário',
  goals: [
    'Por que réplicas de leitura escalam leituras, mas não escritas',
    'Replicação assíncrona, atraso e leituras velhas',
    'O problema de ler a própria escrita',
    'Planejar capacidade para quando uma réplica cai',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Um banco para tudo',
      body: [
        'Um único banco atende leituras e escritas. Ele aguenta cerca de **160 consultas por segundo**; o app, bem mais que isso. Suba a carga e o banco satura primeiro: fila, timeouts e erros.',
        'O tráfego é 95% leitura. Cache ajuda quando o acesso é concentrado, mas aqui queremos que **qualquer** leitura escale, inclusive a da cauda longa que nenhum cache cobre.',
      ],
      callout: { kind: 'alerta', text: 'Um banco maior compra tempo, não solução: há um teto de máquina, e ele continua sendo um ponto único de falha.' },
      scenario: {
        nodes: [
          users('users', { target: 'app', rps: 200, writeRatio: 0.05 }),
          server('app', { ...APP, downstream: 'primary' }, { label: 'App' }),
          primary(),
        ],
      },
      watch: ['p95', 'errorRate', 'dbRps', 'throughput'],
      controls: [rpsSlider(300)],
      highlight: ['primary'],
      resources: ['primary'],
    },
    {
      kind: 'solucao',
      title: 'Réplicas de leitura',
      body: [
        'Toda escrita continua indo para o [[primário]]. Ele registra cada mudança num log e envia esse log para as [[réplicas de leitura]], que aplicam as mesmas mudanças e passam a ter uma cópia dos dados.',
        'O app separa o tráfego: **escritas → primário**, **leituras → réplicas** (em rodízio). Com duas réplicas, a mesma carga que derrubava o banco agora sobra. Suba os pedidos e encontre o novo limite.',
      ],
      callout: { kind: 'ideia', text: 'Cada réplica adiciona capacidade de leitura quase linearmente. O custo também cresce linearmente: veja o custo por mês.' },
      scenario: { nodes: cluster({ rps: 200, writeRatio: 0.05 }, 2, 150) },
      watch: ['p95', 'errorRate', 'dbRps', 'cost'],
      controls: [rpsSlider(500)],
      highlight: ['r1', 'r2'],
    },
    {
      kind: 'desafio',
      title: 'Leituras demais para uma réplica',
      body: [
        'A carga subiu para 360 pedidos/s e só a **Réplica 1** está no pool: ela recebe todas as leituras e afoga, enquanto o primário quase não trabalha. As réplicas 2 e 3 já foram criadas e sincronizadas, mas estão desligadas.',
        'Ponha réplicas no ar até a latência voltar ao normal. Faça a conta antes de clicar: cada réplica aguenta ~160 leituras/s.',
      ],
      callout: { kind: 'dica', text: 'Dimensione para trabalhar abaixo de ~70% de uso. Perto de 100%, a fila (e o p95) cresce muito mais rápido que a carga.' },
      scenario: { nodes: cluster({ rps: 360, writeRatio: 0.05 }, 3, 150, ['r2', 'r3']) },
      watch: ['p95', 'errorRate', 'dbRps', 'cost'],
      controls: [
        { type: 'down', node: 'r1', label: 'Réplica 1' },
        { type: 'down', node: 'r2', label: 'Réplica 2' },
        { type: 'down', node: 'r3', label: 'Réplica 3' },
      ],
      challenge: {
        goal: 'Deixe o p95 abaixo de 200 ms sem erros.',
        conditions: [
          { label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'r2', param: 'down', value: false },
          { node: 'r3', param: 'down', value: false },
        ],
      },
    },
    {
      kind: 'tecnica',
      title: 'Atraso de replicação e leituras velhas',
      body: [
        'Na [[replicação assíncrona]], o primário confirma a escrita assim que a grava e só depois a envia às réplicas. Durante esse intervalo, o [[atraso de replicação]], uma réplica responde com o valor antigo: uma [[leitura velha]].',
        'Aumente o atraso e as escritas e veja a fração de leituras velhas subir. Chaves populares sofrem mais: são escritas com frequência **e** lidas logo em seguida.',
        'O caso que mais irrita o usuário é ler a própria escrita: ele salva o perfil, a página recarrega numa réplica atrasada e mostra o nome antigo. A garantia de [[read-your-writes]] resolve isso, por exemplo lendo do primário por alguns segundos depois de uma escrita daquele usuário.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Replicação síncrona zera o atraso, mas cada escrita passa a esperar a réplica mais lenta, e uma réplica fora do ar trava as escritas. Quase sempre se aceita a [[consistência eventual]] e se protegem só os fluxos sensíveis.',
      },
      scenario: { nodes: cluster({ rps: 250, writeRatio: 0.1, zipf: 0.8 }, 3, 300) },
      watch: ['staleRate', 'p95', 'dbRps'],
      controls: [
        { type: 'slider', node: 'r1', param: 'lagMs', label: 'Atraso da Réplica 1', min: 0, max: 2000, step: 50, unit: ' ms' },
        { type: 'slider', node: 'r2', param: 'lagMs', label: 'Atraso da Réplica 2', min: 0, max: 2000, step: 50, unit: ' ms' },
        { type: 'slider', node: 'r3', param: 'lagMs', label: 'Atraso da Réplica 3', min: 0, max: 2000, step: 50, unit: ' ms' },
        writeSlider(0.3),
      ],
      highlight: ['primary', 'r1', 'r2', 'r3'],
    },
    {
      kind: 'experimento',
      title: 'Quando uma réplica cai',
      body: [
        'O app só manda leituras para réplicas vivas. Derrube a Réplica 1: as outras duas absorvem a fatia dela e o sistema segue. Derrube mais uma e a última réplica recebe tudo sozinha.',
        'Agora derrube o **primário**. As leituras continuam funcionando, mas toda escrita falha. Promover uma réplica a primário, o [[failover]], resolve, só que a réplica escolhida pode não ter recebido as últimas escritas, e elas se perdem.',
      ],
      callout: { kind: 'dica', text: 'Planeje para N−1: com uma réplica a menos, as restantes precisam aguentar o pico sozinhas.' },
      scenario: { nodes: cluster({ rps: 300, writeRatio: 0.1 }, 3, 150) },
      watch: ['errorRate', 'p95', 'throughput', 'dbRps'],
      controls: [
        { type: 'down', node: 'r1', label: 'Réplica 1' },
        { type: 'down', node: 'r2', label: 'Réplica 2' },
        { type: 'down', node: 'r3', label: 'Réplica 3' },
        { type: 'down', node: 'primary', label: 'Primário' },
      ],
    },
    {
      kind: 'problema',
      title: 'Escritas não escalam com réplicas',
      body: [
        'Toda réplica precisa aplicar **todas** as escritas, então adicionar réplicas não divide o trabalho de escrita: ele continua inteiro no primário. Cada escrita custa ao banco o dobro de uma leitura.',
        'Suba a fração de escritas. As réplicas ficam ociosas enquanto o primário satura e a latência de todo o sistema dispara, porque o app espera pelas escritas lentas.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Para escalar escritas é preciso dividir os **dados**, não copiá-los: cada primário fica com uma fatia das chaves. Isso é [[sharding]], e traz seus próprios problemas.',
      },
      scenario: { nodes: cluster({ rps: 300, writeRatio: 0.1 }, 3, 150) },
      watch: ['p95', 'errorRate', 'throughput', 'dbRps'],
      controls: [writeSlider(0.6)],
      highlight: ['primary'],
      resources: ['primary'],
    },
    {
      kind: 'experimento',
      title: 'A réplica mais fraca',
      body: [
        'Para economizar, a réplica 2 foi criada numa máquina menor: 1 vCPU, contra 4 da réplica 1. O app continua dividindo as leituras em rodízio, metade para cada uma, sem saber disso.',
        'A réplica 2 trabalha com a CPU acima de 100% e vira o [[gargalo]]: metade das leituras espera nela, a fila transborda e o sistema todo passa a dar timeout, com a réplica 1 folgada. Troque a máquina da réplica 2 para a média e veja o p95 voltar. A outra saída seria um balanceamento que pese a capacidade de cada réplica.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Num rodízio, o conjunto anda no ritmo do membro mais lento. Réplicas devem ter a mesma máquina, ou o roteamento precisa saber que não têm.',
      },
      scenario: {
        nodes: cluster({ rps: 240, writeRatio: 0 }, 2, 0).map((n) =>
          n.id === 'r1' ? { ...n, params: { ...n.params, machine: 'medium' } } : n.id === 'r2' ? { ...n, params: { ...n.params, machine: 'micro' } } : n,
        ),
      },
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      controls: [
        {
          type: 'select',
          node: 'r2',
          param: 'machine',
          label: 'Máquina da réplica 2',
          options: MACHINES.map((m) => ({ value: m.id, label: `${m.label} · US$ ${m.costPerMonth}` })),
        },
      ],
      highlight: ['r2'],
      resources: ['r1', 'r2'],
    },
  ],
  quiz: [
    {
      q: 'Seu sistema é 50% escrita e o primário está saturado. Adicionar três réplicas de leitura vai…',
      options: [
        'Dividir a carga de escrita por quatro',
        'Aliviar só as leituras; as escritas continuam todas no primário',
        'Eliminar o atraso de replicação',
        'Tornar o primário redundante, sem custo de escrita',
      ],
      answer: 1,
      why: 'Toda réplica aplica todas as escritas. Réplicas dividem leituras; para dividir escritas é preciso particionar os dados (sharding).',
    },
    {
      q: 'Um usuário altera o e-mail e, ao recarregar a página, vê o e-mail antigo. Causa mais provável?',
      options: [
        'O cache do navegador',
        'A leitura foi para uma réplica que ainda não aplicou a escrita',
        'O primário perdeu a escrita',
        'O balanceador mandou para o servidor errado',
      ],
      answer: 1,
      why: 'Com replicação assíncrona, a réplica fica alguns milissegundos (ou segundos) atrás do primário. É a violação clássica de read-your-writes.',
    },
    {
      q: 'Por que não usar sempre replicação síncrona e acabar com as leituras velhas?',
      options: [
        'Porque ela não funciona em bancos relacionais',
        'Porque ela dobra o custo das leituras',
        'Porque cada escrita espera as réplicas, ficando mais lenta e travando se uma réplica cair',
        'Porque réplicas síncronas não podem servir leituras',
      ],
      answer: 2,
      why: 'Síncrona troca atraso de leitura por latência e disponibilidade de escrita: o primário só confirma quando as réplicas confirmam.',
    },
    {
      q: 'Três réplicas trabalham a 80% de uso no pico. Uma delas cai. O que esperar?',
      options: [
        'Nada, o app ignora réplicas mortas',
        'As outras duas passam de 100% e a latência explode',
        'O primário assume as leituras automaticamente sem impacto',
        'As escritas param',
      ],
      answer: 1,
      why: 'A fatia da réplica morta vai para as outras duas: 80% × 3/2 = 120%. Sem folga para N−1, uma falha vira sobrecarga.',
    },
  ],
};
