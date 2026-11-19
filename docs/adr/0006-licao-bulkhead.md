# ADR 0006: Lição "Bulkhead" (isolar recursos por dependência)

- **Status:** proposto (implementação começou pelas recomendações; ver "Perguntas em aberto")
- **Data:** 2026-11-19
- **Afeta:** `src/lib/sim` (motor), `src/lib/metrics.ts`, `src/course/lessons/bulkhead.ts`, `src/course/glossary/bulkhead.ts`, `src/course/curriculum.ts`, `src/components/Lab.tsx`

## 1. Contexto

O ADR 0002 deixou o bulkhead só num callout de `circuit-breaker`. Aquela lição resolve a cascata com timeout curto, breaker e fallback. Falta o caso em que **o timeout não pode ser curto**: a dependência é legitimamente lenta às vezes (frete internacional, relatório), e cortar em 300 ms falharia pedidos bons. Aí, cada chamada lenta segura uma vaga do app por segundos, e a cascata volta.

O bulkhead (antepara de navio) separa os recursos: no máximo K vagas do app podem estar esperando o frete ao mesmo tempo. A K+1-ésima chamada é recusada na hora, e as outras vagas ficam livres para o resto.

### Recorte didático

1. Timeout longo não protege quem divide recursos com a chamada lenta.
2. Limite de chamadas simultâneas por dependência isola a falha.
3. Dimensionar K pela lei de Little: K ≈ chamadas/s × duração de cada uma. Pequeno demais recusa tráfego normal; grande demais não isola.
4. Bulkhead + fallback: a recusa vira resposta degradada.

- **Slug:** `bulkhead`. **Capítulo:** `confiabilidade`. **Posição:** depois de `circuit-breaker`, no fim do curso (pergunta 1).
- **Nível:** `avançado`. 5 passos.

### Passos

| # | Tipo | Título | O que o aluno observa |
|---|---|---|---|
| 1 | problema | Timeout longo, cascata de novo | Frete trava; timeout de 2 s (o frete às vezes leva 1,5 s de verdade). Catálogo cai mesmo assim. |
| 2 | solucao | Antepara | `callConcurrency` = 4: catálogo volta, checkout excedente recusado na hora (recusas/s no inspetor). |
| 3 | experimento | Antepara pequena demais | Frete saudável; com K baixo, checkouts normais são recusados. Lei de Little para dimensionar. |
| 4 | tecnica | Recusar com elegância | Bulkhead + fallback: recusa vira resposta degradada. |
| 5 | desafio | Dimensione a antepara | Frete lento mas funcionando (~0,8 s por cálculo) e checkout perto do limite do app. Catálogo sem erros e vazão do checkout acima da meta: só um intervalo de K resolve. |

## 2. Mudanças no motor

Sem os parâmetros novos, nenhum número muda.

| Nó | Parâmetro | Padrão | Semântica |
|---|---|---|---|
| `server` | `callConcurrency` | ausente = sem limite | Máximo de chamadas simultâneas ao próximo salto. Acima disso, a chamada falha na hora com `full` (e passa pelo `fallback`, se ligado). A chamada conta até a resposta chegar ou o `callTimeoutMs` vencer. |

Métrica por nó: `rejected` (recusas por segundo pelo bulkhead), mostrada no inspetor.

Testes: cascata com timeout longo; com `callConcurrency`, catálogo sem erros; K pequeno recusa tráfego normal; com fallback, recusas viram degradadas.

## 3. Laboratório

Sem topologia nova: a 8 ("Dependência instável") ganha o controle `callConcurrency` no inspetor do app (pergunta 2).

## Perguntas em aberto (decisões do Gustavo)

1. **Posição:** depois de `circuit-breaker`, no fim do curso (recomendado)?
2. **Laboratório:** reaproveitar a topologia 8 em vez de criar uma nova (recomendado)?
