import { describe, expect, it } from 'vitest';
import { CHALLENGE_TITLES, parseResultPath, resultPage, weekKey } from './challenges.ts';
import { MISSIONS } from '../src/course/missions';
import { WEEKLY_ROTATION, weekKey as siteWeekKey, weeklyMission } from '../src/course/practice';
import { label } from '../src/i18n/labels';

describe('desafio da semana na API', () => {
  it('títulos e rodízio iguais aos do site', () => {
    expect(Object.keys(CHALLENGE_TITLES)).toEqual(WEEKLY_ROTATION);
    expect(new Set(WEEKLY_ROTATION)).toEqual(new Set(MISSIONS.map((m) => m.id)));
    for (const m of MISSIONS) expect(CHALLENGE_TITLES[m.id]).toEqual({ pt: m.title, en: label(m.title, 'en') });
  });

  it('semana ISO igual à do site, inclusive na virada do ano', () => {
    for (const d of ['2026-11-23', '2026-11-29', '2026-12-31', '2027-01-01', '2027-01-04', '2020-12-31', '2021-01-03']) {
      expect(weekKey(new Date(`${d}T12:00:00Z`))).toBe(siteWeekKey(new Date(`${d}T12:00:00Z`)));
    }
    expect(weekKey(new Date('2026-11-24T12:00:00Z'))).toBe('2026-W48');
    expect(weekKey(new Date('2027-01-01T12:00:00Z'))).toBe('2026-W53');
  });

  it('rodízio troca na segunda e volta ao início depois de 10 semanas', () => {
    expect(weeklyMission(new Date('2026-11-23T00:00:00Z')).mission).toBe(WEEKLY_ROTATION[0]);
    expect(weeklyMission(new Date('2026-11-29T23:59:00Z')).mission).toBe(WEEKLY_ROTATION[0]);
    expect(weeklyMission(new Date('2026-11-30T00:00:00Z')).mission).toBe(WEEKLY_ROTATION[1]);
    expect(weeklyMission(new Date('2027-02-01T00:00:00Z')).mission).toBe(WEEKLY_ROTATION[0]);
  });

  it('só aceita caminhos de resultado bem formados e escapa o HTML', () => {
    expect(parseResultPath('/r/2026-W48/mil-rps/840')).toEqual({ lang: 'pt', week: '2026-W48', mission: 'mil-rps', cost: 840 });
    expect(parseResultPath('/en/r/2026-W48/mil-rps/840')?.lang).toBe('en');
    for (const p of ['/r/2026-W48/nao-existe/840', '/r/2026-W60/mil-rps/840', '/r/2026-W48/mil-rps/0', '/r/2026-W48/mil-rps/1234567', '/r/x']) {
      expect(parseResultPath(p)).toBeNull();
    }
    const html = resultPage({ lang: 'pt', week: '2026-W48', mission: 'mil-rps', cost: 840, baseUrl: 'https://site.test', current: true });
    expect(html).toContain('<meta property="og:title" content="Resolvi o desafio da semana com US$ 840">');
    expect(html).toContain('content="https://site.test/og/desafio-mil-rps.jpg"');
    expect(html).toContain('href="/desafio?m=mil-rps&amp;de=840"');
    expect(html).not.toContain('<script');
  });
});
