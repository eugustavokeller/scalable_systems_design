# Sistemas que Escalam

Curso interativo, **gratuito e de código aberto** de system design em que **cada número vem de uma simulação**. Você mexe nos parâmetros, derruba servidores, cumpre desafios e vê p95, erros e custo reagirem ao vivo.

No ar em **[breakthesystems.com](https://breakthesystems.com)** (português na raiz, inglês em `/en/`). O curso inteiro é grátis com uma conta e um perfil curto; quem quiser apoia com qualquer valor a partir de US$ 1 (ADR 0020).

Reconstrução crítica de [designed-to-scale.vercel.app](https://designed-to-scale.vercel.app). A análise está em [`docs/ANALISE.md`](docs/ANALISE.md) os padrões do projeto em [`docs/PADROES.md`](docs/PADROES.md) e as decisões de arquitetura em [`docs/adr/`](docs/adr/).

## Rodando

```bash
npm install
npm run dev       # http://localhost:4321
npm test          # motor + validação de todas as lições
npm run test:e2e  # navegador: abre cada lição, resolve um desafio e uma missão
npm run build     # astro check + build estático em dist/
npm run i18n:extract  # lista em i18n-work/ o que falta traduzir (rótulos e lições)
```

## O que tem

- **56 lições** em 8 capítulos (fundamentos, escala, dados, comunicação, arquitetura, confiabilidade, sistemas com IA e estudos de caso), de latência, HTTP, APIs e estimativa até consistência, quórum, eleição de líder, outbox, logs particionados, CQRS, deploy sem queda, observabilidade, backup e autenticação, com os projetos de encurtador de URL, feed, chat, pagamentos, reservas, notificações, streaming de vídeo e assistente com IA. São 295 passos simulados, 63 desafios e um quiz por lição. O mapa completo de assuntos está em `docs/MAPA-DE-ASSUNTOS.md`.
- **Laboratório**: 22 topologias prontas, 4 missões e um modo de montar a sua (adicionar, ligar e remover componentes), inspetor com máquina e uso de CPU, RAM, rede e disco, e injeção de falhas.
- Busca `⌘K` ou `/` por lições, passos e termos do glossário.
- **Português e inglês**: português na raiz, inglês em `/en/` (marca "Break the Systems"), com hreflang, preço em USD e e-mails no idioma da página. As lições em inglês são só texto sobre a lição em português; um teste acusa tradução faltando ou velha (ADR 0017).
- Progresso local, deep link por passo (`/licoes/cache#passo-3`), temas claro e escuro, mobile e teclado (`←` `→` `espaço` `R` `F`).

## Stack

Astro 5 (HTML estático por rota) com ilhas React 19 e TypeScript. Testes com Vitest. Sem biblioteca de UI: o design system está em `src/styles/`.

## Licença e contribuições

O código está sob a licença [MIT](LICENSE). O texto das lições, desafios, quizzes e glossário está sob [CC BY-NC-SA 4.0](LICENSE-CONTENT.md). Contribuições são bem-vindas: veja [`CONTRIBUTING.md`](CONTRIBUTING.md). Vulnerabilidades: [`SECURITY.md`](SECURITY.md).
