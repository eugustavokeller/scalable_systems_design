# ADR 0008: Lição "Publicar e assinar" (eventos e desacoplamento)

- **Status:** aceito (recomendações confirmadas pelo Gustavo ao aprovar o roteiro em 2026-11-19)
- **Data:** 2026-11-19
- **Afeta:** `src/lib/sim` (motor), `src/course/lessons/pub-sub.ts`, `src/course/glossary/pub-sub.ts`, `src/course/curriculum.ts`, `src/components/Lab.tsx`, `src/components/SimView.tsx`

## 1. Contexto

O capítulo Comunicação tem `filas` (um produtor, um tipo de trabalho) e `idempotencia`. Falta o caso mais comum em sistemas reais: **um evento interessa a vários consumidores** (o pedido foi pago: e-mail, estoque, analytics, antifraude). Se o checkout chama cada um diretamente, ele herda a latência e a disponibilidade de todos. Publicar o evento numa fila por assinante desacopla: o checkout só espera o enfileiramento, e cada consumidor segue no próprio ritmo.

O motor já tem quase tudo: o `fanout` do ADR 0007 chama vários nós em paralelo, e enfileirar é rápido. Falta medir o atraso **por fila**: hoje `jobLatency` é um só para o sistema todo, e esconde que só um consumidor ficou para trás.

### Passos

| # | Tipo | Título | O que o aluno observa |
|---|---|---|---|
| 1 | problema | O checkout chama todo mundo | Checkout chama e-mail, estoque e analytics em paralelo e espera os três: p95 do checkout = o mais lento; analytics fora derruba o checkout. |
| 2 | solucao | Publicar o evento | O checkout enfileira em uma fila por assinante. p95 de dezenas de ms; analytics fora só acumula backlog na fila dele. |
| 3 | experimento | O assinante que ficou para trás | Workers de analytics insuficientes: só o backlog e o atraso daquela fila crescem. As outras seguem em dia. |
| 4 | tecnica | Um assinante novo | Ativar a fila de antifraude (`fanoutCount`) não muda o checkout. Custo: cada assinante é uma fila e um time a mais para operar. |
| 5 | desafio | Todos em dia | Dimensionar os workers de dois assinantes para que todas as filas fiquem em dia, sem mexer no checkout. |

- **Slug:** `pub-sub`. **Capítulo:** `comunicacao`. **Posição:** depois de `idempotencia` (pergunta 1).
- **Nível:** `intermediário`.

## 2. Mudanças no motor

- `queue`: `NodeMetrics.jobP95`, o p95 do tempo do job (do pedido até o fim no worker) só daquela fila, na janela. O `jobLatency` global continua igual.
- Nada mais: o fan-out para filas já funciona (a fila confirma em `enqueueMs`).

## 3. Laboratório

Topologia 13 "Eventos": `users` → `checkout` (fan-out para 4 filas, 3 ativas) → filas → workers. Painel: `p95`, `errorRate`, `backlog`, `jobLatency`, `throughput`. O diagrama mostra backlog e atraso por fila.

## Revisões depois da implementação (2026-11-19)

- **R1. Metas do desafio por fila.** Com metas globais (backlog total e `jobLatency`), consertar só um dos dois assinantes ainda passava por alguns segundos, porque o backlog do outro demora a acumular. A meta passou a ser "p95 do tempo do job < 2 s em **cada** fila" (via `jobP95`) e backlog total < 10, e o cenário começa com 1 worker de e-mail e 2 de analytics.
- **R2. Fixtures de regressão.** O `jobP95` novo aparece nas filas das lições antigas. O teste de regressão ignora esse campo; todos os outros números seguem idênticos.

## Perguntas que estavam em aberto (aceitas como recomendado)

1. **Posição:** depois de `idempotencia`, fechando o capítulo Comunicação (recomendado)?
2. **Topologia 13 no Laboratório nesta entrega?** Recomendado: sim.
