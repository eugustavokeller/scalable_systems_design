import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { previewSource, readRules } from '../../scripts/split-lessons.mjs';
import { LESSONS } from './curriculum';

/** O script que separa o conteúdo pago (acesso pago) não pode deixar passar texto dos passos pagos. */
describe('separação do conteúdo pago', () => {
  const rules = readRules(readFileSync('src/lib/paywall.ts', 'utf8'));

  it('lê as regras de src/lib/paywall.ts', () => {
    expect(rules.freeLessons).toEqual(['latencia-e-vazao']);
    expect(rules.previewSteps).toBeGreaterThan(0);
  });

  for (const l of LESSONS.filter((x) => !rules.freeLessons.includes(x.slug))) {
    it(`${l.slug}: a prévia mantém os primeiros passos e tira o texto dos outros e o quiz`, () => {
      const source = readFileSync(`src/course/lessons/${l.slug}.ts`, 'utf8');
      const out: string = previewSource(source, `${l.slug}.ts`, rules.previewSteps);
      // passos da prévia continuam inteiros
      for (const s of l.steps.slice(0, rules.previewSteps)) expect(out).toContain(s.body[0].slice(0, 40));
      // dos outros, nenhum parágrafo nem a meta do desafio
      for (const s of l.steps.slice(rules.previewSteps)) {
        for (const p of s.body) expect(out, `${l.slug}: "${p.slice(0, 40)}"`).not.toContain(p.slice(0, 60));
        if (s.challenge) expect(out).not.toContain(s.challenge.goal.slice(0, 50));
      }
      for (const q of l.quiz) expect(out).not.toContain(q.why.slice(0, 50));
      // a quantidade de passos e os títulos ficam, para a navegação
      expect(out.match(/locked: true/g)?.length).toBe(l.steps.length - rules.previewSteps);
      // o quiz sai, mas o tamanho fica (painel e pontos contam as perguntas)
      expect(out).toContain(`quizCount: ${l.quiz.length}`);
    });
  }
});
