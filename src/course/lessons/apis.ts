import { COL, db, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * APIs (roteiro 5): o contrato decide o custo. Paginação por OFFSET × cursor, uma tela que faz
 * várias chamadas em sequência pela rede do celular, e respostas grandes demais.
 */
const lista = (rps = 200, banco: NodeParams = {}, client: NodeParams = {}): Scenario => ({
  windowMs: 5000,
  nodes: [
    users('users', { target: 'api', rps, pageDepth: 150, ...client }, { label: 'Clientes da API' }),
    server('api', { concurrency: 64, serviceMs: 5, queueLimit: 200, downstream: 'db' }, { label: 'API de produtos' }),
    db('db', { concurrency: 8, serviceMs: 3, rows: 2_000_000, indexed: true, pagination: 'offset', pageSize: 100, queueLimit: 200, ...banco }, { label: 'Banco', x: COL.data }),
  ],
});

/** Uma tela do app: o app no celular faz N chamadas em sequência, cada uma atravessando a rede móvel. */
const tela = (app: NodeParams = {}, api: NodeParams = {}, client: NodeParams = {}): Scenario => ({
  nodes: [
    users('users', { target: 'app', rps: 40, netMs: 2, ...client }, { label: 'Pessoas abrindo a tela' }),
    server('app', { concurrency: 256, serviceMs: 1, downstream: 'api', callsPerRequest: 4, linkMs: 60, ...app }, { label: 'App no celular (4G)', x: 290 }),
    server('api', { concurrency: 64, serviceMs: 15, netMbps: 50, ...api }, { label: 'API', x: COL.data }),
  ],
});

const pagSelect = {
  type: 'select' as const,
  node: 'db',
  param: 'pagination' as const,
  label: 'Paginação',
  options: [
    { value: 'offset', label: 'OFFSET (página N)' },
    { value: 'cursor', label: 'Cursor (depois do id X)' },
  ],
};
const callsSlider = { type: 'slider' as const, node: 'app', param: 'callsPerRequest' as const, label: 'Chamadas por tela', min: 1, max: 6, step: 1 };

export const lesson: Lesson = {
  slug: 'apis',
  chapter: 'fundamentos',
  title: 'APIs: contratos que escalam',
  summary: 'REST, RPC e GraphQL mudam a sintaxe; o custo vem do contrato. Paginação por OFFSET que fica lenta no fundo, telas que conversam demais com o servidor e respostas maiores do que alguém precisa.',
  minutes: 12,
  level: 'iniciante',
  goals: [
    'REST, RPC e GraphQL: o que muda e o que não muda',
    'Paginação por OFFSET × por cursor',
    'APIs que conversam demais pela rede',
    'Respostas do tamanho certo e versões compatíveis',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'A página 300',
      body: [
        'A API lista produtos com `GET /produtos?pagina=N`, que vira `SELECT ... ORDER BY id LIMIT 100 OFFSET N×100` no banco. A maioria das pessoas fica nas primeiras páginas, mas integrações e robôs vão fundo: a página média aqui é a 150, e algumas passam de 500.',
        'O `OFFSET` não pula linhas de graça: o banco lê e descarta todas as das páginas anteriores. A página 500 lê 50 mil linhas para devolver 100. Olhe o banco ocupado e o p95 da API.',
      ],
      callout: {
        kind: 'ideia',
        text: 'REST (recursos e verbos HTTP), RPC (chamar funções, como gRPC) e GraphQL (o cliente escolhe os campos) são formas de escrever o contrato. Paginação, tamanho de resposta e número de chamadas pesam igual nos três.',
      },
      scenario: lista(),
      watch: ['p95', 'p50', 'errorRate', 'dbRps'],
      resources: ['db'],
      highlight: ['db'],
    },
    {
      kind: 'solucao',
      title: 'Cursor em vez de número de página',
      body: [
        'Com paginação por cursor, o cliente não pede "a página 500", e sim "os 100 depois do id 49.900": `WHERE id > 49900 ORDER BY id LIMIT 100`. O índice vai direto ao ponto, e a página 500 custa o mesmo que a primeira.',
        'Troque para cursor. O banco folga e o p95 cai. O preço está no contrato: não dá mais para pular direto para a página 37, só para "a próxima". Para listagens infinitas e APIs entre sistemas, isso quase nunca faz falta.',
      ],
      callout: { kind: 'dica', text: 'O cursor costuma ser opaco para o cliente (um texto codificado com o último id e a ordenação). Assim a API pode mudar a implementação sem quebrar ninguém.' },
      scenario: lista(),
      watch: ['p95', 'p50', 'errorRate', 'dbRps'],
      controls: [pagSelect],
      resources: ['db'],
      highlight: ['db'],
    },
    {
      kind: 'tecnica',
      title: 'Uma tela, quatro idas e voltas',
      body: [
        'A tela de pedido do app chama a API quatro vezes, uma depois da outra: o pedido, depois o cliente, depois os itens, depois o frete. Pela rede do celular, cada chamada custa ~120 ms de ida e volta, e a tela espera as quatro.',
        'Diminua as chamadas por tela: um endpoint que devolve o que a tela precisa de uma vez (o padrão Backend for Frontend, ou uma consulta GraphQL) faz uma ida e volta só. O trabalho no servidor é o mesmo; o que some é a rede.',
      ],
      callout: { kind: 'alerta', text: 'O mesmo vale entre serviços: uma chamada por item numa lista de 50 itens é o N+1 da lição de complexidade, agora pela rede.' },
      scenario: tela(),
      watch: ['p50', 'p95', 'throughput', 'errorRate'],
      controls: [callsSlider],
      highlight: ['app'],
    },
    {
      kind: 'experimento',
      title: 'Respostas gordas',
      body: [
        'A API devolve o produto com todos os 200 campos, ~300 KB por resposta, quando a tela usa 10. A banda de saída do servidor (50 Mbps) enche, e o tempo de envio cresce perto de 100%, como qualquer fila.',
        'Reduza o tamanho da resposta para ~20 KB (só os campos usados, compressão) e veja a rede da API folgar. Em GraphQL, o cliente escolhe os campos; em REST, parâmetros como `?campos=nome,preco` fazem o mesmo.',
      ],
      callout: {
        kind: 'dica',
        text: 'Versões: um campo novo é compatível; renomear ou remover quebra quem já usa. Adicione sem tirar, marque o velho como obsoleto, meça quem ainda chama, e só remova numa versão nova (/v2 ou um cabeçalho).',
      },
      scenario: tela({ callsPerRequest: 1 }, {}, { respKb: 300 }),
      watch: ['p95', 'p50', 'throughput', 'errorRate'],
      controls: [{ type: 'slider', node: 'users', param: 'respKb', label: 'Tamanho da resposta', min: 5, max: 400, step: 5, unit: 'KB' }],
      resources: ['api'],
      highlight: ['api'],
    },
    {
      kind: 'desafio',
      title: 'A API do catálogo',
      body: [
        'A listagem de produtos recebe 250 pedidos por segundo, com paginação por OFFSET, e o banco não dá conta. Os clientes desistem depois de 2 s.',
        'Faça a API responder rápido e sem erros, sem trocar o banco.',
      ],
      callout: { kind: 'dica', text: 'Quanto custa a página 150 com OFFSET? E com cursor?' },
      scenario: lista(250),
      watch: ['p95', 'errorRate', 'p50', 'dbRps'],
      controls: [pagSelect, { type: 'slider', node: 'db', param: 'pageSize', label: 'Itens por página', min: 50, max: 200, step: 10 }],
      challenge: {
        goal: 'p95 abaixo de 80 ms e erros abaixo de 0,5%.',
        conditions: [
          { label: 'p95 < 80 ms', test: (s) => s.p95 != null && s.p95 < 80 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
        ],
        holdMs: 4000,
        solution: [{ node: 'db', param: 'pagination', value: 'cursor' }],
        wrong: [[], [{ node: 'db', param: 'pageSize', value: 50 }]],
      },
      highlight: ['db'],
    },
  ],
  quiz: [
    {
      q: 'Por que `LIMIT 50 OFFSET 100000` é lento mesmo com índice?',
      options: [
        'Porque o índice não funciona com LIMIT',
        'Porque o banco precisa ler e descartar as 100 mil linhas anteriores',
        'Porque a resposta é grande',
        'Porque o OFFSET trava a tabela',
      ],
      answer: 1,
      why: 'O índice acha o começo, mas o OFFSET obriga a andar linha a linha até a posição pedida.',
    },
    {
      q: 'Uma tela faz 5 chamadas em sequência a uma API a 100 ms de ida e volta. Qual o mínimo que ela espera só de rede?',
      options: ['~100 ms', '~200 ms', '~500 ms', 'Depende do servidor'],
      answer: 2,
      why: '5 idas e voltas em sequência × 100 ms. Agregar num endpoint ou chamar em paralelo reduz isso.',
    },
    {
      q: 'Qual mudança numa API pública é compatível com os clientes antigos?',
      options: ['Renomear um campo', 'Adicionar um campo novo e opcional', 'Mudar o tipo de um campo de número para texto', 'Remover um endpoint pouco usado'],
      answer: 1,
      why: 'Clientes antigos ignoram o campo novo. As outras mudanças quebram quem já usa a API.',
    },
  ],
};
