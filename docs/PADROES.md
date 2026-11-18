# Padrões do projeto

## Arquitetura

```
src/
  lib/sim/          motor de simulação (TS puro, sem DOM, 100% testável)
    engine.ts       Sim + nós (Station, LoadBalancer, Cache, Queue, Limiter, Client)
    types.ts        NodeSpec, Scenario, Snapshot, MetricKey
  lib/metrics.ts    catálogo de métricas: rótulo, formato, limiares bom/atenção/ruim
  lib/progress.ts   progresso em localStorage (versionado, à prova de storage bloqueado)
  course/
    curriculum.ts   capítulos + ORDEM das lições
    builders.ts     construtores de nós com posições padronizadas
    lessons/*.ts    uma lição por arquivo
    glossary/*.ts   termos por lição
    lessons.test.ts validador de conteúdo
  components/       ilhas React (player, laboratório, busca, diagrama)
  pages/            rotas Astro (HTML estático)
  styles/           tokens.css (design tokens) + global.css (componentes)
```

Regra de dependência: `lib/sim` não importa nada do projeto, `course` importa só `lib`, e `components` importa ambos.

## Escrevendo uma lição

1. Crie `src/course/lessons/<slug>.ts` exportando `lesson: Lesson`.
2. Adicione o slug em `ORDER` (`curriculum.ts`).
3. Crie `src/course/glossary/<slug>.ts` com os termos novos que usar em `[[termo]]`.
4. Rode `npm test`.

### Anatomia de um passo

```ts
{
  kind: 'desafio',                      // problema | solucao | tecnica | experimento | desafio
  title: 'Adapte-se à carga real',
  body: ['Texto com **ênfase**, `código` e [[termo do glossário]].'],
  callout: { kind: 'dica', text: '…' }, // alerta | dica | ideia
  scenario: { nodes: [users('users', { target: 'lb', rps: 150 }), lb('lb', { targets: ['a','b','c'] }), ...pool(3)] },
  watch: ['p95', 'errorRate', 'throughput'],
  controls: [{ type: 'select', node: 'lb', param: 'strategy', label: 'Estratégia', options: [...] }],
  challenge: {
    goal: 'p95 < 200 ms sem erros',
    conditions: [{ label: 'p95 < 200 ms', test: (s) => s.p95 != null && s.p95 < 200 }],
    holdMs: 4000,
    solution: [{ node: 'lb', param: 'strategy', value: 'least-conn' }],
  },
  script: [{ at: 2000, label: 'Servidor A caiu', run: (sim) => sim.setDown('a', true) }],
}
```

### Regras de conteúdo (verificadas por teste)

- 4 passos ou mais e 3 perguntas de quiz ou mais, cada uma com exatamente uma resposta certa e um `why`.
- Todo controle e todo `highlight` aponta para um nó que existe.
- Todo desafio **não começa resolvido** e **é resolvido pela `solution`**, mantendo as condições por `holdMs`.
- Todo `[[termo]]` existe no glossário, e nenhum termo é definido em dois arquivos.

### Regras editoriais

- Um conceito por passo. Comece pelo problema e só depois mostre a solução.
- Diga o que observar: “aumente a carga e veja o p95”.
- Seja crítico: toda técnica tem custo. Escreva qual é.
- Calibre números rodando o simulador, nunca de cabeça. Prefira margens folgadas nos desafios.
- Texto original. Não copie de cursos existentes.

## Simulador: referência rápida

| Nó | Parâmetros principais | Padrões |
|---|---|---|
| `client` | `rps`, `writeRatio`, `heavyRatio`, `keys`, `zipf`, `timeoutMs`, `retry`, `maxAttempts`, `netMs` | 60 rps, timeout 2 s, sem retry |
| `server` / `db` / `worker` | `concurrency`, `serviceMs`, `queueLimit`, `downstream`, `readFrom`, `writeTo`, `replicaOf`, `lagMs` | servidor: 4 × 40 ms ≈ 100 rps |
| `lb` | `targets`, `strategy`, `healthChecks` | round robin, sem health check |
| `cache` | `capacity`, `ttlMs`, `downstream` | 200 itens, TTL 30 s, LRU |
| `queue` | `worker`, `maxBacklog` | entrega at-least-once |
| `limiter` | `enabled`, `perClientRps`, `burst`, `downstream` | token bucket por cliente |

- O tempo de serviço é metade fixo e metade exponencial, o que dá uma cauda realista.
- O RNG é determinístico (`seed`), então o mesmo passo reproduz o mesmo resultado.
- As arestas do diagrama são **derivadas** dos parâmetros (`target`, `targets`, `downstream`…) e não precisam ser declaradas.
- Coordenadas: colunas `COL` em `builders.ts`. O diagrama ajusta o enquadramento sozinho.

## Design system

- **Tokens** em `src/styles/tokens.css`. Componentes nunca usam cor literal.
- **Tema escuro e claro**, definidos pelo sistema ou escolhidos manualmente (salvo em `dss:theme`) e aplicados antes da primeira pintura.
- **Semântica de cor**: `--good`, `--warn` e `--bad` são só para estado de métrica e de nó. `--accent` é para ação e foco. Os matizes `--hue-*` identificam o tipo de nó e o capítulo.
- **Tipografia**: Inter para texto e JetBrains Mono para números, rótulos técnicos e código.
- **Movimento**: `--dur-*` e `--ease-*`, zerados com `prefers-reduced-motion`. Os pacotes do diagrama também respeitam essa preferência.
- **Componentes base**: `.btn` (`--primary`, `--sm`, `--lg`), `.iconbtn`, `.chip`, `.card`, `.segmented`, `.switch`, `input[type=range]`, `.callout`, `.metric`, `.chaos__btn`.
- **Acessibilidade**: foco visível, `role=radiogroup` nos seletores, `role=switch`, nós do diagrama focáveis no laboratório, roteiro em texto de cada lição, atalhos que não disparam dentro de campos.
