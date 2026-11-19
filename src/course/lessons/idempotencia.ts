import { COL, db, queue, server, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/**
 * Pagamento síncrono: o app desiste em 300 ms e tenta de novo, mas o banco não sabe que o
 * cliente desistiu e termina a escrita mesmo assim.
 */
function payment(client: NodeParams = {}, bank: NodeParams = {}): NodeSpec[] {
  return [
    users('users', { target: 'api', rps: 30, writeRatio: 1, timeoutMs: 300, retry: 'backoff', maxAttempts: 3, ...client }, { label: 'App' }),
    server('api', { concurrency: 32, serviceMs: 10, downstream: 'db' }, { label: 'API de pagamento' }),
    db('db', { concurrency: 16, serviceMs: 120, writeFactor: 1, ...bank }, { label: 'Pagamentos' }),
  ];
}

/** API que só enfileira; worker de 700 ms por job (gerar e enviar a nota fiscal). */
function jobs(q: NodeParams, w: NodeParams = {}, client: NodeParams = {}, api: NodeParams = {}): NodeSpec[] {
  return [
    users('users', { target: 'api', rps: 8, ...client }, { label: 'App' }),
    server('api', { serviceMs: 15, downstream: 'q', ...api }, { label: 'API' }),
    queue('q', { worker: 'w', ...q }, { label: 'Fila' }),
    worker('w', { concurrency: 8, serviceMs: 700, ...w }, { label: 'Workers', x: COL.data }),
  ];
}

const visSlider = { type: 'slider' as const, node: 'q', param: 'visibilityMs' as const, label: 'Prazo de confirmação da fila', min: 400, max: 5000, step: 100, unit: 'ms' };

export const lesson: Lesson = {
  slug: 'idempotencia',
  chapter: 'comunicacao',
  title: 'Idempotência',
  summary: 'Retries e filas entregam a mesma operação mais de uma vez. Onde as duplicatas nascem, e como uma chave por operação impede que virem cobrança em dobro.',
  minutes: 14,
  level: 'intermediário',
  goals: [
    'Por que retry depois de timeout aplica a mesma escrita duas vezes',
    'Chave de idempotência: lembrar o que já foi feito',
    'Prazo de confirmação da fila e o job que roda duas vezes',
    'Quanto tempo lembrar a chave, e o que a idempotência não resolve',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Cobrou duas vezes',
      body: [
        'O app chama a API de pagamento e desiste em 300 ms, tentando de novo com backoff. Na maior parte das vezes o banco responde em ~120 ms. Mas a cauda passa de 300 ms, e aí o app desiste **sem saber se a cobrança aconteceu**.',
        'Ela aconteceu: o banco não sabe que o cliente desistiu e termina a escrita. O retry chega e cobra de novo. Veja **Efeitos duplicados**: a fração de operações aplicadas mais de uma vez. O painel de erros mostra 0%; quem percebe é o cliente, na fatura.',
        'Suba o timeout para 1 s. As duplicatas quase somem, mas só porque a cauda do banco ficou abaixo do timeout. No dia em que o banco ficar lento, elas voltam.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Timeout não quer dizer "não aconteceu". Quer dizer "não sei". Toda chamada que pode ser repetida precisa ser segura de repetir.',
      },
      scenario: { nodes: payment() },
      watch: ['duplicateRate', 'amplification', 'errorRate', 'p95'],
      controls: [{ type: 'slider', node: 'users', param: 'timeoutMs', label: 'Timeout do app', min: 300, max: 2000, step: 100, unit: 'ms' }],
      highlight: ['db'],
    },
    {
      kind: 'solucao',
      title: 'Uma chave por operação',
      body: [
        'O app gera uma [[chave de idempotência]] para cada pagamento (um UUID) e manda a mesma chave em todas as tentativas. O servidor guarda as chaves que já aplicou: se a chave chega de novo, ele responde ok **sem cobrar outra vez**.',
        'Ligue a idempotência no banco de pagamentos. Os duplicados vão a zero. Os retries continuam (as tentativas por pedido não mudam): a operação ficou segura de repetir, não deixou de ser repetida.',
      ],
      callout: {
        kind: 'dica',
        text: 'Grave a chave na mesma transação da cobrança. Se forem gravadas separadamente, uma falha entre as duas reabre a janela da duplicata.',
      },
      scenario: { nodes: payment({}, { idempotent: false }) },
      watch: ['duplicateRate', 'amplification', 'errorRate', 'p95'],
      controls: [{ type: 'toggle', node: 'db', param: 'idempotent', label: 'Chave de idempotência' }],
      highlight: ['db'],
    },
    {
      kind: 'problema',
      title: 'O job que volta antes de acabar',
      body: [
        'Agora o trabalho vai por fila: a API enfileira e um worker gera a nota fiscal em ~700 ms. A fila não sabe se o worker morreu ou só está demorando, então ela espera uma confirmação por um [[prazo de confirmação]]. Passado o prazo, entrega o job de novo.',
        'Aqui o prazo é 600 ms, menor que o próprio job. Quase todo job volta para a fila enquanto ainda roda e é entregue a outro worker: duas notas fiscais, dois e-mails. E os workers gastam metade do tempo refazendo trabalho, então o backlog cresce.',
        'Suba o prazo acima da cauda do job (uns 2 s) e veja as duplicatas e o backlog sumirem.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Prazo curto demais duplica trabalho; longo demais demora a recuperar o job de um worker que morreu de verdade. Jobs longos devem estender o prazo enquanto rodam (heartbeat).',
      },
      scenario: { nodes: jobs({ visibilityMs: 600 }) },
      watch: ['duplicateRate', 'backlog', 'jobLatency', 'errorRate'],
      controls: [visSlider],
      highlight: ['q'],
    },
    {
      kind: 'tecnica',
      title: 'Consumidor idempotente',
      body: [
        'Mesmo com o prazo certo, a fila entrega [[at-least-once]]: um worker que morre depois de enviar o e-mail e antes de confirmar faz o job rodar de novo. Por isso o próprio worker precisa ser idempotente: antes de agir, ele confere se aquela operação já foi feita.',
        'O prazo voltou a 600 ms. Ligue a idempotência nos workers: os duplicados vão a zero. Mas olhe o backlog e o tempo do job: continuam ruins. A idempotência evita o **efeito** repetido, não o **trabalho** repetido. A capacidade desperdiçada só volta com o prazo certo.',
      ],
      callout: { kind: 'ideia', text: '"Exatamente uma vez" na prática é entrega pelo menos uma vez com um consumidor idempotente.' },
      scenario: { nodes: jobs({ visibilityMs: 600 }, { idempotent: false }) },
      watch: ['duplicateRate', 'backlog', 'jobLatency', 'errorRate'],
      controls: [{ type: 'toggle', node: 'w', param: 'idempotent', label: 'Workers idempotentes' }, visSlider],
      highlight: ['w'],
    },
    {
      kind: 'experimento',
      title: 'Até quando lembrar',
      body: [
        'Guardar todas as chaves para sempre custa memória e disco. Então elas expiram. Mas se a chave expira antes do último retry chegar, o retry encontra o servidor sem memória e cobra de novo.',
        'O banco está idempotente, mas lembra cada chave por só 100 ms. Os retries com backoff chegam bem depois disso. Suba o prazo da chave e encontre o ponto em que as duplicatas somem (aqui, perto de 800 ms): ele tem que cobrir a espera de **todas** as tentativas do cliente, não só da primeira.',
      ],
      callout: { kind: 'dica', text: 'APIs de pagamento costumam guardar chaves de idempotência por 24 horas: muito acima de qualquer sequência de retries.' },
      scenario: { nodes: payment({}, { idempotent: true, dedupTtlMs: 100 }) },
      watch: ['duplicateRate', 'amplification', 'errorRate', 'p95'],
      controls: [{ type: 'slider', node: 'db', param: 'dedupTtlMs', label: 'Prazo da chave', min: 100, max: 3000, step: 100, unit: 'ms' }],
      highlight: ['db'],
    },
    {
      kind: 'desafio',
      title: 'Nota fiscal emitida uma vez',
      body: [
        'O app desiste em 300 ms e tenta de novo, e a API de enfileirar está lenta: muitos pedidos são enfileirados duas vezes. A fila tem prazo de 600 ms para jobs de 700 ms. O timeout do app é requisito de produto e não pode mudar.',
        'Garanta que nenhuma nota fiscal seja emitida duas vezes e que os jobs terminem a tempo.',
      ],
      callout: { kind: 'dica', text: 'São duas fontes de duplicata. Uma só a idempotência resolve; a outra também desperdiça capacidade.' },
      scenario: { nodes: jobs({ visibilityMs: 600 }, { idempotent: false }, { rps: 6, timeoutMs: 300, retry: 'backoff', maxAttempts: 3 }, { concurrency: 16, serviceMs: 220 }) },
      watch: ['duplicateRate', 'jobLatency', 'backlog', 'amplification'],
      controls: [{ type: 'toggle', node: 'w', param: 'idempotent', label: 'Workers idempotentes' }, visSlider],
      challenge: {
        goal: 'Nenhum efeito duplicado, fila sem acúmulo (backlog abaixo de 20) e tempo do job (p95) abaixo de 6 s.',
        conditions: [
          { label: 'duplicados = 0%', test: (s) => s.duplicateRate === 0 },
          { label: 'backlog < 20', test: (s) => s.backlog != null && s.backlog < 20 },
          { label: 'tempo do job < 6 s', test: (s) => s.jobLatency != null && s.jobLatency < 6000 },
        ],
        holdMs: 6000,
        solution: [
          { node: 'w', param: 'idempotent', value: true },
          { node: 'q', param: 'visibilityMs', value: 2500 },
        ],
        wrong: [[], [{ node: 'w', param: 'idempotent', value: true }], [{ node: 'q', param: 'visibilityMs', value: 2500 }]],
      },
      highlight: ['w', 'q'],
    },
  ],
  quiz: [
    {
      q: 'O app recebeu timeout ao cobrar um cartão. O que ele sabe sobre a cobrança?',
      options: ['Que ela falhou', 'Que ela aconteceu', 'Nada: ela pode ter acontecido ou não', 'Que ela vai acontecer depois'],
      answer: 2,
      why: 'Timeout é ausência de resposta. O servidor pode ter cobrado e a resposta se perdeu, ou nem ter recebido o pedido. Só uma chave de idempotência torna o retry seguro.',
    },
    {
      q: 'Com chave de idempotência no servidor, o que acontece com o número de tentativas por pedido?',
      options: ['Cai para 1', 'Não muda: os retries continuam, só não repetem o efeito', 'Dobra', 'Vai a zero'],
      answer: 1,
      why: 'A idempotência não impede o retry, ela o torna inofensivo. O servidor recebe a repetição e responde sem aplicar de novo.',
    },
    {
      q: 'Jobs levam ~700 ms e o prazo de confirmação da fila é de 600 ms. O que acontece?',
      options: [
        'Os jobs são descartados',
        'A fila entrega de novo jobs que ainda estão rodando, e eles rodam duas vezes',
        'Os workers ficam mais rápidos',
        'Nada, o prazo só vale se o worker cair',
      ],
      answer: 1,
      why: 'A fila não distingue um worker lento de um morto. Sem confirmação no prazo, ela entrega de novo, e o original continua rodando.',
    },
    {
      q: 'O cliente faz até 3 tentativas com backoff, e a última pode chegar até 2 s depois da primeira. Por quanto tempo, no mínimo, o servidor deve lembrar a chave?',
      options: ['100 ms', 'O tempo de uma tentativa', 'Mais que os 2 s da sequência inteira de tentativas', 'Não precisa lembrar'],
      answer: 2,
      why: 'Se a chave expira antes da última tentativa, essa tentativa encontra o servidor sem memória e aplica de novo.',
    },
  ],
};
