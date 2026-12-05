import { describe, expect, it } from 'vitest';
import { PlanningFile, SplitsFile, TemplatesFile } from '@/data/schema/planning';
import { must } from '@/engine/math/arr';
import { MAIN_GROUPS } from '@/engine/planning/splits';
import { DAY_FOCI } from '@/engine/planning/types';
import { sessionsPerWeek } from '@/engine/planning/rhythm';
import planningJson from '@/data/planning.json';
import referencesJson from '@/data/references.json';
import splitsJson from '@/data/splits.json';
import templatesJson from '@/data/plan-templates.json';
import { FOCUS_GROUPS, frequencyOf, groupsOfExercise, planning, rangeOfSplit, splits, templateDays, volumeOf } from './model';

const byId = new Map(splits.map((s) => [s.id, s]));
const APPENDIX_B = [
  'full_body_2', 'full_body_3', 'fbeod', 'full_body_5', 'upper_lower_3', 'upper_lower_4', 'upper_lower_rest', 'upper_lower_6', 'ppl_3', 'ppl_rest', 'ppl_6',
  'ppl_ul', 'arnold_6', 'ppl_arnold', 'torso_limbs_4', 'anterior_posterior_4', 'push_pull_4', 'lower_priority_5', 'body_part_5',
];

describe('divisões (splits.json)', () => {
  it('seguem o schema e são as 19 do Apêndice B', () => {
    expect(() => SplitsFile.parse(splitsJson)).not.toThrow();
    expect(splits.map((s) => s.id)).toEqual(APPENDIX_B);
    expect(() => PlanningFile.parse(planningJson)).not.toThrow();
  });

  it('fontes existem e foco novo está em DAY_FOCI', () => {
    const refs = new Set((referencesJson as { id: string }[]).map((r) => r.id));
    for (const s of splits) {
      for (const src of s.evidence.source) expect(refs.has(src.refId), `${s.id} ${src.refId}`).toBe(true);
      for (const f of s.sequence) expect(DAY_FOCI).toContain(f);
    }
  });

  it('a frequência escrita bate com a calculada pela sequência e pelo ritmo', () => {
    for (const s of splits) {
      const [lo, hi] = rangeOfSplit(s);
      expect(s.frequency.min, `${s.id} min`).toBeCloseTo(lo, 1);
      expect(s.frequency.max, `${s.id} max`).toBeCloseTo(hi, 1);
    }
    const f = (id: string, g: string) => frequencyOf(must(byId, id), g);
    expect(sessionsPerWeek(must(byId, 'fbeod').rhythm)).toBe(3.5);
    expect(f('upper_lower_rest', 'chest')).toBeCloseTo(2.33, 2);
    expect(f('lower_priority_5', 'quadriceps')).toBe(3);
    expect(f('lower_priority_5', 'chest')).toBe(2);
    expect(f('ppl_rest', 'lats')).toBe(1.75);
  });

  it('todo grupo principal é treinado em toda divisão', () => {
    for (const s of splits) for (const g of MAIN_GROUPS) expect(frequencyOf(s, g), `${s.id} ${g}`).toBeGreaterThan(0);
  });
});

describe('modelos (plan-templates.json)', () => {
  it('seguem o schema e cobrem toda divisão com a sequência dela', () => {
    expect(() => TemplatesFile.parse(templatesJson)).not.toThrow();
    for (const s of splits) expect(Object.keys(templatesJson)).toContain(s.id);
  });

  it('volume por grupo grande entre "manter" e o teto de "priorizar"; dia sem estourar o teto por grupo', () => {
    const lo = planning.volume.manter.value[0];
    const hi = planning.volume.priorizar.value[1];
    for (const s of splits) {
      const days = templateDays(s.id, []);
      const week = volumeOf(days).byGroup;
      const share = sessionsPerWeek(s.rhythm) / s.sequence.length;
      for (const g of MAIN_GROUPS) {
        const n = (week.get(g)?.direct ?? 0) * share;
        expect(n, `${s.id} ${g}`).toBeGreaterThanOrEqual(lo);
        expect(n, `${s.id} ${g}`).toBeLessThanOrEqual(hi);
      }
      for (const d of days) for (const [g, v] of volumeOf([d]).byGroup) expect(v.direct, `${s.id} ${d.id} ${g}`).toBeLessThanOrEqual(planning.maxSetsPerSession.value);
    }
  });

  it('o alvo principal de cada exercício do modelo cabe no foco do dia', () => {
    for (const s of splits) {
      for (const d of templateDays(s.id, [])) {
        const allowed = FOCUS_GROUPS[d.focus];
        if (!allowed) continue;
        for (const it of d.items) expect(allowed, `${s.id} ${d.id} ${it.exerciseId}`).toContain(groupsOfExercise(it.exerciseId)[0]);
      }
    }
  });
});
