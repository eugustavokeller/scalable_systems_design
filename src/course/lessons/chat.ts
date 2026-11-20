import { COL, lb, server, spread, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Estudo de caso (roteiro 4): chat em tempo real. Cada usuário online mantém uma conexão aberta
 * (WebSocket) com um gateway. Abrir a conexão custa um handshake (TLS + autenticação); manter custa
 * memória. As mensagens saem pela conexão e o gateway repassa ao serviço de chat.
 */
const GW = ['g1', 'g2', 'g3', 'g4'];
const GY = spread(4, 110);
const chat = (o: { users?: NodeParams; lb?: NodeParams } = {}): Scenario => ({
  windowMs: 6000,
  nodes: [
    users('app', { target: 'lb', connections: 600, rps: 100, reconnect: 'immediate', timeoutMs: 2000, ...o.users }, { label: 'Usuários online', group: 'mensagens' }),
    lb('lb', { targets: GW, strategy: 'p2c', healthChecks: true, activeTargets: 3, ...o.lb }),
    ...GW.map((id, i) =>
      server(
        id,
        { concurrency: 16, serviceMs: 4, heavyFactor: 25, queueLimit: 64, ramGb: 2.1, baseRamGb: 0.5, memPerConnMb: 5.8, oomKill: true, downstream: 'chat', costPerMonth: 140 },
        { label: `Gateway ${i + 1}`, y: GY[i] },
      ),
    ),
    server('chat', { concurrency: 32, serviceMs: 8, queueLimit: 200 }, { label: 'Serviço de chat', x: COL.data }),
  ],
});

const crash: ScriptEvent[] = [
  { at: 3000, label: 'Gateway 1 cai', run: (sim) => sim.setDown('g1', true) },
  { at: 13_000, label: 'Gateway 1 volta', run: (sim) => sim.setDown('g1', false) },
];
const RECONNECT = [
  { value: 'immediate', label: 'Reconectar na hora' },
  { value: 'jitter', label: 'Espera sorteada (jitter)' },
];
const reconnectSelect = { type: 'select' as const, node: 'app', param: 'reconnect' as const, label: 'Reconexão do app', options: RECONNECT };
const gwSlider = { type: 'slider' as const, node: 'lb', param: 'activeTargets' as const, label: 'Gateways ligados', min: 2, max: 4, step: 1 };
const WATCH = ['connectedRate', 'p95@mensagens', 'errorRate@conexoes', 'errorRate@mensagens'] as const;

export const lesson: Lesson = {
  slug: 'chat',
  chapter: 'casos',
  title: 'Projeto: chat em tempo real',
  summary: 'Um tipo de carga que o resto do curso não tem: conexões abertas o tempo todo. O que elas custam, a tempestade de reconexões quando um gateway cai e a folga que impede o efeito dominó.',
  minutes: 15,
  level: 'avançado',
  goals: [
    'Conexões persistentes: o custo é memória, não pedidos por segundo',
    'A tempestade de reconexões depois de uma queda',
    'Jitter e backoff na reconexão',
    'Folga de N+1 para conexões',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Quem está online ocupa memória',
      body: [
        'Um chat não pode esperar o app perguntar "tem mensagem nova?". Cada usuário online mantém uma conexão aberta (WebSocket) com um gateway, e o servidor empurra as mensagens por ela. Aqui são 600 usuários online em 3 gateways, mandando 100 mensagens por segundo no total (números pequenos para caber no simulador; a proporção é o que importa).',
        'Abra as barras de recursos do gateway 1: a CPU quase não trabalha, mas a memória está em ~75%. Cada conexão aberta guarda buffers, estado de TLS e da sessão, ~5,8 MB aqui (exagerado de propósito, para 600 conexões encherem a máquina). A capacidade de um gateway se mede em **conexões**, não em pedidos por segundo.',
      ],
      callout: {
        kind: 'dica',
        text: 'Conta de entrevista: 10 milhões de usuários online × ~100 KB por conexão (num servidor bem afinado) ≈ 1 TB de RAM só em conexões, espalhado por centenas de gateways.',
      },
      scenario: chat(),
      warmupMs: 15_000,
      watch: [...WATCH],
      resources: ['g1'],
      highlight: ['g1', 'g2', 'g3'],
    },
    {
      kind: 'problema',
      title: 'Um gateway cai',
      body: [
        'O gateway 1 cai. Os 200 usuários dele perdem a conexão ao mesmo tempo, e o app de todos faz a coisa óbvia: reconecta na hora. São 200 handshakes caros chegando juntos nos dois gateways que sobraram.',
        'Veja o que acontece: os handshakes enchem as filas, estouram o tempo, o app tenta de novo na hora, e as tentativas se somam. E cada gateway que sobrou agora tenta segurar 300 conexões: a memória passa do limite e o sistema operacional mata o processo (OOM). Outro gateway cai, as conexões dele vão para os que restam, e o dominó continua. A queda de um gateway virou a queda do chat.',
      ],
      callout: { kind: 'alerta', text: 'É o [[thundering herd]] de novo, agora com conexões: todos os clientes reagem ao mesmo evento no mesmo instante.' },
      scenario: chat(),
      warmupMs: 15_000,
      script: crash,
      watch: [...WATCH],
      resources: ['g2'],
      highlight: ['g1'],
    },
    {
      kind: 'solucao',
      title: 'Cada um no seu tempo',
      body: [
        'O app não precisa reconectar no mesmo milissegundo que todos os outros. Com uma espera sorteada (o [[jitter]]) entre 0 e 5 s, e dobrando a janela a cada falha, as 200 reconexões viram ~40 por segundo, que os gateways absorvem.',
        'Troque para **Espera sorteada** e repita a queda. Os handshakes chegam espalhados e quase nenhum estoura o tempo. Mas olhe a fração conectada: ela ainda despenca. As 200 conexões chegam devagar, só que chegam todas aos dois gateways que sobraram, e a memória deles estoura do mesmo jeito. O jitter resolve a tempestade, não a falta de espaço.',
      ],
      callout: { kind: 'dica', text: 'O servidor também pode ajudar: recusar handshakes acima de um limite com "tente em X s" é load shedding aplicado a conexões.' },
      scenario: chat(),
      warmupMs: 15_000,
      script: crash,
      watch: [...WATCH],
      controls: [reconnectSelect],
      resources: ['g2'],
      highlight: ['app'],
    },
    {
      kind: 'tecnica',
      title: 'Folga para perder um',
      body: [
        'Se perder um gateway faz os outros entrarem em swap, a frota está dimensionada para o dia bom. A regra é N+1: ter gateways suficientes para que, sem um deles, os restantes ainda caibam na memória.',
        'Ligue o quarto gateway e repita a queda. Com 4, cada um segura ~150 conexões; sem um deles, ~200, e a memória fica longe do limite. O preço é um gateway a mais o tempo todo.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Um gateway que volta fica quase vazio, porque as conexões não se mudam sozinhas. Rebalancear exige desconectar parte dos usuários dos gateways cheios, com calma, para que reconectem no novo.',
      },
      scenario: chat({ users: { reconnect: 'jitter' } }),
      warmupMs: 15_000,
      script: crash,
      watch: ['connectedRate', 'p95@mensagens', 'errorRate@conexoes', 'cost'],
      controls: [gwSlider],
      resources: ['g2'],
      highlight: ['g4'],
    },
    {
      kind: 'desafio',
      title: 'O chat no ar',
      body: [
        'Em produção, a cada 12 s algum gateway cai e fica 5 s fora (deploys, falhas, atualizações do sistema). Com 3 gateways e reconexão imediata, cada queda vira uma tempestade.',
        'Faça as quedas passarem quase sem ninguém notar: poucas reconexões falhando, mensagens rápidas e a conta abaixo de US$ 1.100 por mês. As métricas olham os últimos 20 s, então sempre pegam uma queda.',
      ],
      callout: { kind: 'dica', text: 'Dois ajustes da lição, um no app e um na frota.' },
      scenario: {
        ...chat(),
        windowMs: 20_000,
        // um gateway diferente cai a cada 12 s e fica 5 s fora
        nodes: chat().nodes.map((n, i) =>
          ['g1', 'g2', 'g3'].includes(n.id) ? { ...n, params: { ...n.params, crashEveryMs: 31_000, crashMs: 5000, crashOffsetMs: 6000 + (i - 2) * 12_000 } } : n,
        ),
      },
      warmupMs: 20_000,
      watch: ['errorRate@conexoes', 'p95@mensagens', 'connectedRate', 'cost'],
      controls: [reconnectSelect, gwSlider],
      challenge: {
        goal: 'Menos de 10% das conexões falhando, mais de 85% dos usuários conectados em média, mensagens com p95 abaixo de 200 ms e custo abaixo de US$ 1.100 por mês.',
        conditions: [
          { label: 'conexões com erro < 10%', test: (s) => (s.byGroup.conexoes?.errorRate ?? 0) < 10 },
          { label: 'conectados (média) > 85%', test: (s) => (s.connectedRate ?? 0) > 0.85 },
          { label: 'p95 (mensagens) < 200 ms', test: (s) => (s.byGroup.mensagens?.p95 ?? Infinity) < 200 },
          { label: 'custo < US$ 1.100', test: (s) => s.cost < 1100 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'app', param: 'reconnect', value: 'jitter' },
          { node: 'lb', param: 'activeTargets', value: 4 },
        ],
        wrong: [[], [{ node: 'app', param: 'reconnect', value: 'jitter' }], [{ node: 'lb', param: 'activeTargets', value: 4 }]],
      },
      highlight: ['g1', 'g2', 'g3'],
    },
  ],
  quiz: [
    {
      q: 'O que costuma limitar quantos usuários um gateway de WebSocket aguenta?',
      options: [
        'Os pedidos por segundo',
        'A memória e os descritores de arquivo das conexões abertas',
        'O disco',
        'O número de mensagens por usuário',
      ],
      answer: 1,
      why: 'A maioria das conexões fica parada a maior parte do tempo, mas cada uma ocupa memória o tempo todo.',
    },
    {
      q: 'Por que reconectar imediatamente depois de uma queda piora a situação?',
      options: [
        'Porque a conexão nova é mais lenta',
        'Porque todos os clientes reconectam no mesmo instante, e os handshakes caros sobrecarregam os gateways que sobraram',
        'Porque o gateway que caiu volta mais rápido',
        'Porque as mensagens se perdem',
      ],
      answer: 1,
      why: 'É uma onda sincronizada. Falhas geram novas tentativas imediatas, e a onda se realimenta.',
    },
    {
      q: '4 gateways com 70% da memória ocupada cada. Um cai. O que acontece com os outros?',
      options: ['Ficam com ~70%', 'Ficam com ~93%', 'Ficam com ~140%', 'Ficam com ~50%'],
      answer: 1,
      why: 'As conexões do que caiu se espalham pelos 3 restantes: 70% × 4 ÷ 3 ≈ 93%. Perto do limite, mas cabe. Com 3 gateways a 70%, seriam 105%.',
    },
  ],
};
