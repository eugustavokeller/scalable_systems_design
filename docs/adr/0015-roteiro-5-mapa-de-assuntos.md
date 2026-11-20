# ADR 0015: Roteiro 5, cobrir o mapa de assuntos

- **Status:** aceito (o Gustavo mandou o mapa de assuntos em 2026-11-20 e pediu para adicionar o que falta; o Claude decidiu a ordem e os detalhes)
- **Data:** 2026-11-20
- **Afeta:** `src/lib/sim` (motor e tipos), `src/lib/metrics.ts`, `src/course/*`, `docs/MAPA-DE-ASSUNTOS.md`

A análise de lacunas e a ordem estão em `docs/MAPA-DE-ASSUNTOS.md`. Como no ADR 0014, um ADR só, porque cada mecânica nova só age quando o parâmetro é declarado e nenhum número das lições antigas muda (fixtures de regressão iguais).

## Decisões

1. **Capítulo novo Arquitetura** (05), entre Comunicação e Confiabilidade: monólito e microsserviços, CQRS e event sourcing, serverless.
2. **Segurança ganha uma lição** (autenticação em escala), a pedido do mapa. O resto de segurança (criptografia, segredos, auditoria) continua em callouts: pouco simulável.
3. **API gateway e BFF não viraram lição própria.** Gateway como roteador e migração gradual estão em `monolito`; BFF e chamadas por tela em `apis`; terminação de TLS na borda em `requisicao`; limite por cliente em `rate-limiting` e `autenticacao`.
4. **Fora por enquanto:** workflows duráveis, edge e operação desconectada, governança, data lakes, editor colaborativo (CRDT), transporte e busca como projeto. Rendem pouco no simulador.

## Lições e mecânicas

| Lição | Capítulo | Mecânica nova no motor |
|---|---|---|
| `requisicao` | Fundamentos | `client.newConnRtts`, `dnsMs`, `keepAlive`, `reuseRatio` |
| `apis` | Fundamentos | `client.pageDepth`, `db.pagination` (offset × cursor), `pageSize` |
| `requisitos` | Fundamentos | `client.rpsPeak` + `dayMs` (dia comprimido, chegadas por thinning); `lb.activeTargets` |
| `object-storage` | Escala | nenhuma (banda com `netMbps`/`respKb`, destino por `target`) |
| `modelagem` | Dados | nenhuma (seleção de `downstream`) |
| `relogios` | Dados | `server.clockSkewMs`, `db.ordering` (`wall` descarta o carimbo mais velho; `logical` custa +15 ms) |
| `busca` | Dados | nenhuma (índice como réplica com atraso) |
| `backup` | Dados | `db.backupEveryMs`, `backupMs`, `walArchive`, `walShipMs`, `restoreMs`; `sim.disaster(id)`; métricas `rpoMs`, `rtoMs` |
| `monolito` | Arquitetura | `server.heavyTo` (rota por tipo de pedido) |
| `cqrs` | Arquitetura | nenhuma (outbox + fila + projetor) |
| `serverless` | Arquitetura | `server.serverless`, `maxInstances`, `coldStartMs`, `idleMs`, `minInstances`, `costPerMillion`; uma conexão por instância sem proxy; `lb.idleOff`; métrica `coldStartRate` |
| `observabilidade` | Confiabilidade | spans por nó; `trace` liga p95 e erros de cada trecho no card |
| `autenticacao` | Confiabilidade | nenhuma (pipeline escolhido por `sagaOrder`, limitador) |
| `celulas` | Confiabilidade | nenhuma |
| `testes-de-carga` | Confiabilidade | `leakMbPerS` (vazamento que recomeça ao reiniciar) |
| `pagamentos`, `reservas`, `notificacoes`, `streaming` | Estudos de caso | nenhuma |

## Revisões durante a calibração

- **R1.** Taxas que variam no tempo agendavam a próxima chegada pela taxa do instante e, perto de zero, paravam o cliente. Passou a ser thinning: chegadas na taxa máxima, aceitas pela razão atual ÷ máxima.
- **R2.** Custo de função: média de invocações na janela (a taxa instantânea oscilava) e US$ 1 por milhão, perto do preço real com tempo de execução.
- **R3.** Strings com `\'` quebravam o gerador do paywall; usar aspas duplas por fora quando o texto tem apóstrofo.
