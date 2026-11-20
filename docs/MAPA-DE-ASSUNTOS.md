# Mapa de assuntos do curso

Comparação do curso com o mapa de assuntos de system design que o Gustavo mandou em 2026-11-20 (fundamentos → dimensionamento → componentes → dados → distribuídos → arquitetura → confiabilidade/segurança/operação → avançado → tipos de sistema).

Legenda: ✅ coberto por uma lição · ➕ coberto pelas oito lições do roteiro 4 · ◐ só citado (callout, passo ou quiz) · ⬜ falta.

**Atualização (2026-11-20, fim do roteiro 5):** todas as lições marcadas com → nas tabelas abaixo foram feitas, exceto "API gateway e BFF", que ficou distribuída entre `apis`, `monolito` e `requisicao` (ver ADR 0015). O que segue ⬜ sem seta continua fora.

## 1. Fundamentos

| Assunto | Situação | Onde |
|---|---|---|
| Cliente e servidor | ◐ | implícito em todas; sem lição própria |
| Rede e web (DNS, TCP, TLS, HTTP) | ⬜ | → lição **Uma requisição por dentro** |
| Requisições e APIs (REST, RPC, GraphQL, versionamento, paginação) | ⬜ | → lição **APIs: contratos, paginação e versões** |
| Métricas básicas | ✅ | latencia-e-vazao, cauda-em-escala, gargalo |
| Arquitetura em camadas | ◐ | → entra em **Monólito e microsserviços** |
| Requisitos funcionais e não funcionais | ⬜ | → lição **Requisitos e estimativa** |

## 2. Dimensionamento

| Assunto | Situação | Onde |
|---|---|---|
| Estimativa de usuários, requisições e armazenamento | ◐ | primeiro passo do encurtador → **Requisitos e estimativa** |
| Média, picos, sazonalidade | ◐ | autoscaling → **Requisitos e estimativa** |
| Orçamento de latência | ◐ | cauda-em-escala → **Requisitos e estimativa** |
| Capacidade de CPU, memória, rede e disco | ✅ | gargalo, recursos nas lições |
| Premissas e trade-offs | ✅ | todas as lições ("toda técnica tem custo") |
| SLI, SLO, SLA | ✅ / ◐ | slo (SLA só citado) |
| Diagrama de contexto | ⬜ | → **Requisitos e estimativa** |

## 3. Componentes

| Assunto | Situação | Onde |
|---|---|---|
| Servidores stateless/stateful | ✅ | escala-vertical-horizontal |
| Load balancers | ✅ | balanceamento-de-carga |
| Gateways e proxies (API gateway, TLS termination, BFF) | ⬜ | → lição **API gateway e BFF** |
| Cache (TTL, invalidação, eviction, stampede) | ✅ | cache, cdn |
| Rate limiting (token bucket, distribuído) | ✅ | rate-limiting |
| CDN | ✅ | cdn |
| Filas, workers, DLQ | ✅ ➕ | filas, idempotencia, **particoes** (DLQ) |
| Pub/sub e streaming (ordem, retenção, replay) | ✅ ➕ | pub-sub, **particoes** (replay ◐) |
| Busca | ⬜ | → lição **Busca e índice invertido** |
| Armazenamento de objetos | ⬜ | → lição **Arquivos grandes e object storage** |

## 4. Bancos de dados

| Assunto | Situação | Onde |
|---|---|---|
| Modelos (relacional, documento, chave-valor, colunas, grafo, séries) e SQL × NoSQL | ⬜ | → lição **Modelagem e escolha do banco** |
| Índices, joins, paginação | ✅ / ⬜ | complexidade; paginação → **APIs** |
| Normalização e desnormalização | ⬜ | → **Modelagem e escolha do banco** |
| Transações e ACID | ➕ | **concorrencia** |
| Replicação, consistência, sharding, quórum | ✅ | replicacao, consistencia, sharding, quorum |
| Migrações de esquema | ➕ ◐ | **deploy** (expandir e contrair) |
| Retenção, arquivamento, ciclo de vida | ⬜ | → **Backup, recuperação e retenção** |
| Backup e recuperação pontual | ⬜ | → **Backup, recuperação e retenção** |

## 5. Sistemas distribuídos

| Assunto | Situação | Onde |
|---|---|---|
| Vertical/horizontal, autoscaling, sessões | ✅ | escala-vertical-horizontal, autoscaling, consistencia |
| CAP na prática | ➕ ◐ | **lider** (partição), quorum |
| Relógios e ordenação de eventos | ⬜ | → lição **Relógios e ordem** |
| Idempotência, exactly-once prático | ✅ ➕ | idempotencia, **outbox** |
| Retries, backoff, jitter | ✅ | timeouts-e-retries |
| Locks, coordenação, eleição de líder | ➕ | **concorrencia**, **lider** |
| Backpressure e sobrecarga | ➕ | **load-shedding** |
| Hot keys, thundering herd, stampede | ✅ ◐ | cache, sharding, **chat** |

## 6. Arquitetura e integração

| Assunto | Situação | Onde |
|---|---|---|
| Monólito, monólito modular, microsserviços | ⬜ | → lição **Monólito e microsserviços** |
| Orientado a eventos, síncrono × assíncrono | ✅ | filas, pub-sub |
| Serverless | ⬜ | → lição **Serverless** |
| Orquestração × coreografia, saga, outbox | ✅ ➕ | sagas, **outbox** |
| API gateway, BFF, service discovery | ⬜ | → **API gateway e BFF** |
| Legado, ACL, Strangler Fig | ⬜ | → **Monólito e microsserviços** (migração) |
| Versionamento de APIs | ⬜ | → **APIs** |

## 7. Confiabilidade, segurança e operação

| Assunto | Situação | Onde |
|---|---|---|
| Redundância, failover, SPOF | ✅ | balanceamento, replicacao, multi-regiao |
| Timeouts, breakers, bulkheads, load shedding, degradação | ✅ ➕ | timeouts, circuit-breaker, bulkhead, **load-shedding** |
| HA, DR, RTO/RPO | ✅ ◐ | multi-regiao → **Backup, recuperação e retenção** |
| Testes de carga e falhas controladas | ⬜ | → lição **Testes de carga e caos** |
| Autenticação, autorização, OAuth/OIDC, tokens | ⬜ | → lição **Autenticação em escala** |
| Criptografia, segredos, isolamento, abuso | ◐ | callouts; abuso em rate-limiting → **Autenticação em escala** |
| Logs, métricas, traces | ⬜ | → lição **Observabilidade** |
| SLO e error budgets | ✅ | slo |
| Deploy, canary, blue-green, rollback, feature flags | ➕ | **deploy** |
| IaC, runbooks, incidentes, custos | ◐ | custo em todas; incidentes → **Observabilidade** |

## 8. Avançado

| Assunto | Situação | Onde |
|---|---|---|
| Multi-região | ✅ | multi-regiao |
| Cell-based e multi-tenancy | ⬜ | → lição **Células e multi-tenancy** |
| Event sourcing e CQRS | ⬜ | → lição **Event sourcing e CQRS** |
| Tempo real e baixa latência | ➕ | **chat** |
| CDC, pipelines analíticos | ◐ | **outbox** (CDC citado) |
| Workflows duráveis, edge, híbrido, governança | ⬜ | fora do roteiro por enquanto (pouco simulável) |

## 9. Tipos de sistema (projetos)

| Sistema | Situação |
|---|---|
| Encurtador de URLs | ✅ encurtador |
| Feed | ➕ **feed** |
| Chat | ➕ **chat** |
| Assistente com IA | ✅ assistente |
| Pagamentos e ledger | ⬜ → **Projeto: pagamentos** |
| Reservas (dupla reserva) | ⬜ → **Projeto: reservas** |
| Notificações | ⬜ → **Projeto: notificações** |
| Streaming de vídeo | ⬜ → **Projeto: streaming de vídeo** |
| E-commerce, transporte, arquivos, editor colaborativo, busca, analytics | ⬜ depois |

## Roteiro 5 (decidido e concluído em 2026-11-20)

Ordem de implementação, das bases para os projetos. Cada lição segue o processo de sempre (ADR, motor, lição, Laboratório, testes).

1. Requisitos e estimativa (Fundamentos)
2. Uma requisição por dentro: DNS, TCP, TLS e HTTP (Fundamentos)
3. APIs: contratos, paginação e versões (Fundamentos)
4. Modelagem e escolha do banco (Dados)
5. Monólito e microsserviços (novo capítulo Arquitetura)
6. API gateway e BFF (Arquitetura)
7. Observabilidade (Confiabilidade)
8. Backup, recuperação e retenção (Dados)
9. Busca e índice invertido (Dados)
10. Arquivos grandes e object storage (Escala)
11. Autenticação em escala (Confiabilidade)
12. Relógios e ordem (Dados)
13. Event sourcing e CQRS (Arquitetura)
14. Células e multi-tenancy (Confiabilidade)
15. Testes de carga e caos (Confiabilidade)
16. Serverless (Arquitetura)
17. Projetos: pagamentos, reservas, notificações, streaming de vídeo (Estudos de caso)
