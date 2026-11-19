# Engenharia reversa: designed-to-scale.vercel.app

Análise feita a partir dos artefatos publicados (`index.html`, `index-*.js` de 790 KB, `index-*.css` de 64 KB).
Não há source map público (403), então tudo abaixo vem do bundle minificado.

## O que o original é

| Aspecto | Achado |
|---|---|
| Stack | Vite + JavaScript puro. A UI inteira é montada com template strings e `innerHTML`. |
| Render | SVG isométrico desenhado à mão (pílulas, marcadores, grade isométrica). Canvas só para medir texto. |
| Conteúdo | 9 capítulos e 41 lições **inline no bundle**. Cada lição é `{ goals, steps[] }` e cada passo é `{ chapter: problem/solution/technique, title, body (HTML), callout, changes, metrics, scene }`. |
| Métricas | **Escritas à mão por passo** (`metrics: { p95: 1800, errors: 12 … }`). Nada é calculado. |
| Navegação | Rotas por hash (`#/lesson/step`), busca ⌘K, progresso em `localStorage` (`sdt:*`), 21 idiomas. |
| Layout | Metáfora de “janela” com 3 layouts escolhidos via JS antes da primeira pintura (`desktop / tablet / stack`). |

## Pontos fortes (mantidos)

- Narrativa **problema → solução → técnica** em passos curtos. É boa didática e foi mantida.
- Diagrama com tráfego animado como elemento central.
- Busca ⌘K, atalhos de teclado, progresso local, tema escuro sem flash.
- Cuidado com acessibilidade (aria nos menus, combobox na busca).

## Problemas (o que motivou a reescrita)

1. **“Interativo” é só avançar e voltar.** As métricas do passo são constantes. O aluno não consegue testar uma hipótese (“e se eu dobrar o tráfego?”) e ver o sistema responder. É uma apresentação de slides animada.
2. **Números sem modelo por trás.** Como foram escritos à mão, nada garante coerência entre eles. Um p95 de 1,8 s com 12% de erros pode ou não ser consistente com a carga mostrada.
3. **Itens de navegação mortos.** “Practice”, “Design Lab” e “Cheatsheets” aparecem no menu principal e não levam a lugar nenhum. Lições “coming soon” aparecem como cadeados.
4. **Nenhuma checagem de aprendizado.** Não há quiz, desafio nem meta mensurável. Assistir não é aprender.
5. **Monólito de 790 KB.** Todas as lições e o motor vêm num único arquivo, sem divisão por rota.
6. **HTML via strings.** O corpo das lições é HTML cru (`<span class="term">…`) injetado com `innerHTML`, inclusive vindo de traduções. É frágil e um vetor de XSS se o conteúdo vier de fora.
7. **SEO e compartilhamento fracos.** Uma única página com `<noscript>`, e as lições não existem como HTML.
8. **Leitura cansativa.** Fonte monoespaçada em todo o texto corrido.

## Decisões da nova versão

| Problema | Decisão |
|---|---|
| Métricas fixas | **Simulador de eventos discretos** (`src/lib/sim`): filas M/G/c, timeouts, retries com backoff, LB com health checks, cache LRU com Zipf, réplicas com lag, filas assíncronas, token bucket. Toda métrica é medida. |
| Passivo | Cada passo declara **controles** (sliders, seletores, botões de falha) que mudam a simulação **ao vivo**, sem reiniciar. |
| Sem checagem | **Desafios** com condições mensuráveis e estabilidade exigida, **quiz** no fim de cada lição. |
| Conteúdo sem garantia | `lessons.test.ts` **prova** que todo desafio não começa resolvido e é resolvível, que todo termo do glossário existe e que todo passo roda. |
| Menus mortos | Só existe o que funciona. O “Design Lab” virou o **Laboratório** real: 14 topologias, inspetor por componente e injeção de falhas. |
| Bundle único | Astro gera **HTML estático por lição** e o JS só carrega nas ilhas interativas. |
| `innerHTML` | Markup mínimo (`**`, `` ` ``, `[[termo]]`) convertido em elementos React. Nada vira HTML. |
| SEO | Cada lição tem URL própria, `<title>`/description e um roteiro em texto renderizado no servidor. |
| Tipografia | Inter para texto, JetBrains Mono só para dados. |

## O que a simulação revelou (e o original não mostrava)

Achados que surgiram do modelo e viraram conteúdo:

- **Round robin vs. menos conexões** quase não difere quando os servidores são iguais e os pedidos pesados chegam aleatoriamente. A diferença real aparece com **hardware heterogêneo**, então a lição usa esse cenário.
- **Fila longa + timeout = vazão útil zero.** Em sobrecarga, o servidor processa pedidos cujos clientes já desistiram. Uma fila curta (load shedding) mantém a vazão perto da capacidade.
- **Falha metaestável.** Um soluço de 3 s com retries e fila longa deixa o sistema colapsado **depois** que a causa sumiu. Sem retry, ou com fila curta + backoff, ele se recupera.

## Escopo

- O original tem 41 lições em 21 idiomas; esta versão tem **26 lições em PT-BR**, todas com simulação, desafios e quiz. O formato de conteúdo está pronto para crescer (`docs/PADROES.md`).
- Todo o texto foi escrito do zero. Nenhum texto, arte ou marca do original foi copiado.
- Limites conhecidos do motor: réplicas não recebem carga de escrita; o servidor não cancela pedidos cujo cliente desistiu (é isso que gera a falha metaestável, de propósito); o rate limiter é só por cliente; não há replicação síncrona com líder (ADR 0001); quórum sem líder existe desde o ADR 0004, sem hinted handoff nem anti-entropia em segundo plano.
