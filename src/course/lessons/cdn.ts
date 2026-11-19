import { COL, cache, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec, Snapshot } from '@/lib/sim/types';

/** Ida e volta Ásia ↔ origem no Brasil: ~110 ms em cada sentido. */
const FAR_MS = 110;

interface World {
  cdnDown?: boolean;
  zipf?: number;
  keys?: number;
  ttlMs?: number;
  capacity?: number;
  respKb?: number;
  asiaRps?: number;
}

/**
 * Brasil fala direto com a origem (perto). A Ásia passa pela borda da CDN, que fica perto dela e
 * longe da origem. Com a borda "fora", ela só repassa (cada pedido atravessa o mundo).
 */
function world(o: World = {}): NodeSpec[] {
  const client = (rps: number): NodeParams => ({ rps, netMs: 15, zipf: o.zipf ?? 1.1, keys: o.keys ?? 2000, respKb: o.respKb ?? 200 });
  return [
    users('br', { target: 'origin', ...client(60) }, { label: 'Usuários no Brasil', group: 'brasil', y: 170 }),
    users('as', { target: 'cdn', ...client(o.asiaRps ?? 150) }, { label: 'Usuários na Ásia', group: 'asia', y: 400 }),
    cache(
      'cdn',
      { downstream: 'origin', capacity: o.capacity ?? 500, ttlMs: o.ttlMs ?? 60_000, linkMs: FAR_MS },
      { label: 'Borda da CDN (Ásia)', x: COL.edge, y: 400, down: o.cdnDown },
    ),
    server('origin', { machine: 'medium', concurrency: 32, serviceMs: 30, cpuShare: 0.3, queueLimit: 200 }, { label: 'Origem (Brasil)', x: COL.data, y: 280 }),
  ];
}

const cdnSwitch = { type: 'down' as const, node: 'cdn', label: 'Borda da CDN' };
const ttlSlider = { type: 'slider' as const, node: 'cdn', param: 'ttlMs' as const, label: 'TTL na borda', min: 1000, max: 120_000, step: 1000, unit: 'ms' };
const capSlider = { type: 'slider' as const, node: 'cdn', param: 'capacity' as const, label: 'Capacidade da borda (itens)', min: 20, max: 2000, step: 20 };
const net = (s: Snapshot) => s.nodes.origin?.res?.net ?? 1;

export const lesson: Lesson = {
  slug: 'cdn',
  chapter: 'escala',
  title: 'CDN e cache de borda',
  summary: 'A distância também é latência. Levar o conteúdo para perto do usuário: o que a borda resolve, o que ela não resolve e quanto da banda da origem ela poupa.',
  minutes: 13,
  level: 'intermediário',
  goals: [
    'Por que a distância física aparece na latência',
    'Cache de borda: servir perto do usuário',
    'O que a borda não resolve: cauda longa, conteúdo dinâmico e misses',
    'Banda da origem: o ganho que não aparece na latência',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'A velocidade da luz não negocia',
      body: [
        'A origem fica no Brasil. Para quem está no Brasil, o p50 é de ~60 ms. Para quem está na Ásia, cada pedido atravessa meio mundo e volta: ~110 ms em cada sentido, só de rede. O p50 da Ásia passa de 270 ms, com o servidor folgado.',
        'Nenhuma máquina maior resolve isso. A luz numa fibra percorre ~200 km por milissegundo, e há roteadores no caminho. Para baixar essa latência, é o **conteúdo** que precisa chegar perto do usuário.',
      ],
      callout: { kind: 'ideia', text: 'São Paulo a Tóquio são ~18.500 km: mesmo em linha reta pela fibra, ~90 ms só de ida.' },
      scenario: { nodes: world({ cdnDown: true }) },
      watch: ['p50@asia', 'p50@brasil', 'p95@asia', 'throughput'],
      highlight: ['as', 'origin'],
    },
    {
      kind: 'solucao',
      title: 'Uma cópia perto de cada usuário',
      body: [
        'Uma [[CDN]] tem servidores de [[borda]] espalhados pelo mundo. O usuário da Ásia fala com a borda da Ásia, a poucos milissegundos. Se a borda já tem aquele conteúdo, responde na hora; se não tem, busca na origem uma vez e guarda.',
        'Ligue a borda. O p50 da Ásia cai de ~280 ms para ~30 ms, com ~88% de acertos. Repare no p95: ele quase não muda. Os 12% que não estão na borda ainda atravessam o mundo, e são eles que formam a cauda.',
      ],
      callout: {
        kind: 'dica',
        text: 'A borda é um cache-aside geográfico: tudo da lição de cache vale aqui, como TTL, invalidação, cache frio e acesso concentrado.',
      },
      scenario: { nodes: world({ cdnDown: true }) },
      watch: ['p50@asia', 'p95@asia', 'hitRate', 'p50@brasil'],
      controls: [cdnSwitch],
      highlight: ['cdn'],
    },
    {
      kind: 'experimento',
      title: 'O que a borda não guarda',
      body: [
        'A borda só ajuda com o que se repete. Espalhe o acesso (diminua a concentração): com conteúdo de [[cauda longa]], como páginas personalizadas ou buscas, a maioria dos pedidos é único, o acerto despenca e o p50 da Ásia volta para perto de 270 ms, agora pagando a borda e a origem.',
        'Conteúdo dinâmico (o carrinho, o saldo) quase nunca pode ser servido da borda. Nesses casos, o caminho é aproximar a própria aplicação (réplicas regionais), com todos os problemas de consistência da seção de dados.',
      ],
      callout: { kind: 'alerta', text: 'CDN acelera o que é igual para muita gente. Para o que é de cada um, ela é só mais um salto.' },
      scenario: { nodes: world() },
      watch: ['hitRate', 'p50@asia', 'p95@asia', 'throughput'],
      controls: [{ type: 'slider', node: 'as', param: 'zipf', label: 'Concentração de acesso (zipf)', min: 0.3, max: 1.4, step: 0.1 }],
      highlight: ['cdn'],
    },
    {
      kind: 'tecnica',
      title: 'A banda que a origem não gasta',
      body: [
        'O ganho que menos aparece é na origem. Cada acerto na borda é uma resposta que a origem **não** precisa mandar. Com imagens de 500 KB e a Ásia fazendo 250 pedidos por segundo, a origem precisaria de mais de 1,2 Gbps de saída, e a placa dela tem 1 Gbps.',
        'Com a borda desligada, a rede da origem passa de 100% e até o Brasil fica lento. Ligue a borda: a saída da origem cai para menos da metade, e o Brasil, que nem usa a CDN, melhora junto.',
      ],
      callout: { kind: 'dica', text: 'Em produção, banda de saída é uma das maiores contas da nuvem. Servir da CDN costuma ser mais barato por GB que servir da origem.' },
      scenario: { nodes: world({ cdnDown: true, respKb: 500, asiaRps: 250 }) },
      watch: ['p50@brasil', 'p50@asia', 'hitRate', 'cost'],
      controls: [cdnSwitch],
      resources: ['origin'],
      highlight: ['origin'],
    },
    {
      kind: 'desafio',
      title: 'Proteja a origem',
      body: [
        'Mesmo cenário: imagens grandes, Ásia pesada, origem com 1 Gbps. A borda está desligada, e quem a configurou antes deixou o TTL em 2 s e espaço para só 50 itens.',
        'Ligue e ajuste a borda para que a Ásia fique rápida e a origem tenha folga de rede.',
      ],
      callout: { kind: 'dica', text: 'Cada miss na borda vira uma resposta grande saindo da origem. Quanto maior o acerto, menor a conta de banda.' },
      scenario: { nodes: world({ cdnDown: true, respKb: 500, asiaRps: 250, ttlMs: 2000, capacity: 50 }) },
      watch: ['p50@asia', 'hitRate', 'p95@brasil', 'errorRate'],
      controls: [cdnSwitch, ttlSlider, capSlider],
      resources: ['origin'],
      challenge: {
        goal: 'p50 da Ásia abaixo de 60 ms, p95 do Brasil abaixo de 150 ms e rede da origem abaixo de 55%.',
        conditions: [
          { label: 'p50 (Ásia) < 60 ms', test: (s) => (s.byGroup.asia?.p50 ?? Infinity) < 60 },
          { label: 'p95 (Brasil) < 150 ms', test: (s) => (s.byGroup.brasil?.p95 ?? Infinity) < 150 },
          { label: 'rede da origem < 55%', test: (s) => net(s) < 0.55 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'cdn', param: 'down', value: false },
          { node: 'cdn', param: 'ttlMs', value: 60_000 },
          { node: 'cdn', param: 'capacity', value: 500 },
        ],
        wrong: [
          [],
          [{ node: 'cdn', param: 'down', value: false }],
          [
            { node: 'cdn', param: 'down', value: false },
            { node: 'cdn', param: 'ttlMs', value: 60_000 },
          ],
        ],
      },
      highlight: ['cdn'],
    },
  ],
  quiz: [
    {
      q: 'A origem está folgada, mas usuários do outro lado do mundo veem 300 ms de latência. O que mais ajuda?',
      options: ['Uma máquina maior na origem', 'Servir o conteúdo de perto deles (borda)', 'Mais workers', 'Um banco mais rápido'],
      answer: 1,
      why: 'A latência é de rede, causada pela distância. Só aproximar o conteúdo (ou a aplicação) reduz isso.',
    },
    {
      q: 'Com 88% de acertos na borda, o p50 caiu muito, mas o p95 quase não mudou. Por quê?',
      options: [
        'A borda está sobrecarregada',
        'Os 12% de misses ainda vão à origem distante e formam a cauda',
        'O p95 não mede latência de rede',
        'O TTL está alto demais',
      ],
      answer: 1,
      why: 'Mais de 5% dos pedidos ainda atravessam o mundo, então o p95 é a latência deles. A borda melhora o caso típico; a cauda depende da taxa de miss.',
    },
    {
      q: 'Que tipo de conteúdo a CDN acelera melhor?',
      options: ['O carrinho de cada usuário', 'Resultados de busca personalizados', 'Imagens e arquivos iguais para muitos usuários', 'Escritas no banco'],
      answer: 2,
      why: 'A borda só ajuda com o que se repete entre usuários e pode ficar guardado. Conteúdo personalizado ou que muda a todo momento quase sempre vai à origem.',
    },
  ],
};
