import type { Lesson } from '@/course/types';
import type { LessonInfo } from './stats';

/** Reduz uma lição ao que o painel e o certificado precisam (roda no build, no servidor). */
export const toLessonInfo = (l: Lesson): LessonInfo => ({
  slug: l.slug,
  title: l.title,
  chapter: l.chapter,
  minutes: l.minutes,
  // na versão pública de uma lição paga o desafio vira só a marca lockedChallenge, mas conta igual
  challengeSteps: l.steps.flatMap((s, i) => (s.challenge || s.lockedChallenge ? [i] : [])),
  quizTotal: l.quizCount ?? l.quiz.length,
  stepsTotal: l.steps.length,
});
