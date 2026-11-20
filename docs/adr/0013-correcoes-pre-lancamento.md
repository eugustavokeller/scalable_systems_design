# ADR 0013: Correções da revisão pré-lançamento

- **Status:** aceito
- **Data:** 2026-11-20
- **Afeta:** `server/app.ts`, `server/auth.ts`, `server/db.ts` (migração v4), `server/stripe.ts`, `src/pages/entrar.astro` (novo), páginas de políticas (novas), `src/layouts/Base.astro`, home e `/assinar`, `astro.config.mjs`, `Dockerfile`, `deploy/site.caddy`

## Contexto

A revisão crítica antes do lançamento achou dois problemas sérios no pagamento, uma página de compra sem preço em produção e a falta das políticas exigidas para vender no Brasil, além de pontos de conversão e de mobile.

## Decisões

- **O e-mail do checkout não prova nada.** O Stripe não confere se o e-mail digitado é de quem paga. O retorno do checkout só abre sessão quando a conta nasceu desta compra (`users.origin_checkout`) e nunca foi usada; se o e-mail já tinha conta, o acesso é liberado, mas a entrada é pelo link do e-mail de boas-vindas. Quando o dono de um e-mail prova que ele é seu pela primeira vez (link do e-mail ou Google, `users.email_verified_at`), as sessões abertas antes, que só podem ter vindo de um checkout, são apagadas.
- **Registrar o webhook depois de aplicá-lo.** Antes o evento era gravado em `stripe_events` e depois aplicado; uma falha no meio fazia o reenvio do Stripe cair como duplicado e um Pix pago nunca liberava. Agora o evento é aplicado (tudo idempotente) e só então registrado. Uma transação não foi necessária: reaplicar é seguro.
- **E-mail de boas-vindas, uma vez por compra** (`purchases.welcome_sent`), com link de entrada de 3 dias. Falha de SMTP é registrada e não desfaz a compra.
- **Link de login com botão.** O link abre `/entrar#t=...`, e só o POST do botão gasta o token: scanners de e-mail que abrem links não o invalidam, e o token fica no fragmento (não chega a logs). O link guarda o destino (`volta`) e só cria a conta quando é usado (`login_links`); pedidos têm limite por e-mail (3 por hora), além do limite por IP.
- **Contestação suspende, contestação ganha devolve** (`charge.dispute.created` e `charge.dispute.closed`).
- **Vendas e cortesias separadas** (`users.access_source`), para o painel não inflar a receita.
- **Build de produção falha sem preço, e-mail de suporte, vendedor e CPF/CNPJ.** Os quatro chegam ao `Dockerfile` como `ARG`.
- **CSP em duas camadas.** O Astro põe no HTML o hash de cada script inline; um pós-build tira o `style-src` que ele gera, porque as páginas usam `style="--chapter:..."`. O Caddy manda o resto da política.
- **Mobile.** Menu de gaveta abaixo de 720 px; na lição, o texto do passo vem antes da simulação e o diagrama é enquadrado só no conteúdo, com escala mínima e rolagem lateral dentro do palco.

## O que ficou de fora

- **Apagar sessões ao revogar o acesso.** O acesso é conferido a cada pedido, então a revogação já vale na hora; derrubar a sessão só faria a pessoa perder a sincronização do progresso da lição grátis.
- **Certificado verificável pelo servidor.** O certificado agora diz na página que é montado a partir do progresso e não é credencial verificável; a versão verificável fica para depois do lançamento.
