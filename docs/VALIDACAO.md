# Validação antes do lançamento

O que foi conferido em logins, permissões, acesso pago, persistência, progresso e cache, como repetir, e o que ainda depende de passos manuais.

## Como rodar

| Comando | O que valida | Precisa de |
|---|---|---|
| `npm test` | API inteira com SQLite e cache em memória (e o resto do curso) | nada |
| `npm run test:api:docker` | os mesmos testes da API no Postgres e no Redis | `compose.dev.yml` de pé |
| `npm run test:plataforma` | ponta a ponta no navegador: Caddy, API, Postgres, Redis, Mailpit e webhooks do Stripe assinados | Docker Desktop aberto |

`test:plataforma` sobe o ambiente com `deploy/compose.e2e.yml`, que liga o Stripe com chaves falsas e um segredo de webhook conhecido. O teste assina os eventos com esse segredo, então a validação de assinatura de `server/stripe.ts` roda de verdade, sem conta no Stripe. Depois, `docker compose -f compose.dev.yml up -d api` volta ao normal. Se o Playwright reclamar de navegador ausente, aponte `PW_CHROMIUM_PATH` para o Chromium instalado (por exemplo `~/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-arm64/chrome-headless-shell`).

## O que está coberto

**Login.** Link por e-mail de uso único, com validade de 30 minutos e entregue por SMTP de verdade (Mailpit). Sair encerra a sessão. O limite de 5 pedidos por IP em 15 minutos fica no Redis, então vale para todas as instâncias. Login com Google com `state`, PKCE e nonce, sem e-mail não verificado e sem redirecionamento para outro site (testado com o Google simulado).

**Permissões.** Quem não entrou não chega a `/api/progresso`, ao painel nem ao conteúdo pago. Quem entrou sem comprar continua sem o conteúdo pago. O painel abre só para `ADMIN_EMAILS`, e aluno comum recebe 401.

**Acesso pago.** O texto dos passos pagos não está no site público: conferido no build de produção servido pelo Caddy, fora de `/conteudo/`. `/conteudo/*` responde 403 sem acesso e 200 com acesso (Caddy `forward_auth`). O pagamento só libera:

- com a assinatura do webhook válida;
- se o checkout é deste curso (`metadata.produto`), porque a mesma conta Stripe pode vender outras coisas;
- uma vez por evento: o Stripe reenvia, e a tabela `stripe_events` guarda o que já foi aplicado (lição de idempotência);
- nunca depois de um reembolso, nem se um evento antigo de pagamento chegar depois do reembolso ou o reembolso chegar antes do pagamento (fora de ordem).

Um reembolso só revoga o acesso se não sobrar outra compra paga. O retorno do checkout (`/api/checkout/sucesso`) só entra na conta uma vez. O `session_id` fica no histórico do navegador e não pode virar uma senha permanente.

**Persistência.** Contas, compras, perfil e progresso ficam no Postgres. A sessão e o acesso sobrevivem a reiniciar a API e o Redis.

**Progresso.** Fica salvo na conta. Outro navegador entra e encontra o mesmo progresso. Ao sair, ele some do navegador e continua na conta.

**Cache.** Uma mudança de acesso (pagamento, reembolso, painel) vale na hora mesmo com a sessão em cache, porque a invalidação é por usuário. Com o Redis fora, a API segue pelo banco e o health check mostra `redis:fora` (degradado, não fora do ar).

## Abordagens do curso aplicadas

- **Idempotência**: eventos do Stripe aplicados uma vez (`stripe_events`), retorno do checkout de uso único, consumo do link de login com um `update ... returning` atômico.
- **Timeouts**: Stripe com 10 s e 2 retries (o SDK repete com a mesma chave de idempotência), SMTP com 10 a 20 s, Postgres com `statement_timeout` de 5 s e espera por conexão do pool de 5 s, servidor HTTP com 10 s para os cabeçalhos e 15 s para o pedido.
- **Cache-aside com invalidação precisa** e **degradação graciosa** quando o Redis cai.
- **Rate limiting** compartilhado no Redis (login, sugestões, progresso).
- **Health check** que distingue fora do ar (sem banco, 503) de degradado (sem cache, 200).

## O que ainda é manual antes de lançar

1. **Stripe em modo de teste de ponta a ponta**, com chaves `sk_test_` no `.env.dev` e `--profile stripe` (docs/DOCKER.md). Pagar com `4242 4242 4242 4242`, testar um Pix e reembolsar pelo painel. Isso confere a parte que o teste não alcança: a página do Stripe e os eventos reais.
2. **Google de verdade**, com o cliente OAuth criado (docs/DOCKER.md). Entrar com o e-mail da compra e conferir que cai na mesma conta.
3. **Backup e restauração do Postgres** na VPS (docs/PUBLICACAO.md), testando a restauração uma vez.
4. **E-mail real** (SMTP da Hostinger) chegando fora do spam: o domínio precisa de SPF e DKIM.

## O que é grátis (src/lib/paywall.ts)

Só a primeira lição (`latencia-e-vazao`) inteira, como amostra do formato. Nas outras 28, o primeiro passo é a prévia, e o resto e o quiz ficam só em `/conteudo/<slug>.js`, que o Caddy entrega apenas a quem tem acesso. Ficam abertos 35 dos 159 passos (22%) e 1 dos 29 quizzes. Antes eram 71 passos (45%) e 4 quizzes.

O Laboratório continua aberto: ele não tem texto de aula para proteger, e o motor de simulação precisa ir para o navegador de qualquer jeito. Fechá-lo só na tela seria proteção de mentira. É a melhor demonstração do produto.

A conferência é automática. `src/course/split.test.ts` garante que nenhum parágrafo pago, meta de desafio ou quiz entra no site público. O teste da plataforma confere o 403 de `/conteudo` numa lição de Fundamentos. Uma varredura no build servido pelo Caddy achou 0 trechos pagos fora de `/conteudo` e todos os 58 trechos de controle do primeiro passo.
