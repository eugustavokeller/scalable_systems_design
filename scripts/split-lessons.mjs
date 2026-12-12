#!/usr/bin/env node
/**
 * Separa o conteúdo pago das lições (acesso pago).
 *
 * `node scripts/split-lessons.mjs`          gera src/course/generated/<slug>.ts: a versão que vai para o
 *                                           site estático. Lições grátis reexportam a lição inteira; nas
 *                                           fechadas, os passos depois da prévia viram stubs só com o título,
 *                                           e o quiz sai. O texto e os desafios desses passos não entram no
 *                                           bundle público.
 * `node scripts/split-lessons.mjs --bundle` empacota as lições fechadas completas em dist/conteudo/<slug>.js,
 *                                           servidas só para quem tem acesso (o Caddy pergunta à API).
 *
 * As regras (lições grátis e passos de prévia) vêm de src/lib/paywall.ts, lidas como texto.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lessonsDir = join(root, 'src/course/lessons');
const generatedDir = join(root, 'src/course/generated');
/** Traduções (ADR 0017): src/course/i18n/<lang>/<slug>.json, só texto. */
const TRANSLATED = ['en'];
const textDir = (lang) => join(root, 'src/course/i18n', lang);

/** Regras do acesso pago lidas de src/lib/paywall.ts (fonte única). */
export function readRules(paywallSource) {
  const free = /FREE_LESSONS:\s*string\[\]\s*=\s*\[([^\]]*)\]/.exec(paywallSource);
  const preview = /PREVIEW_STEPS\s*=\s*(\d+)/.exec(paywallSource);
  if (!free || !preview) throw new Error('split-lessons: não encontrei FREE_LESSONS ou PREVIEW_STEPS em src/lib/paywall.ts');
  return {
    freeLessons: [...free[1].matchAll(/'([^']+)'/g)].map((m) => m[1]),
    previewSteps: Number(preview[1]),
  };
}

/**
 * Versão pública de uma tradução de lição paga: o texto dos `previewSteps` primeiros passos inteiro,
 * dos outros só o título; sem quiz. Igual à regra do português.
 */
export function previewText(text, previewSteps) {
  return {
    ...text,
    steps: text.steps.map((s, i) => (i < previewSteps ? s : { title: s.title })),
    quiz: [],
  };
}

/** Acha o objeto literal de `export const lesson ... = { ... }`. */
function findLessonObject(sf) {
  let found = null;
  sf.forEachChild((node) => {
    if (!ts.isVariableStatement(node)) return;
    for (const d of node.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.name.text === 'lesson' && d.initializer && ts.isObjectLiteralExpression(d.initializer)) found = d.initializer;
    }
  });
  return found;
}

const prop = (obj, name) =>
  obj.properties.find((p) => ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === name);

/**
 * Versão pública de uma lição paga: mantém os `previewSteps` primeiros passos inteiros e troca os
 * outros por stubs (tipo, título, se tem desafio). Quiz vazio, com `quizCount` guardando quantas perguntas
 * ele tem (o painel e a gamificação contam). Devolve o código-fonte novo.
 */
export function previewSource(source, fileName, previewSteps) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const obj = findLessonObject(sf);
  if (!obj) throw new Error(`split-lessons: ${fileName} não tem "export const lesson = { ... }"`);
  const steps = prop(obj, 'steps');
  const quiz = prop(obj, 'quiz');
  if (!steps || !ts.isArrayLiteralExpression(steps.initializer)) throw new Error(`split-lessons: ${fileName} sem steps literal`);
  const edits = [];
  steps.initializer.elements.forEach((el, i) => {
    if (i < previewSteps) return;
    if (!ts.isObjectLiteralExpression(el)) throw new Error(`split-lessons: ${fileName}, passo ${i + 1} não é um objeto literal`);
    const kind = prop(el, 'kind');
    const title = prop(el, 'title');
    const text = (p) => (p ? p.initializer.getText(sf) : "''");
    const hasChallenge = !!prop(el, 'challenge');
    const stub = `{ kind: ${text(kind)}, title: ${text(title)}, body: [], scenario: { nodes: [] }, watch: [], locked: true${hasChallenge ? ', lockedChallenge: true' : ''} }`;
    edits.push({ start: el.getStart(sf), end: el.getEnd(), text: stub });
  });
  if (quiz) {
    const n = ts.isArrayLiteralExpression(quiz.initializer) ? quiz.initializer.elements.length : 0;
    edits.push({ start: quiz.initializer.getStart(sf), end: quiz.initializer.getEnd(), text: `[], quizCount: ${n}` });
  }
  let out = source;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

function generate() {
  const rules = readRules(readFileSync(join(root, 'src/lib/paywall.ts'), 'utf8'));
  rmSync(generatedDir, { recursive: true, force: true });
  mkdirSync(generatedDir, { recursive: true });
  const paid = [];
  for (const lang of TRANSLATED) mkdirSync(join(generatedDir, lang), { recursive: true });
  for (const f of readdirSync(lessonsDir).filter((x) => x.endsWith('.ts'))) {
    const slugT = f.replace(/\.ts$/, '');
    for (const lang of TRANSLATED) {
      const src = join(textDir(lang), `${slugT}.json`);
      if (!existsSync(src)) continue;
      const text = JSON.parse(readFileSync(src, 'utf8'));
      const out = rules.freeLessons.includes(slugT) ? text : previewText(text, rules.previewSteps);
      writeFileSync(join(generatedDir, lang, `${slugT}.json`), JSON.stringify(out));
    }
    const source = readFileSync(join(lessonsDir, f), 'utf8');
    const slug = f.replace(/\.ts$/, '');
    const header = '// Gerado por scripts/split-lessons.mjs: não edite. A lição de verdade está em ../lessons.\n';
    if (rules.freeLessons.includes(slug)) {
      writeFileSync(join(generatedDir, f), `${header}export { lesson } from '../lessons/${slug}';\n`);
    } else {
      writeFileSync(join(generatedDir, f), header + previewSource(source, f, rules.previewSteps));
      paid.push(slug);
    }
  }
  return paid;
}

async function bundle(paid) {
  const { build } = await import('esbuild');
  const outDir = join(root, 'dist/conteudo');
  if (!existsSync(join(root, 'dist'))) throw new Error('split-lessons --bundle: rode depois do astro build (dist/ não existe)');
  mkdirSync(outDir, { recursive: true });
  for (const slug of paid) {
    await build({
      entryPoints: [join(lessonsDir, `${slug}.ts`)],
      bundle: true,
      format: 'esm',
      minify: true,
      target: 'es2022',
      outfile: join(outDir, `${slug}.js`),
      alias: { '@': join(root, 'src') },
      logLevel: 'warning',
    });
    // a mesma lição completa, com o texto de cada tradução (o player em /en/ baixa /conteudo/en/<slug>.js)
    for (const lang of TRANSLATED) {
      const text = join(textDir(lang), `${slug}.json`);
      if (!existsSync(text)) continue;
      await build({
        stdin: {
          contents: [
            `import { lesson as base } from ${JSON.stringify(join(lessonsDir, `${slug}.ts`))};`,
            `import text from ${JSON.stringify(text)};`,
            `import { localizeLesson } from ${JSON.stringify(join(root, 'src/course/localize.ts'))};`,
            `export const lesson = localizeLesson(base, text, ${JSON.stringify(lang)});`,
          ].join('\n'),
          resolveDir: root,
          loader: 'ts',
        },
        bundle: true,
        format: 'esm',
        minify: true,
        target: 'es2022',
        outfile: join(outDir, lang, `${slug}.js`),
        alias: { '@': join(root, 'src') },
        logLevel: 'warning',
      });
    }
  }
  console.log(`split-lessons: ${paid.length} lições completas empacotadas (só com conta e perfil) em dist/conteudo/`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const paid = generate();
  console.log(`split-lessons: ${paid.length} lições com prévia pública em src/course/generated/`);
  // sem acesso pago, o site já leva as lições completas: não há o que proteger
  if (process.argv.includes('--bundle')) {
    if (process.env.PUBLIC_PAYWALL === '1') await bundle(paid);
    else console.log('split-lessons: PUBLIC_PAYWALL desligado, nada a empacotar');
  }
}
