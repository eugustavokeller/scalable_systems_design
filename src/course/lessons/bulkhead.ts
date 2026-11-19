import { COL, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Snapshot } from '@/lib/sim/types';

/** A mesma loja de `circuit-breaker`: catálogo só usa a loja, checkout chama o frete. */
const catalogo = () => users('cat', { target: 'app', rps: 50 }, { label: 'Catálogo', group: 'catalogo', y: 200 });
const checkout = (rps = 15) => users('chk', { target: 'app', rps, heavyRatio: 1 }, { label: 'Checkout', group: 'checkout', y: 360 });
/** Timeout de 2 s: o frete às vezes leva 1,5 s de verdade (entrega internacional), então ele não pode ser curto. */
const loja = (p: NodeParams = {}) =>
  server(
    'app',
    { concurrency: 16, serviceMs: 20, heavyFactor: 1, queueLimit: 64, downstream: 'frete', downstreamKinds: ['heavy'], callTimeoutMs: 2000, ...p },
    { label: 'Loja' },
  );
const frete = (p: NodeParams = {}) =>
  server('frete', { concurrency: 32, serviceMs: 60, heavyFactor: 1, queueLimit: 200, ...p }, { label: 'Serviço de frete', x: COL.data });

const kSlider = (max = 16) => ({
  type: 'slider' as const,
  node: 'app',
  param: 'callConcurrency' as const,
  label: 'Vagas para o frete (bulkhead)',
  min: 1,
  max,
  step: 1,
});

const g = (s: Snapshot, group: string) => s.byGroup[group];

export const lesson: Lesson = {
  slug: 'bulkhead',
  chapter: 'confiabilidade',
  title: 'Bulkhead',
  summary: 'Quando o timeout não pode ser curto: separar os recursos de cada dependência para que a lenta não afunde o resto, e como dimensionar a separação.',
  minutes: 12,
  level: 'avançado',
  goals: [
    'Por que um timeout longo não impede a cascata',
    'Bulkhead: um limite de vagas por dependência',
    'Dimensionar as vagas pela lei de Little e pela cauda',
    'Combinar bulkhead e fallback',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Timeout longo, cascata de novo',
      body: [
        'É a mesma loja da lição de circuit breaker. Só que agora o frete às vezes leva 1,5 s de verdade (entrega internacional), então o timeout da chamada é de 2 s: menos que isso falharia pedidos bons.',
        'O frete trava. Cada checkout segura uma das 16 vagas da loja por 2 s inteiros antes de desistir, e chegam 15 checkouts por segundo. As vagas acabam e o catálogo cai de novo. O timeout limita **quanto tempo** cada chamada espera, mas não **quantas** esperam ao mesmo tempo.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Vagas presas ≈ chamadas por segundo × tempo de cada uma (lei de Little). 15/s × 2 s = 30 vagas, e a loja tem 16.',
      },
      scenario: { nodes: [catalogo(), checkout(), loja(), frete()] },
      script: [{ at: 2000, label: 'Frete trava', run: (sim) => sim.setParam('frete', 'serviceMs', 3000) }],
      watch: ['errorRate@catalogo', 'errorRate@checkout', 'p95@catalogo', 'throughput'],
      highlight: ['app'],
    },
    {
      kind: 'solucao',
      title: 'Antepara',
      body: [
        'Navios têm [[bulkhead]]s: paredes que dividem o casco em compartimentos, para que um furo alague um só. Aqui, a parede é um limite: no máximo K vagas da loja podem estar esperando o frete ao mesmo tempo. A chamada que passaria do limite é recusada na hora.',
        'O frete está travado. Baixe as vagas do frete para 4. O catálogo volta a zero erros: ele sempre tem 12 vagas só para ele. O checkout continua falhando, mas a falha fica **contida** no compartimento do frete. O inspetor da loja mostra as recusas por segundo.',
      ],
      callout: {
        kind: 'dica',
        text: 'Em código, um bulkhead costuma ser um pool de threads ou um semáforo por dependência, ou um pool de conexões separado para cada serviço chamado.',
      },
      scenario: { nodes: [catalogo(), checkout(), loja({ callConcurrency: 16 }), frete({ serviceMs: 3000 })] },
      watch: ['errorRate@catalogo', 'errorRate@checkout', 'p95@catalogo', 'throughput'],
      controls: [kSlider()],
      highlight: ['app'],
    },
    {
      kind: 'experimento',
      title: 'Antepara pequena demais',
      body: [
        'O frete está saudável, mas lento por natureza: ~400 ms em média, às vezes bem mais. Com só 4 vagas, mais da metade dos checkouts é recusada, num dia sem nenhum problema.',
        'Pela lei de Little, 15 checkouts/s × ~0,45 s ≈ 7 vagas em média. Ponha 8 e ainda sobram recusas: a média não basta, porque a cauda do frete prende vagas por mais tempo. Suba até as recusas sumirem (perto de 12) e repare que isso é bem mais que a média.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Uma antepara apertada demais é uma indisponibilidade que você mesmo configurou, igual a um rate limiter mal calibrado. Dimensione pela cauda, não pela média.',
      },
      scenario: { nodes: [catalogo(), checkout(), loja({ callConcurrency: 4 }), frete({ serviceMs: 400 })] },
      watch: ['errorRate@checkout', 'throughput@checkout', 'errorRate@catalogo', 'p95@checkout'],
      controls: [kSlider()],
      highlight: ['app'],
    },
    {
      kind: 'tecnica',
      title: 'Recusar com elegância',
      body: [
        'A recusa do bulkhead é uma falha rápida, como a do circuito aberto. Então ela também pode virar uma resposta degradada: frete estimado em vez de erro.',
        'Frete travado, 4 vagas. Ligue o [[fallback]]. Os erros do checkout caem de mais de 90% para menos de 10%, e aparecem as respostas degradadas. Os erros que sobram são dos checkouts que conseguiram uma vaga e esperaram os 2 s do timeout: a loja até responde com o fallback, mas o app do cliente desistiu no mesmo instante.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Timeout, circuit breaker e bulkhead se completam: o timeout limita a espera de uma chamada, o bulkhead limita quantas esperam juntas, e o breaker para de chamar quando quase todas falham.',
      },
      scenario: { nodes: [catalogo(), checkout(), loja({ callConcurrency: 4, fallback: false }), frete({ serviceMs: 3000 })] },
      watch: ['errorRate@checkout', 'degradedRate', 'errorRate@catalogo', 'p95@checkout'],
      controls: [{ type: 'toggle', node: 'app', param: 'fallback', label: 'Fallback' }],
      highlight: ['app'],
    },
    {
      kind: 'desafio',
      title: 'Dimensione a antepara',
      body: [
        'Dia de pico: 24 checkouts por segundo, e o frete está lento mas funcionando (~0,8 s por cálculo). Sem limite, os checkouts querem ~20 das 16 vagas da loja, e o catálogo fica sem lugar.',
        'Escolha quantas vagas o frete pode usar: o catálogo tem que responder rápido e sem erros, e o checkout precisa concluir mais de 10 pedidos por segundo.',
      ],
      callout: { kind: 'dica', text: 'Quantas vagas o catálogo precisa? 50/s × ~0,03 s. O resto pode ser do frete, com alguma folga.' },
      scenario: { nodes: [catalogo(), checkout(24), loja({ callConcurrency: 16 }), frete({ serviceMs: 800 })] },
      watch: ['errorRate@catalogo', 'throughput@checkout', 'errorRate@checkout', 'p95@catalogo'],
      controls: [kSlider()],
      challenge: {
        goal: 'Catálogo com erros abaixo de 1% e p95 abaixo de 150 ms, e vazão útil do checkout acima de 10 pedidos/s.',
        conditions: [
          { label: 'erros (catálogo) < 1%', test: (s) => (g(s, 'catalogo')?.errorRate ?? 100) < 1 },
          { label: 'p95 (catálogo) < 150 ms', test: (s) => (g(s, 'catalogo')?.p95 ?? Infinity) < 150 },
          { label: 'checkout > 10/s', test: (s) => (g(s, 'checkout')?.throughput ?? 0) > 10 },
        ],
        holdMs: 4000,
        solution: [{ node: 'app', param: 'callConcurrency', value: 13 }],
        wrong: [[], [{ node: 'app', param: 'callConcurrency', value: 4 }]],
      },
      highlight: ['app'],
    },
  ],
  quiz: [
    {
      q: 'O timeout da chamada ao frete é de 2 s e chegam 15 checkouts por segundo. Com o frete travado, quantas vagas da loja ficam presas?',
      options: ['2', '15', '~30', '16, nunca mais que isso'],
      answer: 2,
      why: 'Lei de Little: 15 chamadas/s × 2 s de espera ≈ 30 vagas. Como a loja só tem 16, todas ficam presas e o resto da loja para.',
    },
    {
      q: 'O que um bulkhead limita?',
      options: [
        'Quanto tempo cada chamada pode esperar',
        'Quantas chamadas a uma dependência podem estar em andamento ao mesmo tempo',
        'Quantos pedidos por segundo cada cliente pode fazer',
        'Quantas vezes uma chamada é repetida',
      ],
      answer: 1,
      why: 'Tempo é o timeout; taxa por cliente é o rate limiter; repetição é o retry. O bulkhead limita a concorrência por dependência.',
    },
    {
      q: 'Uma dependência saudável responde em 400 ms em média e recebe 15 chamadas/s. Qual é o risco de dar a ela exatamente 6 vagas?',
      options: [
        'Nenhum, a lei de Little dá exatamente 6',
        'Recusar chamadas normais, porque a cauda segura vagas por mais tempo que a média',
        'Derrubar as outras dependências',
        'Gastar mais memória',
      ],
      answer: 1,
      why: 'A média dá ~6 vagas, mas a ocupação oscila e a cauda prende vagas por mais tempo. Sem folga, o bulkhead recusa tráfego bom.',
    },
  ],
};
