import { describe, expect, it } from 'vitest';
import { compiledClip } from '@/features/library/motion';
import { evaluateClip } from '@/engine/motion/evaluate';
import snap from './motion-regression.snap.json';

// Instantâneo gravado antes da Fase 43: os recursos novos não mexem nos clipes que não os usam.
type Sample = { deg: Record<string, number>; r: number[]; l: number[] };
describe('clipes antigos idênticos', () => {
  it.each(Object.entries(snap as Record<string, Sample[]>))('%s', { timeout: 30000 }, (id, samples) => {
    const c = compiledClip(id);
    expect(c).not.toBeNull();
    if (!c) return;
    [0, 0.25, 0.5, 0.75, 1].forEach((u, i) => {
      const f = evaluateClip(c, u);
      const want = samples[i];
      if (!want) throw new Error('amostra ausente');
      for (const [k, v] of Object.entries(want.deg)) expect(f.deg[k], `${k} em u=${u}`).toBeCloseTo(v, 2);
      f.grips.r.forEach((x, j) => expect(x).toBeCloseTo(want.r[j] ?? 0, 3));
      f.grips.l.forEach((x, j) => expect(x).toBeCloseTo(want.l[j] ?? 0, 3));
    });
  });
});
