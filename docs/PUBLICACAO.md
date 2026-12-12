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

## VPS compartilhada

Quando as portas 80 e 443 já são de outro proxy na VPS (Caddy, nginx ou Traefik de outros projetos), o projeto sobe sem elas:

```bash
docker compose -f docker-compose.yml -f deploy/compose.proxy.yml up -d --build
```

O Caddy do projeto serve em HTTP (`deploy/Caddyfile.proxy`) em dois lugares: `127.0.0.1:8090` (mude com `WEB_PORT`), para um proxy instalado direto na máquina, e a rede Docker `PROXY_NETWORK` com o nome `breakthesystems-web`, para um proxy que roda em contêiner. No proxy da máquina, crie o site do domínio apontando para um deles. Exemplo com Caddy:

```caddy
breakthesystems.com, www.breakthesystems.com {
	reverse_proxy 127.0.0.1:8090 {
		# só o Cloudflare diz quem é o visitante; qualquer outro remetente tem o IP da conexão
		header_up CF-Connecting-IP {client_ip}
	}
}
```

Com `trusted_proxies` do Cloudflare e `client_ip_headers CF-Connecting-IP` no bloco global desse Caddy (como em `deploy/Caddyfile`), o `{client_ip}` já é o IP real. Com nginx, use `set_real_ip_from` com as faixas do Cloudflare, `real_ip_header CF-Connecting-IP` e `proxy_set_header CF-Connecting-IP $remote_addr`; o arquivo completo, como roda em produção, está em [`deploy/exemplos/nginx-na-frente.conf`](../deploy/exemplos/nginx-na-frente.conf). O importante é o proxy da máquina **reescrever** o cabeçalho: se ele só repassar o que chegou, quem acessar o IP da VPS direto consegue fingir outro IP e escapar do limite por IP.

## Variáveis

| Variável | Onde | Para quê |
|---|---|---|
| `DOMAIN` | `.env` | domínio principal; o build usa `https://$DOMAIN` como `SITE_URL` |
| `SITE_URL` | build e API | link canônico, sitemap, links do e-mail e retorno do Stripe |
| `PUBLIC_SUPPORT_EMAIL` | build | **obrigatório**: e-mail de suporte no rodapé, nas políticas e no e-mail de agradecimento; é por ele que chegam os pedidos de reembolso de contribuições |
| `PUBLIC_SELLER_NAME`, `PUBLIC_SELLER_DOC` | build | **obrigatórios**: quem recebe as contribuições e o CPF/CNPJ, mostrados no rodapé e nas políticas |
| `PUBLIC_TURNSTILE_SITEKEY` | build | chave pública do Cloudflare Turnstile no formulário de login; vazia, o anti-robô fica desligado |
| `PUBLIC_REPO_URL` | build | link do código aberto no rodapé e nas políticas (padrão: o repositório no GitHub) |
| `PUBLIC_AUTHOR_NAME`, `PUBLIC_AUTHOR_BIO`, `PUBLIC_AUTHOR_URL` | build | opcionais: a seção "Quem fez" da home (padrão em `src/lib/site.ts`) |
| `PUBLIC_ANALYTICS_SRC`, `PUBLIC_ANALYTICS_SITE`, `ANALYTICS_ORIGIN` | build e Caddy | opcionais: o funil já é contado pela própria API (ADR 0018, painel `/admin`); isto só manda os mesmos eventos também para um Plausible ou Umami; `ANALYTICS_ORIGIN` libera o domínio na CSP |
| `PUBLIC_PAYWALL` | build | `1` liga o portão de cadastro (ADR 0020): os dois primeiros passos de cada lição ficam públicos e o resto pede conta com perfil completo (o Dockerfile já liga). Com ele, o build **falha** sem os três dados públicos obrigatórios |
| `ADMIN_EMAILS` | API | e-mails que abrem o painel `/admin` (vírgula entre eles); a pessoa entra com Google ou link, sem senha |
| `ADMIN_TOKEN` | API | opcional, só para scripts (`Authorization: Bearer`, mínimo 24 caracteres) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | API | login com Google; sem os dois, só o link por e-mail |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | API | contribuições; sem as duas, a página Apoie avisa que ainda não está disponível. Não há preço cadastrado: o valor vem do formulário (US$ 1 a US$ 1.000) |
| `STRIPE_PRODUCT_NAME` | API | opcional: nome que aparece no checkout e na fatura (padrão "Contribuição: Break the Systems") |
| `TURNSTILE_SECRET` | API | chave secreta do Turnstile; com ela, o login por e-mail exige o desafio |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | API | opcionais: aviso no Telegram a cada inscrição nova (ADR 0022) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | API | e-mail com o link de login |
| `POSTGRES_PASSWORD` | `.env` | senha do Postgres; o compose monta a `DATABASE_URL` da API com ela |
| `DATABASE_URL` | API | `postgres://...` usa o Postgres; sem ela, SQLite em `DB_PATH` (padrão `data/app.db`) |
| `REDIS_URL` | API | `redis://...` liga o cache compartilhado; sem ela, cache em memória (um processo só) |
| `DB_POOL_SIZE` | API | conexões por instância da API no Postgres (padrão 10) |

## Stripe (contribuições, ADR 0020)

1. Não crie preço: o checkout monta o valor na hora (`price_data`, em dólar). Contribuição única é pagamento; mensal é assinatura.
2. Em Configurações > Métodos de pagamento, deixe **cartão** (e carteiras como Apple Pay e Google Pay, se quiser). Pix e boleto não aceitam dólar.
3. Em Configurações > Portal do cliente, ative o portal e permita **cancelar assinatura** e **atualizar forma de pagamento**. É por ele que o apoiador mensal se gerencia em `/conta`.
4. Em Desenvolvedores > Webhooks, crie um endpoint `https://SEU_DOMINIO/api/stripe/webhook` com os eventos `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `charge.refunded`, `charge.dispute.created` e `charge.dispute.closed`. Copie o `whsec_...` para `STRIPE_WEBHOOK_SECRET`.
5. Teste antes com as chaves de teste (`sk_test_...`) e o cartão `4242 4242 4242 4242`, uma vez em contribuição única e uma em mensal.

## Cloudflare

O domínio fica no Cloudflare com proxy ligado (nuvem laranja) no apex e no `www`.

- **SSL/TLS:** modo **Full (strict)**. O Caddy continua tirando o certificado Let's Encrypt da origem; com o proxy ligado, ele usa o desafio TLS-ALPN, que passa pelo Cloudflare. Se não passar, emita um *Origin Certificate* no Cloudflare e aponte o Caddy para ele.
- **IP real:** o `deploy/Caddyfile` só confia no `CF-Connecting-IP` quando a conexão vem das faixas do Cloudflare, e repassa o IP para a API em `X-Client-IP`. Sem isso, o limite por IP contaria todo mundo como um só.
- **Turnstile:** em Turnstile > Add widget, cadastre o domínio, modo *Managed*, e copie as chaves para `PUBLIC_TURNSTILE_SITEKEY` e `TURNSTILE_SECRET`.
- **Rate limiting na borda:** em Security > Security rules, a regra "API - rajadas por IP" bloqueia por 10 s quem passa de 100 pedidos em 10 s em `/api/` (menos o webhook do Stripe). A API tem os próprios limites por IP e por conta (ADR 0022).
- **Cache:** deixe o padrão. `/api/*` e `/conteudo/*` já respondem com `Cache-Control: no-store`/`private`, e o Cloudflare respeita.

## Backup

O Postgres é a fonte da verdade (o Redis é só cache e pode ser perdido). Backup no mesmo disco da VPS não protege contra a perda da VPS: use `deploy/backup.sh`, que faz o `pg_dump` e envia para um bucket S3/B2/R2 com o `rclone`, apagando cópias com mais de 30 dias. O dump tem e-mails e perfis, então o script **só envia para um remoto `crypt`** (a política de privacidade promete backup criptografado):

1. `rclone config`: crie o remoto do bucket (ex.: `r2`, tipo S3 com provedor Cloudflare).
2. `rclone config` de novo: crie `sqe-crypt`, tipo `crypt`, com `remote = r2:sqe-backups` e duas senhas geradas pelo rclone. **Guarde as duas senhas fora da VPS** (no gerenciador de senhas): sem elas, o backup não abre.
3. Agende na crontab com `BACKUP_REMOTE=sqe-crypt:` (o comando está no topo do script).

Antes do lançamento, teste uma restauração de verdade num Postgres descartável:

```bash
rclone copy sqe-crypt:sqe-AAAA-MM-DD-HHMM.dump .
docker compose exec -T postgres pg_restore -U sqe -d sqe --clean < sqe-AAAA-MM-DD-HHMM.dump
```

## Monitoramento

- **Uptime:** um monitor externo (UptimeRobot, Better Stack ou similar) em `https://SEU_DOMINIO/api/health`, com alerta por e-mail. A rota responde 503 sem banco e 200 com `"cache":"redis:fora"` quando só o Redis caiu.
- **Webhooks:** no painel do Stripe, ligue os avisos de falha de entrega do endpoint. Um webhook que falha é reenviado pelo Stripe por até 3 dias e a API só registra o evento depois de aplicá-lo, então nada se perde enquanto você corrige.
- **Logs:** `docker compose logs api --since 1h | grep erro`.

## Imagens de compartilhamento

As imagens `og:image` ficam em `public/og/` (uma por lição) e são commitadas. Quando entrar ou mudar uma lição, gere de novo: `npm run build && npm run og`.

## CI

`.github/workflows/ci.yml` roda, em todo push na `main` e em pull requests: `npm test`, o build aberto, o build de produção (com o portão de cadastro e os dados públicos obrigatórios) e os testes da API contra Postgres e Redis de verdade (`services` do GitHub Actions).
