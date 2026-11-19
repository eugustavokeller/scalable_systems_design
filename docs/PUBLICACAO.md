# Publicação

O site é estático (`npm run build` gera `dist/`). Contas, cobrança e sugestões ficam numa API Node pequena (`server/`) com SQLite. Em produção, o Caddy serve o site, faz HTTPS automático e repassa `/api/*` para a API.

```
navegador ──HTTPS──> Caddy (web) ──/api/*──> Node (api) ──> SQLite (/data/app.db)
                          └── /*  ──> dist/ (HTML estático)
Stripe ──webhook──> /api/stripe/webhook
```

## Rodando local

```bash
npm run api     # API em :8787 (sem SMTP, o link de login aparece no terminal)
npm run dev     # site em :4321, repassa /api para a API
```

Para ver o bloqueio de pagamento no `npm run dev`, rode com `PUBLIC_PAYWALL=1 npm run dev`. Sem essa variável, todas as lições ficam abertas (é o padrão para quem escreve conteúdo).

Para testar a plataforma como na produção (Caddy protegendo `/conteudo/*`, e-mail por SMTP no Mailpit e webhooks do Stripe em modo de teste), use `docker compose -f compose.dev.yml up --build`. O passo a passo está em [`DOCKER.md`](DOCKER.md).

## Na VPS (Hostinger, Ubuntu)

1. Instale o Docker: `curl -fsSL https://get.docker.com | sh`.
2. No DNS do domínio, crie registros **A** para `@` e `www` apontando para o IP da VPS.
3. Copie o projeto para a VPS (git clone com chave de deploy, ou `rsync`).
4. `cp deploy/env.example .env` e preencha (domínio, `ADMIN_TOKEN`, Stripe, SMTP).
5. `docker compose up -d --build`. O Caddy emite o certificado HTTPS sozinho na primeira visita.
6. Atualizar: `git pull && docker compose up -d --build`.

Libere as portas 80 e 443 no firewall da VPS (painel da Hostinger e `ufw`, se ativo).

## Variáveis

| Variável | Onde | Para quê |
|---|---|---|
| `DOMAIN` | `.env` | domínio principal; o build usa `https://$DOMAIN` como `SITE_URL` |
| `SITE_URL` | build e API | link canônico, sitemap, links do e-mail e retorno do Stripe |
| `PUBLIC_PRICE_LABEL` | build | preço mostrado na página de compra (ex.: `R$ 197`); o valor cobrado é o do Stripe |
| `PUBLIC_PAYWALL` | build | `1` liga o bloqueio das lições pagas (o Dockerfile já liga) |
| `ADMIN_TOKEN` | API | senha do painel `/admin` (mínimo 24 caracteres) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` | API | cobrança; sem as três, o botão de compra avisa que ainda não está disponível |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | API | e-mail com o link de login |
| `DB_PATH` | API | arquivo SQLite (no Docker: volume `app_data` em `/data/app.db`) |

## Stripe

1. Crie um **produto** com um **preço único** (pagamento avulso, não recorrente) e copie o `price_...` para `STRIPE_PRICE_ID`.
2. Em Configurações > Métodos de pagamento, ative **cartão** e **Pix**.
3. Em Desenvolvedores > Webhooks, crie um endpoint `https://SEU_DOMINIO/api/stripe/webhook` com os eventos `checkout.session.completed`, `checkout.session.async_payment_succeeded` e `charge.refunded`. Copie o `whsec_...` para `STRIPE_WEBHOOK_SECRET`.
4. Teste antes com as chaves de teste (`sk_test_...`) e o cartão `4242 4242 4242 4242`.

## Backup

O banco é um arquivo só. Um backup diário pela crontab da VPS:

```bash
docker compose exec -T api node -e "new (require('node:sqlite').DatabaseSync)('/data/app.db').exec(\"vacuum into '/data/backup-$(date +%F).db'\")"
```

## CI

`.github/workflows/ci.yml` roda `npm test` e `npm run build` em todo push na `main` e em pull requests.
