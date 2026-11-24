# Publicação

O site é estático (`npm run build` gera `dist/`). Contas, cobrança e sugestões ficam numa API Node pequena (`server/`) com Postgres e Redis (sem Docker, SQLite e memória; veja o [ADR 0010](adr/0010-ambiente-local-em-docker.md)). Em produção, o Caddy serve o site, faz HTTPS automático e repassa `/api/*` para a API.

```
navegador ──HTTPS──> Caddy (web) ──/api/*──> Node (api) ──> Postgres (contas, compras, sugestões)
                          │                          └──> Redis (cache de sessão, limite por IP)
                          └── /*  ──> dist/ (HTML estático)
Stripe ──webhook──> /api/stripe/webhook
```

## Rodando local

```bash
npm run api     # API em :8787 (sem SMTP, o link de login aparece no terminal)
npm run dev     # site em :4321, repassa /api para a API
```

Para ver o bloqueio de pagamento no `npm run dev`, rode com `PUBLIC_PAYWALL=1 npm run dev`. Sem essa variável, todas as lições ficam abertas (é o padrão para quem escreve conteúdo).

Para testar a plataforma como na produção (Caddy protegendo `/conteudo/*`, Postgres, Redis, e-mail por SMTP no Mailpit e webhooks do Stripe em modo de teste), use `docker compose -f compose.dev.yml up --build`. O passo a passo está em [`DOCKER.md`](DOCKER.md).

## Na VPS (Hostinger, Ubuntu)

1. Instale o Docker: `curl -fsSL https://get.docker.com | sh`.
2. No DNS do domínio, crie registros **A** para `@` e `www` apontando para o IP da VPS.
3. Copie o projeto para a VPS (git clone com chave de deploy, ou `rsync`).
4. `cp deploy/env.example .env` e preencha (domínio, `POSTGRES_PASSWORD`, `ADMIN_EMAILS`, Google, Stripe, SMTP). O passo a passo do Google está em [`DOCKER.md`](DOCKER.md#testar-o-login-com-google)..
5. `docker compose up -d --build`. O Caddy emite o certificado HTTPS sozinho na primeira visita.
6. Atualizar: `git pull && docker compose up -d --build`.

Libere as portas 80 e 443 no firewall da VPS (painel da Hostinger e `ufw`, se ativo).

## Variáveis

| Variável | Onde | Para quê |
|---|---|---|
| `DOMAIN` | `.env` | domínio principal; o build usa `https://$DOMAIN` como `SITE_URL` |
| `SITE_URL` | build e API | link canônico, sitemap, links do e-mail e retorno do Stripe |
| `PUBLIC_PRICE_LABEL` | build | **obrigatório**: preço mostrado na home, no paywall e na página de compra (ex.: `'R$ 197'`, com aspas simples no `.env`); o valor cobrado é o do Stripe |
| `PUBLIC_SUPPORT_EMAIL` | build | **obrigatório**: e-mail de suporte no rodapé, nas políticas e no e-mail de compra; é por ele que chegam os pedidos de reembolso |
| `PUBLIC_SELLER_NAME`, `PUBLIC_SELLER_DOC` | build | **obrigatórios**: quem vende e o CPF/CNPJ, exigidos pelo Decreto 7.962/2013 e mostrados no rodapé e nas políticas |
| `PUBLIC_AUTHOR_NAME`, `PUBLIC_AUTHOR_BIO`, `PUBLIC_AUTHOR_URL` | build | opcionais: a seção "Quem fez" da home (padrão em `src/lib/site.ts`) |
| `PUBLIC_TEAM_SEAT_LABEL`, `PUBLIC_TEAM_SEAT_LABEL_EN` | build | opcionais: preço por assento do plano para times (ADR 0019); vazio, a seção de times não aparece |
| `PUBLIC_ANALYTICS_SRC`, `PUBLIC_ANALYTICS_SITE`, `ANALYTICS_ORIGIN` | build e Caddy | opcionais: o funil já é contado pela própria API (ADR 0018, painel `/admin`); isto só manda os mesmos eventos também para um Plausible ou Umami; `ANALYTICS_ORIGIN` libera o domínio na CSP |
| `PUBLIC_PAYWALL` | build | `1` liga o bloqueio das lições pagas (o Dockerfile já liga). Com ele, o build **falha** sem os quatro dados públicos obrigatórios |
| `ADMIN_EMAILS` | API | e-mails que abrem o painel `/admin` (vírgula entre eles); a pessoa entra com Google ou link, sem senha |
| `ADMIN_TOKEN` | API | opcional, só para scripts (`Authorization: Bearer`, mínimo 24 caracteres) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | API | login com Google; sem os dois, só o link por e-mail |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` | API | cobrança; sem as três, o botão de compra avisa que ainda não está disponível |
| `STRIPE_TEAM_PRICE_ID`, `STRIPE_TEAM_PRICE_ID_EN` | API | opcionais: preço avulso por assento do plano para times, em BRL e USD |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | API | e-mail com o link de login |
| `POSTGRES_PASSWORD` | `.env` | senha do Postgres; o compose monta a `DATABASE_URL` da API com ela |
| `DATABASE_URL` | API | `postgres://...` usa o Postgres; sem ela, SQLite em `DB_PATH` (padrão `data/app.db`) |
| `REDIS_URL` | API | `redis://...` liga o cache compartilhado; sem ela, cache em memória (um processo só) |
| `DB_POOL_SIZE` | API | conexões por instância da API no Postgres (padrão 10) |

## Stripe

1. Crie um **produto** com um **preço único** (pagamento avulso, não recorrente) e copie o `price_...` para `STRIPE_PRICE_ID`.
2. Em Configurações > Métodos de pagamento, ative **cartão** e **Pix**.
3. Em Desenvolvedores > Webhooks, crie um endpoint `https://SEU_DOMINIO/api/stripe/webhook` com os eventos `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `charge.dispute.created` e `charge.dispute.closed`. Copie o `whsec_...` para `STRIPE_WEBHOOK_SECRET`.
4. Plano para times (opcional): no mesmo produto, ou num produto "Curso completo para times", crie dois **preços únicos por unidade** (um em BRL, um em USD) e copie para `STRIPE_TEAM_PRICE_ID` e `STRIPE_TEAM_PRICE_ID_EN`. O checkout cobra a quantidade de assentos e gera fatura (Stripe Invoicing cobra uma pequena taxa por fatura).
5. Teste antes com as chaves de teste (`sk_test_...`) e o cartão `4242 4242 4242 4242`.

## Backup

O Postgres é a fonte da verdade (o Redis é só cache e pode ser perdido). Backup no mesmo disco da VPS não protege contra a perda da VPS: use `deploy/backup.sh`, que faz o `pg_dump` e envia para um bucket S3/B2/R2 com o `rclone`, apagando cópias com mais de 30 dias. Configure o remoto com `rclone config` e agende na crontab (o comando está no topo do script).

Antes do lançamento, teste uma restauração de verdade num Postgres descartável:

```bash
docker compose exec -T postgres pg_restore -U sqe -d sqe --clean < sqe-AAAA-MM-DD-HHMM.dump
```

## Monitoramento

- **Uptime:** um monitor externo (UptimeRobot, Better Stack ou similar) em `https://SEU_DOMINIO/api/health`, com alerta por e-mail. A rota responde 503 sem banco e 200 com `"cache":"redis:fora"` quando só o Redis caiu.
- **Webhooks:** no painel do Stripe, ligue os avisos de falha de entrega do endpoint. Um webhook que falha é reenviado pelo Stripe por até 3 dias e a API só registra o evento depois de aplicá-lo, então nada se perde enquanto você corrige.
- **Logs:** `docker compose logs api --since 1h | grep erro`.

## Imagens de compartilhamento

As imagens `og:image` ficam em `public/og/` (uma por lição) e são commitadas. Quando entrar ou mudar uma lição, gere de novo: `npm run build && npm run og`.

## CI

`.github/workflows/ci.yml` roda, em todo push na `main` e em pull requests: `npm test`, o build aberto, o build de produção (com acesso pago e os dados públicos obrigatórios) e os testes da API contra Postgres e Redis de verdade (`services` do GitHub Actions).
