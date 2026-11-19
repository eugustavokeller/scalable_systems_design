# ADR 0010: Ambiente em Docker com Postgres e Redis

- **Status:** aceito (revisado no mesmo dia: a primeira versão mantinha o SQLite; o Gustavo pediu de novo banco e cache, e a decisão foi reavaliada abaixo)
- **Data:** 2026-11-19
- **Afeta:** `server/db.ts`, `server/cache.ts` (novo), `server/auth.ts`, `server/app.ts`, `server/main.ts`, `compose.dev.yml` (novo), `docker-compose.yml`, `deploy/site.caddy` (novo), `deploy/Caddyfile`, `deploy/Caddyfile.dev` (novo), `Dockerfile`, `docs/DOCKER.md`, `docs/PUBLICACAO.md`

## 1. Contexto

O deploy já usava Docker (Caddy + API Node com SQLite). Localmente, o que só existe na produção não era testável: o Caddy protegendo `/conteudo/*` com `forward_auth`, o envio do link por SMTP e os webhooks do Stripe. O Gustavo pediu um ambiente local em containers com banco, cache e o que mais fosse preciso, como opinião a ser avaliada.

## 2. A crítica, antes da decisão

Com o tráfego de hoje, o SQLite aguenta com folga: um processo, poucas escritas (contas, compras, sugestões). Postgres e Redis **não** são necessários para a carga atual, e trazem custo: mais dois serviços na VPS (uns 100 MB de RAM), backup com `pg_dump`, atualização de versão e código assíncrono.

O que muda a conta é o limite estrutural, não a carga. Com SQLite e contadores em memória, a API **não pode ter uma segunda instância**: o banco é um arquivo de uma máquina, o limite por IP fica dividido entre processos e não há onde guardar um cache comum. Ou seja, o primeiro passo de escala que o próprio curso ensina (mais de uma réplica atrás do balanceador) estaria bloqueado. Fazer a troca agora, sem dados em produção, custa pouco; fazer depois exige migrar dados com o site no ar.

O argumento "é bom para o aluno ver" não vale aqui: o repositório é privado. A decisão se sustenta pelo motivo técnico acima.

## 3. Decisão

### 3.1 Banco: Postgres no Docker e na produção, SQLite sem Docker

`server/db.ts` define uma interface assíncrona pequena (`get`, `all`, `run`) com dois motores. `DATABASE_URL=postgres://...` usa o Postgres (pool de conexões, `DB_POOL_SIZE`, migrações sob `pg_advisory_lock` para várias instâncias subirem juntas). Sem ela, SQLite em arquivo, como antes. O SQL da aplicação é um só (`?`, `on conflict`, `returning`); só as migrações têm uma versão por motor.

Manter o SQLite custa pouco e preserva o fluxo sem Docker (`npm run api` não pede instalação nenhuma) e os testes rápidos. Os mesmos testes rodam nos dois motores (`npm test` e `npm run test:api:docker`).

De quebra, o consumo do link de login virou um `update ... where used = 0 returning`: com duas instâncias, dois cliques no mesmo link não geram duas sessões.

### 3.2 Cache: Redis no Docker e na produção, memória sem Docker

`server/cache.ts`, com dois usos que se justificam:

- **Cache de sessão (cache-aside).** O Caddy chama `/api/acesso` a cada arquivo de `/conteudo/*`: é a consulta mais quente da API. Duas chaves, para invalidar com precisão: `s:<hash>` → usuário e validade (não muda durante a sessão), `u:<id>` → usuário (apagado quando o acesso muda por pagamento, reembolso ou painel). TTL curto (60 s e 300 s) limita o estrago se uma invalidação se perder.
- **Limite por IP** em janela fixa (`INCR` + `EXPIRE NX`), correto com várias instâncias.

O Redis é acelerador, não fonte da verdade: roda sem disco e, se cair, a API segue lendo do Postgres e contando tentativas em memória (testado derrubando o container). Sessões continuam no banco.

### 3.3 Outros containers

- **web (Caddy)**: a imagem de produção. As rotas saíram para `deploy/site.caddy`, importado pela produção (HTTPS e HSTS) e pelo `Caddyfile.dev` (HTTP em :80). O bloqueio testado localmente é o mesmo da VPS.
- **Mailpit**: SMTP falso com caixa de entrada na web. A API usa o caminho de produção (nodemailer com login SMTP).
- **stripe-cli**, só com `--profile stripe`: repassa os eventos do modo de teste para `/api/stripe/webhook`.

### 3.4 O que ficou de fora

- **Serviço de autenticação separado** (Keycloak, Auth0, Supabase Auth): não. O login por link no e-mail tem uns 90 linhas, sem senha para guardar. Um provedor externo traria outra base de usuários para sincronizar e mais um ponto de falha.
- **Fila (RabbitMQ, Redis Streams) para o e-mail**: não por enquanto. O envio é um por login; se o SMTP falhar, o aluno pede de novo. Reavaliar se surgirem e-mails em massa.
- **Astro dev em container**: não. O hot reload em bind mount no macOS é mais lento e `npm run dev` já é bom para escrever lições.

## 4. Consequências

- Produção ganha dois serviços (`postgres`, `redis`) e a variável `POSTGRES_PASSWORD`. Backup passa a ser `pg_dump` (docs/PUBLICACAO.md). Não havia dados em produção, então não há migração do SQLite.
- Escalar a API passa a ser só infraestrutura: subir réplicas (`--scale api=2`) e fazer o Caddy balancear entre elas (`dynamic a api 8787` no `reverse_proxy`). Banco, cache e limite já são compartilhados. O tamanho do pool vezes o número de réplicas precisa caber no `max_connections` do Postgres (100 por padrão).
- Dois motores de banco significam testar nos dois: `npm run test:api:docker` antes de mexer no SQL.
- O projeto do compose local se chama `sqe-dev`, para os volumes não se misturarem com os da produção.
