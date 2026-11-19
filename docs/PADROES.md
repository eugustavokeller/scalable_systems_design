# Padrões do projeto

## Arquitetura

```
src/
  lib/sim/          motor de simulação (TS puro, sem DOM, 100% testável)
    engine.ts       Sim + nós (Station, LoadBalancer, Cache, Queue, Limiter, Client)
    types.ts        NodeSpec, Scenario, Snapshot, MetricKey
  lib/metrics.ts    catálogo de métricas: rótulo, formato, limiares bom/atenção/ruim
  lib/progress.ts   progresso em localStorage (versionado, à prova de storage bloqueado)
  course/
    curriculum.ts   capítulos + ORDEM das lições
    builders.ts     construtores de nós com posições padronizadas
    lessons/*.ts    uma lição por arquivo
    glossary/*.ts   termos por lição
    lessons.test.ts validador de conteúdo
    missions.ts     missões do Laboratório: início, metas e solução de referência (missions.test.ts)
  components/       ilhas React (player, laboratório, busca, diagrama)
    labEditor.ts    funções puras do modo "Montar" do Laboratório (adicionar, ligar, remover, layout, avisos, link e arquivo)
  pages/            rotas Astro (HTML estático)
  styles/           tokens.css (design tokens) + global.css (componentes)
```

Regra de dependência: `lib/sim` não importa nada do projeto, `course` importa só `lib`, e `components` importa ambos.

## Testes

- `npm test` (Vitest): motor, lições (desafios pela regra do player), missões e editor do Laboratório.
- `npm run test:e2e` (Playwright, sobre o site construído): toda lição abre, simula e não tem erro no console; um desafio e uma missão se resolvem pela solução mostrada; montar e compartilhar topologia por link; glossário. Se o Chromium baixado pelo Playwright não bater com a versão instalada, aponte `PW_CHROMIUM_PATH` para um Chromium existente.
- **Simulação na thread principal, de propósito.** Medido em 2026-11-19: a topologia mais pesada (12 servidores a 1.000 pedidos/s) custa ~0,2 ms de simulação por quadro (pior caso ~4 ms). Mover o motor para um Web Worker exigiria serializar snapshots e controles a cada quadro para ganhar menos de 1 ms; não compensa. Se uma topologia futura passar de ~8 ms por quadro, a fronteira natural é `useSimulation`.

## Acesso pago e conteúdo protegido

- Com `PUBLIC_PAYWALL=1`, `npm run build` roda `scripts/split-lessons.mjs` antes do `astro build`: ele gera `src/course/generated/<slug>.ts` (fora do git). Lições grátis reexportam a lição inteira; nas pagas, os passos depois de `PREVIEW_STEPS` viram stubs (`locked: true`, só tipo e título) e o quiz sai. O alias `@lesson-modules` (em `astro.config.mjs`) faz o site usar essas versões; dev e testes usam as completas.
- Depois do build, `--bundle` empacota cada lição paga completa em `dist/conteudo/<slug>.js`. O servidor só entrega esses arquivos com sessão que tem acesso (Caddy `forward_auth` → `GET /api/acesso`), e o player os carrega com `import()` quando o aluno tem acesso.
- Regras novas de lição: todo passo é um objeto literal dentro de `steps` em `export const lesson = { ... }` (o script lê o AST). Texto pago fica dentro do passo; constantes fora dele vão para o bundle público.
- `src/course/split.test.ts` confere que nenhuma prévia leva parágrafo, meta de desafio ou explicação do quiz dos passos pagos; `e2e/paywall.spec.ts` (com `PUBLIC_PAYWALL=1`) confere o bundle servido e o carregamento para quem tem acesso.

## Escrevendo uma lição

1. Crie `src/course/lessons/<slug>.ts` exportando `lesson: Lesson`.
2. Adicione o slug em `ORDER` (`curriculum.ts`).
3. Crie `src/course/glossary/<slug>.ts` com os termos novos que usar em `[[termo]]`.
4. Rode `npm test`.

### Anatomia de um passo

```ts
{
  kind: 'desafio',                      // problema | solucao | tecnica | experimento | desafio
  title: 'Adapte-se à carga real',
  body: ['Texto com **ênfase**, `código` e [[termo do glossário]].'],
  callout: { kind: 'dica', text: '…' }, // alerta | dica | ideia
  scenario: { nodes: [users('users', { target: 'lb', rps: 150 }), lb('lb', { targets: ['a','b','c'] }), ...pool(3)] },
  watch: ['p95', 'errorRate', 'throughput'],
  controls: [{ type: 'select', node: 'lb', param: 'strategy', label: 'Estratégia', options: [...] }],
  challenge: {
    goal: 'p95 < 200 ms sem erros',
    conditions: [{ label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 }],
    holdMs: 4000,
    solution: [{ node: 'lb', param: 'strategy', value: 'least-conn' }],
  },
  script: [{ at: 2000, label: 'Servidor A caiu', run: (sim) => sim.setDown('a', true) }],
  resources: ['a'],                    // opcional: barras de CPU, RAM, rede e disco do nó na narrativa
}
```

### Regras de conteúdo (verificadas por teste)

- 4 passos ou mais e 3 perguntas de quiz ou mais, cada uma com exatamente uma resposta certa e um `why`.
- Todo controle e todo `highlight` aponta para um nó que existe.
- Todo desafio **não começa resolvido** e **é resolvido pela `solution`**, mantendo as condições por `holdMs`.
- O player limita o hold a `PLAYER_HOLD_MS` (2,5 s, `src/course/types.ts`; `playerHoldMs(ch)` dá o valor de um desafio). O teste julga também por essa regra, rodando o `script` do passo e entregando snapshots como o player: o estado inicial e cada resposta em `wrong` (respostas plausíveis, incluindo `[]`) **não podem** resolver o desafio, e a `solution` tem que resolver. Se o sistema saudável antes de uma falha do `script` já cumpre as metas, acrescente uma condição que só vale depois dela (ex.: `s.t >= instante`).
- Todo `[[termo]]` existe no glossário, e nenhum termo é definido em dois arquivos.

### Regras editoriais

- Um conceito por passo. Comece pelo problema e só depois mostre a solução.
- Diga o que observar: “aumente a carga e veja o p95”.
- Seja crítico: toda técnica tem custo. Escreva qual é.
- Calibre números rodando o simulador, nunca de cabeça. Prefira margens folgadas nos desafios.
- Texto original. Não copie de cursos existentes.

## Simulador: referência rápida

| Nó | Parâmetros principais | Padrões |
|---|---|---|
| `client` | `rps`, `writeRatio`, `heavyRatio`, `keys`, `zipf`, `timeoutMs`, `retry`, `maxAttempts`, `netMs`, `sessions`, `followReadMs` | 60 rps, timeout 2 s, sem retry; sem `sessions` e com `followReadMs` 0 |
| `server` / `db` / `worker` | `concurrency`, `serviceMs`, `queueLimit`, `downstream`, `downstreamKinds`, `callTimeoutMs`, `callConcurrency`, `stallRatio`, `stallMs`, `fanout`, `fanoutCount`, `hedgeMs`, `breaker*`, `fallback`, `shards`, `shardCount`, `shardStrategy`, `replicas`, `writeQuorum`, `readQuorum`, `readRepair`, `readFrom`, `writeTo`, `replicaOf`, `lagMs`, `readRouting`, `rywMode`, `rywWindowMs` | servidor: 4 × 40 ms ≈ 100 rps; `readRouting` `round-robin`, `rywMode` `off`, `rywWindowMs` 0 |
| `lb` | `targets`, `strategy` (inclui `failover`: primeiro alvo saudável), `healthChecks`, `autoscale`, `asMin`, `asMax`, `asTarget`, `asBootMs`, `asCooldownMs` | round robin, sem health check, sem autoscaling |
| `cache` | `capacity`, `ttlMs`, `downstream` | 200 itens, TTL 30 s, LRU |
| `queue` | `worker`, `maxBacklog`, `visibilityMs` | entrega at-least-once, sem prazo de confirmação |
| `limiter` | `enabled`, `perClientRps`, `burst`, `downstream` | token bucket por cliente |

- **Dependências** (`server`, ADR 0002): `downstreamKinds` limita quais tipos de pedido descem ao `downstream` (ex.: `['heavy']`); os outros terminam no nó. `callTimeoutMs` libera a vaga e falha com `timeout` se o próximo salto não responder a tempo (a dependência não cancela o trabalho). `breaker` liga o circuit breaker por próximo salto: abre quando as falhas na janela `breakerWindowMs` (2 s) passam de `breakerThreshold`% (50) com pelo menos `breakerMinCalls` (20) chamadas, fica `breakerOpenMs` (3 s) recusando na hora com `open`, e no meio aberto deixa passar `breakerProbes` (3) sondas. `fallback` troca a falha do próximo salto por uma resposta `ok` degradada depois de `fallbackMs` (2 ms). Sem nenhum desses parâmetros, a chamada é o `send` de sempre.
- Métricas: `degradedRate` (fração das respostas ok que foram degradadas, `null` sem `fallback` em nenhum nó); por nó, `breaker` (estado) e `breakerOpens` (aberturas na janela).
- **Recursos** (ADR 0009): `vcpu` + `cpuShare` (contenção de CPU), `ramGb` + `memPerReqMb`/`baseRamGb`/`itemKb` (swap 4× acima de 100%), `netMbps` + `client.respKb` (envio cresce por 1 ÷ (1 − uso)) e `diskIops` (`db`; espera por 1 ÷ (1 − uso), até 20×). Cada um só tem efeito quando declarado. `NodeMetrics.res` traz o uso (CPU sempre, com vcpu = vagas por padrão) e `bottleneck` aponta o recurso ≥ 85% em máquinas declaradas. O inspetor mostra as barras (`ResourceBars`). Com `ramGb`, o cache guarda no máximo `(ramGb − baseRamGb) ÷ itemKb` itens (descarta como um `maxmemory`). `machine` aplica um tamanho do catálogo `src/lib/sim/machines.ts` (vCPU, RAM, rede, disco e custo); valores declarados no cenário vencem, e trocar de máquina ao vivo não os sobrescreve. Seletor com mais de 4 opções vira lista suspensa.
- **Fan-out e cauda** (ADR 0007): `stallRatio` sorteia uma pausa de `stallMs` em parte dos pedidos (só consome o RNG quando > 0). `fanout` faz o `server` chamar em paralelo os `fanoutCount` primeiros nós da lista e responder quando todos respondem. `hedgeMs` manda uma segunda cópia de cada chamada sem resposta nesse prazo e usa a primeira. Métrica: `hedgeRate`. Alvos além do `fanoutCount` (e os workers das filas entre eles) aparecem como "sem uso" e não custam.
- **Bulkhead** (ADR 0006): `callConcurrency` limita as chamadas simultâneas ao próximo salto; a excedente falha na hora com `full` (e passa pelo `fallback`). Métrica por nó: `rejected` (recusas/s).
- **Shards** (`server` com `shards`, ADR 0003): o nó vira roteador e manda cada pedido ao dono da chave entre os `shardCount` primeiros `shards` (`hash-mod`, `consistent` com 64 nós virtuais, ou `range` sobre `keySpace`). Shards fora de uso não recebem carga, não custam e aparecem como "sem uso". `client.scatterRatio` transforma essa fração das leituras em buscas sem chave: vão a todos os shards em uso, como pedido `heavy`, e terminam quando o último responde. Métricas: `shardSkew` (mais carregado ÷ média), `movedRate` (fração das chaves que trocou de dono na última mudança de configuração) e `scatterP95`.
- **Quórum** (`server` com `replicas`, ADR 0004): o nó vira coordenador sem líder. Escrita ganha uma versão nova, vai às N réplicas e é confirmada com `writeQuorum` (padrão: maioria) respostas ok; leitura vai às N, responde com `readQuorum` respostas e devolve a maior versão. Uma réplica fora perde as escritas do período e só se conserta com `readRepair` (depois que as N respondem a uma leitura, reescreve a versão mais nova nas atrasadas). Métrica: `quorumStaleRate`, leituras que devolveram versão menor que a última escrita já confirmada ao cliente quando a leitura começou.
- **Pub/sub** (ADR 0008): um `server` com `fanout` para várias filas publica o evento em todas (a fila confirma em `enqueueMs`). Cada fila expõe `jobP95` (p95 do tempo do job só dela).
- **Efeitos e idempotência** (ADR 0005): um efeito é uma escrita concluída num `db` ou um job concluído num `worker` (cópias de quórum não contam), contado por operação lógica (`origin|logicalId`, herdado por retries e pelas mensagens que um pedido enfileira). `idempotent` num `db`/`worker` faz a repetição concluir ok sem novo efeito, pelo prazo `dedupTtlMs`. `queue.visibilityMs` devolve o job à fila se o worker não confirmar no prazo (o original continua). Métrica: `duplicateRate`.
- **Sagas** (`server` com `pipeline`): `failRatio` em uma etapa recusa parte dos pedidos por regra de negócio. Com `compensate`, uma falha na etapa k chama de novo as etapas anteriores, em ordem inversa, como compensação (que não falha por regra, só por o nó estar fora). `sagaOrder` ("a,b,c") troca a ordem ao vivo. Métricas: `inconsistentRate` e `compensationRate`.
- **Sistemas com IA**: `client.tokensOut` sorteia tokens de saída por pedido. `server.batchMax` > 0 vira servidor de modelo: cada vaga é uma GPU (o custo é por GPU) que roda um lote por vez; o lote sai cheio ou depois de `batchWaitMs`, dura `prefillMs` + maior resposta × `msPerToken` × (1 + 4% por pedido extra), e `maxTokens` corta respostas. `pipeline` chama etapas em sequência; `limiter.perClientTokens` limita por tokens. Métricas: `tokenRate`, `costPerMTok`, uso de GPU nas barras.
- **Tamanho dos dados** (`db`): com `rows`, a consulta soma ~2 µs por linha (varredura, O(n)) ou, com `indexed`, ~0,1 ms × log2(linhas) (índice, O(log n); escrita paga o dobro para atualizar o índice). `server.callsPerRequest` faz N chamadas em sequência ao próximo salto (N+1).
- **SLO** (`scenario.slo = { latencyMs, target, budgetWindowMs }`): um pedido é bom se deu certo em até `latencyMs`. Métricas: `sloGood` (bons na janela das métricas), `burnRate` ((1 − bons) ÷ (1 − alvo)) e `budgetLeft` (orçamento restante na janela do orçamento; negativo = SLO quebrado). `null` sem SLO.
- **Pool de conexões** (`server`): `poolSize` > 0 reaproveita conexões; acima dele, o pedido espera na fila do pool até `poolWaitMs` (1 s) e falha com `timeout`. Sem pool, `connectMs` soma o custo de abrir conexão a cada chamada. `db.maxConnections` recusa acima do limite, e pools que somam mais que ele ficam com o que sobrou, na ordem do cenário (às vezes nada). `NodeMetrics.pool = { busy, size, waiting }`, mostrado nas barras de recursos.
- **Autoscaling** (`lb` com `autoscale`): usa só os `on` primeiros `targets`. A cada `asEveryMs` (1 s) mede a utilização média dos ligados e quer `ceil(on × uso ÷ asTarget)`, entre `asMin` e `asMax`. Sobe com atraso de `asBootMs` (iniciando custa, mas não atende); desce direto para o necessário depois de `asCooldownMs` (20 s). O mínimo já está ligado no início. Desligados não custam. `NodeMetrics.scaled = { on, booting }`.
- **Distância:** `linkMs` num nó interno define a latência de ida para o próximo salto (padrão 1 ms); ex.: borda da CDN → origem em outro continente.
- **Painel por grupo:** `watch` aceita `métrica@grupo` (`errorRate`, `p50`, `p95` ou `throughput`) para mostrar um grupo de clientes (`group` do nó). Rótulos dos grupos em `GROUP_LABEL` (`src/lib/metrics.ts`).
- **Sessões** (só com `client.sessions`): cada requisição lógica ganha um usuário `0..sessions-1`, sorteado num RNG separado da seed (não desloca o RNG principal). Sem `sessions`, `rywRate` e `monotonicRate` são `null` e os parâmetros do server abaixo não têm efeito.
- `followReadMs` > 0: toda escrita **confirmada** agenda uma leitura da mesma chave e da mesma sessão. Ela é uma requisição normal e soma carga: carga real ≈ `rps × (1 + writeRatio × fração confirmada)`. O texto da lição diz isso ou o `rps` compensa.
- `readRouting` (`server` com `readFrom`): `round-robin` ou `sticky` (réplica `readFrom[sessão % n]`; se estiver fora, a próxima viva em ordem circular; sem sessão, rodízio).
- `rywMode` (`server` com `readFrom`): `off`; `primary-window` (lê do `writeTo` por `rywWindowMs` depois da última escrita commitada da sessão, **mesmo com o primário fora**, e então falha com `down`); `caught-up` (primeira réplica viva, na ordem do roteamento, com posição `now − lagMs` ≥ a última escrita da sessão; sem nenhuma, o primário). `caught-up` sozinho não dá leituras monotônicas.
- A réplica enxerga as escritas com `now − ts ≥ lagMs`. O primário guarda um histórico curto de versões por chave (poda por idade > maior `lagMs` + 1 s e teto de 64 entradas); aumentar `lagMs` ao vivo faz a réplica "voltar no tempo".
- Métricas (frações 0..1 na janela móvel `windowMs`, `null` sem denominador): `rywRate` = leituras de chave que a sessão já escrevera (no instante em que emitiu a leitura) e que serviram versão mais velha; `monotonicRate` = releituras da mesma chave pela sessão que serviram versão mais velha que a já vista; `primaryReadRate` = leituras concluídas em db sem `replicaOf` ÷ leituras em qualquer db (vale sem sessão). Réplicas expõem `ryw` e `monotonic` por nó.
- Limites do estado de sessão: 20 000 sessões (as menos usadas caem), 120 s sem uso, 256 chaves por sessão em `ownWrites` e em `seen`. `sessions` não é controle ao vivo.
- Fora do motor: replicação síncrona com líder, token causal completo, cache como fonte de leitura velha.
- O tempo de serviço é metade fixo e metade exponencial, o que dá uma cauda realista.
- O diagrama estica o eixo y quando uma coluna tem nós mais próximos que a altura de um card (ex.: 10 serviços); só afeta o desenho.
- O RNG é determinístico (`seed`), então o mesmo passo reproduz o mesmo resultado.
- As arestas do diagrama são **derivadas** dos parâmetros (`target`, `targets`, `downstream`…) e não precisam ser declaradas.
- Coordenadas: colunas `COL` em `builders.ts`. O diagrama ajusta o enquadramento sozinho.

## Design system

- **Tokens** em `src/styles/tokens.css`. Componentes nunca usam cor literal.
- **Tema escuro e claro**, definidos pelo sistema ou escolhidos manualmente (salvo em `dss:theme`) e aplicados antes da primeira pintura.
- **Semântica de cor**: `--good`, `--warn` e `--bad` são só para estado de métrica e de nó. `--accent` é para ação e foco. Os matizes `--hue-*` identificam o tipo de nó e o capítulo.
- **Tipografia**: Inter para texto e JetBrains Mono para números, rótulos técnicos e código.
- **Movimento**: `--dur-*` e `--ease-*`, zerados com `prefers-reduced-motion`. Os pacotes do diagrama também respeitam essa preferência.
- **Componentes base**: `.btn` (`--primary`, `--sm`, `--lg`), `.iconbtn`, `.chip`, `.card`, `.segmented`, `.switch`, `input[type=range]`, `.callout`, `.metric`, `.chaos__btn`.
- **Acessibilidade**: foco visível, `role=radiogroup` nos seletores, `role=switch`, nós do diagrama focáveis no laboratório, roteiro em texto de cada lição, atalhos que não disparam dentro de campos.
