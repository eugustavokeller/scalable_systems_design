/**
 * Tipos do motor de simulação.
 *
 * Diferente do site original (que tinha métricas fixas por passo), aqui cada
 * número é CALCULADO por uma simulação de eventos discretos. O autor da lição
 * descreve a topologia e os parâmetros; o resto emerge.
 */

export type NodeKind =
  | 'client'
  | 'lb'
  | 'server'
  | 'cache'
  | 'db'
  | 'queue'
  | 'worker'
  | 'limiter';

export type ReqKind = 'read' | 'write' | 'heavy';

/** `failover`: sempre o primeiro alvo saudável da lista (ativo-passivo). */
export type LbStrategy = 'round-robin' | 'least-conn' | 'random' | 'p2c' | 'failover';
export type RetryPolicy = 'none' | 'immediate' | 'backoff';
/** Como o app escolhe a réplica de leitura. `sticky` = réplica fixa por sessão. */
export type ReadRouting = 'round-robin' | 'sticky';
/** Garantia read-your-writes: `primary-window` lê do primário por um tempo; `caught-up` lê de réplica já em dia. */
export type RywMode = 'off' | 'primary-window' | 'caught-up';
/** Como um roteador de shards escolhe o dono da chave. */
export type ShardStrategy = 'hash-mod' | 'consistent' | 'range';
/** Estado do circuit breaker de um `server` na chamada ao próximo salto. */
export type BreakerState = 'closed' | 'open' | 'half-open';

/** Todos os parâmetros possíveis. Cada tipo de nó usa um subconjunto. */
export interface NodeParams {
  // --- client ---
  /** Requisições lógicas por segundo geradas por este cliente. */
  rps?: number;
  /** Idas e voltas para abrir uma conexão nova antes do pedido (TCP = 1, TLS 1.2 = +2, TLS 1.3 = +1). Ausente = conexão já aberta. */
  newConnRtts?: number;
  /** Consulta DNS paga em cada conexão nova (ms). */
  dnsMs?: number;
  /** Reaproveita conexões abertas (HTTP keep-alive): só `1 − reuseRatio` dos pedidos abrem conexão nova. */
  keepAlive?: boolean;
  /** Fração dos pedidos que reaproveitam conexão com keep-alive (padrão 0,9). */
  reuseRatio?: number;
  /** Dia comprimido: a taxa oscila entre `rps` (madrugada) e `rpsPeak` (pico do dia) num ciclo de `dayMs`. */
  rpsPeak?: number;
  dayMs?: number;
  /** Fração de escritas (0..1). */
  writeRatio?: number;
  /** Fração de requisições pesadas (0..1). */
  heavyRatio?: number;
  /** Tamanho do espaço de chaves (para cache / réplicas). */
  keys?: number;
  /** Expoente de Zipf: quanto maior, mais concentrado o acesso. */
  zipf?: number;
  timeoutMs?: number;
  retry?: RetryPolicy;
  maxAttempts?: number;
  /** Latência de rede (ida) entre o cliente e o primeiro salto. */
  netMs?: number;
  /** Nós internos: latência de rede (ida) para o próximo salto (padrão 1 ms, mesma região). Ex.: borda → origem em outro continente. */
  linkMs?: number;
  /**
   * Usuários simulados por trás do cliente (ids 0..sessions-1). Ausente = sem sessão:
   * nada é rastreado e `rywRate`/`monotonicRate` ficam `null`. Não é controle ao vivo
   * (mudar reaproveita ids e mistura o estado das sessões).
   */
  sessions?: number;
  /**
   * > 0: toda escrita confirmada ao cliente agenda uma leitura da mesma chave, pela mesma
   * sessão, `followReadMs` depois ("recarregar a página"). Soma carga: ver docs/PADROES.md.
   */
  followReadMs?: number;
  /** Fração (0..1) das leituras que são buscas sem chave (vão a todos os shards). */
  scatterRatio?: number;
  /** Para onde o nó envia: client → target. */
  target?: string;
  /** client: página média pedida nas leituras (listagens paginadas; distribuição exponencial). */
  pageDepth?: number;
  /** client: fração (0..1) das mensagens envenenadas, que sempre falham no worker (roteiro 4, partições). */
  poisonRatio?: number;
  /** client: conexões persistentes (chat, roteiro 4). Com ele, as mensagens saem das conexões abertas, direto para o gateway de cada uma. */
  connections?: number;
  /** client com `connections`: `immediate` reconecta na hora; `jitter` espera um tempo sorteado até `reconnectMs`, dobrando a cada falha. */
  reconnect?: 'immediate' | 'jitter';
  /** client com `reconnect = jitter`: janela do sorteio da primeira reconexão (ms). Padrão 5000. */
  reconnectMs?: number;

  // --- lb ---
  strategy?: LbStrategy;
  targets?: string[];
  lbMs?: number;
  healthChecks?: boolean;
  /** Sem tráfego, o LB e os alvos contam como desligados (não custam). */
  idleOff?: boolean;
  /** Usa só os N primeiros `targets` (os outros ficam desligados e não custam). */
  activeTargets?: number;
  /** Autoscaling (roteiro 2): o LB liga e desliga servidores de `targets` pela utilização média. */
  autoscale?: boolean;
  /** Mínimo e máximo de servidores ligados. */
  asMin?: number;
  asMax?: number;
  /** Utilização média alvo (0..1). */
  asTarget?: number;
  /** Tempo para um servidor novo começar a atender (ms). */
  asBootMs?: number;
  /** Depois de escalar, espera este tempo antes de desligar servidores (ms). Padrão 20 s. */
  asCooldownMs?: number;
  /** De quanto em quanto tempo o autoscaler decide (ms). */
  asEveryMs?: number;
  checkEveryMs?: number;
  unhealthyAfter?: number;
  // --- deploy (lb, roteiro 4) ---
  /** > 0 liga deploys contínuos: o próximo começa este tempo depois do fim do anterior. */
  deployEveryMs?: number;
  /** Servidores reiniciados de cada vez (padrão 1). */
  deployBatch?: number;
  /** Tempo para um servidor reiniciado voltar a atender (ms). Padrão 4000. */
  deployBootMs?: number;
  /** Para de mandar pedidos ao servidor e espera os em andamento terminarem antes de reiniciá-lo (até 3 s). */
  drain?: boolean;
  /** Fração (0..1) de pedidos que a versão nova recusa (um bug no release). */
  releaseFail?: number;
  /** Primeiro um servidor só com a versão nova; se ele errar mais de 1% em `canaryMs`, volta a versão e o deploy para. */
  canary?: boolean;
  /** Tempo de observação do canário (ms). Padrão 4000. */
  canaryMs?: number;
  /** Os últimos `deploySurge` alvos só entram durante o deploy (capacidade extra), já com a versão nova. */
  deploySurge?: number;
  /** Com `deploySurge`, liga a reserva durante o deploy (padrão: liga). Desligado, a reserva nunca entra. */
  useSurge?: boolean;

  // --- server / db / worker ---
  concurrency?: number;
  serviceMs?: number;
  heavyFactor?: number;
  writeFactor?: number;
  queueLimit?: number;
  downstream?: string;
  /** Leituras são distribuídas entre estes nós (réplicas). */
  readFrom?: string[];
  /** Escritas vão para este nó (primário). */
  writeTo?: string;
  /** server com `readFrom`: rodízio (padrão) ou réplica fixa por sessão. Sem sessão = rodízio. */
  readRouting?: ReadRouting;
  /** server com `readFrom`: garantia read-your-writes (padrão `off`). Sem sessão = `off`. */
  rywMode?: RywMode;
  /** Só para `rywMode = primary-window`: por quanto tempo após escrever a sessão lê do primário. */
  rywWindowMs?: number;
  /** db/worker: lembra as operações já aplicadas e não as aplica de novo (chave de idempotência). */
  idempotent?: boolean;
  /** db/worker com `idempotent`: por quanto tempo a chave é lembrada (padrão: para sempre). */
  dedupTtlMs?: number;
  /** Coordenador de quórum: réplicas sem líder (N = tamanho). Com ele, `downstream`, `readFrom`, `writeTo` e `shards` são ignorados. */
  replicas?: string[];
  /** Confirmações exigidas numa escrita (padrão: maioria). */
  writeQuorum?: number;
  /** Respostas exigidas numa leitura (padrão: maioria). */
  readQuorum?: number;
  /** Ao concluir uma leitura, reescreve a versão mais nova nas réplicas que responderam com uma mais velha. */
  readRepair?: boolean;
  /** Roteador de shards: bancos donos das partições. Com ele, `downstream`/`readFrom`/`writeTo` são ignorados. */
  shards?: string[];
  /** Quantos dos `shards` estão em uso (os primeiros). Padrão: todos. */
  shardCount?: number;
  /** Função que escolhe o dono da chave (padrão `hash-mod`). */
  shardStrategy?: ShardStrategy;
  /** Espaço de chaves para `range` (padrão 2000, o `keys` padrão do cliente). */
  keySpace?: number;
  /** Só pedidos destes tipos seguem para `downstream` (ausente = todos). Os outros terminam no nó. */
  downstreamKinds?: ReqKind[];
  /** Timeout da chamada ao próximo salto (ausente = espera para sempre). A dependência não cancela o trabalho. */
  callTimeoutMs?: number;
  // --- recursos da máquina (ADR 0009); cada um só tem efeito quando declarado ---
  /** Tamanho do catálogo (`src/lib/machines.ts`); valores explícitos no nó têm prioridade. */
  machine?: string;
  /** Núcleos de CPU. Sem ele, o uso de CPU é mostrado com vcpu = concurrency, sem efeito. */
  vcpu?: number;
  /** Fração (0..1) do tempo de serviço gasta em CPU (o resto é espera de E/S). Padrão 1. */
  cpuShare?: number;
  /** Memória da máquina (GB). Acima de 100%, swap: serviço 4× mais lento. */
  ramGb?: number;
  /** Memória por pedido em andamento ou na fila (MB). Padrão 2. */
  memPerReqMb?: number;
  /** Memória do processo vazio (GB). Padrão 0,5. */
  baseRamGb?: number;
  /** cache: tamanho de cada item (KB). Padrão 4. */
  itemKb?: number;
  /** Banda de rede de saída da máquina (Mbps). */
  netMbps?: number;
  /** Operações de disco por segundo que a máquina aguenta (db). */
  diskIops?: number;
  /** client: tamanho de cada resposta (KB). Padrão 2. */
  respKb?: number;
  /** Fração (0..1) dos pedidos que sofrem uma pausa rara (GC, disco). */
  stallRatio?: number;
  /** Duração da pausa (ms), somada ao tempo de serviço. Padrão 500. */
  stallMs?: number;
  /** Fan-out: depois do próprio serviço, chama todos estes nós em paralelo e espera todos. */
  fanout?: string[];
  /** Quantos dos `fanout` são chamados (os primeiros). Padrão: todos. */
  fanoutCount?: number;
  /** Pedido de reserva: sem resposta de uma chamada do fan-out em `hedgeMs`, manda uma segunda cópia e usa a primeira. */
  hedgeMs?: number;
  // --- sistemas com IA (roteiro 3, item 2) ---
  /** client: tokens de saída por pedido (média; metade fixa, metade exponencial). */
  tokensOut?: number;
  /** server: lote máximo da GPU. > 0 liga o batching: cada vaga (`concurrency`) é uma GPU que roda um lote por vez. */
  batchMax?: number;
  /** server com batching: quanto o primeiro pedido espera o lote encher antes de rodar (ms). */
  batchWaitMs?: number;
  /** server com batching: tempo para gerar cada token (ms), cresce ~4% por pedido a mais no lote. */
  msPerToken?: number;
  /** server com batching: processar o prompt antes do primeiro token (ms). */
  prefillMs?: number;
  /** server com batching: corta cada resposta neste número de tokens. */
  maxTokens?: number;
  /** server: fração (0..1) dos pedidos recusados por regra de negócio (cartão negado, sem estoque). */
  failRatio?: number;
  /** server com `pipeline`: se uma etapa falha, desfaz as anteriores (saga com compensação). */
  compensate?: boolean;
  /** server com `pipeline`: ordem das etapas como texto ("a,b,c"); vence a `pipeline` quando definida. */
  sagaOrder?: string;
  /** server: chama estes nós em sequência (um pipeline: embedding → busca → geração). */
  pipeline?: string[];
  /** limiter: limite por cliente em tokens por segundo (em vez de pedidos). */
  perClientTokens?: number;
  /** db: linhas na tabela consultada. Com ele, o custo da consulta cresce com o tamanho (roteiro 3, item 1). */
  rows?: number;
  /** db com `rows`: há índice na coluna consultada (O(log n)); sem índice, varredura (O(n)). */
  indexed?: boolean;
  /** db: paginação das listagens. `offset` lê as linhas das páginas anteriores; `cursor` vai direto pelo índice. */
  pagination?: 'offset' | 'cursor';
  /** db: itens por página (padrão 50). */
  pageSize?: number;
  // --- load shedding (roteiro 4) ---
  /** Ao tirar um pedido da fila, descarta-o se o cliente já desistiu (prazo propagado no pedido). */
  dropExpired?: boolean;
  /** Recusa na hora os pedidos pesados (baixa prioridade) quando a fila passa de `shedQueueAt`. */
  shedLowPriority?: boolean;
  /** Tamanho da fila a partir do qual `shedLowPriority` recusa. Padrão 8. */
  shedQueueAt?: number;
  /** server: pedidos pesados terminam no nó, sem seguir para o `downstream` (feed híbrido). */
  /** server: pedidos pesados vão para este nó em vez do `downstream` (rota por tipo, como uma rota do gateway). Vazio = `downstream`. */
  heavyTo?: string;
  heavyBypass?: boolean;
  // --- outbox (roteiro 4) ---
  /** server com `pipeline` [banco, fila…]: grava só no banco, que publica o evento depois pelo relay (outbox). */
  outbox?: boolean;
  /** db: intervalo do relay que lê a tabela outbox e publica (ms). Padrão 200. */
  relayEveryMs?: number;
  // --- concorrência num banco (roteiro 4) ---
  /** db: controle de concorrência nas escritas da mesma linha. `none` perde atualizações; `lock` serializa; `optimistic` aborta no conflito. */
  cc?: 'none' | 'lock' | 'optimistic';
  /** db com `cc`: tempo a mais que a transação fica aberta (segurando a linha) depois do trabalho no banco (ms). */
  lockHoldMs?: number;
  /** db com `cc = lock`: quanto uma escrita espera pela linha antes de desistir (ms). Padrão 1000. */
  lockWaitMs?: number;
  /** db com `cc`: divide cada linha em N linhas (contador dividido); cada escrita cai numa delas. */
  keySplit?: number;
  // --- eleição de líder (roteiro 4) ---
  /** server: bancos candidatos a líder; o primeiro começa líder. Leituras e escritas vão ao líder que este servidor conhece. */
  leaders?: string[];
  /** Sem heartbeat do líder por este tempo, elege outro. Ausente ou 0 = sem failover automático. */
  electionTimeoutMs?: number;
  /** Intervalo dos heartbeats (ms). Padrão 100. */
  heartbeatMs?: number;
  /** Leases: o líder só aceita escrita enquanto a lease vale, e a eleição espera a lease do antigo expirar. */
  leases?: boolean;
  /** Duração da lease (ms). Padrão 1000. */
  leaseMs?: number;
  /** Tempo para o líder eleito começar a aceitar escritas (ms). Padrão 500. */
  promoteMs?: number;
  /** Pausa periódica do líder (GC): de quanto em quanto tempo e por quanto tempo (ms). */
  pauseEveryMs?: number;
  pauseMs?: number;
  /** Partição de rede periódica: o líder fica isolado com os servidores de `isolatedWith`. */
  isolateEveryMs?: number;
  isolateMs?: number;
  isolatedWith?: string[];
  // --- conexões persistentes (roteiro 4) ---
  /** server (gateway): memória por conexão aberta (MB). Só conta com `ramGb`. Padrão 0,5. */
  memPerConnMb?: number;
  /** server (gateway): máximo de conexões abertas; acima, recusa a conexão nova. */
  connLimit?: number;
  /** Memória acima de 100%: o sistema mata o processo (OOM) e ele reinicia em `crashMs` (padrão 5 s), sem as conexões. */
  oomKill?: boolean;
  /** Liga o tracing distribuído: cada servidor, banco e worker mostra o p95 e os erros do próprio trecho. */
  trace?: boolean;
  // --- backup e recuperação (roteiro 5) ---
  /** db: tira um backup completo a cada tanto (ms). Cada backup deixa o banco mais lento por `backupMs` (padrão 3 s). */
  backupEveryMs?: number;
  backupMs?: number;
  /** db: arquiva o log de escrita (WAL) continuamente, a cada `walShipMs` (padrão 1 s): recuperação até um ponto no tempo. */
  walArchive?: boolean;
  walShipMs?: number;
  /** db: tempo para restaurar o backup completo (ms, padrão 15 s); com WAL, soma o replay do log desde o backup. */
  restoreMs?: number;
  // --- relógios (roteiro 5) ---
  /** server: quanto o relógio desta máquina está adiantado (+) ou atrasado (−), em ms. Carimba as escritas que passam por ela. */
  clockSkewMs?: number;
  /** db: como decidir a última escrita de uma chave. `wall`: maior carimbo de relógio vence (o atrasado se perde); `logical`: versão de um contador único (+15 ms por escrita). */
  ordering?: 'wall' | 'logical';
  /** Vazamento de memória: o processo cresce tanto por segundo (MB) desde que subiu. Só conta com `ramGb`. */
  leakMbPerS?: number;
  // --- serverless (roteiro 5) ---
  /** server como função: sobe instâncias sob demanda (até `maxInstances`), cada instância nova paga `coldStartMs`, e as ociosas somem depois de `idleMs`. O custo é por invocação. */
  serverless?: boolean;
  maxInstances?: number;
  coldStartMs?: number;
  idleMs?: number;
  /** Instâncias sempre quentes (provisionadas); cada uma custa como um servidor pequeno ligado (US$ 15/mês). */
  minInstances?: number;
  /** Preço por milhão de invocações (US$). Padrão 1 (inclui o tempo de execução). */
  costPerMillion?: number;
  // --- falhas periódicas (qualquer nó) ---
  /** De quanto em quanto tempo o nó cai (ms), e por quanto tempo fica fora (`crashMs`, padrão 5000). */
  crashEveryMs?: number;
  crashMs?: number;
  /** Quando acontece a primeira queda (ms); padrão: `crashEveryMs`. */
  crashOffsetMs?: number;
  /** server: chamadas sequenciais ao próximo salto por pedido (o padrão N+1). Padrão 1. */
  callsPerRequest?: number;
  /** Pool de conexões ao próximo salto: conexões abertas e reaproveitadas. 0/ausente = sem pool. */
  poolSize?: number;
  /** Quanto um pedido espera por uma conexão livre antes de falhar (ms). Padrão 1000. */
  poolWaitMs?: number;
  /** Sem pool: custo de abrir uma conexão nova a cada chamada (ms). */
  connectMs?: number;
  /** db: conexões simultâneas que o banco aceita; acima disso, recusa ("too many connections"). */
  maxConnections?: number;
  /** Bulkhead: máximo de chamadas simultâneas ao próximo salto; acima disso, falha na hora com `full`. */
  callConcurrency?: number;
  /** Circuit breaker na chamada ao próximo salto. */
  breaker?: boolean;
  /** % de falhas na janela que abre o circuito. */
  breakerThreshold?: number;
  /** Mínimo de chamadas na janela para avaliar. */
  breakerMinCalls?: number;
  /** Janela móvel das chamadas avaliadas (ms). */
  breakerWindowMs?: number;
  /** Tempo aberto antes de ir a meio aberto (ms). */
  breakerOpenMs?: number;
  /** Sondas no meio aberto: todas ok fecha, uma falha reabre. */
  breakerProbes?: number;
  /** Falha do próximo salto (ou circuito aberto) vira resposta degradada `ok` em vez de erro. */
  fallback?: boolean;
  /** Custo local da resposta degradada (ms). */
  fallbackMs?: number;
  costPerMonth?: number;
  /** Custo mensal por vaga (`concurrency`), em vez de um custo fixo do nó (workers cobrados por instância). */
  costPerSlot?: number;
  /** db réplica: id do primário e atraso de replicação. */
  replicaOf?: string;
  lagMs?: number;

  // --- cache ---
  capacity?: number;
  ttlMs?: number;
  hitMs?: number;

  // --- queue ---
  maxBacklog?: number;
  /** Prazo para o worker confirmar o job; passado o prazo, a fila o entrega de novo (o original continua). */
  visibilityMs?: number;
  /** Fração (0..1) das publicações aceitas cuja confirmação se perde (quem publicou acha que falhou). */
  ackLossRatio?: number;
  /** Log particionado: N partições por hash da chave, cada uma entregue em ordem a um consumidor por vez. Definido (mesmo 0) liga a métrica de ordem. */
  partitions?: number;
  /** Depois de tantas entregas falhas, a mensagem vai para a fila de mensagens mortas (DLQ). */
  maxDeliveries?: number;
  worker?: string;
  enqueueMs?: number;

  // --- limiter ---
  enabled?: boolean;
  perClientRps?: number;
  burst?: number;
}

export interface NodeSpec {
  id: string;
  kind: NodeKind;
  label: string;
  /** Posição no viewBox 1000 × 560. */
  x: number;
  y: number;
  params: NodeParams;
  down?: boolean;
  /** Rótulo do grupo de clientes (ex.: "abusivo"), usado em métricas por origem. */
  group?: string;
}

/** Objetivo de nível de serviço (roteiro 2, item 6). */
export interface Slo {
  /** Um pedido é "bom" se deu certo e respondeu abaixo deste tempo (ms). */
  latencyMs: number;
  /** Fração de pedidos bons prometida (ex.: 0.99). */
  target: number;
  /** Janela do orçamento de erros (ms de simulação; os "30 dias" acelerados). */
  budgetWindowMs: number;
}

export interface Scenario {
  nodes: NodeSpec[];
  /** Com SLO, o snapshot traz sloGood, burnRate e budgetLeft. */
  slo?: Slo;
  seed?: number;
  /** Janela das métricas, em ms de simulação. */
  windowMs?: number;
}

export interface Req {
  id: number;
  logicalId: number;
  origin: string;
  kind: ReqKind;
  key: number;
  born: number;
  attempt: number;
  /** Usuário simulado (0..sessions-1) quando o cliente tem `sessions`. Herdado pelos retries. */
  session?: number;
  /** Tamanho da resposta (KB), herdado do `respKb` do cliente. */
  respKb?: number;
  /** Cópia enviada por um coordenador de quórum a uma réplica. */
  quorum?: boolean;
  /** Escrita de quórum: versão que a réplica aplica. */
  qv?: number;
  /** Leitura de quórum: versão que a réplica tinha ao servir (preenchida por ela). */
  qServed?: number;
  /** Chamada de compensação de uma saga (desfaz uma etapa). */
  compensation?: boolean;
  /** Busca sem chave: o roteador de shards pergunta a todos (scatter-gather). */
  scatter?: boolean;
  /** Instante em que o cliente desiste deste pedido (prazo propagado). */
  deadline?: number;
  /** Página pedida numa listagem (0 = primeira). */
  page?: number;
  /** Carimbo de relógio da escrita (instante segundo a máquina que a carimbou). */
  ts?: number;
  /** Instante real em que a escrita foi carimbada. */
  tsReal?: number;
  /** Mensagem envenenada: sempre falha no worker. */
  poison?: boolean;
  /** Outbox: filas para onde o banco publica o evento depois de gravar. */
  outboxTo?: string[];
  /** Pedido que vai ao líder de um grupo (eleição de líder). */
  leaderOf?: string;
  /** Conexão persistente: abertura (`connect`) e gateway que a aceitou. */
  connect?: boolean;
  /** Índice da conexão no cliente, e se o cliente já desistiu desta abertura (o gateway não a registra). */
  conn?: number;
  abandoned?: boolean;
  gw?: string;
  /** Tokens de saída deste pedido (cliente com `tokensOut`). */
  tokens?: number;
  /** Leitura de acompanhamento (`followReadMs`): não gera outra leitura de acompanhamento. */
  followUp?: boolean;
  /**
   * Leituras com sessão: versão que a sessão já tinha escrito naquela chave quando a leitura
   * foi emitida (ausente = nunca escreveu). É o piso exigido pelo `rywRate`.
   */
  own?: number;
}

export type ReplyCode = 'ok' | 'down' | '503' | '429' | 'timeout' | 'full' | 'lb-down' | 'open' | 'degraded';
export type Reply = (ok: boolean, code?: ReplyCode) => void;

/** Um salto visual entre dois nós — consumido pelo renderizador. */
export interface Hop {
  from: string;
  to: string;
  kind: ReqKind | 'ping' | 'job';
  dir: 'req' | 'res';
  ok: boolean;
  /** Tempo de simulação em que o salto começou. */
  t: number;
  /** Latência de rede do salto (ms de simulação); o desenho usa para a duração do pacote. */
  ms?: number;
  /** Resposta: motivo da falha (timeout, open, full…). */
  code?: ReplyCode;
}

/** Vagas de um server/db/worker: trabalhando, presas esperando o próximo salto, capacidade e limite da fila. */
export interface SlotStats {
  cap: number;
  work: number;
  wait: number;
  queueMax: number;
}

export interface NodeMetrics {
  util: number; // 0..1
  queue: number;
  rps: number;
  down: boolean;
  healthy?: boolean;
  hitRate?: number;
  stale?: number;
  /** Réplica/db: fração das leituras com sessão que perderam a própria escrita (na janela). */
  ryw?: number | null;
  /** Réplica/db: fração das leituras com sessão que voltaram no tempo (na janela). */
  monotonic?: number | null;
  backlog?: number;
  /** Fila: p95 do tempo do job (do pedido até o fim no worker) só desta fila, na janela. `null` sem jobs. */
  jobP95?: number | null;
  limited?: number;
  /** Uso de cada recurso (frações; passam de 1 quando falta). CPU sempre; os outros só quando declarados. */
  res?: { cpu?: number; gpu?: number; ram?: number; net?: number; disk?: number };
  /** Recurso mais usado, quando passa de 85%. */
  bottleneck?: 'cpu' | 'gpu' | 'ram' | 'net' | 'disk';

  /** server com pool: conexões em uso, pedidos esperando conexão e tempo de espera p95 (ms). */
  pool?: { busy: number; size: number; waiting: number };
  /** server com `callConcurrency`: recusas por segundo pelo bulkhead. */
  rejected?: number;
  /** LB com autoscaling: servidores ligados (atendendo) e iniciando. */
  scaled?: { on: number; booting: number };
  /** Shard fora de uso (além do `shardCount` do roteador). */
  inactive?: boolean;
  /** server com `breaker`: estado atual do circuito. */
  breaker?: BreakerState;
  /** server com `breaker`: quantas vezes o circuito abriu na janela. */
  breakerOpens?: number;
  active?: number;
  /** Estado especial do nó em texto curto (líder, drenando, conexões, outbox, DLQ). */
  note?: string;
  /** Pedidos descartados por segundo (load shedding). */
  shed?: number;
  /** server (gateway): conexões abertas. */
  conns?: number;
  /** Com tracing: p95 do tempo do pedido neste nó (ms) e fração com erro. */
  spanP95?: number;
  spanErrors?: number;
}

export interface Snapshot {
  t: number;
  offered: number;
  throughput: number;
  errorRate: number; // %
  p50: number | null;
  p95: number | null;
  p99: number | null;
  amplification: number;
  cost: number;
  hitRate: number | null;
  staleRate: number | null;
  /** Fração (0..1) das leituras de chave já escrita pela sessão que não viram a própria escrita. */
  rywRate: number | null;
  /** Fração (0..1) das releituras de chave pela sessão que devolveram versão mais velha que a já vista. */
  monotonicRate: number | null;
  /** Fração (0..1) das leituras concluídas em banco que foram servidas por um primário. */
  primaryReadRate: number | null;
  /** Sagas: fração (0..1) das sagas que terminaram com etapas aplicadas e não desfeitas. `null` sem saga. */
  inconsistentRate: number | null;
  /** Sagas: compensações executadas por segundo. `null` sem saga. */
  compensationRate: number | null;
  /** Tokens gerados por segundo (pedidos bem-sucedidos com `tokensOut`). `null` sem tokens. */
  tokenRate: number | null;
  /** Custo por milhão de tokens gerados, em US$ (custo mensal ÷ tokens de um mês nesse ritmo). `null` sem tokens. */
  costPerMTok: number | null;
  /** Fração (0..1) de pedidos bons (ok e abaixo do limite de latência do SLO) na janela. `null` sem SLO. */
  sloGood: number | null;
  /** Velocidade de consumo do orçamento: (1 − bons) ÷ (1 − alvo) na janela. 1 = gasta exatamente o orçamento. */
  burnRate: number | null;
  /** Fração (pode ficar negativa) do orçamento de erros que ainda resta na janela do orçamento. */
  budgetLeft: number | null;
  /** Fração (0..1) das chamadas de fan-out que precisaram de pedido de reserva. `null` sem fan-out. */
  hedgeRate: number | null;
  /** Fração (0..1) das operações com efeito na janela que foram aplicadas mais de uma vez. `null` sem efeitos. */
  duplicateRate: number | null;
  /** Fração (0..1) das leituras de quórum que devolveram versão mais velha que a última escrita já confirmada. `null` sem coordenador. */
  quorumStaleRate: number | null;
  /** Carga do shard mais carregado ÷ média dos shards em uso (1 = equilibrado). `null` sem roteador de shards. */
  shardSkew: number | null;
  /** Fração (0..1) das chaves que mudaram de dono na última mudança de shards (o que teria de migrar). `null` sem roteador. */
  movedRate: number | null;
  /** p95 das buscas em todos os shards (scatter-gather). `null` sem buscas na janela. */
  scatterP95: number | null;
  /** Fração (0..1) das respostas ok que foram degradadas (fallback). `null` sem `fallback` em nenhum nó. */
  degradedRate: number | null;
  /** Fração (0..1) do trabalho que os servidores terminaram depois de o cliente desistir. `null` sem trabalho. */
  wastedRate: number | null;
  /** Fração (0..1) das escritas gravadas cujo evento não chegou ao consumidor (5 s de tolerância). `null` sem `outbox` declarado. */
  lostEventRate: number | null;
  /** Fração (0..1) dos eventos consumidos cuja escrita nunca foi gravada. `null` sem `outbox` declarado. */
  ghostEventRate: number | null;
  /** Fração (0..1) das escritas que sobrescreveram outra sem vê-la (atualização perdida). `null` sem `cc`. */
  lostUpdateRate: number | null;
  /** Fração (0..1) das escritas abortadas por conflito (otimista) ou por esperar demais pela linha (lock). `null` sem `cc`. */
  conflictRate: number | null;
  /** p95 da espera pela linha travada (ms). `null` sem esperas. */
  lockWaitP95: number | null;
  /** Fração (0..1) das mensagens concluídas fora de ordem (outra mais nova da mesma chave já tinha terminado). `null` sem `partitions`. */
  outOfOrderRate: number | null;
  /** Mensagens enviadas à fila de mensagens mortas por segundo. `null` sem `maxDeliveries`. */
  dlqRate: number | null;
  /** Fração (0..1) das escritas aceitas por um líder deposto (split brain). `null` sem `leaders`. */
  splitBrainRate: number | null;
  /** Eleições de líder na janela. `null` sem `leaders`. */
  failovers: number | null;
  /** Fração (0..1) das invocações de função que pagaram cold start. `null` sem `serverless`. */
  coldStartRate: number | null;
  /** Último desastre: dados perdidos (ms de escritas desde o último ponto recuperável) e tempo fora do ar (ms). `null` sem desastre. */
  rpoMs: number | null;
  rtoMs: number | null;
  /** Fração (0..1) das conexões persistentes abertas, em média na janela. `null` sem `connections`. */
  connectedRate: number | null;
  backlog: number | null;
  jobLatency: number | null;
  dbRps: number;
  byGroup: Record<string, { errorRate: number; throughput: number; p50: number | null; p95: number | null }>;
  nodes: Record<string, NodeMetrics>;
}

export type MetricKey = Exclude<keyof Snapshot, 't' | 'byGroup' | 'nodes'>;

/** Métrica de um grupo de clientes (`byGroup`), escrita `métrica@grupo`. Ex.: `errorRate@catalogo`. */
export type GroupMetricKey = `${'errorRate' | 'throughput' | 'p50' | 'p95'}@${string}`;

/** O que um painel de métricas pode mostrar: métrica global ou de um grupo. */
export type WatchKey = MetricKey | GroupMetricKey;
