# ADR 0005: Lição "Idempotência" (efeitos duplicados)

- **Status:** aceito (recomendações confirmadas pelo Gustavo ao aprovar o roteiro em 2026-11-19)
- **Data:** 2026-11-19
- **Afeta:** `src/lib/sim` (motor), `src/lib/metrics.ts`, `src/course/lessons/idempotencia.ts`, `src/course/glossary/idempotencia.ts`, `src/course/curriculum.ts`, `src/components/Lab.tsx`

## 1. Contexto

O capítulo Comunicação tem uma lição só (`filas`). Ela e `timeouts-e-retries` dizem que retries e entrega at-least-once exigem [[idempotência]], mas nenhuma lição **mede** o problema: o motor não sabe se uma escrita foi aplicada uma ou duas vezes.

As duplicatas já acontecem no motor, só não são contadas:

- o cliente desiste por timeout, mas o servidor não cancela e termina a escrita; o retry escreve de novo;
- a fila devolve o job quando o worker falha e o entrega de novo.

### Recorte didático

1. **Onde nascem as duplicatas:** retry depois de timeout, e redelivery da fila quando o job demora mais que o prazo de confirmação (visibility timeout).
2. **Chave de idempotência:** o servidor lembra quais operações já aplicou e não aplica de novo.
3. **Custos:** a memória das chaves tem prazo; retry que chega depois do prazo duplica. E idempotência não salva a capacidade desperdiçada por redeliveries.

- **Slug:** `idempotencia`. **Capítulo:** `comunicacao`. **Posição em `ORDER`:** logo depois de `filas` (pergunta 1).
- **Nível:** `intermediário`. **Duração:** a calibrar (6 passos).

### Passos

| # | Tipo | Título provisório | O que o aluno observa |
|---|---|---|---|
| 1 | problema | Cobrou duas vezes | API de pagamento com cauda lenta, cliente com timeout curto e retry. **Efeitos duplicados** sobem; subir o timeout reduz, mas não zera. |
| 2 | solucao | Uma chave por operação | Com `idempotent` no banco, duplicados vão a zero. Os retries continuam acontecendo (amplificação igual). |
| 3 | problema | O job que volta antes de acabar | Fila com prazo de confirmação menor que o tempo do job: o job volta à fila enquanto ainda roda, e roda duas vezes. Backlog e tempo do job pioram. |
| 4 | tecnica | Consumidor idempotente | `idempotent` no worker zera os duplicados, mas o desperdício de capacidade continua: só o prazo certo resolve isso. |
| 5 | experimento | Até quando lembrar | Prazo da chave (`dedupTtlMs`) menor que a espera do último retry: duplicados voltam. |
| 6 | desafio | Pedido pago uma vez | API → fila → worker, cliente com retry e prazo curto na fila. Duplicados zero, erros baixos e tempo do job dentro da meta. |

## 2. Mudanças no motor

Mesma regra: **sem os parâmetros novos, nenhum número antigo muda.**

### 2.1 Efeitos

Um **efeito** é uma escrita concluída num `db` ou um job concluído num `worker`. O `Sim` conta efeitos por operação lógica (`origin|logicalId`, que os retries herdam). Cópias de quórum (`req.quorum`) não contam: são a mesma escrita em réplicas diferentes.

Mensagens enfileiradas carregam o `logicalId` do pedido que as criou, então um retry do cliente que gera uma segunda mensagem é a mesma operação.

### 2.2 Parâmetros

| Nó | Parâmetro | Padrão | Semântica |
|---|---|---|---|
| `db`, `worker` | `idempotent` | `false` | Lembra as operações já aplicadas; uma repetida conclui ok **sem** novo efeito. Faz o trabalho mesmo assim (consultar a chave não é de graça). |
| `db`, `worker` | `dedupTtlMs` | `Infinity` | Por quanto tempo a chave é lembrada. |
| `queue` | `visibilityMs` | ausente = sem prazo | Se o worker não confirmar o job nesse prazo, a fila o devolve e entrega de novo. O worker original continua e pode concluir: duas execuções. |

### 2.3 Métrica

`duplicateRate`: fração (0..1) das operações com efeito na janela que tiveram mais de um efeito. `null` sem nenhum efeito na janela.

### 2.4 Testes

1. Regressão: fixtures idênticas.
2. Retry com timeout menor que o serviço gera duplicados; com `idempotent`, zero.
3. Fila com `visibilityMs` menor que o job gera duplicados; com prazo maior, zero; com worker `idempotent`, zero.
4. `dedupTtlMs` menor que o atraso do retry deixa duplicados passarem.

### 2.5 Fora do escopo

- Guardar e devolver a **resposta** original para o retry (o motor só conta efeitos).
- Transações e o padrão outbox (citados em callout).

## 3. Laboratório

Topologia 11 "Pagamentos": `users` com retry → `api` → `q` (com `visibilityMs`) → `w` (worker). Inspetor: `idempotent` e `dedupTtlMs` no worker, `visibilityMs` na fila. Painel: `duplicateRate`, `amplification`, `errorRate`, `backlog`, `jobLatency`, `p95`.

## Perguntas que estavam em aberto (aceitas como recomendado)

1. **Posição:** logo depois de `filas`, no capítulo Comunicação (recomendado)?
2. **Topologia 11 no Laboratório nesta entrega?** Recomendado: sim.

## Revisões depois da implementação (2026-11-19)

- **R1. Metas do desafio.** Com 8 pedidos/s, os workers ficavam a ~87% de uso mesmo com a solução, e o backlog crescia aos poucos. O desafio usa 6/s. A meta "erros < 1%" saiu: com o timeout fixo de 300 ms e a API lenta, ~2% dos pedidos esgotam as 3 tentativas, e com poucos pedidos na janela um só erro vale 5%. Ela virou "backlog < 20", que mede o desperdício de capacidade que só o prazo certo resolve. Tempo do job: < 6 s (com idempotência e prazo de 600 ms passa de 14 s).
- **R2. Números medidos.** Passo 1: ~5% de duplicados com timeout de 300 ms, ~0 com 1 s. Passo 3: ~50% com prazo de 600 ms, 0 com 2 s. Passo 5: 8,5% com a chave lembrada por 100 ms, 1,3% com 500 ms, 0 a partir de ~800 ms.

## Não verificado

- O Laboratório (topologia 11) foi conferido pelo TypeScript e pelos testes, não no navegador.
