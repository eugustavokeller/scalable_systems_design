import { describe, expect, it } from 'vitest';
import { mergeProgress, parseProgress, type Progress } from './progress';
import { courseStats, type LessonInfo } from './stats';
import { LESSONS } from '@/course/curriculum';
import { toLessonInfo } from './lessonInfo';

const P = (x: Partial<Progress> = {}): Progress => ({ v: 1, seen: {}, challenges: {}, quiz: {}, done: {}, ...x });

describe('backup de progresso', () => {
  it('recusa arquivos que não são backup', () => {
    expect(() => parseProgress('não é json')).toThrow(/JSON/);
    expect(() => parseProgress('{"v":2}')).toThrow(/backup/);
    expect(() => parseProgress('[]')).toThrow(/backup/);
  });

  it('descarta valores de tipo errado em vez de confiar no arquivo', () => {
    const p = parseProgress(
      JSON.stringify({ v: 1, seen: { a: 2, b: 'x', c: -1 }, challenges: { 'a:1': true, 'a:2': 'sim' }, quiz: { a: 3 }, done: { a: true, b: 1 }, name: '  Ana  ' }),
    );
    expect(p).toEqual(P({ seen: { a: 2 }, challenges: { 'a:1': true }, quiz: { a: 3 }, done: { a: true }, name: 'Ana', last: undefined, certifiedAt: undefined }));
  });

  it('import soma ao progresso, nunca apaga', () => {
    const here = P({ seen: { a: 4 }, quiz: { a: 2 }, done: { a: true }, challenges: { 'a:1': true } });
    const file = P({ seen: { a: 1, b: 3 }, quiz: { a: 3 }, challenges: { 'b:2': true } });
    expect(mergeProgress(here, file)).toEqual(
      P({ seen: { a: 4, b: 3 }, quiz: { a: 3 }, done: { a: true }, challenges: { 'a:1': true, 'b:2': true } }),
    );
  });

  it('a data do certificado é a mais antiga e precisa ser uma data', () => {
    const a = P({ certifiedAt: '2026-11-20T00:00:00.000Z' });
    const b = P({ certifiedAt: '2026-11-10T00:00:00.000Z' });
    expect(mergeProgress(a, b).certifiedAt).toBe(b.certifiedAt);
    expect(mergeProgress(P(), P()).certifiedAt).toBeUndefined();
    expect(parseProgress('{"v":1,"certifiedAt":"ontem"}').certifiedAt).toBeUndefined();
  });

  it('exportar e importar é ida e volta', () => {
    const p = P({ seen: { a: 1 }, done: { a: true }, name: 'Ana', last: { slug: 'a', step: 1 } });
    expect(parseProgress(JSON.stringify({ ...p, exportedAt: 'x' }))).toEqual(p);
  });
});

describe('estatísticas do curso', () => {
  const L: LessonInfo[] = [
    { slug: 'a', title: 'A', chapter: 'x', minutes: 10, challengeSteps: [2, 4], quizTotal: 3, stepsTotal: 5 },
    { slug: 'b', title: 'B', chapter: 'x', minutes: 5, challengeSteps: [], quizTotal: 2, stepsTotal: 3 },
  ];

  it('conta lições, desafios, quiz e missões', () => {
    const s = courseStats(P({ seen: { a: 4, b: 0 }, done: { a: true }, quiz: { a: 2 }, challenges: { 'a:2': true, 'lab:m1': true } }), L, ['m1', 'm2']);
    expect(s.lessons.map((x) => x.state)).toEqual(['done', 'started']);
    expect([s.done, s.challengesDone, s.challengesTotal, s.missionsDone, s.minutesDone]).toEqual([1, 1, 2, 1, 10]);
    expect(s.quizRate).toBeCloseTo(2 / 3);
    expect(s.complete).toBe(false);
  });

  it('curso completo só com todas as lições concluídas', () => {
    expect(courseStats(P({ done: { a: true, b: true } }), L).complete).toBe(true);
    expect(courseStats(P(), []).complete).toBe(false);
  });

  it('todas as lições reais viram LessonInfo coerente', () => {
    for (const l of LESSONS.map(toLessonInfo)) {
      expect(l.quizTotal).toBeGreaterThan(0);
      expect(l.challengeSteps.every((i) => i < l.stepsTotal)).toBe(true);
    }
  });
});
