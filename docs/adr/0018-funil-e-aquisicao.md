# ADR 0018: Funil próprio e páginas de aquisição

- **Status:** aceito
- **Data:** 2026-11-24
- **Afeta:** `server/app.ts` (`/api/evento`, `/api/admin/funil`, `/r/*`), `server/db.ts` (v5, tabela `events`), `server/challenges.ts` (novo), `src/lib/track.ts`, `src/components/AdminFunnel.tsx` (novo), `src/components/Lab.tsx`, `src/components/LessonPlayer.tsx`, `src/components/WeeklyChallenge.tsx` (novo), `src/course/interview.ts` e `practice.ts` (novos), `src/i18n/growth.ts` (novo), `src/pages/index.astro`, `desafio.astro`, `entrevista-system-design.astro` (e as versões em `/en/`), `deploy/site.caddy`, `scripts/og-images.mjs`

## Contexto

O site não sabia de onde vinham as vendas: o `track.ts` só mandava eventos para um Plausible ou Umami que nunca foi configurado. A landing pedia conta antes de qualquer coisa jogável, além da demo do topo. O Gustavo pediu: analytics simples e respeitoso com funil, missões jogáveis sem login, a ponte lição → Laboratório, um desafio semanal compartilhável e uma trilha de entrevista com página própria para busca.

## Decisões

- **Analytics na própria API, não num serviço de fora.** Tabela `events (day, name, ref, visit)`, com índice único nas quatro colunas: o mesmo evento da mesma visita conta uma vez por dia. A visita é um id aleatório guardado em `sessionStorage` (some quando a aba fecha); não há cookie, IP, e-mail nem user-agent no registro. Plausible ou Umami continuam opcionais e recebem os mesmos eventos se o build tiver `PUBLIC_ANALYTICS_SRC`. Sem serviço de fora não há mudança na CSP nem custo mensal.
- **Nomes fechados.** `POST /api/evento` só aceita `landing`, `precos`, `missao`, `missao_ok`, `paywall`, `desafio_ok`, `desafio_link` e `entrevista`. `checkout` e `desafio_visto` só a API grava (no `POST /api/checkout` e na página do link compartilhado), para não serem forjados pelo navegador. Limite de 300 eventos por IP a cada 15 minutos.
- **Funil no painel, com a fonte certa para cada etapa.** `GET /api/admin/funil?dias=N`: visitas da landing e visitas que jogaram uma missão (eventos), contas criadas (`users.created_at`), checkouts abertos (eventos da API) e compras pagas (`purchases`). As etapas não seguem a mesma pessoa (não há id entre visita e conta, de propósito); as taxas entre etapas são de volume.
- **Abandono de lição sem evento novo.** O progresso de cada conta já guarda o passo mais avançado de cada lição (`progress.data.seen`). O painel mostra, por lição, quantas contas abriram, passaram da metade e terminaram, e aponta a lição com o pior término (5+ contas).
- **Missões na landing.** O próprio `Lab` ganhou props: `missions` (lista fechada, sem os modelos prontos), `initial`, `where` (ref do funil) e `onSolved`. A landing carrega o Laboratório com `client:visible` só com as três missões iniciantes (`PUBLIC_MISSIONS`). Cumprir marca o progresso no navegador, como no app.
- **Fim da lição → missão.** `missionForLesson` usa a missão do dia da trilha de entrevista em que a lição está, com exceções onde há uma mais exata (circuit breaker → frete travado). O botão abre `/lab?missao=<id>`, e o Laboratório já começa a missão. Um teste garante que toda lição tem missão.
- **Desafio da semana.** Uma missão por semana ISO (UTC), em rodízio fixo das 10 missões a partir de 23/11/2026. O placar é o custo mensal da arquitetura quando as metas fecham; abrir a solução de referência anula o resultado. O link compartilhado é `/r/<semana>/<missão>/<custo>` (`/en/r/...` em inglês). O Caddy repassa esse caminho à API, que responde um HTML sem script com `og:title` "Resolvi o desafio da semana com US$ 840" e a imagem da missão. O robô do LinkedIn, X e WhatsApp não roda JS, então isso não podia ser uma página estática.
- **Imagem OG por missão, não por resultado.** 20 imagens (10 missões × 2 idiomas) feitas pelo `scripts/og-images.mjs --aquisicao` e commitadas. Gerar PNG por resultado exigiria um renderizador na API (Chromium ou uma biblioteca nativa); o número vai no título, que todas as prévias mostram.
- **Trilha de entrevista.** `src/course/interview.ts` reorganiza as 56 lições e as 10 missões em 14 dias, com uma pergunta de entrevista por dia. A página pública (`/entrevista-system-design`, `/en/system-design-interview`) entra no sitemap, com JSON-LD de `Course` e `FAQPage`. As lições abrem no app (login e volta); as missões públicas, na landing.

## O que ficou de fora

- **Validar o custo do desafio no servidor.** O link pode ser editado à mão para mostrar um custo menor. Validar exigiria rodar a simulação na API com a topologia enviada; só vale se houver placar público.
- **Placar público da semana.** Pediria conta (ou apelido) e a validação acima.
- **Ligar a visita à conta.** Daria o funil por pessoa, mas é exatamente o rastreio que a decisão evita.
