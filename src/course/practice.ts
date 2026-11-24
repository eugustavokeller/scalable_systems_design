import { INTERVIEW_DAYS } from './interview';

/**
 * Onde as missões do Laboratório aparecem fora do Laboratório (ADR 0018): as públicas da landing,
 * o desafio da semana e a missão de cada lição.
 */

/** Missões iniciantes jogáveis na landing, sem conta. */
export const PUBLIC_MISSIONS = ['mil-rps', 'banco-no-limite', 'maquina-certa'];

/**
 * Lições cuja missão não é a principal do dia da trilha de entrevista (o dia 11 tem duas).
 * As outras usam a primeira missão do dia em que a lição está.
 */
const LESSON_OVERRIDES: Record<string, string> = {
  'circuit-breaker': 'frete-travado',
  bulkhead: 'frete-travado',
  'load-shedding': 'cliente-abusivo',
  'rate-limiting': 'cliente-abusivo',
  'escala-vertical-horizontal': 'maquina-certa',
  replicacao: 'banco-no-limite',
  autoscaling: 'pico-no-orcamento',
};

/** Missão para praticar no fim da lição. */
export function missionForLesson(slug: string): string | null {
  if (LESSON_OVERRIDES[slug]) return LESSON_OVERRIDES[slug];
  return INTERVIEW_DAYS.find((d) => d.lessons.includes(slug))?.missions[0] ?? null;
}

/**
 * Desafio da semana: uma missão por semana ISO (UTC, igual para todo mundo), em rodízio.
 * A meta extra é cumprir gastando o mínimo: o resultado é o custo mensal da arquitetura.
 * A ordem fica também em server/challenges.ts (a API não importa src/); um teste confere.
 */
export const WEEKLY_ROTATION = [
  'pico-no-orcamento',
  'mil-rps',
  'banco-no-limite',
  'black-friday',
  'maquina-certa',
  'frete-travado',
  'trabalho-pesado',
  'cliente-abusivo',
  'sobreviva-a-queda',
  'tempestade-de-retries',
];

/** Semana ISO 8601 em UTC: "2026-W48". */
export function weekKey(d = new Date()): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Segunda-feira 00:00 UTC da semana de `d`. */
const mondayOf = (d: Date) => {
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return t - ((new Date(t).getUTCDay() + 6) % 7) * 86400_000;
};
/** Primeira semana do rodízio (segunda, 23/11/2026). */
const ROTATION_START = Date.UTC(2026, 10, 23);

export function weeklyMission(d = new Date()): { week: string; mission: string; endsAt: number } {
  const monday = mondayOf(d);
  const n = Math.round((monday - ROTATION_START) / (7 * 86400_000));
  const i = ((n % WEEKLY_ROTATION.length) + WEEKLY_ROTATION.length) % WEEKLY_ROTATION.length;
  return { week: weekKey(d), mission: WEEKLY_ROTATION[i], endsAt: monday + 7 * 86400_000 };
}
