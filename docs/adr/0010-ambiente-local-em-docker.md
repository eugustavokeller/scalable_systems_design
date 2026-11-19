# ADR 0010: Ambiente local em Docker, sem trocar o banco

- **Status:** aceito
- **Data:** 2026-11-19
- **Afeta:** `compose.dev.yml` (novo), `deploy/site.caddy` (novo), `deploy/Caddyfile`, `deploy/Caddyfile.dev` (novo), `Dockerfile`, `docs/DOCKER.md`

## 1. Contexto

O deploy já usa Docker (Caddy + API Node com SQLite). Localmente, porém, o que só existe na produção não era testável sem a VPS: o Caddy protegendo `/conteudo/*` com `forward_auth`, o envio do link de login por SMTP e os webhooks do Stripe. O pedido foi avaliar o que de fato precisa de container, incluindo trocar SQLite por Postgres ou adicionar Redis.

## 2. Decisão

### 2.1 O que entra em container

- **web (Caddy) e api**: as mesmas imagens do `Dockerfile` de produção. As rotas do Caddy saíram para `deploy/site.caddy`, importado pela produção (com HTTPS e HSTS) e pelo `Caddyfile.dev` (HTTP em :80). Assim o bloqueio testado localmente é o mesmo que vai para a VPS.
- **Mailpit**: um SMTP falso com caixa de entrada na web. A API usa o caminho de produção (nodemailer com login SMTP) em vez de imprimir o link no log.
- **stripe-cli**, só com `--profile stripe`: recebe os eventos do modo de teste e repassa para `/api/stripe/webhook`. Sem ele, testar o webhook exigiria uma URL pública.

### 2.2 O que não entra

- **Postgres**: não. O volume é pequeno (contas, compras, sugestões), há um processo só, e o SQLite em WAL aguenta com folga milhares de escritas por segundo nesse perfil. O Postgres traria um serviço a mais para operar, backup e atualização de versão, driver nativo, pool de conexões e migrações em outro dialeto, sem resolver um problema que exista hoje. Reavaliar quando houver mais de uma instância da API (o SQLite não é compartilhável entre máquinas) ou necessidade de réplica para leitura.
- **Redis**: não. Os candidatos seriam sessões e o limite por IP. As sessões já estão no SQLite, com uma leitura por chave primária. O limite por IP em memória está certo para um processo só. Redis passa a valer junto com a segunda instância da API, pelo mesmo motivo do Postgres.
- **Astro dev em container**: não. O hot reload em bind mount no macOS é mais lento e o fluxo `npm run dev` já é bom para escrever lições. O Docker local é para testar a plataforma, não para editar conteúdo.

## 3. Consequências

- Dois fluxos locais documentados em `docs/DOCKER.md`: sem Docker para conteúdo, com Docker para a plataforma.
- O projeto do compose local se chama `sqe-dev`, então os volumes não se misturam com os da produção.
- O gatilho para revisitar a decisão de banco é escalar a API horizontalmente, o mesmo raciocínio que o curso ensina nas lições de replicação e pool de conexões.
