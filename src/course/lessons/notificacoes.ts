import { COL, limiter, queue, server, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario, Snapshot } from '@/lib/sim/types';

/**
 * Projeto (roteiro 5): o sistema de notificações. Códigos de login (OTP) e uma campanha de
 * marketing saem pelos mesmos provedores. Os eventos entram direto nas filas.
 */
interface Opts {
  otpTo?: string;
  camp?: number;
  w?: NodeParams;
  wo?: NodeParams;
  qo?: NodeParams;
  prov?: NodeParams;
}
const notif = (o: Opts = {}): Scenario => ({
  windowMs: 6000,
  nodes: [
    users('camp', { target: 'q', rps: o.camp ?? 300, writeRatio: 1, keys: 1_000_000, zipf: 0.3 }, { label: 'Campanha de marketing', group: 'campanha', y: 180 }),
    users('otp', { target: o.otpTo ?? 'q', rps: 20, writeRatio: 1, keys: 1_000_000, zipf: 0.3 }, { label: 'Códigos de login (OTP)', group: 'otp', y: 400 }),
    queue('q', { worker: 'w' }, { label: 'Fila de notificações', y: 180 }),
    queue('q-otp', { worker: 'wo', ...o.qo }, { label: 'Fila de OTP', y: 400 }),
    worker('w', { concurrency: 20, serviceMs: 100, downstream: 'prov', idempotent: false, ...o.w }, { label: 'Envios', x: 720, y: 180 }),
    worker('wo', { concurrency: 4, serviceMs: 100, idempotent: false, ...o.wo }, { label: 'Envios de OTP', x: 720, y: 400 }),
    limiter('prov', { downstream: 'sms', enabled: true, perClientRps: 1000, burst: 1000, ...o.prov }, { label: 'Limite do provedor', x: COL.data, y: 110 }),
    server('sms', { concurrency: 256, serviceMs: 5 }, { label: 'Provedor de SMS/push', x: COL.data, y: 250 }),
  ],
});
const job = (s: Snapshot, q: string) => s.nodes[q]?.jobP95 ?? null;
const otpSelect = {
  type: 'select' as const,
  node: 'otp',
  param: 'target' as const,
  label: 'Fila dos códigos de login',
  options: [
    { value: 'q', label: 'A mesma da campanha' },
    { value: 'q-otp', label: 'Uma fila só para OTP' },
  ],
};

export const lesson: Lesson = {
  slug: 'notificacoes',
  chapter: 'casos',
  title: 'Projeto: notificações',
  summary: 'E-mails, pushes e SMS em escala: prioridades que não podem esperar a campanha, provedores com limite de taxa, e entregas que não podem chegar duas vezes.',
  minutes: 13,
  level: 'intermediário',
  goals: [
    'Prioridade: filas separadas para o que é urgente',
    'Respeitar o limite de taxa dos provedores',
    'Deduplicação: a mesma notificação uma vez só',
    'Preferências, agrupamento e horários',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'O código de login atrás da campanha',
      body: [
        'O marketing disparou uma campanha: 300 notificações por segundo, mais do que os 20 envios em paralelo aguentam (~200/s). A fila cresce. E os códigos de login (OTP), 20 por segundo, entram na **mesma** fila.',
        'Olhe o tempo do job da fila: a pessoa que pediu um código para entrar espera atrás de centenas de promoções. Depois de alguns segundos o código expira, e ela tenta de novo, piorando a fila.',
      ],
      callout: { kind: 'ideia', text: 'É o mesmo raciocínio do bulkhead e do load shedding: o urgente e o que pode esperar não podem disputar o mesmo recurso.' },
      scenario: notif(),
      watch: ['jobLatency', 'backlog', 'throughput@otp', 'errorRate'],
      highlight: ['q'],
    },
    {
      kind: 'solucao',
      title: 'Uma fila para o urgente',
      body: [
        'Separe por prioridade: os códigos de login ganham uma fila própria, com workers próprios. A campanha pode atrasar minutos sem problema; o OTP precisa sair em segundos.',
        'Mande os códigos para a fila de OTP. O card dela mostra o tempo do job só dela: segundos viram milissegundos, mesmo com a campanha ainda acumulando na outra.',
      ],
      callout: { kind: 'dica', text: 'Prioridade vem do tipo da notificação, definido no produto: transacional (OTP, recibo, alerta de segurança) antes de engajamento (lembretes) antes de marketing.' },
      scenario: notif(),
      watch: ['backlog', 'jobLatency', 'throughput@otp', 'errorRate'],
      controls: [otpSelect],
      highlight: ['q-otp'],
    },
    {
      kind: 'experimento',
      title: 'O provedor tem limite',
      body: [
        'Para escoar a campanha, alguém subiu os envios para 40 em paralelo. Só que o contrato com o provedor permite 150 envios por segundo. Acima disso ele responde 429, o envio falha e volta para a fila, e o worker tenta de novo logo em seguida.',
        'Repare na fila: mais workers não aumentam a vazão, só as recusas (no card do limite). Baixe os envios até o ritmo caber no limite (~15 workers × 10 por segundo cada): a fila escoa no mesmo ritmo, sem bater na porta do provedor.',
      ],
      callout: { kind: 'alerta', text: 'Provedor que recebe 429 em excesso pode bloquear a conta. Limite do seu lado (um token bucket compartilhado entre os workers) e respeite o Retry-After.' },
      scenario: notif({ otpTo: 'q-otp', w: { concurrency: 40 }, prov: { perClientRps: 150, burst: 150 } }),
      watch: ['backlog', 'jobLatency', 'throughput', 'errorRate'],
      controls: [{ type: 'slider', node: 'w', param: 'concurrency', label: 'Envios em paralelo', min: 5, max: 60, step: 1 }],
      highlight: ['prov'],
    },
    {
      kind: 'tecnica',
      title: 'O mesmo código duas vezes',
      body: [
        'O provedor de OTP ficou lento (~0,9 s por envio, muitas vezes mais de 1 s), e a fila de OTP devolve a mensagem se o worker não confirmar em 1 s. O worker original continua enviando, e outro worker pega a cópia: a pessoa recebe dois códigos, e às vezes o primeiro já não vale mais.',
        'Ligue a deduplicação no envio de OTP (a chave é o id da notificação). As cópias passam a ser descartadas antes de chegar ao provedor.',
      ],
      callout: {
        kind: 'dica',
        text: 'Preferências (canal, horário de silêncio, frequência máxima) e agrupamento ("você tem 5 curtidas" em vez de 5 pushes) também ficam no caminho, antes do envio. São elas que mantêm as notificações úteis.',
      },
      scenario: notif({ otpTo: 'q-otp', camp: 100, wo: { serviceMs: 900, concurrency: 80 }, qo: { visibilityMs: 1000 } }),
      watch: ['duplicateRate', 'jobLatency', 'backlog', 'throughput@otp'],
      controls: [{ type: 'toggle', node: 'wo', param: 'idempotent', label: 'Deduplicar envios de OTP' }],
      highlight: ['wo'],
    },
    {
      kind: 'desafio',
      title: 'Campanha e login no mesmo dia',
      body: [
        'Dia de campanha: 300 notificações de marketing por segundo, códigos de login na mesma fila, provedor de OTP lento (~0,9 s, às vezes mais), com reentrega depois de 1 s.',
        'Os códigos de login precisam chegar rápido e uma vez só, com a campanha seguindo no ritmo dela.',
      ],
      callout: { kind: 'dica', text: 'Separar a fila resolve a espera; a reentrega exige deduplicar.' },
      scenario: notif({ wo: { serviceMs: 900, concurrency: 80 }, qo: { visibilityMs: 1000 } }),
      watch: ['duplicateRate', 'backlog', 'throughput@otp', 'jobLatency'],
      controls: [otpSelect, { type: 'toggle', node: 'wo', param: 'idempotent', label: 'Deduplicar envios de OTP' }],
      challenge: {
        goal: 'Fila de OTP com tempo do job (p95) abaixo de 5 s e nenhum efeito duplicado.',
        conditions: [
          { label: 'OTP p95 < 5 s', test: (s) => (job(s, 'q-otp') ?? Infinity) < 5000 },
          { label: 'duplicados = 0', test: (s) => s.duplicateRate === 0 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'otp', param: 'target', value: 'q-otp' },
          { node: 'wo', param: 'idempotent', value: true },
        ],
        wrong: [[], [{ node: 'otp', param: 'target', value: 'q-otp' }], [{ node: 'wo', param: 'idempotent', value: true }]],
      },
      highlight: ['q-otp', 'wo'],
    },
  ],
  quiz: [
    {
      q: 'Por que separar notificações transacionais (OTP, recibos) do marketing?',
      options: ['Porque usam provedores diferentes', 'Porque o urgente não pode esperar atrás do volume que pode atrasar', 'Porque o marketing é mais caro', 'Porque o OTP é maior'],
      answer: 1,
      why: 'Na mesma fila, a ordem de chegada manda. Filas separadas dão a cada prioridade o próprio ritmo.',
    },
    {
      q: 'O provedor aceita 100 envios por segundo. O que acontece se os workers tentarem 300?',
      options: ['Ele enfileira o excesso', 'Recusa o excesso (429), os envios voltam e são tentados de novo, sem aumentar a vazão', 'Fica 3× mais rápido', 'Cobra mais caro e aceita'],
      answer: 1,
      why: 'A vazão fica no limite do provedor. O excesso só gera recusas e retrabalho, e pode bloquear a conta.',
    },
    {
      q: 'Como evitar que a mesma notificação seja enviada duas vezes por causa de reentrega da fila?',
      options: ['Diminuir o número de workers', 'Deduplicar pelo id da notificação antes de enviar', 'Desligar a fila', 'Aumentar o timeout do app'],
      answer: 1,
      why: 'A fila entrega pelo menos uma vez. A deduplicação pela chave transforma isso em um efeito só.',
    },
  ],
};
