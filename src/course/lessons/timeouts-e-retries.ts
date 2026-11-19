import { server, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';

const RETRY = [
  { value: 'none', label: 'Sem retry' },
  { value: 'immediate', label: 'Retry imediato' },
  { value: 'backoff', label: 'Backoff exponencial + jitter' },
];

/** Quedas curtas e repetidas: 300 ms fora do ar a cada 3 s. */
const flaps: ScriptEvent[] = Array.from({ length: 20 }, (_, i): ScriptEvent[] => [
  { at: 1500 + i * 3000, label: 'Servidor cai', run: (sim) => sim.setDown('a', true) },
  { at: 1800 + i * 3000, label: 'Servidor volta', run: (sim) => sim.setDown('a', false) },
]).flat();

/** O soluço da falha metaestável: 3 s de lentidão e depois tudo normal. */
const hiccup: ScriptEvent[] = [
  { at: 2000, label: 'Soluço: serviço fica lento', run: (sim) => sim.setParam('a', 'serviceMs', 150) },
  { at: 5000, label: 'Causa resolvida', run: (sim) => sim.setParam('a', 'serviceMs', 40) },
];

/**
 * Instante absoluto de simulação em que `hiccup` resolve a causa: aquecimento padrão do player + 5 s do script.
 * O 3000 é o `warmupMs = 3000` de `src/components/useSimulation.ts` (o player não o exporta); se ele mudar,
 * este valor e o `?? 3000` de `playerSolves` em `lessons.test.ts` mudam junto (os testes de desafio quebram se divergirem).
 */
const HICCUP_END_MS = 3000 + 5000;

const stormClient = (retry: 'none' | 'immediate' | 'backoff') =>
  users('users', { target: 'a', rps: 75, retry, maxAttempts: 4, timeoutMs: 500 });

export const lesson: Lesson = {
  slug: 'timeouts-e-retries',
  chapter: 'confiabilidade',
  title: 'Timeouts e retries',
  summary: 'Desistir na hora certa, tentar de novo sem piorar as coisas e por que um sistema pode continuar caído depois que a causa sumiu.',
  minutes: 16,
  level: 'avançado',
  goals: [
    'Por que toda chamada remota precisa de timeout',
    'Retries escondem falhas passageiras, mas multiplicam a carga',
    'Backoff exponencial com jitter',
    'Falha metaestável e como sair dela com filas curtas',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Esperar para sempre',
      body: [
        'O serviço de frete travou: cada resposta passou a levar uns 8 segundos. O cliente usa um [[timeout]] de 60 s (muitas bibliotecas HTTP vêm sem nenhum), então nenhum pedido falha: eles só ficam esperando. O painel mostra **0% de erros**, a vazão útil vai a quase zero e o p95 sobe sem parar.',
        'Num sistema real, cada pedido esperando segura uma thread, uma conexão e memória do lado de quem chama. Sem timeout, uma dependência lenta esgota os recursos de quem depende dela, e a lentidão se espalha para cima.',
        'Coloque um timeout de 1 s: os pedidos passam a falhar rápido, e quem chama pode liberar recursos, mostrar um fallback ou tentar depois.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Lento é pior que fora do ar: uma falha rápida é visível e libera recursos; uma espera infinita prende tudo e não dispara alarme de erro.',
      },
      scenario: {
        nodes: [
          users('users', { target: 'a', rps: 10, timeoutMs: 60_000 }),
          server('a', { queueLimit: 400 }, { label: 'Serviço de frete' }),
        ],
      },
      script: [
        { at: 1000, label: 'Serviço trava', run: (sim) => sim.setParam('a', 'serviceMs', 8000) },
        { at: 30_000, label: 'Serviço volta', run: (sim) => sim.setParam('a', 'serviceMs', 40) },
      ],
      watch: ['p95', 'errorRate', 'throughput'],
      controls: [
        { type: 'slider', node: 'users', param: 'timeoutMs', label: 'Timeout do cliente', min: 500, max: 60_000, step: 500, unit: 'ms' },
      ],
      highlight: ['a'],
    },
    {
      kind: 'experimento',
      title: 'Retry esconde a falha passageira',
      body: [
        'O servidor cai por 300 ms a cada 3 segundos (um deploy, uma troca de conexão, um nó reiniciando). Sem retry, todo pedido que pega essa janela vira erro para o usuário.',
        'Ligue o [[retry]]. O retry imediato tenta de novo em poucos milissegundos, ainda dentro da queda, e gasta as tentativas à toa. Com **backoff**, a segunda tentativa espera ~100 ms e a terceira ~200 ms: tempo suficiente para o servidor voltar.',
      ],
      callout: { kind: 'dica', text: 'Só repita operações que podem ser repetidas com segurança: leituras, ou escritas com [[idempotência]].' },
      scenario: {
        nodes: [users('users', { target: 'a', rps: 60, timeoutMs: 1000 }), server('a')],
      },
      script: flaps,
      watch: ['errorRate', 'amplification', 'p95'],
      controls: [
        { type: 'select', node: 'users', param: 'retry', label: 'Política de retry', options: RETRY },
        { type: 'down', node: 'a', label: 'Servidor' },
      ],
      highlight: ['a'],
    },
    {
      kind: 'problema',
      title: 'Tempestade de retries',
      body: [
        'Agora o servidor está perto do limite (95 pedidos/s para ~100 de capacidade) e o timeout é curto, 300 ms. Picos naturais fazem alguns pedidos estourarem o tempo, e cada um é repetido na hora, até 4 vezes.',
        'Cada retry é carga **extra** num servidor que já estava sem folga, o que faz mais pedidos estourarem, o que gera mais retries. Acompanhe **Tentativas / req.**: é a [[amplificação]]. Troque para **sem retry**: os mesmos picos custam alguns por cento de erro e o sistema se recupera. Com retry imediato, viram colapso total.',
        'Pior: o pedido que estourou o timeout continua na fila do servidor. Ele será processado para ninguém, roubando o lugar de um pedido que ainda tinha chance.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Com N camadas fazendo 3 tentativas cada, uma falha no fundo vira até 3ᴺ chamadas. Faça retry em uma camada só.',
      },
      scenario: {
        nodes: [users('users', { target: 'a', rps: 95, timeoutMs: 300, retry: 'immediate', maxAttempts: 4 }), server('a')],
      },
      watch: ['amplification', 'errorRate', 'throughput', 'p95'],
      controls: [
        { type: 'select', node: 'users', param: 'retry', label: 'Política de retry', options: RETRY },
        { type: 'slider', node: 'users', param: 'maxAttempts', label: 'Tentativas máximas', min: 1, max: 6, step: 1 },
        { type: 'slider', node: 'users', param: 'rps', label: 'Pedidos por segundo', min: 40, max: 120, step: 5, unit: '/s' },
      ],
      highlight: ['users'],
    },
    {
      kind: 'tecnica',
      title: 'Backoff exponencial com jitter',
      body: [
        'O [[backoff exponencial]] dobra a espera a cada tentativa: 100 ms, 200 ms, 400 ms… Isso dá tempo para a causa passar e reduz a pressão justamente quando o sistema está mal.',
        'O [[jitter]] sorteia a espera (aqui, entre 50% e 150% do valor). Sem ele, mil clientes que falharam juntos voltam **juntos**, e cada onda de retries é um novo pico. Com jitter, as tentativas se espalham no tempo.',
        'Aqui o servidor fica fora por meio segundo a cada 8 s. Compare as três políticas: o imediato queima as 5 tentativas em poucos milissegundos, ainda dentro da queda; o backoff espalha as tentativas por mais de um segundo e praticamente zera os erros.',
      ],
      callout: {
        kind: 'ideia',
        text: 'Em produção, some um orçamento de retries (ex.: no máximo 10% de chamadas extras) e honre o cabeçalho Retry-After quando o servidor mandar.',
      },
      scenario: {
        nodes: [users('users', { target: 'a', rps: 60, timeoutMs: 1000, retry: 'immediate', maxAttempts: 5 }), server('a')],
      },
      script: Array.from({ length: 8 }, (_, i): ScriptEvent[] => [
        { at: 2000 + i * 8000, label: 'Servidor cai', run: (sim) => sim.setDown('a', true) },
        { at: 2500 + i * 8000, label: 'Servidor volta', run: (sim) => sim.setDown('a', false) },
      ]).flat(),
      watch: ['errorRate', 'amplification', 'p95'],
      controls: [
        { type: 'select', node: 'users', param: 'retry', label: 'Política de retry', options: RETRY },
        { type: 'slider', node: 'users', param: 'maxAttempts', label: 'Tentativas máximas', min: 1, max: 6, step: 1 },
      ],
    },
    {
      kind: 'problema',
      title: 'Falha metaestável',
      body: [
        'Sistema saudável: 75 pedidos/s, capacidade ~100, timeout de 500 ms, retry imediato e uma fila de 64 lugares no servidor. Então, por 3 segundos, o serviço fica lento (uma pausa de GC, um vizinho barulhento). Depois volta ao normal.',
        'Só que o sistema **não volta**. Durante o soluço a fila encheu; esperar 64 pedidos leva mais que o timeout, então quase tudo na fila já foi abandonado pelo cliente e retentado. O servidor trabalha a 100% em pedidos mortos, os vivos estouram o tempo e geram mais retries. A causa sumiu; o colapso se sustenta sozinho.',
        'Isso é uma [[falha metaestável]]: o sistema tem dois estados estáveis com a mesma carga, e um gatilho passageiro o empurra para o ruim.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Reiniciar ou escalar às vezes “resolve” porque esvazia as filas, não porque corrigiu a causa. O ciclo volta no próximo soluço.',
      },
      scenario: { nodes: [stormClient('immediate'), server('a', { queueLimit: 64 })] },
      script: hiccup,
      watch: ['errorRate', 'throughput', 'amplification', 'p95'],
      highlight: ['a'],
    },
    {
      kind: 'desafio',
      title: 'Tire o sistema do buraco',
      body: [
        'Mesmo cenário, mesmo soluço. Ajuste o sistema para que ele **se recupere sozinho** depois que a causa passar.',
        'Duas alavancas atacam o ciclo. A primeira é parar de alimentá-lo: menos tentativas, espaçadas com backoff e jitter. A segunda é [[descarte de carga]]: uma fila curta recusa na hora o que não teria chance de terminar a tempo, em vez de aceitar e processar para ninguém.',
        'Teste cada alavanca sozinha. Aqui, só o backoff não basta: com 64 lugares na fila, quase todo pedido ainda espera mais que o timeout, e o colapso continua. A fila curta é o que quebra o ciclo; o backoff reduz o desperdício enquanto ele se desfaz.',
      ],
      callout: {
        kind: 'dica',
        text: 'Uma fila só é útil se esperar nela cabe no timeout: fila máxima × tempo por pedido ÷ concorrência < timeout.',
      },
      scenario: { nodes: [stormClient('immediate'), server('a', { queueLimit: 64 })] },
      script: hiccup,
      watch: ['errorRate', 'throughput', 'amplification', 'p95'],
      controls: [
        { type: 'select', node: 'users', param: 'retry', label: 'Política de retry', options: RETRY },
        { type: 'slider', node: 'a', param: 'queueLimit', label: 'Fila do servidor', min: 0, max: 128, step: 2 },
        { type: 'slider', node: 'users', param: 'maxAttempts', label: 'Tentativas máximas', min: 1, max: 6, step: 1 },
      ],
      challenge: {
        goal: 'Depois do soluço, a taxa de erros tem que voltar para menos de 2% e as tentativas por requisição para menos de 1,2×.',
        conditions: [
          // Antes do soluço o sistema saudável já cumpre as metas; só vale a recuperação depois dele.
          { label: 'depois da causa resolvida', test: (s) => s.t >= HICCUP_END_MS },
          { label: 'erros < 2%', test: (s) => s.errorRate < 2 },
          { label: 'tentativas < 1,2×', test: (s) => s.amplification < 1.2 },
          { label: 'vazão útil > 60/s', test: (s) => s.throughput > 60 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'users', param: 'retry', value: 'backoff' },
          { node: 'a', param: 'queueLimit', value: 8 },
        ],
      },
      highlight: ['a'],
    },
  ],
  quiz: [
    {
      q: 'Uma dependência ficou lenta e o painel mostra 0% de erros, mas os usuários reclamam. O que provavelmente falta?',
      options: ['Mais retries', 'Um timeout nas chamadas para essa dependência', 'Um cache maior', 'Mais réplicas do banco'],
      answer: 1,
      why: 'Sem timeout, os pedidos só esperam: não viram erro, mas seguram recursos e degradam tudo acima. O timeout transforma lentidão em falha visível e tratável.',
    },
    {
      q: 'Três camadas (gateway, API, serviço) fazem até 3 tentativas cada. O banco no fundo falha. Quantas chamadas ao banco um único pedido pode gerar?',
      options: ['3', '9', '27', '6'],
      answer: 2,
      why: 'As tentativas se multiplicam por camada: 3 × 3 × 3 = 27. Por isso se faz retry em um só lugar e com orçamento limitado.',
    },
    {
      q: 'Para que serve o jitter no backoff?',
      options: [
        'Para deixar as tentativas mais rápidas',
        'Para espalhar no tempo as tentativas de clientes que falharam juntos, evitando ondas sincronizadas',
        'Para garantir que a tentativa vá a outro servidor',
        'Para reduzir o número máximo de tentativas',
      ],
      answer: 1,
      why: 'Sem aleatoriedade, clientes que falharam no mesmo instante voltam no mesmo instante, criando picos periódicos. O jitter dessincroniza.',
    },
    {
      q: 'Depois de um soluço de 3 s, o sistema continua com 90% de erros mesmo com a causa resolvida. Qual mudança mais ajuda a recuperar?',
      options: [
        'Aumentar a fila do servidor para caber mais pedidos',
        'Aumentar o número de tentativas',
        'Encurtar a fila (descartar carga) e usar backoff com jitter',
        'Aumentar o timeout para 1 minuto em todos os clientes',
      ],
      answer: 2,
      why: 'O colapso se sustenta com trabalho morto na fila e retries extras. Fila curta recusa cedo o que não terminaria a tempo e o backoff tira pressão, e o sistema volta ao estado bom.',
    },
  ],
};
