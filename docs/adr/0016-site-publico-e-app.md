# ADR 0016: Site público e app só com conta

- **Status:** aceito
- **Data:** 2026-11-21
- **Afeta:** `src/layouts/Site.astro` (novo), `src/layouts/Base.astro`, `src/components/Head.astro` (novo), `src/pages/index.astro`, `src/pages/app.astro` (novo), `src/pages/entrar.astro`, `server/app.ts` (`/api/sessao`), `deploy/site.caddy`, sitemap

## Contexto

A home misturava a página de vendas (hero, preço, perguntas, autor) com o painel do aluno (próximo passo, progresso), tudo dentro da casca do app com barra lateral. As lições abriam sem conta. O Gustavo pediu um site público sem login e um app logado com a barra lateral, com o conteúdo exigindo login.

## Decisões

- **Dois layouts.** `Site.astro` serve o site público: `/` (landing com o programa completo), `/assinar`, `/entrar`, as políticas e o 404. Ele tem menu no topo e rodapé, sem barra lateral. `Base.astro` continua sendo a casca do app: `/app` (painel novo, com o que saiu da home), `/licoes/*`, `/lab`, `/glossario`, `/progresso`, `/certificado` e `/conta`. O painel `/admin` tem casca própria (veja a emenda abaixo). O `<head>` comum fica em `components/Head.astro`. Os endereços antigos não mudaram.
- **Login até para a lição grátis.** A conta vira contato e dá progresso salvo desde o primeiro minuto. O paywall não muda: com conta e sem compra, a lição 1 e o Laboratório ficam inteiros e as outras lições mostram a prévia. A demo ao vivo da landing continua aberta, para provar o formato sem cadastro.
- **Barreira no servidor.** O Caddy faz `forward_auth` em `/api/sessao` nas páginas do app. Com sessão, a resposta é 204. Sem sessão, a resposta é um 302 para `/entrar?volta=<página>`, e o Caddy o repassa ao navegador, então a página nunca aparece antes do login. O `#passo-N` não chega ao servidor e se perde nesse caminho (o player retoma pelo progresso). `/conta` fica fora da barreira porque cuida do login na própria página e mostram os avisos de retorno (compra, link expirado, Google).
- **Guarda no navegador.** A casca do app redireciona quando a API diz que não há sessão: na hora, se a resposta já está guardada na aba, ou assim que `/api/me` responde. Isso cobre o `astro preview` sem Caddy e a sessão que expira com a página aberta. Sem API (`npm run dev` puro), nada é bloqueado.
- **`/entrar` é a porta.** Sem `#t=`, a página mostra o login (Google, ou link por e-mail) e volta para `?volta=`, ou para `/app` quando não há destino. Quem já tem sessão segue direto. Quem sai da conta volta para `/`.
- **SEO.** O sitemap lista só o site público. Toda página do app leva `noindex`. A landing é a página indexável do programa.

## Emenda (2026-11-23): painel admin

- **Barreira própria no servidor.** O Caddy faz `forward_auth` em `/api/admin/porta` para `/admin`. Só a sessão de um e-mail de `ADMIN_EMAILS` recebe 204 e a página. Sem sessão, a resposta é um 302 para `/entrar?volta=/admin`. Logado sem ser admin, o 302 leva para `/app`, e o painel não aparece. O `ADMIN_TOKEN` não abre a página: ele serve só para scripts chamarem a API.
- **A API checa de novo.** Cada `/api/admin/*` responde 401 sem sessão e 403 para quem está logado e não é admin. A página nunca traz dados; tudo vem dessas rotas.
- **Casca própria.** `layouts/Admin.astro` tem barra no topo (marca "Gestão", e-mail de quem entrou, ir para o curso, tema, sair), conteúdo largo e nenhuma barra lateral, abas ou busca do app. O painel fica só em português.

## O que ficou de fora

- **Páginas públicas de ementa por lição** (título, objetivos e o primeiro passo em texto), para recuperar a busca orgânica que as lições perderam. Vale fazer se o tráfego orgânico importar.
- **Mandar quem já entrou de `/` direto para `/app`.** A landing continua visível, e só o botão do topo vira "Ir para o painel".
