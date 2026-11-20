import { COL, cache, queue, server, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Projeto (roteiro 5): streaming de vídeo. Quem assiste baixa segmentos de poucos segundos (~1 MB);
 * quem publica envia o vídeo, que precisa ser transcodificado em várias resoluções antes de ir ao ar.
 */
interface Opts {
  view?: string;
  views?: number;
  ups?: number;
  cdn?: NodeParams;
  tc?: NodeParams;
  kb?: number;
}
const video = (o: Opts = {}): Scenario => ({
  windowMs: 6000,
  nodes: [
    users('ver', { target: o.view ?? 'origem', rps: o.views ?? 400, respKb: o.kb ?? 1000, keys: 2500, zipf: 1.1, timeoutMs: 4000 }, { label: 'Quem assiste (segmentos)', group: 'download', y: 160 }),
    users('pub', { target: 'ingest', rps: o.ups ?? 0, writeRatio: 1, keys: 1_000_000, zipf: 0.3 }, { label: 'Quem publica', group: 'post', y: 420 }),
    cache('cdn', { capacity: 2500, ttlMs: 300_000, downstream: 'origem', netMbps: 40_000, ...o.cdn }, { label: 'CDN', y: 160 }),
    server('origem', { concurrency: 64, serviceMs: 10, netMbps: 500, costPerMonth: 400 }, { label: 'Origem (storage de segmentos)', x: COL.data, y: 160 }),
    server('ingest', { concurrency: 32, serviceMs: 20, downstream: 'tq' }, { label: 'Ingestão', y: 420 }),
    queue('tq', { worker: 'tc' }, { label: 'Fila de transcodificação', x: COL.cache, y: 420 }),
    worker('tc', { concurrency: 4, serviceMs: 3000, costPerSlot: 60, ...o.tc }, { label: 'Transcodificadores', x: COL.data, y: 420 }),
  ],
});
const viewSelect = {
  type: 'select' as const,
  node: 'ver',
  param: 'target' as const,
  label: 'De onde saem os segmentos',
  options: [
    { value: 'origem', label: 'Direto da origem' },
    { value: 'cdn', label: 'CDN na frente da origem' },
  ],
};
const tcSlider = { type: 'slider' as const, node: 'tc', param: 'concurrency' as const, label: 'Transcodificadores (US$ 60 cada)', min: 1, max: 32, step: 1 };

export const lesson: Lesson = {
  slug: 'streaming',
  chapter: 'casos',
  title: 'Projeto: streaming de vídeo',
  summary: 'Vídeo é o tráfego mais pesado da internet. Segmentos pela CDN, bitrate que se adapta à rede, o catálogo de cauda longa e a fila de transcodificação entre o upload e o play.',
  minutes: 14,
  level: 'intermediário',
  goals: [
    'Vídeo em segmentos e a banda da origem',
    'CDN: o que fica perto do espectador',
    'Bitrate adaptativo e catálogo de cauda longa',
    'Transcodificação como fila de trabalho pesado',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Todo mundo na origem',
      body: [
        'Um vídeo não é baixado inteiro: o player pede **segmentos** de poucos segundos (HLS, DASH), cada um com ~1 MB em 1080p. Com 400 segmentos por segundo, são ~3,2 Gbps saindo da origem, que tem uma placa de 500 Mbps.',
        'A banda acaba, cada segmento leva segundos para chegar, e o player fica esperando: é o círculo girando na tela. Olhe o p95 dos segmentos e as barras de rede da origem.',
      ],
      callout: { kind: 'ideia', text: 'Um segmento que chega depois do anterior acabar de tocar é uma travada. Por isso o p95 do segmento importa mais do que a média.' },
      scenario: video(),
      watch: ['p95@download', 'errorRate@download', 'throughput@download', 'hitRate'],
      resources: ['origem'],
      highlight: ['origem'],
    },
    {
      kind: 'solucao',
      title: 'Os segmentos na borda',
      body: [
        'Segmentos de vídeo são o caso perfeito para CDN: imutáveis (um segmento nunca muda), pedidos por muita gente e grandes. Ponha a CDN na frente da origem.',
        'A taxa de acerto sobe acima de 90%: os vídeos populares saem da borda, e a origem só recebe o primeiro pedido de cada segmento em cada borda. O p95 cai para perto do tempo da rede.',
      ],
      callout: { kind: 'dica', text: 'Como os segmentos não mudam, o TTL pode ser de dias. O que muda é a playlist (a lista de segmentos), que tem TTL curto em transmissões ao vivo.' },
      scenario: video(),
      watch: ['p95@download', 'errorRate@download', 'hitRate', 'throughput@download'],
      controls: [viewSelect],
      resources: ['origem'],
      highlight: ['cdn'],
    },
    {
      kind: 'experimento',
      title: 'Qualidade e cauda longa',
      body: [
        'Dois botões mudam a conta. A **qualidade**: um segmento 4K tem ~4 MB, quatro vezes o 1080p; o player com bitrate adaptativo escolhe a qualidade que a rede do espectador aguenta. E o **catálogo**: se a borda guarda poucos segmentos, os vídeos menos vistos (a cauda longa) sempre vão à origem.',
        'Aumente o tamanho dos segmentos e veja a origem voltar a apertar nas falhas do cache. Depois reduza o espaço da borda e veja a taxa de acerto cair junto.',
      ],
      callout: { kind: 'alerta', text: 'Grandes plataformas colocam caches dentro dos provedores de internet, já com o catálogo popular da região copiado de madrugada, porque nem a CDN pública dá conta da banda.' },
      scenario: video({ view: 'cdn' }),
      watch: ['p95@download', 'hitRate', 'errorRate@download', 'throughput@download'],
      controls: [
        { type: 'slider', node: 'ver', param: 'respKb', label: 'Tamanho do segmento', min: 250, max: 4000, step: 250, unit: 'KB' },
        { type: 'slider', node: 'cdn', param: 'capacity', label: 'Segmentos que a borda guarda', min: 100, max: 2500, step: 100 },
      ],
      resources: ['origem'],
      highlight: ['cdn'],
    },
    {
      kind: 'tecnica',
      title: 'Do upload ao play',
      body: [
        'Quem publica envia um arquivo só, mas o player precisa de várias resoluções e de segmentos. A **transcodificação** faz isso, e é cara: ~3 s de máquina por vídeo curto aqui, horas para um filme. Ela vai para uma fila, com workers dedicados (muitas vezes com GPU).',
        'Chegam 2 vídeos por segundo e há 4 transcodificadores: dão conta de ~1,3 por segundo. A fila cresce e o tempo até o vídeo ir ao ar (o tempo do job) dispara. Dimensione os transcodificadores pela lei de Little: 2/s × 3 s = 6 em paralelo, mais folga.',
      ],
      callout: { kind: 'dica', text: 'Dividir o vídeo em pedaços e transcodificar em paralelo encurta muito o tempo de um vídeo longo. É fan-out de trabalho, seguido de juntar as partes.' },
      scenario: video({ view: 'cdn', ups: 2 }),
      warmupMs: 10_000,
      watch: ['jobLatency', 'backlog', 'cost', 'p95@download'],
      controls: [tcSlider],
      highlight: ['tc'],
    },
    {
      kind: 'desafio',
      title: 'A plataforma no ar',
      body: [
        'Noite de estreia: 500 segmentos por segundo para quem assiste e 1,8 vídeo novo por segundo para transcodificar. Os segmentos saem da origem e há 4 transcodificadores.',
        'Ninguém pode ver o vídeo travar, e um vídeo novo tem que entrar no ar em menos de 8 s, sem gastar mais de US$ 2.000 por mês.',
      ],
      callout: { kind: 'dica', text: 'Dois gargalos independentes: a banda de quem assiste e as máquinas de quem publica.' },
      scenario: video({ views: 500, ups: 1.8 }),
      warmupMs: 10_000,
      watch: ['p95@download', 'jobLatency', 'hitRate', 'cost'],
      controls: [viewSelect, tcSlider],
      challenge: {
        goal: 'p95 dos segmentos abaixo de 300 ms, tempo até ir ao ar (p95) abaixo de 8 s e custo de até US$ 2.000 por mês.',
        conditions: [
          { label: 'p95 (segmentos) < 300 ms', test: (s) => (s.byGroup.download?.p95 ?? Infinity) < 300 },
          { label: 'até ir ao ar < 8 s', test: (s) => s.jobLatency != null && s.jobLatency < 8000 },
          { label: 'custo ≤ US$ 2.000', test: (s) => s.cost <= 2000 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'ver', param: 'target', value: 'cdn' },
          { node: 'tc', param: 'concurrency', value: 12 },
        ],
        wrong: [[], [{ node: 'ver', param: 'target', value: 'cdn' }], [{ node: 'tc', param: 'concurrency', value: 32 }]],
      },
      highlight: ['ver', 'tc'],
    },
  ],
  quiz: [
    {
      q: 'Por que segmentos de vídeo combinam tão bem com CDN?',
      options: ['Porque são pequenos', 'Porque são imutáveis, grandes e pedidos por muita gente', 'Porque mudam a cada segundo', 'Porque são criptografados'],
      answer: 1,
      why: 'Conteúdo que não muda pode ficar na borda por muito tempo e servir milhares de espectadores com uma cópia só.',
    },
    {
      q: 'O que o bitrate adaptativo faz?',
      options: ['Comprime mais o vídeo no servidor', 'O player escolhe, segmento a segmento, a qualidade que a rede dele aguenta', 'Aumenta a banda da origem', 'Transcodifica no navegador'],
      answer: 1,
      why: 'Com várias resoluções disponíveis, o player troca de qualidade para não travar quando a rede piora.',
    },
    {
      q: 'Chegam 3 vídeos por segundo e cada transcodificação leva 10 s. Quantos transcodificadores em paralelo, no mínimo?',
      options: ['3', '10', '~30', '300'],
      answer: 2,
      why: 'Lei de Little: 3/s × 10 s = 30 em andamento ao mesmo tempo. Com menos, a fila cresce sem parar.',
    },
  ],
};
