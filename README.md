# Sistemas que Escalam

Curso interativo de system design em que **cada número vem de uma simulação**. Você mexe nos parâmetros, derruba servidores, cumpre desafios e vê p95, erros e custo reagirem ao vivo.

Reconstrução crítica de [designed-to-scale.vercel.app](https://designed-to-scale.vercel.app). A análise está em [`docs/ANALISE.md`](docs/ANALISE.md) os padrões do projeto em [`docs/PADROES.md`](docs/PADROES.md) e as decisões de arquitetura em [`docs/adr/`](docs/adr/).

## Rodando

```bash
npm install
npm run dev       # http://localhost:4321
npm test          # motor + validação de todas as lições
npm run test:e2e  # navegador: abre cada lição, resolve um desafio e uma missão
npm run build     # astro check + build estático em dist/
```

## O que tem

- **29 lições** em 7 capítulos (latência, cauda em escala, gargalo, como o custo cresce, escala, autoscaling, balanceamento, cache, CDN, replicação, consistência, sharding, quórum, pool de conexões, filas, idempotência, SLOs, rate limiting, timeouts e retries, circuit breaker, bulkhead, multi-região, publicar e assinar, sagas, servir modelos, RAG, tokens, e os projetos de um encurtador de URL e de um assistente de chat com IA), com 159 passos simulados, 37 desafios e um quiz por lição.
- **Laboratório**: 14 topologias prontas, 4 missões e um modo de montar a sua (adicionar, ligar e remover componentes), inspetor com máquina e uso de CPU, RAM, rede e disco, e injeção de falhas.
- Busca `⌘K` ou `/` por lições, passos e termos do glossário.
- Progresso local, deep link por passo (`/licoes/cache#passo-3`), temas claro e escuro, mobile e teclado (`←` `→` `espaço` `R` `F`).

## Stack

Astro 5 (HTML estático por rota) com ilhas React 19 e TypeScript. Testes com Vitest. Sem biblioteca de UI: o design system está em `src/styles/`.
