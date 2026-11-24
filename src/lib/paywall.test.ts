import { describe, expect, it } from 'vitest';
import { FREE_LESSONS, PREVIEW_STEPS, seatPricing, stepLocked } from './paywall';
import { LESSONS } from '@/course/curriculum';

describe('acesso pago', () => {
  const base = { paywall: true, access: false, slug: 'cache' };
  it('libera os primeiros passos, bloqueia o resto e o quiz', () => {
    expect(stepLocked({ ...base, index: 0 })).toBe(false);
    expect(stepLocked({ ...base, index: PREVIEW_STEPS - 1 })).toBe(false);
    expect(stepLocked({ ...base, index: PREVIEW_STEPS })).toBe(true);
  });
  it('quem comprou, lição grátis ou paywall desligado: nada bloqueado', () => {
    expect(stepLocked({ ...base, index: 9, access: true })).toBe(false);
    expect(stepLocked({ ...base, index: 9, slug: 'latencia-e-vazao' })).toBe(false);
    expect(stepLocked({ ...base, index: 9, paywall: false })).toBe(false);
  });
  it('a maior parte do curso é paga: uma lição inteira grátis e a prévia é bem menor que a lição', () => {
    expect(FREE_LESSONS).toHaveLength(1);
    expect(LESSONS.map((l) => l.slug)).toContain(FREE_LESSONS[0]);
    const steps = LESSONS.reduce((n, l) => n + l.steps.length, 0);
    const open = LESSONS.reduce((n, l) => n + (FREE_LESSONS.includes(l.slug) ? l.steps.length : PREVIEW_STEPS), 0);
    expect(open / steps).toBeLessThan(0.25);
  });
  it('toda lição paga tem mais passos que a prévia (senão a prévia entregaria a lição inteira)', () => {
    for (const l of LESSONS) expect(l.steps.length, l.slug).toBeGreaterThan(PREVIEW_STEPS);
  });
});

describe('preço do plano para times', () => {
  it('multiplica o número do rótulo e mantém a moeda', () => {
    expect(seatPricing('US$ 29', 'en').total(10)).toBe('US$ 290');
    expect(seatPricing('R$ 149,90', 'pt').total(5)).toBe('R$ 749,50');
    expect(seatPricing('R$ 1.490', 'pt').total(2)).toBe('R$ 2.980');
    expect(seatPricing('grátis', 'pt').total(3)).toBe('3 × grátis');
  });
});
