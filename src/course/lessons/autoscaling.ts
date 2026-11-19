import { lb, pool, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/** Até 10 servidores iguais (~100 pedidos/s cada, US$ 140/mês) atrás de um LB que liga e desliga. */
const POOL = 10;
const TARGETS = Array.from({ length: POOL }, (_, i) => String.fromCharCode(97 + i));

function fleet(rps: number, as: NodeParams): NodeSpec[] {
  return [
    users('users', { target: 'lb', rps }),
    lb('lb', { targets: TARGETS, strategy: 'least-conn', autoscale: true, asMin: 2, asMax: POOL, asTarget: 0.6, asBootMs: 20_000, ...as }),
    ...pool(POOL),
  ];
}

const setRps = (at: number, rps: number, label: string): ScriptEvent => ({ at, label, run: (sim) => sim.setParam('users', 'rps', rps) });

/** Um "dia" acelerado: subida gradual até o pico e volta. */
const day: ScriptEvent[] = [
  ...Array.from({ length: 7 }, (_, i) => setRps(8000 + i * 5000, 150 + (i + 1) * 50, i === 0 ? 'Começa o horário de pico' : 'Tráfego subindo')),
  setRps(70_000, 150, 'Fim do pico'),
];

/**
 * Picos súbitos e curtos: 150 → 450 pedidos/s de uma vez, por 15 s, a cada 30 s. O último não
 * acaba (os testes julgam o estado depois de todo o roteiro: ali, só o custo separa as respostas).
 */
const spikes: ScriptEvent[] = [
  ...Array.from({ length: 8 }, (_, i): ScriptEvent[] => [
    setRps(12_000 + i * 30_000, 450, 'Pico súbito (campanha no ar)'),
    setRps(27_000 + i * 30_000, 150, 'Pico acaba'),
  ]).flat(),
  setRps(12_000 + 8 * 30_000, 450, 'Pico súbito (campanha no ar)'),
  { at: 12_000 + 8 * 30_000 + 10_000, label: 'A campanha virou sucesso: o pico continua', run: () => {} },
];

const minSlider = { type: 'slider' as const, node: 'lb', param: 'asMin' as const, label: 'Mínimo de servidores ligados', min: 1, max: POOL, step: 1 };
const targetSlider = { type: 'slider' as const, node: 'lb', param: 'asTarget' as const, label: 'Utilização alvo', min: 0.3, max: 0.9, step: 0.05 };
const bootSlider = { type: 'slider' as const, node: 'lb', param: 'asBootMs' as const, label: 'Tempo para um servidor novo atender', min: 2000, max: 60_000, step: 1000, unit: 'ms' };

export const lesson: Lesson = {
  slug: 'autoscaling',
  chapter: 'escala',
  title: 'Autoscaling',
  summary: 'Ligar e desligar servidores conforme a carga: quanto se economiza, por que um pico súbito chega antes das máquinas novas e quanta folga manter.',
  minutes: 13,
  level: 'intermediário',
  goals: [
    'Por que capacidade fixa erra para um lado ou para o outro',
    'Como um autoscaler decide: utilização alvo, mínimo e máximo',
    'O tempo de boot: o pico súbito chega antes das máquinas novas',
    'Folga como seguro: utilização alvo mais baixa e mínimo mais alto',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Para o pico ou para a média?',
      body: [
        'Um dia de tráfego acelerado: 150 pedidos/s de madrugada, subindo até ~500 no horário de pico, e voltando. Com capacidade fixa, você escolhe quantos servidores ficam ligados o tempo todo.',
        'Com 2, a madrugada sai barata (US$ 300/mês) e o pico vira erro. Com 7, o pico passa, mas você paga US$ 1.000 por mês também às 4 da manhã, com as máquinas a 20% de uso. Arraste e encontre o dilema.',
      ],
      callout: { kind: 'ideia', text: 'Capacidade fixa sempre erra: ou falta no pico, ou sobra no vale. Sistemas com tráfego que varia muito pagam caro pela sobra.' },
      scenario: { nodes: fleet(150, { asMin: 2, asTarget: 1 }) },
      script: day,
      watch: ['errorRate', 'p95', 'cost', 'throughput'],
      controls: [{ ...minSlider, label: 'Servidores ligados' }],
      highlight: ['lb'],
    },
    {
      kind: 'solucao',
      title: 'Seguir a carga',
      body: [
        'Um [[autoscaler]] mede a utilização média dos servidores ligados e calcula quantos seriam precisos para ficar num alvo, aqui 60%. Se a carga sobe, liga mais; se desce, desliga, depois de um tempo de espera (cooldown) para não ficar ligando e desligando.',
        'O mesmo dia, agora com autoscaling: o balanceador mostra quantos servidores estão ligados. Na subida gradual, as máquinas novas chegam a tempo e não há erro. Acompanhe o **custo**: ele sobe e desce com a carga.',
      ],
      callout: { kind: 'dica', text: 'Servidores necessários ≈ carga ÷ (capacidade de um servidor × utilização alvo). Com 500/s, 100/s por servidor e alvo de 60%: ~9.' },
      scenario: { nodes: fleet(150, {}) },
      script: day,
      watch: ['cost', 'errorRate', 'p95', 'throughput'],
      controls: [targetSlider],
      highlight: ['lb'],
    },
    {
      kind: 'problema',
      title: 'O pico chega antes das máquinas',
      body: [
        'Agora o pico é súbito: uma campanha vai ao ar e o tráfego triplica de uma vez. O autoscaler percebe em um segundo e pede mais servidores, mas cada um leva 20 s para subir, carregar o código e passar no health check.',
        'O pico dura 15 s. Os 3 servidores ligados recebem o triplo do que aguentam, e quando os novos ficam prontos o pico já passou: o sistema pagou as máquinas e os usuários viram os erros mesmo assim. Diminua o tempo de boot e veja os erros encolherem. Imagens menores, containers e máquinas pré-aquecidas existem por causa disso.',
      ],
      callout: { kind: 'alerta', text: 'O autoscaling reage; ele não prevê. Para picos súbitos, quem segura os primeiros segundos é a folga que já estava ligada.' },
      scenario: { nodes: fleet(150, {}) },
      script: spikes,
      watch: ['errorRate', 'p95', 'cost', 'throughput'],
      controls: [bootSlider],
      highlight: ['lb'],
    },
    {
      kind: 'tecnica',
      title: 'Folga como seguro',
      body: [
        'Duas alavancas compram tempo para o boot. Um **mínimo** mais alto mantém servidores ligados mesmo no vale. Uma **utilização alvo** mais baixa deixa cada servidor com mais folga, então o pico súbito encontra capacidade sobrando.',
        'As duas custam dinheiro o tempo todo. Ponha o mínimo em 5: o pico passa sem erro, e o vale custa US$ 720 em vez de US$ 440. É o preço do seguro.',
      ],
      callout: { kind: 'dica', text: 'Quando o pico tem hora marcada (Black Friday, um jogo, uma live), escale antes por agenda e deixe o autoscaler cuidar do resto.' },
      scenario: { nodes: fleet(150, {}) },
      script: spikes,
      watch: ['errorRate', 'cost', 'p95', 'throughput'],
      controls: [minSlider, targetSlider],
      highlight: ['lb'],
    },
    {
      kind: 'desafio',
      title: 'Pico sem erro e sem desperdício',
      body: [
        'Picos súbitos de 150 para 450 pedidos/s, de 15 s cada, e servidores que levam 20 s para subir: os novos chegam quando o pico já acabou. Ajuste o mínimo e a utilização alvo.',
        'Os usuários não podem ver erro nos picos, e a conta não pode passar de US$ 1.000 por mês nem no pico (8 servidores ligados já custam US$ 1.140).',
      ],
      callout: { kind: 'dica', text: 'Quantos servidores seguram 450/s sozinhos enquanto os novos sobem? E com que alvo o autoscaler não liga todos os 10?' },
      scenario: { nodes: fleet(150, {}) },
      script: spikes,
      watch: ['errorRate', 'p95', 'cost', 'throughput'],
      controls: [minSlider, targetSlider],
      challenge: {
        goal: 'Durante um pico: erros abaixo de 1%, p95 abaixo de 400 ms e custo de até US$ 1.000/mês.',
        conditions: [
          // o que importa é aguentar o pico: as metas são julgadas com a carga alta
          { label: 'durante um pico (≥ 400 pedidos/s)', test: (s) => s.offered >= 400 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 400 ms', test: (s) => s.p95 != null && s.p95 < 400 },
          { label: 'custo ≤ US$ 1.000', test: (s) => s.cost <= 1000 },
        ],
        holdMs: 6000,
        solution: [
          { node: 'lb', param: 'asMin', value: 5 },
          { node: 'lb', param: 'asTarget', value: 0.8 },
        ],
        wrong: [[], [{ node: 'lb', param: 'asTarget', value: 0.4 }], [{ node: 'lb', param: 'asMin', value: 3 }]],
      },
      highlight: ['lb'],
    },
  ],
  quiz: [
    {
      q: 'Cada servidor atende 100 pedidos/s e a utilização alvo é 50%. Com 600 pedidos/s, quantos servidores o autoscaler quer?',
      options: ['6', '12', '3', '50'],
      answer: 1,
      why: '600 ÷ (100 × 0,5) = 12. Alvo mais baixo é mais folga e mais servidores.',
    },
    {
      q: 'O tráfego triplica de uma vez e os servidores novos levam 30 s para subir. O que segura esses 30 s?',
      options: ['O autoscaler', 'A folga que já estava ligada (mínimo ou alvo baixo)', 'O cooldown', 'O health check'],
      answer: 1,
      why: 'O autoscaler só reage. Enquanto as máquinas novas sobem, quem atende é o que já estava ligado.',
    },
    {
      q: 'Para que serve o cooldown antes de desligar servidores?',
      options: [
        'Para economizar mais rápido',
        'Para não desligar e religar a cada oscilação de carga',
        'Para os servidores esfriarem',
        'Para dar tempo ao health check',
      ],
      answer: 1,
      why: 'Sem cooldown, uma queda curta de carga desliga máquinas que logo serão necessárias de novo, e cada religada paga o tempo de boot.',
    },
  ],
};
