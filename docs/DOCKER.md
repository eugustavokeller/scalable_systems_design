# Ambiente local em Docker

Dois jeitos de rodar localmente. Os dois continuam valendo.

| | Sem Docker (escrever lições) | Com Docker (testar a plataforma) |
|---|---|---|
| Comando | `npm run api` + `npm run dev` | `docker compose -f compose.dev.yml up --build` |
| Site | http://localhost:4321, recarrega a cada edição | http://localhost:8080, o build de produção |
| Lições pagas | abertas (ou `PUBLIC_PAYWALL=1 npm run dev`) | bloqueadas, como na produção |
| `/conteudo/*` | não existe | protegido pelo Caddy (`forward_auth` em `/api/acesso`) |
| E-mail | link de login no terminal da API | SMTP de verdade, preso no Mailpit (http://localhost:8025) |
| Stripe | desligado | opcional, modo de teste com stripe-cli |

O Docker serve para testar o que só existe na produção: o Caddy com as mesmas rotas (`deploy/site.caddy` é compartilhado), o site com o acesso pago, o SMTP e os webhooks do Stripe. O que roda em container e por quê está no [ADR 0010](adr/0010-ambiente-local-em-docker.md).

## Subir

```bash
docker compose -f compose.dev.yml up --build
```

O primeiro build leva alguns minutos (é o `npm run build` completo). Editar `server/*.ts` reinicia a API sem rebuild. Editar o site ou as lições pede um novo `up --build`. Para escrever conteúdo, prefira o fluxo sem Docker.

Parar: `docker compose -f compose.dev.yml down`. Zerar o banco local: `docker compose -f compose.dev.yml down -v`.

## Testar o login

1. Abra http://localhost:8080/conta e peça o link com qualquer e-mail.
2. Abra http://localhost:8025: o e-mail está lá. Clique no link e você volta logado em `/conta`.

## Testar o bloqueio pago

1. Logado sem acesso, abra uma lição paga (fora dos capítulos grátis): depois da prévia aparece o bloqueio, e `http://localhost:8080/conteudo/<slug>.js` responde 403.
2. Libere o acesso no painel http://localhost:8080/admin com a senha `dev-admin-token-somente-local-0000` (só vale neste ambiente), ou pelo terminal:

   ```bash
   curl -X POST localhost:8080/api/admin/acesso -H 'authorization: Bearer dev-admin-token-somente-local-0000' -H 'content-type: application/json' -d '{"email":"SEU_EMAIL","access":true}'
   ```

3. Recarregue a lição: os passos pagos aparecem e `/conteudo/<slug>.js` responde 200. Com `"access":false` o bloqueio volta.

## Testar o pagamento (Stripe em modo de teste)

1. Copie `deploy/env.dev.example` para `.env.dev` e preencha `STRIPE_SECRET_KEY` (`sk_test_...`) e `STRIPE_PRICE_ID` de um preço criado no modo de teste.
2. Gere o segredo do webhook e cole em `STRIPE_WEBHOOK_SECRET` (ele não muda entre execuções):

   ```bash
   docker compose -f compose.dev.yml run --rm stripe 'stripe listen --api-key "$STRIPE_SECRET_KEY" --print-secret'
   ```

3. Suba com o perfil do Stripe: `docker compose -f compose.dev.yml --profile stripe up --build`.
4. Em `/assinar`, pague com o cartão de teste `4242 4242 4242 4242` (qualquer validade futura e CVC). O stripe-cli repassa o `checkout.session.completed` para a API e o acesso é liberado. Para testar o reembolso, reembolse a compra no painel do Stripe (modo de teste): o `charge.refunded` revoga o acesso.

## Usar só o Mailpit com o fluxo sem Docker

```bash
docker compose -f compose.dev.yml up mailpit
SMTP_HOST=localhost SMTP_PORT=1025 SMTP_USER=dev SMTP_PASS=dev npm run api
```
