import { describe, expect, it } from 'vitest';
import { computeGame, gameDelta, LEVELS, streakOf, XP } from './gamification';
import { mergeProgress, type Progress } from './progress';
import type { LessonInfo } from './stats';

const L = (slug: string, chapter = 'escala', o: Partial<LessonInfo> = {}): LessonInfo => ({
  slug,
  title: slug,
  chapter,
  minutes: 10,
  challengeSteps: [2],
  quizTotal: 3,
  stepsTotal: 5,
  ...o,
});
const lessons = [L('a'), L('b'), L('c', 'dados')];
const empty: Progress = { v: 1, seen: {}, challenges: {}, quiz: {}, done: {} };
const chapters = [
  { id: 'escala', title: 'Escala' },
  { id: 'dados', title: 'Dados' },
];

describe('pontos derivados do progresso', () => {
  it('soma passos, lição, quiz, primeira tentativa, desafios e missões', () => {
    const p: Progress = {
      ...empty,
      seen: { a: 4 },
      done: { a: true },
      quiz: { a: 3 },
      quizFirst: { a: 3 },
      challenges: { 'a:2': true, 'lab:m1': true },
    };
    const g = computeGame(p, lessons, { missionIds: ['m1', 'm2'] });
    expect(g.breakdown).toEqual({ steps: 5 * XP.step, lessons: XP.lesson, quiz: 3 * XP.quizRight + XP.firstTryPerfect, challenges: XP.challenge, missions: XP.mission });
    expect(g.xp).toBe(25 + 30 + 50 + 25 + 40);
  });

  it('é idempotente: refazer, rever e juntar aparelhos não dá ponto duas vezes', () => {
    const p: Progress = { ...empty, seen: { a: 4 }, done: { a: true }, quiz: { a: 2 }, quizFirst: { a: 2 } };
    const g = computeGame(p, lessons).xp;
    expect(computeGame(mergeProgress(p, p), lessons).xp).toBe(g);
    // refez o quiz e gabaritou: ganha as perguntas, mas não o bônus de primeira tentativa
    const redo = { ...p, quiz: { a: 3 } };
    expect(computeGame(redo, lessons).xp).toBe(g + XP.quizRight);
    expect(computeGame(mergeProgress(redo, { ...empty, quizFirst: { a: 3 } }), lessons).breakdown.quiz).toBe(3 * XP.quizRight);
  });

  it('não passa do máximo e o último nível exige quase o curso todo', () => {
    const all: Progress = {
      ...empty,
      seen: { a: 9, b: 9, c: 9 },
      done: { a: true, b: true, c: true },
      quiz: { a: 9, b: 3, c: 3 },
      quizFirst: { a: 3, b: 3, c: 3 },
      challenges: { 'a:2': true, 'b:2': true, 'c:2': true },
    };
    const g = computeGame(all, lessons, { chapters });
    expect(g.xp).toBe(g.maxXp);
    expect(g.mastery).toBe(true);
    expect(g.badges.filter((b) => b.earned).map((b) => b.id)).toEqual(
      expect.arrayContaining(['capitulo:escala', 'capitulo:dados', 'curso-completo', 'dominio', 'primeira-tentativa']),
    );
    expect(LEVELS.at(-1)!.min).toBeGreaterThan(0);
  });

  it('nível e fração até o próximo', () => {
    const g = computeGame({ ...empty, seen: { a: 4, b: 4, c: 4 } }, lessons); // 75 XP
    expect(g.level.name).toBe('Requisição');
    expect(g.toNext).toBeCloseTo(0.75);
    expect(gameDelta(g, computeGame({ ...empty, seen: { a: 4, b: 4, c: 4 }, done: { a: true } }, lessons))).toMatchObject({ xp: 30, levelUp: 'Servidor' });
  });

  it('domínio exige 90% de acertos com o curso concluído', () => {
    const p: Progress = { ...empty, done: { a: true, b: true, c: true }, quiz: { a: 3, b: 3, c: 1 } };
    expect(computeGame(p, lessons).mastery).toBe(false);
  });
});

describe('sequência de dias', () => {
  it('conta dias seguidos e não quebra antes de o dia acabar', () => {
    expect(streakOf(['2026-11-17', '2026-11-18', '2026-11-19'], '2026-11-19')).toMatchObject({ current: 3, activeToday: true });
    expect(streakOf(['2026-11-17', '2026-11-18'], '2026-11-19')).toMatchObject({ current: 2, activeToday: false });
  });
  it('perdoa um dia por semana, mas não dois', () => {
    // 2026-11-16 é segunda; faltou a quarta (18)
    expect(streakOf(['2026-11-16', '2026-11-17', '2026-11-19', '2026-11-20'], '2026-11-20').current).toBe(4);
    // faltaram terça e quinta, na mesma semana: a sequência para na segunda falta
    expect(streakOf(['2026-11-16', '2026-11-18', '2026-11-20'], '2026-11-20').current).toBe(2);
    // dois dias seguidos sem estudo quebram
    expect(streakOf(['2026-11-16', '2026-11-19', '2026-11-20'], '2026-11-20').current).toBe(2);
  });
});
