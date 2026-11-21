# ADR 0017: Idiomas (português e inglês)

- **Status:** aceito
- **Data:** 2026-11-21
- **Afeta:** `src/i18n/` (novo), `src/course/localize.ts` e `src/course/i18n/en/` (novos), `src/course/glossary/en.json`, `src/course/curriculum.ts`, layouts, páginas (`src/pages/en/`), componentes React, `src/lib/metrics.ts`, `scripts/split-lessons.mjs`, `server/i18n.ts`, `server/app.ts`, `server/stripe.ts`, `deploy/site.caddy`, sitemap

## Contexto

O curso estava todo em português. O inglês é obrigatório para vender fora do Brasil, e o domínio de produção é `breakthesystems.com`. O Gustavo pediu a infraestrutura de idiomas, o inglês completo e uma recomendação de outros idiomas.

## Decisões

- **Português na raiz, inglês em `/en/` com caminhos em inglês** (`/en/pricing`, `/en/lessons/<slug>`, `/en/sign-in`). Nada do que existe muda de endereço. A tabela de rotas fica em `src/i18n/index.ts` (`ROUTES`), e `translatePath` leva qualquer página ao par no outro idioma. As páginas em inglês são arquivos finos que reaproveitam as do português: o idioma vem do caminho (`langOf`), não de props.
- **Slugs das lições iguais nos dois idiomas.** São a chave do progresso, do certificado e de `/conteudo/`. As páginas de lição são `noindex`, então traduzir o slug não traria SEO.
- **Marca por idioma:** "Sistemas que Escalam" em português, "Break the Systems" em inglês, casando com o domínio.
- **SEO:** `hreflang` pt-BR, en e `x-default` (inglês) nas páginas indexáveis, sitemap com as duas versões e os pares, `<html lang>` e `og:locale` por página. Sem redirecionar pelo idioma do navegador: quem nunca escolheu e tem o navegador no outro idioma vê só um aviso discreto. Escolher no seletor fixa a preferência (`localStorage dss:lang`).
- **Interface:** dicionários `src/i18n/pt.ts` e `en.ts` com o mesmo tipo (`Dict`); faltou uma chave, o typecheck falha. Ilhas React recebem `lang` do Astro e usam `useT()` por contexto (`withLang`).
- **Lições: uma fonte só para a lógica.** O arquivo em português continua sendo a lição (cenários, desafios, soluções, testes). A tradução é só texto, em `src/course/i18n/en/<slug>.json` (`LessonText`), aplicada por `localizeLesson`. Rótulos curtos que se repetem entre lições (nós, controles, metas, eventos, modelos e missões do Laboratório) ficam num dicionário global, `src/i18n/labels.en.ts`, chaveado pelo texto em português. As linhas de estado que o motor escreve em português são traduzidas na hora de desenhar (`src/i18n/notes.ts`): o motor não sabe de idioma.
- **Traduções nunca ficam velhas em silêncio.** Cada JSON guarda `source`, o hash do texto em português no momento da tradução. `src/i18n/i18n.test.ts` falha se uma lição não tem tradução, se a estrutura diverge (passos, parágrafos, destaque, meta, perguntas, alternativas), se o português mudou depois da tradução, se um `[[termo]]` não existe no glossário em inglês ou se um rótulo curto não tem tradução. `npm run i18n:extract` gera em `i18n-work/` o texto pendente, já com o `source` novo.
- **Glossário:** `src/course/glossary/en.json` leva cada termo em português ao par [termo, definição] em inglês; o texto em inglês usa `[[termo em inglês]]`.
- **Paywall nos dois idiomas.** `split-lessons.mjs` gera também `src/course/generated/en/<slug>.json` só com o texto liberado (título dos passos pagos, sem quiz) e empacota `/conteudo/en/<slug>.js` com a lição completa já traduzida. O Caddy protege `/conteudo/*` como antes e as páginas do app em `/en/` como as em português.
- **Preço:** o português continua em reais (`STRIPE_PRICE_ID`, cartão e Pix). O inglês cobra `STRIPE_PRICE_ID_EN` (US$37, pedido do Gustavo) e mostra `PUBLIC_PRICE_LABEL_EN`. Sem eles, o inglês usa o preço em reais. O checkout abre com `locale` do idioma e guarda `metadata.idioma`.
- **API sem coluna nova.** O idioma de cada e-mail (login, boas-vindas) é o da página onde a pessoa pediu ou comprou; os erros saem no idioma do cabeçalho `x-lang` que o site manda; os redirecionamentos seguem o idioma do caminho de volta.
- **Políticas:** as versões em inglês dizem que a versão em português prevalece e citam GDPR além da LGPD.

## O que ficou de fora

- **Espanhol** é o próximo idioma recomendado (mercado de devs da América Latina, tradução barata a partir do português). Adicionar é um dicionário, uma coluna em `ROUTES`, as páginas finas em `src/pages/es/` e as traduções.
- **VAT/IVA:** vender em USD para a União Europeia cria obrigação de imposto; ligar o Stripe Tax antes de divulgar lá.
- **O painel `/admin`** continua só em português.
- **Lição nova sem tradução** quebra o teste de propósito. Se for preciso publicar antes de traduzir, a página em inglês mostra o original com aviso (`untranslated`), mas o teste continua cobrando.
