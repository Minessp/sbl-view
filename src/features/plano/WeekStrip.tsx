import { preview, type Rhythm } from '@/engine/planning/rhythm';
import type { DayFocus } from '@/engine/planning/types';
import { t } from '@/i18n/app';
import { dayId } from './model';

/** Tira de 14 dias: pontos acesos = treino, apagados = descanso, com a letra e o foco de cada treino. */
export function WeekStrip({ rhythm, sequence, days = 14 }: { rhythm: Rhythm; sequence: readonly DayFocus[]; days?: number }) {
  const P = t.plan;
  const ids = sequence.map((_, i) => dayId(i));
  const strip = preview(rhythm, ids, days);
  return (
    <ol className="week-strip" aria-label={P.stripLabel} tabIndex={0}>
      {strip.map((id, i) => {
        const focus = id === null ? undefined : sequence[ids.indexOf(id)];
        const what = id === null ? P.stripRest : `${P.day(id)}, ${focus ? P.focus[focus] : ''}`;
        return (
          <li key={i} className="week-strip__day" data-on={id !== null ? 'true' : 'false'} aria-label={P.stripDay(i + 1, what)}>
            <span className="week-strip__dot" aria-hidden="true">
              {id ?? ''}
            </span>
            <span className="week-strip__label" aria-hidden="true">
              {focus ? P.focus[focus] : P.stripRest}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
