/**
 * Smith: carros nas guias inclinadas, ligados à barra pelo lado interno das anilhas.
 */
import { Group } from 'three';
import type { Vec3 } from '@/engine/math/vec';
import { orient } from '../kit';
import { padGeometry, rod } from '../parts';
import { barsOf } from './rack';
import type { StationBuilder } from './index';

const TILT = Math.tan((7 * Math.PI) / 180);
const GUIDE_R = 0.019;
const GUIDE_BACK = 0.085;

export const smithMachine: StationBuilder = ({ frames, kit }, params) => {
  const g = new Group();
  const bars = barsOf(frames);
  const ys = bars.map((b) => b.center[1]);
  const lowest = ys.length ? Math.min(...ys) : 0.9;
  const first = bars[0];
  const x0 = first?.center[0] ?? 0;
  const z0 = first?.center[2] ?? 0;
  const X = params.width ?? 0.58;
  const H = params.height ?? 2.25;
  const rear = params.rear ?? 0.5;
  const y0 = first?.center[1] ?? 1.2;
  const zAt = (y: number) => z0 - GUIDE_BACK - (y - y0) * TILT;
  const cars = [-1, 1].map((s) => {
    const x = x0 + s * X;
    const a: Vec3 = [x, 0.05, zAt(0.05)];
    const b: Vec3 = [x, H, zAt(H)];
    kit.rod(g, a, b, GUIDE_R, 'chrome');
    // Coluna de aço atrás da guia e travessas ao chão.
    kit.beam(g, [x, 0.04, zAt(0.05) - 0.09], [x, H, zAt(H) - 0.09], 0.07);
    kit.beam(g, [x, 0.04, zAt(0.05) + 0.4], [x, 0.04, zAt(0.05) - rear], 0.06);
    const foot = kit.mesh(kit.geo(padGeometry(0.1, 0.016, 0.1, 0.005)), kit.mat('rubber'), g);
    foot.position.set(x, 0.008, zAt(0.05) - rear);
    // Batentes de segurança: por baixo do ponto mais baixo da barra.
    const stop = Math.max(0.3, lowest - 0.1);
    kit.beam(g, [x, stop, zAt(stop) - 0.09], [x, stop, zAt(stop) + 0.017], 0.043, 'iron');
    const car = new Group();
    car.userData.item = 'smith_carriage';
    g.add(car);
    const housing = kit.mesh(kit.geo(rod(0.032, 0.126, 24)), kit.mat('steel'), car);
    orient(housing, [0, 0, 0], [0, 1, -TILT]);
    kit.beam(car, [0, 0, 0], [0, 0, GUIDE_BACK], 0.038, 'steel');
    const socket = kit.mesh(kit.geo(rod(0.029, 0.052, 24)), kit.mat('steel'), car);
    orient(socket, [0, 0, GUIDE_BACK], [1, 0, 0]);
    car.position.set(x, y0, zAt(y0));
    return car;
  });
  // A travessa inferior une as pontas traseiras da base, fora da área dos pés.
  kit.beam(g, [x0 - X, 0.04, zAt(0.05) - rear], [x0 + X, 0.04, zAt(0.05) - rear], 0.06);
  kit.beam(g, [x0 - X, H - 0.04, zAt(H - 0.04) - 0.09], [x0 + X, H - 0.04, zAt(H - 0.04) - 0.09], 0.07);
  return {
    group: g,
    update(frame) {
      const bar = frame.equipment.find((item) => item.kind === 'barbell');
      if (bar?.kind !== 'barbell') return;
      for (const car of cars) {
        car.position.y = bar.center[1];
        car.position.z = zAt(bar.center[1]);
      }
    },
  };
};
