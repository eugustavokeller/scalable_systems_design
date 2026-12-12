# Como contribuir

Obrigado por querer melhorar o curso. A regra que guia tudo aqui: **nenhum número é escrito à mão**. Toda métrica que o aluno vê sai do simulador, e todo desafio é provado por teste.

## Achou um erro?

Abra uma issue de **Correção de conteúdo** (cada lição tem o link "Sugerir correção" no rodapé). Se for número da simulação, diga os valores dos controles que você usou: a gente reproduz com eles.

## Rodando

```bash
npm install
npm run dev     # http://localhost:4321
npm test        # motor + validação de todas as lições
npm run build   # astro check + build estático
```

## Fluxo de uma lição nova

1. **ADR** em `docs/adr/NNNN-licao-<tema>.md`: o que o aluno vai experimentar, onde a lição entra no curso, o que o motor precisa ganhar e as perguntas em aberto. A lição só começa depois que o ADR é aceito.
2. **Motor** em `src/lib/sim/`, com testes de comportamento (ex. `fanout.test.ts`). O motor não importa nada do resto do projeto.
3. **Lição** em `src/course/lessons/<slug>.ts`, glossário em `src/course/glossary/<slug>.ts` e o slug em `ORDER` (`src/course/curriculum.ts`). Os detalhes de formato estão em [`docs/PADROES.md`](docs/PADROES.md).
4. **Laboratório** (opcional): uma topologia pronta em `src/components/Lab.tsx`.
5. `npm test` precisa passar. Ele confere que todo desafio **não começa resolvido**, **é resolvível** com a `solution` declarada e **não é resolvido** pelas respostas em `wrong`.

## Estilo

- Português do Brasil, frases curtas, segunda pessoa ("você").
- Componentes só usam os tokens de `src/styles/tokens.css`, nunca cor literal.
- Commits em português, no imperativo ("Adiciona lição de quórum").

## Licença das contribuições

Ao abrir um pull request, você concorda que o código entra sob a licença MIT ([`LICENSE`](LICENSE)) e o conteúdo didático (lições, glossário, missões, traduções) sob a CC BY-NC-SA 4.0 ([`LICENSE-CONTENT.md`](LICENSE-CONTENT.md)). Cada commit precisa de uma linha `Signed-off-by` (`git commit -s`), o [Developer Certificate of Origin](https://developercertificate.org/): você declara que tem o direito de enviar aquele código.

## Segurança e dados

- Nunca commite segredos: a configuração real fica no `.env` (fora do git). Use `deploy/env.example` como modelo.
- Dados pessoais só com finalidade clara e documentada na política de privacidade (`src/pages/privacidade.astro`). Campo novo no perfil ou na API pede um ADR.
- Vulnerabilidades vão por e-mail, não por issue: veja [`SECURITY.md`](SECURITY.md).
