# Publicação

O site é 100% estático (`npm run build` gera `dist/`). Qualquer hospedagem de arquivos estáticos serve.

## Variáveis

| Variável | Para quê | Exemplo |
|---|---|---|
| `SITE_URL` | link canônico, Open Graph, `sitemap.xml` e `robots.txt` | `https://sistemasqueescalam.com.br` |
| `PUBLIC_REPO_URL` | links "Sugerir correção" e "Editar esta lição" no rodapé de cada lição. Sem ela, os links não aparecem (com o repositório privado eles dariam 404). | `https://github.com/usuario/repo` |

Sem `SITE_URL`, o build usa `https://example.com`. Defina antes de publicar.

## Provedores

- **Cloudflare Pages / Netlify:** comando `npm run build`, pasta `dist`. Os cabeçalhos de segurança e de cache estão em `public/_headers`.
- **Vercel:** detecta Astro sozinha. `public/_headers` é ignorado; para os mesmos cabeçalhos, crie um `vercel.json`.

## CI

`.github/workflows/ci.yml` roda `npm test` e `npm run build` em todo push na `main` e em pull requests.
