import { COL, server, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, Snapshot } from '@/lib/sim/types';

/**
 * Loja com dois tipos de pedido no mesmo app: o catálogo (não usa o frete) e o checkout
 * (`heavy`, chama o frete). `downstreamKinds: ['heavy']` faz só o checkout descer.
 */
const catalogo = (rps = 50) => users('cat', { target: 'app', rps }, { label: 'Catálogo', group: 'catalogo', y: 200 });
const checkout = (p: NodeParams = {}) =>
  users('chk', { target: 'app', rps: 15, heavyRatio: 1, ...p }, { label: 'Checkout', group: 'checkout', y: 360 });
const loja = (p: NodeParams = {}) =>
  server(
    'app',
    { concurrency: 16, serviceMs: 20, heavyFactor: 1, queueLimit: 64, downstream: 'frete', downstreamKinds: ['heavy'], ...p },
    { label: 'Loja' },
  );
const frete = (p: NodeParams = {}, down?: boolean) =>
  server('frete', { concurrency: 8, serviceMs: 60, heavyFactor: 1, queueLimit: 200, ...p }, { label: 'Serviço de frete', x: COL.data, down });

/** "Sem timeout" na prática: maior que qualquer espera dos cenários, e o fim do slider. */
const NO_TIMEOUT = 5000;

const g = (s: Snapshot, group: string) => s.byGroup[group];
const errs = (s: Snapshot, group: string) => g(s, group)?.errorRate ?? 100;
const p95 = (s: Snapshot, group: string) => g(s, group)?.p95 ?? Infinity;

/** Quedas curtas do frete: 150 ms fora a cada 4 s (deploys, trocas de conexão). */
const blips: ScriptEvent[] = Array.from({ length: 50 }, (_, i): ScriptEvent[] => [
  { at: 1000 + i * 4000, label: 'Frete pisca', run: (sim) => sim.setDown('frete', true) },
  { at: 1150 + i * 4000, label: 'Frete volta', run: (sim) => sim.setDown('frete', false) },
]).flat();

export const lesson: Lesson = {
  slug: 'circuit-breaker',
  chapter: 'confiabilidade',
  title: 'Circuit breaker',
  summary: 'Como uma dependência lenta derruba quem nem depende dela, e as três defesas: timeout entre serviços, abrir o circuito e responder degradado.',
  minutes: 16,
  level: 'avançado',
  goals: [
    'Por que uma dependência lenta derruba partes do sistema que nem a usam',
    'Timeout entre serviços: liberar a vaga sem esperar para sempre',
    'Circuit breaker: fechado, aberto e meio aberto',
    'Fallback: trocar o erro por uma resposta pior, mas útil',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'O frete travou e o catálogo caiu',
      body: [
        'A loja atende dois tipos de pedido. O **catálogo** só usa a própria loja. O **checkout** chama o serviço de frete para calcular a entrega. O frete é problema do checkout, certo?',
        'Aos 2 s o frete trava: cada cálculo passa a levar 3 segundos. Veja os erros do catálogo, que nunca chama o frete, subirem junto com os do checkout. A loja tem 16 vagas de execução, e cada checkout fica segurando a sua enquanto espera o frete. Em poucos segundos todas as vagas estão presas esperando, e o catálogo não tem onde rodar.',
        'Olhe os recursos da loja: a CPU quase não trabalha. Não falta processador, faltam vagas, todas presas esperando. Isso é uma [[falha em cascata]]: o defeito de uma dependência se espalha para quem a chama e, dali, para tudo que divide recursos com ela. Use o controle para devolver o frete aos 60 ms normais e veja tudo voltar.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Um serviço é tão disponível quanto a dependência mais lenta que ele espera sem limite. Lento é contagioso; fora do ar, pelo menos, falha rápido.',
      },
      scenario: { nodes: [catalogo(), checkout(), loja(), frete()] },
      script: [{ at: 2000, label: 'Frete trava (3 s por cálculo)', run: (sim) => sim.setParam('frete', 'serviceMs', 3000) }],
      watch: ['errorRate@catalogo', 'errorRate@checkout', 'p95', 'throughput'],
      controls: [{ type: 'slider', node: 'frete', param: 'serviceMs', label: 'Tempo do frete', min: 60, max: 3000, step: 60, unit: 'ms' }],
      highlight: ['frete', 'app'],
      resources: ['app'],
    },
    {
      kind: 'solucao',
      title: 'Timeout entre serviços',
      body: [
        'Na lição de timeouts, o timeout era do usuário. Aqui ele é da **loja**, na chamada ao frete: se a resposta não vier em X ms, a loja desiste, libera a vaga e devolve erro.',
        'O frete está travado desde o começo. Baixe o timeout da chamada de 5 s para uns 300 ms. Os erros do catálogo caem para zero: as vagas voltam a girar. O checkout continua falhando, mas agora falha em 300 ms em vez de prender tudo.',
        'Repare no custo: cada checkout ainda espera o timeout inteiro, e o frete continua recebendo **toda** a carga: no diagrama, ele segue 100% ocupado. A loja desiste, mas o frete não sabe disso e segue trabalhando em pedidos que ninguém mais vai ler.',
      ],
      callout: {
        kind: 'dica',
        text: 'Calibre o timeout pela cauda da dependência saudável (um pouco acima do p99 dela). Curto demais falha pedidos bons; longo demais não protege nada.',
      },
      scenario: { nodes: [catalogo(), checkout(), loja({ callTimeoutMs: NO_TIMEOUT }), frete({ serviceMs: 3000 })] },
      watch: ['errorRate@catalogo', 'errorRate@checkout', 'p95@checkout', 'throughput'],
      controls: [{ type: 'slider', node: 'app', param: 'callTimeoutMs', label: 'Timeout da chamada ao frete', min: 100, max: NO_TIMEOUT, step: 100, unit: 'ms' }],
      highlight: ['app'],
    },
    {
      kind: 'tecnica',
      title: 'Abrir o circuito',
      body: [
        'Se quase toda chamada ao frete está falhando, por que continuar chamando? O [[circuit breaker]] conta as falhas numa janela. Passou do limiar, ele **abre**: as chamadas falham na hora, sem rede e sem espera.',
        'Depois de um tempo aberto, ele fica [[meio aberto]] e deixa passar umas poucas chamadas de teste. Se elas derem certo, ele **fecha** e o tráfego volta. Se falharem, abre de novo.',
        'Agora são 30 checkouts por segundo. Ligue o breaker. O p95 do checkout cai de ~360 ms para uns 90 ms (rede e a própria loja) e o frete deixa de receber carga, a não ser pelas sondas. O erro continua, mas agora é barato. Encurte muito o tempo aberto e as sondas, que ainda esperam o timeout, voltam a pesar no p95.',
      ],
      callout: {
        kind: 'ideia',
        text: 'O nome vem do disjuntor de casa: quando a corrente passa do limite, ele desarma para proteger a fiação. Aqui, o que ele protege é quem chama e, de quebra, a dependência.',
      },
      scenario: { nodes: [catalogo(), checkout({ rps: 30 }), loja({ callTimeoutMs: 300, breaker: false }), frete({ serviceMs: 3000 })] },
      watch: ['p95@checkout', 'errorRate@checkout', 'errorRate@catalogo', 'throughput'],
      controls: [
        { type: 'toggle', node: 'app', param: 'breaker', label: 'Circuit breaker' },
        { type: 'slider', node: 'app', param: 'breakerOpenMs', label: 'Tempo aberto', min: 500, max: 10_000, step: 500, unit: 'ms' },
      ],
      highlight: ['app', 'frete'],
    },
    {
      kind: 'experimento',
      title: 'Deixar a dependência respirar',
      body: [
        'Agora o checkout é pesado: 70 pedidos/s, com retry imediato de até 4 tentativas. O frete aguenta ~130/s. Aos 2 s ele fica lento por 3 segundos e depois volta ao normal.',
        'Sem breaker, o sistema não volta. A fila do frete encheu de pedidos cujo timeout já estourou, e cada falha vira mais 3 tentativas: é a [[falha metaestável]] da lição de timeouts, agora entre dois serviços.',
        'Ligue o breaker e repita (`R`). Enquanto o circuito fica aberto, o frete recebe quase nada, esvazia a fila, e as sondas encontram um serviço saudável. O breaker não é só proteção de quem chama: é a pausa que a dependência precisa para sair do buraco.',
      ],
      callout: {
        kind: 'alerta',
        text: 'O breaker vive em cada instância de quem chama. Com 50 instâncias, cada uma aprende sozinha que o frete caiu, e cada uma manda as próprias sondas.',
      },
      scenario: {
        nodes: [
          catalogo(40),
          checkout({ rps: 70, retry: 'immediate', maxAttempts: 4 }),
          loja({ concurrency: 64, serviceMs: 10, callTimeoutMs: 400, breaker: false }),
          frete({ queueLimit: 400 }),
        ],
      },
      script: [
        { at: 2000, label: 'Frete fica lento', run: (sim) => sim.setParam('frete', 'serviceMs', 200) },
        { at: 5000, label: 'Causa resolvida', run: (sim) => sim.setParam('frete', 'serviceMs', 60) },
      ],
      watch: ['errorRate@checkout', 'amplification', 'throughput@checkout', 'errorRate@catalogo'],
      controls: [{ type: 'toggle', node: 'app', param: 'breaker', label: 'Circuit breaker' }],
      highlight: ['frete'],
    },
    {
      kind: 'desafio',
      title: 'Calibre o breaker',
      body: [
        'O frete está saudável, mas pisca: fica 150 ms fora a cada 4 s (deploys, trocas de conexão). O checkout já tem retry com backoff, que sozinho esconde essas piscadas. Só que alguém configurou o breaker com medo: abre com 2% de falhas e fica 10 s aberto. Cada piscada derruba o checkout por 10 segundos.',
        'Ajuste o limiar e o tempo aberto para que as piscadas não abram o circuito, ou que, se abrirem, ele volte logo. O breaker continua ligado: ele ainda precisa abrir quando o frete cair de verdade.',
      ],
      callout: {
        kind: 'dica',
        text: 'O limiar tem que ficar acima do ruído normal da dependência. Meça a taxa de erro dela num dia bom antes de escolher.',
      },
      scenario: {
        nodes: [
          catalogo(),
          checkout({ rps: 15, retry: 'backoff', maxAttempts: 3 }),
          loja({ callTimeoutMs: 300, breaker: true, breakerThreshold: 2, breakerMinCalls: 10, breakerOpenMs: 10_000 }),
          frete(),
        ],
      },
      script: blips,
      watch: ['errorRate@checkout', 'p95@checkout', 'errorRate@catalogo', 'throughput@checkout'],
      controls: [
        { type: 'slider', node: 'app', param: 'breakerThreshold', label: 'Limiar de falhas', min: 1, max: 90, step: 1, unit: '%' },
        { type: 'slider', node: 'app', param: 'breakerOpenMs', label: 'Tempo aberto', min: 500, max: 10_000, step: 500, unit: 'ms' },
      ],
      challenge: {
        goal: 'Com o frete piscando, mantenha os erros do checkout abaixo de 2% sem desligar o breaker.',
        conditions: [
          { label: 'erros (checkout) < 2%', test: (s) => errs(s, 'checkout') < 2 },
          { label: 'erros (catálogo) < 1%', test: (s) => errs(s, 'catalogo') < 1 },
        ],
        holdMs: 6000,
        solution: [{ node: 'app', param: 'breakerThreshold', value: 30 }],
        wrong: [[]],
      },
      highlight: ['app'],
    },
    {
      kind: 'tecnica',
      title: 'Falhar com elegância',
      body: [
        'Com o circuito aberto, o checkout falha rápido. Mas falhar é a única opção? Muitas vezes existe uma resposta **pior, mas útil**: um frete estimado por região, a última cotação guardada, "calcularemos na próxima etapa".',
        'Esse é o [[fallback]]. O frete está fora do ar. Ligue o fallback: os erros do checkout vão a zero e aparece a métrica **Respostas degradadas**, a fração do sucesso que veio do plano B.',
        'O custo é de produto, não de máquina: alguém precisa decidir que um frete estimado é aceitável. E o fallback esconde a falha do usuário **e** do seu alarme de erros. Se ninguém olhar as respostas degradadas, o frete pode ficar fora por dias sem ninguém notar.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Fallback que chama outro serviço remoto é só mais uma dependência. O plano B tem que ser local e barato, ou ele cai junto.',
      },
      scenario: { nodes: [catalogo(), checkout(), loja({ callTimeoutMs: 300, breaker: true, fallback: false }), frete({}, true)] },
      watch: ['errorRate@checkout', 'degradedRate', 'errorRate@catalogo', 'p95@checkout'],
      controls: [
        { type: 'toggle', node: 'app', param: 'fallback', label: 'Fallback' },
        { type: 'down', node: 'frete', label: 'Serviço de frete' },
      ],
      highlight: ['app'],
    },
    {
      kind: 'desafio',
      title: 'Black Friday com o frete instável',
      body: [
        'Dia de pico: 30 checkouts por segundo. Aos 2 s o frete trava e não volta. A loja está como no começo da lição: sem timeout na chamada, sem breaker, sem fallback.',
        'Combine as três defesas para que o catálogo fique de pé, o checkout não mostre erro e, de quebra, responda rápido. Teste cada uma sozinha antes: cada defesa resolve uma parte, e nenhuma resolve tudo.',
      ],
      callout: {
        kind: 'dica',
        text: 'O timeout protege as vagas, o breaker tira a espera e a carga, e o fallback troca o erro por uma resposta. Qual meta cada um atende?',
      },
      scenario: {
        nodes: [catalogo(), checkout({ rps: 30 }), loja({ callTimeoutMs: NO_TIMEOUT, breaker: false, fallback: false }), frete()],
      },
      script: [{ at: 2000, label: 'Frete trava', run: (sim) => sim.setParam('frete', 'serviceMs', 3000) }],
      watch: ['errorRate@catalogo', 'errorRate@checkout', 'p95@checkout', 'degradedRate'],
      controls: [
        { type: 'slider', node: 'app', param: 'callTimeoutMs', label: 'Timeout da chamada ao frete', min: 100, max: NO_TIMEOUT, step: 100, unit: 'ms' },
        { type: 'toggle', node: 'app', param: 'breaker', label: 'Circuit breaker' },
        { type: 'toggle', node: 'app', param: 'fallback', label: 'Fallback' },
      ],
      challenge: {
        goal: 'Com o frete travado, erros do catálogo e do checkout abaixo de 1% e p95 do checkout abaixo de 150 ms.',
        conditions: [
          // antes da trava o sistema saudável já cumpre as metas
          { label: 'depois da trava', test: (s) => s.t >= 3000 + 2000 },
          { label: 'erros (catálogo) < 1%', test: (s) => errs(s, 'catalogo') < 1 },
          { label: 'erros (checkout) < 1%', test: (s) => errs(s, 'checkout') < 1 },
          { label: 'p95 (checkout) < 150 ms', test: (s) => p95(s, 'checkout') < 150 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'app', param: 'callTimeoutMs', value: 300 },
          { node: 'app', param: 'breaker', value: true },
          { node: 'app', param: 'fallback', value: true },
        ],
        wrong: [
          [],
          [{ node: 'app', param: 'callTimeoutMs', value: 300 }],
          [
            { node: 'app', param: 'callTimeoutMs', value: 300 },
            { node: 'app', param: 'breaker', value: true },
          ],
          [
            { node: 'app', param: 'callTimeoutMs', value: 300 },
            { node: 'app', param: 'fallback', value: true },
          ],
          [
            { node: 'app', param: 'breaker', value: true },
            { node: 'app', param: 'fallback', value: true },
          ],
        ],
      },
      highlight: ['app'],
    },
  ],
  quiz: [
    {
      q: 'Só o checkout chama o serviço de frete, mas quando o frete fica lento o catálogo também cai. Por quê?',
      options: [
        'O catálogo usa o mesmo banco que o frete',
        'Os checkouts esperando o frete ocupam todas as vagas da loja, e o catálogo não tem onde rodar',
        'O load balancer manda o catálogo para o frete',
        'O frete devolve erros que o catálogo repete',
      ],
      answer: 1,
      why: 'Recursos compartilhados (threads, conexões, vagas) ficam presos esperando a dependência lenta. Quem divide esses recursos sofre junto, mesmo sem chamá-la.',
    },
    {
      q: 'Com timeout de 300 ms na chamada ao frete travado, o catálogo voltou. O que ainda está errado?',
      options: [
        'Nada, o timeout resolve tudo',
        'O catálogo ficou lento',
        'Cada checkout ainda espera 300 ms para falhar, e o frete continua recebendo toda a carga',
        'O frete passou a receber o dobro de chamadas',
      ],
      answer: 2,
      why: 'O timeout libera a vaga, mas não para de chamar. O breaker é que corta as chamadas e transforma a falha de 300 ms numa falha imediata.',
    },
    {
      q: 'O que um circuit breaker faz no estado meio aberto?',
      options: [
        'Recusa todas as chamadas',
        'Deixa passar algumas chamadas de teste: se derem certo ele fecha, se falharem ele abre de novo',
        'Manda metade das chamadas para outro servidor',
        'Reinicia a dependência',
      ],
      answer: 1,
      why: 'O meio aberto é o jeito de descobrir se a dependência voltou sem soltar todo o tráfego de uma vez em cima dela.',
    },
    {
      q: 'O breaker abre a cada piscada de 150 ms do frete e derruba o checkout por 10 s. Qual ajuste faz mais sentido?',
      options: [
        'Desligar o breaker',
        'Baixar o limiar para ele abrir ainda mais cedo',
        'Subir o limiar acima do ruído normal e encurtar o tempo aberto',
        'Aumentar o timeout para 10 s',
      ],
      answer: 2,
      why: 'Um breaker sensível demais vira a própria indisponibilidade. O limiar precisa ficar acima do erro normal da dependência, e o tempo aberto curto limita o estrago de um alarme falso.',
    },
    {
      q: 'Qual é o maior risco de um fallback que ninguém monitora?',
      options: [
        'Ele deixa o sistema mais lento',
        'Ele esconde a falha do usuário e do alarme, e a dependência pode ficar fora por muito tempo sem ninguém notar',
        'Ele gera retries extras',
        'Ele aumenta a carga no banco',
      ],
      answer: 1,
      why: 'Resposta degradada é sucesso para a métrica de erros. Sem acompanhar a taxa de respostas degradadas, o problema fica invisível.',
    },
  ],
};
