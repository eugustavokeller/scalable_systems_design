# ADR 0001: Lição "Consistência" (garantias de sessão)

- **Status:** aceito (decisões do Gustavo em 2026-11-18, ver "Decisões")
- **Data:** 2026-11-18
- **Autor:** SSD Arquiteto, a pedido do SSD Orquestrador
- **Afeta:** `src/lib/sim` (motor), `src/lib/metrics.ts`, `src/course/lessons/consistencia.ts`, `src/course/glossary/consistencia.ts`, `src/course/curriculum.ts`, `src/components/Lab.tsx`

## 1. Contexto

A lição `replicacao` já mostra:

- o atraso de replicação (`lagMs`) e a fração global de leituras velhas (`staleRate`);
- em texto, a ideia de read-your-writes ("ler do primário por alguns segundos") e o custo da replicação síncrona;
- o failover e o limite N−1.

O que ela **não mede**, porque o motor não consegue:

- se o *usuário* vê a própria escrita (`staleRate` é global, não por cliente);
- se o usuário "volta no tempo" ao ler réplicas diferentes;
- quanto custa cada garantia em carga no primário, latência e disponibilidade.

Limites do motor hoje: as réplicas não recebem carga de escrita, `staleRate` é global, não há sessão, quórum nem replicação síncrona. O primário guarda só o último instante de escrita por chave (`Station.lastWrite`).

### Recorte didático

A lição trata **garantias de sessão** sobre replicação com líder: o que um único usuário enxerga e quanto custa garantir isso. Ela vai além de `replicacao` em três pontos:

1. **Mede por sessão.** Mostra que um `staleRate` global baixo pode esconder uma taxa alta de "salvei e não apareceu", porque a leitura que importa vem logo depois da escrita.
2. **Calibra a solução citada.** A janela de leitura no primário só funciona se for ≥ ao atraso, e cada milissegundo a mais custa carga no primário. O aluno mede isso.
3. **Apresenta duas técnicas novas:** ler de uma réplica já em dia com a escrita da sessão e fixar a réplica por sessão (leituras monotônicas), cada uma com o seu custo medido.

Quórum (R+W>N) fica fora desta lição (ver seção 4).

- **Slug:** `consistencia`. **Capítulo:** `dados`. **Posição em `ORDER`:** logo depois de `replicacao` (decisão 2).
- **Nível:** `avançado`. **Duração:** a calibrar pelo Conteúdo (8 passos; `replicacao` tem 6 passos e 14 min).
- **Acesso:** grátis, como toda lição (regra de produto).

### Passos

| # | Tipo | Título provisório | Conceito | O que o aluno observa |
|---|---|---|---|---|
| 1 | problema | Salvei e não apareceu | Violação de read-your-writes medida por sessão | `staleRate` baixo e `rywRate` alto ao mesmo tempo. Quanto mais rápido a página recarrega (`followReadMs` menor), pior. |
| 2 | solucao | Ler do primário depois de escrever | Janela de leitura no primário | Com `rywMode = primary-window`, o `rywRate` cai, o `primaryReadRate` sobe e o p95 sobe junto. Se a janela acabar antes da releitura, as violações voltam. |
| 3 | desafio | A janela certa | Dimensionar a janela pelo tempo em que o usuário relê o que escreveu (revisão R3) | O aluno procura a menor janela que cobre a releitura sem jogar leitura demais no primário, e descobre que ela pode ser bem menor que o atraso. |
| 4 | tecnica | Ler de quem já alcançou | Réplica em dia com a escrita da sessão (posição de replicação) | Se o usuário passa a reler mais tarde (`followReadMs` maior que a janela, ainda abaixo do atraso), a janela volta a falhar, e `caught-up` não. Com `caught-up`, o `rywRate` vai a zero sem depender de prever quando o usuário relê. Se todas as réplicas atrasarem, o primário volta a receber tudo. |
| 5 | problema | Voltando no tempo | Violação de leituras monotônicas | Réplicas com atrasos diferentes e rodízio: `monotonicRate` > 0. Ao igualar os atrasos, ele zera, porque o problema é a **diferença** entre as réplicas e não o atraso em si. |
| 6 | solucao | Uma réplica por sessão | sessão fixa | Com `readRouting = sticky`, o `monotonicRate` vai a zero. A carga por réplica fica desigual (inspetor ou diagrama). Isso não resolve `rywRate`. |
| 7 | experimento | Quando a réplica da sessão cai | Custo de disponibilidade da sessão fixa | Ao derrubar uma réplica com `sticky`, só as sessões dela migram: o `monotonicRate` dá um pico e a réplica vizinha recebe a carga extra. |
| 8 | desafio | Sessão consistente e barata | Combinar as duas garantias | O aluno escolhe o modo de leitura e o roteamento que zeram as duas violações sem sobrecarregar o primário. |

Os títulos e os textos são do SSD Conteúdo. O ADR fixa só o conceito, a ordem e o que precisa ser observável.

## 2. Mudanças mínimas no motor

Regra geral: **sem os parâmetros novos, o motor se comporta exatamente como hoje**, inclusive na sequência do RNG. Nenhuma lição existente pode mudar de número.

### 2.1 Sessão no cliente (`client`)

| Parâmetro | Tipo | Padrão | Semântica |
|---|---|---|---|
| `sessions` | `number` | ausente | Número de usuários simulados por trás do cliente. Cada requisição lógica recebe `session` uniforme em `0..sessions-1`. Ausente = sem sessão: nada é rastreado e as métricas novas ficam `null`. |
| `followReadMs` | `number` | ausente ou `0` | Quando > 0, toda escrita **confirmada ao cliente** (`settle(true)`) agenda uma leitura da **mesma chave**, pela **mesma sessão**, `followReadMs` depois. É o "recarregar a página". Essa leitura é uma requisição lógica normal: conta em vazão, p95 e erros, não sofre retry diferente e não gera nova leitura de acompanhamento. |

- O sorteio de `session` usa um **fluxo de RNG separado**, derivado da `seed` (por exemplo, `mulberry32(seed ^ constante)`), para não deslocar a sequência do RNG principal.
- `Req` ganha `session?: number` e `followUp?: boolean`. As tentativas de retry herdam os dois.
- A carga oferecida passa a ser `rps × (1 + writeRatio × fração de escritas confirmadas)` quando `followReadMs > 0`. O texto da lição deve dizer isso, ou o Conteúdo compensa no `rps`.

### 2.2 Versões no primário e posição das réplicas (`db`)

- O primário passa a numerar cada escrita concluída: `version = ++seq`, registrada em `afterWork` com o instante de commit. Ele guarda um **histórico curto por chave** com pares `(ts, version)`, podando o que for mais antigo que `now − maior lagMs entre as réplicas dele − margem`. A margem e o tamanho máximo ficam a cargo do Simulador, documentados no código.
- **Posição da réplica** `r` no instante `t`: `t − lagMs_r`. A réplica enxerga todas as escritas com `ts ≤ t − lagMs_r`.
- **Versão servida** de uma chave `k` numa leitura que termina em `t`:
  - réplica: a maior `version` de `k` com `ts ≤ t − lagMs_r`, ou `0` se não houver;
  - primário: a última `version` de `k`, ou `0`.
- O `staleRate` atual mantém a semântica e o valor: leitura velha = versão servida < última versão do primário. Isso equivale à regra de hoje ("houve escrita em `k` há menos de `lagMs`"). A implementação pode trocar `lastWrite` pelo histórico, desde que os números não mudem.
- Se `lagMs` mudar ao vivo, a posição muda na hora. Aumentar o atraso faz a réplica "voltar no tempo", o que pode gerar violação monotônica mesmo com sessão fixa. É aceito e documentado; nos passos 5 a 7 o atraso não deve ser controle de quem testa `sticky`.

### 2.3 Estado da sessão (no `Sim`)

O estado fica no `Sim`, indexado por `(origin, session)`. Só existe quando o cliente tem `sessions`.

- `lastWrite`: `{ ts, version }` da última escrita **commitada** da sessão, em qualquer chave. É registrado no commit do primário (`afterWork`), não no ack do cliente, para não mudar a assinatura de `Reply`. Uma escrita commitada cujo cliente estourou o timeout conta como da sessão, porque ela aconteceu.
- `ownWrites: Map<chave, version>`: a última versão que a sessão escreveu em cada chave.
- `seen: Map<chave, version>`: a maior versão que a sessão já **leu** em cada chave.
- Poda por idade (entradas sem uso há mais de um limite) e teto de sessões rastreadas. Os valores ficam com o Simulador, documentados.

### 2.4 Roteamento de leitura no app (`server` com `readFrom`)

| Parâmetro | Valores | Padrão | Semântica |
|---|---|---|---|
| `readRouting` | `'round-robin'` \| `'sticky'` | `'round-robin'` | `round-robin`: o comportamento de hoje. `sticky`: a réplica preferida é `readFrom[session % readFrom.length]`. Se ela estiver fora, usa a próxima viva na ordem de `readFrom` (circular). Só as sessões da réplica morta migram. Sem `session`, cai em `round-robin`. |
| `rywMode` | `'off'` \| `'primary-window'` \| `'caught-up'` | `'off'` | Ver abaixo. Sem `session`, equivale a `off`. |
| `rywWindowMs` | `number` | `0` | Usado só por `primary-window`. |

- `off`: as leituras seguem `readRouting`.
- `primary-window`: se a sessão tem `lastWrite` e `now − lastWrite.ts < rywWindowMs`, a leitura vai para `writeTo` (o primário), **mesmo que ele esteja fora**, e então falha com `down`. Esse é o custo de disponibilidade, e é medível. Caso contrário, segue `readRouting`.
- `caught-up`: percorre as réplicas na ordem de `readRouting` (a preferida primeiro) e escolhe a primeira **viva** com posição ≥ `lastWrite.ts` da sessão. Se nenhuma estiver em dia, vai para `writeTo`. Sem `lastWrite`, segue `readRouting`.
  - Simplificação declarada: o app conhece a posição exata de cada réplica. Na vida real ele a descobre com atraso (polling do LSN) ou manda a versão mínima junto com a leitura.
  - O token é só a última escrita, não o que a sessão já leu. Por isso `caught-up` sozinho **não** garante leituras monotônicas. Um token causal completo fica fora do escopo.

As opções chegam como string pelo controle `select`, que já funciona assim. `rywWindowMs` é um `slider`.

### 2.5 Métricas novas (`Snapshot`, todas frações 0..1 na janela, `null` sem denominador)

| Métrica | Numerador | Denominador |
|---|---|---|
| `rywRate` | Leituras com piso `Req.own` em que a versão servida é < `Req.own`. `Req.own` é a versão de `ownWrites[k]` **no instante em que a leitura foi emitida** pelo cliente; os retries herdam o piso (revisão R1). | Leituras bem-sucedidas em banco que têm `Req.own` |
| `monotonicRate` | Leituras em que a versão servida é < `seen[k]` da sessão (depois da comparação, `seen[k] = max(seen[k], servida)`) | Leituras bem-sucedidas em banco de chaves que a sessão já tinha lido |
| `primaryReadRate` | Leituras concluídas em `db` sem `replicaOf` | Leituras concluídas em qualquer `db` |

- A classificação acontece em `afterWork` do `db` que serviu a leitura, como o `staleRate` hoje. Leitura que falha ou cai não entra.
- As três métricas, e as versões por nó, somam os eventos de leitura numa **janela móvel de `windowMs`**, como `p95` e `errorRate`. O `staleRate` continua como delta entre snapshots, para não mudar nenhum número existente (revisão R2).
- `primaryReadRate` vale também sem sessão. Se isso mudar algum número existente, é bug.
- Opcional: `NodeMetrics` de réplica ganha `ryw` e `monotonic` por nó, para o inspetor.
- `MetricKey` cresce sozinho. `src/lib/metrics.ts` precisa das três entradas (rótulo, hint, `fmt` em %, `level`), com limiares **a calibrar no simulador**. Rótulos sugeridos: "Escrita própria sumida", "Voltas no tempo", "Leituras no primário".

### 2.6 Testes que o Simulador entrega

1. **Regressão:** cenários sem `sessions` e sem os parâmetros novos produzem snapshots idênticos aos de antes da mudança, por exemplo todos os passos de `replicacao` com a mesma seed.
2. `lagMs = 0` em todas as réplicas: `rywRate = 0` e `monotonicRate = 0`.
3. Todas as réplicas com o mesmo `lagMs` fixo e `round-robin`: `monotonicRate = 0`, porque a posição só avança.
4. Atrasos diferentes e `round-robin`: `monotonicRate > 0`. Os mesmos atrasos com `sticky` e nenhuma réplica fora: `monotonicRate = 0`.
5. `followReadMs < lagMs` e `rywMode = off`: `rywRate > 0`. Com `primary-window` e `rywWindowMs ≥ maior lagMs`: `rywRate = 0`. Isso é exato, porque o commit precede o ack e o piso é fixado na emissão (R1). Pela revisão R3, uma janela que só cobre `followReadMs` + rede também zera o `rywRate` no cenário em que as releituras são só as de acompanhamento.
6. `caught-up`: `rywRate = 0`, e `primaryReadRate` menor que em `primary-window` com janela = maior atraso, no mesmo cenário.
7. `sticky` com uma réplica fora: sem erros de leitura, e só as sessões dela trocam de réplica.
8. `primary-window` com o primário fora: as leituras dentro da janela falham com `down`.
9. Determinismo: a mesma seed dá o mesmo resultado com sessões.

### 2.7 Fora do escopo do motor

- Quórum, replicação sem líder, replicação síncrona e semissíncrona.
- Carga de escrita nas réplicas (o limite conhecido continua).
- Token causal completo (escrita mais leituras) e consistência causal entre sessões.
- Conflito de escrita, multi-líder, CRDT, linearizabilidade e consenso.
- Cache como fonte de leitura velha. O `Cache` não participa das métricas de sessão; o cenário da lição não usa cache.
- Descoberta realista da posição da réplica (atraso de polling).

## 3. Controles ao vivo e desafios

Todos os números de cenário (rps, `writeRatio`, `sessions`, `zipf`, atrasos, faixas dos sliders) estão **a calibrar no simulador** pelo SSD Conteúdo. O cenário-base é o `cluster` de `replicacao`: `users → app → (réplicas r1..r3, primário)`.

| # | Controles | `watch` sugerido | Cenário (orientação) |
|---|---|---|---|
| 1 | slider `users.followReadMs`, slider `r1.lagMs` | `rywRate`, `staleRate`, `p95` | Muitas sessões, poucas escritas por sessão, `followReadMs` menor que o atraso. |
| 2 | select `app.rywMode` (`off`, `primary-window`), slider `app.rywWindowMs` | `rywRate`, `primaryReadRate`, `p95` | O mesmo do passo 1. |
| 3 | slider `app.rywWindowMs` | `rywRate`, `primaryReadRate`, `p95` | `rywMode = primary-window` e janela inicial 0. |
| 4 | select `app.rywMode` (3 opções), slider `users.followReadMs`, slider `r1.lagMs` (ou das três réplicas) | `rywRate`, `primaryReadRate` | O mesmo do passo 2, começando com a janela do passo 3. A faixa de `followReadMs` precisa passar da janela e ficar abaixo do atraso. |
| 5 | sliders `r1/r2/r3.lagMs` | `monotonicRate`, `staleRate` | Poucas sessões, `zipf` alto (a sessão relê chaves quentes), atrasos diferentes. |
| 6 | select `app.readRouting` | `monotonicRate`, `p95`, `rywRate` | O mesmo do passo 5, com atrasos fixos. |
| 7 | `down` r1, r2, r3 | `monotonicRate`, `p95`, `errorRate` | `sticky` ligado, atrasos fixos. |
| 8 | select `app.rywMode`, select `app.readRouting` | `rywRate`, `monotonicRate`, `primaryReadRate`, `p95` | Poucas sessões, que escrevem com frequência, e atrasos diferentes. |

### Desafio do passo 3: "A janela certa"

- **Meta:** ninguém perde a própria escrita, sem transformar o primário no banco de leitura.
- **Condições:** `rywRate < L1` **e** `primaryReadRate < L2` **e** `p95 < L3`. L1, L2 e L3 a calibrar.
- **Começa não resolvido:** a janela começa em 0, então `rywRate` é alto.
- **A janela máxima do slider precisa falhar** em `L2` ou `L3`. É isso que força o aluno a dimensionar pelo tempo da releitura, e não só a empurrar o slider até o fim.
- **Dimensionamento (R3):** basta a janela cobrir `followReadMs` mais a rede e o serviço até a leitura chegar ao app. Não precisa cobrir o atraso todo. A regra geral é: janela ≥ o menor entre o atraso e o tempo durante o qual o usuário ainda relê o que escreveu.
- **`solution`:** `[{ node: 'app', param: 'rywWindowMs', value: <≥ followReadMs + folga de rede, a calibrar> }]`. `followReadMs` fica fixo no passo 3 e não é controle: se fosse, o aluno "resolveria" atrasando a releitura para depois do atraso.

### Desafio do passo 8: "Sessão consistente e barata"

- **Condições:** `rywRate < L4` **e** `monotonicRate < L5` **e** `primaryReadRate < L6`. Valores a calibrar.
- **Começa não resolvido:** `rywMode = off` e `round-robin`.
- **Precisa falhar:** `primary-window` + `sticky` (estoura `L6` com poucas sessões que escrevem muito) e `caught-up` + `round-robin` (estoura `L5`).
- **`solution`:** `[{ node: 'app', param: 'rywMode', value: 'caught-up' }, { node: 'app', param: 'readRouting', value: 'sticky' }]`.
- **Atenção na calibração:** `caught-up` + `sticky` ainda deixa violações monotônicas residuais. Quando a réplica fixa não está em dia, a leitura vai para outra mais adiantada, e a volta para a fixa pode ler uma chave mais antiga. O `L5` precisa de folga para isso, e o texto deve citar o caso, que leva ao token causal.

As métricas de razão oscilam quando o denominador é pequeno. O teste de desafio confere a cada 500 ms durante `holdMs`, então prefira margens folgadas e, se precisar, um `windowMs` maior no cenário.

## 4. Custo de cada técnica e alternativas descartadas

### Custos (todos devem aparecer medidos ou num callout)

| Técnica | Custo | Como o aluno vê |
|---|---|---|
| Janela de leitura no primário | A carga de leitura no primário cresce com (sessões que escreveram) × janela, e ele já carrega todas as escritas. A janela mais barata depende de **prever quando o usuário relê** (R3). Se ele reler depois da janela e antes de a réplica alcançar, a violação volta; a janela segura é o atraso inteiro, e ela custa mais. As leituras da sessão passam a depender do primário estar no ar. | `primaryReadRate` e `p95` sobem com a janela; aumentar `followReadMs` além da janela (passo 4) traz o `rywRate` de volta; derrubar o primário gera erros de leitura dentro da janela. |
| Réplica em dia (`caught-up`) | O app precisa conhecer a posição de cada réplica e carregar um token de versão por sessão (cookie ou header). Quando todas as réplicas atrasam, tudo cai no primário. Sozinha, não garante leituras monotônicas. | Aumentar o atraso de todas as réplicas faz o `primaryReadRate` subir; o `monotonicRate` continua > 0 com rodízio. |
| Sessão fixa (`sticky`) | Carga desigual quando há sessões pesadas. Quando a réplica cai, as sessões migram, e há pico de violação e de carga na vizinha. Não dá read-your-writes. Atrapalha o rebalanceamento. | Uso desigual das réplicas no diagrama; pico de `monotonicRate` ao derrubar uma réplica; `rywRate` inalterado. |
| Não fazer nada (consistência eventual) | O usuário vê o próprio dado sumir e voltar. É barato e às vezes basta. | Passos 1 e 5. |

### Alternativas descartadas para esta lição

- **Quórum R+W>N.** Exige replicação sem líder, escrita espalhada por N nós, espera por W confirmações e leitura de R nós com escolha da versão mais nova. Isso esbarra justamente no limite "réplicas não recebem escrita" e dobra o tamanho da mudança no motor. É um salto grande demais depois de `replicacao`, que é com líder. **Proposta:** uma lição futura própria ("Replicação sem líder e quórum").
- **Replicação síncrona e semissíncrona.** O custo já é dito em `replicacao`, e o motor não a modela. Entraria naturalmente junto com o quórum, porque é o mesmo mecanismo de esperar confirmações.
- **Recorte em níveis formais** (linearizável, sequencial, causal, eventual). É abstrato demais para 4 a 8 passos e não tem como ser medido no motor atual sem consenso.
- **Só read-your-writes, em 4 passos.** Cabe, mas repete demais a citação de `replicacao`. A leitura monotônica é o conceito novo que mostra que "consistência" não é um eixo só.
- **Métricas por grupo (`group`) em vez de sessão.** O `byGroup` já existe, mas grupos são poucos e fixos. Read-your-writes é por usuário, e com grupos a violação ficaria diluída e errada.
- **Registrar a escrita da sessão no ack do cliente.** Seria mais fiel, mas obriga a carregar a versão em `Reply` e mexe em todos os nós. O commit no primário dá a mesma conclusão didática, com a diferença de alguns milissegundos de rede.

## 5. Ordem de entrega

1. **SSD Simulador:** seção 2 inteira (`types.ts`, `engine.ts`, entradas em `metrics.ts` com limiares provisórios) e os testes da seção 2.6. Critério para seguir: `npm test` verde, com o teste de regressão provando que nenhuma lição existente mudou.
2. **SSD Conteúdo:** pode rascunhar o texto, o quiz (3 perguntas ou mais, uma delas sobre `caught-up` não garantir leituras monotônicas) e o glossário em paralelo ao passo 1. A calibração de cenários e desafios só depois dele. Termos novos sugeridos: `leituras monotônicas`, `sessão fixa`, `posição de replicação`, e `quórum` só se o texto citar. Reusar `read-your-writes`, `consistência eventual` e `leitura velha` do glossário de `replicacao`, sem redefinir. Inclui o slug em `ORDER` e calibra os limiares de `metrics.ts` junto com o Simulador.
3. **SSD Laboratório:** depois do passo 1, em paralelo ao Conteúdo. Confirmar que mudar `rywMode`, `readRouting` e `rywWindowMs` ao vivo funciona sem reiniciar, que o inspetor mostra os parâmetros e métricas por nó novos, e a 7ª topologia "Réplicas e sessões" da seção 6, que entra nesta entrega. Os valores iniciais da topologia são calibrados junto com o Conteúdo.
4. **SSD QA:** por último, só leitura. `npm test` e `npm run build`, as regras de conteúdo, o desafio que começa não resolvido e é resolvido pela `solution`, os dois "precisa falhar" da seção 3, os controles ao vivo no navegador e o deep link `/licoes/consistencia#passo-N`.

O SSD Interface só entra se os rótulos novos não couberem no painel de métricas. Não está previsto.

## 6. Topologia 7 do Laboratório: "Réplicas e sessões"

Usa só os parâmetros da seção 2 e os que já existem. Ela entra em `PRESETS` de `src/components/Lab.tsx`.

- **id:** `sessoes`. **Nome:** "Réplicas e sessões". **Blurb** (texto do Conteúdo), na linha de: "Cada usuário vê a própria escrita? Janela no primário, réplica em dia e sessão fixa."
- **Estado inicial:** sem nenhuma garantia (`rywMode = off`, `round-robin`), para que as duas violações apareçam ao abrir.

### Nós e parâmetros iniciais

| Nó | Tipo | Parâmetros iniciais | Posição |
|---|---|---|---|
| `users` | `client` | `target: 'app'`, `rps`, `writeRatio`, `keys`, `zipf`, `sessions`, `followReadMs`, todos a calibrar. Orientação: poucas sessões que escrevem com frequência, `zipf` alto e `followReadMs` menor que o atraso de `r1`. | `COL.client` |
| `app` | `server` | `readFrom: ['r1', 'r2', 'r3']`, `writeTo: 'p'`, `readRouting: 'round-robin'`, `rywMode: 'off'`, `rywWindowMs: 0`, `concurrency` folgada (a calibrar: o gargalo não deve ser o app). | `COL.app` |
| `p` | `db` | Rótulo "Primário". `serviceMs` e `concurrency` a calibrar. | `COL.cache` |
| `r1`, `r2`, `r3` | `db` | `replicaOf: 'p'` e `lagMs` **diferentes e crescentes** (`r1` < `r2` < `r3`, valores a calibrar). Com atrasos iguais não há violação monotônica, e a topologia perde o motivo. `serviceMs` e `concurrency` iguais aos do primário. | `COL.data`, `spread(3, 150)` |

Sem LB na frente do app, como no cenário da lição, para que a sessão fixa não se confunda com afinidade no balanceador.

### Controles no inspetor (`controlsFor`)

O que já existe continua: os sliders do `client`, `server` e `db`, o `lagMs` em réplica e o `down`. Entram três acréscimos condicionais, para que as outras 6 topologias não mudem:

| Nó | Condição | Controles novos |
|---|---|---|
| `client` | `params.sessions` definido | slider `followReadMs` "Recarregar depois de salvar" (faixa a calibrar, 0 = desligado) |
| `server` | `params.readFrom` não vazio **e** algum `client` do cenário com `sessions` | select `readRouting` (`round-robin` "Rodízio", `sticky` "Sessão fixa"); select `rywMode` (`off` "Sem garantia", `primary-window` "Janela no primário", `caught-up` "Réplica em dia"); slider `rywWindowMs` "Janela no primário" (faixa a calibrar) |
| réplica `db` | o Simulador expõe `ryw` e `monotonic` por nó (opcional da 2.5) | linhas novas em `InspectorStats`: "Escrita própria sumida" e "Voltas no tempo" |

- `sessions` **não** vira controle. Mudar o número de sessões ao vivo reaproveita ids e mistura o estado delas. Fica fixo na topologia.
- A condição do `server` exige acesso ao cenário. `controlsFor` passa a receber o cenário ou um sinalizador; a forma fica com o Laboratório.
- A topologia `replicas`, que já existe, tem `readFrom` mas não tem `sessions`, então não ganha controles novos. Sem sessão, eles não teriam efeito (2.4).

### Métricas no painel (`metricsFor`)

Quando algum `client` tem `sessions`, a lista passa a ser, nesta ordem e dentro do teto de 7: `p95`, `errorRate`, `rywRate`, `monotonicRate`, `primaryReadRate`, `staleRate` e `throughput`. As outras topologias mantêm a lista atual.

### Falhas injetáveis

Todas usam o `down` que já existe, mais a degradação pelo slider de atraso. Nenhum mecanismo novo de falha.

| Falha | Como | O que deve aparecer |
|---|---|---|
| Réplica cai | `down` em `r1`, `r2` ou `r3` | Em `sticky`, só as sessões dela migram: pico de `monotonicRate` e carga extra na próxima réplica viva. Em rodízio, as outras absorvem a carga. |
| Primário cai | `down` em `p` | Todas as escritas falham. Em `primary-window`, as leituras dentro da janela falham com `down`. Em `caught-up`, falham as leituras sem réplica em dia. `errorRate` sobe. |
| Atraso dispara | slider `lagMs` de uma réplica | Em `primary-window` com janela menor que o novo atraso, o `rywRate` volta. Em `caught-up`, o `primaryReadRate` sobe. Aumentar o atraso ao vivo pode gerar voltas no tempo mesmo em `sticky` (2.2). |
| App cai | `down` em `app` | Tudo falha. É só o ponto único de falha; não é o foco da topologia. |

### Aceite do Laboratório

- As 6 topologias existentes mantêm controles e métricas idênticos.
- Trocar `rywMode`, `readRouting`, `rywWindowMs` e `followReadMs` ao vivo muda as métricas sem reiniciar a simulação.
- Abrir a topologia mostra `rywRate > 0` e `monotonicRate > 0`. A combinação `caught-up` + `sticky` derruba as duas, com o resíduo da seção 3.

## Consequências

- O motor ganha a noção de sessão, que também serve a lições futuras: quórum, sessão em balanceador, rate limit por usuário.
- O primário passa a guardar um histórico curto por chave. O custo de memória é limitado pela poda, mas é novo.
- Três métricas novas no catálogo. O painel de métricas cresce, e os limiares dependem de calibração.
- A lição depende do motor: o Conteúdo não fecha a calibração antes do Simulador.

## Revisões depois da implementação (2026-11-18)

O SSD Simulador implementou a seção 2 com dois desvios da 2.5. Os dois foram revisados contra `src/lib/sim/engine.ts` e `types.ts`; `npx vitest run src/lib/sim` passou com 84 testes.

- **R1, aceito. Piso do `rywRate` fixado na emissão (`Req.own`).** Read-your-writes promete as escritas que a sessão fez *antes* de ler. Uma escrita que comita enquanto a leitura está em voo não entra nessa promessa. Fixar o piso na emissão torna exatos o teste 5 e o `caught-up`; classificar com `ownWrites` no `db` contaria violações falsas. Os retries herdam o piso da primeira tentativa, o que é aceito: é a mesma leitura lógica.
- **R2, aceito. Janela móvel de `windowMs` para as 3 métricas novas.** O delta entre snapshots depende da cadência (player e teste chamam `snapshot` em ritmos diferentes) e oscila muito com denominador pequeno. A janela móvel é a mesma regra de `p95` e `errorRate` e deixa o `holdMs` dos desafios estável. Custo aceito: a métrica reage a uma mudança de controle com até `windowMs` de atraso, e não é comparável ponto a ponto com o `staleRate`, que segue como delta. O Conteúdo deve comparar as duas no passo 1 só depois de estabilizar.
- **R3, achado que muda o recorte.** No modelo, as releituras da própria chave vêm quase todas do `followReadMs`. Por isso a janela no primário só precisa cobrir o tempo até a releitura, e não o atraso todo. Isso é verdade também fora do simulador: a janela protege o intervalo em que o usuário relê **e** a réplica ainda não alcançou. Mudanças aplicadas acima:
  - o passo 3 passa a ensinar a dimensionar a janela pela releitura;
  - o passo 4 ganha o slider `followReadMs`, para mostrar que a janela barata é frágil e que `caught-up` não depende de prever o usuário;
  - a solução do desafio do passo 3 passa a ser "≥ `followReadMs` + folga";
  - o custo da janela na seção 4 passa a ser "prever o usuário".

  O que não muda: o motor e os testes, porque uma janela ≥ maior atraso continua zerando o `rywRate`.

## Decisões

Tomadas pelo Gustavo em 2026-11-18 e repassadas pelo SSD Orquestrador:

1. **Quórum e replicação síncrona ficam para uma lição futura própria.** Esta lição não os cobre, e o motor desta entrega não os modela (2.7).
2. **A lição entra em `ORDER` logo depois de `replicacao`**, antes de `filas`.
3. **Oito passos com dois desafios**, como na seção 1.
4. **O Laboratório ganha a 7ª topologia "Réplicas e sessões" nesta entrega**, especificada na seção 6.

## Não verificado

- Nenhum número foi rodado no simulador; todo valor de cenário e de limiar está a calibrar.
- Li `Lab.tsx` (topologias, `controlsFor`, `metricsFor`, inspetor), mas não `useSimulation.ts` nem `lessons.test.ts` inteiros. Que `setParam` com string altera o roteamento ao vivo está inferido pelo código de `Controls.tsx` e do motor, não testado.
- Não medi o custo de desempenho do rastreamento de sessão em cenários grandes.
- Não rodei um cenário próprio para confirmar R3. O achado vem do Simulador e da leitura de `routeRead`, onde a janela conta a partir do commit e a releitura sai `followReadMs` depois do ack.
