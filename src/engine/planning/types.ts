/** Tipos do planejador. Puro: sem dado importado, tudo chega por parâmetro. */

export type Priority = 'priorizar' | 'manter' | 'fora';

/** Foco do dia de treino. `custom` é o dia montado à mão. */
export type DayFocus =
  | 'full'
  | 'upper'
  | 'lower'
  | 'push'
  | 'pull'
  | 'legs'
  | 'chest_back'
  | 'shoulders_arms'
  | 'torso'
  | 'limbs'
  | 'chest'
  | 'back'
  | 'shoulders'
  | 'arms'
  | 'anterior'
  | 'posterior'
  | 'push_quads'
  | 'pull_hams'
  | 'arms_delts'
  | 'custom';

export const DAY_FOCI: readonly DayFocus[] = [
  'full',
  'upper',
  'lower',
  'push',
  'pull',
  'legs',
  'chest_back',
  'shoulders_arms',
  'torso',
  'limbs',
  'chest',
  'back',
  'shoulders',
  'arms',
  'anterior',
  'posterior',
  'push_quads',
  'pull_hams',
  'arms_delts',
  'custom',
];

/** O que o planejador precisa saber de um exercício da biblioteca. */
export interface CatalogEntry {
  id: string;
  /** isolado = monoarticular; o resto conta como composto. */
  isolated: boolean;
  equipment: readonly string[];
  /** Carrega o alvo alongado. */
  long: boolean;
  targets: readonly { muscle: string; group: string; role: 'alvo' | 'sinergista' }[];
}

/** Técnica de intensidade prescrita para a última série (ou todas, nas parciais). */
export type Technique = 'none' | 'lengthened_partials' | 'myo_reps' | 'drop';
export const TECHNIQUES: readonly Technique[] = ['none', 'lengthened_partials', 'myo_reps', 'drop'];

export interface PlanItem {
  exerciseId: string;
  sets: number;
  reps: readonly [number, number];
  /** Descanso entre séries. */
  restSec?: number;
  /** Repetições na reserva fixas para o exercício; ausente = segue o mesociclo. */
  rir?: number;
  technique?: Technique;
  /** Em superssérie com o item seguinte do dia. */
  superset?: boolean;
}

export interface PlanDay {
  id: string;
  focus: DayFocus;
  /** Só no dia personalizado: os grupos escolhidos. */
  groups?: string[];
  items: PlanItem[];
}
