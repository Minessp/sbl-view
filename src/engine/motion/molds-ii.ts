/**
 * Moldes da Fase 43, sobre os de `molds.ts`:
 * - fly: adução horizontal do ombro, o braço varre um arco em torno do ombro (cabo espelhado, halteres ou máquina);
 * - raise: elevação com o cotovelo fixo num plano dado (lateral, frontal, escapular, Y), por FK do ombro;
 * - pulldown: mãos de cima da cabeça ao peito (sentado, de joelhos ou semiajoelhado);
 * - legswing: um DOF da perna direita livre, pé esquerdo ancorado (em pé, quatro apoios ou de lado);
 * - hinge: dobradiça de quadril com a carga no prumo (barra, hexagonal, halteres; uni, B-stance, sumô).
 *
 * Puro. `expandMoldAll` despacha também os quatro moldes antigos.
 */
import type { Angle, DegKeys, Equipment, MotionClip, Reach, Tempo } from '@/data/schema/motion';
import { pointToWorld } from '../kinematics/fk';
import { add, DEG, dot, scale, type Vec3 } from '../math/vec';
import { compileClip, evaluateClip } from './evaluate';
import { curlClip, expandMold, pressClip, rowClip, type CurlParams, type MoldContext, type RowParams } from './molds';

type View = MotionClip['view'];
type Base = Omit<MotionClip, 'id' | 'evidence'>;
type Pole = Vec3;

/** Ombro direito no mundo, com o clipe sem o alvo dos braços (a raiz e a pose fixa já o posicionam). */
function shoulderOf(b: Base, ctx: MoldContext): Vec3 {
  const probe = { ...b, reach: b.reach.filter((r) => r.limb !== 'arm'), id: 'probe', evidence: { source: [], confidence: 'especulativo' } } as unknown as MotionClip;
  const f = evaluateClip(compileClip(probe, ctx.sk, ctx.masses), 0);
  return pointToWorld(f.pose, 'upperarm_r', [0, 0, 0]);
}

/** Direção unitária por azimute (0 = à frente, + = para fora do lado direito) e elevação (graus, + = para cima). */
function dirOf(az: number, el: number): Vec3 {
  const a = az * DEG,
    e = el * DEG;
  return [-Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}

/** Interpolação esférica entre duas direções unitárias. */
function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const w = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  if (w < 1e-6) return a;
  const s = Math.sin(w);
  return add(scale(a, Math.sin((1 - t) * w) / s), scale(b, Math.sin(t * w) / s));
}

// ---- fly ----

export interface FlyParams {
  readonly support: 'standing' | 'seated' | 'supine' | 'incline';
  readonly recline?: number;
  readonly seatY?: number;
  readonly implement: 'cable' | 'dumbbell' | 'machine';
  /** Roldana do lado direito (a esquerda é o espelho). */
  readonly pulley?: Vec3;
  /** Direção do braço no começo (alongado) e no fim: azimute 0 = à frente, 90 = para o lado; elevação em graus. */
  readonly from: { readonly az: number; readonly el: number };
  readonly to: { readonly az: number; readonly el: number };
  /** Inclinação do plano: soma à elevação das duas pontas (de baixo para cima > 0). */
  readonly plane?: number;
  /** Ombro até a pegada (m): o cotovelo quase estendido. */
  readonly radius?: number;
  readonly pole?: Pole;
  readonly hold?: Readonly<Record<string, number>>;
  readonly loadKg?: number;
  readonly tempo: Tempo;
  readonly view: View;
}

export function flyClip(p: FlyParams, ctx: MoldContext): Base {
  const lying = p.support === 'supine' || p.support === 'incline';
  const build = (path: readonly { u: number; x: number; y: number; z: number }[]): Base =>
    pressClip({
      support: p.support,
      ...(p.recline !== undefined && { recline: p.recline }),
      ...(p.seatY !== undefined && { seatY: p.seatY }),
      implement: p.implement === 'machine' ? 'machine' : 'dumbbell',
      halfWidth: 0.3,
      path,
      pole: p.pole ?? (lying ? [-0.5, -1, 0] : [-0.3, -1, -0.6]),
      plates: 0,
      ...(p.loadKg !== undefined && { loadKg: p.loadKg }),
      hold: { forearm_pro: 60, wrist_flex: -5, ...(p.support === 'standing' ? { hip_flex: 8, knee_flex: 8 } : {}), ...p.hold },
      tempo: p.tempo,
      view: p.view,
    });
  const probe = build([
    { u: 0, x: 0.3, y: 1.3, z: 0.2 },
    { u: 1, x: 0.1, y: 1.3, z: 0.4 },
  ]);
  const S = shoulderOf(probe, ctx);
  const d0 = dirOf(p.from.az, p.from.el + (p.plane ?? 0));
  const d1 = dirOf(p.to.az, p.to.el + (p.plane ?? 0));
  const R = p.radius ?? 0.56;
  const path = [0, 0.25, 0.5, 0.75, 1].map((u) => {
    const g = add(S, scale(slerp(d0, d1, u), R));
    return { u, x: -g[0], y: g[1], z: g[2] };
  });
  const b = build(path);
  if (p.implement === 'cable') {
    const rest: Base = { ...b };
    delete rest.grip;
    return {
      ...rest,
      equipment: [...b.equipment.filter((e) => e.kind !== 'dumbbell'), { kind: 'cable', pulley: p.pulley ?? [-1.3, 1.7, -0.25], handle: 'single', mirror: true }],
      load: { kind: 'cable' },
    };
  }
  if (p.implement === 'machine') return { ...b, equipment: b.equipment.map((e) => (e.kind === 'station' ? { ...e, id: 'pec_deck' as const } : e)) };
  return b;
}

// ---- raise ----

export interface RaiseParams {
  readonly support: 'standing' | 'seated' | 'incline';
  readonly recline?: number;
  readonly seatY?: number;
  readonly side?: 'both' | 'r';
  readonly implement: 'dumbbell' | 'cable';
  readonly pulley?: Vec3;
  /** Cuff em vez do pegador, ancorado ao antebraço da direita. */
  readonly wristCuff?: 0 | 1;
  /** Plano do movimento, em graus a partir do sagital: 0 = à frente, 90 = lateral; escapular ~ 60, Y ~ 135. */
  readonly plane: number;
  /** Elevação do braço (graus) em u = 0 e u = 1, contada da vertical do mundo. */
  readonly range: readonly [number, number];
  /** Cotovelo fixo (graus). */
  readonly elbow: number;
  readonly pronation: number;
  /** Rotação do ombro (polegar para cima no Y). */
  readonly rot?: number;
  /** Inclinação do tronco à frente (graus), em pé. */
  readonly lean?: number;
  readonly hold?: Readonly<Record<string, number>>;
  readonly tempo: Tempo;
  readonly view: View;
}

export function raiseClip(p: RaiseParams): Base {
  const side = p.side ?? 'both';
  const sfx = side === 'r' ? '_r' : '';
  const pitch = p.support === 'incline' ? -(p.recline ?? 45) : (p.lean ?? 0);
  const curl: CurlParams = {
    support: p.support,
    side,
    ...(p.seatY !== undefined && { seatY: p.seatY }),
    ...(p.recline !== undefined && { recline: p.recline }),
    ...(p.lean !== undefined && { lean: p.lean }),
    elbow: [p.elbow, p.elbow],
    arm: { flex: 0, abd: 0, ...(p.rot !== undefined && { rot: p.rot }) },
    pronation: p.pronation,
    implement: p.implement === 'cable' ? { kind: 'cable', pulley: p.pulley ?? [-1.3, 0.2, 0], handle: 'single' } : { kind: 'dumbbell' },
    hold: { ...(p.lean ? { knee_flex: p.lean * 0.15 } : {}), ...p.hold },
    tempo: p.tempo,
    view: p.view,
  };
  const b = curlClip(curl);
  const sin = Math.sin(p.plane * DEG),
    cos = Math.cos(p.plane * DEG);
  const track = (dof: string, f: (th: number) => number, off = 0) => ({
    dof: `${dof}${sfx}`,
    keys: [
      { u: 0, deg: f(p.range[0]) + off },
      { u: 1, deg: f(p.range[1]) + off },
    ],
  });
  return {
    ...b,
    equipment: b.equipment.map((part) => (part.kind === 'cable' && p.wristCuff ? { ...part, wristCuff: p.wristCuff } : part)),
    tracks: [
      ...b.tracks.filter((t) => !t.dof.startsWith('shoulder_')),
      track('shoulder_abd', (th) => th * sin),
      track('shoulder_flex', (th) => th * cos, pitch),
      track('clav_elev', (th) => (th / 90) * 10),
      track('scap_uprot', (th) => (th / 90) * 18),
    ],
  };
}

// ---- pulldown ----

export interface PulldownParams extends Omit<RowParams, 'seatY' | 'hipFlex' | 'feet' | 'pitch'> {
  readonly stance: 'seated' | 'kneeling' | 'half_kneeling';
  readonly seatY?: number;
  readonly hipFlex?: number;
  readonly feet?: RowParams['feet'];
  readonly pitch?: Angle;
}

const FLOOR_FOOT: Vec3 = [-0.13, 0.012, 0.58];

export function pulldownClip(p: PulldownParams): Base {
  const { stance, ...row } = p;
  const seated = rowClip({
    ...row,
    seatY: p.seatY ?? 0.48,
    pitch: p.pitch ?? [
      { u: 0, deg: -6 },
      { u: 1, deg: -16 },
    ],
    hipFlex: p.hipFlex ?? 82,
    feet: p.feet ?? { point: FLOOR_FOOT },
  });
  if (stance === 'seated') return seated;
  // De joelhos: pino na canela (joelhos no chão); semiajoelhado: o pé direito à frente, o joelho esquerdo no chão.
  const half = stance === 'half_kneeling';
  const blocks = seated.equipment.filter((e) => e.kind !== 'block' || e.role !== 'seat');
  const kneel = half
    ? { mode: 'pin' as const, segment: 'shank_l', point: [0.078, 0.3, 0.012] as Vec3, at: [0.078, 0.415, 0] as Vec3, pitch: p.pitch ?? 8 }
    : { mode: 'pin' as const, segment: 'shank_r', point: [-0.0758, 0.43, 0.02] as Vec3, at: [-0.0758, 0.15, 0] as Vec3, pitch: p.pitch ?? 8 };
  const legs: Reach[] = half ? [{ limb: 'leg', side: 'r', target: { kind: 'ball', point: [-0.17, 0.012, 0.42] }, pole: [-0.2, 0.2, 1] }] : [];
  return {
    ...seated,
    support: 'kneeling',
    root: kneel,
    hold: {
      ...(half ? { hip_flex_l: 76, knee_flex_l: 90, ankle_dorsi_l: -35 } : { hip_flex: 20, knee_flex: 100, ankle_dorsi: -45 }),
      ...p.hold,
      ...(seated.hold.forearm_pro !== undefined && { forearm_pro: seated.hold.forearm_pro }),
    },
    reach: [...legs, ...seated.reach.filter((r) => r.limb === 'arm')],
    equipment: blocks,
  };
}

// ---- legswing ----

export interface LegSwingParams {
  readonly support: 'standing' | 'quadruped' | 'side_lying';
  /** DOF do quadril ou do joelho da perna direita (livre). */
  readonly dof: 'hip_flex' | 'hip_abd' | 'hip_rot' | 'knee_flex';
  /** Graus em u = 0 e u = 1 (absolutos). */
  readonly deg: readonly [number, number];
  readonly implement: 'cuff' | 'weight' | 'none';
  readonly pulley?: Vec3;
  /** Pose fixa da perna direita e do resto (graus, com lado). */
  readonly hold?: Readonly<Record<string, number>>;
  /** Mão no apoio (em pé): ponto do mundo (lado direito, espelhado na esquerda). */
  readonly handHold?: Vec3;
  readonly supportGear?: readonly Equipment[];
  readonly tempo: Tempo;
  readonly view: View;
}

/** Ponto acima do tornozelo, na canela (pose neutra), onde a tornozeleira ou a caneleira fecha. */
const ANKLE_STRAP: Vec3 = [-0.078, 0.14, -0.032];

export function legSwingClip(p: LegSwingParams): Base {
  const load: Base['load'] = p.implement === 'cuff' ? { kind: 'cable' } : { kind: 'gravity', segment: 'shank_r', point: ANKLE_STRAP };
  const gear: Equipment[] =
    p.implement === 'cuff'
      ? [{ kind: 'cable', pulley: p.pulley ?? [-0.1, 0.25, -0.9], handle: 'cuff', attach: { segment: 'shank_r', point: ANKLE_STRAP } }]
      : p.implement === 'weight'
        ? [{ kind: 'weight', shape: 'ankle', segment: 'shank_r', point: [-0.078, 0.17, -0.032] }]
        : [];
  const track = [{ dof: `${p.dof}_r`, keys: [{ u: 0, deg: p.deg[0] }, { u: 1, deg: p.deg[1] }] }];
  const arms = (point: Vec3, pole: Pole): Reach => ({ limb: 'arm', side: 'both', target: { kind: 'path', keys: [{ u: 0, p: point }] }, pole });
  if (p.support === 'standing') {
    return {
      support: 'standing',
      root: { mode: 'plant', foot: 'l' },
      hold: { hip_abd_l: 2, forearm_pro: 80, ...p.hold },
      tracks: track,
      reach: [arms(p.handHold ?? [-0.22, 1.02, 0.4], [-0.3, 0, -1])],
      fingers: { r: 0.85, l: 0.85 },
      equipment: [...gear, ...(p.supportGear ?? [])],
      load,
      tempo: p.tempo,
      view: p.view,
    };
  }
  if (p.support === 'quadruped') {
    return {
      support: 'quadruped',
      root: { mode: 'pin', segment: 'pelvis', point: [0, 0.881, 0], at: [0, 0.5, 0], pitch: 90 },
      hold: { hip_flex_l: 90, knee_flex_l: 90, ankle_dorsi_l: -45, ankle_dorsi_r: -40, forearm_pro: 80, neck_flex: -20, ...p.hold },
      tracks: track,
      reach: [arms([-0.2, 0.03, 0.5], [-0.3, 0.3, -1])],
      fingers: { r: 0, l: 0 },
      equipment: gear,
      load,
      tempo: p.tempo,
      view: p.view,
    };
  }
  // De lado sobre o lado esquerdo: a perna direita fica por cima.
  return {
    support: 'side_lying',
    root: { mode: 'pin', segment: 'pelvis', point: [0, 0.881, 0], at: [0, 0.17, 0], pitch: 0, roll: -90 },
    hold: { hip_flex_l: 30, knee_flex_l: 55, forearm_pro: 80, shoulder_flex_r: 40, elbow_flex_r: 95, neck_flex: 5, ...p.hold },
    tracks: track,
    reach: [],
    equipment: gear,
    load,
    tempo: p.tempo,
    view: p.view,
  };
}

// ---- hinge ----

export interface HingeParams {
  readonly variant: 'bilateral' | 'unilateral' | 'bstance' | 'sumo';
  readonly implement: 'barbell' | 'hex' | 'dumbbell';
  readonly plates: number;
  readonly loadKg: number;
  /** Quadril e joelho em u = 0 (embaixo, alongado) e u = 1 (em pé). */
  readonly hip: readonly [number, number];
  readonly knee: readonly [number, number];
  readonly lumbar?: readonly [number, number];
  readonly thorax?: readonly [number, number];
  readonly dumbbellOut?: number;
  /** Recuo da perna de trás no B-stance e no unilateral (graus de quadril da perna livre, em u = 0 e 1). */
  readonly free?: readonly [number, number];
  readonly hold?: Readonly<Record<string, number>>;
  readonly tempo: Tempo;
  readonly view: View;
}

const keys2 = (a: readonly [number, number]): DegKeys => [
  { u: 0, deg: a[0] },
  { u: 1, deg: a[1] },
];

export function hingeClip(p: HingeParams): Base {
  const uni = p.variant === 'unilateral';
  const sumo = p.variant === 'sumo';
  const bar = p.implement === 'barbell';
  const target: Reach['target'] = bar ? { kind: 'plumb' } : { kind: 'hang', out: p.dumbbellOut ?? (p.implement === 'hex' ? 0.1 : 0.12) };
  const tracks = [
    { dof: uni ? 'hip_flex_l' : 'hip_flex', keys: keys2(p.hip) },
    { dof: uni ? 'knee_flex_l' : 'knee_flex', keys: keys2(p.knee) },
    ...(p.lumbar ? [{ dof: 'lumbar_flex', keys: keys2(p.lumbar) }] : []),
    ...(p.thorax ? [{ dof: 'thorax_flex', keys: keys2(p.thorax) }] : []),
    ...(p.variant === 'bstance' || uni ? [{ dof: 'hip_flex_r', keys: keys2(p.free ?? [p.hip[0] * 0.2, 0]) }] : []),
  ];
  const equipment: Equipment[] = bar ? [{ kind: 'barbell', plates: p.plates }] : p.implement === 'hex' ? [{ kind: 'barbell', plates: p.plates, bar: 'hex' }] : [{ kind: 'dumbbell', style: 'hex' }];
  return {
    support: 'standing',
    root: uni ? { mode: 'plant', foot: 'l' } : { mode: 'plant' },
    hold: { hip_abd: sumo ? 30 : 5, ...(sumo ? { hip_rot: -30 } : {}), forearm_pro: bar ? 110 : 90, neck_flex: 5, ...(p.variant === 'bstance' ? { knee_flex_r: 10 } : {}), ...p.hold },
    tracks,
    reach: [{ limb: 'arm', side: 'both', target, pole: bar ? [-0.3, 0, -1] : [-0.4, 0, -1] }],
    ...(uni ? {} : { balance: { massKg: p.loadKg, rangeDeg: [-20, 30] as [number, number] } }),
    ...(bar ? { grip: [-0.283, 0.7929, 0.0745] as Vec3 } : {}),
    equipment,
    load: { kind: 'gravity' },
    tempo: p.tempo,
    view: p.view,
  };
}

export type MoldIdAll = 'curl' | 'press' | 'row' | 'squat' | 'fly' | 'raise' | 'pulldown' | 'legswing' | 'hinge';

/** Expande qualquer molde; os parâmetros vêm do JSON. */
export function expandMoldAll(mold: MoldIdAll, params: Readonly<Record<string, unknown>>, ctx: MoldContext): Base {
  switch (mold) {
    case 'fly':
      return flyClip(params as unknown as FlyParams, ctx);
    case 'raise':
      return raiseClip(params as unknown as RaiseParams);
    case 'pulldown':
      return pulldownClip(params as unknown as PulldownParams);
    case 'legswing':
      return legSwingClip(params as unknown as LegSwingParams);
    case 'hinge':
      return hingeClip(params as unknown as HingeParams);
    default:
      return expandMold(mold, params, ctx);
  }
}
