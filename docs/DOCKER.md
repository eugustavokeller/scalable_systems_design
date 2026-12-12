# Ambiente local em Docker

Dois jeitos de rodar localmente. Os dois continuam valendo.

| | Sem Docker (escrever lições) | Com Docker (testar a plataforma) |
|---|---|---|
| Comando | `npm run api` + `npm run dev` | `docker compose -f compose.dev.yml up --build` |
| Site | http://localhost:4321, recarrega a cada edição | http://localhost:8080, o build de produção |
| Banco | SQLite em `data/app.db` | Postgres (`localhost:5432`, usuário e senha `sqe`) |
| Cache e limite por IP | memória do processo | Redis (`localhost:6379`) |
| Lições pagas | abertas (ou `PUBLIC_PAYWALL=1 npm run dev`) | bloqueadas, como na produção |
| `/conteudo/*` | não existe | protegido pelo Caddy (`forward_auth` em `/api/acesso`) |
| E-mail | link de login no terminal da API | SMTP de verdade, preso no Mailpit (http://localhost:8025) |
| Stripe | desligado | opcional, modo de teste com stripe-cli |

O Docker serve para testar o que só existe na produção: o Caddy com as mesmas rotas (`deploy/site.caddy` é compartilhado), o site com o acesso pago, o Postgres, o Redis, o SMTP e os webhooks do Stripe. O que roda em container e por quê está no [ADR 0010](adr/0010-ambiente-local-em-docker.md).

## Subir

```bash
docker compose -f compose.dev.yml up --build
```

O primeiro build leva alguns minutos (é o `npm run build` completo). Editar `server/*.ts` reinicia a API sem rebuild. Editar o site ou as lições pede um novo `up --build`. Para escrever conteúdo, prefira o fluxo sem Docker.

Parar: `docker compose -f compose.dev.yml down`. Zerar o banco local: `docker compose -f compose.dev.yml down -v`.

## Testar o login

1. Abra http://localhost:8080/conta e peça o link com qualquer e-mail (sem o Google configurado, só aparece o link).
2. Abra http://localhost:8025: o e-mail está lá. O link abre a página `/entrar`; clique em **Entrar** e você volta logado em `/conta`, onde dá para editar o perfil. (Só o clique gasta o link: scanners de e-mail que abrem links não o invalidam.)
3. Entre com `admin@teste.dev` para ver o botão **Painel** e abrir http://localhost:8080/admin. Quem é admin vem de `ADMIN_EMAILS` (padrão em `deploy/dev.env`; ponha o seu no `.env.dev`).

O progresso das lições de quem entrou fica salvo na conta: apague o `localStorage` do navegador, entre de novo e ele volta.

## Testar o login com Google

No [Google Cloud Console](https://console.cloud.google.com/apis/credentials):

1. Crie um projeto (ou use um existente) e configure a **tela de consentimento OAuth**: tipo externo, nome do app, e-mail de suporte. Escopos: só `openid`, `email` e `profile` (não pedem verificação do Google).
2. Em **Credenciais > Criar credenciais > ID do cliente OAuth**, tipo **Aplicativo da Web**, com estes **URIs de redirecionamento autorizados**:
   - `http://localhost:8080/api/auth/google/callback` (Docker local)
   - `http://localhost:4321/api/auth/google/callback` (sem Docker, `npm run dev`)
   - `https://SEU_DOMINIO/api/auth/google/callback` (produção)
3. Copie o ID e a chave secreta para `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` no `.env.dev` (local) e no `.env` da VPS, e recrie a API: `docker compose -f compose.dev.yml up -d api`.

Enquanto a tela de consentimento estiver em **teste**, só os e-mails listados como usuários de teste conseguem entrar. Publique o app quando for ao ar.

## Testar o bloqueio pago

1. Logado sem acesso, abra uma lição paga (qualquer uma menos `latencia-e-vazao`): depois do primeiro passo aparece o bloqueio, e `http://localhost:8080/conteudo/<slug>.js` responde 403.
2. Libere o acesso no painel http://localhost:8080/admin com a senha `dev-admin-token-somente-local-0000` (só vale neste ambiente), ou pelo terminal:

   ```bash
   curl -X POST localhost:8080/api/admin/acesso -H 'authorization: Bearer dev-admin-token-somente-local-0000' -H 'content-type: application/json' -d '{"email":"SEU_EMAIL","access":true}'
   ```

3. Recarregue a lição: os passos pagos aparecem e `/conteudo/<slug>.js` responde 200. Com `"access":false` o bloqueio volta.

## Testar as contribuições (Stripe em modo de teste)

1. Copie `deploy/env.dev.example` para `.env.dev` e preencha `STRIPE_SECRET_KEY` (`sk_test_...`). Não precisa criar preço: o valor vem do formulário de `/apoie` (ADR 0020).
2. Gere o segredo do webhook e cole em `STRIPE_WEBHOOK_SECRET` (ele não muda entre execuções):

   ```bash
   docker compose -f compose.dev.yml run --rm stripe 'stripe listen --api-key "$STRIPE_SECRET_KEY" --print-secret'
   ```

3. Suba com o perfil do Stripe: `docker compose -f compose.dev.yml --profile stripe up --build`.
4. Entre, complete o perfil e, em `/apoie`, contribua com o cartão de teste `4242 4242 4242 4242` (qualquer validade futura e CVC), uma vez em "Uma vez" e outra em "Todo mês". O stripe-cli repassa `checkout.session.completed` e `invoice.paid` para a API e `/conta` mostra o selo de apoiador. Para testar o reembolso, reembolse no painel do Stripe (modo de teste): o `charge.refunded` tira os extras, e o curso continua aberto.

## Validação completa

`npm run test:plataforma` roda o ponta a ponta no navegador contra este ambiente (login, perfil que libera o curso, contribuições com webhooks assinados, progresso, painel, persistência e Redis caindo). O que cada teste cobre e o que ainda é manual está em [`VALIDACAO.md`](VALIDACAO.md).

## Testes da API no Postgres e no Redis

`npm test` usa SQLite e cache em memória. Para rodar os mesmos testes da API nos motores da produção (com o compose de pé; usa o banco `sqe_test` e o Redis 1, separados dos dados do ambiente):

```bash
npm run test:api:docker
```

Rode antes de mexer em SQL: os dois motores precisam passar.

## Ver os dados

```bash
docker compose -f compose.dev.yml exec postgres psql -U sqe
docker compose -f compose.dev.yml exec redis redis-cli --scan
```

No Redis, `s:*` são sessões em cache, `u:*` usuários em cache e `rl:*` os contadores do limite por IP. Para ver a API seguir sem o cache: `docker compose -f compose.dev.yml stop redis`.

## Misturar os dois fluxos

Os serviços de apoio sobem sozinhos e a API pode rodar fora do Docker, com hot reload:

```bash
docker compose -f compose.dev.yml up postgres redis mailpit
DATABASE_URL=postgres://sqe:sqe@localhost:5432/sqe REDIS_URL=redis://localhost:6379 SMTP_HOST=localhost SMTP_PORT=1025 SMTP_USER=dev SMTP_PASS=dev npm run api
```
