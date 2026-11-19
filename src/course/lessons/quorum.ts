import { COL, db, server, spread, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, NodeSpec, Snapshot } from '@/lib/sim/types';

/** Três réplicas iguais, sem líder. Cada uma aguenta bem mais que a carga: o assunto aqui é quem responde, não capacidade. */
const REPLICAS = ['r1', 'r2', 'r3'];
const YS = spread(3, 150);
const REPLICA: NodeParams = { concurrency: 8, serviceMs: 12 };

/** Leituras e escritas em grupos separados, para o painel mostrar cada uma. */
function cluster(coord: NodeParams, replica: Record<string, NodeParams> = {}, down: string[] = []): NodeSpec[] {
  return [
    users('rd', { target: 'c', rps: 150, keys: 300, zipf: 1 }, { label: 'Leituras', group: 'leitura', y: 200 }),
    users('wr', { target: 'c', rps: 40, writeRatio: 1, keys: 300, zipf: 1 }, { label: 'Escritas', group: 'escrita', y: 360 }),
    server('c', { concurrency: 256, serviceMs: 2, queueLimit: 200, replicas: REPLICAS, ...coord }, { label: 'Coordenador' }),
    ...REPLICAS.map((id, i) =>
      db(id, { ...REPLICA, ...(replica[id] ?? {}) }, { label: `Réplica ${i + 1}`, x: COL.data, y: YS[i], down: down.includes(id) }),
    ),
  ];
}

const wSlider = { type: 'slider' as const, node: 'c', param: 'writeQuorum' as const, label: 'W (confirmações por escrita)', min: 1, max: 3, step: 1 };
const rSlider = { type: 'slider' as const, node: 'c', param: 'readQuorum' as const, label: 'R (respostas por leitura)', min: 1, max: 3, step: 1 };
const r3Down = { type: 'down' as const, node: 'r3', label: 'Réplica 3' };

/** A réplica 3 cai por `forMs` a cada `everyMs`. */
const flaps = (everyMs: number, forMs: number, count = 12): ScriptEvent[] =>
  Array.from({ length: count }, (_, i): ScriptEvent[] => [
    { at: 1000 + i * everyMs, label: 'Réplica 3 cai', run: (sim) => sim.setDown('r3', true) },
    { at: 1000 + forMs + i * everyMs, label: 'Réplica 3 volta', run: (sim) => sim.setDown('r3', false) },
  ]).flat();

const errs = (s: Snapshot, g: string) => s.byGroup[g]?.errorRate ?? 100;

export const lesson: Lesson = {
  slug: 'quorum',
  chapter: 'dados',
  title: 'Quórum',
  summary: 'Replicação sem líder: escrever e ler em várias réplicas ao mesmo tempo, e como W e R decidem disponibilidade, leituras velhas e latência.',
  minutes: 15,
  level: 'avançado',
  goals: [
    'Replicação sem líder: toda réplica aceita escrita',
    'W e R: quantas respostas esperar, e o que cada escolha custa',
    'Por que R + W > N evita leituras velhas',
    'Quórum como corte da cauda de latência',
    'Read repair: consertar réplicas atrasadas na leitura',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Escrever em todas',
      body: [
        'Até aqui, toda escrita passava por um primário. Na [[replicação sem líder]], não há primário: o coordenador manda cada escrita para **todas** as réplicas, e cada uma aplica por conta própria.',
        'Mas quantas confirmações esperar antes de dizer "salvo" ao cliente? A escolha mais segura parece ser todas as três. Aos 2 s, a réplica 3 cai. Veja os erros de escrita irem a 100%: falta uma confirmação, e ela não vai chegar. As leituras seguem bem, porque cada uma espera só uma resposta.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Esperar todas as réplicas faz a disponibilidade de escrita ser a da **pior** delas. Mais réplicas, nesse modo, quer dizer mais chances de parar.',
      },
      scenario: { nodes: cluster({ writeQuorum: 3, readQuorum: 1 }) },
      script: [{ at: 2000, label: 'Réplica 3 cai', run: (sim) => sim.setDown('r3', true) }],
      watch: ['errorRate@escrita', 'errorRate@leitura', 'p95@escrita', 'throughput'],
      controls: [r3Down],
      highlight: ['r3'],
    },
    {
      kind: 'solucao',
      title: 'Basta a maioria',
      body: [
        'Com N = 3 réplicas, esperar **W = 2** confirmações deixa uma cair sem parar as escritas. A terceira recebe a escrita também, só não esperamos por ela. Baixe o W para 2.',
        'Agora a réplica 3 cai aos 1 s e volta aos 7 s. Enquanto esteve fora, perdeu todas as escritas desse intervalo, e ninguém as reenvia sozinho. Quando ela volta, uma leitura com **R = 1** que cai nela devolve o valor antigo: olhe **Leituras velhas**.',
      ],
      callout: {
        kind: 'dica',
        text: 'N − W é quantas réplicas podem estar fora sem parar as escritas; N − R, o mesmo para as leituras.',
      },
      scenario: { nodes: cluster({ writeQuorum: 3, readQuorum: 1 }) },
      script: [
        { at: 1000, label: 'Réplica 3 cai', run: (sim) => sim.setDown('r3', true) },
        { at: 7000, label: 'Réplica 3 volta', run: (sim) => sim.setDown('r3', false) },
      ],
      watch: ['errorRate@escrita', 'quorumStaleRate', 'errorRate@leitura', 'p95@escrita'],
      controls: [wSlider],
      highlight: ['r3'],
    },
    {
      kind: 'tecnica',
      title: 'R + W > N',
      body: [
        'Se cada escrita confirmada está em pelo menos W réplicas e cada leitura ouve pelo menos R, e **R + W > N**, os dois grupos sempre têm uma réplica em comum. A leitura pega a versão mais nova entre as respostas, e essa réplica em comum tem a última escrita confirmada.',
        'Mesmo cenário, com W = 2. Suba o R para 2 (2 + 2 > 3): as leituras velhas vão a zero, mesmo com a réplica 3 voltando atrasada. O custo é esperar a segunda resposta mais rápida em vez da primeira, e as leituras passam a parar se duas réplicas caírem.',
      ],
      callout: {
        kind: 'alerta',
        text: 'R + W > N evita ler um valor mais velho que a última escrita **confirmada**. Não resolve tudo: escritas concorrentes na mesma chave ainda precisam de uma regra de conflito, e uma escrita que falhou no meio pode aparecer em umas leituras e não em outras.',
      },
      scenario: { nodes: cluster({ writeQuorum: 2, readQuorum: 1 }) },
      script: [
        { at: 1000, label: 'Réplica 3 cai', run: (sim) => sim.setDown('r3', true) },
        { at: 7000, label: 'Réplica 3 volta', run: (sim) => sim.setDown('r3', false) },
      ],
      watch: ['quorumStaleRate', 'p95@leitura', 'errorRate@leitura', 'errorRate@escrita'],
      controls: [rSlider],
      highlight: ['c'],
    },
    {
      kind: 'experimento',
      title: 'A réplica lenta',
      body: [
        'A réplica 3 não caiu, mas ficou lenta: disco ruim, um vizinho barulhento. Com W = 3, toda escrita espera por ela, e o p95 das escritas segue a cauda da pior máquina.',
        'Baixe o W para 2. O coordenador responde quando as duas mais rápidas confirmam, e a lenta termina depois, sem ninguém esperar. O quórum não serve só para tolerar falhas: ele **corta a cauda** de latência.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Esperar as k mais rápidas de N é uma defesa geral contra cauda. A mesma ideia aparece em pedidos "hedged": mandar a mesma consulta a dois servidores e usar a primeira resposta.',
      },
      scenario: { nodes: cluster({ writeQuorum: 3, readQuorum: 1 }, { r3: { serviceMs: 30 } }) },
      watch: ['p95@escrita', 'p95@leitura', 'errorRate@escrita', 'quorumStaleRate'],
      controls: [wSlider, { type: 'slider', node: 'r3', param: 'serviceMs', label: 'Tempo da réplica 3', min: 12, max: 40, step: 2, unit: 'ms' }],
      highlight: ['r3'],
    },
    {
      kind: 'tecnica',
      title: 'Consertar ao ler',
      body: [
        'A réplica que voltou continua velha até alguém reescrever cada chave que ela perdeu. Uma saída é o [[read repair]]: o coordenador compara as versões que as réplicas devolveram numa leitura e reescreve a mais nova nas que estavam atrasadas.',
        'Aqui a réplica 3 cai por 4 s a cada 12 s, com W = 2 e R = 1. Ligue o read repair e compare o pico de leituras velhas depois de cada volta: as chaves populares se consertam logo, porque são lidas o tempo todo. As raras continuam velhas até alguém lê-las.',
      ],
      callout: {
        kind: 'dica',
        text: 'Para as chaves que ninguém lê, bancos sem líder rodam uma anti-entropia em segundo plano, que compara as réplicas por resumos (árvores de Merkle) e copia só o que difere.',
      },
      scenario: { nodes: cluster({ writeQuorum: 2, readQuorum: 1, readRepair: false }) },
      script: flaps(12_000, 4000),
      watch: ['quorumStaleRate', 'dbRps', 'p95@leitura', 'errorRate@escrita'],
      controls: [{ type: 'toggle', node: 'c', param: 'readRepair', label: 'Read repair' }],
      highlight: ['r3'],
    },
    {
      kind: 'desafio',
      title: 'Escolha W e R',
      body: [
        'A réplica 3 está instável: cai por 2 s a cada 4 s. A réplica 2 está lenta. A configuração atual espera todas as réplicas na escrita e uma só na leitura.',
        'Escolha W e R para que escritas e leituras não falhem e nenhuma leitura volte velha.',
      ],
      callout: { kind: 'dica', text: 'Escreva as três condições: N − W ≥ 1, N − R ≥ 1 e R + W > N. Quantos pares cabem com N = 3?' },
      scenario: { nodes: cluster({ writeQuorum: 3, readQuorum: 1 }, { r2: { serviceMs: 30 } }) },
      script: flaps(4000, 2000, 45),
      watch: ['errorRate@escrita', 'errorRate@leitura', 'quorumStaleRate', 'p95@escrita'],
      controls: [wSlider, rSlider],
      challenge: {
        goal: 'Com a réplica 3 caindo e voltando, erros de escrita e de leitura abaixo de 1% e nenhuma leitura velha.',
        conditions: [
          // antes da primeira volta da réplica 3 ela ainda não perdeu nada: só vale depois dela (aquecimento 3 s + volta aos 3 s)
          { label: 'depois que a réplica 3 volta', test: (s) => s.t >= 3000 + 3000 },
          { label: 'erros (escritas) < 1%', test: (s) => errs(s, 'escrita') < 1 },
          { label: 'erros (leituras) < 1%', test: (s) => errs(s, 'leitura') < 1 },
          { label: 'leituras velhas = 0%', test: (s) => s.quorumStaleRate === 0 },
        ],
        holdMs: 6000,
        solution: [
          { node: 'c', param: 'writeQuorum', value: 2 },
          { node: 'c', param: 'readQuorum', value: 2 },
        ],
        wrong: [
          [],
          [{ node: 'c', param: 'writeQuorum', value: 2 }],
          [{ node: 'c', param: 'writeQuorum', value: 1 }],
          [
            { node: 'c', param: 'writeQuorum', value: 1 },
            { node: 'c', param: 'readQuorum', value: 3 },
          ],
          [{ node: 'c', param: 'readQuorum', value: 2 }],
        ],
      },
      highlight: ['c'],
    },
  ],
  quiz: [
    {
      q: 'Com N = 3 réplicas e W = 3, o que acontece com as escritas quando uma réplica cai?',
      options: ['Ficam mais lentas', 'Falham todas, porque falta uma confirmação', 'Vão só para as outras duas', 'Viram leituras velhas'],
      answer: 1,
      why: 'W = N exige que todas confirmem. Com uma fora, nenhuma escrita junta as confirmações necessárias.',
    },
    {
      q: 'N = 5. Qual par de W e R garante que toda leitura veja a última escrita confirmada e tolera 2 réplicas fora em leituras e escritas?',
      options: ['W = 2, R = 2', 'W = 3, R = 3', 'W = 5, R = 1', 'W = 1, R = 5'],
      answer: 1,
      why: '3 + 3 > 5, então os grupos se cruzam; e 5 − 3 = 2 réplicas podem cair. W = 2, R = 2 não se cruzam; W = 5 ou R = 5 não toleram nenhuma falha.',
    },
    {
      q: 'Por que W = 2 de 3 deixa as escritas mais rápidas que W = 3 quando uma réplica está lenta?',
      options: [
        'Porque a escrita vai para menos réplicas',
        'Porque o coordenador responde quando as duas mais rápidas confirmam, sem esperar a lenta',
        'Porque a réplica lenta é desligada',
        'Porque as leituras ficam mais leves',
      ],
      answer: 1,
      why: 'A escrita ainda vai às três. A diferença é só por quem se espera: a k-ésima resposta mais rápida em vez da última.',
    },
    {
      q: 'Uma réplica voltou depois de 1 minuto fora. Com read repair, quais chaves dela ficam certas primeiro?',
      options: ['As mais antigas', 'As mais lidas', 'As mais escritas', 'Todas ao mesmo tempo'],
      answer: 1,
      why: 'O read repair só age quando alguém lê a chave. As populares se consertam logo; as raras dependem da anti-entropia em segundo plano.',
    },
  ],
};
