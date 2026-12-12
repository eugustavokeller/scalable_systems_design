import { describe, expect, it } from 'vitest';
import { FREE_LESSONS, PREVIEW_STEPS, stepLocked } from './paywall';
import { LESSONS } from '@/course/curriculum';

describe('cadastro para ver a lição inteira (ADR 0020)', () => {
  const base = { paywall: true, access: false, slug: 'cache' };
  it('libera os primeiros passos, bloqueia o resto e o quiz', () => {
    expect(stepLocked({ ...base, index: 0 })).toBe(false);
    expect(stepLocked({ ...base, index: PREVIEW_STEPS - 1 })).toBe(false);
    expect(stepLocked({ ...base, index: PREVIEW_STEPS })).toBe(true);
  });
  it('conta com perfil, lição de abertura ou cadastro desligado: nada bloqueado', () => {
    expect(stepLocked({ ...base, index: 9, access: true })).toBe(false);
    expect(stepLocked({ ...base, index: 9, slug: 'latencia-e-vazao' })).toBe(false);
    expect(stepLocked({ ...base, index: 9, paywall: false })).toBe(false);
  });
  it('sem conta só se vê uma lição inteira e uma prévia bem menor que cada lição', () => {
    expect(FREE_LESSONS).toHaveLength(1);
    expect(LESSONS.map((l) => l.slug)).toContain(FREE_LESSONS[0]);
    const steps = LESSONS.reduce((n, l) => n + l.steps.length, 0);
    const open = LESSONS.reduce((n, l) => n + (FREE_LESSONS.includes(l.slug) ? l.steps.length : PREVIEW_STEPS), 0);
    expect(open / steps).toBeLessThan(0.4);
  });
  it('toda lição tem mais passos que a prévia (senão a prévia entregaria a lição inteira)', () => {
    for (const l of LESSONS) expect(l.steps.length, l.slug).toBeGreaterThan(PREVIEW_STEPS);
  });
});
