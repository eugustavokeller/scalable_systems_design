# ADR 0003: Lição "Sharding" (particionar os dados)

- **Status:** proposto (implementação começou pelas recomendações; ver "Perguntas em aberto")
- **Data:** 2026-11-19
- **Afeta:** `src/lib/sim` (motor), `src/lib/metrics.ts`, `src/course/lessons/sharding.ts`, `src/course/glossary/sharding.ts`, `src/course/curriculum.ts`, `src/components/Lab.tsx`, `src/components/SimView.tsx`

## 1. Contexto

`replicacao` termina com a promessa: réplicas dividem leituras, mas toda réplica aplica todas as escritas, e "para escalar escritas é preciso dividir os dados". O termo [[sharding]] já está no glossário dela, e nenhuma lição o ensina.

O motor não consegue dividir dados: um `server` manda tudo para um único `downstream`, ou separa só leitura (`readFrom`) de escrita (`writeTo`). Não há noção de qual nó é dono de qual chave.

### Recorte didático

A lição trata **particionamento com um roteador**: cada chave tem um dono, e a escolha da função que decide o dono tem consequências medidas.

1. **Escalar escritas.** Um primário satura com escritas; dividir as chaves entre N bancos divide a carga.
2. **Como escolher o dono.** Por faixa de chave é simples e mantém vizinhos juntos, mas concentra o acesso quando as chaves populares são vizinhas. Por hash espalha.
3. **Chave quente.** Nem o hash salva quando uma única chave recebe boa parte do tráfego: ela tem um dono só.
4. **Mudar o número de shards.** Com `hash % N`, adicionar um shard muda o dono de quase todas as chaves. Com hash consistente, só de ~1/N.
5. **Consultas que cruzam shards.** Uma busca que não usa a chave precisa perguntar a todos (scatter-gather), e espera o mais lento: mais shards pioram a cauda.

- **Slug:** `sharding`. **Capítulo:** `dados`. **Posição em `ORDER`:** depois de `consistencia`, antes de `filas` (pergunta 2).
- **Nível:** `avançado`. **Duração:** a calibrar (7 passos).

### Passos

| # | Tipo | Título provisório | Conceito | O que o aluno observa |
|---|---|---|---|---|
| 1 | problema | Escritas não cabem num banco | Limite de escrita de um primário | Carga de escrita alta num único banco: fila, p95 e erros. Réplicas não ajudariam (callout que retoma `replicacao`). |
| 2 | solucao | Dividir as chaves | Sharding por hash, número de shards ao vivo | Com 1 → 4 shards (slider), o p95 cai e cada shard recebe ~1/N das escritas. |
| 3 | problema | Faixas e o shard quente | Partição por faixa com acesso concentrado | Por faixa, as chaves populares (vizinhas) caem todas no primeiro shard: `shardSkew` alto e p95 ruim mesmo com 4 shards. Trocar para hash espalha. |
| 4 | experimento | A chave mais quente do mundo | Chave quente | Com `zipf` alto, até o hash deixa um shard bem mais carregado: a chave número 1 tem um dono só. Mais shards não resolvem (`shardSkew` sobe). Callout: cache na frente, dividir a chave, réplicas daquele shard. |
| 5 | tecnica | Adicionar um shard sem mover tudo | `hash % N` contra hash consistente | Ao passar de 4 para 5 shards, `movedRate` vai a ~80% com `hash % N` e ~20% com hash consistente. |
| 6 | problema | A busca que pergunta a todos | Scatter-gather e cauda | Com uma fração de buscas sem chave, o p95 dessas buscas sobe com o número de shards: espera o mais lento de N. |
| 7 | desafio | Escolha os shards | Combinar | Carga de escrita alta e algumas buscas em todos os shards. O aluno escolhe estratégia e número de shards para cumprir p95 de escrita, p95 geral e um teto de custo. Poucos shards saturam; muitos pioram a busca e o custo. |

## 2. Mudanças mínimas no motor

Mesma regra dos ADRs anteriores: **sem os parâmetros novos, nada muda**, inclusive o RNG, e as fixtures de regressão seguem idênticas.

### 2.1 Roteamento por shard (`server`)

| Parâmetro | Tipo | Padrão | Semântica |
|---|---|---|---|
| `shards` | `string[]` | ausente | Bancos donos de partições. Com ele, `downstream`/`readFrom`/`writeTo` são ignorados. |
| `shardCount` | `number` | `shards.length` | Quantos dos `shards` estão em uso (os primeiros). Controle ao vivo. Os fora de uso não recebem carga nem custam. |
| `shardStrategy` | `'hash-mod' \| 'consistent' \| 'range'` | `'hash-mod'` | `hash-mod`: `hash(chave) % n`. `consistent`: anel com 64 nós virtuais por shard, posições derivadas do id do shard. `range`: `floor(chave × n / keySpace)`. |
| `keySpace` | `number` | 2000 | Tamanho do espaço de chaves para `range` (igual ao `keys` do cliente). |

O hash é uma função inteira fixa da chave (sem RNG).

### 2.2 Busca em todos os shards (`client` e `server`)

| Parâmetro | Tipo | Padrão | Semântica |
|---|---|---|---|
| `client.scatterRatio` | `number` (0..1) | 0 | Fração de leituras que são buscas sem chave. |

Uma busca chega ao roteador e vai a **todos** os shards em uso, em paralelo; o roteador responde quando o último responde (ok só se todos derem ok). O sorteio de `scatterRatio` só consome o RNG quando o parâmetro é > 0.

### 2.3 Métricas

| Métrica | Onde | Definição |
|---|---|---|
| `shardSkew` | `Snapshot` | Carga do shard mais carregado ÷ média dos shards em uso (1 = equilibrado). `null` sem roteador de shards. |
| `movedRate` | `Snapshot` | Fração (0..1) dos pedidos na janela cuja chave, ao chegar, tem um dono diferente do dono da última vez que foi vista (precisaria migrar). `null` sem roteador. |
| `scatterP95` | `Snapshot` | p95 das buscas em todos os shards, na janela. `null` sem buscas. |

### 2.4 Testes

1. Regressão: fixtures idênticas.
2. `hash-mod` e `consistent` espalham chaves uniformes com `shardSkew` < 1,3; `range` com `zipf` 1,2 passa de 2.
3. De 4 para 5 shards: `movedRate` (logo depois da mudança, com chaves uniformes) ~0,8 em `hash-mod` e < 0,35 em `consistent`.
4. Scatter: com 8 shards, o `scatterP95` é maior que com 2.
5. Fora de uso não custa: `cost` cai ao reduzir `shardCount`.

### 2.5 Fora do escopo

- Migração real de dados (o `movedRate` mede o quanto teria de migrar, não simula a cópia).
- Shards com réplicas e failover por shard (dá para montar com os nós de hoje, mas não entra na lição).
- Transações entre shards.

## 3. Laboratório

Topologia 9 "Shards": `users` (escrita alta) → `router` (server com `shards: s1..s6`, `shardCount: 3`) → 6 bancos. Inspetor do roteador: `shardCount`, `shardStrategy`; do cliente: `zipf`, `scatterRatio`. Painel: `p95`, `errorRate`, `shardSkew`, `movedRate`, `scatterP95`, `cost`.

## 4. Custos (todos medidos ou em callout)

| Técnica | Custo |
|---|---|
| Sharding | Cada shard é um banco a operar; consultas sem chave viram scatter-gather; transações e joins entre shards ficam difíceis. |
| Por faixa | Concentra acesso quando as chaves populares são vizinhas (ids sequenciais, datas). Em troca, varre faixas num shard só. |
| Por hash | Perde a ordem: buscar uma faixa vira scatter-gather. |
| Hash consistente | Mais complexo, e com poucos nós virtuais a divisão fica desigual. |

## Perguntas em aberto (decisões do Gustavo)

1. **Sharding é a próxima lição?** Alternativa: a lição de quórum adiada no ADR 0001. Recomendação: sharding, que fecha a promessa feita em `replicacao` e exige menos do motor.
2. **Posição:** no capítulo Dados, depois de `consistencia` (recomendado), ou no fim do curso?
3. **Scatter-gather (passo 6) entra?** Recomendado: sim; é o custo mais concreto do sharding.
4. **Topologia 9 no Laboratório nesta entrega?** Recomendado: sim.

## Não verificado

- Nenhum número foi rodado no simulador ainda.
