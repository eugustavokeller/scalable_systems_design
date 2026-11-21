import { modules } from '@lesson-modules';
import { MISSIONS } from '@/course/missions';
import type { Lesson } from '@/course/types';
import { MACHINES } from '@/lib/sim/machines';
import type { Scenario } from '@/lib/sim/types';

/** Rótulos curtos de um cenário (nomes dos nós). */
const ofScenario = (s: Scenario) => s.nodes.map((n) => n.label);

/** Todos os rótulos curtos que passam por `label()` numa lição. */
export function lessonLabels(l: Lesson): string[] {
  return l.steps.flatMap((s) => [
    ...ofScenario(s.scenario),
    ...(s.controls ?? []).flatMap((c) => [c.label, ...(c.type === 'select' ? c.options.map((o) => o.label) : [])]),
    ...(s.challenge?.conditions ?? []).map((c) => c.label),
    ...(s.script ?? []).map((e) => e.label),
  ]);
}

/** Rótulos do curso inteiro, das missões e do catálogo de máquinas (o Laboratório soma os dele). */
export function allLabels(extra: string[] = []): string[] {
  const set = new Set<string>(extra);
  for (const { lesson } of Object.values(modules)) for (const x of lessonLabels(lesson)) set.add(x);
  for (const m of MISSIONS) {
    for (const x of [m.title, m.brief, m.hint, ...ofScenario(m.start), ...ofScenario(m.reference), ...m.conditions.map((c) => c.label), ...(m.script ?? []).map((e) => e.label)]) set.add(x);
  }
  for (const m of MACHINES) set.add(m.label);
  return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}
