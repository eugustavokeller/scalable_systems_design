import type { Progress } from './progress';
import { localDay } from './progress';
import type { LessonInfo } from './stats';

/**
 * Gamificação do progresso. Tudo é DERIVADO do progresso (o que foi visto, resolvido e acertado),
 * nunca somado por evento. Uma função pura do estado é idempotente por construção: rever um passo,
 * refazer o quiz, sincronizar dois aparelhos ou importar um backup não dá ponto duas vezes.
 *
 * Sem ranking público: os dados vêm do navegador do aluno, então um ranking premiaria quem edita o
 * localStorage. Pontos pessoais não têm por que ser trapaceados.
 */
export const XP = {
  /** por passo visto */
  step: 5,
  /** por lição concluída (quiz respondido) */
  lesson: 30,
  /** por pergunta certa (melhor nota) */
  quizRight: 10,
  /** quiz perfeito de primeira */
  firstTryPerfect: 20,
  /** por desafio resolvido numa lição */
  challenge: 25,
  /** por missão do Laboratório */
  mission: 40,
} as const;

/** Níveis com nomes do próprio curso. `min`: XP para chegar. */
export const LEVELS = [
  { min: 0, name: 'Requisição' },
  { min: 100, name: 'Servidor' },
  { min: 300, name: 'Balanceador' },
  { min: 600, name: 'Cache quente' },
  { min: 1000, name: 'Réplica' },
  { min: 1600, name: 'Cluster' },
  { min: 2400, name: 'Multi-região' },
  { min: 3400, name: 'Arquitetura que escala' },
] as const;

export interface Badge {
  id: string;
  title: string;
  description: string;
  earned: boolean;
}

export interface Game {
  xp: number;
  /** XP máximo possível no curso */
  maxXp: number;
  level: { index: number; name: string; min: number; next: { name: string; min: number } | null };
  /** fração do caminho até o próximo nível (0 a 1) */
  toNext: number;
  streak: { current: number; activeToday: boolean; totalDays: number };
  badges: Badge[];
  /** curso concluído com 90% ou mais de acertos no quiz: selo no certificado */
  mastery: boolean;
  breakdown: { steps: number; lessons: number; quiz: number; challenges: number; missions: number };
}

const levelOf = (xp: number) => {
  let i = 0;
  while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].min) i++;
  return i;
};

const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return localDay(new Date(y, m - 1, d + n));
};
/** Segunda-feira da semana do dia (a folga vale uma vez por semana, de segunda a domingo). */
const weekOf = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return localDay(new Date(y, m - 1, d - ((dt.getDay() + 6) % 7)));
};

/**
 * Sequência de dias de estudo. Hoje ainda sem atividade não quebra a sequência (o dia não acabou).
 * Um dia sem estudo por semana é perdoado (folga): ninguém perde 30 dias por um domingo.
 */
export function streakOf(days: string[] = [], today = localDay()) {
  const set = new Set(days);
  const activeToday = set.has(today);
  let current = 0;
  const freeWeeks = new Set<string>();
  let day = activeToday ? today : addDays(today, -1);
  for (let guard = 0; guard < 800; guard++) {
    if (set.has(day)) current++;
    else if (!freeWeeks.has(weekOf(day)) && set.has(addDays(day, -1))) freeWeeks.add(weekOf(day));
    else break;
    day = addDays(day, -1);
  }
  return { current, activeToday, totalDays: set.size };
}

export function computeGame(
  p: Progress,
  lessons: LessonInfo[],
  o: { chapters?: { id: string; title: string }[]; missionIds?: string[]; today?: string } = {},
): Game {
  const missions = o.missionIds ?? [];
  const b = { steps: 0, lessons: 0, quiz: 0, challenges: 0, missions: 0 };
  let maxXp = missions.length * XP.mission;
  let quizRight = 0;
  let quizTotal = 0;
  let perfectAny = false;
  let firstTryAny = false;
  let challengeAny = false;

  for (const l of lessons) {
    maxXp += l.stepsTotal * XP.step + XP.lesson + l.quizTotal * XP.quizRight + (l.quizTotal ? XP.firstTryPerfect : 0) + l.challengeSteps.length * XP.challenge;
    const seen = p.seen[l.slug];
    if (seen !== undefined) b.steps += Math.min(seen + 1, l.stepsTotal) * XP.step;
    if (p.done[l.slug]) b.lessons += XP.lesson;
    const best = Math.min(p.quiz[l.slug] ?? 0, l.quizTotal);
    b.quiz += best * XP.quizRight;
    if (p.quiz[l.slug] !== undefined) {
      quizRight += best;
      quizTotal += l.quizTotal;
    }
    if (l.quizTotal && best === l.quizTotal) perfectAny = true;
    if (l.quizTotal && p.quizFirst?.[l.slug] === l.quizTotal) {
      b.quiz += XP.firstTryPerfect;
      firstTryAny = true;
    }
    const ch = l.challengeSteps.filter((i) => p.challenges[`${l.slug}:${i}`]).length;
    b.challenges += ch * XP.challenge;
    if (ch) challengeAny = true;
  }
  const missionsDone = missions.filter((id) => p.challenges[`lab:${id}`]).length;
  b.missions = missionsDone * XP.mission;

  const xp = b.steps + b.lessons + b.quiz + b.challenges + b.missions;
  const li = levelOf(xp);
  const next = LEVELS[li + 1] ?? null;
  const streak = streakOf(p.days, o.today);
  const allDone = lessons.length > 0 && lessons.every((l) => p.done[l.slug]);
  const mastery = allDone && quizTotal > 0 && quizRight / quizTotal >= 0.9;

  const chapterBadges: Badge[] = (o.chapters ?? []).flatMap((c) => {
    const ls = lessons.filter((l) => l.chapter === c.id);
    if (!ls.length) return [];
    return [{ id: `capitulo:${c.id}`, title: c.title, description: `Concluiu as ${ls.length} lições do capítulo.`, earned: ls.every((l) => p.done[l.slug]) }];
  });

  const badges: Badge[] = [
    { id: 'primeiro-passo', title: 'Primeiro passo', description: 'Abriu a primeira lição.', earned: Object.keys(p.seen).length > 0 },
    { id: 'primeiro-desafio', title: 'Mão na massa', description: 'Resolveu um desafio numa simulação.', earned: challengeAny },
    { id: 'quiz-perfeito', title: 'Gabarito', description: 'Acertou todas as perguntas de um quiz.', earned: perfectAny },
    { id: 'primeira-tentativa', title: 'De primeira', description: 'Gabaritou um quiz na primeira tentativa.', earned: firstTryAny },
    { id: 'sequencia-7', title: 'Uma semana seguida', description: 'Estudou 7 dias seguidos (com uma folga por semana).', earned: streak.current >= 7 },
    { id: 'sequencia-30', title: 'Um mês seguido', description: 'Estudou 30 dias seguidos (com uma folga por semana).', earned: streak.current >= 30 },
    ...chapterBadges,
    {
      id: 'laboratorio',
      title: 'Engenharia de plantão',
      description: 'Cumpriu todas as missões do Laboratório.',
      earned: missions.length > 0 && missionsDone === missions.length,
    },
    { id: 'curso-completo', title: 'Curso completo', description: 'Concluiu todas as lições.', earned: allDone },
    { id: 'dominio', title: 'Domínio', description: 'Concluiu o curso com 90% ou mais de acertos nos quizzes.', earned: mastery },
  ];

  return {
    xp,
    maxXp,
    level: { index: li, name: LEVELS[li].name, min: LEVELS[li].min, next: next && { name: next.name, min: next.min } },
    toNext: next ? (xp - LEVELS[li].min) / (next.min - LEVELS[li].min) : 1,
    streak,
    badges,
    mastery,
    breakdown: b,
  };
}

/** O que mudou entre dois estados: XP ganho, nível novo e conquistas novas (para o fim da lição). */
export function gameDelta(before: Game, after: Game) {
  const had = new Set(before.badges.filter((x) => x.earned).map((x) => x.id));
  return {
    xp: after.xp - before.xp,
    levelUp: after.level.index > before.level.index ? after.level.name : null,
    badges: after.badges.filter((x) => x.earned && !had.has(x.id)),
  };
}
