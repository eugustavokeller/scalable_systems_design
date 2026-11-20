import { lb, pool, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Testes de carga e caos (roteiro 5): descobrir os limites antes dos usuários. Frota de 4 servidores
 * (~100 pedidos/s cada) atrás de um LB.
 */
const frota = (rps: number, balancer: NodeParams = {}, server: NodeParams = {}, n = 3): Scenario => ({
  windowMs: 4000,
  nodes: [
    users('users', { target: 'lb', rps }, { label: 'Gerador de carga' }),
    lb('lb', { targets: ['a', 'b', 'c', 'd'], strategy: 'least-conn', healthChecks: false, activeTargets: n, ...balancer }),
    ...pool(4, { concurrency: 4, serviceMs: 40, queueLimit: 40, ...server }),
  ],
});
const kill: ScriptEvent[] = [{ at: 2000, label: 'Caos: servidor B é desligado', run: (sim) => sim.setDown('b', true) }];

export const lesson: Lesson = {
  slug: 'testes-de-carga',
  chapter: 'confiabilidade',
  title: 'Testes de carga e caos',
  summary: 'Descobrir os limites antes dos usuários: carga crescente até o ponto de quebra, testes longos que acham vazamentos, e desligar coisas de propósito para ver se o sistema aguenta.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    'Teste de carga: achar o joelho da curva',
    'Teste de stress e o que acontece depois do limite',
    'Teste longo (soak): os problemas que só o tempo mostra',
    'Engenharia do caos: falhas de propósito, com controle',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Qual é o limite?',
      body: [
        'O lançamento é na semana que vem, e ninguém sabe quanto o sistema aguenta. Os testes de unidade passam, staging funciona, mas staging nunca recebeu mais que 20 pedidos por segundo.',
        'Um **teste de carga** aumenta a carga aos poucos e mede latência e erros a cada degrau. Suba a carga do gerador e procure o joelho da curva: o ponto em que o p95 deixa de crescer devagar e dispara.',
      ],
      callout: { kind: 'dica', text: 'Teste com a mistura real de pedidos (leitura, escrita, busca), dados do tamanho de produção e clientes que se comportam como usuários: com pausas, retries e timeouts.' },
      scenario: frota(100),
      watch: ['p95', 'errorRate', 'throughput', 'p99'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Carga gerada', min: 20, max: 450, step: 10, unit: '/s' }],
      highlight: ['users'],
    },
    {
      kind: 'experimento',
      title: 'Além do limite',
      body: [
        'O **teste de stress** passa do limite de propósito, para ver como o sistema falha. Aqui a carga está em 380 por segundo, acima dos ~300 que três servidores aguentam. Falhar com 503 rápidos e voltar sozinho quando a carga cai é um bom resultado; travar e continuar travado é um ruim.',
        'Baixe a carga para 200 e veja se o sistema volta. Depois suba de novo e observe a vazão útil: ela deveria ficar no teto, não despencar.',
      ],
      callout: { kind: 'alerta', text: 'Se a vazão útil cai quando a carga passa do limite, o sistema tem colapso por sobrecarga: retries, filas longas demais, trabalho jogado fora. As lições de load shedding e de retries mostram como evitar.' },
      scenario: frota(380),
      watch: ['throughput', 'errorRate', 'p95', 'p99'],
      controls: [{ type: 'slider', node: 'users', param: 'rps', label: 'Carga gerada', min: 20, max: 450, step: 10, unit: '/s' }],
      highlight: ['lb'],
    },
    {
      kind: 'tecnica',
      title: 'O teste que dura horas',
      body: [
        'Alguns problemas não aparecem em dez minutos. Um vazamento de memória pequeno (aqui, 60 MB por segundo de simulação) só derruba o servidor quando a memória acaba e ele entra em swap. O **teste longo** (soak) roda carga normal por horas para achar isso, e conexões que nunca fecham, arquivos de log que enchem o disco, caches que só crescem.',
        'Deixe rodar e olhe as barras de memória do servidor A, e o p95 subindo sem a carga mudar. Desligue e religue o servidor A: a memória volta ao começo, e a contagem recomeça. Reiniciar esconde o vazamento; só corrigir resolve.',
      ],
      callout: { kind: 'ideia', text: 'É por isso que alertas olham tendências (memória crescendo sem parar), não só limites.' },
      scenario: frota(200, {}, { ramGb: 2, baseRamGb: 0.5, leakMbPerS: 60 }),
      watch: ['p95', 'errorRate', 'throughput', 'p99'],
      controls: [{ type: 'down', node: 'a', label: 'Servidor A' }],
      resources: ['a'],
      highlight: ['a'],
    },
    {
      kind: 'tecnica',
      title: 'Desligar de propósito',
      body: [
        'A **engenharia do caos** desliga coisas em produção, de propósito, com hipótese e plano de reversão: "se um servidor cair, ninguém percebe". Aqui o servidor B é desligado aos 2 s. Os erros sobem e não voltam. Pior: com a estratégia de menos conexões, o servidor morto responde erro na hora, parece o mais livre de todos e recebe a maior parte dos pedidos.',
        'O teste achou o defeito antes de um incidente de verdade: o LB está sem health checks. Ligue-os e repita. O servidor morto sai da rotação em menos de um segundo, e os dois restantes absorvem a carga.',
      ],
      callout: { kind: 'dica', text: 'Comece pequeno: num horário com gente olhando, com uma fração do tráfego, uma falha de cada vez. Depois automatize, como o Chaos Monkey da Netflix.' },
      scenario: frota(150),
      script: kill,
      watch: ['errorRate', 'p95', 'throughput', 'p99'],
      controls: [{ type: 'toggle', node: 'lb', param: 'healthChecks', label: 'Health checks' }],
      highlight: ['lb', 'b'],
    },
    {
      kind: 'desafio',
      title: 'O dia do caos',
      body: [
        'O plano para o dia do caos: com 240 pedidos por segundo, desligar um servidor e nada acontecer para o usuário. A frota tem 3 servidores ligados, sem health checks.',
        'Prepare o sistema para passar no teste.',
      ],
      callout: { kind: 'dica', text: 'Duas perguntas: o LB percebe a queda? E os que sobram aguentam a carga sozinhos?' },
      scenario: frota(240),
      script: kill,
      watch: ['errorRate', 'p95', 'throughput', 'cost'],
      controls: [
        { type: 'toggle', node: 'lb', param: 'healthChecks', label: 'Health checks' },
        { type: 'slider', node: 'lb', param: 'activeTargets', label: 'Servidores ligados', min: 2, max: 4, step: 1 },
      ],
      challenge: {
        goal: 'Depois da queda: erros abaixo de 1% e p95 abaixo de 250 ms.',
        conditions: [
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 250 ms', test: (s) => s.p95 != null && s.p95 < 250 },
          { label: 'depois da queda', test: (s) => s.t >= 9000 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'lb', param: 'healthChecks', value: true },
          { node: 'lb', param: 'activeTargets', value: 4 },
        ],
        wrong: [[], [{ node: 'lb', param: 'healthChecks', value: true }], [{ node: 'lb', param: 'activeTargets', value: 4 }]],
      },
      highlight: ['lb'],
    },
  ],
  quiz: [
    {
      q: 'O que um teste de carga com degraus crescentes procura?',
      options: ['Bugs de lógica', 'O ponto em que a latência dispara e os erros começam (o joelho da curva)', 'Problemas de segurança', 'O custo mensal'],
      answer: 1,
      why: 'Saber onde fica o joelho é saber quanta folga você tem, e quando precisa escalar.',
    },
    {
      q: 'Que tipo de problema um teste longo (soak) costuma revelar?',
      options: ['Picos de tráfego', 'Vazamentos de memória, conexões e disco que só acumulam com o tempo', 'Erros de compilação', 'Falta de índices'],
      answer: 1,
      why: 'Esses problemas crescem devagar e só derrubam o sistema depois de horas.',
    },
    {
      q: 'O que diferencia engenharia do caos de simplesmente quebrar coisas?',
      options: ['Nada', 'Uma hipótese clara, escopo controlado, observação e um plano de reversão', 'Só ser feito em staging', 'Usar ferramentas pagas'],
      answer: 1,
      why: 'É um experimento: você prevê o que deve acontecer, injeta a falha com cuidado e aprende com a diferença.',
    },
  ],
};
