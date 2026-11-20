import { server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Snapshot } from '@/lib/sim/types';

/** Uma API com 4 vagas × 40 ms (~100 pedidos/s) e um app que desiste depois de 1 s. */
const api = (p: NodeParams = {}) => server('api', { concurrency: 4, serviceMs: 40, heavyFactor: 6, queueLimit: 500, ...p }, { label: 'API' });
const clientes = (rps: number) => users('users', { target: 'api', rps, timeoutMs: 1000 }, { label: 'App' });
const checkout = (rps: number) => users('chk', { target: 'api', rps, timeoutMs: 1000 }, { label: 'Checkout', group: 'checkout', y: 200 });
const relatorios = (rps: number) =>
  users('rel', { target: 'api', rps, heavyRatio: 1, timeoutMs: 1000 }, { label: 'Relatórios', group: 'relatorios', y: 360 });

const queueSlider = { type: 'slider' as const, node: 'api', param: 'queueLimit' as const, label: 'Limite da fila', min: 4, max: 500, step: 4 };
const g = (s: Snapshot, group: string) => s.byGroup[group];

export const lesson: Lesson = {
  slug: 'load-shedding',
  chapter: 'confiabilidade',
  title: 'Load shedding',
  summary: 'Quando chega mais do que cabe, recusar cedo é o que mantém o resto funcionando. Filas longas, prazos vencidos e o que descartar primeiro.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    'Por que uma fila grande derruba a vazão útil na sobrecarga',
    'Trabalho jogado fora: responder quem já desistiu',
    'Descartar pedidos vencidos com o prazo propagado',
    'Descartar primeiro o que importa menos',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Ocupada, e ninguém recebe nada',
      body: [
        'A API atende ~100 pedidos por segundo e está recebendo 150. A fila dela aceita até 500 pedidos esperando, para "não perder ninguém". O app desiste depois de 1 s.',
        'Olhe a API: 100% ocupada. Agora olhe a **vazão útil**: quase zero. Com 500 na frente, cada pedido espera ~5 s para começar, e quando a resposta sai o app já foi embora. O **trabalho jogado fora** mostra isso: a CPU inteira trabalha para ninguém.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Espera na fila ≈ tamanho da fila ÷ vazão (lei de Little). 500 ÷ 100/s = 5 s, cinco vezes o timeout do cliente.',
      },
      scenario: { nodes: [clientes(150), api()] },
      watch: ['throughput', 'wastedRate', 'errorRate', 'p95'],
      highlight: ['api'],
    },
    {
      kind: 'solucao',
      title: 'Uma fila curta',
      body: [
        'Uma fila só ajuda quando a espera nela cabe no prazo de quem pediu. Acima disso, cada pedido aceito é um pedido que vai falhar mais tarde, depois de gastar trabalho.',
        'Baixe o limite da fila para uns 40. A API passa a recusar na hora o que não cabe: os erros ficam em ~33% (o excesso de 50 por segundo), mas a vazão útil volta a ~100/s e o p95 cai para centenas de ms. Isso é [[load shedding]]: perder um terço de propósito para não perder tudo.',
      ],
      callout: {
        kind: 'dica',
        text: 'Uma recusa rápida (503) também é melhor para o cliente: ele pode tentar outro servidor ou mostrar uma mensagem na hora, em vez de esperar 1 s por nada.',
      },
      scenario: { nodes: [clientes(150), api()] },
      watch: ['throughput', 'wastedRate', 'errorRate', 'p95'],
      controls: [queueSlider],
      highlight: ['api'],
    },
    {
      kind: 'tecnica',
      title: 'O prazo viaja com o pedido',
      body: [
        'Às vezes a fila longa é de propósito, para absorver rajadas curtas. Então o servidor precisa saber quando um pedido já não vale nada. Se o cliente manda o próprio prazo junto (o [[deadline]]), quem tira o pedido da fila pode jogá-lo fora sem começar.',
        'A fila voltou a 500. Ligue **Descartar vencidos**: o trabalho jogado fora cai perto de zero e a vazão útil volta. Mas olhe o p95: continua perto de 1 s, porque quem é atendido esperou quase o prazo inteiro. O descarte salva a CPU; só a fila curta salva a latência.',
      ],
      callout: {
        kind: 'ideia',
        text: 'gRPC propaga o deadline entre serviços de graça. Em HTTP, um cabeçalho com o instante limite faz o mesmo papel, e cada salto desconta o tempo que já passou.',
      },
      scenario: { nodes: [clientes(150), api({ dropExpired: false })] },
      watch: ['throughput', 'wastedRate', 'p95', 'errorRate'],
      controls: [{ type: 'toggle', node: 'api', param: 'dropExpired', label: 'Descartar vencidos' }],
      highlight: ['api'],
    },
    {
      kind: 'experimento',
      title: 'Nem todo pedido vale o mesmo',
      body: [
        'Agora a API recebe dois tipos de pedido: checkouts (rápidos, e é onde está o dinheiro) e relatórios (6× mais caros, ninguém morre se esperar). Juntos, passam da capacidade, e os dois sofrem por igual.',
        'Ligue **Descartar baixa prioridade**: quando a fila passa de 8 pedidos, relatórios são recusados na hora. Os erros do checkout vão a quase zero, e os relatórios pagam a conta da sobrecarga.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Prioridade precisa ser decidida antes da crise e marcada no pedido (cabeçalho, rota, tipo de cliente). Decidir no meio do incêndio quem pode cair nunca dá certo.',
      },
      scenario: { nodes: [checkout(70), relatorios(10), api({ shedLowPriority: false })] },
      watch: ['errorRate@checkout', 'errorRate@relatorios', 'p95@checkout', 'throughput@checkout'],
      controls: [{ type: 'toggle', node: 'api', param: 'shedLowPriority', label: 'Descartar baixa prioridade' }],
      highlight: ['api'],
    },
    {
      kind: 'desafio',
      title: 'Sobreviva à Black Friday',
      body: [
        'Pico de vendas: 85 checkouts e 12 relatórios por segundo, numa API que atende ~100 pedidos leves por segundo e uma fila de 500. Está tudo falhando.',
        'Use as três ferramentas que quiser para que o checkout funcione: poucos erros, resposta rápida e quase nada de trabalho jogado fora.',
      ],
      callout: { kind: 'dica', text: 'Comece pelo que mais pesa: quanto tempo um checkout pode esperar na fila? E quem pode ser recusado primeiro?' },
      scenario: { nodes: [checkout(85), relatorios(12), api({ dropExpired: false, shedLowPriority: false })] },
      watch: ['errorRate@checkout', 'p95@checkout', 'wastedRate', 'errorRate@relatorios'],
      controls: [
        queueSlider,
        { type: 'toggle', node: 'api', param: 'dropExpired', label: 'Descartar vencidos' },
        { type: 'toggle', node: 'api', param: 'shedLowPriority', label: 'Descartar baixa prioridade' },
      ],
      challenge: {
        goal: 'Checkout com erros abaixo de 2% e p95 abaixo de 400 ms, e menos de 5% de trabalho jogado fora.',
        conditions: [
          { label: 'erros (checkout) < 2%', test: (s) => (g(s, 'checkout')?.errorRate ?? 100) < 2 },
          { label: 'p95 (checkout) < 400 ms', test: (s) => (g(s, 'checkout')?.p95 ?? Infinity) < 400 },
          { label: 'trabalho jogado fora < 5%', test: (s) => (s.wastedRate ?? 1) < 0.05 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'api', param: 'queueLimit', value: 24 },
          { node: 'api', param: 'shedLowPriority', value: true },
        ],
        wrong: [
          [],
          [{ node: 'api', param: 'dropExpired', value: true }],
          [{ node: 'api', param: 'queueLimit', value: 24 }],
        ],
      },
      highlight: ['api'],
    },
  ],
  quiz: [
    {
      q: 'Um servidor atende 200 pedidos/s e tem 2.000 pedidos na fila. O cliente desiste em 2 s. O que acontece com quem entra agora?',
      options: [
        'É atendido em ~2 s, no limite',
        'Espera ~10 s e é atendido depois de o cliente desistir',
        'É recusado na hora',
        'Passa na frente por ser mais novo',
      ],
      answer: 1,
      why: '2.000 ÷ 200/s = 10 s de espera, cinco vezes o prazo do cliente. O servidor vai gastar trabalho numa resposta que ninguém lê.',
    },
    {
      q: 'Qual é a diferença entre descartar pedidos vencidos e limitar o tamanho da fila?',
      options: [
        'Nenhuma, as duas cortam a latência',
        'Descartar vencidos economiza trabalho, mas quem é atendido ainda esperou quase o prazo; a fila curta também corta a latência',
        'A fila curta economiza trabalho; descartar vencidos corta a latência',
        'Descartar vencidos só funciona sem retry',
      ],
      answer: 1,
      why: 'Com a fila longa e o descarte, sobra só quem ainda tem prazo, mas quase no fim dele. Uma fila curta mantém a espera pequena para todos.',
    },
    {
      q: 'Durante uma sobrecarga, o que costuma ser certo descartar primeiro?',
      options: [
        'Os pedidos que chegaram primeiro',
        'Os pedidos marcados como baixa prioridade, como relatórios e tarefas em segundo plano',
        'Os pedidos dos clientes que pagam mais',
        'Um pedido a cada dois, ao acaso',
      ],
      answer: 1,
      why: 'Descartar o que pode esperar protege o fluxo crítico. Para isso a prioridade precisa estar marcada no pedido antes da crise.',
    },
  ],
};
