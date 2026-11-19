# ADR 0002: Lição "Circuit breaker" (falhas em cascata)

- **Status:** proposto (aguarda as decisões do Gustavo, ver "Perguntas em aberto")
- **Data:** 2026-11-18
- **Afeta:** `src/lib/sim` (motor), `src/lib/metrics.ts`, `src/course/lessons/circuit-breaker.ts`, `src/course/glossary/circuit-breaker.ts`, `src/course/curriculum.ts`, `src/components/Lab.tsx`

## 1. Contexto

O capítulo Confiabilidade promete "limites, timeouts e falhas em cascata". Hoje ele tem `rate-limiting` e `timeouts-e-retries`. A segunda mostra:

- por que o **cliente** precisa de timeout;
- retries com backoff e a tempestade de retries;
- a falha metaestável e a saída por fila curta.

O que nenhuma lição mostra, porque o motor não consegue:

- **a cascata em si**: um serviço do meio fica sem capacidade porque espera uma dependência lenta, e passa a falhar também nos pedidos que **nem usam** essa dependência;
- **timeout entre serviços**: hoje só o `client` tem `timeoutMs`. Um `server` espera o `downstream` para sempre, segurando a vaga de `concurrency`;
- **parar de chamar quem está doente**: um retry com backoff ainda manda carga para a dependência. Nada no motor corta as chamadas e testa de vez em quando se ela voltou;
- **resposta degradada** (fallback): hoje toda falha de dependência vira erro para o usuário.

### Recorte didático

A lição trata **isolamento de falhas entre serviços**: como uma dependência lenta derruba quem chama, e as três defesas, cada uma com o seu custo medido.

1. **Timeout na chamada interna.** Libera a vaga, mas cada pedido ainda espera o timeout inteiro, e a dependência continua recebendo carga.
2. **Circuit breaker.** Depois de muitas falhas, para de chamar por um tempo (aberto), depois deixa passar algumas sondas (meio aberto) e volta a fechar se elas derem certo. Falha em ~0 ms e tira a carga da dependência, o que a deixa se recuperar.
3. **Fallback.** Com o circuito aberto, responde algo degradado (frete estimado, recomendação genérica) em vez de erro.

Ela vai além de `timeouts-e-retries` em dois pontos: o timeout passa a ser do **serviço**, não do usuário, e a lição mede o efeito **em quem não depende** da dependência doente.

- **Slug:** `circuit-breaker`. **Capítulo:** `confiabilidade`. **Posição em `ORDER`:** depois de `timeouts-e-retries`, no fim do curso (pergunta 1).
- **Nível:** `avançado`. **Duração:** a calibrar (7 passos).

### Passos

| # | Tipo | Título provisório | Conceito | O que o aluno observa |
|---|---|---|---|---|
| 1 | problema | O frete travou e o catálogo caiu | Falha em cascata | O frete fica lento. Só o checkout depende dele, mas o `errorRate` do catálogo (`byGroup`) sobe junto: as vagas do app estão todas presas esperando o frete. |
| 2 | solucao | Timeout entre serviços | `callTimeoutMs` no app | Com timeout de 300 ms, o catálogo volta. O checkout segue falhando, cada falha custa 300 ms, e o frete continua recebendo toda a carga (`rps` do nó). |
| 3 | tecnica | Abrir o circuito | Circuit breaker: fechado, aberto, meio aberto | Com o breaker ligado, as falhas do checkout passam a custar ~0 ms, o `rps` no frete cai para as sondas, e o estado do breaker aparece no nó. |
| 4 | experimento | Deixar a dependência respirar | Breaker como ajuda à recuperação | Frete sobrecarregado (não lento por defeito, mas por excesso de carga com fila longa). Sem breaker ele não volta mesmo depois de a carga baixar. Com breaker, o tempo aberto esvazia a fila e ele volta. |
| 5 | desafio | Calibre o breaker | Limiar e tempo aberto | Breaker sensível demais abre com soluços normais (erros falsos). Insensível demais não abre. O aluno acha um limiar e um `breakerOpenMs` que protegem o catálogo sem abrir no ruído. |
| 6 | tecnica | Falhar com elegância | Fallback | Com `fallback`, o checkout responde degradado: `errorRate` cai, `degradedRate` sobe. Custo: a resposta é pior, e isso precisa ser aceitável para o produto. |
| 7 | desafio | Black Friday com o frete instável | Combinar as três | O frete cai e volta no `script`. O aluno combina timeout, breaker e fallback para manter erros do catálogo e do checkout abaixo da meta. |

## 2. Mudanças mínimas no motor

Regra geral, a mesma do ADR 0001: **sem os parâmetros novos, o motor se comporta exatamente como hoje**, inclusive na sequência do RNG. As fixtures de `src/lib/sim/__fixtures__/regression.json` continuam idênticas.

### 2.1 Dependência só para alguns pedidos (`server`)

| Parâmetro | Tipo | Padrão | Semântica |
|---|---|---|---|
| `downstreamKinds` | `ReqKind[]` | ausente = todos | Só pedidos desses tipos seguem para `downstream`. Os outros terminam no próprio nó. Ex.: `['heavy']` = só o checkout chama o frete. |

Sem isso não há cascata visível: se todo pedido usa a dependência, "o catálogo caiu" e "o checkout caiu" são a mesma coisa. O cliente já gera `heavy` com `heavyRatio`, e o diagrama não muda.

### 2.2 Timeout da chamada interna (`server`)

| Parâmetro | Tipo | Padrão | Semântica |
|---|---|---|---|
| `callTimeoutMs` | `number` | ausente = espera para sempre (hoje) | Se a resposta do `downstream` não chegar nesse tempo, a vaga é liberada e o pedido falha com `timeout`. A resposta atrasada é ignorada. A dependência **não** cancela o trabalho (mesma escolha deliberada do ADR de timeouts: é isso que mantém a carga nela). |

### 2.3 Circuit breaker (`server`, por `downstream`)

| Parâmetro | Tipo | Padrão | Semântica |
|---|---|---|---|
| `breaker` | `boolean` | `false` | Liga o breaker na chamada ao `downstream`. |
| `breakerThreshold` | `number` (%) | 50 | Abre quando a taxa de falha das chamadas na janela passa disso. |
| `breakerMinCalls` | `number` | 20 | Mínimo de chamadas na janela para avaliar (evita abrir com 1 de 2). |
| `breakerWindowMs` | `number` | 2000 | Janela móvel das chamadas avaliadas. |
| `breakerOpenMs` | `number` | 3000 | Tempo aberto antes de ir para meio aberto. |
| `breakerProbes` | `number` | 3 | No meio aberto, quantas chamadas passam. Todas ok = fecha; qualquer falha = abre de novo. |

Estados: `closed` → `open` (falha imediata com o novo código `open`, sem salto de rede) → `half-open` → `closed` ou `open`. Uma falha é `ok = false` vinda do downstream, incluindo `timeout` do 2.2. O breaker não consome o RNG.

### 2.4 Fallback (`server`)

| Parâmetro | Tipo | Padrão | Semântica |
|---|---|---|---|
| `fallback` | `boolean` | `false` | Quando a chamada ao downstream falha (ou o breaker está aberto), o nó responde `ok` **degradado** em vez de erro. |
| `fallbackMs` | `number` | 2 | Custo local da resposta degradada. |

A resposta degradada é sucesso para o cliente (não dispara retry), mas é contada à parte.

### 2.5 Métricas novas

| Métrica | Onde | Definição |
|---|---|---|
| `degradedRate` | `Snapshot` | Fração (0..1) das respostas finais ok que foram degradadas, na janela. `null` sem fallback em nenhum nó. |
| `breaker` | `NodeMetrics` | `'closed' \| 'open' \| 'half-open'`, só em nó com `breaker`. |
| `breakerOpens` | `NodeMetrics` | Quantas vezes abriu na janela (mostra o breaker "piscando" no passo 5). |

O `byGroup` já existe e é o que mostra a cascata (catálogo e checkout como grupos diferentes de cliente).

Para o `degradedRate`, o `Reply` precisa carregar "ok degradado". Proposta: novo `ReplyCode` `'degraded'` com `ok = true`, propagado até o `Client`, que o registra em `recordFinal`. Os nós intermediários (LB, cache, limiter) só repassam o código, o que já fazem.

### 2.6 Testes que entram junto

1. **Regressão:** as fixtures atuais seguem idênticas.
2. **Cascata:** com `downstreamKinds: ['heavy']`, dependência lenta e sem timeout, o grupo que não usa a dependência passa de 50% de erros; com `callTimeoutMs`, fica abaixo de 2%.
3. **Breaker:** abre depois de `breakerMinCalls` falhas acima do limiar; aberto, o downstream recebe 0 chamadas; depois de `breakerOpenMs`, recebe no máximo `breakerProbes`; fecha se elas passam.
4. **Fallback:** com o downstream fora, `errorRate` do grupo checkout ≈ 0 e `degradedRate` ≈ fração de checkout.
5. **Desafios:** as regras atuais de `lessons.test.ts` (não começa resolvido, `wrong` não resolve, `solution` resolve pela regra do player).

### 2.7 Fora do escopo do motor

- Bulkhead (pools de concorrência separados por dependência). É a outra resposta clássica à cascata e cabe num callout. Se a pergunta 3 pedir, entra como `downstreamConcurrency`.
- Breaker no cliente final ou no LB. Fica só no `server`.
- Cancelamento de trabalho na dependência quando quem chama desiste.

## 3. Laboratório

Topologia 8 "Dependência instável": `catálogo` (client, grupo `catalogo`) e `checkout` (client com `heavyRatio: 1`, grupo `checkout`) → `app` (server, `downstreamKinds: ['heavy']`) → `frete` (server). Inspetor do `app` ganha `callTimeoutMs`, `breaker`, `breakerThreshold`, `breakerOpenMs` e `fallback`. Falhas injetáveis: `frete` lento (serviceMs alto) e `frete` fora.

## 4. Custos (todos aparecem medidos ou num callout)

| Técnica | Custo |
|---|---|
| Timeout interno | Timeout curto demais falha pedidos que dariam certo (cauda do p99 da dependência). Longo demais não protege. Medido: `errorRate` do checkout com o frete saudável. |
| Circuit breaker | Abre com ruído se o limiar for baixo ou a janela curta (erros falsos). Enquanto aberto, recusa também os pedidos que dariam certo. Estado por instância: com várias instâncias, cada uma aprende sozinha. |
| Fallback | Resposta pior. Esconde a falha do usuário e também do alarme, se o `degradedRate` não for monitorado. |

## 5. Ordem de entrega

1. Motor (2.1 a 2.5) e testes do 2.6, sem tocar em lição.
2. Lição, glossário (`circuit breaker`, `fallback`, `falha em cascata`, `meio aberto`, e `bulkhead` só se citado) e limiares em `metrics.ts`. Calibração no simulador, nunca de cabeça.
3. Topologia do Laboratório.
4. README e `PADROES.md` (tabela do simulador).

## Perguntas em aberto (decisões do Gustavo)

1. **Lugar no curso.** Depois de `timeouts-e-retries` (proposta), ou entre `rate-limiting` e `timeouts-e-retries`? A proposta depende do timeout e do retry já ensinados.
2. **Fallback nesta lição ou só citado?** A proposta inclui (passos 6 e 7). Sem ele a lição fica com 5 passos e o motor perde o `'degraded'`.
3. **Bulkhead.** Só callout (proposta) ou passo próprio com `downstreamConcurrency`?
4. **Topologia 8 do Laboratório nesta entrega?** Proposta: sim, como no ADR 0001.

## Não verificado

- Nenhum número foi rodado no simulador. Todo valor de cenário, limiar e padrão do breaker está a calibrar.
- Que a cascata aparece com folga no `byGroup` é inferido pela leitura de `Station.run` (a vaga fica presa até o `downstream` responder), não medido.
- O passo 4 depende de reproduzir uma sobrecarga que se mantém sozinha só com fila longa, como em `timeouts-e-retries`. Não testei se o breaker no app basta para tirá-la do buraco sem mexer na fila.
