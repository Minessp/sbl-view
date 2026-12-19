import { describe, expect, it } from 'vitest';
import { skeletonDef } from '@/data';
import { at, must } from '../math/arr';
import { forwardKinematics } from './fk';
import { bilateral, buildSkeleton, degToAngles } from './skeleton';
import { GLUTE_FOLLOW, PATELLA_FOLLOW, skinMatrices, skinPoint } from './skinning';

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

  it('glúteo gira em volta do quadril preservando o raio em flexão alta', () => {
    const ids = ['pelvis', 'thigh_r', 'glute_r', 'glute_l'];
    const pose = forwardKinematics(sk, degToAngles(bilateral({ hip_flex: 120 })));
    const M = skinMatrices(sk, pose, ids);
    const hip = must(sk.neutralOrigin, 'thigh_r');
    const hipW = must(pose.world, 'thigh_r').position;
    const p0: [number, number, number] = [hip[0], hip[1] + 0.05, hip[2] - 0.1];
    const r0 = Math.hypot(p0[0] - hip[0], p0[1] - hip[1], p0[2] - hip[2]);
    const pg = skinPoint(M, 2, p0[0], p0[1], p0[2], [0, 0, 0]);
    const rg = Math.hypot(pg[0] - hipW[0], pg[1] - hipW[1], pg[2] - hipW[2]);
    expect(rg).toBeCloseTo(r0, 9);
    expect(GLUTE_FOLLOW).toBe(0.5);
  });

  it('escápula abraça as costelas na elevação alta mantendo a glenoide travada e simétrica', () => {
    const ids = ['trunk', 'clavicle_r', 'scapula_r', 'upperarm_r', 'clavicle_l', 'scapula_l', 'upperarm_l'];
    const pose = forwardKinematics(sk, degToAngles(bilateral({ clav_elev: 24, scap_uprot: 24 })));
    const M = skinMatrices(sk, pose, ids);
    const shR = must(sk.neutralOrigin, 'upperarm_r');
    const shRW = must(pose.world, 'upperarm_r').position;
    const pR = skinPoint(M, 2, shR[0], shR[1], shR[2], [0, 0, 0]);
    pR.forEach((v, i) => expect(v).toBeCloseTo(shRW[i] ?? NaN, 9));
    // Simetria esquerda/direita em ponto deslocado (ângulo inferior da escápula).
    const testR: [number, number, number] = [shR[0] + 0.08, shR[1] - 0.13, shR[2] - 0.08];
    const r = skinPoint(M, 2, testR[0], testR[1], testR[2], [0, 0, 0]);
    const l = skinPoint(M, 5, -testR[0], testR[1], testR[2], [0, 0, 0]);
    expect(l[0]).toBeCloseTo(-r[0], 9);
    expect(l[1]).toBeCloseTo(r[1], 9);
    expect(l[2]).toBeCloseTo(r[2], 9);
  });
});
