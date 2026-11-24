# ADR 0019: Plano para times (pacotes de assentos)

- **Status:** aceito
- **Data:** 2026-11-24
- **Afeta:** `server/app.ts` (`grant`, `revokeFor`, `/api/checkout`, `/api/time*`), `server/db.ts` (v6), `server/stripe.ts`, `server/main.ts`, `server/i18n.ts`, `src/components/Team.tsx` (novo), `src/components/AccountPages.tsx`, `src/components/PriceSection.astro`, `src/lib/paywall.ts`, `src/lib/account.ts`, `Dockerfile`, `docker-compose.yml`, `deploy/env.example`

## Contexto

O curso só vendia um acesso por pessoa (US$ 37, ou o preço em reais). O Gustavo pediu um plano para empresas: pacotes de assentos pelo Stripe, um admin do time que convida as pessoas e uma seção de preços.

## Decisões

- **Preço por assento, pagamento único.** US$ 29 por pessoa (cerca de 22% abaixo dos US$ 37), mínimo de 3 e máximo de 200 assentos; a página sugere pacotes de 5, 10 e 25 e aceita qualquer número no intervalo. Em reais, a sugestão é a mesma proporção sobre o preço individual (R$ 149 para R$ 197). Faixas de desconto por volume ficaram de fora: o Stripe só faz preço escalonado em assinatura, e o curso é compra única. Acima de 200 pessoas, contato por e-mail.
- **Um preço do Stripe por moeda, quantidade = assentos.** `STRIPE_TEAM_PRICE_ID` (BRL) e `STRIPE_TEAM_PRICE_ID_EN` (USD). O checkout leva `metadata.produto = time` e `metadata.assentos`, gera fatura e pede endereço e identificação fiscal (empresa costuma precisar). O preço exibido vem de `PUBLIC_TEAM_SEAT_LABEL(_EN)`; sem ele, ou sem o preço na API, a seção não aparece.
- **Quem paga vira dono e ocupa o primeiro assento.** O `grant` cria a conta (como na compra individual), registra a compra com `product = time` e cria o time com os assentos. O e-mail de boas-vindas é o mesmo da compra individual; o painel do time aparece em `/conta`.
- **Convite libera na hora.** O dono cola e-mails em `/conta`; cada um vira membro, ganha acesso (`access_source = 'time'`, sem trocar quem já comprou ou ganhou cortesia) e recebe um link de entrada que vale 3 dias. A conta nasce no convite, como na cortesia do painel admin, porque o acesso fica no usuário. Limite de 20 lotes de convite por hora por dono.
- **Remover libera o assento.** O membro perde o acesso só se não tiver outro direito: compra individual paga ou assento em outro time ativo (`entitled`). Cortesia manual nunca é tirada por aqui.
- **Reembolso e contestação levam o time junto.** O time ganha `revoked_at` e cada membro sem outro direito perde o acesso. Contestação ganha pelo vendedor devolve o time e os assentos.
- **O dono vê o progresso.** A lista mostra quantas lições cada membro terminou, a partir do progresso salvo na conta.

## O que ficou de fora

- **Comprar mais assentos para o mesmo time.** Hoje, uma nova compra cria outro time; o painel mostra o mais recente. Somar assentos ao time existente é o próximo passo se aparecer cliente com mais de uma compra.
- **Mais de um admin por time, SSO e domínio de e-mail liberado.** Só fazem sentido com clientes maiores.
- **Nota fiscal brasileira (NFS-e).** O Stripe gera fatura, não nota fiscal; a emissão continua fora do sistema.
