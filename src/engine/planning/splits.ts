/**
 * Divisões de treino: uma sequência de focos mais um ritmo. Puro: os grupos de cada foco chegam por parâmetro
 * (vêm do Atlas, na camada de feature) e a lista de divisões vem de `splits.json`.
 */
import { weeklyFrequency, type Rhythm } from './rhythm';
import type { DayFocus } from './types';

export const CUSTOM_SPLIT = 'custom';
export type Level = 'iniciante' | 'intermediario' | 'avancado';
export const LEVELS: readonly Level[] = ['iniciante', 'intermediario', 'avancado'];

export interface SplitDef {
  /** `custom` é reservado: a pessoa monta. */
  id: string;
  family: string;
  sequence: readonly DayFocus[];
  rhythm: Rhythm;
  level: readonly Level[];
}

/** Grupos que mais pesam na frequência exibida: o resto (pescoço, antebraço, abdome) varia de foco para foco. */
export const MAIN_GROUPS: readonly string[] = ['chest', 'lats', 'delts', 'quadriceps', 'hamstrings'];

/** Vezes por semana que o grupo é treinado na divisão (`groupsOf(foco) === null` aceita qualquer grupo). */
export function groupFrequency(s: Pick<SplitDef, 'sequence' | 'rhythm'>, group: string, groupsOf: (f: DayFocus) => readonly string[] | null): number {
  return weeklyFrequency(
    s.rhythm,
    s.sequence.map((f) => groupsOf(f)?.includes(group) ?? true),
  );
}

/** Menor e maior frequência semanal entre os grupos principais que a divisão treina. */
export function frequencyRange(s: Pick<SplitDef, 'sequence' | 'rhythm'>, groupsOf: (f: DayFocus) => readonly string[] | null): [number, number] {
  const f = MAIN_GROUPS.map((g) => groupFrequency(s, g, groupsOf)).filter((n) => n > 0);
  return [Math.min(...f), Math.max(...f)];
}

/** Divisão que um plano antigo (sem ritmo) usava, pelo id antigo e pelo número de dias. */
export function legacySplitId(split: string | undefined, days: number): string {
  if (split === CUSTOM_SPLIT) return CUSTOM_SPLIT;
  if (split === 'full_body') return days <= 2 ? 'full_body_2' : days === 3 ? 'full_body_3' : 'full_body_5';
  if (split === 'upper_lower') return days <= 3 ? 'upper_lower_3' : days === 4 ? 'upper_lower_4' : 'upper_lower_6';
  if (split === 'ppl') return days <= 3 ? 'ppl_3' : 'ppl_6';
  if (split === 'ppl_ul') return 'ppl_ul';
  if (split === 'arnold') return 'arnold_6';
  if (split === 'torso_limbs') return 'torso_limbs_4';
  if (split === 'body_part') return 'body_part_5';
  if (split) return split;
  return days <= 2 ? 'full_body_2' : days === 3 ? 'full_body_3' : days === 4 ? 'upper_lower_4' : days === 6 ? 'upper_lower_6' : CUSTOM_SPLIT;
}
