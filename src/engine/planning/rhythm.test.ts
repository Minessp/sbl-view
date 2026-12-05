import { describe, expect, it } from 'vitest';
import { nextIndex, preview, restToday, sessionsPerWeek, spreadRhythm, weeklyFrequency, type Rhythm } from './rhythm';

const T = true;
const F = false;
const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

describe('ritmo', () => {
  it('sessões por semana', () => {
    expect(sessionsPerWeek({ kind: 'weekdays', days: [0, 2, 4] })).toBe(3);
    expect(sessionsPerWeek({ kind: 'cycle', pattern: [T, F] })).toBe(3.5);
    expect(sessionsPerWeek({ kind: 'cycle', pattern: [T, T, F] })).toBeCloseTo(4.667, 3);
    expect(sessionsPerWeek({ kind: 'cycle', pattern: [T, T, T, F] })).toBe(5.25);
  });

  it('próximo treino avança por sessão concluída', () => {
    expect([0, 1, 2, 3, 4].map((n) => nextIndex(n, 3))).toEqual([0, 1, 2, 0, 1]);
  });

  it('tira de dias: semana fixa e ciclo', () => {
    expect(preview({ kind: 'weekdays', days: [0, 2, 4] }, ['A', 'B', 'C'], 7)).toEqual(['A', null, 'B', null, 'C', null, null]);
    expect(preview({ kind: 'cycle', pattern: [T, F] }, ['A', 'B'], 6)).toEqual(['A', null, 'B', null, 'A', null]);
    expect(preview({ kind: 'cycle', pattern: [T, T, F] }, ['A', 'B'], 7)).toEqual(['A', 'B', null, 'A', 'B', null, 'A']);
  });

  it('frequência semanal do grupo', () => {
    expect(weeklyFrequency({ kind: 'cycle', pattern: [T, F] }, [T, T])).toBe(3.5);
    expect(weeklyFrequency({ kind: 'weekdays', days: [0, 2, 4] }, [T, F])).toBe(1.5);
  });

  it('descanso de semana fixa (2026-12-07 é segunda)', () => {
    const r: Rhythm = { kind: 'weekdays', days: [0, 2, 4] };
    expect(restToday(r, day(2026, 12, 1), null, day(2026, 12, 7))).toBe(false);
    expect(restToday(r, day(2026, 12, 1), null, day(2026, 12, 8))).toBe(true);
    expect(restToday(r, day(2026, 12, 1), day(2026, 12, 8, 7), day(2026, 12, 8, 21))).toBe(false);
  });

  it('descanso de ciclo conta dias civis desde o início, na virada do dia', () => {
    const r: Rhythm = { kind: 'cycle', pattern: [T, T, F] };
    const start = day(2026, 12, 1, 23);
    expect(restToday(r, start, null, day(2026, 12, 1, 23))).toBe(false);
    expect(restToday(r, start, null, day(2026, 12, 2, 0))).toBe(false);
    expect(restToday(r, start, null, day(2026, 12, 3, 0))).toBe(true);
    expect(restToday(r, start, null, day(2026, 12, 4, 6))).toBe(false);
  });

  it('planos antigos: dias espalhados', () => {
    expect(spreadRhythm(3)).toEqual({ kind: 'weekdays', days: [0, 2, 4] });
    expect(spreadRhythm(9)).toEqual({ kind: 'weekdays', days: [0, 1, 2, 3, 4, 5] });
  });
});
