/**
 * Ponte entre o banco (biblioteca, planning.json) e o motor do planejador.
 * Sem three.js, sem Zod: os JSON são validados em teste.
 */
import planningJson from '@/data/planning.json';
import type { MuscleGroup } from '@/data/schema/muscle';
import type { PlanningFile } from '@/data/schema/planning';
import { frequencyRange, groupFrequency, type SplitDef } from '@/engine/planning/splits';
import { hasEquipment, substitutes } from '@/engine/planning/substitute';
import type { CatalogEntry, DayFocus, Priority } from '@/engine/planning/types';
import { mesocycle, planVolume, targetGroups, type PlanVolume } from '@/engine/planning/volume';
import splitsJson from '@/data/splits.json';
import templatesJson from '@/data/plan-templates.json';
import type { TemplatesFile } from '@/data/schema/planning';
import type { Evidence } from '@/data/schema/evidence';
import { weekStart } from '@/engine/training/progress';
import { library, muscleById, REGIONS } from '@/features/library/catalog';
import type { Plan, PlanDayEntry, PlanItemEntry, PlanPriority, Unit } from '@/storage/types';

export const planning = planningJson as unknown as PlanningFile;

const catalogList: CatalogEntry[] = library.map((e) => ({
  id: e.id,
  isolated: e.pattern === 'isolado',
  equipment: e.equipment,
  long: e.length.emphasis === 'alongado',
  targets: e.targets.flatMap((t) => {
    const m = muscleById(t.muscle);
    return m ? [{ muscle: m.id, group: m.group, role: t.role }] : [];
  }),
}));
const catalogIndex = new Map(catalogList.map((e) => [e.id, e]));
export const catalogEntry = (id: string): CatalogEntry | undefined => catalogIndex.get(id);
export const groupsOfExercise = (id: string): string[] => {
  const e = catalogIndex.get(id);
  return e ? targetGroups(e) : [];
};

const LOWER: ReadonlySet<string> = new Set(REGIONS.filter((r) => r.id === 'hip' || r.id === 'leg').flatMap((r) => r.groups));
const UPPER: ReadonlySet<string> = new Set(REGIONS.find((r) => r.id === 'upper')?.groups ?? []);

/** Grupos que algum exercício da biblioteca tem como alvo, na ordem do Atlas. */
export const plannableGroups: MuscleGroup[] = REGIONS.flatMap((r) => r.groups).filter((g) => catalogList.some((e) => targetGroups(e).includes(g)));

export const rangeFor = (p: Priority): readonly [number, number] | null => (p === 'fora' ? null : planning.volume[p].value);

export const volumeOf = (days: readonly PlanDayEntry[], setsFactor = 1): PlanVolume => planVolume(days, catalogEntry, setsFactor);

export const weeksOf = (p: Pick<Plan, 'weeks' | 'deload'>) => mesocycle(planning.mesocycle.value, p.weeks, p.deload);

export { weekStart };

// ---- Divisões, prescrição, substituição ----

const TRUNK: readonly string[] = REGIONS.find((r) => r.id === 'trunk')?.groups ?? [];
const UPPER_G = [...UPPER];
const LOWER_G = [...LOWER];

/** Grupos que cada foco aceita. Tronco (abdome, eretores, pescoço) entra onde faz sentido mecânico. */
export const FOCUS_GROUPS: Readonly<Record<DayFocus, readonly string[] | null>> = {
  full: null,
  upper: [...UPPER_G, ...TRUNK],
  lower: [...LOWER_G, ...TRUNK],
  push: ['chest', 'delts', 'elbow_extensors', 'abdominals'],
  pull: ['lats', 'traps', 'scapular', 'rotator_cuff', 'elbow_flexors', 'forearm', 'spinal_erectors', 'neck'],
  legs: [...LOWER_G, 'abdominals', 'spinal_erectors'],
  chest_back: ['chest', 'lats', 'traps', 'scapular', 'spinal_erectors', 'abdominals'],
  shoulders_arms: ['delts', 'rotator_cuff', 'elbow_flexors', 'elbow_extensors', 'forearm', 'neck', 'abdominals'],
  torso: ['chest', 'lats', 'traps', 'scapular', 'delts', 'rotator_cuff', ...TRUNK],
  limbs: ['elbow_flexors', 'elbow_extensors', 'forearm', ...LOWER_G],
  chest: ['chest', 'abdominals'],
  back: ['lats', 'traps', 'scapular', 'spinal_erectors', 'rotator_cuff'],
  shoulders: ['delts', 'traps', 'rotator_cuff', 'neck', 'abdominals'],
  arms: ['elbow_flexors', 'elbow_extensors', 'forearm'],
  anterior: ['chest', 'delts', 'quadriceps', 'hip_flexors', 'elbow_flexors', 'abdominals'],
  posterior: ['lats', 'traps', 'scapular', 'rotator_cuff', 'spinal_erectors', 'gluteals', 'hamstrings', 'adductors', 'elbow_extensors', 'triceps_surae', 'shin', 'forearm'],
  push_quads: ['chest', 'delts', 'elbow_extensors', 'abdominals', 'quadriceps', 'hip_flexors', 'adductors'],
  pull_hams: ['lats', 'traps', 'scapular', 'rotator_cuff', 'elbow_flexors', 'forearm', 'spinal_erectors', 'neck', 'hamstrings', 'gluteals', 'adductors', 'triceps_surae', 'shin'],
  arms_delts: ['delts', 'rotator_cuff', 'elbow_flexors', 'elbow_extensors', 'forearm', 'neck'],
  custom: [],
};

export const groupsOfFocus = (f: DayFocus): readonly string[] | null => FOCUS_GROUPS[f];

export interface SplitEntry extends SplitDef {
  frequency: { min: number; max: number };
  text: { name: string; what: string; who: string; why: string; pros: string; limits: string };
  evidence: Evidence;
}
export const splits = splitsJson as unknown as readonly SplitEntry[];
export const splitById = (id: string): SplitEntry | undefined => splits.find((x) => x.id === id);
const templates = templatesJson as unknown as TemplatesFile;

/** Frequência de cada grupo (vezes por semana) para uma sequência e um ritmo. */
export const frequencyOf = (s: Pick<SplitDef, 'sequence' | 'rhythm'>, group: string): number => groupFrequency(s, group, groupsOfFocus);
export const rangeOfSplit = (s: Pick<SplitDef, 'sequence' | 'rhythm'>): [number, number] => frequencyRange(s, groupsOfFocus);

/** Dias do plano nascem com letras A, B, C… na ordem da sequência. */
const DAY_IDS = 'ABCDEFG';
export const dayId = (i: number): string => DAY_IDS[i] ?? String(i + 1);

/** Dias vazios de uma sequência (montar do zero). */
export const emptyDays = (sequence: readonly DayFocus[]): PlanDayEntry[] => sequence.map((focus, i) => ({ id: dayId(i), focus, items: [] }));

/**
 * Dias do modelo da divisão. Exercício que o equipamento não permite vira o primeiro substituto
 * (mesmo alvo, equipamento do perfil); sem substituto, sai do dia.
 */
export function templateDays(splitId: string, equipment: readonly string[]): PlanDayEntry[] {
  return (templates[splitId] ?? []).map((d, i) => {
    const today = new Set<string>(d.items.map((x) => x.exerciseId));
    const items: PlanItemEntry[] = [];
    for (const it of d.items) {
      let id = it.exerciseId;
      const cat = catalogIndex.get(id);
      if (equipment.length > 0 && cat && !hasEquipment(cat, equipment)) {
        const sub = substitutes(id, catalogList, equipment, [...today, ...items.map((x) => x.exerciseId)])[0];
        if (!sub) continue;
        id = sub.id;
      }
      items.push({ exerciseId: id, sets: it.sets, reps: [it.reps[0], it.reps[1]], restSec: it.restSec });
    }
    return { id: dayId(i), focus: d.focus as DayFocus, items };
  });
}

/** Prioridade e meta de cada grupo lidas do volume que o plano já tem (a tabela de volume continua valendo). */
export function goalsFromDays(days: readonly PlanDayEntry[]): { priorities: Record<string, PlanPriority>; targets: Record<string, number> } {
  const v = volumeOf(days).byGroup;
  const priorities: Record<string, PlanPriority> = {};
  const targets: Record<string, number> = {};
  for (const g of plannableGroups) {
    const n = v.get(g)?.direct ?? 0;
    priorities[g] = n >= planning.volume.priorizar.value[0] ? 'priorizar' : n > 0 ? 'manter' : 'fora';
    targets[g] = n;
  }
  return { priorities, targets };
}

/** Prescrição nova para um exercício posto à mão. */
export function defaultItem(exerciseId: string): PlanItemEntry {
  const iso = catalogIndex.get(exerciseId)?.isolated ?? false;
  const reps = iso ? planning.reps.value.isolado : planning.reps.value.composto;
  return { exerciseId, sets: 3, reps: [reps[0], reps[1]], restSec: iso ? planning.rest.value.isolado : planning.rest.value.composto };
}

export const restOf = (it: PlanItemEntry): number =>
  it.restSec ?? ((catalogIndex.get(it.exerciseId)?.isolated ?? false) ? planning.rest.value.isolado : planning.rest.value.composto);

export const substitutesFor = (id: string, equipment: readonly string[], exclude: readonly string[] = []) =>
  substitutes(id, catalogList, equipment, exclude).map((x) => x.id);

export const isIsolated = (id: string): boolean => catalogIndex.get(id)?.isolated ?? false;

/** Equipamento que define o salto de carga do exercício. */
export function incrementKind(exerciseId: string): keyof PlanningFile['progression']['value']['increment']['kg'] {
  const eq = catalogIndex.get(exerciseId)?.equipment ?? [];
  if (eq.includes('barra')) return 'barra';
  if (eq.includes('halteres')) return 'halteres';
  if (eq.includes('maquina')) return 'maquina';
  if (eq.includes('polia')) return 'polia';
  return eq.some((q) => q === 'peso_corporal' || q === 'barra_fixa' || q === 'paralelas') ? 'peso_corporal' : 'maquina';
}

export const incrementFor = (exerciseId: string, unit: Unit): number => planning.progression.value.increment[unit][incrementKind(exerciseId)];
export const usesBarbell = (exerciseId: string): boolean => (catalogIndex.get(exerciseId)?.equipment ?? []).includes('barra');

/** Perfis de equipamento prontos. Os salvos pela pessoa ficam no banco (`profiles`). */
export const EQUIPMENT_ALL = [
  'barra', 'halteres', 'maquina', 'polia', 'banco', 'rack', 'peso_corporal',
  'smith', 'landmine', 'barra_hexagonal', 'barra_fixa', 'paralelas', 'tornozeleira', 'caneleira', 'elastico', 'anilha', 'roda_abdominal',
] as const;
export const BUILTIN_PROFILES: readonly { id: 'gym' | 'machines' | 'home' | 'bodyweight' | 'calisthenics'; equipment: readonly string[] }[] = [
  { id: 'gym', equipment: EQUIPMENT_ALL },
  { id: 'machines', equipment: ['maquina', 'polia', 'banco', 'peso_corporal', 'smith', 'tornozeleira', 'barra_fixa', 'paralelas'] },
  { id: 'home', equipment: ['halteres', 'banco', 'peso_corporal', 'elastico', 'caneleira'] },
  { id: 'bodyweight', equipment: ['peso_corporal'] },
  { id: 'calisthenics', equipment: ['peso_corporal', 'barra_fixa', 'paralelas'] },
];
export const exercisesWith = (equipment: readonly string[]): number => catalogList.filter((e) => hasEquipment(e, equipment)).length;
