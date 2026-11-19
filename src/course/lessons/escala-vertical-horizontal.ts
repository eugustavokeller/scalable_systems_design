import { lb, pool, server, users } from '../builders';
import type { Lesson } from '../types';

/** Máquina grande: 4× os núcleos e CPU mais nova (≈25% mais rápida), por quase 8× o preço. */
const big = { concurrency: 16, vcpu: 16, serviceMs: 30, costPerMonth: 1100 };

export const lesson: Lesson = {
  slug: 'escala-vertical-horizontal',
  chapter: 'escala',
  title: 'Escala vertical e horizontal',
  summary: 'Comprar uma máquina maior ou mais máquinas iguais: o que cada caminho custa, onde ele trava e o que exige do código.',
  minutes: 12,
  level: 'iniciante',
  goals: [
    'O que a escala vertical compra e por que o preço cresce mais rápido que a capacidade',
    'Por que uma máquina só é sempre um ponto único de falha',
    'Escala horizontal: capacidade em fatias, com load balancer na frente',
    'Por que escalar horizontalmente exige servidores sem estado',
    'Dimensionar com uma máquina de sobra (N+1)',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Um servidor no limite',
      body: [
        'O produto cresceu. O servidor único (4 núcleos, ~40 ms por pedido) aguenta uns 100 pedidos/s, e o tráfego de pico já chegou a 90.',
        'Arraste a carga para 150 ou 200, o que o marketing promete para o mês que vem. Os recursos do servidor mostram a CPU cravada em 100%: não há configuração que salve, falta capacidade. As duas saídas são uma máquina **maior** ou **mais** máquinas.',
      ],
      scenario: { nodes: [users('users', { target: 'app', rps: 90 }), server('app', { vcpu: 4 })] },
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      resources: ['app'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 20, max: 250, step: 10, unit: '/s' }],
      highlight: ['app'],
    },
    {
      kind: 'solucao',
      title: 'Escala vertical: uma máquina maior',
      body: [
        '[[escala vertical]] é trocar o servidor por um mais forte: 16 núcleos em vez de 4, CPU de geração mais nova (30 ms por pedido em vez de 40). Pela Lei de Little, o teto sobe de ~100 para 16 / 0,03 s ≈ **530 pedidos/s**.',
        'A grande vantagem: **nada muda no código**. Sem balanceador, sem sessão compartilhada, sem rede entre as partes. Para muitos sistemas, é o primeiro passo certo.',
        'Agora olhe o custo: 4× a capacidade por quase 8× o preço. Nas nuvens, o preço por núcleo sobe nas máquinas grandes, e as gigantes custam mais ainda. Leve a carga a 600/s: há um último tamanho no catálogo, e depois dele não há para onde ir.',
      ],
      callout: { kind: 'alerta', text: 'Escala vertical tem teto físico e preço superlinear. Ela compra tempo, não uma estratégia.' },
      scenario: { nodes: [users('users', { target: 'big', rps: 300 }), server('big', big, { label: 'Servidor 16 núcleos' })] },
      watch: ['p95', 'throughput', 'errorRate', 'cost'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 50, max: 700, step: 25, unit: '/s' }],
      highlight: ['big'],
      resources: ['big'],
    },
    {
      kind: 'problema',
      title: 'Todos os ovos numa cesta',
      body: [
        'A máquina grande aguenta o tráfego, mas continua sendo **uma**. Desligue-a: um kernel panic, uma atualização de sistema, uma falha de disco, e 100% dos usuários veem erro.',
        'Ela é um [[ponto único de falha]]. Para ter redundância, você precisaria de uma segunda máquina igual, parada, esperando: mais US$ 1.100 por mês para não fazer nada na maior parte do tempo.',
      ],
      callout: { kind: 'ideia', text: 'Manutenção planejada também é queda. Com uma máquina só, todo deploy de kernel é uma janela de indisponibilidade.' },
      scenario: { nodes: [users('users', { target: 'big', rps: 300 }), server('big', big, { label: 'Servidor 16 núcleos' })] },
      watch: ['errorRate', 'throughput', 'cost'],
      controls: [{ type: 'down', node: 'big', label: 'Servidor 16 núcleos' }],
      highlight: ['big'],
    },
    {
      kind: 'solucao',
      title: 'Escala horizontal: mais máquinas iguais',
      body: [
        '[[escala horizontal]] é somar máquinas comuns atrás de um [[load balancer]]. Quatro servidores de 4 núcleos dão ~400 pedidos/s por **US$ 580** (4 × 140 + 20 do balanceador), quase metade do preço da máquina grande.',
        'Derrube um servidor: com [[health check]] ligado, o balanceador o tira do pool e você perde 25% da capacidade, não 100%. Derrube dois com a carga em 300/s e veja o que acontece quando a sobra acaba.',
        'Precisa de mais? Adiciona-se outra máquina. O custo cresce de forma linear, e o teto passa a ser o que vem depois (banco, rede), não o tamanho de um servidor.',
      ],
      scenario: {
        nodes: [
          users('users', { target: 'lb', rps: 240 }),
          lb('lb', { targets: ['a', 'b', 'c', 'd'], strategy: 'least-conn', healthChecks: true }),
          ...pool(4),
        ],
      },
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      controls: [
        { type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 50, max: 500, step: 10, unit: '/s' },
        { type: 'down', node: 'a', label: 'Servidor A' },
        { type: 'down', node: 'b', label: 'Servidor B' },
      ],
      highlight: ['lb'],
    },
    {
      kind: 'tecnica',
      title: 'O preço: servidores sem estado',
      body: [
        'O balanceador manda cada pedido para qualquer servidor. Se o carrinho de compras ficou guardado na memória do Servidor A, o próximo pedido, que caiu no B, encontra um carrinho vazio. E se o A cair, o carrinho morre junto.',
        'Por isso a escala horizontal exige servidores [[stateless]]: nada que importe fica na memória ou no disco local. Sessão vai para um armazenamento compartilhado (Redis, banco) ou para um token assinado no próprio cliente; arquivos enviados vão para um object storage.',
        'Com isso, qualquer servidor atende qualquer pedido, e máquinas podem nascer e morrer a qualquer hora. Desligue servidores à vontade: com estado compartilhado, o usuário não perceberia nada além de um pouco mais de latência.',
      ],
      callout: {
        kind: 'dica',
        text: '“Sticky sessions” (prender o usuário a um servidor) disfarçam o problema, mas desequilibram a carga e perdem a sessão quando o servidor cai.',
      },
      scenario: {
        nodes: [
          users('users', { target: 'lb', rps: 200 }),
          lb('lb', { targets: ['a', 'b', 'c', 'd'], strategy: 'least-conn', healthChecks: true }),
          ...pool(4),
        ],
      },
      watch: ['errorRate', 'p95', 'throughput'],
      controls: [
        { type: 'down', node: 'a', label: 'Servidor A' },
        { type: 'down', node: 'b', label: 'Servidor B' },
        { type: 'down', node: 'c', label: 'Servidor C' },
        { type: 'down', node: 'd', label: 'Servidor D' },
      ],
    },
    {
      kind: 'desafio',
      title: 'Sobreviver à queda no pico',
      body: [
        'Pico de 240 pedidos/s. Três servidores (A, B, C) dão conta, a 80% de uso. Mas aos 2 s o **Servidor A cai**, e dois servidores não seguram 240/s.',
        'D e E já estão provisionados, mas desligados. Ligue o mínimo necessário para que a queda de uma máquina não derrube o serviço. Isso é dimensionar com [[n+1]]: a capacidade necessária **mais uma** máquina de sobra. Na vertical, a mesma garantia custaria uma segunda máquina de US$ 1.100; aqui custa US$ 140.',
      ],
      callout: { kind: 'dica', text: 'Para cada máquina ligada, pergunte: se ela cair agora, as outras aguentam o pico abaixo de ~80% de uso?' },
      scenario: {
        nodes: [
          users('users', { target: 'lb', rps: 240 }),
          lb('lb', { targets: ['a', 'b', 'c', 'd', 'e'], strategy: 'least-conn', healthChecks: true }),
          ...pool(5, {}, { d: { down: true }, e: { down: true } }),
        ],
      },
      script: [{ at: 2000, label: 'Servidor A caiu', run: (sim) => sim.setDown('a', true) }],
      watch: ['p95', 'errorRate', 'throughput', 'cost'],
      controls: [
        { type: 'down', node: 'd', label: 'Servidor D' },
        { type: 'down', node: 'e', label: 'Servidor E' },
      ],
      challenge: {
        goal: 'Com o Servidor A fora do ar, mantenha p95 < 250 ms e erros < 0,5%.',
        conditions: [
          { label: 'p95 < 250 ms', test: (s) => s.p95 != null && s.p95 < 250 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
        ],
        holdMs: 4000,
        solution: [{ node: 'd', param: 'down', value: false }],
      },
    },
  ],
  quiz: [
    {
      q: 'Qual é a principal vantagem da escala vertical sobre a horizontal?',
      options: [
        'Custa menos por unidade de capacidade',
        'Não exige mudanças na arquitetura nem no código',
        'Elimina o ponto único de falha',
        'Não tem limite de crescimento',
      ],
      answer: 1,
      why: 'Trocar por uma máquina maior é transparente para a aplicação. Mas o preço cresce mais rápido que a capacidade, há um teto e a máquina continua sendo única.',
    },
    {
      q: 'Você tem 4 servidores atrás de um balanceador e um deles cai. Com health checks, quanto da capacidade se perde?',
      options: ['Toda', 'Cerca de 25%', 'Nada, os outros compensam automaticamente', 'Cerca de 50%'],
      answer: 1,
      why: 'Cada servidor é uma fatia da capacidade. Perder um de quatro tira 25%, e o serviço segue de pé se os outros três tiverem folga para absorver a carga.',
    },
    {
      q: 'Depois de escalar horizontalmente, usuários reclamam que são deslogados aleatoriamente. Causa mais provável?',
      options: [
        'O balanceador está usando round robin',
        'A sessão está guardada na memória de cada servidor',
        'Os servidores estão com CPU alta',
        'Falta health check',
      ],
      answer: 1,
      why: 'Se a sessão vive na memória local, um pedido que cai em outro servidor não a encontra. A solução é tornar o servidor stateless e guardar a sessão num armazenamento compartilhado.',
    },
    {
      q: 'O pico exige 3 servidores. Quantos você deveria manter ligados para tolerar a queda de um?',
      options: ['3', '4', '6', '1 maior'],
      answer: 1,
      why: 'N+1: a capacidade necessária mais uma máquina de sobra. Com 4, a queda de qualquer uma ainda deixa os 3 necessários.',
    },
  ],
};
