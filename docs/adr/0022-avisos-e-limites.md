# ADR 0022: Aviso de inscrição e limites por pessoa

- **Status:** aceito
- **Data:** 2026-12-12
- **Afeta:** `server/app.ts`, `server/telegram.ts` (novo), `server/main.ts`, políticas de privacidade, `deploy/env.example`, `deploy/definir-segredos.sh`

## Contexto

O Gustavo quer saber na hora quando alguém se inscreve, e pediu para revisar o controle de requisições: cada pessoa não deve conseguir fazer pedidos demais.

## Decisões

### Aviso de inscrição

- **Telegram, com bot do próprio dono.** Chega no celular na hora e não depende de e-mail. Configuração: `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`; sem os dois, nada é enviado.
- **Inscrição = perfil completo pela primeira vez.** É quando a pessoa libera o curso. Entrar sem completar o perfil não avisa; editar o perfil depois também não.
- **Mínimo de dados.** A mensagem leva nome, país, área, nível, objetivo, origem e o total de inscritos. O e-mail não sai do servidor. A política de privacidade cita o Telegram.
- **Nunca atrapalha o cadastro.** O envio é em segundo plano, com tempo limite de 5 s; falha vira log.

### Limites

Antes havia limite só no login, nas sugestões, no progresso, nos eventos do funil, no certificado e na verificação. Ficavam sem limite o checkout (cria sessão no Stripe), o portal do Stripe, o perfil, a exportação de dados, a exclusão de conta, a troca do link de login e o login com Google.

- **Teto geral por IP:** 300 pedidos por minuto em toda a API (5 por segundo em média, longe do uso normal). Ficam de fora o `forward_auth` do Caddy (`/api/acesso`, `/api/sessao`, chamados a cada página e arquivo) e o webhook assinado do Stripe.
- **Por conta**, valendo mesmo se a pessoa trocar de IP:

| Ação | Limite |
|---|---|
| Checkout de contribuição | 10 por hora |
| Portal do Stripe | 10 por hora |
| Salvar perfil | 30 a cada 15 min |
| Emitir certificado | 20 a cada 15 min |
| Salvar progresso | 120 a cada 15 min |
| Baixar meus dados | 5 por hora |
| Excluir conta | 5 por hora |

- **Por IP, sem conta:** pedir link de login 5 a cada 15 min (e 3 por hora por e-mail), usar o link 20 a cada 15 min, login com Google 30 a cada 15 min, verificar certificado 60 por minuto, sugestões 10 e eventos do funil 300 a cada 15 min.
- **Na borda (Cloudflare):** uma regra de rate limiting para `/api/` barra rajadas antes de chegarem à VPS.
- Os contadores ficam no Redis (compartilhados entre instâncias); sem Redis, em memória. Passou do limite, a API responde 429 com "Muitas tentativas".
