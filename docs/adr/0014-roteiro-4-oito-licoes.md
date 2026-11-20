# ADR 0014: Roteiro 4, oito lições novas

- **Status:** aceito (o Gustavo aprovou "fazer todos na ordem recomendada" em 2026-11-20 e pediu que o Claude decidisse os detalhes)
- **Data:** 2026-11-20
- **Afeta:** `src/lib/sim` (motor e tipos), `src/lib/metrics.ts`, `src/components/SimView.tsx`, `src/components/Lab.tsx`, `src/course/lessons/*`, `src/course/glossary/*`, `src/course/curriculum.ts`

Um ADR só para as oito, em vez de oito ADRs: as perguntas em aberto foram decididas pelo Claude a pedido do Gustavo, e as mudanças no motor são independentes entre si (cada uma só age quando o parâmetro novo é declarado).

## Regra que vale para todas

Nenhuma mecânica nova muda um número das lições antigas. Todo parâmetro novo é opcional, só sorteia no RNG quando declarado, e as métricas novas são `null` quando o cenário não usa a mecânica. As fixtures de regressão (`__fixtures__/regression.json`) seguem idênticas.

## 1. Load shedding (`load-shedding`, Confiabilidade, depois de `deploy`)

- **Motor:** o cliente carimba `req.deadline` (instante em que desiste). `server.dropExpired` descarta, ao tirar da fila, o pedido cujo prazo não cabe mais (com folga de 2× o tempo de serviço + 50 ms). `server.shedLowPriority` recusa pedidos `heavy` quando a fila passa de `shedQueueAt` (8).
- **Métricas:** `wastedRate` (trabalho terminado em servidores depois de o cliente desistir); por nó, `shed` (descartes/s).
- **Passos:** fila longa derruba a vazão útil → fila curta → prazo propagado → prioridade → desafio da Black Friday.

## 2. Dupla escrita e outbox (`outbox`, Comunicação, depois de `pub-sub`)

- **Motor:** `queue.failRatio` (publicação recusada) e `queue.ackLossRatio` (aceita, mas a confirmação se perde). `server.outbox` com `pipeline [db, fila]` grava só no banco, com `req.outboxTo`; o banco guarda o evento e um relay (`db.relayEveryMs`, 200 ms) publica e repete o que falhar. Efeitos (`duplicateRate`) passam a ser contados por nó, para a escrita no banco e o job do consumidor não contarem como duplicata um do outro.
- **Métricas:** `lostEventRate` (escrita gravada sem evento consumido) e `ghostEventRate` (evento sem escrita), com 5 s de tolerância; ligadas quando algum nó declara `outbox`.

## 3. Concorrência e contenção (`concorrencia`, Dados, depois de `pool-de-conexoes`)

- **Motor:** `db.cc` = `none` (perde atualização quando duas escritas da mesma linha se sobrepõem), `lock` (espera a linha segurando a conexão até `lockWaitMs`) ou `optimistic` (aborta no conflito). `lockHoldMs` soma tempo com a transação aberta; `keySplit` divide a linha em N.
- **Métricas:** `lostUpdateRate`, `conflictRate` (abortadas + espera estourada), `lockWaitP95`.

## 4. Deploy sem queda (`deploy`, Confiabilidade, depois de `slo`)

- **Motor (LB):** `deployEveryMs` liga deploys contínuos; `deployBatch`, `deployBootMs`, `drain` (sai da rotação e espera até 3 s), `releaseFail` (falha da versão nova, aplicada como `failRatio`), `canary` + `canaryMs` (volta a versão se o canário errar mais de 1%), `deploySurge` + `useSurge` (reserva que só entra durante o deploy, sem custo fora dele). Expandir e contrair fica no texto.
- **Métricas:** as de SLO (`burnRate`, `budgetLeft`), com janela de 15 s para sempre pegar um deploy.

## 5. Projeto: feed (`feed`, Estudos de caso)

- **Motor:** `server.heavyBypass` (pedido pesado termina no nó) e `costPerSlot` (workers cobrados por instância). O resto já existia (fan-out, fila, cache).
- **Passos:** fan-out na leitura → na escrita → celebridade → híbrido → desafio com custo.

## 6. Partições, ordem e mensagens mortas (`particoes`, Comunicação, depois de `outbox`)

- **Motor (fila):** `partitions` (definido, mesmo 0, liga a métrica de ordem): hash da chave, uma mensagem por partição de cada vez, consumidores = vagas do worker; mudar ao vivo redistribui o que espera. `maxDeliveries` manda à DLQ; `client.poisonRatio` cria mensagens que sempre falham no worker.
- **Métricas:** `outOfOrderRate`, `dlqRate`; no card, a pior partição e o total na DLQ.

## 7. Eleição de líder e split brain (`lider`, Dados, depois de `quorum`)

- **Motor:** `server.leaders` (candidatos) faz o servidor ler e escrever no líder que ele conhece. Uma `Election` por grupo, configurada pelo primeiro servidor que declara o grupo: heartbeats (`heartbeatMs`), `electionTimeoutMs`, `promoteMs`, `leases` + `leaseMs`, pausas periódicas do líder (`pauseEveryMs`, `pauseMs`) e partição periódica (`isolateEveryMs`, `isolateMs`, `isolatedWith`), que corta a rede entre os dois lados do grupo. O líder deposto só desce quando volta a falar com o coordenador; até lá aceita escrita (split brain), salvo com a lease vencida.
- **Métricas:** `splitBrainRate`, `failovers` (eleições na janela); no card, papel e época.
- **Fora do motor:** perda de dados por replicação assíncrona no failover (só no texto), fencing token (callout).

## 8. Projeto: chat (`chat`, Estudos de caso)

- **Motor:** `client.connections` abre conexões persistentes (handshake `heavy` pelo LB); as mensagens saem das conexões abertas, direto para o gateway. `reconnect` = `immediate` ou `jitter` (`reconnectMs`, dobra a cada falha). Gateways: `memPerConnMb` na RAM, `connLimit`, `oomKill` (memória acima de 100% derruba o processo). LB: `activeTargets` e least-conn/p2c contando conexões abertas. Qualquer nó: `crashEveryMs`, `crashMs`, `crashOffsetMs`.
- **Métricas:** `connectedRate`; grupo `conexoes` para os handshakes; no card, conexões abertas.

## Laboratório

Topologias novas: "Sobrecarga", "Outbox", "Linha quente", "Deploy", "Feed", "Log particionado", "Líder" e "Chat".

## Revisões durante a calibração

- **R1.** O descarte por prazo sem folga deixava passar pedidos que terminavam logo depois do prazo (a volta da resposta também conta). A folga resolveu.
- **R2.** No deploy, a reserva recebia a versão nova antes de o canário aprovar; agora só depois.
- **R3.** No chat, quedas sempre no mesmo gateway não derrubavam ninguém (ele volta vazio). As quedas do desafio passaram a rodar entre os gateways, e o LB passou a contar conexões abertas.
- **R4.** O desafio de líder usa janela de 20 s para sempre conter uma partição.
