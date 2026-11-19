import type { Lesson } from '@/course/types';
import type { LessonInfo } from './stats';

/** Reduz uma lição ao que o painel e o certificado precisam (roda no build, no servidor). */
export const toLessonInfo = (l: Lesson): LessonInfo => ({
  slug: l.slug,
  title: l.title,
  chapter: l.chapter,
  minutes: l.minutes,
  challengeSteps: l.steps.flatMap((s, i) => (s.challenge ? [i] : [])),
  quizTotal: l.quiz.length,
  stepsTotal: l.steps.length,
});
