import { lb, pool, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Deploy sem queda (roteiro 4): 4 servidores (~100 pedidos/s cada) atrás de um LB que faz deploys
 * contínuos. Cada servidor leva 4 s para reiniciar. A janela das métricas (15 s) sempre pega um deploy.
 */
const SLO = { latencyMs: 500, target: 0.99, budgetWindowMs: 60_000 };
const frota = (rps: number, p: NodeParams = {}, surge = false): Scenario => ({
  slo: SLO,
  windowMs: 15_000,
  nodes: [
    users('users', { target: 'lb', rps }),
    lb('lb', {
      targets: surge ? ['a', 'b', 'c', 'd', 'e'] : ['a', 'b', 'c', 'd'],
      deployEveryMs: 3000,
      deployBootMs: 4000,
      deployBatch: 1,
      drain: false,
      canary: false,
      deploySurge: surge ? 1 : 0,
      useSurge: false,
      canaryMs: 2000,
      ...p,
    }),
    ...pool(surge ? 5 : 4, { concurrency: 4, serviceMs: 40, queueLimit: 40 }),
  ],
});

const batchSlider = { type: 'slider' as const, node: 'lb', param: 'deployBatch' as const, label: 'Servidores por vez', min: 1, max: 4, step: 1 };
const drainToggle = { type: 'toggle' as const, node: 'lb', param: 'drain' as const, label: 'Drenar antes de reiniciar' };
const surgeToggle = { type: 'toggle' as const, node: 'lb', param: 'useSurge' as const, label: 'Servidor extra durante o deploy' };
const canaryToggle = { type: 'toggle' as const, node: 'lb', param: 'canary' as const, label: 'Canário' };

export const lesson: Lesson = {
  slug: 'deploy',
  chapter: 'confiabilidade',
  title: 'Deploy sem queda',
  summary: 'Toda versão nova é uma pequena falha planejada. Trocar os servidores aos poucos, drenar antes de desligar, ter folga para a troca e soltar a versão nova primeiro num canário.',
  minutes: 14,
  level: 'intermediário',
  goals: [
    'Por que reiniciar tudo de uma vez é uma queda',
    'Rolling deploy e drenagem de conexões',
    'Capacidade durante a troca: a folga ou o servidor extra',
    'Canário: limitar o estrago de uma versão ruim',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Deploy é queda',
      body: [
        'O time faz deploy o tempo todo: assim que um termina, o próximo começa. A frota tem 4 servidores, e cada um leva 4 s para reiniciar com a versão nova. Hoje o deploy reinicia **os 4 de uma vez**.',
        'O sistema tem um [[slo]] de 99% dos pedidos bons. Olhe o **burn rate**: o orçamento de erros vai embora dezenas de vezes mais rápido que o permitido, só com deploys. Nenhum bug, nenhuma falha de máquina.',
      ],
      callout: { kind: 'alerta', text: 'Quando os deploys são frequentes, a indisponibilidade planejada passa a ser a maior parte da indisponibilidade.' },
      scenario: frota(240, { deployBatch: 4 }),
      watch: ['errorRate', 'burnRate', 'budgetLeft', 'throughput'],
      highlight: ['lb'],
    },
    {
      kind: 'solucao',
      title: 'Um de cada vez',
      body: [
        'Um [[rolling deploy]] troca os servidores em ondas. Com um por vez, sempre há três atendendo, e três dão conta de 240 pedidos por segundo.',
        'Baixe para 1 servidor por vez. Os erros caem bastante, mas não zeram: o LB continua mandando um quarto dos pedidos para o servidor que está reiniciando, e os que estavam em andamento morrem junto com o processo.',
      ],
      callout: { kind: 'dica', text: 'Health checks ajudam, mas só depois de algumas falhas seguidas. O LB precisa saber **antes** que o servidor vai sair.' },
      scenario: frota(240, { deployBatch: 4 }),
      watch: ['errorRate', 'burnRate', 'budgetLeft', 'throughput'],
      controls: [batchSlider],
      highlight: ['lb'],
    },
    {
      kind: 'tecnica',
      title: 'Drenar antes de desligar',
      body: [
        'Drenar é avisar o LB primeiro: o servidor sai da rotação, termina o que está fazendo e só então reinicia. Quando volta, entra de novo na rotação.',
        'Ligue a drenagem. Os erros vão praticamente a zero e o burn rate fica abaixo de 1. Na prática, isso é o processo tratando o sinal de desligamento (SIGTERM) com calma: parar de aceitar, esperar as requisições abertas, sair.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Mudanças no banco precisam do mesmo cuidado. Durante o rolling, as versões velha e nova rodam juntas, então o esquema tem que servir às duas: primeiro adicione (expandir), migre, e só remova o que é velho num deploy seguinte (contrair).',
      },
      scenario: frota(240, { drain: false }),
      watch: ['errorRate', 'burnRate', 'p95', 'throughput'],
      controls: [drainToggle],
      highlight: ['lb'],
    },
    {
      kind: 'experimento',
      title: 'Sem folga para a troca',
      body: [
        'A carga subiu para 360 pedidos por segundo. Com os 4 servidores, ainda sobra um pouco. Durante o deploy, com um reiniciando, sobram três, que aguentam ~300. Cada onda vira uma pequena sobrecarga: fila, latência e erros.',
        'Ligue um servidor extra durante o deploy: ele entra com a versão nova antes da primeira onda e sai no fim. A frota nunca fica abaixo de 4. É o "max surge" dos orquestradores, e ele custa só enquanto o deploy roda.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Blue-green leva a ideia ao extremo: uma frota inteira nova sobe ao lado da velha, e o LB troca todo o tráfego de uma vez. Voltar atrás é trocar de novo. O preço é o dobro de máquinas durante a troca.',
      },
      scenario: frota(360, { drain: true }, true),
      watch: ['errorRate', 'p95', 'burnRate', 'cost'],
      controls: [surgeToggle],
      highlight: ['lb', 'e'],
    },
    {
      kind: 'tecnica',
      title: 'Canário',
      body: [
        'Agora a versão nova tem um bug: recusa 20% dos pedidos. Sem proteção, o rolling deploy a espalha pela frota inteira, e um em cada cinco pedidos falha até alguém perceber.',
        'Ligue o **canário**: a versão nova vai primeiro para um servidor só, e o deploy observa os erros dele por 2 s. Se passarem de 1%, a versão volta e o deploy para. O bug ainda atinge uma parte do tráfego daquele servidor, por alguns segundos, mas não a frota.',
      ],
      callout: {
        kind: 'dica',
        text: 'O canário só funciona com uma métrica que diga "pior que antes". Por isso ele costuma andar junto com o SLO: o critério para voltar atrás é o mesmo número que você promete.',
      },
      scenario: frota(240, { drain: true, releaseFail: 0.2 }),
      watch: ['errorRate', 'burnRate', 'budgetLeft', 'throughput'],
      controls: [canaryToggle],
      highlight: ['lb', 'a'],
    },
    {
      kind: 'desafio',
      title: 'Sexta-feira, 360 pedidos por segundo',
      body: [
        'Carga alta (360/s), deploy de tudo de uma vez, sem drenagem, e uma versão nova que recusa 10% dos pedidos. O orçamento de erros está derretendo.',
        'Configure o deploy para que o SLO volte a ser cumprido com folga.',
      ],
      callout: { kind: 'dica', text: 'São quatro ideias da lição, e cada uma tira um pedaço dos erros: ondas pequenas, drenagem, capacidade extra e canário.' },
      scenario: frota(360, { deployBatch: 4, releaseFail: 0.1 }, true),
      watch: ['errorRate', 'burnRate', 'p95', 'budgetLeft'],
      controls: [batchSlider, drainToggle, surgeToggle, canaryToggle],
      challenge: {
        goal: 'Burn rate abaixo de 1 e p95 abaixo de 300 ms.',
        conditions: [
          { label: 'burn rate < 1', test: (s) => s.burnRate != null && s.burnRate < 1 },
          { label: 'p95 < 300 ms', test: (s) => s.p95 != null && s.p95 < 300 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'lb', param: 'deployBatch', value: 1 },
          { node: 'lb', param: 'drain', value: true },
          { node: 'lb', param: 'useSurge', value: true },
          { node: 'lb', param: 'canary', value: true },
        ],
        wrong: [
          [],
          [
            { node: 'lb', param: 'deployBatch', value: 1 },
            { node: 'lb', param: 'drain', value: true },
            { node: 'lb', param: 'useSurge', value: true },
          ],
          [
            { node: 'lb', param: 'deployBatch', value: 1 },
            { node: 'lb', param: 'drain', value: true },
            { node: 'lb', param: 'canary', value: true },
          ],
        ],
      },
      highlight: ['lb'],
    },
  ],
  quiz: [
    {
      q: 'Num rolling deploy de 10 servidores, um por vez, com o sistema a 95% da capacidade, o que acontece durante cada onda?',
      options: [
        'Nada, sempre há 9 servidores',
        'Sobrecarga: 9 servidores dão 90% da capacidade, abaixo da carga',
        'O LB recusa 10% dos pedidos de propósito',
        'O deploy pula a onda',
      ],
      answer: 1,
      why: 'Tirar um servidor tira 10% da capacidade. Sem folga ou servidor extra, cada onda vira fila e erro.',
    },
    {
      q: 'O que a drenagem faz?',
      options: [
        'Apaga os logs do servidor antigo',
        'Tira o servidor da rotação e espera as requisições abertas terminarem antes de desligá-lo',
        'Reinicia o servidor mais rápido',
        'Envia o tráfego para outra região',
      ],
      answer: 1,
      why: 'Sem drenagem, o LB ainda manda pedidos para o servidor que está saindo, e os que estavam em andamento morrem com ele.',
    },
    {
      q: 'Uma coluna vai ser renomeada. Qual sequência funciona com rolling deploy?',
      options: [
        'Renomear a coluna e fazer o deploy logo em seguida',
        'Adicionar a coluna nova, escrever nas duas, migrar, mudar as leituras e só depois remover a velha',
        'Parar o sistema, renomear e subir de novo',
        'Fazer o deploy primeiro e renomear depois',
      ],
      answer: 1,
      why: 'Durante o rolling, versões velha e nova rodam juntas. Expandir e contrair mantém o esquema compatível com as duas em cada passo.',
    },
  ],
};
