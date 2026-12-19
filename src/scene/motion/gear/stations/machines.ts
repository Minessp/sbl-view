/**
 * Máquinas: estrutura de tubo, eixo onde a articulação gira, braço que acompanha o movimento, carga (pilha ou anilhas) e
 * pegadores sob as mãos. Tudo sai das peças e da pose do próprio clipe (assento, encosto, rolos, trilhos, braço pendular),
 * então o eixo cai no joelho, no ombro ou no quadril do corpo de 1,75 m sem coordenada repetida.
 * - `leg_extension`, `leg_curl_seated`, `leg_curl_lying`: torre até o cubo da alavanca no joelho (a alavanca é do rolo); a sentada tem apoio deitado nas coxas com pegadores nas pontas, quadro na frente e pilha atrás.
 * - `hack_squat`, `pendulum`, `leg_press`: trenó nos trilhos ou braço no eixo de trás, ombreiras, chifres de anilha.
 * - `calf_standing`, `calf_seated`: carro das ombreiras nas guias com pilha; braço com eixo sob o assento, entre as pernas, poste dos rolos dos joelhos e pino das anilhas na ponta.
 * - `hip_abductor` (abdução, adução, inclinada), `pec_deck` (e o inverso), `chest_press`, `shoulder_press`.
 */
import { BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, Group, Matrix4, type Mesh, TorusGeometry, Vector3 } from 'three';
import { skeletonDef } from '@/data';
import { jointPosition, pointToWorld } from '@/engine/kinematics/fk';
import { buildSkeleton } from '@/engine/kinematics/skeleton';
import { at, must } from '@/engine/math/arr';
import type { MotionFrame } from '@/engine/motion/evaluate';
import { add, cross, dot, length, lerp, normalize, rotate, scale, sub, type Vec3 } from '@/engine/math/vec';
import { orient, placeBeam, stretch, type GearKit } from '../kit';
import { ball, padGeometry, plateGeometry, rod, sheaveGeometry } from '../parts';
import { weightStack } from '../stack';
import { blocks, flatBench, foot, preacherBench, tLeg, toWorld } from './bench';
import type { StationBuilder, StationView } from './index';

type Eq = MotionFrame['equipment'][number];
type Block = Extract<Eq, { kind: 'block' }>;
type Rail = Extract<Eq, { kind: 'rail' }>;
type Side = 'r' | 'l';

/** Altura do eixo das vigas de chão. */
const F = 0.04;
const X: Vec3 = [1, 0, 0];
const SIDES: readonly Side[] = ['r', 'l'];
/** Lado direito do sujeito = −X. */
const sx = (s: Side) => (s === 'r' ? -1 : 1);

const find = <K extends Eq['kind']>(f: MotionFrame | undefined, kind: K) => f?.equipment.find((e): e is Extract<Eq, { kind: K }> => e.kind === kind);
const movingBlock = (f: MotionFrame, role: string) => f.equipment.find((e): e is Block => e.kind === 'block' && e.moving && e.role === role);
const joint = (f: MotionFrame, seg: string) => jointPosition(f.pose, seg);
const handAxis = (f: MotionFrame, s: Side): Vec3 => {
  const h = f.pose.world.get(`hand_${s}`);
  return h ? rotate(h.rotation, X) : X;
};

let tips: Record<Side, Vec3> | null = null;
/** Onde o pé encosta na plataforma do leg press: o ponto do alvo `ball` (ponta ou cabeça dos metatarsos). */
function footTip(f: MotionFrame, s: Side): Vec3 {
  const ball = f.balls[s];
  if (ball) return ball;
  if (!tips) {
    const sk = buildSkeleton(skeletonDef);
    tips = { r: sk.byId.get('foot_r')?.tip ?? [0, 0, 0.15], l: sk.byId.get('foot_l')?.tip ?? [0, 0, 0.15] };
  }
  return pointToWorld(f.pose, `foot_${s}`, tips[s]);
}

// ---- Peças ----

/** Viga que anda: criada uma vez, reposta a cada quadro. */
function mover(kit: GearKit, g: Group, w = 0.06, finish: 'steel' | 'chrome' = 'steel') {
  const m = kit.beam(g, [0, 0, 0], [0, 1, 0], w, finish);
  return (a: Vec3, b: Vec3) => placeBeam(m, a, b, w);
}

/** Pegador de borracha centrado na pegada, ao longo do eixo da palma; devolve as pontas. */
function handle(kit: GearKit, g: Group) {
  const grip = kit.tube(g, 'rubber');
  const caps = [kit.mesh(kit.geo(ball(0.021)), kit.mat('steel'), g), kit.mesh(kit.geo(ball(0.021)), kit.mat('steel'), g)];
  return (p: Vec3, axis: Vec3): [Vec3, Vec3] => {
    const a = add(p, scale(axis, -0.07));
    const b = add(p, scale(axis, 0.07));
    stretch(grip, a, b, 0.017);
    caps[0]?.position.set(a[0], a[1], a[2]);
    caps[1]?.position.set(b[0], b[1], b[2]);
    return [a, b];
  };
}

/** Ponta do pegador por onde ele prende: a de cima se ele está em pé, senão a de fora. */
const mount = ([a, b]: [Vec3, Vec3], s: Side): Vec3 => {
  const up = Math.abs(a[1] - b[1]) > 0.7 * length(sub(a, b));
  if (up) return a[1] > b[1] ? a : b;
  return a[0] * sx(s) > b[0] * sx(s) ? a : b;
};

/**
 * Pegador duplo das prensas convergentes (Precor, Intenza): punho horizontal ao longo da palma com tampa na ponta de
 * dentro e, na de fora, um montante com a pegada neutra em borracha; a alavanca prende no topo do montante (devolvido).
 */
function dualHandle(kit: GearKit, g: Group) {
  const grip = kit.tube(g, 'rubber');
  const cap = kit.mesh(kit.geo(rod(0.02, 0.012, 24)), kit.mat('steel'), g);
  const corner = kit.mesh(kit.geo(ball(0.02)), kit.mat('steel'), g);
  const post = kit.tube(g, 'steel');
  const neutral = kit.tube(g, 'rubber');
  return (p: Vec3, axis: Vec3, s: Side): Vec3 => {
    const ends: [Vec3, Vec3] = [add(p, scale(axis, -0.075)), add(p, scale(axis, 0.075))];
    const out = mount(ends, s);
    const inner = out === ends[0] ? ends[1] : ends[0];
    const dir = normalize(sub(out, inner));
    const c = add(out, scale(dir, 0.012));
    stretch(grip, inner, c, 0.016);
    orient(cap, inner, dir);
    corner.position.set(c[0], c[1], c[2]);
    const top: Vec3 = [c[0], c[1] + 0.2, c[2]];
    stretch(post, c, top, 0.017);
    stretch(neutral, [c[0], c[1] + 0.04, c[2]], [c[0], c[1] + 0.16, c[2]], 0.019);
    return top;
  };
}

/** Chifre de anilha saindo de `at` na direção `dir`, com anilha e trava. */
function horn(kit: GearKit, g: Group) {
  const r = kit.tube(g, 'chrome');
  const plate = kit.mesh(kit.geo(plateGeometry(0.36, 0.035)), kit.mat('iron'), g);
  const collar = kit.tube(g, 'steel');
  return (at: Vec3, dir: Vec3) => {
    stretch(r, at, add(at, scale(dir, 0.24)), 0.025);
    orient(plate, add(at, scale(dir, 0.09)), dir);
    stretch(collar, add(at, scale(dir, 0.115)), add(at, scale(dir, 0.145)), 0.034);
  };
}

/** Cubo do eixo (cilindro curto ao longo de `axis`). */
function hub(kit: GearKit, g: Group, c: Vec3, axis: Vec3, r = 0.05, len = 0.08) {
  orient(kit.mesh(kit.geo(rod(r, len, 28)), kit.mat('chrome'), g), c, axis);
}

/** Travessa no chão com pés de borracha nas pontas. */
function cross_(kit: GearKit, g: Group, x: number, z: number, half: number) {
  kit.beam(g, [x - half, 0.03, z], [x + half, 0.03, z], 0.05);
  foot(kit, g, x - half, z);
  foot(kit, g, x + half, z);
}

/** Pino de regulagem com manopla, saindo para fora do lado direito. */
function pinKnob(kit: GearKit, g: Group, p: Vec3) {
  kit.rod(g, p, [p[0] - 0.05, p[1], p[2]], 0.007, 'chrome');
  kit.mesh(kit.geo(ball(0.016)), kit.mat('rubber'), g).position.set(p[0] - 0.06, p[1], p[2]);
}

/**
 * Cadeira da máquina: longarina no chão, coluna do assento com pino, coluna do encosto (ou do apoio do peito) e espinha
 * na chapa do encosto. Devolve as pontas da longarina.
 */
function chair(kit: GearKit, g: Group, seat: Block, back?: Block) {
  const x = seat.center[0];
  const [, sh, sd] = seat.size;
  const z = seat.center[2];
  const low = seat.center[1] - sh / 2 - 0.012;
  let rear = z - sd / 2 + 0.04;
  let front = z + sd / 2 - 0.04;
  kit.beam(g, [x, low, z], [x, F, z], 0.07);
  kit.beam(g, [x, low - 0.02, z - sd * 0.35], [x, low - 0.02, z + sd * 0.35], 0.05);
  pinKnob(kit, g, [x - 0.035, (low + F) / 2, z]);
  if (back) {
    const [, bh, bd] = back.size;
    const lo = toWorld(back, [0, -bh / 2 + 0.06, -bd / 2 - 0.02]);
    const hi = toWorld(back, [0, bh / 2 - 0.08, -bd / 2 - 0.02]);
    const mid = toWorld(back, [0, -bh * 0.1, -bd / 2 - 0.03]);
    kit.beam(g, lo, hi, 0.05);
    kit.beam(g, mid, [x, F, mid[2]], 0.07);
    rear = Math.min(rear, mid[2]);
    front = Math.max(front, mid[2]);
  }
  kit.beam(g, [x, F, rear - 0.06], [x, F, front + 0.06], 0.08);
  cross_(kit, g, x, rear - 0.02, 0.26);
  cross_(kit, g, x, front + 0.02, 0.26);
  return { x, rear, front, low };
}

/** Pegadores parados nas mãos (quadro 0), com haste até o ponto de apoio de cada lado. */
function fixedHandles(kit: GearKit, g: Group, f: MotionFrame, to: (s: Side, end: Vec3) => Vec3) {
  for (const s of SIDES) {
    const ends = handle(kit, g)(f.grips[s], handAxis(f, s));
    const m = mount(ends, s);
    kit.beam(g, m, to(s, m), 0.03);
  }
}

/** Manoplas retas rentes ao assento, na inclinação dele (leg press): só a luva, presa ao quadro por dois pés. */
function seatHandles(kit: GearKit, g: Group, f: MotionFrame, seat: Block, low: number) {
  const t = ((seat.pitch ?? 0) * Math.PI) / 180;
  const dir: Vec3 = [0, -Math.sin(t), Math.cos(t)];
  for (const s of SIDES) {
    const p = f.grips[s];
    const a = add(p, scale(dir, -0.12));
    const b = add(p, scale(dir, 0.1));
    stretch(kit.tube(g, 'rubber'), a, b, 0.017);
    for (const e of [a, b]) kit.beam(g, e, [sx(s) * 0.17, low - 0.02, e[2]], 0.03);
  }
}

/** Pilha com capa, numa base no chão; a parte presa sobe `lift`. `yaw` vira a capa para longe da pessoa. */
function stackAt(kit: GearKit, g: Group, at: Vec3, yaw: number, guideTop = 1.7) {
  const s = weightStack(kit, g, guideTop);
  s.root.position.set(at[0], 0, at[2]);
  s.root.rotation.y = yaw;
  const base = kit.mesh(kit.geo(padGeometry(0.42, 0.04, 0.36, 0.01)), kit.mat('steel'), g);
  base.position.set(at[0], 0.02, at[2]);
  const sheave = kit.mesh(kit.geo(sheaveGeometry(0.04, 0.02)), kit.mat('chrome'), g);
  sheave.rotation.z = Math.PI / 2;
  sheave.rotation.y = yaw;
  const top: Vec3 = [at[0], guideTop + 0.06, at[2]];
  sheave.position.set(top[0], top[1], top[2]);
  const up = kit.tube(g, 'cable');
  const out = kit.tube(g, 'cable');
  return {
    /** Sobe a pilha e estica o cabo do topo da pilha à roldana e dela até `to`. */
    set(lift: number, to: Vec3) {
      const m = Math.max(0, Math.min(0.42, lift));
      s.lift(m);
      stretch(up, [at[0], s.top + m, at[2]], [top[0], top[1] - 0.04, top[2]], 0.0032);
      stretch(out, [top[0], top[1] + 0.04, top[2]], to, 0.0032);
    },
  };
}

/** Torre até o cubo da alavanca do rolo (por dentro do braço da alavanca, que corre a 0,22 m do eixo). */
function leverTower(kit: GearKit, g: Group, f: MotionFrame, toward: Vec3) {
  const pad = find(f, 'pad');
  const p = pad?.pivot;
  if (!p) return null;
  // Torre por fora do braço da máquina: por dentro ela entrava na coxa e na canela.
  const lever = p[0] - 0.22;
  const tx = lever - 0.065;
  const c: Vec3 = [tx, p[1], p[2]];
  kit.beam(g, [tx, p[1] + 0.06, p[2]], [tx, F, p[2]], 0.07);
  kit.beam(g, [tx, F, p[2]], [toward[0], F, toward[2]], 0.07);
  cross_(kit, g, tx, p[2], 0.16);
  kit.rod(g, [lever - 0.02, p[1], p[2]], [tx - 0.045, p[1], p[2]], 0.02, 'chrome');
  // Disco de amplitude com o pino de regulagem.
  hub(kit, g, [tx - 0.04, p[1], p[2]], X, 0.075, 0.012);
  kit.mesh(kit.geo(ball(0.014)), kit.mat('rubber'), g).position.set(tx - 0.055, p[1] + 0.055, p[2] - 0.03);
  return c;
}

// ---- Extensora e flexoras ----

export const legExtension: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f = frames[0];
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  if (!f || !seat) return { group: g };
  const ch = chair(kit, g, seat, all.find((e) => e.role === 'back'));
  leverTower(kit, g, f, [ch.x, F, seat.center[2]]);
  fixedHandles(kit, g, f, (s, m) => [sx(s) * 0.17, ch.low - 0.02, m[2]]);
  return { group: g };
};

export const legCurlSeated: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f = frames[0];
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  if (!f || !seat) return { group: g };
  const ch = chair(kit, g, seat, all.find((e) => e.role === 'back'));
  const tower = leverTower(kit, g, f, [ch.x, F, seat.center[2]]);
  // Apoio largo deitado sobre as coxas perto do joelho, preso ao quadro da frente por fora da perna direita; das pontas
  // sobem os pegadores, inclinados para trás: com o braço esticado a pessoa empurra e as costas ficam no encosto.
  const hip = joint(f, 'thigh_r');
  const knee = joint(f, 'shank_r');
  const at = lerp(hip, knee, 0.8);
  const tilt = Math.atan2(hip[1] - knee[1], knee[2] - hip[2]);
  const c: Vec3 = [0, at[1] + 0.12, at[2] + 0.04];
  const pad = kit.mesh(kit.geo(padGeometry(0.5, 0.09, 0.2, 0.04)), kit.mat('pad'), g);
  pad.position.set(c[0], c[1], c[2]);
  pad.rotation.x = tilt;
  const cover = kit.mesh(kit.geo(padGeometry(0.46, 0.014, 0.12, 0.006)), kit.mat('chrome'), g);
  cover.position.set(c[0], c[1] + 0.05, c[2] - 0.02);
  cover.rotation.x = tilt;
  const col: Vec3 = [-0.44, F, c[2] - 0.08];
  kit.beam(g, col, [col[0], c[1] + 0.06, col[2]], 0.08);
  kit.beam(g, [col[0], F, col[2] - 0.2], [col[0], F, col[2] + 0.2], 0.06);
  kit.beam(g, [col[0], c[1], col[2]], [-0.25, c[1], c[2]], 0.05);
  pinKnob(kit, g, [col[0] - 0.04, c[1] - 0.12, col[2]]);
  for (const s of SIDES) {
    const base: Vec3 = [sx(s) * 0.27, c[1] + 0.03, c[2] + 0.07];
    const ends = handle(kit, g)(f.grips[s], handAxis(f, s));
    kit.beam(g, base, ends[0][1] < ends[1][1] ? ends[0] : ends[1], 0.035);
  }
  const st: Vec3 = [-0.5, 0, seat.center[2] - 0.75];
  const stack = stackAt(kit, g, st, 0, 1.35);
  kit.beam(g, [st[0], F, st[2] + 0.18], [st[0], F, ch.rear], 0.06);
  kit.beam(g, [st[0], F, ch.rear], [ch.x, F, ch.rear], 0.06);
  // O cabo desce por fora até o pé da torre (a polia de dentro não aparece).
  const hubAt: Vec3 = tower ? [tower[0], F + 0.06, tower[2]] : [col[0], F + 0.06, col[2]];
  return {
    group: g,
    update(fr) {
      stack.set(0.3 * fr.u, hubAt);
    },
  };
};

export const legCurlLying: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f = frames[0];
  // Banco com quebra no quadril: um estofado do tronco e outro das coxas, cada um com a longarina na própria inclinação.
  const pads = blocks(frames)
    .filter((e) => e.role === 'bench')
    .sort((a, b) => b.center[2] - a.center[2]);
  const bench = pads[0];
  const legs = pads.at(-1);
  if (!f || !bench || !legs) return { group: g };
  const rail = (b: Block, z: number) => toWorld(b, [0, -b.size[1] / 2 - 0.04, z * (b.size[2] / 2 - 0.06)]);
  const head = rail(bench, 1);
  const tail = rail(legs, -1);
  const knot = pads.length > 1 ? lerp(rail(bench, -1), rail(legs, 1), 0.5) : rail(bench, 0);
  kit.beam(g, head, knot, 0.07);
  kit.beam(g, knot, tail, 0.07);
  tLeg(kit, g, 0, head[2], head[1], 0.24);
  tLeg(kit, g, 0, tail[2] + 0.08, tail[1], 0.24);
  leverTower(kit, g, f, [0, F, tail[2] + 0.08]);
  const under = bench.center[1] - bench.size[1] / 2 - 0.02;
  fixedHandles(kit, g, f, (s, m) => [sx(s) * 0.12, under, m[2]]);
  return { group: g };
};

export const legCurlStanding: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f = frames[0];
  if (f) {
    leverTower(kit, g, f, [-0.43, F, 0.56]);
    for (const s of SIDES) {
      const x = sx(s) * 0.34;
      kit.beam(g, [x, F, 0.56], [x, 1.06, 0.29], 0.075);
      kit.beam(g, [x, F, -0.35], [x, F, 0.63], 0.065);
      const elbow = kit.mesh(kit.geo(padGeometry(0.19, 0.07, 0.31, 0.022)), kit.mat('pad'), g);
      elbow.position.set(sx(s) * 0.275, 1.115, 0.30);
      elbow.rotation.x = -0.34;
      elbow.userData.item = 'leg_curl_elbow_pad';
      kit.beam(g, [x, 1.06, 0.29], [sx(s) * 0.245, 1.06, 0.29], 0.052);
      const thigh = kit.mesh(kit.geo(padGeometry(0.15, 0.22, 0.08, 0.028)), kit.mat('pad'), g);
      thigh.position.set(sx(s) * 0.115, 0.68, 0.119);
      thigh.userData.item = 'leg_curl_thigh_pad';
      kit.beam(g, [x, 0.68, 0.41], [sx(s) * 0.115, 0.68, 0.16], 0.045);
    }
    for (const s of SIDES) {
      const x = sx(s) * 0.34;
      const p = f.grips[s];
      const [base] = handle(kit, g)(p, normalize([0, 1, -0.38]));
      const nose: Vec3 = [x, base[1] - 0.055, 0.55];
      kit.rod(g, [x, 1.06, 0.29], nose, 0.026);
      kit.rod(g, nose, [p[0], nose[1], base[2] - 0.012], 0.021);
      kit.rod(g, [p[0], nose[1], base[2] - 0.012], base, 0.021);
    }
  }
  return { group: g };
};

/** Cinta contínua em malha suave ao redor da pelve (fechada ou arco aberto), fatiada em arcos com normais contínuas. */
function beltGeometries(curve: CatmullRomCurve3, rings = 72, chunks = 18, closed = true, widthFn?: (p: Vector3) => number): BufferGeometry[] {
  // Perfil arredondado: [espessura normalizada (-0.5..0.5), largura normalizada (-0.5..0.5), coordenada V do tecido]
  const profile: readonly (readonly [number, number, number])[] = [
    [-0.5, -0.44, -0.44], [-0.5, 0.0, 0.0], [-0.5, 0.44, 0.44],
    [-0.25, 0.5, 0.52], [0.25, 0.5, 0.52],
    [0.5, 0.44, 0.44], [0.5, 0.0, 0.0], [0.5, -0.44, -0.44],
    [0.25, -0.5, -0.52], [-0.25, -0.5, -0.52],
  ];
  // Normais de perfil (rad, binorm) para sombreamento suave idêntico nas emendas entre arcos.
  const profN: readonly (readonly [number, number])[] = [
    [-0.95, -0.31], [-1, 0], [-0.95, 0.31],
    [-0.45, 0.89], [0.45, 0.89],
    [0.95, 0.31], [1, 0], [0.95, -0.31],
    [0.45, -0.89], [-0.45, -0.89],
  ];
  const m = profile.length;
  const pts = curve.getSpacedPoints(rings);
  const totalLen = curve.getLength();
  const up = new Vector3(0, 1, 0);
  const tang = new Vector3();
  const rad = new Vector3();
  const binorm = new Vector3();
  const p = new Vector3();
  const n = new Vector3();
  const perChunk = rings / chunks;
  const out: BufferGeometry[] = [];
  for (let ch = 0; ch < chunks; ch++) {
    const start = ch * perChunk;
    const pos: number[] = [];
    const nrm: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (let k = 0; k <= perChunk; k++) {
      const i = start + k;
      const u = i / rings;
      const c = at(pts, closed ? i % rings : Math.min(i, rings));
      const prev = at(pts, closed ? (i - 1 + rings) % rings : Math.max(0, i - 1));
      const next = at(pts, closed ? (i + 1) % rings : Math.min(rings, i + 1));
      tang.copy(next).sub(prev).normalize();
      rad.crossVectors(up, tang).normalize();
      binorm.crossVectors(tang, rad).normalize();
      const width = widthFn ? widthFn(c) : 0.068 + 0.03 * Math.max(0, Math.min(1, (-c.z + 0.14) / 0.27));
      const thick = 0.011;
      for (let j = 0; j < m; j++) {
        const [rt, wt, vt] = at(profile, j);
        const [nr, nb] = at(profN, j);
        p.copy(c).addScaledVector(rad, rt * thick).addScaledVector(binorm, wt * width);
        n.copy(rad).multiplyScalar(nr).addScaledVector(binorm, nb).normalize();
        pos.push(p.x, p.y, p.z);
        nrm.push(n.x, n.y, n.z);
        uvs.push(u * totalLen, vt);
      }
    }
    for (let k = 0; k < perChunk; k++) {
      for (let j = 0; j < m; j++) {
        const jn = (j + 1) % m;
        const a = k * m + j;
        const b = (k + 1) * m + j;
        const c = (k + 1) * m + jn;
        const d = k * m + jn;
        idx.push(a, b, d, b, c, d);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    out.push(geo);
  }
  return out;
}

export const beltSquat: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f = frames[0];
  const platform = blocks(frames).find((b) => b.role === 'platform');
  if (!f || !platform) return { group: g };
  const z = platform.center[2] + platform.size[2] / 2;
  const half = Math.abs(platform.center[0]) + platform.size[0] / 2;
  const axle: Vec3 = [0, 0.35, 0.79];
  tLeg(kit, g, 0, axle[2], axle[1], half + 0.04);
  hub(kit, g, axle, X);
  for (const x of [-half, half]) {
    kit.beam(g, [x, F, z - platform.size[2] - 0.04], [x, F, axle[2] + 0.10], 0.07);
    kit.beam(g, [x, F, z - 0.11], [x, 0.68, 0.54], 0.07);
  }
  for (const s of SIDES) {
    const ends = handle(kit, g)(f.grips[s], X);
    const m = mount(ends, s);
    const end: Vec3 = [sx(s) * half, m[1], 0.58];
    kit.beam(g, m, end, 0.03);
    kit.beam(g, end, [end[0], F, 0.81], 0.065);
  }
  const lever = mover(kit, g, 0.068);
  // Contorno rente à crista ilíaca (+5 mm sobre a pele em y=0,14–0,16), livre das coxas no fundo do agachamento.
  const waist = new CatmullRomCurve3([
    [0, 0.156, 0.145],
    [-0.078, 0.154, 0.123],
    [-0.132, 0.150, 0.092],
    [-0.162, 0.146, 0.032],
    [-0.163, 0.144, -0.032],
    [-0.138, 0.142, -0.091],
    [-0.084, 0.140, -0.119],
    [0, 0.140, -0.111],
    [0.084, 0.140, -0.119],
    [0.138, 0.142, -0.091],
    [0.163, 0.144, -0.032],
    [0.162, 0.146, 0.032],
    [0.132, 0.150, 0.092],
    [0.078, 0.154, 0.123],
  ].map((point) => new Vector3(...point)), true);
  const beltGroup = new Group();
  g.add(beltGroup);
  const beltMat = kit.mat('rubber', 4);
  for (const arc of beltGeometries(waist)) kit.mesh(kit.geo(arc), beltMat, beltGroup);
  const dRing = kit.mesh(kit.geo(new TorusGeometry(0.022, 0.0048, 10, 24)), kit.mat('chrome'), beltGroup);
  dRing.position.set(0, 0.146, 0.156);
  dRing.rotation.x = Math.PI * 0.15;
  const anchorLocal: Vec3 = [0, 0.134, 0.160];
  const armLength = 0.70;
  const chainLength = 0.55;
  const linkShape = kit.geo(new TorusGeometry(0.012, 0.0028, 6, 12));
  const chainMaterial = kit.mat('chrome');
  const links = Array.from({ length: 30 }, () => kit.mesh(linkShape, chainMaterial, g));
  const crossbar = mover(kit, g, 0.045);
  const weights = SIDES.map(() => horn(kit, g));
  return {
    group: g,
    update(frame) {
      const pel = must(frame.pose.world, 'pelvis', 'segmento');
      beltGroup.position.set(pel.position[0], pel.position[1], pel.position[2]);
      beltGroup.quaternion.set(pel.rotation[0], pel.rotation[1], pel.rotation[2], pel.rotation[3]);
      const center = pointToWorld(frame.pose, 'pelvis', anchorLocal);
      // A ponta é a interseção dos arcos do braço rígido e da corrente esticada.
      const d = sub(center, axle);
      const distance = length(d);
      const axis = normalize(d);
      const along = (armLength ** 2 - chainLength ** 2 + distance ** 2) / (2 * distance);
      const across = Math.sqrt(Math.max(0, armLength ** 2 - along ** 2));
      const tip = add(add(axle, scale(axis, along)), scale([0, axis[2], -axis[1]], across));
      lever(axle, tip);
      links.forEach((link, i) => {
        link.position.set(...lerp(center, tip, (i + 0.5) / links.length));
        link.rotation.set(Math.atan2(tip[2] - center[2], tip[1] - center[1]), 0, 0);
        if (i % 2) link.rotateY(Math.PI / 2);
      });
      const load = lerp(axle, tip, 0.24);
      crossbar(add(load, [-0.5, 0, 0]), add(load, [0.5, 0, 0]));
      SIDES.forEach((s, i) => at(weights, i)(add(load, [sx(s) * 0.56, 0, 0]), [sx(s), 0, 0]));
    },
  };
};

export const ghdBench: StationBuilder = (ctx, params) => {
  const { kit, frames } = ctx;
  const { group } = flatBench(ctx, params);
  const center = find(frames[0], 'pad')?.centers[0];
  if (center) {
    const [x, y, z] = center;
    const g = new Group();
    group.add(g);
    tLeg(kit, g, x, z, y, 0.28);
    kit.beam(g, [x, F, z], [x, F, z + 0.45], 0.07);
    const plate = blocks(frames).find((block) => block.role === 'platform');
    if (plate) kit.beam(g, [x, y - 0.16, z], toWorld(plate, [0, -plate.size[1] / 2, 0]), 0.055);
  }
  return { group };
};

/**
 * Elevação pélvica na máquina (arquitetura Nautilus Glute Drive): encosto basculante montado sobre eixo central traseiro,
 * longarina rígida contínua levando o eixo horizontal das anilhas sob o quadril (subindo com a extensão), cinta pélvica
 * ancorada na barra móvel e montantes laterais inclinados com pegadores verticais no topo.
 */
export const hipThrustMachine: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f = frames[0];
  const back = f && movingBlock(f, 'back');
  const platform = blocks(frames).find((block) => block.role === 'platform');
  if (!f || !back || !platform) return { group: g };

  // Pivô central sob a parte média do encosto (Fig. 6/8 do manual Glute Drive).
  const pivY = 0.545;
  const pivZ = -0.19;
  const sideX = 0.36;
  const rearZ = -0.52;
  const frontZ = platform.center[2] + 0.14;

  // Base fixa no chão: longarinas laterais, travessa traseira, travessa sob os montantes e apoios da plataforma.
  for (const s of SIDES) {
    const x = sx(s);
    const sxSide = x * sideX;
    kit.beam(g, [sxSide, F, rearZ], [sxSide, F, 0.50], 0.075);
    foot(kit, g, sxSide, rearZ);
    foot(kit, g, sxSide, 0.48);
    // Pilares centrais do pivô traseiro (subindo direto da base até os mancais do eixo sob o encosto).
    const px = x * 0.15;
    kit.beam(g, [px, F, pivZ], [px, pivY, pivZ], 0.07);
    kit.beam(g, [px, F, pivZ], [px, F, rearZ], 0.065);
    hub(kit, g, [px, pivY, pivZ], X, 0.045, 0.06);
    // Montante lateral inclinado para trás a partir da base (passando à frente da barra de anilhas), com pegador direto no topo.
    const p = f.grips[s];
    const [base] = handle(kit, g)(p, normalize([0, 1, -0.28]));
    const topCap: Vec3 = [p[0], base[1] - 0.02, base[2] + 0.008];
    const uprightBase: Vec3 = [sxSide, F, 0.44];
    kit.beam(g, uprightBase, topCap, 0.068);
    kit.rod(g, topCap, base, 0.02, 'steel');
    // Tirante traseiro ligando o montante à longarina lateral.
    kit.beam(g, [sxSide, F, 0.14], lerp(uprightBase, topCap, 0.42), 0.055);
  }
  kit.beam(g, [-sideX, F, rearZ], [sideX, F, rearZ], 0.07);
  kit.beam(g, [-sideX, F, 0.44], [sideX, F, 0.44], 0.07);
  kit.beam(g, [-0.15, F, pivZ], [0.15, F, pivZ], 0.065);
  // Eixo cromado fixo do pivô central atravessando os dois pilares traseiros.
  kit.rod(g, [-0.21, pivY, pivZ], [0.21, pivY, pivZ], 0.024, 'chrome');
  // Apoio em T da plataforma dos pés (elevada e conectada à travessa dianteira).
  kit.beam(g, [0, F, 0.44], [0, F, frontZ - 0.1], 0.075);
  cross_(kit, g, 0, frontZ - 0.1, 0.42);
  for (const s of SIDES) {
    const x = sx(s) * 0.24;
    kit.beam(g, [x, F, frontZ - 0.1], [x, platform.center[1] - platform.size[1] / 2, platform.center[2]], 0.06);
  }

  // Conjunto móvel único (encosto + extensão da longarina sob o quadril + barra horizontal de anilhas, Fig. 5).
  const spines = SIDES.map(() => mover(kit, g, 0.05));
  const pivots = SIDES.map(() => mover(kit, g, 0.048));
  const barCollar = mover(kit, g, 0.06);
  const weightBar = kit.tube(g, 'chrome');
  const plates = SIDES.map(() => kit.mesh(kit.geo(plateGeometry(0.36, 0.038)), kit.mat('iron'), g));
  const collars = SIDES.map(() => kit.tube(g, 'steel'));
  const beltLoops = SIDES.map(() => kit.mesh(kit.geo(new TorusGeometry(0.022, 0.0045, 8, 20)), kit.mat('chrome'), g));
  const strapSides = SIDES.map(() => kit.tube(g, 'rubber'));

  // Cinta pélvica frontal (tecido nylon fosco com costura dupla) ligada às laterais da barra móvel.
  const lapCurve = new CatmullRomCurve3([
    [0.168, 0.078, 0.035],
    [0.132, 0.088, 0.102],
    [0.072, 0.094, 0.136],
    [0, 0.096, 0.148],
    [-0.072, 0.094, 0.136],
    [-0.132, 0.088, 0.102],
    [-0.168, 0.078, 0.035],
  ].map((pt) => new Vector3(...pt)), false);
  const beltGroup = new Group();
  g.add(beltGroup);
  const beltMat = kit.mat('rubber', 4);
  for (const arc of beltGeometries(lapCurve, 32, 8, false, () => 0.085)) kit.mesh(kit.geo(arc), beltMat, beltGroup);
  const buckle = kit.mesh(kit.geo(padGeometry(0.06, 0.072, 0.018, 0.004)), kit.mat('steel'), beltGroup);
  buckle.position.set(0, 0.096, 0.156);

  return {
    group: g,
    update(frame) {
      const cushion = movingBlock(frame, 'back');
      if (!cushion) return;
      const pel = must(frame.pose.world, 'pelvis', 'segmento');
      beltGroup.position.set(pel.position[0], pel.position[1], pel.position[2]);
      beltGroup.quaternion.set(pel.rotation[0], pel.rotation[1], pel.rotation[2], pel.rotation[3]);

      const railY = -cushion.size[1] / 2 - 0.02;
      const barCenter = toWorld(cushion, [0, railY - 0.01, 0.39]);
      barCollar([barCenter[0] - 0.18, barCenter[1], barCenter[2]], [barCenter[0] + 0.18, barCenter[1], barCenter[2]]);
      stretch(weightBar, [-0.64, barCenter[1], barCenter[2]], [0.64, barCenter[1], barCenter[2]], 0.024);

      SIDES.forEach((s, i) => {
        const x = sx(s);
        // Longarina contínua do topo das costas até o mancal da barra de anilhas sob o quadril.
        const backTop = toWorld(cushion, [x * 0.15, railY, -0.20]);
        const barJoint = toWorld(cushion, [x * 0.15, railY - 0.01, 0.39]);
        const mid = toWorld(cushion, [x * 0.15, railY, 0]);
        at(spines, i)(backTop, barJoint);
        at(pivots, i)([x * 0.15, pivY, pivZ], mid);
        // Anilhas e presilhas montadas nas duas pontas externas da barra horizontal móvel.
        orient(at(plates, i), [x * 0.49, barCenter[1], barCenter[2]], [x, 0, 0]);
        stretch(at(collars, i), [x * 0.515, barCenter[1], barCenter[2]], [x * 0.545, barCenter[1], barCenter[2]], 0.034);
        // Ancoragem lateral da cinta pélvica na barra móvel.
        const loopAt: Vec3 = [x * 0.21, barCenter[1] + 0.025, barCenter[2]];
        at(beltLoops, i).position.set(loopAt[0], loopAt[1], loopAt[2]);
        at(beltLoops, i).rotation.y = Math.PI / 2;
        const beltEnd = pointToWorld(frame.pose, 'pelvis', [x * 0.168, 0.078, 0.035]);
        stretch(at(strapSides, i), loopAt, beltEnd, 0.013);
      });
    },
  };
};

export const preacherMachine: StationBuilder = ({ frames, kit }, params) => {
  const group = new Group();
  const frame = frames[0];
  if (!frame) return { group };
  group.add(preacherBench({ frames, kit }, params).group);
  const elbow = joint(frame, 'forearm_r');
  const width = Math.abs(elbow[0]) + 0.17;
  tLeg(kit, group, 0, elbow[2], 0.16, width);
  const arms = SIDES.map((side) => {
    const p = joint(frame, `forearm_${side}`);
    const x = sx(side) * width;
    const pivot: Vec3 = [x, p[1], p[2]];
    kit.beam(group, [x, F, p[2]], pivot, 0.06);
    hub(kit, group, pivot, X);
    const lever = mover(kit, group, 0.042);
    const crossbar = mover(kit, group, 0.035);
    const grip = handle(kit, group);
    const hornAt = horn(kit, group);
    return (current: MotionFrame) => {
      const ends = grip(current.grips[side], handAxis(current, side));
      const end = mount(ends, side);
      const outer: Vec3 = [x, end[1], end[2]];
      lever(pivot, outer);
      crossbar(outer, end);
      hornAt(lerp(pivot, outer, 0.65), [sx(side), 0, 0]);
    };
  });
  return { group, update: (current) => arms.forEach((update) => update(current)) };
};

export const donkeyCalf: StationBuilder = ({ frames, kit }) => {
  const group = new Group();
  const first = frames[0];
  const pad = find(first, 'pad')?.centers[0];
  if (!first || !pad) return { group };
  const x = 0.49;
  const pivot: Vec3 = [x, pad[1] - 0.04, first.grips.r[2] + 0.18];
  tLeg(kit, group, 0, pivot[2], 0.13, x);
  kit.beam(group, [x, F, pivot[2]], pivot, 0.075);
  hub(kit, group, pivot, X);
  fixedHandles(kit, group, first, (side, end) => {
    const top: Vec3 = [sx(side) * 0.37, end[1], end[2]];
    kit.beam(group, top, [top[0], F, pivot[2]], 0.055);
    return top;
  });
  const lever = mover(kit, group, 0.058);
  const crossbar = mover(kit, group, 0.043);
  const hornAt = horn(kit, group);
  return {
    group,
    update(frame) {
      const p = find(frame, 'pad')?.centers[0];
      if (!p) return;
      const end: Vec3 = [x, p[1], p[2]];
      lever(pivot, end);
      crossbar(end, p);
      hornAt(lerp(pivot, end, 0.76), X);
    },
  };
};

export const reverseHyperMachine: StationBuilder = (ctx, params) => {
  const { kit, frames } = ctx;
  const { group } = flatBench(ctx, params);
  const f = frames[0];
  const swing = find(f, 'swing');
  if (f && swing) {
    const g = new Group();
    group.add(g);
    for (const x of [-0.32, 0.32]) {
      const [, y, z] = swing.pivot;
      kit.beam(g, [x, F, z], [x, y, z], 0.065);
      kit.beam(g, [x, F, z - 0.24], [x, F, z + 0.62], 0.07);
      hub(kit, g, [x, y, z], X);
    }
    fixedHandles(kit, g, f, (s, m) => [sx(s) * 0.24, m[1] - 0.08, m[2] - 0.16]);
  }
  return { group };
};

// ---- Panturrilha ----

export const calfStanding: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f0 = frames[0];
  const pad = find(f0, 'pad');
  const step = blocks(frames).find((e) => e.role === 'step');
  if (!f0 || !pad || pad.centers.length < 2) return { group: g };
  const c0 = pad.centers[0] ?? [0, 1.5, 0];
  const zU = c0[2] - 0.3;
  const W = 0.32;
  const H = 2.15;
  for (const s of [-1, 1]) {
    kit.beam(g, [s * W, F, zU], [s * W, H, zU], 0.08);
    kit.beam(g, [s * W, F, zU - 0.3], [s * W, F, (step?.center[2] ?? c0[2]) + 0.12], 0.08);
  }
  kit.beam(g, [-W, H, zU], [W, H, zU], 0.08);
  kit.beam(g, [-W, 0.25, zU], [W, 0.25, zU], 0.06);
  cross_(kit, g, 0, zU - 0.3, W + 0.04);
  if (step) cross_(kit, g, 0, step.center[2] + 0.12, W + 0.04);
  // Pilha atrás, ligada ao carro por uma haste rígida: sobe junto com as ombreiras.
  const zS = zU - 0.32;
  const stack = weightStack(kit, g, 1.6);
  stack.root.position.set(0, 0, zS);
  stack.root.rotation.y = Math.PI;
  const link = mover(kit, g, 0.05);
  const stem = mover(kit, g, 0.02, 'chrome');
  const carriage = mover(kit, g, 0.07);
  const sleeves = SIDES.map(() => kit.mesh(kit.geo(padGeometry(0.12, 0.16, 0.12, 0.01)), kit.mat('steel'), g));
  const arms = SIDES.map(() => mover(kit, g, 0.05));
  const stems = SIDES.map(() => mover(kit, g, 0.03));
  const grips = SIDES.map(() => handle(kit, g));
  return {
    group: g,
    update(f) {
      const p = find(f, 'pad');
      if (!p) return;
      const y = (p.centers[0] ?? c0)[1];
      carriage([-W - 0.05, y, zU], [W + 0.05, y, zU]);
      const lift = Math.max(0, y - c0[1]);
      stack.lift(lift);
      link([0, y, zU], [0, y, zS]);
      stem([0, y, zS], [0, stack.top + lift, zS]);
      SIDES.forEach((s, i) => {
        const c = p.centers[i] ?? c0;
        sleeves[i]?.position.set(sx(s) * W, y, zU);
        const outer: Vec3 = [c[0] + sx(s) * 0.1, c[1], c[2]];
        const from: Vec3 = [sx(s) * W, y, zU];
        arms[i]?.(from, outer);
        const ends = grips[i]?.(f.grips[s], handAxis(f, s));
        if (ends) stems[i]?.(mount(ends, s), lerp(from, outer, 0.6));
      });
    },
  };
};

export const calfSeated: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f0 = frames[0];
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  const step = all.find((e) => e.role === 'step');
  const c0 = find(f0, 'pad')?.centers[0];
  if (!f0 || !seat || !step || !c0) return { group: g };
  // Como as compactas de anilha (Body-Solid PSC-43X): o braço gira num eixo logo abaixo do assento, corre para a frente
  // entre as pernas e leva o poste dos rolos dos joelhos e, na ponta, o pino das anilhas; descansa num batente na frente.
  const sz = seat.center[2];
  const P: Vec3 = [0, seat.center[1] - seat.size[1] / 2 - 0.04, sz];
  const h = c0[1] - P[1];
  const zH = step.center[2] + 0.32;
  const front = zH + 0.1;
  const rear = sz - 0.12;
  kit.beam(g, [0, F, rear], [0, F, front], 0.07);
  cross_(kit, g, 0, rear, 0.26);
  cross_(kit, g, 0, front, 0.3);
  kit.beam(g, [0, F, sz], [0, P[1] - 0.03, sz], 0.07);
  for (const s of [-1, 1]) kit.beam(g, [s * 0.04, P[1] - 0.05, sz], [s * 0.04, P[1] + 0.01, sz], 0.012);
  hub(kit, g, P, X, 0.022, 0.1);
  kit.beam(g, [0, F, step.center[2]], [0, step.center[1] - step.size[1] / 2, step.center[2]], 0.05);
  const stop: Vec3 = [0, P[1] - 0.04, zH - 0.12];
  kit.beam(g, [0, F, stop[2]], stop, 0.05);
  kit.mesh(kit.geo(padGeometry(0.06, 0.02, 0.06, 0.008)), kit.mat('rubber'), g).position.set(0, stop[1] + 0.005, stop[2]);
  const arm = mover(kit, g, 0.055);
  const post = mover(kit, g, 0.045);
  const horn = kit.tube(g, 'chrome');
  const plates = [0, 1].map(() => kit.mesh(kit.geo(plateGeometry(0.4, 0.035)), kit.mat('iron'), g));
  const rod = kit.tube(g, 'chrome');
  const grips = SIDES.map(() => handle(kit, g));
  const stems = SIDES.map(() => mover(kit, g, 0.028));
  return {
    group: g,
    update(f) {
      const c = find(f, 'pad')?.centers[0];
      if (!c) return;
      const Q: Vec3 = [0, c[1] - h, c[2]];
      const d = sub(Q, P);
      const E = add(P, scale(d, (zH - P[2]) / (d[2] || 1)));
      arm(add(P, scale(normalize(d), -0.08)), E);
      post(Q, [0, c[1], c[2]]);
      stretch(rod, [-0.25, c[1], c[2]], [0.25, c[1], c[2]], 0.014);
      stretch(horn, add(E, [0, -0.05, 0]), add(E, [0, 0.28, 0]), 0.024);
      plates.forEach((pl, i) => orient(pl, [E[0], E[1] + 0.05 + i * 0.037, E[2]], [0, 1, 0]));
      SIDES.forEach((s, i) => {
        const ends = grips[i]?.(f.grips[s], handAxis(f, s));
        if (ends) stems[i]?.(ends[0][1] < ends[1][1] ? ends[0] : ends[1], [sx(s) * 0.12, c[1] + 0.02, c[2]]);
      });
    },
  };
};

// ---- Abdutora ----

export const hipAbductor: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f0 = frames[0];
  const fl = frames[frames.length - 1];
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  if (!f0 || !fl || !seat) return { group: g };
  const ch = chair(kit, g, seat, all.find((e) => e.role === 'back'));
  // Abdução: o joelho abre de u = 0 para u = 1 e o apoio fica por fora; adução, por dentro.
  const abd = Math.abs(joint(fl, 'shank_r')[0]) > Math.abs(joint(f0, 'shank_r')[0]);
  const yA = ch.low - 0.07;
  const hips = SIDES.map((s) => joint(f0, `thigh_${s}`));
  for (const h of hips) {
    kit.rod(g, [h[0], yA - 0.06, h[2]], [h[0], ch.low, h[2]], 0.03, 'chrome');
    hub(kit, g, [h[0], yA, h[2]], [0, 1, 0], 0.045, 0.06);
  }
  kit.beam(g, [hips[0]?.[0] ?? -0.1, ch.low - 0.01, hips[0]?.[2] ?? 0], [hips[1]?.[0] ?? 0.1, ch.low - 0.01, hips[1]?.[2] ?? 0], 0.06);
  // Pegadores: ao lado do assento, ou num quadro à frente (inclinada).
  fixedHandles(kit, g, f0, (s, m) => (m[2] > seat.center[2] + seat.size[2] ? [m[0], F, m[2] + 0.02] : [sx(s) * 0.17, ch.low - 0.02, m[2]]));
  const lean = f0.grips.r[2] > seat.center[2] + seat.size[2];
  if (lean) {
    kit.beam(g, [-Math.abs(f0.grips.r[0]), F, f0.grips.r[2] + 0.02], [Math.abs(f0.grips.r[0]), F, f0.grips.r[2] + 0.02], 0.06);
    kit.beam(g, [ch.x, F, ch.front], [ch.x, F, f0.grips.r[2] + 0.02], 0.08);
  }
  const zS = ch.rear - 0.32;
  const stack = stackAt(kit, g, [0, 0, zS], Math.PI, 1.3);
  const pads = SIDES.map(() => kit.mesh(kit.geo(padGeometry(0.06, 0.2, 0.17, 0.025)), kit.mat('pad', 3, 1, [0.06, 0.2, 0.17]), g));
  const plates = SIDES.map(() => kit.mesh(kit.geo(padGeometry(0.012, 0.17, 0.14, 0.004)), kit.mat('steel'), g));
  const arms = SIDES.map(() => mover(kit, g, 0.05));
  const posts = SIDES.map(() => mover(kit, g, 0.045));
  const struts = SIDES.map(() => mover(kit, g, 0.035));
  const pegs = SIDES.map(() => kit.tube(g, 'rubber'));
  const k0 = joint(f0, 'shank_r');
  return {
    group: g,
    update(f) {
      SIDES.forEach((s, i) => {
        const h = joint(f, `thigh_${s}`);
        const k = joint(f, `shank_${s}`);
        const d = normalize(sub(k, h));
        // Lado de fora do joelho, no plano horizontal.
        const out = normalize(cross([0, 1, 0], d));
        const o = dot(out, [sx(s), 0, 0]) >= 0 ? out : scale(out, -1);
        const side = abd ? o : scale(o, -1);
        const c = add(add(h, scale(d, length(sub(k, h)) * 0.86)), scale(side, abd ? 0.1 : 0.088));
        const yaw = Math.atan2(d[0], d[2]);
        const pd = pads[i];
        const pl = plates[i];
        if (pd && pl) {
          pd.position.set(c[0], c[1], c[2]);
          pd.rotation.set(0, yaw, 0);
          const back = add(c, scale(side, 0.036));
          pl.position.set(back[0], back[1], back[2]);
          pl.rotation.set(0, yaw, 0);
        }
        // Adução: a haste sobe por baixo do apoio (por dentro, as dos dois lados se cruzavam no fim).
        const behind = abd ? add(c, scale(side, 0.05)) : c;
        const elbow: Vec3 = [behind[0], yA, behind[2]];
        const hp = hips[i] ?? h;
        arms[i]?.([hp[0], yA, hp[2]], elbow);
        posts[i]?.(elbow, behind);
        // Apoio do pé no braço, sob a ponta do pé.
        const a = joint(f, `foot_${s}`);
        const peg: Vec3 = [a[0], a[1] - 0.095, a[2] + 0.07];
        struts[i]?.(elbow, add(peg, scale(side, 0.07)));
        const pg = pegs[i];
        if (pg) stretch(pg, add(peg, scale(side, 0.07)), add(peg, scale(side, -0.06)), 0.02);
      });
      const k = joint(f, 'shank_r');
      stack.set(Math.hypot(k[0] - k0[0], k[2] - k0[2]) * 0.8, [0, ch.low - 0.04, ch.rear]);
    },
  };
};

// ---- Peitoral ----

/** Centro do círculo que passa por três pontos no plano XZ (eixo vertical do braço da voadora). */
function circleXZ(a: Vec3, b: Vec3, c: Vec3): Vec3 | null {
  const d = 2 * (a[0] * (b[2] - c[2]) + b[0] * (c[2] - a[2]) + c[0] * (a[2] - b[2]));
  if (Math.abs(d) < 1e-6) return null;
  const A = a[0] ** 2 + a[2] ** 2;
  const B = b[0] ** 2 + b[2] ** 2;
  const C = c[0] ** 2 + c[2] ** 2;
  return [(A * (b[2] - c[2]) + B * (c[2] - a[2]) + C * (a[2] - b[2])) / d, 0, (A * (c[0] - b[0]) + B * (a[0] - c[0]) + C * (b[0] - a[0])) / d];
}

export const pecDeck: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f0 = frames[0];
  const fm = frames[Math.floor(frames.length / 2)];
  const fl = frames[frames.length - 1];
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  const back = all.find((e) => e.role === 'back');
  if (!f0 || !fm || !fl || !seat || !back) return { group: g };
  const ch = chair(kit, g, seat, back);
  const TOP = 1.8;
  const pivots = SIDES.map((s) => {
    const c = circleXZ(f0.grips[s], fm.grips[s], fl.grips[s]);
    const sh = joint(f0, `upperarm_${s}`);
    return c && Math.hypot(c[0] - sh[0], c[2] - sh[2]) < 0.25 ? ([c[0], TOP, c[2]] as Vec3) : ([sh[0], TOP, sh[2]] as Vec3);
  });
  // Coluna atrás do encosto (ou à frente do apoio do peito, no inverso), topo até os eixos sobre os ombros.
  const post = toWorld(back, [0, 0, -back.size[2] / 2 - 0.12]);
  const away = Math.sign(post[2] - seat.center[2]) || -1;
  const zC = post[2];
  // No inverso os joelhos ficam dos lados da coluna: poste central único e pé da base à frente das pontas dos pés.
  const reverse = away > 0;
  const postX = reverse ? 0 : 0.12;
  for (const s of reverse ? [0] : [-1, 1]) {
    kit.beam(g, [s * postX, F, zC], [s * postX, TOP + 0.08, zC], reverse ? 0.1 : 0.08);
  }
  kit.beam(g, [-0.16, TOP + 0.08, zC], [0.16, TOP + 0.08, zC], 0.08);
  const zFoot = zC + (reverse ? 0.24 : 0);
  kit.beam(g, [ch.x, F, ch.rear], [ch.x, F, zFoot], 0.08);
  cross_(kit, g, 0, zFoot, 0.3);
  for (const [i, p] of pivots.entries()) {
    const s = SIDES[i] ?? 'r';
    kit.beam(g, [sx(s) * postX, TOP + 0.08, zC], [p[0], TOP + 0.08, p[2]], 0.07);
    orient(kit.mesh(kit.geo(rod(0.045, 0.1, 24)), kit.mat('chrome'), g), p, [0, 1, 0]);
  }
  const pR = pivots[0] ?? [0, TOP, 0];
  const pL = pivots[1] ?? [0, TOP, 0];
  kit.beam(g, [pR[0], TOP + 0.08, pR[2]], [pL[0], TOP + 0.08, pL[2]], 0.06);
  const zS = zC + away * 0.32;
  const stack = stackAt(kit, g, [0, 0, zS], away < 0 ? Math.PI : 0, 1.6);
  const arms = SIDES.map(() => mover(kit, g, 0.06));
  const drops = SIDES.map(() => mover(kit, g, 0.045));
  const grips = SIDES.map(() => handle(kit, g));
  const ang = (f: MotionFrame) => Math.atan2(f.grips.r[0] - pR[0], f.grips.r[2] - pR[2]);
  const a0 = ang(f0);
  return {
    group: g,
    update(f) {
      SIDES.forEach((s, i) => {
        const p = pivots[i] ?? pR;
        const ends = grips[i]?.(f.grips[s], handAxis(f, s));
        if (!ends) return;
        const m = mount(ends, s);
        const q: Vec3 = [m[0], TOP - 0.02, m[2]];
        arms[i]?.([p[0], TOP - 0.02, p[2]], q);
        drops[i]?.(q, m);
      });
      stack.set(Math.abs(ang(f) - a0) * 0.22, [0, TOP + 0.05, zC]);
    },
  };
};

export const chestPress: StationBuilder = ({ frames, kit }, params) => {
  const g = new Group();
  const f0 = frames[0];
  const fl = frames[frames.length - 1];
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  const back = all.find((e) => e.role === 'back');
  if (!f0 || !fl || !seat || !back) return { group: g };
  const ch = chair(kit, g, seat, back);
  // Alavancas penduradas num eixo alto à frente, sobre o meio do curso: a pegada anda num arco raso.
  const pY = params.pivotY ?? 2.15;
  const pZ = params.pivotZ ?? (f0.grips.r[2] + fl.grips.r[2]) / 2;
  const half = Math.abs(f0.grips.r[0]) + 0.07;
  const zB = toWorld(back, [0, back.size[1] / 2, -back.size[2] / 2])[2] - 0.12;
  for (const s of [-1, 1]) {
    kit.beam(g, [s * half, F, zB], [s * half, pY + 0.06, zB], 0.09);
    kit.beam(g, [s * half, pY + 0.06, zB], [s * (half + 0.05), pY + 0.06, pZ], 0.08);
    hub(kit, g, [s * (half + 0.05), pY, pZ], X, 0.055, 0.1);
    cross_(kit, g, s * half, zB, 0.12);
  }
  kit.beam(g, [-half, pY + 0.1, zB], [half, pY + 0.1, zB], 0.08);
  kit.beam(g, [-half - 0.05, pY + 0.1, pZ], [half + 0.05, pY + 0.1, pZ], 0.07);
  kit.beam(g, [-half, F, zB], [half, F, zB], 0.07);
  kit.beam(g, [ch.x, F, ch.rear], [ch.x, F, zB], 0.08);
  // Pilha atrás do encosto, cabo até o meio do eixo alto.
  const stack = stackAt(kit, g, [0, 0, zB - 0.3], Math.PI, 1.7);
  // Alavanca em tubo do cubo direto ao topo do montante do pegador (o caminho do clipe é o arco em volta do eixo).
  const levers = SIDES.map(() => kit.tube(g, 'steel'));
  const grips = SIDES.map(() => dualHandle(kit, g));
  return {
    group: g,
    update(f) {
      SIDES.forEach((s, i) => {
        const top = grips[i]?.(f.grips[s], handAxis(f, s), s);
        const lever = levers[i];
        if (top && lever) stretch(lever, [sx(s) * (half + 0.05), pY, pZ], top, 0.028);
      });
      stack.set(length(sub(f.grips.r, f0.grips.r)) * 0.6, [0, pY + 0.1, pZ]);
    },
  };
};

export const tbarRow: StationBuilder = ({ frames, kit }, params) => {
  const g = new Group();
  const first = frames[0];
  const all = blocks(frames);
  const chest = all.find((e) => e.role === 'back' || e.role === 'bench');
  const plat = all.find((e) => e.role === 'platform');
  if (!first || !chest) return { group: g };
  const [x] = chest.center;
  const pivot: Vec3 = [x, params.pivotY ?? 0.2, params.pivotZ ?? -0.86];
  const L_M = params.armLen ?? 1.32;
  const H_BAR = params.handleRise ?? 0.08;
  const L_END = params.endLen ?? 1.44;
  const m0 = lerp(first.grips.r, first.grips.l, 0.5);
  const theta0 = Math.atan2(m0[1] - pivot[1], m0[2] - pivot[2]) - Math.atan2(H_BAR, L_M);
  const frontZ = params.frontZ ?? pivot[2] + L_END * Math.cos(theta0) + 0.02;
  const catchZ = params.catchZ ?? frontZ - 0.08;
  // Duas colunas laterais fora do canal central (x = ±0.095) para a alavanca passar livremente entre elas.
  const RAIL_X = 0.095;
  const baseRearZ = pivot[2];
  cross_(kit, g, x, catchZ + 0.06, 0.36);
  cross_(kit, g, x, baseRearZ, 0.34);
  for (const s of [-1, 1]) {
    const rx = x + s * RAIL_X;
    const padTop = toWorld(chest, [s * RAIL_X, chest.size[1] * 0.3, chest.size[2] * 0.5 + 0.025]);
    const padBot = toWorld(chest, [s * RAIL_X, -chest.size[1] * 0.36, chest.size[2] * 0.5 + 0.025]);
    kit.beam(g, [rx, F, catchZ + 0.06], [rx, F, baseRearZ], 0.055);
    // Coluna frontal inclinada e coluna traseira de suporte do estofado.
    kit.beam(g, [rx, F, catchZ - 0.2], padTop, 0.052);
    kit.beam(g, [rx, F, baseRearZ + 0.2], padBot, 0.048);
    // Longarina sob o estofado do peito.
    kit.beam(g, padTop, padBot, 0.048);
    // Orelha do pivô traseiro (fora do eixo da alavanca).
    kit.beam(g, [x + s * 0.05, F, pivot[2]], [x + s * 0.05, pivot[1] + 0.02, pivot[2]], 0.04);
    if (plat) kit.beam(g, [rx, F, baseRearZ], [rx, plat.center[1] - 0.035, plat.center[2]], 0.045);
  }
  // Travessas da estrutura acima e abaixo do curso da alavanca, mantendo o canal central desobstruído.
  const topCross = toWorld(chest, [0, chest.size[1] * 0.3, chest.size[2] * 0.5 + 0.025]);
  const botCross = toWorld(chest, [0, -chest.size[1] * 0.36, chest.size[2] * 0.5 + 0.025]);
  kit.beam(g, [x - RAIL_X, topCross[1], topCross[2]], [x + RAIL_X, topCross[1], topCross[2]], 0.04);
  kit.beam(g, [x - RAIL_X, botCross[1], botCross[2]], [x + RAIL_X, botCross[1], botCross[2]], 0.04);
  // Apoio frontal de descanso da alavanca exatamente sob o ponto de repouso (u = 0).
  const leverY0 = pivot[1] + (catchZ - pivot[2]) * Math.tan(theta0);
  const bumperY = Math.max(F + 0.06, leverY0 - 0.024 - 0.015);
  for (const s of [-1, 1]) kit.beam(g, [x + s * 0.065, F, catchZ], [x + s * 0.065, bumperY, catchZ], 0.042);
  kit.rod(g, [x - 0.088, bumperY, catchZ], [x + 0.088, bumperY, catchZ], 0.016, 'rubber');
  // Eixo cromado atravessando as orelhas e o cubo da alavanca.
  hub(kit, g, pivot, X, 0.042, 0.14);

  // Conjunto móvel 100% rígido: todas as peças soldadas num único grupo que só gira em torno do eixo X do pivô.
  const arm = new Group();
  arm.position.set(pivot[0], pivot[1], pivot[2]);
  g.add(arm);
  kit.beam(arm, [0, 0, 0], [0, 0, L_END], 0.048);
  kit.beam(arm, [0, 0, L_M], [0, H_BAR, L_M], 0.038);
  const maxHalf = Math.max(...frames.map((f) => Math.max(Math.abs(f.grips.r[0]), Math.abs(f.grips.l[0])))) + 0.08;
  kit.rod(arm, [-maxHalf, H_BAR, L_M], [maxHalf, H_BAR, L_M], 0.015, 'steel');
  for (const s of [-1, 1]) {
    const gx = Math.max(0.24, maxHalf - 0.08);
    kit.rod(arm, [s * (gx - 0.075), H_BAR, L_M], [s * (gx + 0.075), H_BAR, L_M], 0.017, 'rubber');
    const cap = kit.mesh(kit.geo(ball(0.021)), kit.mat('steel'), arm);
    cap.position.set(s * (gx + 0.075), H_BAR, L_M);
    const collar = kit.mesh(kit.geo(ball(0.02)), kit.mat('steel'), arm);
    collar.position.set(s * (gx - 0.075), H_BAR, L_M);
  }
  const flange = kit.mesh(kit.geo(rod(0.044, 0.022, 24)), kit.mat('steel'), arm);
  orient(flange, [0, 0, L_END], [0, 0, 1]);
  kit.rod(arm, [0, 0, L_END], [0, 0, L_END + 0.075], 0.033, 'steel');
  kit.rod(arm, [0, 0, L_END], [0, 0, L_END + 0.24], 0.025, 'chrome');
  const plate = kit.mesh(kit.geo(plateGeometry(0.36, 0.035)), kit.mat('iron'), arm);
  orient(plate, [0, 0, L_END + 0.09], [0, 0, 1]);
  kit.rod(arm, [0, 0, L_END + 0.115], [0, 0, L_END + 0.145], 0.034, 'steel');

  const off = Math.atan2(H_BAR, L_M);
  return {
    group: g,
    update(f) {
      const m = lerp(f.grips.r, f.grips.l, 0.5);
      const theta = Math.atan2(m[1] - pivot[1], m[2] - pivot[2]) - off;
      arm.rotation.x = -theta;
    },
  };
};

export const highRow: StationBuilder = ({ frames, kit }, params) => {
  const g = new Group();
  const first = frames[0];
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  const back = all.find((e) => e.role === 'back');
  if (!first || !seat) return { group: g };
  const base = chair(kit, g, seat, back);
  const pY = params.pivotY ?? first.grips.r[1] + 0.28;
  const pZ = params.pivotZ ?? first.grips.r[2] + 0.23;
  const half = Math.abs(first.grips.r[0]) + 0.14;
  // Portal traseiro inclinado (base mais recuada que o topo), travessa no chão e rolo de coxas à frente.
  const footZ = pZ - 0.24;
  kit.beam(g, [-half, F, footZ], [half, F, footZ], 0.07);
  kit.beam(g, [base.x, F, base.front], [base.x, F, footZ], 0.08);
  kit.beam(g, [-half, pY + 0.07, pZ], [half, pY + 0.07, pZ], 0.07);
  const levers = SIDES.map((s) => {
    const p: Vec3 = [sx(s) * half, pY, pZ];
    kit.beam(g, [p[0], F, footZ], [p[0], pY + 0.07, pZ], 0.075);
    kit.beam(g, [p[0], F, footZ - 0.14], [p[0], F, footZ + 0.14], 0.055);
    hub(kit, g, p, X);
    const arm = mover(kit, g, 0.055);
    const rearArm = mover(kit, g, 0.048);
    const link = mover(kit, g, 0.032);
    const grip = handle(kit, g);
    const plate = horn(kit, g);
    return (f: MotionFrame) => {
      const m = mount(grip(f.grips[s], handAxis(f, s)), s);
      const end: Vec3 = [p[0], m[1], m[2]];
      arm(p, end);
      link(end, m);
      // Contrapeso/pino de anilhas atrás e acima do pivô (prolongamento oposto ao braço frontal).
      const dx = p[0] - end[0], dy = p[1] - end[1], dz = p[2] - end[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      const tail: Vec3 = [p[0] + (dx / len) * 0.34, p[1] + (dy / len) * 0.34, p[2] + (dz / len) * 0.34];
      rearArm(p, tail);
      plate(tail, [sx(s), 0, 0]);
    };
  });
  return { group: g, update: (f) => levers.forEach((lever) => lever(f)) };
};

export const lateralRaiseMachine: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const first = frames[0];
  const seat = blocks(frames).find((e) => e.role === 'seat');
  if (!first || !seat) return { group: g };
  const base = chair(kit, g, seat);
  const pZ = seat.center[2] - 0.35;
  const stack = stackAt(kit, g, [base.x, 0, pZ - 0.28], Math.PI, 1.42);
  kit.beam(g, [base.x, F, base.rear], [base.x, F, pZ - 0.28], 0.07);
  const pad = find(first, 'pad');
  const levers = SIDES.map((s, i) => {
    const sh = joint(first, `upperarm_${s}`);
    const p: Vec3 = [sh[0], sh[1], pZ];
    tLeg(kit, g, p[0], pZ, p[1], 0.11);
    hub(kit, g, p, [0, 0, 1]);
    const arm = mover(kit, g, 0.044);
    const axle = mover(kit, g, 0.026, 'chrome');
    const grip = pad ? undefined : handle(kit, g);
    return (f: MotionFrame) => {
      const c = find(f, 'pad')?.centers[i];
      const ends = grip?.(f.grips[s], handAxis(f, s));
      const m = c ? add(c, [sx(s) * 0.09, 0, 0]) : ends && mount(ends, s);
      if (!m) return 0;
      const end: Vec3 = [m[0], m[1], pZ];
      arm(p, end);
      axle(end, m);
      const initial = pad?.centers[i] ?? first.grips[s];
      return Math.abs((c ?? f.grips[s])[1] - initial[1]);
    };
  });
  return {
    group: g,
    update(f) {
      const lift = Math.max(...levers.map((lever) => lever(f)));
      stack.set(lift * 0.55, [base.x, 1.48, pZ]);
    },
  };
};

export const landmineBase: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const p = find(frames[0], 'barbell')?.pivot;
  if (!p) return { group: g };
  const [x, y, z] = p;
  const plate = kit.mesh(kit.geo(padGeometry(0.31, 0.035, 0.27, 0.012)), kit.mat('iron'), g);
  plate.position.set(x, 0.0175, z);
  kit.beam(g, [x, 0.035, z], p, 0.065);
  hub(kit, g, p, X, 0.037, 0.11);
  for (const dx of [-0.125, 0.125]) for (const dz of [-0.1, 0.1]) {
    orient(kit.mesh(kit.geo(rod(0.01, 0.012, 6)), kit.mat('steel'), g), [x + dx, 0.038, z + dz], [0, 1, 0]);
  }
  kit.mesh(kit.geo(ball(0.035)), kit.mat('chrome'), g).position.set(x, y, z);
  return { group: g };
};

export const neutralPullup: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const first = frames[0];
  if (!first) return { group: g };
  const y = first.grips.r[1];
  const z = first.grips.r[2] + 0.24;
  const width = Math.abs(first.grips.r[0]) + 0.45;
  kit.beam(g, [-width, y, z], [width, y, z], 0.065);
  for (const s of SIDES) {
    const [x, h, depth] = first.grips[s];
    const post = sx(s) * width;
    kit.rod(g, [x, h, z], [x, h, depth - 0.12], 0.016);
    kit.beam(g, [post, F, z], [post, y + 0.05, z], 0.075);
    kit.beam(g, [post, F, z - 0.54], [post, F, z + 0.44], 0.055);
    for (const dz of [-0.5, 0.4]) kit.beam(g, [post, y * 0.5, z], [post, F, z + dz], 0.044);
  }
  return { group: g };
};

export const shoulderPress: StationBuilder = ({ frames, kit }, params) => {
  const g = new Group();
  const f0 = frames[0];
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  const back = all.find((e) => e.role === 'back');
  if (!f0 || !seat || !back) return { group: g };
  const ch = chair(kit, g, seat, back);
  // Eixo atrás do encosto, na altura das mãos embaixo: as alavancas passam por fora dos ombros.
  const pY = params.pivotY ?? f0.grips.r[1];
  const pZ = params.pivotZ ?? -1.05;
  const half = Math.abs(f0.grips.r[0]) + 0.06;
  for (const s of [-1, 1]) {
    kit.beam(g, [s * half, F, pZ], [s * half, pY + 0.05, pZ], 0.09);
    hub(kit, g, [s * (half + 0.02), pY, pZ], X, 0.055, 0.1);
    cross_(kit, g, s * half, pZ, 0.12);
  }
  kit.beam(g, [-half, pY - 0.2, pZ], [half, pY - 0.2, pZ], 0.08);
  kit.beam(g, [-half, F, pZ], [half, F, pZ], 0.07);
  kit.beam(g, [ch.x, F, ch.rear], [ch.x, F, pZ], 0.08);
  const levers = SIDES.map(() => mover(kit, g, 0.06));
  const links = SIDES.map(() => mover(kit, g, 0.04));
  const horns = SIDES.map(() => horn(kit, g));
  const grips = SIDES.map(() => handle(kit, g));
  return {
    group: g,
    update(f) {
      SIDES.forEach((s, i) => {
        const ends = grips[i]?.(f.grips[s], handAxis(f, s));
        if (!ends) return;
        const m = mount(ends, s);
        const out: Vec3 = [m[0] + sx(s) * 0.07, m[1], m[2]];
        const p: Vec3 = [sx(s) * (half + 0.02), pY, pZ];
        levers[i]?.(p, out);
        links[i]?.(out, m);
        horns[i]?.(lerp(p, out, 0.22), [sx(s), 0, 0]);
      });
    },
  };
};

// ---- Agachamentos e leg press ----

/** Ombreiras ligadas a um ponto do trenó/braço, com os pegadores logo à frente delas. */
function shoulderPads(kit: GearKit, g: Group) {
  const arms = SIDES.map(() => mover(kit, g, 0.05));
  const stems = SIDES.map(() => mover(kit, g, 0.03));
  const grips = SIDES.map(() => handle(kit, g));
  return (f: MotionFrame, from: (s: Side) => Vec3) => {
    const p = find(f, 'pad');
    if (!p) return;
    SIDES.forEach((s, i) => {
      const c = p.centers[i];
      if (!c) return;
      const outer: Vec3 = [c[0] + sx(s) * 0.1, c[1], c[2]];
      const a = from(s);
      arms[i]?.(a, outer);
      const ends = grips[i]?.(f.grips[s], handAxis(f, s));
      if (ends) stems[i]?.(mount(ends, s), lerp(a, outer, 0.7));
    });
  };
}

/** Base da plataforma (ou cunha) dos pés: duas longarinas no chão de `zBack` até a frente dela e um pé em cada canto. */
function platformStand(kit: GearKit, g: Group, plate: Block | undefined, zBack: number) {
  const zF = plate ? plate.center[2] + plate.size[2] / 2 : 0.6;
  for (const s of [-1, 1]) kit.beam(g, [s * 0.26, F, zBack], [s * 0.26, F, zF], 0.08);
  kit.beam(g, [-0.3, F, zF], [0.3, F, zF], 0.07);
  cross_(kit, g, 0, zF, 0.32);
  if (!plate) return;
  for (const [x, z] of [[-0.25, -0.4], [0.25, -0.4], [-0.25, 0.4], [0.25, 0.4]] as const) {
    const p = toWorld(plate, [x, -plate.size[1] / 2, z * plate.size[2]]);
    kit.beam(g, p, [p[0], F, p[2]], 0.05);
  }
}

/** Quatro patins num par de trilhos: `t` = posição do centro ao longo do trilho (m desde `from`). */
function sled(kit: GearKit, g: Group, r: Rail) {
  const n = normalize(sub(r.to, r.from));
  const shoes = Array.from({ length: 4 }, () => kit.mesh(kit.geo(padGeometry(0.075, 0.14, 0.075, 0.012)), kit.mat('steel'), g));
  const bars = [mover(kit, g, 0.055), mover(kit, g, 0.055)];
  return {
    n,
    at: (t: number, k = 0): Vec3 => add(r.from, scale(n, t + k)),
    set(t: number) {
      [-0.18, 0.18].forEach((k, j) => {
        const c = add(r.from, scale(n, t + k));
        const a = add(c, [-r.gauge / 2, 0, 0]);
        const b = add(c, [r.gauge / 2, 0, 0]);
        orient(shoes[j * 2] as Mesh, a, n);
        orient(shoes[j * 2 + 1] as Mesh, b, n);
        bars[j]?.(a, b);
      });
    },
  };
}

export const hackSquat: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f0 = frames[0];
  const rail = find(f0, 'rail');
  if (!f0 || !rail) return { group: g };
  platformStand(kit, g, blocks(frames).find((e) => e.role === 'platform'), Math.max(rail.from[2], rail.to[2]));
  const s = sled(kit, g, rail);
  const struts = [mover(kit, g, 0.06), mover(kit, g, 0.06)];
  const horns = SIDES.map(() => horn(kit, g));
  const hornArms = SIDES.map(() => mover(kit, g, 0.05));
  const pads = shoulderPads(kit, g);
  return {
    group: g,
    update(f) {
      const back = movingBlock(f, 'back');
      if (!back) return;
      const [, bh, bd] = back.size;
      const lo = toWorld(back, [0, -bh * 0.3, -bd / 2]);
      const hi = toWorld(back, [0, bh * 0.3, -bd / 2]);
      const mid = lerp(lo, hi, 0.5);
      const t = dot(sub(mid, rail.from), s.n);
      s.set(t);
      struts[0]?.(lo, s.at(t, -0.18));
      struts[1]?.(hi, s.at(t, 0.18));
      // Chifres no alto do trenó, por fora das ombreiras.
      SIDES.forEach((sd, i) => {
        hornArms[i]?.(add(s.at(t, 0.3), [sx(sd) * (rail.gauge / 2), 0, 0]), add(s.at(t, 0.3), [sx(sd) * 0.31, 0, 0]));
        horns[i]?.(add(s.at(t, 0.3), [sx(sd) * 0.3, 0, 0]), [sx(sd), 0, 0]);
      });
      pads(f, (sd) => add(s.at(t, 0.3), [sx(sd) * (rail.gauge / 2), 0, 0]));
    },
  };
};

export const pendulum: StationBuilder = ({ frames, kit }) => {
  const g = new Group();
  const f0 = frames[0];
  const sw = find(f0, 'swing');
  const plate = blocks(frames).find((e) => e.role === 'platform');
  if (!f0 || !sw) return { group: g };
  // Base do eixo (na frente, sobre os pés) até atrás do encosto, onde fica o chifre.
  platformStand(kit, g, plate, -0.6);
  const bar = mover(kit, g, 0.07);
  const strut = mover(kit, g, 0.06);
  const horns = SIDES.map(() => horn(kit, g));
  const tails = SIDES.map(() => mover(kit, g, 0.07));
  const pads = shoulderPads(kit, g);
  return {
    group: g,
    update(f) {
      const w = find(f, 'swing');
      if (!w) return;
      bar(add(w.end, [-0.36, 0, 0]), add(w.end, [0.36, 0, 0]));
      const back = movingBlock(f, 'back');
      if (back) strut(w.end, toWorld(back, [0, 0, -back.size[2] / 2]));
      // Chifres na ponta de trás do braço, além das ombreiras.
      const k = add(w.end, scale(sub(w.end, [w.pivot[0], w.pivot[1] + 0.06, w.pivot[2]]), 0.22));
      SIDES.forEach((s, i) => {
        tails[i]?.(add(w.end, [sx(s) * 0.36, 0, 0]), add(k, [sx(s) * 0.36, 0, 0]));
        horns[i]?.(add(k, [sx(s) * 0.4, 0, 0]), [sx(s), 0, 0]);
      });
      pads(f, (s) => add(w.end, [sx(s) * 0.36, 0, 0]));
    },
  };
};

/**
 * Leg press: a chapa dos pés fica de frente para os trilhos, encostada na ponta dos pés, e o carro corre neles; dos dois
 * lados, chifres de anilha. Serve o leg press e a panturrilha nele (a chapa só anda o que a ponta do pé empurra).
 */
export const legPress: StationBuilder = ({ frames, kit }, params) => {
  const g = new Group();
  const f0 = frames[0];
  const rail = find(f0, 'rail');
  const all = blocks(frames);
  const seat = all.find((e) => e.role === 'seat');
  if (!f0 || !rail || !seat) return { group: g };
  const ch = chair(kit, g, seat, all.find((e) => e.role === 'back'));
  kit.beam(g, [ch.x, F, ch.front], [ch.x, F, Math.min(rail.from[2], rail.to[2])], 0.08);
  const step = all.find((e) => e.role === 'step');
  if (step) {
    const [x, y, z] = step.center;
    kit.beam(g, [x, F, z], [x, y, z], 0.06);
    kit.beam(g, [x, F, z], [ch.x, F, z], 0.06);
  }
  seatHandles(kit, g, f0, seat, ch.low);
  const s = sled(kit, g, rail);
  const n = s.n;
  const m = normalize(cross(X, n));
  const up = m[1] >= 0 ? m : scale(m, -1);
  const tipAlong = (f: MotionFrame) => Math.max(dot(footTip(f, 'r'), n), dot(footTip(f, 'l'), n));
  const h = dot(sub(footTip(f0, 'r'), rail.from), up);
  const T = 0.035;
  // Centro da chapa abaixo da ponta do pé (m): pé inteiro apoiado pede mais; na panturrilha o calcanhar sobra embaixo.
  const drop = params.drop ?? 0.06;
  const chapa = new Group();
  g.add(chapa);
  chapa.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(...X), new Vector3(...up), new Vector3(...n)));
  kit.mesh(kit.geo(padGeometry(0.74, 0.62, T, 0.006)), kit.mat('steel', 2, 0.03), chapa);
  for (const sd of [-1, 1]) kit.mesh(kit.geo(padGeometry(0.03, 0.62, 0.06, 0.006)), kit.mat('steel'), chapa).position.set(sd * 0.37, 0, 0.02);
  const legs = [mover(kit, g, 0.06), mover(kit, g, 0.06)];
  const horns = SIDES.map(() => horn(kit, g));
  const hornArms = SIDES.map(() => mover(kit, g, 0.05));
  return {
    group: g,
    update(f) {
      // Face da chapa = sola sob a ponta do pé (1,2 cm).
      const face = tipAlong(f) + 0.012;
      const t = face + T / 2 - dot(rail.from, n);
      const c = add(add(rail.from, scale(n, t)), scale(up, h - drop));
      chapa.position.set(c[0], c[1], c[2]);
      const tr = t + 0.08;
      s.set(tr);
      [-1, 1].forEach((sd, j) => legs[j]?.(add(c, add(scale(n, T), [sd * 0.25, 0, 0])), add(s.at(tr), [sd * (rail.gauge / 2), 0, 0])));
      // Chifres atrás da chapa, por fora dela: a anilha não cobre os pés.
      SIDES.forEach((sd, i) => {
        const base = add(s.at(tr, 0.12), scale(up, 0.1));
        hornArms[i]?.(add(base, [sx(sd) * 0.2, 0, 0]), add(base, [sx(sd) * 0.4, 0, 0]));
        horns[i]?.(add(base, [sx(sd) * 0.39, 0, 0]), [sx(sd), 0, 0]);
      });
    },
  } satisfies StationView;
};
