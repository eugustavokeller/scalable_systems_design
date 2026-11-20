import { COL, server, spread, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Observabilidade (roteiro 5): a página de produto chama seis serviços em paralelo e espera todos.
 * Um deles é o problema, e as métricas globais não dizem qual. O tracing (`trace` no gateway) mostra
 * o p95 e os erros de cada trecho no card de cada serviço.
 */
const SVC = [
  { id: 'preco', label: 'Preço' },
  { id: 'estoque', label: 'Estoque' },
  { id: 'frete', label: 'Frete' },
  { id: 'reviews', label: 'Avaliações' },
  { id: 'recs', label: 'Recomendações' },
  { id: 'fotos', label: 'Fotos' },
];
const SY = spread(6, 70);
const pagina = (gw: NodeParams = {}, svc: Record<string, NodeParams> = {}, rps = 60): Scenario => ({
  windowMs: 6000,
  nodes: [
    users('users', { target: 'gw', rps }, { label: 'Página de produto' }),
    server('gw', { concurrency: 256, serviceMs: 2, queueLimit: 400, fanout: SVC.map((x) => x.id), trace: false, ...gw }, { label: 'Gateway', x: 290 }),
    ...SVC.map((x, i) =>
      server(x.id, { concurrency: 8, serviceMs: 20, queueLimit: 200, costPerSlot: 20, ...svc[x.id] }, { label: x.label, x: COL.data, y: SY[i] }),
    ),
  ],
});
const traceToggle = { type: 'toggle' as const, node: 'gw', param: 'trace' as const, label: 'Tracing distribuído' };
/** Avaliações pausam de vez em quando (lock no banco delas): o card mostra pouca ocupação. */
const PAUSA = { reviews: { stallRatio: 0.08, stallMs: 700 } };

export const lesson: Lesson = {
  slug: 'observabilidade',
  chapter: 'confiabilidade',
  title: 'Observabilidade',
  summary: 'Métricas dizem que algo está errado; traces dizem onde; logs dizem por quê. Encontrar o serviço culpado numa página que chama seis, e escolher o que medir e alertar.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    'Métricas, logs e traces: o que cada um responde',
    'Rastrear uma requisição entre serviços',
    'RED e USE: o que medir em cada serviço',
    'Alertar no sintoma, investigar pela causa',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Lento, mas onde?',
      body: [
        'A página de produto chama seis serviços em paralelo e espera todos. Os usuários reclamam: às vezes a página leva quase um segundo. O painel mostra p95 alto, mas todos os serviços aparecem com pouca ocupação. Nenhum parece doente.',
        'Com métricas só do sistema todo, dá para saber **que** está lento, não **onde**. Seis times olham seis painéis e cada um diz "aqui está normal".',
      ],
      callout: { kind: 'alerta', text: 'Ocupação baixa não quer dizer serviço rápido. Um serviço esperando um lock, o disco ou outra rede fica lento sem gastar CPU.' },
      scenario: pagina({}, PAUSA),
      watch: ['p95', 'p50', 'p99', 'errorRate'],
      highlight: ['gw'],
    },
    {
      kind: 'solucao',
      title: 'Seguir a requisição',
      body: [
        'O gateway cria um id de trace e o repassa (um cabeçalho como `traceparent`) para cada serviço chamado. Cada serviço registra um **span**: quanto tempo o pedido passou nele e se deu certo. Juntos, os spans desenham a requisição inteira.',
        'Ligue o tracing. Cada card passa a mostrar o p95 e os erros do próprio trecho. Um deles destoa: é ali que a página espera.',
      ],
      callout: {
        kind: 'dica',
        text: 'Em produção, guarda-se uma amostra dos traces (1%, ou todos os lentos e com erro), porque guardar todos custa caro. O id do trace também vai nos logs: é ele que liga as três fontes.',
      },
      scenario: pagina({}, PAUSA),
      watch: ['p95', 'p50', 'p99', 'errorRate'],
      controls: [traceToggle],
      highlight: ['reviews'],
    },
    {
      kind: 'tecnica',
      title: 'O que medir em cada serviço',
      body: [
        'Dois roteiros curtos cobrem quase tudo. **RED**, para quem atende pedidos: taxa (rate), erros e duração. **USE**, para cada recurso: utilização, saturação (fila) e erros. Se um serviço tem os seis números, ele raramente é um mistério.',
        'O trace apontou as avaliações; o log delas mostra o porquê: um lock no banco, que segura 8% dos pedidos por 0,7 s. Corrija (baixe as pausas para zero) e veja o p95 da página inteira cair.',
      ],
      callout: { kind: 'ideia', text: 'Logs estruturados (JSON com campos fixos: trace id, usuário, rota, duração) são consultáveis. Logs em texto livre só servem para quem lê um por um.' },
      scenario: pagina({ trace: true }, PAUSA),
      watch: ['p95', 'p99', 'p50', 'errorRate'],
      controls: [{ type: 'slider', node: 'reviews', param: 'stallRatio', label: 'Pausas nas avaliações', min: 0, max: 0.1, step: 0.01 }],
      highlight: ['reviews'],
    },
    {
      kind: 'experimento',
      title: 'Alerte no sintoma',
      body: [
        'Agora é o frete que satura no horário de pico: 8 vagas para ~10 de trabalho. Um alerta para cada métrica de cada serviço acordaria alguém dez vezes por noite, e quase sempre à toa.',
        'Alertas bons olham o que o usuário sente (o SLO da página: p95, erros, burn rate); o tracing e o RED de cada serviço servem para investigar depois que o alerta toca. Ache o serviço saturado e dê vagas a ele.',
      ],
      callout: { kind: 'dica', text: 'Todo alerta precisa de um runbook: o que significa, como confirmar, o que fazer. E depois do incidente, uma análise sem culpados que vira correção, não só relato.' },
      scenario: pagina({ trace: true }, { frete: { serviceMs: 160 } }),
      watch: ['p95', 'errorRate', 'p50', 'cost'],
      controls: [{ type: 'slider', node: 'frete', param: 'concurrency', label: 'Vagas do frete', min: 4, max: 32, step: 1 }],
      highlight: ['frete'],
    },
    {
      kind: 'desafio',
      title: 'Plantão de sexta',
      body: [
        'O alerta tocou: p95 da página acima do SLO. Você tem verba para mais vagas em **um** dos três serviços suspeitos (US$ 20 por vaga), e o tracing está desligado.',
        'Descubra quem está segurando a página e resolva sem estourar a verba.',
      ],
      callout: { kind: 'dica', text: 'Primeiro olhe, depois mexa. Aumentar o serviço errado gasta a verba e não muda nada.' },
      scenario: pagina({}, { estoque: { serviceMs: 25 }, recs: { serviceMs: 60, concurrency: 3 }, fotos: { serviceMs: 25 } }, 50),
      watch: ['p95', 'errorRate', 'cost', 'p50'],
      controls: [
        traceToggle,
        { type: 'slider', node: 'estoque', param: 'concurrency', label: 'Vagas do estoque', min: 4, max: 24, step: 1 },
        { type: 'slider', node: 'recs', param: 'concurrency', label: 'Vagas das recomendações', min: 4, max: 24, step: 1 },
        { type: 'slider', node: 'fotos', param: 'concurrency', label: 'Vagas das fotos', min: 4, max: 24, step: 1 },
      ],
      challenge: {
        goal: 'p95 da página abaixo de 250 ms, sem erros, e custo de até US$ 1.300 por mês.',
        conditions: [
          { label: 'p95 < 250 ms', test: (s) => s.p95 != null && s.p95 < 250 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
          { label: 'custo ≤ US$ 1.300', test: (s) => s.cost <= 1300 },
        ],
        holdMs: 4000,
        solution: [{ node: 'recs', param: 'concurrency', value: 8 }],
        wrong: [[], [{ node: 'estoque', param: 'concurrency', value: 16 }], [{ node: 'fotos', param: 'concurrency', value: 16 }]],
      },
      highlight: ['gw'],
    },
  ],
  quiz: [
    {
      q: 'Qual ferramenta responde melhor "em qual serviço esta requisição lenta passou o tempo"?',
      options: ['Uma métrica de CPU agregada', 'Um trace distribuído', 'O log do load balancer', 'Um teste de carga'],
      answer: 1,
      why: 'O trace segue uma requisição por todos os serviços e mostra quanto ela passou em cada trecho.',
    },
    {
      q: 'O que liga um trace aos logs dos serviços por onde ele passou?',
      options: ['O horário aproximado', 'O id do trace propagado em cada chamada e escrito em cada log', 'O endereço IP', 'O nome do serviço'],
      answer: 1,
      why: 'Com o mesmo id em todo lugar, dá para ir do trace lento direto às linhas de log daquele pedido.',
    },
    {
      q: 'Por que alertar no sintoma (SLO) em vez de em cada métrica interna?',
      options: [
        'Porque métricas internas não existem',
        'Porque o sintoma é o que o usuário sente; alertas por métrica interna disparam à toa e cansam quem está de plantão',
        'Porque é mais barato',
        'Porque o SLO é medido uma vez por mês',
      ],
      answer: 1,
      why: 'O alerta diz que é preciso agir; as métricas internas e o tracing ajudam a descobrir onde.',
    },
  ],
};
