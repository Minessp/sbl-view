/**
 * Smith: duas colunas guia inclinadas 7° que a barra acompanha, contrapeso no topo, batentes e pés. A barra do clipe dita
 * a posição (colunas passam pelas pontas da barra no ponto médio da repetição).
 */
import { Group } from 'three';
import type { Vec3 } from '@/engine/math/vec';
import { padGeometry } from '../parts';
import { barsOf } from './rack';
import type { StationBuilder } from './index';

const TILT = Math.tan((7 * Math.PI) / 180);
const GUIDE_R = 0.019;

export const smithMachine: StationBuilder = ({ frames, kit }, params) => {
  const g = new Group();
  const bars = barsOf(frames);
  const ys = bars.map((b) => b.center[1]);
  const mid = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 1.2;
  const lowest = ys.length ? Math.min(...ys) : 0.9;
  const first = bars[0];
  const x0 = first?.center[0] ?? 0;
  const z0 = first?.center[2] ?? 0;
  const X = params.width ?? 0.72;
  const H = params.height ?? 2.25;
  // z do eixo da coluna na altura y: passa pela barra em `mid` e cai para trás com a altura.
  const zAt = (y: number) => z0 - (y - mid) * TILT;
  for (const s of [-1, 1]) {
    const x = x0 + s * X;
    const a: Vec3 = [x, 0.05, zAt(0.05)];
    const b: Vec3 = [x, H, zAt(H)];
    kit.rod(g, a, b, GUIDE_R, 'chrome');
    // Coluna de aço atrás da guia e travessas ao chão.
    kit.beam(g, [x, 0.04, zAt(0.05) - 0.09], [x, H, zAt(H) - 0.09], 0.07);
    kit.beam(g, [x, 0.04, zAt(0.05) + 0.4], [x, 0.04, zAt(0.05) - 0.5], 0.06);
    const foot = kit.mesh(kit.geo(padGeometry(0.1, 0.016, 0.1, 0.005)), kit.mat('rubber'), g);
    foot.position.set(x, 0.008, zAt(0.05) - 0.5);
    // Batentes de segurança: por baixo do ponto mais baixo da barra.
    const stop = Math.max(0.3, lowest - 0.1);
    kit.beam(g, [x, stop, zAt(stop) + 0.02], [x, stop, zAt(stop) + 0.2], 0.04, 'iron');
  }
  // Travessas do topo e da base, contrapeso (caixa) atrás.
  for (const [y, w] of [
    [H - 0.04, 0.07],
    [0.04, 0.06],
  ] as const)
    kit.beam(g, [x0 - X, y, zAt(y) - 0.09], [x0 + X, y, zAt(y) - 0.09], w);
  const counter = kit.mesh(kit.geo(padGeometry(0.2, 0.55, 0.12, 0.01)), kit.mat('iron'), g);
  counter.position.set(x0 + X + 0.14, H - 0.7, zAt(H - 0.7) - 0.09);
  return { group: g };
};
