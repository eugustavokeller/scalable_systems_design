import { COL, db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';
import { MACHINES } from '@/lib/sim/machines';

/** Um serviço numa máquina do catálogo; o que muda de passo para passo é o tipo de trabalho. */
function api(machine: string, p: NodeParams = {}, client: NodeParams = {}): NodeSpec[] {
  return [
    users('users', { target: 'a', rps: 120, ...client }),
    server('a', { machine, concurrency: 16, serviceMs: 40, queueLimit: 100, ...p }, { label: 'API' }),
  ];
}

/** Banco que só grava: pouca CPU por escrita, muito disco. */
function writes(machine: string): NodeSpec[] {
  return [
    users('users', { target: 'd', rps: 2800, writeRatio: 1 }, { label: 'Eventos' }),
    db('d', { machine, concurrency: 64, serviceMs: 4, writeFactor: 1, cpuShare: 0.05, queueLimit: 400 }, { label: 'Banco de eventos', x: COL.app }),
  ];
}

const machineSelect = (node = 'a') => ({
  type: 'select' as const,
  node,
  param: 'machine' as const,
  label: 'Máquina',
  options: MACHINES.map((m) => ({ value: m.id, label: `${m.label} · US$ ${m.costPerMonth}` })),
});

/** Desafio: relatórios que seguram ~320 MB cada um enquanto rodam ou esperam. */
const reports = (machine: string) => api(machine, { cpuShare: 0.15, memPerReqMb: 320, serviceMs: 150, concurrency: 24, queueLimit: 40 }, { rps: 140 });
const BUDGET = 200;

export const lesson: Lesson = {
  slug: 'gargalo',
  chapter: 'fundamentos',
  title: 'Encontre o gargalo',
  summary: 'CPU, memória, rede ou disco: qual recurso acaba primeiro, como reconhecer cada um pelos números e por que a solução certa raramente é a maior máquina.',
  minutes: 14,
  level: 'intermediário',
  goals: [
    'Ler o uso de CPU, RAM, rede e disco de um serviço',
    'Distinguir trabalho de CPU de espera (vagas cheias com CPU vazia)',
    'Reconhecer rede e disco como gargalos que não aparecem na CPU',
    'Escolher a máquina pelo recurso que falta, não pelo tamanho',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Qual recurso acabou?',
      body: [
        'Uma API numa máquina média (4 vCPU, 8 GB). Cada pedido gasta ~40 ms de CPU, e chegam 120 por segundo: são ~4,8 núcleos de trabalho para 4 núcleos. O p95 dispara e aparecem erros.',
        'Olhe os recursos da API: a CPU passa de 100% e o diagrama marca **gargalo: CPU**. Memória e rede estão folgadas. Troque para a máquina grande (8 vCPU): o p95 volta ao normal, e o custo sobe de US$ 70 para US$ 240 por mês.',
      ],
      callout: {
        kind: 'dica',
        text: 'Uso de CPU = pedidos por segundo × tempo de CPU por pedido ÷ núcleos. É a lei de Little aplicada a núcleos.',
      },
      scenario: { nodes: api('medium') },
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      controls: [machineSelect()],
      resources: ['a'],
      highlight: ['a'],
    },
    {
      kind: 'experimento',
      title: 'Vagas cheias, CPU vazia',
      body: [
        'Outra API: cada pedido leva 100 ms, mas só 10% disso é CPU. O resto é espera: outra chamada, um arquivo, uma consulta. Com 8 vagas e 100 pedidos por segundo, faltam vagas: o servidor está "100% ocupado" e a fila cresce.',
        'Olhe a CPU: ~20%. Trocar para uma máquina maior **não muda nada**, porque não falta núcleo, falta lugar para esperar. Suba as vagas (pedidos simultâneos) para 16 e o problema some sem gastar um centavo a mais.',
      ],
      callout: {
        kind: 'alerta',
        text: '"Servidor ocupado" não quer dizer "CPU cheia". Antes de comprar máquina, confira se o limite é de núcleos ou de vagas (threads, conexões, workers).',
      },
      scenario: { nodes: api('medium', { concurrency: 8, serviceMs: 100, cpuShare: 0.1 }, { rps: 100 }) },
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      controls: [machineSelect(), { type: 'slider', node: 'a', param: 'concurrency', label: 'Vagas (pedidos simultâneos)', min: 4, max: 32, step: 1 }],
      resources: ['a'],
      highlight: ['a'],
    },
    {
      kind: 'problema',
      title: 'Rede cheia',
      body: [
        'Uma API de imagens: pouca CPU por pedido, mas cada resposta tem 400 KB. São 300 por segundo: ~980 Mbps de saída numa máquina pequena com placa de 500 Mbps. A rede passa de 200% e o p95 sobe, com a CPU sobrando.',
        'Há dois caminhos. Diminuir o que sai: comprimir ou redimensionar as imagens (reduza o tamanho da resposta). Ou ter mais banda: a máquina grande tem 2,5 Gbps. O primeiro é quase de graça.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Rede é o recurso que mais engana: CPU baixa, memória baixa, e mesmo assim tudo lento. Para conteúdo grande e repetido, a saída costuma ser tirá-lo do servidor (CDN).',
      },
      scenario: { nodes: api('small', { serviceMs: 5, cpuShare: 0.5 }, { rps: 300, respKb: 400 }) },
      watch: ['p95', 'throughput', 'errorRate', 'cost'],
      controls: [
        { type: 'slider', node: 'users', param: 'respKb', label: 'Tamanho da resposta', min: 20, max: 600, step: 20, unit: 'KB' },
        machineSelect(),
      ],
      resources: ['a'],
      highlight: ['a'],
    },
    {
      kind: 'problema',
      title: 'O disco que não acompanha',
      body: [
        'Um banco que só registra eventos: 2.800 escritas por segundo, cada uma com pouquíssima CPU. A máquina pequena faz 3.000 operações de disco por segundo. Perto do limite, cada escrita espera as outras no disco, e o banco começa a recusar.',
        'A CPU está em ~20%: não é ela. Troque para a máquina média (6.000 IOPS) e o disco volta a ter folga. Em bancos, disco e memória costumam acabar antes da CPU.',
      ],
      callout: {
        kind: 'dica',
        text: 'Escritas em lote (agrupar várias numa operação) e índices a menos reduzem as operações de disco por pedido, que muitas vezes é mais barato que mais IOPS.',
      },
      scenario: { nodes: writes('small') },
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      controls: [machineSelect('d')],
      resources: ['d'],
      highlight: ['d'],
    },
    {
      kind: 'desafio',
      title: 'A máquina certa',
      body: [
        'Um serviço de relatórios: cada relatório segura ~320 MB de memória enquanto roda ou espera na fila. Na máquina média, a memória estoura, o sistema entra em swap, tudo fica 4× mais lento, a fila cresce e ocupa ainda mais memória.',
        `Escolha a máquina que resolve **gastando no máximo US$ ${BUDGET} por mês**. Olhe qual recurso falta antes de escolher.`,
      ],
      callout: { kind: 'dica', text: 'A maior máquina resolve quase tudo e é quase sempre a resposta errada. Existe uma com o recurso que falta, por menos.' },
      scenario: { nodes: reports('medium') },
      watch: ['p95', 'errorRate', 'cost', 'throughput'],
      controls: [machineSelect()],
      resources: ['a'],
      challenge: {
        goal: `p95 abaixo de 400 ms, erros abaixo de 1% e custo de até US$ ${BUDGET}/mês.`,
        conditions: [
          { label: 'p95 < 400 ms', test: (s) => s.p95 != null && s.p95 < 400 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: `custo ≤ US$ ${BUDGET}`, test: (s) => s.cost <= BUDGET },
        ],
        holdMs: 4000,
        solution: [{ node: 'a', param: 'machine', value: 'mem' }],
        wrong: [[], [{ node: 'a', param: 'machine', value: 'large' }], [{ node: 'a', param: 'machine', value: 'small' }]],
      },
      highlight: ['a'],
    },
  ],
  quiz: [
    {
      q: 'Uma API recebe 200 pedidos/s, cada um com 30 ms de CPU, numa máquina de 4 vCPU. Qual é o uso de CPU?',
      options: ['30%', '75%', '150%', '6%'],
      answer: 2,
      why: '200 × 0,03 s = 6 núcleos de trabalho para 4 núcleos: 150%. A fila cresce até a máquina ou o código mudar.',
    },
    {
      q: 'O servidor mostra todas as vagas ocupadas, mas a CPU está em 10%. O que mais provavelmente resolve?',
      options: ['Uma máquina com mais vCPU', 'Mais vagas (threads, conexões) ou menos espera por pedido', 'Mais memória', 'Comprimir as respostas'],
      answer: 1,
      why: 'Os pedidos estão esperando algo fora da CPU. Mais núcleos ficariam ociosos; faltam lugares para esperar, ou espera mais curta.',
    },
    {
      q: 'A latência subiu, a CPU está em 20% e a memória em 30%. As respostas ficaram muito maiores depois de um deploy. Qual recurso olhar primeiro?',
      options: ['Disco', 'Rede de saída', 'CPU', 'Nenhum, é o banco'],
      answer: 1,
      why: 'Respostas maiores × mesmo tráfego = mais bits por segundo. Perto da banda da placa, cada resposta espera para sair.',
    },
  ],
};
