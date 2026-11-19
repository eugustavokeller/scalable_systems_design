# ADR 0004: Lição "Quórum" (replicação sem líder)

- **Status:** aceito (recomendações confirmadas pelo Gustavo ao aprovar o roteiro em 2026-11-19)
- **Data:** 2026-11-19
- **Afeta:** `src/lib/sim` (motor), `src/lib/metrics.ts`, `src/course/lessons/quorum.ts`, `src/course/glossary/quorum.ts`, `src/course/curriculum.ts`, `src/components/Lab.tsx`

## 1. Contexto

O ADR 0001 adiou quórum e replicação sem líder para uma lição própria (decisão 1 do Gustavo). O capítulo Dados hoje ensina replicação com líder (`replicacao`), garantias de sessão (`consistencia`) e particionamento (`sharding`). Falta o outro grande modelo: **todas as réplicas aceitam escrita**, e quem chama decide quantas confirmações esperar.

O motor não modela isso: réplicas não recebem escrita (`replicaOf` só copia o primário com atraso) e um `server` não espera várias respostas ao mesmo tempo.

### Recorte didático

N réplicas iguais, um coordenador que manda cada escrita a todas e cada leitura a todas, e espera W (escrita) ou R (leitura) respostas. A lição mede três coisas que mudam com W e R:

1. **Disponibilidade:** quantas réplicas podem cair antes de escritas ou leituras falharem (N − W e N − R).
2. **Leitura velha:** se R + W ≤ N, a leitura pode não encontrar nenhuma réplica com a última escrita confirmada. Se R + W > N, os conjuntos sempre se cruzam.
3. **Latência:** esperar W de N é esperar a W-ésima mais rápida. W = N espera a pior.

E uma técnica: **read repair**, que corrige a réplica atrasada quando uma leitura percebe a diferença.

- **Slug:** `quorum`. **Capítulo:** `dados`. **Posição em `ORDER`:** depois de `sharding`, fechando o capítulo (pergunta 1).
- **Nível:** `avançado`. **Duração:** a calibrar (6 passos).

### Passos

| # | Tipo | Título provisório | Conceito | O que o aluno observa |
|---|---|---|---|---|
| 1 | problema | Escrever em todas | W = N | Três réplicas, W = 3. Derrube uma: toda escrita falha, porque falta uma confirmação. |
| 2 | solucao | Basta a maioria | W = 2 de 3 | Com W = 2, as escritas sobrevivem a uma réplica fora. Mas com R = 1, parte das leituras volta velha: a réplica que estava fora não tem as escritas recentes. |
| 3 | tecnica | R + W > N | Interseção de quóruns | Com R = 2, a leitura velha vai a zero. O custo: cada leitura espera duas respostas, e com duas réplicas fora as leituras falham. |
| 4 | experimento | A réplica lenta | Quórum corta a cauda | Uma réplica fica lenta. Com W = 3, o p95 das escritas segue a lenta. Com W = 2, ignora a lenta. |
| 5 | tecnica | Consertar ao ler | Read repair | A réplica que voltou está velha. Com read repair, cada leitura que encontra versões diferentes reescreve a mais nova na atrasada, e a leitura velha com R = 1 cai com o tempo. Custo: escritas extras. |
| 6 | desafio | Escolha W e R | Combinar | Uma réplica cai e volta, outra é lenta. O aluno escolhe W e R para escritas sem erro, nenhuma leitura velha e p95 de escrita abaixo da meta. |

## 2. Mudanças mínimas no motor

Mesma regra: **sem os parâmetros novos, nada muda**, e as fixtures de regressão seguem idênticas.

### 2.1 Coordenador de quórum (`server`)

| Parâmetro | Tipo | Padrão | Semântica |
|---|---|---|---|
| `replicas` | `string[]` | ausente | Réplicas sem líder (bancos). Com ele, o nó vira coordenador; `downstream`, `readFrom`, `writeTo` e `shards` são ignorados. N = tamanho da lista. |
| `writeQuorum` | `number` | maioria | Confirmações exigidas numa escrita. |
| `readQuorum` | `number` | maioria | Respostas exigidas numa leitura. |
| `readRepair` | `boolean` | `false` | Depois que **todas** as réplicas responderam a uma leitura (inclusive as que chegaram depois do quórum, como faz o Cassandra em segundo plano), envia a versão mais nova às que responderam com uma mais velha, sem esperar. |

Escrita: o coordenador dá uma versão nova (`++seq`) e manda a todas as N. Responde ok quando W confirmam; falha quando mais de N − W falham. As outras seguem trabalhando e aplicam a escrita quando terminarem. Uma réplica fora não recebe a escrita e não a recupera sozinha (não há anti-entropia em segundo plano; só read repair).

Leitura: manda a todas as N, responde quando R respondem com ok, com a maior versão entre elas; falha quando mais de N − R falham.

Cada réplica guarda a maior versão aplicada por chave. A versão servida é registrada no momento em que a réplica termina a leitura.

### 2.2 Métrica

| Métrica | Definição |
|---|---|
| `quorumStaleRate` | Fração (0..1) das leituras de quórum concluídas cuja versão devolvida é menor que a última versão daquela chave **já confirmada ao cliente** quando a leitura começou. `null` sem coordenador. |

Leituras e escritas usam clientes em grupos separados (`leitura`, `escrita`) para o painel mostrar p95 e erros de cada uma com `métrica@grupo`.

### 2.3 Testes

1. Regressão: fixtures idênticas.
2. W = N com uma réplica fora: 100% das escritas falham; W = N − 1: nenhuma.
3. R + W > N: `quorumStaleRate` = 0 mesmo com réplica caindo e voltando; R = W = 1 com réplica que voltou: > 0.
4. Réplica lenta: p95 de escrita com W = N bem maior que com W = N − 1.
5. Read repair: com R = 1 depois de uma réplica voltar, a leitura velha cai com o tempo.

### 2.4 Fora do escopo

- Hinted handoff, quórum "sloppy", relógios vetoriais e resolução de conflito entre escritas concorrentes (a versão global do coordenador evita conflitos: callout).
- Anti-entropia em segundo plano (Merkle trees): citada no texto.
- Linearizabilidade: quórum R + W > N não a garante sozinho (callout).

## 3. Laboratório

Topologia 10 "Quórum": clientes `leitura` e `escrita` → `coord` (N = 3, W = 2, R = 2) → 3 réplicas. Inspetor do coordenador: W, R, read repair. Painel: `p95@escrita`, `p95@leitura`, `errorRate@escrita`, `errorRate@leitura`, `quorumStaleRate`, `dbRps`.

## Perguntas que estavam em aberto (aceitas como recomendado)

1. **Posição:** depois de `sharding`, fechando o capítulo Dados (recomendado)?
2. **Read repair (passo 5) entra?** Recomendado: sim.
3. **Topologia 10 no Laboratório nesta entrega?** Recomendado: sim.

## Revisões depois da implementação (2026-11-19)

- **R1. Read repair olha todas as respostas, não só as R.** Na primeira versão ele comparava só as respostas que formaram o quórum. Com R = 1 isso é uma resposta só, e o read repair não fazia nada. Agora o coordenador espera as N responderem (sem segurar o cliente, que já recebeu a resposta) e então conserta as atrasadas, como o Cassandra faz em segundo plano. Com a réplica 3 caindo 4 s a cada 12 s, o pico de leituras velhas cai de ~9,5% para ~4,3%.
- **R2. Desafio do passo 6.** Com quedas de 3 s a cada 9 s, as janelas de 3 s ficavam limpas entre as quedas e o estado inicial passava. As quedas passaram a 2 s a cada 4 s, e as condições só valem depois da primeira volta da réplica 3 (antes dela, nenhuma réplica perdeu escrita). Só W = 2, R = 2 resolve: W = 3 falha escritas, R = 3 falha leituras e R + W ≤ 3 devolve leituras velhas.
- **R3. Números medidos.** Passo 2: até ~12% de leituras velhas depois da volta. Passo 3: zero com R = 2, p95 de leitura de ~60 para ~72 ms. Passo 4 (réplica 3 a 30 ms): p95 de escrita ~260 ms com W = 3 e ~105 ms com W = 2.

## Não verificado

- O Laboratório (topologia 10) foi conferido só pelo TypeScript e pelos testes; a lição foi aberta no navegador.
