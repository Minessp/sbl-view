/**
 * Ritmo do plano: em quais dias se treina. O plano é uma sequência de treinos; o ritmo só diz quando.
 * Puro: datas em milissegundos, dia civil pelo fuso local do aparelho.
 */
export type Rhythm =
  | { kind: 'weekdays'; days: readonly number[] } // 0 = segunda … 6 = domingo
  | { kind: 'cycle'; pattern: readonly boolean[] }; // true = treino, false = descanso; repete

export function sessionsPerWeek(r: Rhythm): number {
  if (r.kind === 'weekdays') return new Set(r.days).size;
  return r.pattern.length === 0 ? 0 : (7 * r.pattern.filter(Boolean).length) / r.pattern.length;
}

/** Índice do próximo treino da sequência depois de `done` sessões concluídas. */
export const nextIndex = (done: number, sequenceLength: number): number => (sequenceLength <= 0 ? 0 : ((done % sequenceLength) + sequenceLength) % sequenceLength);

/** Dia civil local (inteiro), imune a horário de verão. */
const civilDay = (t: number): number => {
  const d = new Date(t);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
};
/** 0 = segunda … 6 = domingo, no fuso local. */
const weekday = (t: number): number => (new Date(t).getDay() + 6) % 7;

/**
 * Hoje é descanso pelo ritmo? Semana fixa: o dia da semana não está na lista. Ciclo: a posição do dia
 * desde `startedAt` cai num `false`. Quem já treinou hoje não está em descanso. Orientação, nunca trava.
 */
export function restToday(r: Rhythm, startedAt: number, lastSessionAt: number | null, now: number): boolean {
  if (lastSessionAt !== null && civilDay(lastSessionAt) === civilDay(now)) return false;
  if (r.kind === 'weekdays') return !r.days.includes(weekday(now));
  if (r.pattern.length === 0) return false;
  const i = (((civilDay(now) - civilDay(startedAt)) % r.pattern.length) + r.pattern.length) % r.pattern.length;
  return r.pattern[i] === false;
}

/** Tira de `days` dias a partir de uma segunda-feira (ou do início do ciclo): id do treino ou `null` (descanso). */
export function preview(r: Rhythm, sequence: readonly string[], days: number): (string | null)[] {
  let k = 0;
  const take = (): string | null => (sequence.length === 0 ? null : (sequence[nextIndex(k++, sequence.length)] ?? null));
  return Array.from({ length: days }, (_, i) => {
    const train = r.kind === 'weekdays' ? r.days.includes(i % 7) : (r.pattern[i % r.pattern.length] ?? false);
    return train ? take() : null;
  });
}

/** Vezes por semana que um grupo é treinado: sessões por semana × fração da sequência que o contém. */
export const weeklyFrequency = (r: Rhythm, inSequence: readonly boolean[]): number =>
  inSequence.length === 0 ? 0 : (sessionsPerWeek(r) * inSequence.filter(Boolean).length) / inSequence.length;

/** Ritmo de semana fixa espalhado pelo número de dias (planos antigos). */
export const SPREAD_DAYS: Readonly<Record<number, readonly number[]>> = {
  1: [0],
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 1, 3, 4],
  5: [0, 1, 2, 4, 5],
  6: [0, 1, 2, 3, 4, 5],
};
export const spreadRhythm = (n: number): Rhythm => ({ kind: 'weekdays', days: SPREAD_DAYS[Math.min(6, Math.max(1, n))] ?? [0] });
