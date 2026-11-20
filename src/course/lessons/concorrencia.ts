import { db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams } from '@/lib/sim/types';

/**
 * Concorrência num banco só (roteiro 4): muita gente escrevendo na mesma linha (o estoque de
 * ingressos de um show). Cada compra lê o estoque, desconta e grava: ~10 ms de trabalho no banco.
 */
const show = (rps: number, banco: NodeParams = {}) => [
  users('users', { target: 'app', rps, writeRatio: 1, keys: 1, timeoutMs: 2000 }, { label: 'Compradores' }),
  server('app', { concurrency: 128, serviceMs: 5, queueLimit: 200, downstream: 'db' }, { label: 'App de ingressos' }),
  db('db', { concurrency: 32, serviceMs: 10, writeFactor: 1, queueLimit: 200, cc: 'none', ...banco }, { label: 'Banco' }),
];

const CC = [
  { value: 'none', label: 'Sem controle' },
  { value: 'lock', label: 'Lock na linha' },
  { value: 'optimistic', label: 'Otimista (versão)' },
];
const ccSelect = { type: 'select' as const, node: 'db', param: 'cc' as const, label: 'Controle de concorrência', options: CC };
const holdSlider = {
  type: 'slider' as const,
  node: 'db',
  param: 'lockHoldMs' as const,
  label: 'Tempo extra com a transação aberta',
  min: 0,
  max: 60,
  step: 5,
  unit: 'ms',
};
const splitSlider = { type: 'slider' as const, node: 'db', param: 'keySplit' as const, label: 'Dividir a linha em', min: 1, max: 8, step: 1 };

export const lesson: Lesson = {
  slug: 'concorrencia',
  chapter: 'dados',
  title: 'Concorrência e contenção',
  summary: 'Muita gente escrevendo na mesma linha: atualizações que somem, locks que viram fila e conflitos que viram retries. E como encurtar a transação ou dividir a linha.',
  minutes: 14,
  level: 'avançado',
  goals: [
    'Atualização perdida: duas escritas que não se veem',
    'Lock pessimista: correto, mas serializa a linha',
    'Transação longa multiplica a espera',
    'Controle otimista e dividir a linha quente',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Vendemos ingressos demais',
      body: [
        'Abriu a venda de um show. Cada compra faz o mesmo: lê quantos ingressos restam, desconta um e grava. Leva ~10 ms no banco, e chegam 60 compras por segundo, todas na **mesma linha**.',
        'Quando duas compras leem o estoque antes de qualquer uma gravar, as duas gravam "restam 99". Uma das vendas sumiu do estoque: é a [[atualização perdida]]. Olhe a métrica: uma fração grande das compras é vendida sem descontar nada. Ninguém vê erro; o problema aparece no dia do show.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Ler, calcular no código e gravar em seguida é o padrão mais comum em aplicações, e é exatamente o que perde atualizações sob concorrência.',
      },
      scenario: { nodes: show(60) },
      watch: ['lostUpdateRate', 'errorRate', 'throughput', 'p95'],
      highlight: ['db'],
    },
    {
      kind: 'solucao',
      title: 'Uma de cada vez',
      body: [
        'A solução clássica é travar a linha: `SELECT ... FOR UPDATE` faz a segunda compra esperar a primeira terminar. Escolha **Lock na linha**. As atualizações perdidas vão a zero.',
        'Repare no custo: as compras dessa linha agora passam uma por vez. Com ~10 ms cada, a linha aguenta no máximo ~100 compras por segundo, não importa quantas conexões o banco tenha. Olhe a **Espera pela linha**: a fila agora está dentro do banco.',
      ],
      callout: {
        kind: 'dica',
        text: 'Às vezes dá para não ler antes: `UPDATE estoque SET restam = restam - 1 WHERE restam > 0` é atômico e não perde atualização. O banco ainda trava a linha, mas só pelo tempo do UPDATE.',
      },
      scenario: { nodes: show(60) },
      watch: ['lostUpdateRate', 'lockWaitP95', 'p95', 'throughput'],
      controls: [ccSelect],
      highlight: ['db'],
    },
    {
      kind: 'experimento',
      title: 'A transação que chama o mundo',
      body: [
        'Alguém colocou a cobrança do cartão dentro da transação: a linha fica travada enquanto o gateway de pagamento responde, 40 ms a mais. Agora cada compra segura a linha por 50 ms, e a linha aguenta só ~20 por segundo.',
        'As esperas explodem, as compras estouram o tempo limite e os erros sobem. Baixe o tempo extra para zero (cobrar antes de abrir a transação, ou depois, com uma reserva) e veja a linha voltar a dar conta.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Nunca chame a rede segurando um lock. O tempo da transação vira o tempo de serviço da linha inteira, e uma dependência lenta trava todo mundo que quer aquela linha.',
      },
      scenario: { nodes: show(60, { cc: 'lock', lockHoldMs: 40 }) },
      watch: ['errorRate', 'lockWaitP95', 'conflictRate', 'throughput'],
      controls: [holdSlider],
      highlight: ['db'],
    },
    {
      kind: 'tecnica',
      title: 'Otimista, e dividir a linha',
      body: [
        'O controle otimista não trava: cada linha tem uma versão, e a escrita só grava se a versão ainda for a que ela leu (`UPDATE ... WHERE versao = 7`). Se outra gravou antes, a escrita aborta e o app tenta de novo. Ótimo quando conflito é raro; aqui, com todo mundo na mesma linha, mais de um terço das escritas aborta.',
        'A saída para uma linha quente é ter menos gente nela. Divida o estoque em várias linhas (cada uma com uma parte dos ingressos) e sorteie uma por compra. Suba **Dividir a linha em** e veja os conflitos caírem: com 8 linhas, cada uma recebe um oitavo da disputa.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Contador dividido é o mesmo truque de curtidas e visualizações em redes sociais: N linhas que se somam na leitura, em vez de uma linha disputada por todos.',
      },
      scenario: { nodes: show(60, { cc: 'optimistic' }) },
      watch: ['conflictRate', 'lostUpdateRate', 'throughput', 'errorRate'],
      controls: [splitSlider],
      highlight: ['db'],
    },
    {
      kind: 'desafio',
      title: 'Abertura de vendas',
      body: [
        'É a abertura da turnê: 150 compras por segundo no mesmo show. O app foi escrito sem controle de concorrência e cobra o cartão com a transação aberta (30 ms a mais).',
        'Venda sem perder nenhuma atualização, sem abortar compras e respondendo rápido.',
      ],
      callout: { kind: 'dica', text: 'Uma linha com lock aguenta 1 ÷ (tempo com a transação aberta). Quanto isso dá aqui, e quantas linhas você precisa para 150 por segundo?' },
      scenario: { nodes: show(150, { lockHoldMs: 30 }) },
      watch: ['lostUpdateRate', 'conflictRate', 'errorRate', 'p95'],
      controls: [ccSelect, holdSlider, splitSlider],
      challenge: {
        goal: 'Nenhuma atualização perdida, menos de 1% de escritas abortadas, erros abaixo de 1% e p95 abaixo de 300 ms.',
        conditions: [
          { label: 'atualizações perdidas = 0', test: (s) => s.lostUpdateRate === 0 },
          { label: 'abortadas < 1%', test: (s) => (s.conflictRate ?? 1) < 0.01 },
          { label: 'erros < 1%', test: (s) => s.errorRate < 1 },
          { label: 'p95 < 300 ms', test: (s) => s.p95 != null && s.p95 < 300 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'db', param: 'cc', value: 'lock' },
          { node: 'db', param: 'lockHoldMs', value: 0 },
          { node: 'db', param: 'keySplit', value: 4 },
        ],
        wrong: [
          [],
          [{ node: 'db', param: 'cc', value: 'lock' }],
          [
            { node: 'db', param: 'cc', value: 'lock' },
            { node: 'db', param: 'lockHoldMs', value: 0 },
          ],
          [
            { node: 'db', param: 'cc', value: 'optimistic' },
            { node: 'db', param: 'lockHoldMs', value: 0 },
            { node: 'db', param: 'keySplit', value: 4 },
          ],
        ],
      },
      highlight: ['db'],
    },
  ],
  quiz: [
    {
      q: 'Duas compras leem "restam 10", cada uma desconta um e grava 9. O que aconteceu?',
      options: ['Nada de errado, restam 9', 'Uma atualização perdida: duas vendas e só um desconto', 'Um deadlock', 'Uma leitura velha da réplica'],
      answer: 1,
      why: 'As duas escritas se basearam na mesma leitura e a segunda sobrescreveu a primeira sem vê-la.',
    },
    {
      q: 'Cada compra segura o lock da linha por 25 ms. Quantas compras por segundo essa linha aguenta, no máximo?',
      options: ['~25', '~40', '~400', 'Depende do número de conexões do banco'],
      answer: 1,
      why: 'Com lock, as escritas da linha passam uma por vez: 1 ÷ 0,025 s = 40 por segundo. Mais conexões só aumentam a fila de espera.',
    },
    {
      q: 'Quando o controle otimista é uma escolha ruim?',
      options: [
        'Quando quase nunca duas escritas disputam a mesma linha',
        'Quando muitas escritas disputam a mesma linha ao mesmo tempo',
        'Quando o banco tem réplicas',
        'Quando as transações são curtas',
      ],
      answer: 1,
      why: 'Com disputa alta, a maioria das tentativas aborta e é refeita, o que gasta mais trabalho que esperar o lock.',
    },
  ],
};
