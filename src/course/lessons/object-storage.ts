import { COL, cache, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Arquivos grandes (roteiro 5): fotos e vídeos não passam bem pela API. O storage de objetos
 * (estilo S3) tem banda enorme; a API só guarda os metadados e entrega URLs assinadas.
 * O tamanho de cada transferência é o `respKb` do cliente; a banda de cada nó, `netMbps`.
 */
interface Opts {
  upTarget?: string;
  viewTarget?: string;
  ups?: number;
  views?: number;
  app?: NodeParams;
}
const fotos = (o: Opts = {}): Scenario => ({
  windowMs: 5000,
  nodes: [
    users('api', { target: 'app', rps: 150 }, { label: 'Chamadas da API', group: 'api', y: 120 }),
    users('up', { target: o.upTarget ?? 'app', rps: o.ups ?? 15, heavyRatio: 1, writeRatio: 0, respKb: 4000, timeoutMs: 10_000 }, { label: 'Uploads de fotos', group: 'upload', y: 280 }),
    users('ver', { target: o.viewTarget ?? 'app', rps: o.views ?? 0, respKb: 400, keys: 2000, zipf: 1.1 }, { label: 'Quem vê as fotos', group: 'download', y: 440 }),
    server('app', { concurrency: 6, serviceMs: 10, heavyFactor: 20, queueLimit: 200, netMbps: 400, ...o.app }, { label: 'API', x: 470 }),
    cache('cdn', { capacity: 2000, ttlMs: 60_000, downstream: 's3', netMbps: 10_000 }, { label: 'CDN', x: 470, y: 470 }),
    server('s3', { concurrency: 512, serviceMs: 25, netMbps: 20_000, costPerMonth: 60 }, { label: 'Storage de objetos', x: COL.data, y: 330 }),
  ],
});

const upSelect = {
  type: 'select' as const,
  node: 'up',
  param: 'target' as const,
  label: 'Para onde vai o upload',
  options: [
    { value: 'app', label: 'Pela API' },
    { value: 's3', label: 'Direto no storage (URL assinada)' },
  ],
};
const viewSelect = {
  type: 'select' as const,
  node: 'ver',
  param: 'target' as const,
  label: 'De onde as fotos são servidas',
  options: [
    { value: 'app', label: 'Pela API' },
    { value: 's3', label: 'Direto do storage' },
    { value: 'cdn', label: 'CDN na frente do storage' },
  ],
};

export const lesson: Lesson = {
  slug: 'object-storage',
  chapter: 'escala',
  title: 'Arquivos grandes e object storage',
  summary: 'Fotos, vídeos e backups não cabem no caminho da API. Metadados no banco, bytes no storage de objetos, uploads direto com URL assinada e downloads pela CDN.',
  minutes: 11,
  level: 'intermediário',
  goals: [
    'Por que arquivos grandes sufocam a API',
    'Metadados no banco, bytes no storage de objetos',
    'Upload direto com URL assinada',
    'Downloads pela CDN e o ciclo de vida dos arquivos',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Fotos passando pela API',
      body: [
        'O app recebe fotos de 4 MB, e o upload passa pela API, que repassa os bytes. São só 15 uploads por segundo, mas isso dá ~480 Mbps, mais do que a placa de rede de 400 Mbps da API. Enquanto os bytes passam, cada upload também segura uma vaga.',
        'Olhe o p95 das chamadas comuns da API, que não têm nada a ver com fotos: elas esperam na mesma fila e na mesma rede. Abra as barras de recursos da API: o gargalo é a rede.',
      ],
      callout: { kind: 'alerta', text: 'Guardar arquivos no banco (colunas BLOB) tem o mesmo problema, mais caro: backups enormes, réplicas lentas e o cache do banco cheio de bytes que ninguém consulta.' },
      scenario: fotos(),
      watch: ['p95@api', 'p95@upload', 'errorRate@api', 'throughput@upload'],
      resources: ['app'],
      highlight: ['app'],
    },
    {
      kind: 'solucao',
      title: 'Direto no storage',
      body: [
        'Um storage de objetos (S3, GCS, R2, MinIO) guarda arquivos por chave, com banda e durabilidade que um servidor da aplicação nunca terá. A API só faz o que é dela: confere a permissão e devolve uma **URL assinada**, válida por alguns minutos, para o app enviar os bytes direto ao storage. No banco fica só a linha com os metadados (dono, tamanho, chave).',
        'Troque o destino do upload. A API volta a responder rápido, e o upload também melhora, porque agora não disputa a placa de rede de ninguém.',
      ],
      callout: { kind: 'dica', text: 'Arquivos muito grandes vão em partes (multipart upload): cada parte é enviada e repetida sozinha se falhar, e dá para retomar de onde parou.' },
      scenario: fotos(),
      watch: ['p95@api', 'p95@upload', 'errorRate@api', 'throughput@upload'],
      controls: [upSelect],
      resources: ['app'],
      highlight: ['up', 's3'],
    },
    {
      kind: 'experimento',
      title: 'Ver as fotos',
      body: [
        'Agora o upload já vai direto, mas as fotos são **vistas** 300 vezes por segundo, a 400 KB cada, e a API as serve lendo do storage. Mais de 900 Mbps de saída numa API de 400 Mbps.',
        'Mude de onde as fotos são servidas. Direto do storage já tira a API do caminho. Com a CDN na frente, as fotos populares saem da borda, perto do usuário, e o storage quase não é chamado.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Fotos privadas também podem passar pela CDN, com URLs assinadas de curta duração ou cookies assinados. A regra continua: a API decide quem pode; os bytes vão por outro caminho.',
      },
      scenario: fotos({ upTarget: 's3', views: 300 }),
      watch: ['p95@download', 'p95@api', 'hitRate', 'errorRate@download'],
      controls: [viewSelect],
      resources: ['app'],
      highlight: ['ver'],
    },
    {
      kind: 'tecnica',
      title: 'O ciclo de vida de um arquivo',
      body: [
        'Arquivos crescem para sempre, se ninguém decidir o contrário. Storages de objetos têm classes de armazenamento (quente, fria, arquivo), com preço por GB que cai muito e tempo de acesso que sobe. Regras de ciclo de vida movem os objetos sozinhas: depois de 30 dias para a classe fria, depois de um ano para o arquivo, e apagam o que a política manda apagar.',
        'Repare também no que a API não faz mais: não transfere bytes, não guarda arquivo em disco local (o que quebraria a escala horizontal), e não precisa de máquina grande por causa de upload.',
      ],
      callout: { kind: 'dica', text: 'Processar o arquivo (miniaturas, transcodificar vídeo, antivírus) vira um job: o storage publica "objeto criado" e workers fazem o resto, como na lição de filas.' },
      scenario: fotos({ upTarget: 's3', viewTarget: 'cdn', views: 300 }),
      watch: ['p95@api', 'p95@upload', 'p95@download', 'cost'],
      highlight: ['s3'],
    },
    {
      kind: 'desafio',
      title: 'Lançamento do app de fotos',
      body: [
        'Dia do lançamento: 25 uploads e 300 visualizações por segundo, além das chamadas normais. Hoje tudo passa pela API.',
        'Deixe a API, os uploads e as visualizações rápidos.',
      ],
      callout: { kind: 'dica', text: 'Dois caminhos para tirar da API: o dos bytes que chegam e o dos bytes que saem.' },
      scenario: fotos({ ups: 25, views: 300 }),
      watch: ['p95@api', 'p95@upload', 'p95@download', 'errorRate'],
      controls: [upSelect, viewSelect],
      challenge: {
        goal: 'p95 da API abaixo de 100 ms, dos uploads abaixo de 800 ms e das visualizações abaixo de 150 ms.',
        conditions: [
          { label: 'p95 (API) < 100 ms', test: (s) => (s.byGroup.api?.p95 ?? Infinity) < 100 },
          { label: 'p95 (upload) < 800 ms', test: (s) => (s.byGroup.upload?.p95 ?? Infinity) < 800 },
          { label: 'p95 (visualizações) < 150 ms', test: (s) => (s.byGroup.download?.p95 ?? Infinity) < 150 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'up', param: 'target', value: 's3' },
          { node: 'ver', param: 'target', value: 'cdn' },
        ],
        wrong: [[], [{ node: 'up', param: 'target', value: 's3' }], [{ node: 'ver', param: 'target', value: 'cdn' }]],
      },
      highlight: ['up', 'ver'],
    },
  ],
  quiz: [
    {
      q: 'O que costuma ficar no banco de dados quando os arquivos vão para um storage de objetos?',
      options: ['O arquivo inteiro, por segurança', 'Os metadados: dono, nome, tamanho e a chave do objeto', 'Nada', 'Uma miniatura do arquivo'],
      answer: 1,
      why: 'O banco guarda o que se consulta; os bytes ficam onde é barato e durável guardá-los.',
    },
    {
      q: 'O que uma URL assinada permite?',
      options: [
        'Que qualquer pessoa leia o bucket inteiro',
        'Que o cliente envie ou baixe um objeto específico direto do storage, por tempo limitado, sem passar pela API',
        'Que a API fique mais rápida ao repassar os bytes',
        'Que o arquivo seja criptografado',
      ],
      answer: 1,
      why: 'A API decide a permissão e assina; o tráfego pesado vai direto entre cliente e storage.',
    },
    {
      q: 'Por que guardar uploads no disco local do servidor da aplicação atrapalha a escala?',
      options: [
        'Porque discos locais são lentos',
        'Porque o arquivo só existe naquela máquina: outro servidor não o acha, e ele some quando a máquina é trocada',
        'Porque o sistema operacional não deixa',
        'Não atrapalha',
      ],
      answer: 1,
      why: 'Servidores precisam ser trocáveis. O estado, inclusive arquivos, vai para um serviço compartilhado.',
    },
  ],
};
