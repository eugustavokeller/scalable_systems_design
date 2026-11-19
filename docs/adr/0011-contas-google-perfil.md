# ADR 0011: Login com Google, admin pelo .env, perfil e progresso na conta

- **Status:** aceito
- **Data:** 2026-11-19
- **Afeta:** `server/google.ts` (novo), `server/auth.ts`, `server/app.ts`, `server/db.ts` (migração 2), `server/main.ts`, `src/lib/account.ts`, `src/lib/progress.ts`, `src/components/AccountPages.tsx`, `src/components/AdminPanel.tsx`, `src/components/Certificate.tsx`, `src/components/ProgressDashboard.tsx`, `src/styles/profile.css` (novo), `deploy/dev.env` (novo)

## 1. Contexto

O Gustavo pediu autenticação de verdade: o usuário admin definido no `.env`, login de usuários com Google, os dados salvos no banco e um perfil personalizável. Antes, havia o login por link no e-mail, o painel com uma senha compartilhada (`ADMIN_TOKEN`) e o progresso só no `localStorage`.

## 2. Decisões e o que foi criticado no pedido

### 2.1 Google como entrada principal, link por e-mail como alternativa

O Google tira o atrito: um clique, sem esperar e-mail. Mas o link **fica**, porque nem todo aluno usa Google, porque quem pagou pelo Stripe com um e-mail que não é Google precisa entrar, e porque ele funciona em desenvolvimento sem credenciais. As duas entradas levam à **mesma conta pelo e-mail**: o Google só é aceito com `email_verified`, então entrar com o Google do e-mail da compra cai na conta que comprou. Depois de ligada, a conta é achada pelo `sub` do Google, que não muda.

O fluxo é OpenID Connect com código, PKCE, `state` (amarrado ao navegador por um cookie, contra CSRF de login) e `nonce`, sem biblioteca. O `id_token` vem direto do servidor do Google por HTTPS com o segredo do cliente, então não precisa conferir a assinatura (a própria documentação do Google diz isso); conferimos emissor, público, validade e nonce. O retorno só aceita caminhos do próprio site (sem redirecionamento aberto).

### 2.2 Admin por e-mail no .env, não por usuário e senha

O pedido falava em "user admin no .env". Uma senha de admin no `.env` seria mais um segredo para vazar, sem 2FA e sem saber quem usou. A decisão é `ADMIN_EMAILS`: a pessoa entra como qualquer aluno (Google ou link, onde a identidade já é provada) e, se o e-mail está na lista, o painel abre. Admin também vê o curso inteiro. O `ADMIN_TOKEN` continua opcional, só para scripts.

### 2.3 Perfil: nome, "o que você faz" e foto do Google

O nome do perfil vai para o certificado. A foto é a da conta Google, com opção de esconder. **Não** há upload de foto: exigiria armazenamento de arquivos, redimensionamento e moderação para pouco ganho.

### 2.4 Dados no banco: o progresso passa a viver na conta

"Dados salvos no banco" ganha seu uso mais útil: o progresso das lições, que antes se perdia ao trocar de aparelho. O navegador continua sendo a cópia de trabalho (o site funciona sem API). Quem entrou tem o progresso juntado com o da conta (`mergeProgress`: o maior passo, a maior nota, a união do que foi concluído) e enviado a cada mudança, com 2 s de espera. Juntar em vez de sobrescrever evita perder o que foi feito em outro aparelho. Ao sair, o progresso sai do navegador (já está na conta).

### 2.5 Exclusão da conta

Com dados pessoais do Google no banco, a LGPD pede um jeito de apagar. "Excluir minha conta" (com o e-mail digitado como confirmação) apaga sessões, perfil, progresso e o vínculo com o Google, e tira o e-mail. A compra fica, ligada a um registro anônimo, porque é registro fiscal.

## 3. Consequências

- Migração 2 nos dois motores: colunas de perfil e `google_sub` em `users` e a tabela `progress`.
- Para ligar o Google, o Gustavo cria um cliente OAuth no Google Cloud (passo a passo em `docs/DOCKER.md`). Sem as chaves, o site mostra só o link por e-mail.
- O progresso no navegador de quem não entrou continua como antes, e o backup em arquivo continua.
- Limite conhecido: quem entra com um Google de e-mail diferente do e-mail da compra ganha outra conta, sem acesso. A tela de entrada avisa para usar o mesmo e-mail; o admin pode liberar o acesso manualmente.
