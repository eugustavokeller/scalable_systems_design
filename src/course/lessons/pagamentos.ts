import { COL, db, queue, server, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Projeto (roteiro 5): o pagamento de uma loja. O provedor de pagamento (PSP) é lento e às vezes
 * demora mais que o app espera. Cada cobrança aplicada no PSP é um efeito; cobrança aplicada duas
 * vezes é dinheiro do cliente.
 */
interface Opts {
  rps?: number;
  route?: string;
  psp?: NodeParams;
  cobr?: NodeParams;
  q?: NodeParams;
}
const loja = (o: Opts = {}): Scenario => ({
  windowMs: 8000,
  nodes: [
    users('users', { target: 'api', rps: o.rps ?? 30, writeRatio: 1, keys: 100_000, zipf: 0.5, timeoutMs: 1000, retry: 'backoff', maxAttempts: 3 }, { label: 'Clientes pagando' }),
    server('api', { concurrency: 128, serviceMs: 5, queueLimit: 400, downstream: o.route ?? 'psp' }, { label: 'API de pagamentos' }),
    db('psp', { concurrency: 64, serviceMs: 450, writeFactor: 1, idempotent: false, ...o.psp }, { label: 'Provedor de pagamento (PSP)', x: COL.data, y: 160 }),
    queue('pend', { worker: 'cobr', ...o.q }, { label: 'Pagamentos pendentes', y: 400 }),
    worker('cobr', { concurrency: 8, serviceMs: 450, idempotent: false, ...o.cobr }, { label: 'Cobrador', x: COL.data, y: 400 }),
  ],
});
const routeSelect = {
  type: 'select' as const,
  node: 'api',
  param: 'downstream' as const,
  label: 'Como a API cobra',
  options: [
    { value: 'psp', label: 'Chama o PSP e espera' },
    { value: 'pend', label: 'Registra e cobra em segundo plano' },
  ],
};

export const lesson: Lesson = {
  slug: 'pagamentos',
  chapter: 'casos',
  title: 'Projeto: pagamentos',
  summary: 'Um projeto de ponta a ponta onde errar custa dinheiro: cobranças em dobro por retry, um provedor lento no caminho do usuário, e o desenho assíncrono, idempotente e conciliado que as empresas de pagamento usam.',
  minutes: 15,
  level: 'avançado',
  goals: [
    'Por que retries cobram duas vezes',
    'Chave de idempotência até o provedor',
    'Tirar o provedor lento do caminho do usuário',
    'Ledger, conciliação e auditoria',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Cobrou duas vezes',
      body: [
        'A API chama o provedor de pagamento (PSP) e espera a resposta. O PSP leva ~0,5 s, às vezes bem mais; o app desiste depois de 1 s e tenta de novo, como foi programado para fazer.',
        'Só que o PSP não desistiu: ele termina a primeira cobrança **e** a segunda. Olhe **Efeitos duplicados**: uma parte dos clientes pagou duas vezes. Nenhum erro no log, e o suporte descobre pelos chargebacks.',
      ],
      callout: { kind: 'alerta', text: 'Timeout não é falha: é não saber. Depois de um timeout, a cobrança pode ter acontecido, e tentar de novo sem proteção é apostar o dinheiro do cliente.' },
      scenario: loja(),
      watch: ['duplicateRate', 'amplification', 'p95', 'errorRate'],
      highlight: ['psp'],
    },
    {
      kind: 'solucao',
      title: 'A mesma chave até o fim',
      body: [
        'O app gera uma [[chave de idempotência]] por pagamento e a manda em cada tentativa; a API a repassa ao PSP (Stripe, Adyen e afins aceitam um cabeçalho `Idempotency-Key`). O PSP lembra a chave e devolve a mesma resposta em vez de cobrar de novo.',
        'Ligue a idempotência no PSP. Os duplicados vão a zero, mesmo com os retries continuando.',
      ],
      callout: { kind: 'dica', text: 'A chave nasce no cliente, antes da primeira tentativa, e é a mesma em todos os saltos. Gerar uma chave nova a cada retry não protege nada.' },
      scenario: loja(),
      watch: ['duplicateRate', 'amplification', 'p95', 'errorRate'],
      controls: [{ type: 'toggle', node: 'psp', param: 'idempotent', label: 'Chave de idempotência no PSP' }],
      highlight: ['psp'],
    },
    {
      kind: 'problema',
      title: 'O provedor no caminho do usuário',
      body: [
        'Sexta-feira: o PSP está lento (~1,5 s por cobrança). Com a API esperando, todo pagamento estoura o tempo do app, os retries triplicam a carga no PSP, e os clientes veem erro mesmo quando a cobrança passou.',
        'O problema é o desenho: o usuário está esperando uma dependência externa que você não controla.',
      ],
      callout: { kind: 'ideia', text: 'É a lição de circuit breaker com dinheiro no meio: aqui, uma resposta degradada não serve. O pagamento precisa acontecer, só não precisa acontecer enquanto o usuário espera.' },
      scenario: loja({ psp: { serviceMs: 1500, idempotent: true } }),
      watch: ['p95', 'errorRate', 'amplification', 'duplicateRate'],
      highlight: ['api', 'psp'],
    },
    {
      kind: 'tecnica',
      title: 'Registrar agora, cobrar depois',
      body: [
        'A API grava o pagamento como **pendente** e responde na hora ("estamos processando"). Um cobrador consome a fila, chama o PSP com a chave de idempotência e atualiza o status; o app consulta ou recebe um aviso (webhook, push) quando confirma.',
        'Mude a API para cobrar em segundo plano. O p95 do usuário cai para milissegundos, os retries do app somem, e o **Tempo do job** mostra quanto leva até a confirmação. Ajuste os cobradores: 30 cobranças por segundo × 1,5 s pedem mais de 45 em paralelo.',
      ],
      callout: {
        kind: 'dica',
        text: 'Todo pagamento vira lançamentos num ledger imutável (débito e crédito, nunca UPDATE de saldo). Todo dia, uma conciliação compara o ledger com o extrato do PSP e do banco: o que não bate vira investigação.',
      },
      scenario: loja({ route: 'pend', psp: { serviceMs: 1500, idempotent: true }, cobr: { serviceMs: 1500, idempotent: true, concurrency: 16 } }),
      watch: ['p95', 'jobLatency', 'backlog', 'duplicateRate'],
      controls: [routeSelect, { type: 'slider', node: 'cobr', param: 'concurrency', label: 'Cobradores', min: 4, max: 80, step: 4 }],
      highlight: ['pend', 'cobr'],
    },
    {
      kind: 'desafio',
      title: 'Black Friday dos pagamentos',
      body: [
        '40 pagamentos por segundo, PSP a ~1,5 s por cobrança, e o app com timeout de 1 s e retry. Hoje a API chama o PSP e espera, e o cobrador da fila (pronto, mas parado) não é idempotente.',
        'Cliente nenhum pode pagar em dobro, o app tem que responder rápido, e o pagamento tem que ser confirmado em poucos segundos.',
      ],
      callout: { kind: 'dica', text: 'Três decisões: quem espera o PSP, se o cobrador repete com segurança, e quantos cobradores dão conta de 40/s × 1,5 s.' },
      scenario: loja({ rps: 40, psp: { serviceMs: 1500 }, cobr: { serviceMs: 1500, concurrency: 8 }, q: { visibilityMs: 3000 } }),
      watch: ['duplicateRate', 'p95', 'jobLatency', 'backlog'],
      controls: [
        routeSelect,
        { type: 'toggle', node: 'cobr', param: 'idempotent', label: 'Cobrador idempotente' },
        { type: 'slider', node: 'cobr', param: 'concurrency', label: 'Cobradores', min: 4, max: 120, step: 4 },
      ],
      challenge: {
        goal: 'Nenhum efeito duplicado, p95 do app abaixo de 200 ms e confirmação (tempo do job p95) abaixo de 5 s.',
        conditions: [
          { label: 'duplicados = 0', test: (s) => s.duplicateRate === 0 },
          { label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 },
          { label: 'confirmação p95 < 5 s', test: (s) => s.jobLatency != null && s.jobLatency < 5000 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'api', param: 'downstream', value: 'pend' },
          { node: 'cobr', param: 'idempotent', value: true },
          { node: 'cobr', param: 'concurrency', value: 80 },
        ],
        wrong: [
          [],
          [
            { node: 'api', param: 'downstream', value: 'pend' },
            { node: 'cobr', param: 'concurrency', value: 80 },
          ],
          [
            { node: 'api', param: 'downstream', value: 'pend' },
            { node: 'cobr', param: 'idempotent', value: true },
          ],
        ],
      },
      highlight: ['api', 'cobr'],
    },
  ],
  quiz: [
    {
      q: 'O app deu timeout esperando o PSP. O que se sabe sobre a cobrança?',
      options: ['Que falhou', 'Que deu certo', 'Nada: pode ter acontecido ou não', 'Que foi estornada'],
      answer: 2,
      why: 'Timeout é falta de resposta. Por isso o retry precisa da mesma chave de idempotência.',
    },
    {
      q: 'Por que um ledger grava lançamentos em vez de atualizar o saldo?',
      options: ['Porque é mais rápido', 'Porque o histórico imutável permite auditar, conciliar e reconstruir qualquer saldo', 'Porque bancos não aceitam UPDATE', 'Porque ocupa menos espaço'],
      answer: 1,
      why: 'O saldo é derivado dos lançamentos. Um UPDATE apaga como se chegou ali.',
    },
    {
      q: 'Qual é a vantagem de cobrar em segundo plano, com o pagamento registrado como pendente?',
      options: [
        'O pagamento fica mais barato',
        'O usuário não espera o provedor externo, e as tentativas podem ser repetidas com calma e com a mesma chave',
        'Não precisa mais de idempotência',
        'O PSP fica mais rápido',
      ],
      answer: 1,
      why: 'A lentidão do provedor sai do caminho do usuário. A idempotência continua necessária, porque a fila também entrega mais de uma vez.',
    },
  ],
};
