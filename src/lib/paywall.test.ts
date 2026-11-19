import { describe, expect, it } from 'vitest';
import { PREVIEW_STEPS, stepLocked } from './paywall';
import { LESSONS } from '@/course/curriculum';

describe('acesso pago', () => {
  const base = { paywall: true, access: false, chapter: 'dados' as const };
  it('libera os primeiros passos, bloqueia o resto e o quiz', () => {
    expect(stepLocked({ ...base, index: 0 })).toBe(false);
    expect(stepLocked({ ...base, index: PREVIEW_STEPS - 1 })).toBe(false);
    expect(stepLocked({ ...base, index: PREVIEW_STEPS })).toBe(true);
  });
  it('quem comprou, capítulo grátis ou paywall desligado: nada bloqueado', () => {
    expect(stepLocked({ ...base, index: 9, access: true })).toBe(false);
    expect(stepLocked({ ...base, index: 9, chapter: 'fundamentos' })).toBe(false);
    expect(stepLocked({ ...base, index: 9, paywall: false })).toBe(false);
  });
  it('toda lição paga tem mais passos que a prévia (senão a prévia entregaria a lição inteira)', () => {
    for (const l of LESSONS) expect(l.steps.length, l.slug).toBeGreaterThan(PREVIEW_STEPS);
  });
});
