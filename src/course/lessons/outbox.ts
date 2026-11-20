import { COL, db, queue, server, users, worker } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams } from '@/lib/sim/types';

/**
 * Dupla escrita (roteiro 4): a API grava o pedido no banco e publica "pedido criado" no broker.
 * São duas escritas em dois sistemas, sem transação entre eles.
 */
const loja = (api: NodeParams = {}, banco: NodeParams = {}, broker: NodeParams = {}, consumidor: NodeParams = {}) => [
  users('users', { target: 'api', rps: 40, writeRatio: 1, keys: 100_000, zipf: 0.5 }, { label: 'Compradores' }),
  server('api', { concurrency: 32, serviceMs: 5, pipeline: ['db', 'broker'], outbox: false, ...api }, { label: 'API de pedidos' }),
  db('db', { concurrency: 8, serviceMs: 20, ...banco }, { label: 'Banco de pedidos', y: 180 }),
  queue('broker', { worker: 'estoque', failRatio: 0.03, ...broker }, { label: 'Broker', y: 380 }),
  worker('estoque', { concurrency: 4, serviceMs: 40, idempotent: false, ...consumidor }, { label: 'Estoque', x: COL.data, y: 380 }),
];

const outboxToggle = { type: 'toggle' as const, node: 'api', param: 'outbox' as const, label: 'Outbox (evento na mesma transação)' };
const relaySlider = { type: 'slider' as const, node: 'db', param: 'relayEveryMs' as const, label: 'Intervalo do relay', min: 100, max: 3000, step: 100, unit: 'ms' };
const ORDERS = [
  { value: 'db,broker', label: 'Banco → broker' },
  { value: 'broker,db', label: 'Broker → banco' },
];

export const lesson: Lesson = {
  slug: 'outbox',
  chapter: 'comunicacao',
  title: 'Dupla escrita e outbox',
  summary: 'Gravar no banco e publicar o evento são duas escritas, e uma pode falhar sem a outra. Por que nenhuma ordem resolve, e como a outbox junta as duas numa transação só.',
  minutes: 13,
  level: 'avançado',
  goals: [
    'Por que gravar e publicar em sequência perde eventos',
    'Inverter a ordem só troca o problema',
    'Outbox: o evento na mesma transação, publicado por um relay',
    'Entrega pelo menos uma vez exige consumidor idempotente',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Gravou, mas não avisou',
      body: [
        'A API de pedidos faz duas coisas: grava o pedido no banco e publica "pedido criado" no broker, de onde o serviço de estoque consome. O banco e o broker são sistemas diferentes; não existe uma transação que valha para os dois.',
        'O broker está instável: 3% das publicações falham. Nesses casos o pedido já está gravado, mas o estoque nunca fica sabendo. Olhe **Pedidos sem evento**: ~3%. E o cliente recebeu erro de um pedido que existe; se ele tentar de novo, vira pedido em dobro.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Isso acontece sem bug nenhum no código: basta o processo morrer, a rede piscar ou o broker recusar entre a primeira escrita e a segunda.',
      },
      scenario: { windowMs: 10_000, nodes: loja() },
      watch: ['lostEventRate', 'errorRate', 'throughput', 'jobLatency'],
      highlight: ['api'],
    },
    {
      kind: 'experimento',
      title: 'E se publicar primeiro?',
      body: [
        'Inverta a ordem: publique o evento e só depois grave o pedido. Agora o banco também falha de vez em quando (2% das gravações dão timeout).',
        'Os pedidos sem evento somem, mas aparecem os **Eventos fantasmas**: o estoque reserva itens de pedidos que nunca foram gravados. Nenhuma ordem resolve, porque o problema não é a ordem, são as duas escritas separadas.',
      ],
      callout: { kind: 'ideia', text: 'Transação distribuída (two-phase commit) entre banco e broker existe, mas poucos brokers suportam, e ela trava os dois quando o coordenador cai.' },
      scenario: { windowMs: 10_000, nodes: loja({ sagaOrder: 'db,broker' }, { failRatio: 0.02 }) },
      watch: ['lostEventRate', 'ghostEventRate', 'errorRate', 'throughput'],
      controls: [{ type: 'select', node: 'api', param: 'sagaOrder', label: 'Ordem das escritas', options: ORDERS }],
      highlight: ['api'],
    },
    {
      kind: 'solucao',
      title: 'Uma escrita só',
      body: [
        'O truque da [[outbox]] é fazer uma escrita só. Na mesma transação que grava o pedido, a API grava o evento numa tabela `outbox` do próprio banco. Ou os dois entram, ou nenhum. Um processo à parte, o relay, lê essa tabela e publica no broker; se o broker recusar, tenta de novo na próxima volta.',
        'Ligue a outbox. Pedidos sem evento e eventos fantasmas vão a zero, mesmo com o broker e o banco falhando. O preço aparece no **Tempo do job**: o evento agora espera o relay passar. Suba o intervalo do relay e veja o atraso crescer junto. Baixar demais também custa: cada volta do relay é uma consulta a mais no banco.',
      ],
      callout: {
        kind: 'dica',
        text: 'Em vez de um relay que consulta a tabela, dá para ler o log de replicação do banco (CDC, change data capture), como faz o Debezium: menos atraso e nenhuma consulta extra.',
      },
      scenario: { windowMs: 10_000, nodes: loja({}, { failRatio: 0.02 }) },
      watch: ['lostEventRate', 'ghostEventRate', 'jobLatency', 'errorRate'],
      controls: [outboxToggle, relaySlider],
      highlight: ['api', 'db'],
    },
    {
      kind: 'tecnica',
      title: 'Pelo menos uma vez',
      body: [
        'O relay só apaga um evento da outbox quando o broker confirma. Às vezes o broker aceita a mensagem e a confirmação se perde no caminho: o relay acha que falhou e publica de novo. A outbox entrega **pelo menos uma vez**, nunca "exatamente uma vez".',
        'Aqui 5% das confirmações se perdem. Olhe **Efeitos duplicados**: o estoque reserva duas vezes. Ligue a idempotência no estoque: com o id do evento como [[chave de idempotência]], a segunda entrega é ignorada.',
      ],
      callout: { kind: 'alerta', text: 'Outbox sem consumidor idempotente troca evento perdido por evento repetido. As duas peças vêm juntas.' },
      scenario: { windowMs: 10_000, nodes: loja({ outbox: true }, {}, { ackLossRatio: 0.05 }) },
      watch: ['duplicateRate', 'lostEventRate', 'jobLatency', 'errorRate'],
      controls: [{ type: 'toggle', node: 'estoque', param: 'idempotent', label: 'Estoque idempotente' }],
      highlight: ['estoque'],
    },
    {
      kind: 'desafio',
      title: 'Nenhum pedido esquecido',
      body: [
        'O broker recusa 3% das publicações e perde 3% das confirmações, e o relay foi configurado para passar a cada 2,5 s.',
        'Faça todo pedido gravado chegar ao estoque exatamente uma vez em efeito, com o estoque sabendo do pedido em menos de 1 s no p95.',
      ],
      callout: { kind: 'dica', text: 'São três ajustes: de onde o evento sai, como o estoque lida com repetições e de quanto em quanto tempo o relay passa.' },
      scenario: { windowMs: 10_000, nodes: loja({}, { relayEveryMs: 2500 }, { ackLossRatio: 0.03 }) },
      watch: ['lostEventRate', 'duplicateRate', 'jobLatency', 'ghostEventRate'],
      controls: [outboxToggle, { type: 'toggle', node: 'estoque', param: 'idempotent', label: 'Estoque idempotente' }, relaySlider],
      challenge: {
        goal: 'Nenhum pedido sem evento, nenhum efeito duplicado e tempo do job (p95) abaixo de 1 s.',
        conditions: [
          { label: 'pedidos sem evento = 0', test: (s) => s.lostEventRate === 0 },
          { label: 'efeitos duplicados = 0', test: (s) => s.duplicateRate === 0 },
          { label: 'tempo do job p95 < 1 s', test: (s) => s.jobLatency != null && s.jobLatency < 1000 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'api', param: 'outbox', value: true },
          { node: 'estoque', param: 'idempotent', value: true },
          { node: 'db', param: 'relayEveryMs', value: 200 },
        ],
        wrong: [
          [],
          [{ node: 'api', param: 'outbox', value: true }],
          [
            { node: 'api', param: 'outbox', value: true },
            { node: 'estoque', param: 'idempotent', value: true },
          ],
        ],
      },
      highlight: ['api', 'db', 'estoque'],
    },
  ],
  quiz: [
    {
      q: 'A API grava o pedido e depois publica o evento. O processo morre entre as duas linhas. O que acontece?',
      options: [
        'O banco desfaz o pedido sozinho',
        'O pedido fica gravado e ninguém é avisado',
        'O broker publica o evento quando o processo voltar',
        'Nada, as duas operações são atômicas',
      ],
      answer: 1,
      why: 'São duas escritas em sistemas diferentes, sem transação entre elas. A primeira ficou, a segunda nunca aconteceu.',
    },
    {
      q: 'Por que a outbox resolve a dupla escrita?',
      options: [
        'Porque publica no broker antes de gravar',
        'Porque grava o pedido e o evento na mesma transação do banco, e um relay publica depois',
        'Porque usa two-phase commit com o broker',
        'Porque o broker passa a ser o banco',
      ],
      answer: 1,
      why: 'Só existe uma escrita atômica. Publicar vira uma tarefa que pode ser repetida até dar certo.',
    },
    {
      q: 'Com outbox, o consumidor do evento precisa ser idempotente?',
      options: [
        'Não, a outbox garante exatamente uma vez',
        'Sim: se a confirmação do broker se perde, o relay publica o mesmo evento de novo',
        'Só se houver mais de um consumidor',
        'Só se o relay usar CDC',
      ],
      answer: 1,
      why: 'A outbox garante pelo menos uma vez. O "exatamente uma vez" em efeito vem do consumidor ignorar repetições.',
    },
  ],
};
