import { describe, expect, it } from 'vitest';
import { skeletonDef } from '@/data';
import { at, must } from '../math/arr';
import { forwardKinematics } from './fk';
import { bilateral, buildSkeleton, degToAngles } from './skeleton';
import { PATELLA_FOLLOW, skinMatrices, skinPoint } from './skinning';

const sk = buildSkeleton(skeletonDef);

describe('skinMatrices: patela', () => {
  it('gira em volta do centro do joelho com uma fração da flexão', () => {
    const ids = ['thigh_r', 'shank_r', 'patella_r', 'patella_l'];
    const pose = forwardKinematics(sk, degToAngles(bilateral({ knee_flex: 90 })));
    const M = skinMatrices(sk, pose, ids);
    const knee = must(sk.neutralOrigin, 'shank_r');
    const out: [number, number, number] = [0, 0, 0];
    // O centro do joelho vai para o mesmo lugar pela canela e pela patela.
    const viaShank = [...skinPoint(M, 1, knee[0], knee[1], knee[2], out)];
    const viaPatella = [...skinPoint(M, 2, knee[0], knee[1], knee[2], out)];
    viaPatella.forEach((v, i) => expect(v).toBeCloseTo(viaShank[i] ?? NaN, 9));
    // Ponto 5 cm à frente do joelho: o ângulo entre coxa e patela é a fração da flexão.
    const front = (j: number) => {
      const p = skinPoint(M, j, knee[0], knee[1], knee[2] + 0.05, out);
      return Math.atan2(-(p[1] - at(viaShank, 1)), p[2] - at(viaShank, 2));
    };
    expect((front(2) - front(0)) / (front(1) - front(0))).toBeCloseTo(PATELLA_FOLLOW, 6);
    // O espelho é o mesmo movimento do outro lado.
    const kl = must(sk.neutralOrigin, 'shank_l');
    const l = skinPoint(M, 3, kl[0], kl[1], kl[2] + 0.05, [0, 0, 0]);
    const r = skinPoint(M, 2, knee[0], knee[1], knee[2] + 0.05, [0, 0, 0]);
    expect(l[0]).toBeCloseTo(-r[0], 9);
    expect(l[1]).toBeCloseTo(r[1], 9);
    expect(l[2]).toBeCloseTo(r[2], 9);
  });
});
