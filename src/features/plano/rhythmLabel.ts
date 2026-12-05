import type { Rhythm } from '@/engine/planning/rhythm';
import { t } from '@/i18n/app';

/** Ritmo em palavras curtas: dias da semana ou o ciclo. */
export const rhythmLabel = (r: Rhythm): string =>
  r.kind === 'weekdays' ? r.days.map((d) => t.plan.weekdaysShort[d] ?? '').join(', ') : t.plan.cycle(r.pattern.filter(Boolean).length, r.pattern.filter((x) => !x).length);
