import { describe, expect, it } from 'vitest';
import { MotionClip } from '@/data/schema/motion';
import { compileClip, evaluateClip } from '@/engine/motion/evaluate';
import { cross, distance, length, rotate, sub } from '@/engine/math/vec';
import { proofEntries } from '@/features/dev/proof';
import { expandEntry, motionMasses, motionSkeleton } from '@/features/library/motion';

describe('apoio da Fase 43', () => {
  const proof = (id: string) => {
    const e = proofEntries.find((c) => c.id === id);
    if (!e) throw new Error(id);
    return compileClip(MotionClip.parse(expandEntry(e)), motionSkeleton, motionMasses);
  };

  it('plant com foot "l": o pé esquerdo fica parado (< 1 mm) ao longo de u e a perna direita anda', () => {
    const c = proof('proof_standing_kickback');
    const at = (u: number, id: string) => evaluateClip(c, u).pose.world.get(id)?.position ?? [0, 0, 0];
    for (let i = 1; i <= 8; i++) expect(distance(at(i / 8, 'foot_l'), at(0, 'foot_l'))).toBeLessThan(0.001);
    expect(distance(at(1, 'foot_r'), at(0, 'foot_r'))).toBeGreaterThan(0.1);
  });

  it('roll de 90° deita o corpo de lado: o eixo de cima da pelve aponta para o lado', () => {
    const f = evaluateClip(proof('proof_side_lying_abduction'), 0.5);
    const up = rotate(f.pose.world.get('pelvis')?.rotation ?? [0, 0, 0, 1], [0, 1, 0]);
    expect(Math.abs(up[0])).toBeGreaterThan(0.95);
    expect(Math.abs(up[1])).toBeLessThan(0.2);
  });

  it('recursos novos aparecem no quadro: tornozeleira, caneleira, elástico, roda, pivô do landmine, barra hexagonal', () => {
    const kinds = (id: string) => evaluateClip(proof(id), 0.5).equipment;
    expect(kinds('proof_cable_kickback').some((e) => e.kind === 'cable' && e.handle === 'cuff')).toBe(true);
    expect(kinds('proof_side_lying_abduction').some((e) => e.kind === 'weight' && e.shape === 'ankle')).toBe(true);
    expect(kinds('proof_band_curl').some((e) => e.kind === 'band')).toBe(true);
    expect(kinds('proof_ab_wheel').some((e) => e.kind === 'wheel')).toBe(true);
    expect(kinds('proof_landmine_row').some((e) => e.kind === 'barbell' && e.pivot !== undefined)).toBe(true);
    expect(kinds('proof_hex_deadlift').some((e) => e.kind === 'barbell' && e.bar === 'hex')).toBe(true);
    expect(kinds('proof_smith_squat').some((e) => e.kind === 'station' && e.id === 'smith_machine')).toBe(true);
  });

  it('carga do elástico vai do ponto preso para a âncora; a do cabo com tornozeleira sai do tornozelo', () => {
    const band = evaluateClip(proof('proof_band_curl'), 0.5).load;
    expect(band?.dir[1]).toBeLessThan(-0.5);
    const cuff = proof('proof_cable_kickback');
    const f = evaluateClip(cuff, 0.5);
    const shank = f.pose.world.get('shank_r')?.position ?? [0, 0, 0];
    expect(distance(f.load?.point ?? [9, 9, 9], shank)).toBeLessThan(0.5);
  });

  it('barra com pivô passa pela pegada do único braço ativo', () => {
    const { clip } = proof('proof_landmine_row');
    const reach = clip.reach.map((r) => r.limb === 'arm' ? { ...r, side: 'r' as const } : r);
    const c = compileClip({ ...clip, reach }, motionSkeleton, motionMasses);
    for (const u of [0, 0.5, 1]) {
      const f = evaluateClip(c, u);
      const bar = f.equipment.find((e) => e.kind === 'barbell');
      if (!bar?.pivot) throw new Error('barra sem pivô');
      expect(length(cross(bar.axis, sub(f.grips.r, bar.pivot)))).toBeLessThan(0.001);
    }
  });
});
