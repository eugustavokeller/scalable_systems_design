import { COL, db, server, spread, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/** App folgado: aqui o gargalo é sempre o banco. */
const APP: NodeParams = { concurrency: 64, serviceMs: 5 };
/** Cada banco aguenta ~160 leituras/s (escritas custam o dobro). */
const DB: NodeParams = { concurrency: 4, serviceMs: 25 };

/**
 * users → app → (leituras: r1..r3, escritas: primário). Cada réplica tem o seu atraso.
 * `app` leva o roteamento e a garantia de leitura; `windowMs` é a janela das métricas.
 */
function cluster(client: NodeParams, app: NodeParams, lags: number[], windowMs = 10_000): { nodes: NodeSpec[]; windowMs: number } {
  const ys = spread(lags.length, 150);
  const reps = lags.map((lagMs, i) =>
    db(`r${i + 1}`, { ...DB, replicaOf: 'primary', lagMs }, { label: `Réplica ${i + 1}`, x: COL.data, y: ys[i] }),
  );
  return {
    windowMs,
    nodes: [
      users('users', { target: 'app', ...client }),
      server('app', { ...APP, readFrom: reps.map((r) => r.id), writeTo: 'primary', ...app }, { label: 'App' }),
      db('primary', DB, { label: 'Primário', x: COL.cache }),
      ...reps,
    ],
  };
}

/** Passos 1 a 4: muitas sessões, poucas escritas por sessão, a página recarrega logo depois de salvar. */
const A: NodeParams = { rps: 250, writeRatio: 0.1, sessions: 200, zipf: 0.6, keys: 2000, followReadMs: 100 };
/** Passos 5 a 7: poucas sessões que releem as chaves quentes. */
const B: NodeParams = { rps: 150, writeRatio: 0.1, sessions: 4, zipf: 1.2, keys: 200, followReadMs: 0 };

const lagSliders = (max = 2000) =>
  [1, 2, 3].map((n) => ({
    type: 'slider' as const,
    node: `r${n}`,
    param: 'lagMs' as const,
    label: `Atraso da Réplica ${n}`,
    min: 0,
    max,
    step: 50,
    unit: ' ms',
  }));

const windowSlider = (max: number) => ({
  type: 'slider' as const,
  node: 'app',
  param: 'rywWindowMs' as const,
  label: 'Janela no primário',
  min: 0,
  max,
  step: 50,
  unit: ' ms',
});

const modeSelect = (all: boolean) => ({
  type: 'select' as const,
  node: 'app',
  param: 'rywMode' as const,
  label: 'Leitura depois de escrever',
  options: [
    { value: 'off', label: 'Sem garantia' },
    { value: 'primary-window', label: 'Primário por uma janela' },
    ...(all ? [{ value: 'caught-up', label: 'Réplica em dia' }] : []),
  ],
});

const routingSelect = {
  type: 'select' as const,
  node: 'app',
  param: 'readRouting' as const,
  label: 'Escolha da réplica',
  options: [
    { value: 'round-robin', label: 'Rodízio' },
    { value: 'sticky', label: 'Sessão fixa' },
  ],
};

export const lesson: Lesson = {
  slug: 'consistencia',
  chapter: 'dados',
  title: 'Consistência',
  summary: 'O que cada usuário enxerga depois de escrever e ao reler, e o que custa garantir isso.',
  minutes: 18,
  level: 'avançado',
  goals: [
    'Por que uma taxa global baixa de leituras velhas pode esconder um problema por usuário',
    'Garantir que o usuário veja a própria escrita: janela no primário ou réplica em dia, e o que cada uma custa',
    'Leituras monotônicas: por que a diferença entre réplicas faz o usuário voltar no tempo',
    'Sessão fixa: o que ela garante, o que não garante e o que acontece quando a réplica cai',
    'Combinar as garantias sem transformar o primário no banco de leitura',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Salvei e não apareceu',
      body: [
        'Na lição anterior você mediu o [[atraso de replicação]] e a fração de [[leitura velha]]. Essa fração é **global**: soma as leituras de todo mundo e não diz quem foi prejudicado.',
        'Pense em um usuário. Ele salva o perfil e a página recarrega logo em seguida, lendo o mesmo registro. É a leitura com mais chance de cair numa réplica que ainda não recebeu a escrita. Medida por [[sessão]], essa falha é a violação do [[read-your-writes]]: “Escrita própria sumida” é a fração das releituras em que o usuário não viu o que acabou de escrever.',
        'Aqui são 200 usuários, 10% de escritas, réplicas 300 ms atrasadas e a página recarrega **100 ms** depois de salvar. Só em torno de 10% das leituras do sistema são velhas (a taxa oscila, de 4% a 20%), mas **mais de 90%** das releituras logo após salvar vêm sem a escrita. Cada recarga é tráfego de verdade: a carga no banco passa de 250 para cerca de 275 pedidos/s.',
        'Mexa nos controles. Com a recarga a partir de 250 ms, ou com o atraso de 100 ms ou menos, o problema some (abaixo de 1%): a leitura só falha se chegar **antes** de a réplica alcançar. Fazer nada é a opção mais barata e, num contador de visitas, basta; aqui o usuário vê o próprio dado sumir.',
      ],
      callout: { kind: 'alerta', text: 'Uma taxa global baixa não prova que o usuário está bem: quem salva e relê é uma fatia pequena do tráfego, justamente a mais exposta. As taxas usam janela de 10 s; depois de mexer num controle, espere ou use o botão de avançar 10 s.' },
      scenario: cluster(A, { readRouting: 'round-robin', rywMode: 'off', rywWindowMs: 0 }, [300, 300, 300]),
      watch: ['rywRate', 'staleRate', 'p95'],
      controls: [
        { type: 'slider', node: 'users', param: 'followReadMs', label: 'Recarrega a página após', min: 50, max: 600, step: 50, unit: ' ms' },
        ...lagSliders(),
      ],
      warmupMs: 10_000,
      speed: 1.5,
      highlight: ['r1', 'r2', 'r3'],
    },
    {
      kind: 'solucao',
      title: 'Ler do primário depois de escrever',
      body: [
        'A saída citada na lição anterior: depois que o usuário escreve, as leituras **dele** vão ao [[primário]], que nunca está atrasado em relação a si mesmo. O período em que isso vale é a [[janela de leitura no primário]]. Escolha “Primário por uma janela” e aumente a janela.',
        'Veja onde o efeito começa. Com a janela até 100 ms, quase nada muda (mais de 90% de escrita sumida): a recarga chega cerca de 150 ms depois da escrita, já fora dela. A partir de 200 ms, “Escrita própria sumida” fica perto de 0%. Repare que 200 ms é menos que o atraso de 300 ms: a janela só precisa cobrir o tempo **até o usuário reler**, não o atraso inteiro.',
        'O custo está no primário, que já carrega todas as escritas. “Leituras no primário” sobe de cerca de 12% (janela de 200 ms) para 20% (1 s), 30% (2 s) e 50% (5 s). O p95 quase não se mexe no começo (de 100 a 140 ms até 1 s). Perto da saturação ele oscila muito de uma execução para outra: com 3 s passa de 200 ms em boa parte do tempo e, com 5 s, fica acima de 650 ms, com erros que variam de poucos pontos percentuais a mais de 10%. É o primário saturando. Além disso, a leitura da sessão passa a depender de o primário estar no ar.',
      ],
      callout: { kind: 'alerta', text: 'Você precisa prever quando o usuário relê. Janela curta demais não protege; longa demais gasta o primário. O p95 só avisa quando o estrago já é grande: acompanhe “Leituras no primário”.' },
      scenario: cluster(A, { readRouting: 'round-robin', rywMode: 'off', rywWindowMs: 0 }, [300, 300, 300]),
      watch: ['rywRate', 'primaryReadRate', 'p95', 'errorRate'],
      controls: [modeSelect(false), windowSlider(5000)],
      warmupMs: 10_000,
      speed: 1.5,
      highlight: ['app', 'primary'],
    },
    {
      kind: 'desafio',
      title: 'A janela certa',
      body: [
        'Agora a página recarrega **400 ms** depois de salvar (valor fixo neste passo) e as réplicas atrasam 1 s. A janela está em 0. Sua tarefa: achar uma janela que cubra a releitura sem entupir o primário.',
        'Dimensione pela releitura, não pelo atraso: a janela precisa cobrir o tempo até o usuário reler, mais uma folga para a rede (a recarga não chega exatamente no instante do controle). Aumente a janela aos poucos e vigie as duas métricas: “Escrita própria sumida” cai de vez num ponto, e depois dele cada milissegundo a mais só aumenta “Leituras no primário”.',
      ],
      callout: { kind: 'dica', text: 'Comece pelo tempo até a releitura e some uma folga. Empurrar o slider até o fim não resolve: o primário satura, o p95 dispara e aparecem erros.' },
      scenario: cluster({ ...A, followReadMs: 400 }, { readRouting: 'round-robin', rywMode: 'primary-window', rywWindowMs: 0 }, [1000, 1000, 1000]),
      watch: ['rywRate', 'primaryReadRate', 'p95'],
      controls: [windowSlider(5000)],
      warmupMs: 10_000,
      speed: 1.5,
      challenge: {
        goal: 'Escrita própria sumida abaixo de 2%, com menos de 25% das leituras no primário e p95 abaixo de 200 ms.',
        conditions: [
          { label: 'escrita própria sumida < 2%', test: (s) => s.rywRate != null && s.rywRate < 0.02 },
          { label: 'leituras no primário < 25%', test: (s) => s.primaryReadRate != null && s.primaryReadRate < 0.25 },
          { label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 },
        ],
        holdMs: 4000,
        solution: [{ node: 'app', param: 'rywWindowMs', value: 600 }],
        wrong: [[], [{ node: 'app', param: 'rywWindowMs', value: 300 }], [{ node: 'app', param: 'rywWindowMs', value: 5000 }]],
      },
      highlight: ['app', 'primary'],
    },
    {
      kind: 'tecnica',
      title: 'Ler de quem já alcançou',
      body: [
        'A janela aposta em quando o usuário volta. Aqui ela está em 300 ms e o atraso é de 1 s. Ative “Primário por uma janela”: com a recarga em 100 ms funciona. Agora suba a recarga para 400 ms: a escrita sumida volta (acima de 85%), porque a releitura caiu entre o fim da janela e o fim do atraso.',
        'A alternativa é perguntar à réplica. O app guarda, por sessão, um [[token de versão]] (a versão da última escrita dela) e conhece a [[posição de replicação]] de cada réplica. No modo “Réplica em dia”, ele escolhe uma réplica viva cuja posição já passou do token e só usa o primário se nenhuma passou. Não depende de prever o usuário: mude a recarga em qualquer valor e a escrita sumida fica em 0%.',
        'O custo: com a recarga rápida a janela estreita é mais barata (cerca de 13% das leituras no primário, contra 21% da réplica em dia). E a réplica em dia cresce com o atraso: cerca de 13% com 300 ms, 30% com 2 s e perto de 45% com 4 s, quando o p95 também sobe muito e podem aparecer erros. Ela ainda exige token por sessão e posições conhecidas; nesta simulação o app as conhece de graça, na vida real as descobre com atraso.',
      ],
      callout: { kind: 'alerta', text: 'O token cobre só a última escrita da sessão, não o que ela já leu. Por isso “Réplica em dia” não garante leituras monotônicas: com atrasos grandes aparecem voltas no tempo. É o assunto do próximo passo.' },
      scenario: cluster(A, { readRouting: 'round-robin', rywMode: 'off', rywWindowMs: 300 }, [1000, 1000, 1000]),
      watch: ['rywRate', 'primaryReadRate', 'monotonicRate', 'p95'],
      controls: [
        modeSelect(true),
        { type: 'slider', node: 'users', param: 'followReadMs', label: 'Recarrega a página após', min: 50, max: 1500, step: 50, unit: ' ms' },
        ...lagSliders(4000),
      ],
      warmupMs: 10_000,
      speed: 1.5,
      highlight: ['app', 'r1', 'r2', 'r3'],
    },
    {
      kind: 'problema',
      title: 'Voltando no tempo',
      body: [
        'Cada réplica tem o seu atraso. Com leituras em rodízio, o usuário lê uma chave numa réplica adiantada e, na leitura seguinte, cai numa mais atrasada e vê um valor **mais antigo** do que já tinha visto: o comentário aparece e some. É violar as [[leituras monotônicas]]. Aqui, 4 usuários releem chaves quentes, com réplicas de 100, 400 e 800 ms: “Voltas no tempo” fica em torno de 12% das releituras (de 9% a 16%, conforme o instante).',
        'A causa não é o atraso, e sim a **diferença** entre as réplicas. Iguale os três atrasos (800 ms em todas): as voltas no tempo vão a 0%, mesmo com dezenas de pontos percentuais de leituras velhas (a taxa oscila bastante). Com atrasos iguais, a posição de cada réplica só avança, então quem lê em sequência nunca recua.',
        'Não fazer nada continua barato, mas agora o preço é um defeito que o usuário vê.',
      ],
      callout: { kind: 'ideia', text: 'Leitura velha e voltar no tempo são problemas diferentes: com atrasos iguais, muitas leituras ficam velhas e ninguém volta no tempo. Depois de mexer nos atrasos, espere a janela de 10 s renovar.' },
      scenario: cluster(B, { readRouting: 'round-robin', rywMode: 'off' }, [100, 400, 800]),
      watch: ['monotonicRate', 'staleRate'],
      controls: lagSliders(),
      warmupMs: 10_000,
      speed: 1.5,
      highlight: ['r1', 'r2', 'r3'],
    },
    {
      kind: 'solucao',
      title: 'Uma réplica por sessão',
      body: [
        'Se o problema é pular entre réplicas de posições diferentes, pare de pular: com a [[sessão fixa]], cada usuário lê sempre da mesma réplica, cuja posição só avança. Escolha “Sessão fixa”: as voltas no tempo caem de cerca de 12% para **0%**, mesmo com os atrasos diferentes.',
        'O primeiro custo é a carga desigual. Com 4 usuários e 3 réplicas, a Réplica 1 atende 2 deles e leva em média cerca de 67 pedidos/s; as outras, cerca de 34. Em rodízio eram cerca de 45 para cada uma. Os valores oscilam de um instante para outro, mas a Réplica 1 fica quase sempre com o dobro. Com poucos usuários pesados, quem calhou na mesma réplica paga junto.',
        'O segundo é o que ela **não** faz: “Escrita própria sumida” continua na casa de 10% (de 7% a 17%; a oscilação vem de em qual réplica cada usuário calhou, não de uma garantia). Fixar a réplica não faz a escrita chegar mais cedo a ela.',
      ],
      callout: { kind: 'alerta', text: 'Sessão fixa troca um problema por outro: monotonia em troca de carga desigual e de depender de uma réplica específica. O próximo passo mostra o que acontece quando ela cai.' },
      scenario: cluster(B, { readRouting: 'round-robin', rywMode: 'off' }, [100, 400, 800]),
      watch: ['monotonicRate', 'rywRate', 'p95'],
      controls: [routingSelect],
      warmupMs: 10_000,
      speed: 1.5,
      highlight: ['app', 'r1', 'r2', 'r3'],
    },
    {
      kind: 'experimento',
      title: 'Quando a réplica da sessão cai',
      body: [
        'Com sessão fixa, cada usuário depende de uma réplica. Derrube a **Réplica 2** (600 ms de atraso): só o usuário dela migra, para a próxima viva, a Réplica 3, que está 1,5 s atrasada. A leitura não para, mas há um sopro de erro no instante da queda (de 0% a cerca de 4%, por um ou dois segundos: são as requisições que estavam em voo) e aparecem os dois custos.',
        'Primeiro, a carga: a Réplica 3 passa de cerca de 34 para cerca de 67 pedidos/s, o dobro. Segundo, a volta no tempo: o usuário que migrou cai numa réplica bem mais atrasada, e as voltas no tempo dão um pico que dura um ou dois segundos e some. O tamanho do pico depende do instante da queda: em testes variou de 0% a cerca de 10%, com mediana perto de 5%. Ele só existe porque a vizinha é mais velha: derrube a Réplica 3 (vizinha: Réplica 1, só 100 ms de atraso) e ele não aparece.',
        'Observe também quem herda. Derrubar a Réplica 1, que tinha 2 usuários, manda a Réplica 2 de cerca de 34 para cerca de 100 pedidos/s. Esta janela de métricas é de 1 s, para o pico aparecer; janelas maiores o diluem na média.',
      ],
      callout: { kind: 'dica', text: 'Planeje o N−1 pela vizinha, não pela média: quem herda as sessões da réplica mais carregada leva a pior parte, e a ordem das réplicas decide quem herda.' },
      scenario: cluster(B, { readRouting: 'sticky', rywMode: 'off' }, [100, 600, 1500], 1000),
      watch: ['monotonicRate', 'errorRate', 'p95'],
      controls: [
        { type: 'down', node: 'r1', label: 'Réplica 1' },
        { type: 'down', node: 'r2', label: 'Réplica 2' },
        { type: 'down', node: 'r3', label: 'Réplica 3' },
      ],
      warmupMs: 10_000,
      highlight: ['r1', 'r2', 'r3'],
    },
    {
      kind: 'desafio',
      title: 'Sessão consistente e barata',
      body: [
        'Agora junte as duas garantias. São 30 usuários que escrevem com frequência (6% dos pedidos) e releem as mesmas chaves quentes, recarga em 100 ms e réplicas de 100, 600 e 1500 ms. Há três modos de leitura e dois roteamentos; o modo “primário” usa uma janela de 1,5 s, igual ao maior atraso, para ser justo com ele.',
        'Teste as combinações. Cada uma estoura uma meta diferente: uma deixa o usuário voltar no tempo, outra entope o primário. Pense no que cada técnica custou e no que ela não garante.',
      ],
      callout: { kind: 'ideia', text: 'Mesmo com a combinação certa sobra um resíduo de voltas no tempo (em testes ficou entre 1% e 4%, com mediana perto de 2%, contra 10% a 17% com o rodízio): se a réplica fixa não está em dia, a leitura vai para outra mais adiantada, e o retorno à fixa pode ler algo mais antigo. O token guarda só a última escrita; fechar a lacuna exige um token causal, que leva também o que a sessão já leu e tem custo próprio.' },
      scenario: cluster(
        { rps: 120, writeRatio: 0.06, sessions: 30, zipf: 1.8, keys: 200, followReadMs: 100 },
        { readRouting: 'round-robin', rywMode: 'off', rywWindowMs: 1500 },
        [100, 600, 1500],
      ),
      watch: ['rywRate', 'monotonicRate', 'primaryReadRate', 'p95'],
      controls: [modeSelect(true), routingSelect],
      warmupMs: 10_000,
      speed: 1.5,
      challenge: {
        goal: 'Escrita própria sumida abaixo de 2%, voltas no tempo abaixo de 5% e menos de 15% das leituras no primário.',
        conditions: [
          { label: 'escrita própria sumida < 2%', test: (s) => s.rywRate != null && s.rywRate < 0.02 },
          { label: 'voltas no tempo < 5%', test: (s) => s.monotonicRate != null && s.monotonicRate < 0.05 },
          { label: 'leituras no primário < 15%', test: (s) => s.primaryReadRate != null && s.primaryReadRate < 0.15 },
        ],
        holdMs: 4000,
        solution: [
          { node: 'app', param: 'rywMode', value: 'caught-up' },
          { node: 'app', param: 'readRouting', value: 'sticky' },
        ],
        wrong: [
          [],
          [{ node: 'app', param: 'readRouting', value: 'sticky' }],
          [{ node: 'app', param: 'rywMode', value: 'caught-up' }],
          [{ node: 'app', param: 'rywMode', value: 'primary-window' }],
          [
            { node: 'app', param: 'rywMode', value: 'primary-window' },
            { node: 'app', param: 'readRouting', value: 'sticky' },
          ],
        ],
      },
      highlight: ['app', 'primary'],
    },
  ],
  quiz: [
    {
      q: 'Só 10% das leituras do sistema são velhas, mas quase todos os usuários que salvam e recarregam veem o dado antigo. Por quê?',
      options: [
        'O primário perdeu parte das escritas durante a replicação para as réplicas de leitura',
        'O cache do navegador guarda a página antiga e ignora a resposta nova do servidor depois da escrita',
        'A taxa é global: quem relê logo após salvar é uma fatia pequena do tráfego',
        'As réplicas estão sem atraso, mas o balanceador manda o usuário ao servidor errado',
      ],
      answer: 2,
      why: 'A leitura velha mede todo mundo junto. O read-your-writes é por sessão e se concentra nas leituras que vêm logo depois de uma escrita, justamente as mais expostas ao atraso.',
    },
    {
      q: 'A janela no primário é de 300 ms, as réplicas atrasam 1 s e o usuário recarrega a página 400 ms depois de salvar. O que acontece?',
      options: [
        'A releitura cai depois da janela e antes de a réplica alcançar, e a escrita some',
        'A janela cobre a releitura porque 300 ms é menor que o atraso, então a escrita aparece',
        'O primário bloqueia todas as leituras durante a janela e a página recarrega com erro',
        'A réplica adianta a aplicação da escrita quando o primário recebe a leitura da sessão',
      ],
      answer: 0,
      why: 'A janela precisa cobrir o momento em que o usuário relê, e você não controla isso. Fora dela a leitura volta a uma réplica que ainda não recebeu a escrita, e o atraso (maior que a janela) não ajuda em nada.',
    },
    {
      q: 'Por que “réplica em dia” sozinha não garante leituras monotônicas?',
      options: [
        'Porque ela ignora o atraso e manda a leitura a uma réplica escolhida ao acaso',
        'Porque só funciona com uma réplica e perde a garantia quando há mais de uma',
        'Porque a posição exige replicação síncrona entre o primário e todas as réplicas',
        'Porque o token guarda só a última escrita da sessão, não o que ela já leu',
      ],
      answer: 3,
      why: 'Estar em dia com a última escrita não significa estar à frente da última leitura. Garantir monotonia exige sessão fixa ou um token causal.',
    },
    {
      q: 'As três réplicas têm o mesmo atraso fixo e as leituras são em rodízio. O que esperar das voltas no tempo?',
      options: [
        'Muitas, porque o rodízio troca de réplica a cada leitura e a nova pode estar mais velha',
        'Nenhuma, porque a posição de qualquer réplica só avança com o tempo',
        'Tantas quanto as leituras velhas, já que toda leitura velha é uma volta no tempo',
        'Proporcionais ao atraso: quanto maior o atraso, mais voltas no tempo',
      ],
      answer: 1,
      why: 'Voltar no tempo vem da diferença de posição entre réplicas, não do atraso em si. Com atrasos iguais, ler em sequência nunca recua, mesmo que muitas leituras sejam velhas.',
    },
    {
      q: 'Qual é o custo da sessão fixa quando uma réplica cai?',
      options: [
        'Todas as sessões ficam sem leitura até que a réplica volte ao ar e seja reatribuída',
        'O app passa a mandar toda leitura ao primário até que a réplica volte a responder',
        'As sessões migram para a vizinha, que herda a carga e pode gerar voltas no tempo',
        'A sessão fixa passa a garantir read-your-writes, porque o app reconstrói o estado',
      ],
      answer: 2,
      why: 'Só as sessões da réplica morta migram. A vizinha leva a carga extra e, se tiver atraso bem maior, o usuário que migrou volta no tempo por um instante.',
    },
  ],
};
