import { server, users } from '../builders';
import type { Lesson } from '../types';

export const lesson: Lesson = {
  slug: 'latencia-e-vazao',
  chapter: 'fundamentos',
  title: 'Latência e vazão',
  summary: 'Quanto demora e quanto cabe: as duas medidas que governam qualquer sistema, e a fila que liga uma à outra.',
  minutes: 14,
  level: 'iniciante',
  goals: [
    'Separar latência (tempo por pedido) de vazão (pedidos por segundo)',
    'Ler p50, p95 e p99 e entender por que a média engana',
    'Reconhecer o “joelho” da curva: latência explode perto de 100% de uso',
    'Usar a Lei de Little para dimensionar concorrência',
    'Entender por que uma fila longa derruba a vazão útil sob sobrecarga',
  ],
  steps: [
    {
      kind: 'tecnica',
      title: 'Duas perguntas diferentes',
      body: [
        '[[latência]] responde “quanto tempo **um** pedido leva?”. [[vazão]] responde “quantos pedidos o sistema conclui **por segundo**?”. Parecem a mesma coisa, mas não são.',
        'Este servidor tem 4 vagas de execução e gasta ~40 ms por pedido. Aumente a **distância de rede**: a latência sobe, mas a vazão não muda, porque o servidor continua igualmente ocupado. Agora aumente a carga: a vazão acompanha, e a latência quase não se mexe… por enquanto.',
      ],
      callout: { kind: 'ideia', text: 'Uma rodovia larga e longa tem muita vazão e muita latência. Uma rua curta e estreita, o contrário.' },
      scenario: { nodes: [users('users', { target: 'app', rps: 40 }), server('app')] },
      watch: ['p50', 'throughput', 'errorRate'],
      controls: [
        { type: 'slider', node: 'users', param: 'netMs', label: 'Rede (ida)', min: 5, max: 150, step: 5, unit: 'ms' },
        { type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 10, max: 90, step: 5, unit: '/s' },
      ],
      highlight: ['app'],
      resources: ['app'],
    },
    {
      kind: 'problema',
      title: 'A média mente',
      body: [
        'Uma pequena fração dos pedidos é **pesada** (relatório, busca sem índice) e custa 12× mais. Com 3% deles, o [[percentil]] **p50** quase não muda, mas o **p99** salta para centenas de milissegundos.',
        'A média ficaria em torno de 90 ms e esconderia tudo isso. Só que um usuário que abre 20 páginas por sessão tem boa chance de pegar pelo menos uma lenta: para ele, a cauda **é** a experiência. Por isso metas sérias (SLOs) são escritas em p95 ou p99, nunca em média.',
      ],
      callout: { kind: 'alerta', text: 'Média de latência é quase sempre a métrica errada. Ela some com a cauda, que é justamente o que dói.' },
      scenario: { nodes: [users('users', { target: 'app', rps: 40, heavyRatio: 0.03 }), server('app')] },
      watch: ['p50', 'p95', 'p99'],
      controls: [
        { type: 'slider', node: 'users', param: 'heavyRatio', label: 'Fração de pedidos pesados', min: 0, max: 0.1, step: 0.01 },
        { type: 'slider', node: 'app', param: 'heavyFactor', label: 'Custo do pedido pesado', min: 1, max: 20, step: 1, unit: '×' },
      ],
    },
    {
      kind: 'experimento',
      title: 'O joelho da curva',
      body: [
        'A [[utilização]] é a fração do tempo em que o servidor está ocupado. Com ~100 pedidos/s de capacidade, 50 pedidos/s significam 50% de uso.',
        'Suba a carga devagar, de 10 em 10. Até uns 70% a latência mal se mexe. Depois disso ela começa a dobrar, e perto de 95% ela **explode**: qualquer rajada aleatória de chegadas encontra todas as vagas ocupadas e vira fila, e a fila não tem tempo de esvaziar antes da próxima rajada.',
        'Passe de 100 pedidos/s e a fila só cresce: a latência sobe até o limite da fila, e o resto vira erro.',
      ],
      callout: {
        kind: 'dica',
        text: 'Planeje para operar abaixo de ~70% de uso no pico. A folga não é desperdício: é o que mantém o p95 estável quando o tráfego oscila.',
      },
      scenario: { nodes: [users('users', { target: 'app', rps: 50 }), server('app')] },
      watch: ['p95', 'p50', 'throughput', 'errorRate'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 10, max: 130, step: 5, unit: '/s' }],
      highlight: ['app'],
      resources: ['app'],
    },
    {
      kind: 'tecnica',
      title: 'Lei de Little: L = λ · W',
      body: [
        'A [[lei de little]] diz que, em regime estável, o número médio de pedidos **dentro** de um sistema (L) é a taxa de chegada (λ) vezes o tempo que cada um passa lá dentro (W). Vale para qualquer fila: servidor, banco, caixa de supermercado.',
        'Use ao contrário para achar capacidade: com 4 vagas e 40 ms por pedido, o servidor comporta no máximo 4 / 0,04 s = **100 pedidos/s**. Dobre as vagas ou corte o tempo pela metade e o teto dobra. Teste os dois sliders com a carga em 120/s.',
        'E para dimensionar: se você quer 500 pedidos/s com 200 ms cada, precisa de pelo menos 500 × 0,2 = **100** pedidos em andamento ao mesmo tempo (conexões, threads, slots no pool do banco).',
      ],
      callout: { kind: 'ideia', text: 'Vazão máxima = concorrência ÷ tempo de serviço. Se um dos dois não mudar, a vazão também não muda.' },
      scenario: { nodes: [users('users', { target: 'app', rps: 120 }), server('app')] },
      watch: ['throughput', 'p95', 'errorRate'],
      controls: [
        { type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 20, max: 250, step: 10, unit: '/s' },
        { type: 'slider', node: 'app', param: 'concurrency', label: 'Vagas de execução', min: 1, max: 16, step: 1 },
        { type: 'slider', node: 'app', param: 'serviceMs', label: 'Tempo por pedido', min: 10, max: 100, step: 5, unit: 'ms' },
      ],
    },
    {
      kind: 'desafio',
      title: 'Quanto esse servidor aguenta?',
      body: [
        'O produto exige **p95 abaixo de 200 ms**. O servidor está recebendo 110 pedidos/s, acima da capacidade, e o p95 está na casa dos 800 ms.',
        'Sem mexer no servidor, encontre uma carga que ele sustente dentro da meta, e que ainda seja útil. É esse número, e não os “100/s” teóricos, que vai para o planejamento de capacidade.',
      ],
      scenario: { nodes: [users('users', { target: 'app', rps: 110 }), server('app')] },
      watch: ['p95', 'throughput', 'errorRate'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 10, max: 130, step: 5, unit: '/s' }],
      challenge: {
        goal: 'p95 abaixo de 200 ms servindo pelo menos 45 pedidos/s com sucesso.',
        conditions: [
          { label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 },
          { label: 'vazão útil ≥ 45/s', test: (s) => s.throughput >= 45 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
        ],
        holdMs: 4000,
        solution: [{ node: 'users', param: 'rps', value: 60 }],
      },
    },
    {
      kind: 'problema',
      title: 'Fila longa: trabalhando para ninguém',
      body: [
        'Para “não perder pedidos”, alguém aumentou a fila do servidor para 500. Os clientes desistem depois de 2 s ([[timeout]]). Aos 2 s de simulação chega um pico de 150 pedidos/s.',
        'Observe a [[vazão]] útil: primeiro a latência sobe, depois cai a zero. O servidor continua 100% ocupado, mas cada pedido que ele termina esperou mais de 2 s na fila, e o cliente já foi embora. É trabalho jogado fora.',
        'Pela Lei de Little: 500 pedidos na fila ÷ 100/s de capacidade = 5 s de espera. Nenhum pedido sai a tempo. Tente baixar a carga para 90/s: a fila ainda demora para escoar.',
      ],
      callout: { kind: 'alerta', text: 'Fila não cria capacidade. Sob sobrecarga ela só transforma erro rápido em erro lento.' },
      scenario: { nodes: [users('users', { target: 'app', rps: 60 }), server('app', { queueLimit: 500 })] },
      script: [{ at: 2000, label: 'Pico: 150 pedidos/s', run: (sim) => sim.setParam('users', 'rps', 150) }],
      watch: ['throughput', 'p95', 'errorRate'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 20, max: 200, step: 10, unit: '/s' }],
      highlight: ['app'],
      resources: ['app'],
    },
    {
      kind: 'desafio',
      title: 'Falhar rápido para servir mais',
      body: [
        'Mesma sobrecarga: 150 pedidos/s contra uma capacidade de ~100. Um terço dos pedidos **vai** falhar, não há mágica. A pergunta é se os outros dois terços vão dar certo.',
        'Com fila curta, o servidor recusa o excesso na hora (HTTP 503) e só aceita o que consegue terminar antes do timeout. Isso é [[load shedding]]: o cliente recusado pode tentar outro servidor ou mostrar um erro rápido, e os aceitos são atendidos com folga.',
      ],
      callout: { kind: 'dica', text: 'Bom tamanho de fila ≈ vazão × espera tolerável. Para 100/s e 100 ms de espera aceitável, ~10 pedidos.' },
      scenario: { nodes: [users('users', { target: 'app', rps: 150 }), server('app', { queueLimit: 500 })] },
      warmupMs: 8000,
      watch: ['throughput', 'p95', 'errorRate'],
      controls: [{ type: 'slider', node: 'app', param: 'queueLimit', label: 'Tamanho máximo da fila', min: 0, max: 500, step: 4 }],
      challenge: {
        goal: 'Recupere a vazão útil para 80/s ou mais com p95 abaixo de 400 ms, sem reduzir a carga.',
        conditions: [
          { label: 'vazão útil ≥ 80/s', test: (s) => s.throughput >= 80 },
          { label: 'p95 < 400 ms', test: (s) => s.p95 != null && s.p95 < 400 },
        ],
        holdMs: 4000,
        solution: [{ node: 'app', param: 'queueLimit', value: 8 }],
      },
    },
  ],
  quiz: [
    {
      q: 'O p50 da sua API é 80 ms e a média é 95 ms. O que você pode concluir sobre o p99?',
      options: ['Fica perto de 95 ms', 'Fica abaixo de 100 ms', 'Nada: pode estar em 150 ms ou em 2 s', 'É o dobro do p50'],
      answer: 2,
      why: 'Média e mediana dizem pouco sobre a cauda. Poucos pedidos muito lentos quase não movem a média, mas definem o p99.',
    },
    {
      q: 'Um servidor está com 92% de utilização e o p95 oscila muito. Qual é a explicação mais provável?',
      options: [
        'O código ficou mais lento',
        'Perto da saturação, pequenas rajadas viram fila e a latência cresce de forma não linear',
        'A rede está congestionada',
        'O servidor precisa de mais memória',
      ],
      answer: 1,
      why: 'É o joelho da curva: sem folga, qualquer pico de chegadas forma fila, e o tempo de espera cresce muito mais rápido que a utilização.',
    },
    {
      q: 'Cada pedido leva 50 ms e você precisa de 400 pedidos/s. Quantos pedidos precisam estar em andamento ao mesmo tempo, no mínimo?',
      options: ['8', '20', '50', '400'],
      answer: 1,
      why: 'Lei de Little: L = λ · W = 400/s × 0,05 s = 20. Com menos concorrência que isso, a vazão não chega a 400/s.',
    },
    {
      q: 'Sob sobrecarga, por que reduzir a fila do servidor pode AUMENTAR a vazão útil?',
      options: [
        'Porque o servidor processa mais rápido com fila curta',
        'Porque evita gastar trabalho em pedidos cujos clientes já desistiram por timeout',
        'Porque reduz o uso de memória',
        'Porque o balanceador passa a mandar menos tráfego',
      ],
      answer: 1,
      why: 'Com fila longa, a espera passa do timeout e o servidor só termina pedidos que ninguém aguarda mais. Fila curta recusa o excesso cedo e atende a tempo o que aceitou.',
    },
  ],
};
