import type { Progress } from './progress';

/** O mínimo de cada lição que o painel e o certificado precisam (dados serializáveis para a ilha). */
export interface LessonInfo {
  slug: string;
  title: string;
  chapter: string;
  minutes: number;
  /** índices (0-based) dos passos que têm desafio */
  challengeSteps: number[];
  quizTotal: number;
  stepsTotal: number;
}

export type LessonState = 'new' | 'started' | 'done';

export interface LessonStats {
  slug: string;
  state: LessonState;
  challengesDone: number;
  challengesTotal: number;
  quiz: number | null;
  quizTotal: number;
}

export interface CourseStats {
  lessons: LessonStats[];
  done: number;
  total: number;
  challengesDone: number;
  challengesTotal: number;
  /** soma das notas / soma das perguntas, só das lições com quiz feito */
  quizRate: number | null;
  missionsDone: number;
  minutesDone: number;
  complete: boolean;
}

export function lessonStats(p: Progress, l: LessonInfo): LessonStats {
  const challengesDone = l.challengeSteps.filter((i) => p.challenges[`${l.slug}:${i}`]).length;
  const state: LessonState = p.done[l.slug] ? 'done' : p.seen[l.slug] !== undefined ? 'started' : 'new';
  const q = p.quiz[l.slug];
  return {
    slug: l.slug,
    state,
    challengesDone,
    challengesTotal: l.challengeSteps.length,
    quiz: q === undefined ? null : Math.min(q, l.quizTotal),
    quizTotal: l.quizTotal,
  };
}

export function courseStats(p: Progress, lessons: LessonInfo[], missionIds: string[] = []): CourseStats {
  const ls = lessons.map((l) => lessonStats(p, l));
  const sum = (f: (x: LessonStats) => number) => ls.reduce((s, x) => s + f(x), 0);
  const quizzed = ls.filter((x) => x.quiz !== null);
  const qTotal = quizzed.reduce((s, x) => s + x.quizTotal, 0);
  const done = ls.filter((x) => x.state === 'done').length;
  return {
    lessons: ls,
    done,
    total: lessons.length,
    challengesDone: sum((x) => x.challengesDone),
    challengesTotal: sum((x) => x.challengesTotal),
    quizRate: qTotal ? quizzed.reduce((s, x) => s + (x.quiz ?? 0), 0) / qTotal : null,
    missionsDone: missionIds.filter((id) => p.challenges[`lab:${id}`]).length,
    minutesDone: lessons.reduce((s, l, i) => s + (ls[i].state === 'done' ? l.minutes : 0), 0),
    complete: lessons.length > 0 && done === lessons.length,
  };
}
