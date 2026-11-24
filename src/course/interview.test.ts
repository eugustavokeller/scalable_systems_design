import { describe, expect, it } from 'vitest';
import { ORDER } from './curriculum';
import { MISSIONS, getMission } from './missions';
import { INTERVIEW_DAYS } from './interview';
import { PUBLIC_MISSIONS, missionForLesson } from './practice';

describe('trilha de entrevista e prática', () => {
  it('14 dias com todas as lições, cada uma uma vez só', () => {
    expect(INTERVIEW_DAYS.map((d) => d.day)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
    const all = INTERVIEW_DAYS.flatMap((d) => d.lessons);
    expect(all.length).toBe(new Set(all).size);
    expect(new Set(all)).toEqual(new Set(ORDER));
  });
  it('todas as missões aparecem e existem', () => {
    const ids = INTERVIEW_DAYS.flatMap((d) => d.missions);
    for (const id of ids) expect(getMission(id), id).toBeTruthy();
    expect(new Set(ids)).toEqual(new Set(MISSIONS.map((m) => m.id)));
  });
  it('toda lição tem uma missão para praticar; as públicas são de nível iniciante', () => {
    for (const slug of ORDER) expect(getMission(missionForLesson(slug) ?? ''), slug).toBeTruthy();
    for (const id of PUBLIC_MISSIONS) expect(getMission(id)?.level).toBe('iniciante');
  });
});
