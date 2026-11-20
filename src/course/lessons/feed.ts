import { COL, cache, db, queue, server, spread, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec, Scenario } from '@/lib/sim/types';

/**
 * Estudo de caso (roteiro 4): o feed de uma rede social. Quem lê quer a timeline rápida; quem posta
 * quer que os seguidores vejam logo. Posts de celebridade são pedidos `heavy` (milhões de seguidores).
 */
const FOLLOW = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
const FY = spread(6, 70);

/** Fan-out na leitura: a timeline busca os posts de quem você segue em cada partição e junta. */
const pull = (rps = 300): Scenario => ({
  nodes: [
    users('leit', { target: 'tl', rps }, { label: 'Quem lê', group: 'leitura', y: 200 }),
    server('tl', { concurrency: 128, serviceMs: 5, queueLimit: 200, fanout: FOLLOW }, { label: 'Timeline' }),
    ...FOLLOW.map((id, i) =>
      db(id, { concurrency: 16, serviceMs: 12, stallRatio: 0.02, stallMs: 300 }, { label: `Posts ${i + 1}`, x: COL.data, y: FY[i] }),
    ),
  ],
});

interface Push {
  readers?: number;
  posts?: number;
  celeb?: number;
  workers?: number;
  tl?: NodeParams;
  writer?: NodeParams;
}
/** Fan-out na escrita: cada post é copiado para a timeline de cada seguidor por workers; ler é um acerto de cache. */
const push = (o: Push = {}): Scenario => {
  const nodes: NodeSpec[] = [
    users('leit', { target: 'tl', rps: o.readers ?? 300, keys: 5000, zipf: 1.1 }, { label: 'Quem lê', group: 'leitura', y: 150 }),
    users('aut', { target: 'posts', rps: o.posts ?? 20, heavyRatio: o.celeb ?? 0 }, { label: 'Quem posta', group: 'post', y: 420 }),
    server('tl', { concurrency: 128, serviceMs: 3, queueLimit: 200, fanout: ['tlc', 'celeb'], fanoutCount: 1, ...o.tl }, { label: 'Timeline', y: 150 }),
    cache('tlc', { capacity: 5000, ttlMs: 60_000, downstream: 'tldb' }, { label: 'Timelines prontas', y: 90 }),
    db('tldb', { concurrency: 16, serviceMs: 15 }, { label: 'Banco de timelines', y: 90 }),
    db('celeb', { concurrency: 16, serviceMs: 15 }, { label: 'Posts de celebridades', x: COL.cache, y: 240 }),
    server('posts', { concurrency: 32, serviceMs: 10, downstream: 'fan', heavyBypass: false, ...o.writer }, { label: 'API de posts', y: 420 }),
    queue('fan', { worker: 'fw' }, { label: 'Fila de fan-out', y: 420 }),
    worker('fw', { concurrency: o.workers ?? 8, serviceMs: 40, heavyFactor: 1000, costPerSlot: 90 }, { label: 'Workers de fan-out', y: 420 }),
  ];
  return { nodes, windowMs: 10_000 };
};

const bypass = { type: 'toggle' as const, node: 'posts', param: 'heavyBypass' as const, label: 'Celebridades sem fan-out' };
const merge = { type: 'slider' as const, node: 'tl', param: 'fanoutCount' as const, label: 'Fontes da timeline (prontas + celebridades)', min: 1, max: 2, step: 1 };

export const lesson: Lesson = {
  slug: 'feed',
  chapter: 'casos',
  title: 'Projeto: o feed de uma rede social',
  summary: 'Montar a timeline na leitura ou na escrita? Um projeto de ponta a ponta: o custo de cada escolha, o problema da celebridade com milhões de seguidores e o modelo híbrido que as redes grandes usam.',
  minutes: 15,
  level: 'avançado',
  goals: [
    'Estimar leituras e escritas de um feed',
    'Fan-out na leitura: a cauda de juntar muitas fontes',
    'Fan-out na escrita: ler fica barato, postar fica caro',
    'Celebridades e o modelo híbrido',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Montar na hora de ler',
      body: [
        'Uma rede social com 300 aberturas de timeline por segundo e 20 posts por segundo: leitura é 15 vezes mais frequente que escrita. A forma mais simples de montar a timeline é na hora de ler: buscar os posts recentes de quem você segue, em cada partição de posts, e juntar.',
        'Cada abertura pergunta a 6 partições e espera a mais lenta. Cada partição pausa de vez em quando (2% dos pedidos levam 300 ms a mais), e com 6 delas a pausa rara de cada uma vira a cauda de todo mundo: olhe o p95 da leitura. E os bancos recebem 6 consultas por leitura.',
      ],
      callout: {
        kind: 'dica',
        text: 'Conta de entrevista: 300 leituras/s × 6 partições = 1.800 consultas/s, só para ler. A chance de pegar ao menos uma pausa é 1 − 0,98⁶ ≈ 11%, então o p95 já fica na pausa.',
      },
      scenario: pull(),
      watch: ['p95@leitura', 'p50@leitura', 'dbRps', 'errorRate'],
      highlight: ['tl'],
    },
    {
      kind: 'solucao',
      title: 'Montar na hora de postar',
      body: [
        'Invertendo: quando alguém posta, workers copiam o post para a timeline pronta de cada seguidor. Ler vira buscar uma lista já montada, que quase sempre está no cache. É o [[fan-out na escrita]].',
        'O p95 da leitura cai para dezenas de ms. O custo mudou de lugar: cada post vira um job na fila, e o **Tempo do job** mostra quanto um post leva para aparecer para todos os seguidores. Com contas normais (umas centenas de seguidores), isso leva frações de segundo.',
      ],
      callout: { kind: 'ideia', text: 'É a troca clássica entre trabalho na leitura e trabalho na escrita. Como lê-se muito mais do que se escreve, pagar na escrita costuma compensar.' },
      scenario: push(),
      watch: ['p95@leitura', 'jobLatency', 'backlog', 'hitRate'],
      highlight: ['fw', 'tlc'],
    },
    {
      kind: 'problema',
      title: 'A celebridade posta',
      body: [
        'Agora, de vez em quando, uma celebridade posta. Ela tem milhões de seguidores: um post dela vira milhões de cópias, e um worker leva ~40 s nisso. Somando todas as celebridades da rede, chega um post desses a cada 2,5 s, e isso ocupa mais workers do que existem.',
        'Olhe a fila e o tempo do job: crescem sem parar. E não é só a celebridade que atrasa. Os posts de todo mundo esperam na mesma fila, atrás das cópias dela.',
      ],
      callout: { kind: 'alerta', text: 'Fan-out na escrita tem custo proporcional ao número de seguidores. A distribuição de seguidores é extremamente desigual, então o pior caso domina.' },
      scenario: push({ celeb: 0.02 }),
      warmupMs: 10_000,
      watch: ['jobLatency', 'backlog', 'p95@leitura', 'throughput@post'],
      highlight: ['fan', 'fw'],
    },
    {
      kind: 'tecnica',
      title: 'Híbrido',
      body: [
        'A saída das redes grandes é misturar os dois modelos: contas comuns fazem fan-out na escrita; celebridades não. O post da celebridade só é gravado, e na hora de ler a timeline junta a lista pronta com os posts recentes das poucas celebridades que você segue.',
        'Ligue **Celebridades sem fan-out** e suba as fontes da timeline para 2. A fila esvazia e os posts comuns voltam a chegar em frações de segundo. A leitura fica um pouco mais cara, porque agora pergunta a duas fontes.',
      ],
      callout: { kind: 'dica', text: 'O limite entre "comum" e "celebridade" é um parâmetro de negócio: alguns milhares ou dezenas de milhares de seguidores, ajustado olhando a fila.' },
      scenario: push({ celeb: 0.02 }),
      warmupMs: 10_000,
      watch: ['jobLatency', 'backlog', 'p95@leitura', 'throughput@post'],
      controls: [bypass, merge],
      highlight: ['posts', 'tl'],
    },
    {
      kind: 'desafio',
      title: 'O feed no ar',
      body: [
        'Dia normal da rede: 400 aberturas de timeline e 30 posts por segundo, e um post de celebridade a cada ~2 s. Hoje está tudo em fan-out na escrita, com 12 workers (US$ 90 cada), e a fila não para de crescer.',
        'Deixe a leitura rápida, os posts aparecendo em menos de 2 s sem esquecer os posts das celebridades na timeline, e com a conta mensal abaixo de US$ 1.600.',
      ],
      callout: { kind: 'dica', text: 'Mais workers não vencem uma celebridade: cada post dela segura um worker por 40 s. Mude o desenho, depois veja quantos workers sobram.' },
      scenario: push({ readers: 400, posts: 30, celeb: 0.02, workers: 12 }),
      watch: ['p95@leitura', 'jobLatency', 'backlog', 'cost'],
      controls: [bypass, merge, { type: 'slider', node: 'fw', param: 'concurrency', label: 'Workers de fan-out', min: 1, max: 24, step: 1 }],
      challenge: {
        goal: 'Leitura com p95 abaixo de 150 ms, timeline consultando as celebridades, tempo do job (p95) abaixo de 2 s e custo abaixo de US$ 1.600 por mês.',
        conditions: [
          { label: 'p95 (leituras) < 150 ms', test: (s) => (s.byGroup.leitura?.p95 ?? Infinity) < 150 },
          { label: 'tempo do job p95 < 2 s', test: (s) => s.jobLatency != null && s.jobLatency < 2000 },
          { label: 'timeline busca as celebridades', test: (s) => (s.nodes.celeb?.rps ?? 0) > 100 },
          { label: 'custo < US$ 1.600', test: (s) => s.cost < 1600 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'posts', param: 'heavyBypass', value: true },
          { node: 'tl', param: 'fanoutCount', value: 2 },
          { node: 'fw', param: 'concurrency', value: 4 },
        ],
        wrong: [
          [],
          [{ node: 'fw', param: 'concurrency', value: 24 }],
          [
            { node: 'posts', param: 'heavyBypass', value: true },
            { node: 'fw', param: 'concurrency', value: 4 },
          ],
          [
            { node: 'posts', param: 'heavyBypass', value: true },
            { node: 'tl', param: 'fanoutCount', value: 2 },
          ],
        ],
      },
      highlight: ['posts', 'tl', 'fw'],
    },
  ],
  quiz: [
    {
      q: 'Num feed, por que fazer o fan-out na escrita costuma compensar?',
      options: [
        'Porque postar é mais frequente que ler',
        'Porque ler é muito mais frequente que postar, e o trabalho pago na escrita é reaproveitado em todas as leituras',
        'Porque elimina a fila',
        'Porque não precisa de cache',
      ],
      answer: 1,
      why: 'Montar a timeline uma vez por post e lê-la muitas vezes sai mais barato que montá-la a cada abertura.',
    },
    {
      q: 'Qual é o problema da celebridade no fan-out na escrita?',
      options: [
        'Os posts dela são maiores',
        'Um post vira milhões de cópias, segura workers por muito tempo e atrasa os posts de todos',
        'Ela posta mais que todo mundo',
        'O cache não guarda os posts dela',
      ],
      answer: 1,
      why: 'O custo da escrita é proporcional aos seguidores. Com milhões, um só post domina a fila compartilhada.',
    },
    {
      q: 'No modelo híbrido, o que acontece quando você abre a timeline?',
      options: [
        'O sistema monta tudo na hora, de todas as contas que você segue',
        'A timeline pronta é lida e juntada com os posts recentes das celebridades que você segue',
        'Só aparecem posts das celebridades',
        'A leitura espera o fan-out terminar',
      ],
      answer: 1,
      why: 'Contas comuns já estão na lista pronta; as poucas celebridades são buscadas na leitura.',
    },
  ],
};
