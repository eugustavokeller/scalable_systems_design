import { COL, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Uma requisição por dentro (roteiro 5): antes do primeiro byte de resposta, uma conexão nova paga a
 * consulta DNS e idas e voltas de TCP e TLS. `netMs` é a ida; uma ida e volta (RTT) é o dobro.
 */
const longe = (client: NodeParams = {}, app: NodeParams = {}): Scenario => ({
  nodes: [
    users('users', { target: 'app', rps: 40, netMs: 80, newConnRtts: 3, dnsMs: 30, keepAlive: false, ...client }, { label: 'Navegadores' }),
    server('app', { concurrency: 64, serviceMs: 20, ...app }, { label: 'Servidor' }),
  ],
});

const rttSlider = {
  type: 'slider' as const,
  node: 'users',
  param: 'newConnRtts' as const,
  label: 'Idas e voltas para abrir a conexão',
  min: 1,
  max: 3,
  step: 1,
};

export const lesson: Lesson = {
  slug: 'requisicao',
  chapter: 'fundamentos',
  title: 'Uma requisição por dentro',
  summary: 'DNS, TCP, TLS e HTTP: o que acontece entre o clique e o primeiro byte, por que a distância cobra várias vezes, e como keep-alive, TLS 1.3 e terminar a conexão na borda devolvem esse tempo.',
  minutes: 11,
  level: 'iniciante',
  goals: [
    'O caminho de uma requisição: DNS, TCP, TLS, HTTP',
    'Por que conexões novas custam idas e voltas',
    'Keep-alive e versões mais novas do TLS',
    'Terminar a conexão perto do usuário',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Antes do primeiro byte',
      body: [
        'O navegador quer `https://loja.com/produtos`. Primeiro pergunta ao **DNS** qual é o IP de `loja.com` (~30 ms aqui). Depois abre uma conexão **TCP** (uma ida e volta), negocia o **TLS** para cifrar (mais duas, no TLS 1.2) e só então manda o pedido **HTTP** e espera a resposta (mais uma). O servidor gasta só 20 ms.',
        'Os usuários estão a 80 ms do servidor: cada ida e volta custa 160 ms. Olhe o p50: perto de 700 ms, quase tudo rede. O servidor é o de menos.',
      ],
      callout: {
        kind: 'dica',
        text: 'A resposta HTTP traz um código (200 ok, 301 redirecionado, 404 não existe, 429 limite, 503 indisponível) e cabeçalhos que dizem como guardar em cache, por quanto tempo e em que formato. Um 301 a mais é mais uma ida e volta inteira.',
      },
      scenario: longe(),
      watch: ['p50', 'p95', 'throughput', 'errorRate'],
      highlight: ['users'],
    },
    {
      kind: 'solucao',
      title: 'Reaproveitar a conexão',
      body: [
        'Abrir conexão é caro; mantê-la aberta é barato. Com **keep-alive** (padrão no HTTP/1.1 e no HTTP/2), o navegador manda os pedidos seguintes pela mesma conexão, sem DNS, TCP ou TLS de novo.',
        'Ligue o keep-alive: 90% dos pedidos reaproveitam uma conexão aberta e o p50 cai para perto de uma ida e volta. O p95 ainda mostra os 10% que abrem conexão nova.',
      ],
      callout: { kind: 'ideia', text: 'Pools de conexão entre serviços são a mesma ideia do lado do servidor, como na lição de pool de conexões.' },
      scenario: longe(),
      watch: ['p50', 'p95', 'throughput', 'errorRate'],
      controls: [{ type: 'toggle', node: 'users', param: 'keepAlive', label: 'Keep-alive' }],
      highlight: ['users'],
    },
    {
      kind: 'tecnica',
      title: 'Menos idas e voltas',
      body: [
        'Os protocolos novos atacam as idas e voltas da conexão. O TLS 1.3 negocia em uma em vez de duas. O HTTP/3 roda sobre QUIC, que junta transporte e criptografia: a conexão nova sai em uma ida e volta (e, retomando uma sessão, em zero).',
        'Baixe as idas e voltas de 3 (TCP + TLS 1.2) para 2 (TCP + TLS 1.3) e para 1 (QUIC). Cada uma tira 160 ms das conexões novas.',
      ],
      callout: { kind: 'alerta', text: 'O DNS também tem cache (o TTL do registro). TTL curto deixa trocar de IP rápido num failover; TTL longo poupa consultas. É a troca do cache, de novo.' },
      scenario: longe(),
      watch: ['p95', 'p50', 'p99', 'throughput'],
      controls: [rttSlider],
      highlight: ['users'],
    },
    {
      kind: 'experimento',
      title: 'Terminar perto do usuário',
      body: [
        'Agora o usuário fala com uma borda a 10 ms dele (um proxy de CDN ou um load balancer regional), que termina o TCP e o TLS. A borda mantém conexões já abertas com a origem, a 80 ms. As três idas e voltas da conexão nova passam a custar 20 ms cada, e só o pedido em si atravessa a distância.',
        'Sem keep-alive nenhum, compare o p50 com o do primeiro passo. Depois aumente a distância entre a borda e a origem: só o pedido cresce, a conexão não.',
      ],
      callout: { kind: 'dica', text: 'É um dos motivos pelos quais CDNs aceleram até conteúdo que não fica em cache: a conexão cara é feita perto do usuário.' },
      scenario: {
        nodes: [
          users('users', { target: 'edge', rps: 40, netMs: 10, newConnRtts: 3, dnsMs: 30, keepAlive: false }, { label: 'Navegadores' }),
          server('edge', { concurrency: 64, serviceMs: 2, downstream: 'app', linkMs: 80 }, { label: 'Borda (termina TLS)', x: 290 }),
          server('app', { concurrency: 64, serviceMs: 20 }, { label: 'Servidor', x: COL.data }),
        ],
      },
      watch: ['p50', 'p95', 'throughput', 'errorRate'],
      controls: [{ type: 'slider', node: 'edge', param: 'linkMs', label: 'Distância borda → origem', min: 5, max: 150, step: 5, unit: 'ms' }],
      highlight: ['edge'],
    },
    {
      kind: 'desafio',
      title: 'Usuários do outro lado do mundo',
      body: [
        'Usuários na Ásia, a 120 ms do servidor (240 ms por ida e volta), sem keep-alive e com TLS 1.2. Com keep-alive, só 3% dos pedidos abrem conexão nova.',
        'Deixe a experiência típica e também a cauda dentro da meta.',
      ],
      callout: { kind: 'dica', text: 'O p95 mostra o pedido típico, que pode reaproveitar conexão. O p99 mostra quem abre conexão nova.' },
      scenario: { ...longe({ netMs: 120, reuseRatio: 0.97, rps: 80 }), windowMs: 10_000 },
      watch: ['p95', 'p99', 'p50', 'throughput'],
      controls: [{ type: 'toggle', node: 'users', param: 'keepAlive', label: 'Keep-alive' }, rttSlider],
      challenge: {
        goal: 'p95 abaixo de 400 ms e p99 abaixo de 900 ms.',
        conditions: [
          { label: 'p95 < 400 ms', test: (s) => s.p95 != null && s.p95 < 400 },
          { label: 'p99 < 900 ms', test: (s) => s.p99 != null && s.p99 < 900 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'users', param: 'keepAlive', value: true },
          { node: 'users', param: 'newConnRtts', value: 2 },
        ],
        wrong: [[], [{ node: 'users', param: 'keepAlive', value: true }], [{ node: 'users', param: 'newConnRtts', value: 1 }]],
      },
      highlight: ['users'],
    },
  ],
  quiz: [
    {
      q: 'O servidor está a 50 ms do usuário (100 ms de ida e volta). Quanto custa, só de rede, o primeiro pedido HTTPS com TCP e TLS 1.2, sem contar o DNS?',
      options: ['~100 ms', '~200 ms', '~400 ms', '~50 ms'],
      answer: 2,
      why: 'TCP (1 ida e volta) + TLS 1.2 (2) + o pedido (1) = 4 idas e voltas × 100 ms.',
    },
    {
      q: 'O que o keep-alive economiza?',
      options: ['O tempo de processamento no servidor', 'A consulta DNS e as idas e voltas de TCP e TLS dos pedidos seguintes', 'O tamanho da resposta', 'O tempo de ida e volta do próprio pedido'],
      answer: 1,
      why: 'O pedido ainda atravessa a rede, mas sem abrir conexão de novo.',
    },
    {
      q: 'Por que terminar o TLS numa borda perto do usuário reduz a latência, mesmo sem cache?',
      options: [
        'Porque a borda processa o pedido mais rápido',
        'Porque as idas e voltas caras da conexão acontecem perto do usuário, e a borda reaproveita conexões abertas com a origem',
        'Porque o TLS fica desligado',
        'Porque a resposta fica menor',
      ],
      answer: 1,
      why: 'Só o pedido atravessa a distância longa, por uma conexão que já estava aberta.',
    },
  ],
};
