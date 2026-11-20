import { COL, db, limiter, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Projeto (roteiro 5): reservas de assentos. Cada assento é uma linha; reservar é ler se está
 * livre e gravar o dono. A abertura de vendas concentra milhares de pessoas nos mesmos minutos.
 */
const venda = (rps: number, banco: NodeParams = {}, lim: NodeParams = {}, zipf = 0.8): Scenario => ({
  windowMs: 5000,
  nodes: [
    users('users', { target: 'fila', rps, writeRatio: 1, keys: 2000, zipf, timeoutMs: 2000 }, { label: 'Fãs reservando' }),
    limiter('fila', { downstream: 'app', enabled: false, perClientRps: 400, burst: 400, ...lim }, { label: 'Sala de espera' }),
    server('app', { concurrency: 128, serviceMs: 5, queueLimit: 300, downstream: 'db' }, { label: 'App de reservas' }),
    db('db', { concurrency: 8, serviceMs: 10, writeFactor: 1, queueLimit: 300, cc: 'none', ...banco }, { label: 'Assentos', x: COL.data }),
  ],
});
const ccSelect = {
  type: 'select' as const,
  node: 'db',
  param: 'cc' as const,
  label: 'Controle de concorrência por assento',
  options: [
    { value: 'none', label: 'Sem controle' },
    { value: 'lock', label: 'Lock no assento' },
    { value: 'optimistic', label: 'Otimista (versão do assento)' },
  ],
};
const filaToggle = { type: 'toggle' as const, node: 'fila', param: 'enabled' as const, label: 'Sala de espera' };
const filaSlider = { type: 'slider' as const, node: 'fila', param: 'perClientRps' as const, label: 'Entradas por segundo', min: 100, max: 2000, step: 50, unit: '/s' };

export const lesson: Lesson = {
  slug: 'reservas',
  chapter: 'casos',
  title: 'Projeto: reservas de assentos',
  summary: 'Vender o mesmo assento duas vezes é o pior erro de um sistema de reservas. Controle por assento, reserva temporária durante o pagamento e a sala de espera da abertura de vendas.',
  minutes: 14,
  level: 'avançado',
  goals: [
    'Dupla reserva: a atualização perdida com cara de assento',
    'Controle de concorrência por assento',
    'Reserva temporária enquanto o cliente paga',
    'Sala de espera na abertura de vendas',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Dois donos para o mesmo assento',
      body: [
        'O app verifica se o assento está livre e, se estiver, grava a reserva. Com 300 reservas por segundo em 2.000 assentos, de vez em quando duas pessoas verificam o mesmo assento ao mesmo tempo, as duas veem "livre" e as duas reservam.',
        'Olhe **Atualizações perdidas**: cada uma é um assento vendido duas vezes. Uma das pessoas vai descobrir na porta do show.',
      ],
      callout: { kind: 'ideia', text: 'É o problema da lição de concorrência, com uma diferença boa: aqui a disputa se espalha por milhares de linhas (assentos), não por uma só.' },
      scenario: venda(300),
      watch: ['lostUpdateRate', 'throughput', 'errorRate', 'p95'],
      highlight: ['db'],
    },
    {
      kind: 'solucao',
      title: 'Proteger cada assento',
      body: [
        'Com a disputa espalhada, o controle otimista brilha: cada assento tem uma versão, e a reserva só grava se a versão não mudou (`UPDATE assentos SET dono = 42, versao = 8 WHERE id = 17 AND versao = 7`). Quem perde a corrida recebe "esse assento acabou de ser reservado" e escolhe outro.',
        'Escolha o controle otimista. As duplas reservas somem, e quase ninguém é abortado, porque raramente duas pessoas querem o mesmo assento no mesmo instante. Uma restrição única no banco (um dono por assento e sessão) é a rede de segurança por baixo.',
      ],
      callout: { kind: 'dica', text: 'Lock também funcionaria aqui, mas segura a linha durante a transação. Quando a disputa é rara, a versão sai mais barata.' },
      scenario: venda(300),
      watch: ['lostUpdateRate', 'conflictRate', 'p95', 'throughput'],
      controls: [ccSelect],
      highlight: ['db'],
    },
    {
      kind: 'tecnica',
      title: 'Segurar o assento enquanto paga',
      body: [
        'Entre escolher e pagar passam minutos. Segurar um lock nesse tempo travaria o assento e as conexões do banco. O padrão é a **reserva temporária**: gravar o assento como "segurado até 10h05" para aquela pessoa; o pagamento confirma, ou a reserva expira sozinha e o assento volta.',
        'Aqui, simule o erro de segurar a transação aberta durante o pagamento (tempo extra com a transação aberta, com lock). Veja as esperas e os erros, e volte para zero: a espera longa vira um dado com prazo, não uma transação aberta.',
      ],
      callout: { kind: 'alerta', text: 'Reservas temporárias precisam de um processo que libere as expiradas, e a confirmação precisa conferir que a reserva ainda é sua: idempotência e versão de novo.' },
      scenario: venda(300, { cc: 'lock', lockHoldMs: 150 }),
      watch: ['errorRate', 'lockWaitP95', 'conflictRate', 'throughput'],
      controls: [{ type: 'slider', node: 'db', param: 'lockHoldMs', label: 'Tempo extra com a transação aberta', min: 0, max: 300, step: 10, unit: 'ms' }],
      highlight: ['db'],
    },
    {
      kind: 'experimento',
      title: 'A abertura de vendas',
      body: [
        'Abrem as vendas do show mais esperado do ano: 1.500 tentativas por segundo, todas concentradas nos melhores assentos. O banco não dá conta, as filas estouram, e todo mundo recebe erro, inclusive quem chegou primeiro.',
        'Ligue a **sala de espera**: ela deixa entrar no sistema de reservas só um ritmo que ele aguenta, e o resto espera a vez (aqui, recebe "aguarde" e tenta de novo). Os que esperam aparecem como erro (um 429 com "aguarde"), mas quem entra reserva em milissegundos. Ajuste as entradas por segundo até o p95 voltar ao normal.',
      ],
      callout: { kind: 'dica', text: 'Salas de espera de verdade dão a cada pessoa uma posição na fila e um token de entrada assinado. É rate limiting com uma experiência melhor, e com justiça: quem chegou antes entra antes.' },
      scenario: venda(1500, { cc: 'optimistic' }, {}, 1.2),
      watch: ['p95', 'throughput', 'errorRate', 'conflictRate'],
      controls: [filaToggle, filaSlider],
      highlight: ['fila'],
    },
    {
      kind: 'desafio',
      title: 'Turnê esgotada, do jeito certo',
      body: [
        'Abertura das vendas: 1.200 tentativas por segundo, nenhum controle de concorrência e nenhuma sala de espera.',
        'Nenhum assento vendido duas vezes, quem entra consegue reservar rápido, e o sistema confirma pelo menos 400 reservas por segundo.',
      ],
      callout: { kind: 'dica', text: 'Proteja o assento e controle quantos entram. Quantas reservas por segundo o banco aguenta com ~10 ms cada e 8 conexões?' },
      scenario: venda(1200),
      watch: ['lostUpdateRate', 'throughput', 'p95', 'conflictRate'],
      controls: [ccSelect, filaToggle, filaSlider],
      challenge: {
        goal: 'Nenhuma atualização perdida, menos de 5% de reservas abortadas, p95 abaixo de 200 ms e mais de 400 reservas por segundo.',
        conditions: [
          { label: 'atualizações perdidas = 0', test: (s) => s.lostUpdateRate === 0 },
          { label: 'abortadas < 5%', test: (s) => (s.conflictRate ?? 1) < 0.05 },
          { label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 },
          { label: 'reservas > 400/s', test: (s) => s.throughput > 400 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'db', param: 'cc', value: 'optimistic' },
          { node: 'fila', param: 'enabled', value: true },
          { node: 'fila', param: 'perClientRps', value: 600 },
        ],
        wrong: [[], [{ node: 'db', param: 'cc', value: 'optimistic' }], [{ node: 'fila', param: 'enabled', value: true }]],
      },
      highlight: ['fila', 'db'],
    },
  ],
  quiz: [
    {
      q: 'Por que o controle otimista costuma funcionar bem para assentos?',
      options: [
        'Porque assentos não mudam',
        'Porque a disputa se espalha por muitas linhas, e conflitos no mesmo assento ao mesmo tempo são raros',
        'Porque não precisa de banco',
        'Porque é mais seguro que lock',
      ],
      answer: 1,
      why: 'Com pouca disputa por linha, quase toda tentativa grava de primeira, sem segurar locks.',
    },
    {
      q: 'Como segurar um assento enquanto o cliente paga, sem travar o banco?',
      options: [
        'Manter a transação aberta até o pagamento terminar',
        'Gravar uma reserva temporária com prazo, que o pagamento confirma ou que expira sozinha',
        'Não segurar nada e cobrar depois',
        'Bloquear a tabela inteira',
      ],
      answer: 1,
      why: 'A espera vira um dado com prazo. Nenhum lock fica aberto por minutos.',
    },
    {
      q: 'Para que serve uma sala de espera na abertura de vendas?',
      options: [
        'Para vender mais caro',
        'Para deixar entrar só o ritmo que o sistema de reservas aguenta, mantendo-o funcional e a ordem de chegada justa',
        'Para guardar os pagamentos',
        'Para esconder os assentos ocupados',
      ],
      answer: 1,
      why: 'É controle de admissão: melhor atender bem quem entra do que mal todo mundo.',
    },
  ],
};
