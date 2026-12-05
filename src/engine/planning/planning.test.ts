import { describe, expect, it } from 'vitest';
import type { CatalogEntry } from './types';
import { classify, currentWeek, mesocycle, nextDay, planVolume, scaleSets } from './volume';

const ex = (id: string, isolated: boolean, equipment: string[], targets: [string, string, 'alvo' | 'sinergista'][], long = false): CatalogEntry => ({
  id,
  isolated,
  equipment,
  long,
  targets: targets.map(([muscle, group, role]) => ({ muscle, group, role })),
});

const catalog: CatalogEntry[] = [
  ex('squat', false, ['barra', 'rack'], [['vl', 'quads', 'alvo'], ['gm', 'glutes', 'alvo'], ['es', 'back', 'sinergista']], true),
  ex('leg_ext', true, ['maquina'], [['vl', 'quads', 'alvo'], ['rf', 'quads', 'alvo']]),
  ex('rdl', false, ['barra'], [['bf', 'hams', 'alvo'], ['gm', 'glutes', 'alvo']], true),
  ex('curl', true, ['maquina'], [['bf', 'hams', 'alvo']], true),
  ex('bench', false, ['barra', 'banco'], [['pm', 'chest', 'alvo'], ['tri', 'arms', 'sinergista']]),
  ex('fly', true, ['maquina'], [['pm', 'chest', 'alvo']], true),
  ex('row', false, ['polia'], [['ld', 'lats', 'alvo']]),
  ex('pushdown', true, ['polia'], [['tri', 'arms', 'alvo']]),
];
const byId = (id: string) => catalog.find((e) => e.id === id);

describe('volume do plano', () => {
  it('sinergista conta como indireta, nunca como direta', () => {
    const v = planVolume([{ id: 'A', focus: 'full', items: [{ exerciseId: 'bench', sets: 3, reps: [6, 10] }] }], byId);
    expect(v.byMuscle.get('pm')).toEqual({ direct: 3, indirect: 0 });
    expect(v.byMuscle.get('tri')).toEqual({ direct: 0, indirect: 3 });
    expect(v.byGroup.get('arms')).toEqual({ direct: 0, indirect: 3 });
  });

  it('séries por grupo contam 1 por grupo, não por músculo', () => {
    const v = planVolume([{ id: 'A', focus: 'full', items: [{ exerciseId: 'leg_ext', sets: 3, reps: [8, 15] }] }], byId);
    expect(v.byGroup.get('quads')?.direct).toBe(3);
  });
});

describe('mesociclo', () => {
  const meso = { rirStart: 3, rirEnd: 1, deloadSetsFactor: 0.5, deloadRir: 4 };
  it('RIR cai e a última semana é descarga', () => {
    const w = mesocycle(meso, 5, true);
    expect(w.map((x) => x.rir)).toEqual([3, 2, 2, 1, 4]);
    expect(w.map((x) => x.deload)).toEqual([false, false, false, false, true]);
    expect(w[4]?.setsFactor).toBe(0.5);
  });
  it('sem descarga, todas as semanas são de trabalho', () => {
    expect(mesocycle(meso, 4, false).every((x) => !x.deload && x.setsFactor === 1)).toBe(true);
  });
  it('descarga nunca zera exercício', () => {
    expect(scaleSets(1, 0.5)).toBe(1);
    expect(scaleSets(4, 0.5)).toBe(2);
    expect(scaleSets(3, 1)).toBe(3);
  });
  it('semana corrente por segunda-feira', () => {
    const DAY = 864e5;
    const ws = (t: number) => Math.floor(t / (7 * DAY)) * 7 * DAY;
    expect(currentWeek(0, 3 * DAY, ws)).toBe(1);
    expect(currentWeek(0, 7 * DAY, ws)).toBe(2);
    expect(currentWeek(0, 30 * DAY, ws)).toBe(5);
  });
  it('próximo dia é cíclico', () => {
    expect(nextDay(['A', 'B', 'C'], undefined)).toBe('A');
    expect(nextDay(['A', 'B', 'C'], 'C')).toBe('A');
    expect(nextDay(['A', 'B', 'C'], 'A')).toBe('B');
    expect(nextDay(['A', 'B'], 'Z')).toBe('A');
  });
  it('classifica volume na faixa', () => {
    expect(classify(4, [10, 20])).toBe('abaixo');
    expect(classify(10, [10, 20])).toBe('dentro');
    expect(classify(21, [10, 20])).toBe('acima');
  });
});
