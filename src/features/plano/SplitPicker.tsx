import { useState } from 'react';
import { sessionsPerWeek } from '@/engine/planning/rhythm';
import { CUSTOM_SPLIT } from '@/engine/planning/splits';
import { fmt, t } from '@/i18n/app';
import { EvidenceNote } from './EvidenceNote';
import { rangeOfSplit, splits } from './model';
import { WeekStrip } from './WeekStrip';

const DAY_FILTERS = [2, 3, 4, 5, 6];
const freqText = (min: number, max: number) => t.plan.muscleFreq(fmt.n2(min), fmt.n2(max));

/** Escolha da divisão: filtro por dias, um cartão por divisão e, na escolhida, a tira de 14 dias e o texto. */
export function SplitPicker({ value, onPick }: { value: string; onPick: (id: string) => void }) {
  const P = t.plan;
  const [days, setDays] = useState<number | null>(null);
  const shown = splits.filter((s) => days === null || Math.round(sessionsPerWeek(s.rhythm)) === days);
  const current = splits.find((s) => s.id === value);
  return (
    <div className="plan-picker">
      <p className="section__note">{P.splitLead}</p>
      <div className="chip-row" role="group" aria-label={P.daysFilter}>
        <button type="button" className="chip chip--small" aria-pressed={days === null} onClick={() => setDays(null)}>
          {P.anyDays}
        </button>
        {DAY_FILTERS.map((n) => (
          <button key={n} type="button" className="chip chip--small" aria-pressed={days === n} onClick={() => setDays(n)}>
            {P.daysOpt(n)}
          </button>
        ))}
      </div>
      <div className="plan-splits">
        {shown.map((s) => {
          const [lo, hi] = rangeOfSplit(s);
          return (
            <button key={s.id} type="button" className="plan-split" aria-pressed={value === s.id} onClick={() => onPick(s.id)}>
              <span className="plan-split__name">{s.text.name}</span>
              <span className="plan-split__days">{P.cardMeta(fmt.n1(sessionsPerWeek(s.rhythm)), freqText(lo, hi))}</span>
            </button>
          );
        })}
        <button type="button" className="plan-split" aria-pressed={value === CUSTOM_SPLIT} onClick={() => onPick(CUSTOM_SPLIT)}>
          <span className="plan-split__name">{P.customName}</span>
          <span className="plan-split__days">{P.customCard}</span>
        </button>
      </div>
      {current && (
        <article className="plan-detail" aria-label={current.text.name}>
          <h3 className="plan-detail__title">{current.text.name}</h3>
          <p className="section__note">
            {P.level}: {current.level.map((l) => P.levels[l]).join(', ')}
          </p>
          <div className="plan-detail__strip">
            <h4>{P.strip}</h4>
            <WeekStrip rhythm={current.rhythm} sequence={current.sequence} />
          </div>
          <dl className="plan-detail__text">
            {(['what', 'who', 'why', 'pros', 'limits'] as const).map((k) => (
              <div key={k}>
                <dt>{P.sections[k]}</dt>
                <dd>{current.text[k]}</dd>
              </div>
            ))}
          </dl>
          <EvidenceNote ev={current.evidence}>{freqText(...rangeOfSplit(current)) + '.'}</EvidenceNote>
        </article>
      )}
    </div>
  );
}
