# Segurança

Achou uma vulnerabilidade? **Não abra uma issue pública.** Escreva para contato@breakthesystems.com com os passos para reproduzir; respondemos em até 5 dias úteis e avisamos quando a correção estiver no ar.

Fora do escopo: ataques de negação de serviço em volume, engenharia social e problemas em serviços de terceiros (Stripe, Google, Cloudflare).

Segredos nunca entram no repositório: a configuração real fica no `.env` da VPS (modelo em `deploy/env.example`), e `deploy/dev.env` só tem valores de desenvolvimento local.
