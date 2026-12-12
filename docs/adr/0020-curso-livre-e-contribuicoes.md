# ADR 0020: Curso livre com cadastro e contribuições

- **Status:** aceito
- **Data:** 2026-12-12
- **Substitui:** a venda do curso completo (ADR 0011, a parte de cobrança) e o plano para times (ADR 0019)
- **Afeta:** `server/auth.ts`, `server/app.ts`, `server/db.ts` (v7), `server/stripe.ts`, `server/turnstile.ts` (novo), `server/retention.ts` (novo), `server/main.ts`, `server/i18n.ts`, `src/lib/profileFields.ts` (novo), `src/lib/paywall.ts`, `src/components/AccountPages.tsx`, `src/components/Paywall.tsx`, `src/components/Turnstile.tsx` (novo), `src/components/DiagramExport.tsx` (novo), `src/pages/apoie.astro`, políticas, `deploy/Caddyfile`, `deploy/site.caddy`, `deploy/backup.sh`

## Contexto

O projeto vai para o domínio breakthesystems.com e deixa de ser vendido. O Gustavo quer que qualquer pessoa possa estudar e contribuir com o código, mas que todo aluno tenha cadastro com e-mail e perfil, para conhecer quem usa o curso. Quem quiser apoia com qualquer valor, mínimo de US$ 1, e ganha extras.

## Decisões

- **Portão de cadastro, não de pagamento.** Os dois primeiros passos de cada lição continuam públicos (o Google indexa e o visitante prova o curso antes de criar conta). O resto da lição, o Laboratório, o glossário e o progresso pedem conta com **e-mail verificado e perfil completo**. O mecanismo é o mesmo do paywall (stubs gerados no build e `/conteudo/*` protegido pelo Caddy com `forward_auth` em `/api/acesso`); só mudou a regra de `hasAccess`.
- **Perfil obrigatório curto e com opções fechadas.** Nome, país (ISO), área, nível, objetivo e aceite dos termos (com a versão e a data). Como conheceu e "o que você faz" são opcionais. Opções fechadas (`src/lib/profileFields.ts`, compartilhado entre front e API) dão dados agregáveis e evitam texto livre com dado sensível. Novidades por e-mail e nome no mural são opt-in, desmarcados por padrão.
- **Quem entra sem perfil vai completar e volta.** O login (link ou Google) leva a `/conta?completar=1&volta=<página>`; ao salvar o perfil completo, a pessoa volta para onde estava.
- **Contribuição em reais ou em dólar, única ou mensal.** A ideia era só dólar, mas a conta Stripe é brasileira e o Stripe recusa cartão emitido no Brasil em outra moeda ("You can only charge Brazilian cards in BRL in Brazil"; visto no primeiro teste, em 12/12/2026). Então a página oferece as duas: **reais** (R$ 5 a R$ 5.000, para cartão de crédito do Brasil; o site em português começa aqui) e **dólar** (US$ 1 a US$ 1.000, para cartão de outro país; o site em inglês começa aqui). O checkout monta o valor na hora (`price_data`), sem preço cadastrado. Mensal é assinatura com valores sugeridos. O teto limita erro de digitação e fraude com cartão roubado. Para o nível de apoiador, reais viram dólar a um câmbio fixo e redondo (R$ 5 por dólar, `BRL_PER_USD`): o selo dourado sai com US$ 25 ou R$ 125 somados. Cartão de débito brasileiro não é aceito pelo Stripe Brasil; Pix fica para depois (é por convite).
- **Só quem tem conta verificada contribui.** O checkout leva `client_reference_id` e `metadata.usuario`, então a contribuição é ligada à conta sem depender do e-mail digitado no Stripe. Isso também permite o portal do cliente para cancelar a mensal.
- **Extras de apoiador, nada do curso.** O curso inteiro é igual para todos. Quem contribui ganha selo no certificado e na conta, nome no mural (se quiser), exportar diagramas do Laboratório em SVG/PNG e, a partir de US$ 25 somados, o selo dourado. Reembolso e contestação tiram os extras; contestação ganha devolve.
- **Webhook idempotente e à prova de ordem.** Cada evento é registrado em `stripe_events` depois de aplicado; um pagamento antigo que chega depois do reembolso não religa os extras. `invoice.paid` com `billing_reason = subscription_cycle` registra cada mês da assinatura.
- **Anti-robô no login por e-mail.** Cloudflare Turnstile no formulário (`PUBLIC_TURNSTILE_SITEKEY` / `TURNSTILE_SECRET`), somado ao limite por IP que já existia. Sem a chave, o desafio fica desligado (desenvolvimento e testes).
- **IP real atrás do Cloudflare.** O Caddy só confia em `CF-Connecting-IP` vindo das faixas do Cloudflare e repassa o IP à API em `X-Client-IP`. Sem isso, o limite por IP trataria todo mundo como um visitante só.
- **Dados: só o necessário, com prazo e com saída.** `GET /api/conta/dados` baixa tudo o que a conta tem (LGPD art. 18, GDPR art. 15/20). A retenção diária apaga eventos do funil com mais de 400 dias, links e sessões vencidos e registros de webhook com mais de 2 anos. Excluir a conta apaga perfil, progresso, sessões e o e-mail; os registros de contribuição ficam ligados só ao id anonimizado (valor, data, status), pelo prazo fiscal. Backups só saem da VPS por um remoto `crypt` do rclone.
- **Cookies.** Só os estritamente necessários: a sessão (`sqe_session`, `HttpOnly`, `Secure`, `SameSite=Lax`) e o estado do login com Google (`sqe_oauth`, minutos). Idioma e progresso ficam no `localStorage`; o funil é contado na própria API, sem cookie de terceiros e sem guardar IP. O Turnstile só roda no formulário de login. Por isso não há banner de consentimento: nenhum cookie depende dele.
- **Código aberto.** Código sob MIT, conteúdo das lições sob CC BY-NC-SA 4.0 (`LICENSE-CONTENT.md`), contribuições com DCO (`Signed-off-by`). O histórico foi varrido atrás de segredos antes de abrir o repositório: só valores de teste local apareceram.

## O que ficou de fora

- **Planos para times.** Não fazem sentido com o curso aberto; as rotas e a tabela de times saíram da API (os dados antigos ficam no banco, sem uso).
- **Pix e outras moedas.** O Pix no Stripe Brasil ainda é por convite; quando liberar, entra como forma de pagamento do checkout em reais.
- **Recursos pagos de verdade** (mentoria, revisão de projeto). Os extras de hoje são simbólicos de propósito: o objetivo é apoio, não venda.
