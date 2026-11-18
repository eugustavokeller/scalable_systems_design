import { limiter, server, spread, users } from '../builders';
import type { Lesson } from '../types';
import type { Sim } from '@/lib/sim/engine';
import type { NodeSpec } from '@/lib/sim/types';

/** Três clientes legítimos + um script abusivo, todos apontando para `target`. */
function crowd(target: string, normalRps: number, botRps: number): NodeSpec[] {
  const ys = spread(4, 115);
  return [
    ...['A', 'B', 'C'].map((n, i) =>
      users(`u${n.toLowerCase()}`, { target, rps: normalRps }, { label: `Cliente ${n}`, y: ys[i], group: 'normal' }),
    ),
    users('bot', { target, rps: botRps }, { label: 'Script abusivo', y: ys[3], group: 'bot' }),
  ];
}

const app = () => server('a', {}, { label: 'API' });
const gate = (p: { enabled?: boolean; perClientRps?: number; burst?: number } = {}) =>
  limiter('rl', { downstream: 'a', ...p });

const normalOk = (s: { byGroup: Record<string, { errorRate: number; p95: number | null }> }) => s.byGroup.normal;

/** Burst de 1 s a 60 pedidos/s a cada 5 s, sobre uma base de 8/s. */
const bursts = Array.from({ length: 12 }, (_, i) => [
  { at: 2000 + i * 5000, label: 'Rajada', run: (sim: Sim) => sim.setParam('ua', 'rps', 60) },
  { at: 3000 + i * 5000, label: 'Fim da rajada', run: (sim: Sim) => sim.setParam('ua', 'rps', 8) },
]).flat();

export const lesson: Lesson = {
  slug: 'rate-limiting',
  chapter: 'confiabilidade',
  title: 'Rate limiting',
  summary: 'Como impedir que um único cliente consuma a capacidade de todos, e onde essa defesa deixa de funcionar.',
  minutes: 13,
  level: 'intermediário',
  goals: [
    'Por que um cliente abusivo derruba os outros num recurso compartilhado',
    'Token bucket: taxa sustentada e tamanho da rajada',
    'Responder 429 cedo em vez de deixar todo mundo sofrer',
    'Calibrar o limite e entender quando a chave do limite falha',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Um script, todos sofrem',
      body: [
        'Três clientes usam a API com folga, uns 12 pedidos por segundo cada. Então alguém roda um script em loop: 300 pedidos por segundo contra uma API que aguenta uns 100.',
        'O servidor não sabe de quem é cada pedido. A fila dele é uma só, então os pedidos dos clientes legítimos esperam atrás de centenas de pedidos do script, estouram o tempo ou são recusados. Quem não fez nada de errado paga junto.',
        'Zere o script no controle e veja os outros voltarem ao normal.',
      ],
      callout: { kind: 'alerta', text: 'Num recurso compartilhado sem limites, a qualidade do serviço é decidida pelo cliente mais agressivo.' },
      scenario: { nodes: [...crowd('a', 12, 300), app()] },
      watch: ['p95', 'errorRate', 'throughput'],
      controls: [{ type: 'slider', node: 'bot', param: 'rps', label: 'Pedidos/s do script', min: 0, max: 500, step: 10, unit: '/s' }],
      highlight: ['bot', 'a'],
    },
    {
      kind: 'solucao',
      title: 'Um porteiro por cliente',
      body: [
        'O [[rate limiter]] fica antes da API e conta pedidos **por cliente** (chave de API, conta ou IP). Quem passa do limite recebe na hora um [[429]], sem consumir nenhum slot do servidor.',
        'Atenção à leitura dos números: com o limitador ligado, a taxa de erros **geral** sobe, porque quase todo pedido do script agora é recusado. É exatamente o que queremos. Olhe o p95 e a vazão útil: os clientes legítimos voltaram a ser atendidos.',
      ],
      callout: {
        kind: 'dica',
        text: 'Separe as métricas por cliente. Uma taxa de erro agregada esconde se quem está falhando é o atacante ou o seu melhor cliente.',
      },
      scenario: { nodes: [...crowd('rl', 12, 300), gate({ perClientRps: 20 }), app()] },
      watch: ['p95', 'throughput', 'errorRate'],
      controls: [{ type: 'toggle', node: 'rl', param: 'enabled', label: 'Rate limiter' }],
      highlight: ['rl'],
    },
    {
      kind: 'tecnica',
      title: 'Token bucket: taxa e rajada',
      body: [
        'Cada cliente tem um balde de fichas. O balde enche a uma taxa fixa (o limite por segundo) até um máximo (a **rajada**). Cada pedido gasta uma ficha; sem ficha, 429. Esse é o [[token bucket]].',
        'Aqui o Cliente A faz 8 pedidos/s e, a cada 5 s, dispara uma rajada curta de 60/s, como uma tela que carrega vários recursos de uma vez. Com rajada 20, parte desse pico é recusada. Aumente a rajada: o mesmo limite médio passa a tolerar picos curtos sem liberar abuso sustentado.',
      ],
      callout: {
        kind: 'ideia',
        text: 'A taxa define o uso sustentado permitido; o tamanho do balde define quanto uso guardado o cliente pode gastar de uma vez.',
      },
      scenario: {
        nodes: [users('ua', { target: 'rl', rps: 8 }, { label: 'Cliente A' }), gate({ perClientRps: 20, burst: 20 }), app()],
      },
      script: bursts,
      watch: ['errorRate', 'throughput', 'p95'],
      controls: [
        { type: 'slider', node: 'rl', param: 'burst', label: 'Rajada (tamanho do balde)', min: 1, max: 80, step: 1 },
        { type: 'slider', node: 'rl', param: 'perClientRps', label: 'Limite por cliente', min: 5, max: 60, step: 1, unit: '/s' },
      ],
      highlight: ['rl'],
    },
    {
      kind: 'experimento',
      title: 'Limite apertado demais',
      body: [
        'Não há atacante nenhum aqui: só os três clientes legítimos, agora com 15 pedidos/s cada. O limite foi configurado em 10/s “por segurança”, e um terço do uso real vira 429.',
        'Do lado do cliente, isso é indistinguível de uma API instável. Um limite deve vir de dados de uso real (por exemplo, o pico de um cliente normal, com folga), e costuma variar por plano ou tipo de operação.',
      ],
      callout: { kind: 'alerta', text: 'Um rate limiter mal calibrado é uma indisponibilidade que você mesmo configurou.' },
      scenario: {
        nodes: [...crowd('rl', 15, 0).filter((n) => n.id !== 'bot'), gate({ perClientRps: 10, burst: 10 }), app()],
      },
      watch: ['errorRate', 'throughput', 'p95'],
      controls: [{ type: 'slider', node: 'rl', param: 'perClientRps', label: 'Limite por cliente', min: 5, max: 60, step: 1, unit: '/s' }],
      highlight: ['rl'],
    },
    {
      kind: 'desafio',
      title: 'Proteja quem paga',
      body: [
        'O script voltou, agora a 400 pedidos/s. Os três clientes legítimos fazem 15/s cada. O limitador está desligado e, se você simplesmente ligá-lo, o limite atual de 60/s por cliente ainda deixa entrar mais do que a API aguenta.',
        'O desafio olha só para os clientes legítimos (o grupo **normal**). A taxa de erros geral vai continuar alta por causa do script, e tudo bem.',
      ],
      callout: { kind: 'dica', text: 'Some o que cada cliente pode mandar com o limite escolhido e compare com a capacidade da API (≈ 100/s).' },
      scenario: { nodes: [...crowd('rl', 15, 400), gate({ enabled: false, perClientRps: 60, burst: 30 }), app()] },
      watch: ['p95', 'throughput', 'errorRate'],
      controls: [
        { type: 'toggle', node: 'rl', param: 'enabled', label: 'Rate limiter' },
        { type: 'slider', node: 'rl', param: 'perClientRps', label: 'Limite por cliente', min: 5, max: 100, step: 1, unit: '/s' },
        { type: 'slider', node: 'rl', param: 'burst', label: 'Rajada', min: 1, max: 80, step: 1 },
      ],
      challenge: {
        goal: 'Com o script atacando, mantenha os erros dos clientes normais abaixo de 1% e o p95 deles abaixo de 250 ms.',
        conditions: [
          { label: 'erros (normais) < 1%', test: (s) => !!normalOk(s) && normalOk(s).errorRate < 1 },
          { label: 'p95 (normais) < 250 ms', test: (s) => normalOk(s)?.p95 != null && normalOk(s).p95! < 250 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'rl', param: 'enabled', value: true },
          { node: 'rl', param: 'perClientRps', value: 25 },
        ],
      },
      highlight: ['rl'],
    },
    {
      kind: 'problema',
      title: 'Quando o atacante tem muitas identidades',
      body: [
        'O limite é por chave. Se o atacante distribui o tráfego entre muitas chaves (contas falsas, milhares de IPs), cada uma fica **abaixo** do limite e passa. Aqui são seis bots a 25/s cada: o limitador deixa entrar 20/s de cada um, e a soma já supera a capacidade da API.',
        'Tente baixar o limite: para conter os bots você precisa apertá-lo tanto que os dois clientes legítimos também começam a levar 429. O rate limiting por cliente garante **justiça** entre clientes, não protege a capacidade total.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Para a capacidade total, combine com um limite global ou descarte de carga no servidor, autoscaling e detecção de abuso na borda.',
      },
      scenario: {
        nodes: (() => {
          const ys = spread(8, 62);
          return [
            ...['A', 'B'].map((n, i) =>
              users(`u${n.toLowerCase()}`, { target: 'rl', rps: 15 }, { label: `Cliente ${n}`, y: ys[i], group: 'normal' }),
            ),
            ...[1, 2, 3, 4, 5, 6].map((n, i) =>
              users(`bot${n}`, { target: 'rl', rps: 25 }, { label: `Bot ${n}`, y: ys[i + 2], group: 'bot' }),
            ),
            gate({ perClientRps: 20, burst: 20 }),
            app(),
          ];
        })(),
      },
      watch: ['p95', 'errorRate', 'throughput'],
      controls: [{ type: 'slider', node: 'rl', param: 'perClientRps', label: 'Limite por cliente', min: 2, max: 40, step: 1, unit: '/s' }],
      highlight: ['rl', 'a'],
    },
  ],
  quiz: [
    {
      q: 'Com o rate limiter ligado, a taxa de erros geral da API subiu de 40% para 80%. O que provavelmente aconteceu?',
      options: [
        'O limitador está quebrado e deve ser desligado',
        'O tráfego abusivo agora é recusado com 429 e entra na conta de erros; é preciso olhar as métricas por cliente',
        'A API ficou mais lenta',
        'Os clientes legítimos passaram a ser bloqueados',
      ],
      answer: 1,
      why: 'Recusar o abusivo aumenta os erros agregados de propósito. A pergunta certa é como estão os clientes legítimos, e só métricas por cliente respondem isso.',
    },
    {
      q: 'Num token bucket com taxa de 10/s e balde de 50, o que um cliente parado há um minuto consegue fazer?',
      options: [
        'Mandar 600 pedidos de uma vez, acumulados no minuto',
        'Mandar até 50 pedidos de uma vez e depois 10/s',
        'Mandar só 10 pedidos por segundo, sem exceção',
        'Mandar ilimitado até levar o primeiro 429',
      ],
      answer: 1,
      why: 'O balde enche até o máximo (50) e para. A rajada inicial é limitada pelo tamanho do balde; depois vale a taxa de reposição.',
    },
    {
      q: 'Um ataque vem de 10 mil IPs, cada um bem abaixo do limite por IP. O que o rate limiting por IP faz?',
      options: [
        'Bloqueia o ataque, já que o total é alto',
        'Quase nada: cada chave está dentro do limite, então é preciso defesa de capacidade total',
        'Reduz o limite automaticamente',
        'Converte os pedidos em 503',
      ],
      answer: 1,
      why: 'O limite por chave garante justiça entre chaves. Contra tráfego distribuído, entram limite global, descarte de carga, autoscaling e detecção na borda.',
    },
    {
      q: 'Por que responder 429 no limitador é melhor do que deixar o pedido chegar à API e falhar lá?',
      options: [
        'Porque 429 é mais rápido de digitar',
        'Porque a recusa acontece antes de consumir slots, fila e conexões que os outros clientes precisam',
        'Porque evita que o cliente tente de novo',
        'Porque a API não sabe retornar erros',
      ],
      answer: 1,
      why: 'Recusar na borda é barato e preserva a capacidade da API para quem está dentro do limite. Falhar lá dentro só depois de esperar na fila prejudica todo mundo.',
    },
  ],
};
