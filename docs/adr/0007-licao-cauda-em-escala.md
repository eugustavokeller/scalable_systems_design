# ADR 0007: Lição "A cauda em escala" (fan-out e pedidos de reserva)

- **Status:** aceito (recomendações confirmadas pelo Gustavo ao aprovar o roteiro em 2026-11-19)
- **Data:** 2026-11-19
- **Afeta:** `src/lib/sim` (motor), `src/lib/metrics.ts`, `src/course/lessons/cauda-em-escala.ts`, `src/course/glossary/cauda-em-escala.ts`, `src/course/curriculum.ts`, `src/components/Lab.tsx`

## 1. Contexto

O capítulo Fundamentos tem uma lição só (`latencia-e-vazao`), que ensina percentis, o joelho da curva e a lei de Little para **um** servidor. Falta o efeito que aparece assim que um pedido depende de vários: se cada backend tem 1% de respostas lentas e a página chama 20 deles em paralelo, ~18% das páginas esperam pelo menos um lento. A cauda rara de cada peça vira a experiência comum do usuário.

`sharding` mostrou isso de passagem no scatter-gather. Esta lição trata do fenômeno em si e da técnica clássica contra ele: o **pedido de reserva** (hedged request).

### Recorte didático

1. Uma pausa rara (1% dos pedidos, uma pausa de GC) quase não aparece no p99 de um serviço.
2. Fan-out para N serviços: a chance de esperar um lento é 1 − 0,99ᴺ. O p95 da página sobe com N.
3. Pedido de reserva: se a resposta não chega em X ms, manda uma segunda cópia e usa a primeira que voltar.
4. Reserva cedo demais dobra a carga e satura os backends.

- **Slug:** `cauda-em-escala`. **Capítulo:** `fundamentos`. **Posição:** depois de `latencia-e-vazao` (pergunta 1).
- **Nível:** `intermediário`. 5 passos.

## 2. Mudanças no motor

Sem os parâmetros novos, nenhum número muda (o sorteio da pausa só consome o RNG quando `stallRatio` > 0).

| Nó | Parâmetro | Padrão | Semântica |
|---|---|---|---|
| `server` | `stallRatio` | 0 | Fração dos pedidos que sofrem uma pausa. |
| `server` | `stallMs` | 500 | Duração da pausa, somada ao tempo de serviço. |
| `server` | `fanout` | ausente | Depois do próprio serviço, chama todos os nós listados em paralelo e responde quando todos respondem (ok só se todos ok). Ignora `downstream`. |
| `server` | `fanoutCount` | todos | Quantos dos `fanout` são chamados (os primeiros). Controle ao vivo. |
| `server` | `hedgeMs` | ausente | Em cada chamada do fan-out: sem resposta em `hedgeMs`, manda uma segunda cópia ao mesmo nó e usa a primeira resposta. |

Métrica: `hedgeRate`, a fração (0..1) das chamadas de fan-out que precisaram de cópia, na janela. `null` sem fan-out.

Testes: pausa rara pouco afeta o p99 de um serviço; p95 do fan-out cresce com N; hedging reduz o p99 da página; reserva muito cedo multiplica a carga dos backends.

## 3. Laboratório

Topologia 12 "Fan-out": `users` → `page` (fan-out para até 10 backends com `stallRatio` 0,01). Inspetor: `fanoutCount`, `hedgeMs`; backends: `stallRatio`, `stallMs`. Painel: `p50`, `p95`, `p99`, `hedgeRate`, `throughput`.

## Revisões depois da implementação (2026-11-19)

- **R1. Números medidos** (10 backends de 20 ms com 1% de pausas de 500 ms, 40 páginas/s): p95 da página 89 ms com 1 serviço, 566 ms com 10. Reserva em 40 ms: p95 ~110 ms com ~7% de cópias; em 200 ms: p95 ~265 ms.
- **R2. O ponto certo da reserva sobe com a carga.** A 160 páginas/s, reserva em 10 ms satura os serviços (mediana de 87 para ~270 ms); 40 ms ainda dá 16% de cópias; o ponto bom é ~80 ms (p95 ~150 ms, ~1% de cópias). O passo 4 começa em 80 ms e o texto explica por quê.
- **R3. A cópia vai ao mesmo serviço.** A pausa é sorteada por pedido, então a cópia escapa dela sem precisar de outra réplica. Na vida real a cópia costuma ir a outra réplica; o efeito na cauda é o mesmo.

## Perguntas que estavam em aberto (aceitas como recomendado)

1. **Posição:** depois de `latencia-e-vazao`, no capítulo Fundamentos (recomendado)?
2. **Topologia 12 no Laboratório nesta entrega?** Recomendado: sim.
