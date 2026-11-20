# ADR 0012: Gamificação do progresso

- **Status:** aceito
- **Data:** 2026-11-19
- **Afeta:** `src/lib/gamification.ts` (novo), `src/lib/progress.ts`, `src/lib/lessonInfo.ts`, `scripts/split-lessons.mjs`, `src/components/ProgressDashboard.tsx`, `src/components/LessonPlayer.tsx`, `src/components/Certificate.tsx`, `src/styles/game.css` (novo)

## Contexto

O Gustavo pediu gamificação do progresso, com os quizzes contando.

## Decisão

- **XP derivado, não acumulado.** Os pontos são uma função pura do progresso: 5 por passo visto, 30 por lição concluída, 10 por pergunta certa (melhor nota), 20 de bônus por gabaritar de primeira, 25 por desafio e 40 por missão do Laboratório. Não há log de eventos para somar. Rever um passo, refazer o quiz, sincronizar dois aparelhos ou importar um backup não dá ponto duas vezes. É idempotente por construção, a mesma ideia da lição de idempotência.
- **Primeira tentativa** fica em `quizFirst`, gravado uma vez só e nunca trocado por uma nota melhor (nem no merge entre aparelhos).
- **8 níveis** com nomes do curso (Requisição, Servidor, Balanceador, Cache quente, Réplica, Cluster, Multi-região, Arquitetura que escala). O último exige quase o curso inteiro.
- **Sequência de dias** com uma folga por semana: um domingo sem estudo não zera 30 dias. Os dias ficam em `days`, na data local do aluno.
- **Conquistas**: primeiro passo, primeiro desafio, quiz gabaritado, gabarito de primeira, 7 e 30 dias seguidos, um selo por capítulo, todas as missões, curso completo e **Domínio** (curso completo com 90% ou mais de acertos). O Domínio vira um selo no certificado.
- **Onde aparece**: painel `/progresso` (nível, XP, sequência e conquistas), fim de cada lição (XP ganho, nível novo e conquistas novas) e certificado (nível e selo).

## O que ficou de fora, e por quê

- **Ranking público.** O progresso nasce no navegador (o site funciona sem conta) e as respostas dos quizzes vão para o navegador, então um ranking premiaria quem edita o `localStorage`. Corrigir isso exigiria corrigir os quizzes no servidor, e ainda haveria privacidade a tratar. Pontos pessoais não têm motivo para trapaça.
- **Cálculo no servidor.** Com os dados de entrada vindo do aluno, calcular no servidor não acrescenta garantia. O progresso já fica salvo na conta, e o XP sai dele em qualquer aparelho.

## Correções no caminho

Na versão pública das lições pagas, o painel contava 0 perguntas de quiz e só os desafios da prévia, porque o quiz e os desafios saem do bundle. Agora o `split-lessons` guarda `quizCount`, e `lockedChallenge` conta como desafio. O painel, o certificado e os pontos usam os totais certos.
