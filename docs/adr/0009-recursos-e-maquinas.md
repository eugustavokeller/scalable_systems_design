# ADR 0009: Recursos de cada componente e catálogo de máquinas

- **Status:** aceito (roteiro aprovado pelo Gustavo em 2026-11-19, itens 1 e 2)
- **Data:** 2026-11-19
- **Afeta:** `src/lib/sim` (motor), `src/lib/sim/machines.ts` (novo), `src/components/Lab.tsx`, `src/components/SimView.tsx`, `src/components/LessonPlayer.tsx`

## 1. Contexto

Hoje a capacidade de um nó é um número solto: `concurrency` (vagas) × `serviceMs` (tempo por pedido). O aluno vê "% ocupado", mas não vê **o quê** está ocupado, e o curso não consegue ensinar a pergunta mais comum de capacidade: qual recurso acaba primeiro, CPU, memória, rede ou disco?

O Gustavo pediu para mostrar a capacidade e a configuração de cada componente (CPU, RAM, banda) e o uso de cada serviço.

## 2. Decisão

### 2.1 Quatro recursos, cada um com efeito medido

Cada `server`, `db`, `worker` e `cache` pode declarar a máquina em que roda. Um recurso só **muda o comportamento** quando é declarado; sem ele, o nó se comporta como hoje (as fixtures de regressão seguem idênticas).

| Recurso | Parâmetros | Uso medido | Efeito ao passar do limite |
|---|---|---|---|
| CPU | `vcpu`; `cpuShare` (0..1, fração do tempo de serviço gasta em CPU; padrão 1) | tempo de CPU na janela ÷ (`vcpu` × tempo) | Com mais trabalho de CPU em andamento que `vcpu`, o serviço estica na proporção (`(rodando × cpuShare) ÷ vcpu`). |
| RAM | `ramGb`; `memPerReqMb` (memória por pedido em andamento ou na fila; padrão 2); `baseRamGb` (processo vazio; padrão 0,5); cache: `itemKb` (padrão 4) | (base + pedidos × memória por pedido + itens do cache × tamanho) ÷ `ramGb` | Acima de 100%, o sistema troca memória com o disco (swap): o serviço fica 4× mais lento. |
| Rede | `netMbps`; tamanho da resposta no cliente: `respKb` (padrão 2) | bits enviados por segundo (média móvel de 1 s) ÷ banda | Cada resposta leva `respKb × 8 ÷ netMbps` ms para sair, dividido por (1 − uso): perto de 100%, o envio enfileira. |
| Disco | `diskIops` | operações de disco por segundo (cada pedido num `db` = 1) ÷ IOPS | O disco é um dispositivo compartilhado: o serviço estica por 1 ÷ (1 − uso), até 20× quando passa de 95%. |

Sem `vcpu`, o uso de CPU mostrado é o mesmo modelo com `vcpu = concurrency` e `cpuShare = 1`, sem efeito. Ou seja: a fração do tempo em que as vagas estão **processando**, não esperando outro serviço. Isso já é mais informativo que o "% ocupado" de hoje, que conta a espera pelo `downstream` como ocupação.

RAM, rede e disco só aparecem quando declarados.

### 2.2 Onde aparece

- `NodeMetrics.res = { cpu, ram?, net?, disk? }` (frações; podem passar de 1) e `NodeMetrics.bottleneck` (o recurso mais usado, quando ≥ 85%).
- Inspetor do Laboratório e do player: a máquina (ex.: "4 vCPU · 8 GB · 1 Gbps · 3.000 IOPS") e uma barra de uso por recurso, colorida por `--good`, `--warn`, `--bad`.
- Diagrama: o subtítulo do nó ganha "gargalo: RAM" quando houver um.

### 2.3 Catálogo de máquinas (item 2)

`src/lib/sim/machines.ts` (dentro do motor, que não importa nada de fora) lista tamanhos (ex.: `small` = 2 vCPU / 4 GB / 500 Mbps, `large` = 8 vCPU / 32 GB / 2 Gbps), cada um com `costPerMonth`. O parâmetro `machine` de um nó aplica o tamanho (vCPU, RAM, rede, disco, custo). Controle `machine` no inspetor: escala vertical vira "trocar de máquina", com custo coerente. Valores explícitos no nó têm prioridade sobre os do catálogo.

### 2.4 Revisão (roteiro 2, item 1)

- **RAM do cache.** Com `ramGb` declarado, o cache guarda no máximo `(ramGb − baseRamGb) ÷ itemKb` itens, mesmo que `capacity` seja maior: ele descarta em vez de entrar em swap, como um Redis com `maxmemory`. A lição `cache` ganhou o passo "Um cache maior que a memória" (acerto de ~60% na máquina pequena, ~90% na de memória).
- **Máquina por réplica.** Já funcionava (cada `db` aceita `machine`). A lição `replicacao` ganhou "A réplica mais fraca": uma réplica de 1 vCPU no rodízio derruba o sistema enquanto a outra fica folgada.

## 3. Alternativas descartadas

- **Mostrar recursos fictícios sem efeito.** Seria mais simples, mas o aluno veria "RAM 120%" sem nada acontecer. Todo número mostrado precisa ter efeito no modelo.
- **Simular memória por objeto ou rede por pacote.** Muito detalhe para o que a lição precisa: a ordem de grandeza e qual recurso acaba primeiro.

## 4. Testes

1. Regressão: fixtures idênticas.
2. CPU: com `vcpu` menor que o trabalho de CPU, o p95 sobe e `res.cpu` > 1; serviço com `cpuShare` baixo e muita espera mostra CPU baixa mesmo com vagas cheias.
3. RAM: fila longa com `memPerReqMb` alto passa de 100%, e o p95 piora (swap).
4. Rede: `respKb` grande satura `netMbps`, e a latência sobe sem a CPU estar cheia.
5. Disco: escritas acima de `diskIops` deixam o banco lento com CPU sobrando.
6. Catálogo: `machine` aplica os valores e o custo; valor explícito vence.
