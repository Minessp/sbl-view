/**
 * Migração de registros antigos. Usada na atualização do IndexedDB (Dexie `version(3)` e `version(4)`) e na
 * importação de backup v1 e v2, para que os dois caminhos deem o mesmo plano.
 */
import { spreadRhythm } from '@/engine/planning/rhythm';
import { legacySplitId } from '@/engine/planning/splits';
import type { Plan } from './types';

type Old = Omit<Plan, 'split' | 'rhythm'> & { split?: string; rhythm?: Plan['rhythm'] };

/**
 * Plano antigo: sem divisão, a deduzida pelo número de dias; sem ritmo, os dias da semana espalhados pelo número de
 * treinos (1: seg; 2: seg e qui; 3: seg, qua, sex...). Não mexe em `updatedAt`.
 */
export function migratePlan<T extends Old>(p: T): Plan {
  return { ...p, split: legacySplitId(p.split, p.days.length), rhythm: p.rhythm ?? spreadRhythm(p.days.length) } as Plan;
}
