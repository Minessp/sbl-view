/**
 * Moldes parametrizados: geram um clipe completo a partir de poucos números. Quatro famílias:
 * - curl: arco de um cotovelo (rosca, tríceps), em pé, sentado ou no banco inclinado, com halter, barra ou polia, com os
 *   dois braços ou só o direito;
 * - press: empurrar com a pegada num caminho (supino reto ou inclinado, desenvolvimento em pé ou sentado), com barra,
 *   halteres ou máquina;
 * - row: puxar sentado com a pegada num caminho até a roldana (remada, puxada), com os dois braços ou só o direito;
 * - squat: o agachamento resolvido pelo solver estático do Lab (tronco pelo equilíbrio), com a barra nas costas ou um
 *   halter no peito.
 *
 * Puro. Os parâmetros chegam do JSON (validados no teste pelo clipe gerado, que passa no schema `MotionClip`).
 */
import type { Angle, DegKeys, Equipment, Load, MotionClip, Reach, Tempo } from '@/data/schema/motion';
import { createSquatSolver } from '../exercises/squat';
import type { EngineSkeleton } from '../kinematics/types';
import type { Vec3 } from '../math/vec';
import type { PointMass } from '../statics/mass';
import { FINGERS } from './evaluate';

type View = MotionClip['view'];
type Base = Omit<MotionClip, 'id' | 'evidence'>;

/** Assento: ponto sob a pelve (tuberosidades, pose neutra) que encosta no assento. */
export const SEAT_POINT: Vec3 = [0, 0.775, -0.035];
/** Dorso (pose neutra, à altura das escápulas) que encosta no banco. */
export const BACK_POINT: Vec3 = [0, 1.3, -0.118];

/** Pés no chão à frente do assento. */
const feetOnFloor = (z: number, x = -0.13, pitch: Angle = 0): Reach => ({
  limb: 'leg',
  side: 'both',
  target: { kind: 'ball', point: [x, 0.012, z], pitch },
  pole: [0, 0.4, 1],
});

// ---- rosca / tríceps ----

type Handle = Exclude<Extract<Equipment, { kind: 'cable' }>['handle'], 'cuff'>;

/** DOFs do braço só do lado direito (o esquerdo fica no que `hold` disser). */
const armSide = (hold: Record<string, number>, side: 'both' | 'r'): Record<string, number> =>
  side === 'both' ? hold : Object.fromEntries(Object.entries(hold).map(([k, v]) => [`${k}_r`, v]));

/** Braço esquerdo solto ao lado (exercício unilateral). */
const LEFT_ARM_RELAXED = { elbow_flex_l: 10, shoulder_abd_l: 8, forearm_pro_l: 60 } as const;

/** Coxa na horizontal com o tronco inclinado `pitch` (+ à frente): o fêmur gira com a pelve. */
const thighLevel = (pitch: number) => 90 + pitch;

export interface CurlParams {
  readonly support: 'standing' | 'incline' | 'seated';
  /** Só o braço direito (o esquerdo fica solto ao lado). */
  readonly side?: 'both' | 'r';
  /** Mantém um halter na mão em repouso em uma rosca alternada. */
  readonly bothDumbbells?: boolean;
  /** Sentado: altura do assento (m). */
  readonly seatY?: number;
  readonly footSpread?: number;
  /** Graus que o tronco deita para trás (banco inclinado). */
  readonly recline?: number;
  /** Graus que o tronco inclina à frente (em pé, pelo quadril). */
  readonly lean?: number;
  /** Cotovelo de u = 0 a u = 1. */
  readonly elbow: readonly [number, number];
  /** Braço em relação à vertical do mundo (flexão, abdução, rotação). */
  readonly arm: {
    readonly flex: number;
    readonly abd: number;
    readonly rot?: number;
  };
  readonly pronation: number;
  readonly girdle?: number;
  readonly implement:
    | { readonly kind: 'dumbbell' }
    | { readonly kind: 'barbell' }
    | {
        readonly kind: 'cable';
        readonly pulley: Vec3;
        readonly handle: Handle;
      };
  /** Peças extras (banco Scott, apoio do peito). */
  readonly blocks?: readonly Equipment[];
  /** Graus extras (com ou sem lado), aplicados por cima. */
  readonly hold?: Readonly<Record<string, number>>;
  readonly tempo: Tempo;
  readonly view: View;
}

export function curlClip(p: CurlParams): Base {
  const side = p.side ?? 'both';
  const pitch = p.support === 'incline' ? -(p.recline ?? 45) : (p.lean ?? 0);
  const implement: Equipment =
    p.implement.kind === 'dumbbell'
      ? side === 'r' && !p.bothDumbbells
        ? { kind: 'dumbbell', hands: 'r' }
        : { kind: 'dumbbell' }
      : p.implement.kind === 'barbell'
        ? { kind: 'barbell', plates: 0 }
        : { kind: 'cable', pulley: p.implement.pulley, handle: p.implement.handle };
  const equipment: Equipment[] = [implement, ...(p.blocks ?? [])];
  const arm: Record<string, number> = {
    // Braço na vertical com o tronco inclinado: inclinar à frente leva a mão para trás, então soma a inclinação.
    shoulder_flex: p.arm.flex + pitch,
    shoulder_abd: p.arm.abd,
    shoulder_rot: p.arm.rot ?? 0,
    forearm_pro: p.pronation,
    clav_elev: p.girdle ?? 0,
    scap_uprot: p.girdle ?? 0,
  };
  const hold = { ...armSide(arm, side), ...(side === 'r' ? LEFT_ARM_RELAXED : {}) };
  const extra = p.hold ?? {};
  const load: Load = p.implement.kind === 'cable' ? { kind: 'cable' } : { kind: 'gravity' };
  const tracks = [
    {
      dof: side === 'r' ? 'elbow_flex_r' : 'elbow_flex',
      keys: [
        { u: 0, deg: p.elbow[0] },
        { u: 1, deg: p.elbow[1] },
      ],
    },
  ];
  if (p.support === 'standing') {
    return {
      support: 'standing',
      root: { mode: 'plant' },
      hold: { ...hold, hip_flex: p.lean ?? 0, hip_abd: 3, ...extra },
      tracks,
      reach: [],
      equipment,
      load,
      tempo: p.tempo,
      view: p.view,
    };
  }
  if (p.support === 'seated') {
    const seatY = p.seatY ?? 0.5;
    return {
      support: 'seated',
      root: { mode: 'pin', segment: 'pelvis', point: SEAT_POINT, at: [0, seatY, 0], pitch },
      hold: { ...hold, hip_flex: thighLevel(pitch) - 5, hip_abd: 8, ...extra },
      tracks,
      reach: [feetOnFloor(0.5, -(p.footSpread ?? 0.16))],
      equipment: [
        ...equipment,
        ...(p.blocks?.some((part) => part.kind === 'block' && part.role === 'bench' && !part.pitch)
          ? []
          : [{ kind: 'block' as const, role: 'seat' as const, center: [0, seatY - 0.04, 0.04] as Vec3, size: [0.34, 0.08, 0.36] as Vec3 }]),
      ],
      load,
      tempo: p.tempo,
      view: p.view,
    };
  }
  // Banco inclinado: assento a 0,5 m, encosto pela inclinação, pés no chão.
  const r = ((p.recline ?? 45) * Math.PI) / 180;
  const seatY = 0.5;
  const back: Vec3 = [0, seatY + 0.06 + 0.36 * Math.cos(r), -0.17 - 0.36 * Math.sin(r) - 0.02];
  return {
    support: 'incline',
    root: {
      mode: 'pin',
      segment: 'pelvis',
      point: SEAT_POINT,
      at: [0, seatY, 0],
      pitch,
    },
    hold: { ...hold, hip_abd: 6, lumbar_flex: 0, neck_flex: 15, ...extra },
    tracks,
    reach: [feetOnFloor(0.62, -0.16)],
    equipment: [
      ...equipment,
      {
        kind: 'block',
        role: 'seat',
        center: [0, seatY - 0.07, 0.04],
        size: [0.34, 0.08, 0.36],
      },
      {
        kind: 'block',
        role: 'back',
        center: back,
        size: [0.32, 0.8, 0.07],
        pitch,
      },
      { kind: 'station', id: 'adjustable_bench' },
    ],
    load,
    tempo: p.tempo,
    view: p.view,
  };
}

// ---- empurrar ----

export interface PressParams {
  /** incline/seated: sentado no banco com o encosto a `recline` graus da vertical. */
  readonly support: 'standing' | 'supine' | 'incline' | 'seated';
  readonly recline?: number;
  readonly seatY?: number;
  readonly implement?: 'barbell' | 'dumbbell' | 'machine';
  /** Meia largura da pegada (m, do meio da barra à mão). */
  readonly halfWidth: number;
  /** Pegada direita: altura e profundidade por u; `x` (meia largura) sobrescreve `halfWidth` (máquina convergente). */
  readonly path: readonly {
    readonly u: number;
    readonly x?: number;
    readonly y: number;
    readonly z: number;
  }[];
  readonly pole: Vec3;
  readonly plates: number;
  /** Carga para o equilíbrio (em pé). */
  readonly loadKg?: number;
  readonly benchTop?: number;
  readonly hold?: Readonly<Record<string, number>>;
  /** Ponto da pegada na mão (pose neutra); barra e halter vão no calcanhar da palma (`PRESS_GRIP`). */
  readonly grip?: Vec3;
  readonly tempo: Tempo;
  readonly view: View;
}

/** Calcanhar da palma, 30% do punho à ponta e 2,2 cm à frente do plano da palma: a carga fica sobre o antebraço. */
export const PRESS_GRIP: Vec3 = [-0.276, 0.838, 0.064];
/** Punho estendido ~20°: a palma vira para a carga e a barra assenta sobre o antebraço. */
const PRESS_WRIST = -30;

export function pressClip(p: PressParams): Base {
  const arms: Reach = {
    limb: 'arm',
    side: 'both',
    target: {
      kind: 'path',
      keys: p.path.map((k) => ({ u: k.u, p: [-(k.x ?? p.halfWidth), k.y, k.z] })),
    },
    pole: p.pole,
  };
  const kind = p.implement ?? 'barbell';
  // Máquina: a estação põe os pegadores nas mãos e as alavancas até o eixo; a carga segue o caminho deles.
  const bar: Equipment[] =
    kind === 'barbell' ? [{ kind: 'barbell', plates: p.plates }] : kind === 'dumbbell' ? [{ kind: 'dumbbell' }] : [{ kind: 'station', id: 'chest_press' }];
  // Barra livre sai de um suporte: gaiola em pé, suporte atrás do banco deitado ou inclinado.
  const rack: Equipment[] = kind !== 'barbell' ? [] : [
          p.support === 'standing'
            ? // Em pé a barra sai do gancho na altura da partida (a gaiola põe o gancho na barra mais alta).
              { kind: 'station', id: 'power_rack', params: { hookY: (p.path[0]?.y ?? 1.4) - 0.04 } }
            : { kind: 'station', id: 'bench_rack', ...(p.support === 'incline' ? { params: { back: 0.2 } } : {}) },
        ];
  const load: Load = kind === 'machine' ? { kind: 'guided' } : { kind: 'gravity' };
  const grip = p.grip ?? (kind === 'machine' ? undefined : PRESS_GRIP);
  const gripped = grip ? { grip } : {};
  if (p.support === 'incline' || p.support === 'seated') {
    const recline = p.recline ?? (p.support === 'seated' ? 10 : 45);
    const pitch = -recline;
    const seatY = p.seatY ?? 0.48;
    const rr = (recline * Math.PI) / 180;
    // Quanto mais deitado, mais a espuma do dorso pede folga (a cápsula do tronco gira em volta do assento).
    const back: Vec3 = [0, seatY + 0.06 + 0.4 * Math.cos(rr), -0.17 - 0.4 * Math.sin(rr) - 0.02 - 0.04 * Math.sin(rr)];
    return {
      support: p.support,
      root: { mode: 'pin', segment: 'pelvis', point: SEAT_POINT, at: [0, seatY, 0], pitch },
      hold: { forearm_pro: 85, wrist_flex: kind === 'machine' ? -10 : PRESS_WRIST, hip_flex: thighLevel(pitch) - 5, hip_abd: 8, neck_flex: recline > 30 ? 20 : 0, ...p.hold },
      tracks: [],
      reach: [feetOnFloor(0.56, -0.2), arms],
      ...(kind === 'machine' ? { fingers: { r: FINGERS.grip, l: FINGERS.grip } } : {}),
      ...gripped,
      equipment: [
        ...bar,
        { kind: 'block', role: 'seat', center: [0, seatY - 0.04 - 0.03 * Math.sin(rr), 0.04], size: [0.34, 0.08, 0.36] },
        { kind: 'block', role: 'back', center: back, size: [0.3, 0.86, 0.07], pitch },
        ...(kind === 'machine' ? [] : [{ kind: 'station', id: 'adjustable_bench' } as const, ...rack]),
      ],
      load,
      tempo: p.tempo,
      view: p.view,
    };
  }
  if (p.support === 'standing') {
    return {
      support: 'standing',
      root: { mode: 'plant' },
      hold: { hip_abd: 3, forearm_pro: 85, wrist_flex: -15, ...p.hold },
      tracks: [],
      reach: [arms],
      ...gripped,
      balance: { massKg: p.loadKg ?? 40, rangeDeg: [-12, 12] },
      equipment: [...bar, ...rack],
      load,
      tempo: p.tempo,
      view: p.view,
    };
  }
  const top = p.benchTop ?? 0.44;
  return {
    support: 'supine',
    root: {
      mode: 'pin',
      segment: 'trunk',
      point: BACK_POINT,
      at: [0, top, 0],
      pitch: -90,
    },
    hold: { forearm_pro: 85, wrist_flex: PRESS_WRIST, neck_flex: 0, ...p.hold },
    tracks: [],
    reach: [
      {
        limb: 'leg',
        side: 'both',
        target: { kind: 'ball', point: [-0.24, 0.012, 0.98] },
        pole: [-0.3, 1, 0.4],
      },
      arms,
    ],
    ...gripped,
    equipment: [
      ...bar,
      // Da cabeça até pouco depois do quadril: as coxas descem para os pés livres da ponta.
      {
        kind: 'block',
        role: 'bench',
        center: [0, top - 0.04, 0.06],
        size: [0.29, 0.08, 1.12],
      },
      { kind: 'station', id: 'flat_bench' },
      ...rack,
    ],
    load,
    tempo: p.tempo,
    view: p.view,
  };
}

// ---- puxar sentado ----

export interface RowParams {
  /** Só o braço direito (puxada e remada unilaterais). */
  readonly side?: 'both' | 'r';
  readonly seatY: number;
  /** Inclinação do tronco (graus; + à frente) por u. */
  readonly pitch: Angle;
  readonly hipFlex: number;
  /** Flexão lombar por u: parte da inclinação vai na coluna, porque a pelve girando no ísquio leva o quadril e mexe o joelho. */
  readonly lean?: DegKeys;
  readonly halfWidth: number;
  readonly path: readonly {
    readonly u: number;
    readonly y: number;
    readonly z: number;
    /** Meia largura da pegada nesta chave (sobrescreve `halfWidth`). */
    readonly x?: number;
  }[];
  readonly pole: Vec3;
  readonly pulley: Vec3;
  readonly handle: Handle;
  readonly feet: { readonly point: Vec3; readonly pitch?: Angle };
  readonly hold?: Readonly<Record<string, number>>;
  readonly tracks?: MotionClip['tracks'];
  readonly blocks?: readonly Equipment[];
  readonly tempo: Tempo;
  readonly view: View;
}

export function rowClip(p: RowParams): Base {
  const side = p.side ?? 'both';
  return {
    support: 'seated',
    root: {
      mode: 'pin',
      segment: 'pelvis',
      point: SEAT_POINT,
      at: [0, p.seatY, 0],
      pitch: p.pitch,
    },
    hold: { hip_flex: p.hipFlex, ...(side === 'r' ? LEFT_ARM_RELAXED : {}), ...p.hold },
    tracks: [...(p.lean ? [{ dof: 'lumbar_flex', keys: p.lean }] : []), ...(p.tracks ?? [])],
    reach: [
      {
        limb: 'leg',
        side: 'both',
        target: {
          kind: 'ball',
          point: p.feet.point,
          ...(p.feet.pitch !== undefined && { pitch: p.feet.pitch }),
        },
        pole: [0, 0.6, 1],
      },
      {
        limb: 'arm',
        side,
        target: {
          kind: 'path',
          keys: p.path.map((k) => ({ u: k.u, p: [-(k.x ?? p.halfWidth), k.y, k.z] })),
        },
        pole: p.pole,
      },
    ],
    equipment: [
      { kind: 'cable', pulley: p.pulley, handle: p.handle },
      {
        kind: 'block',
        role: 'seat',
        center: [0, p.seatY - 0.04, 0.02],
        size: [0.36, 0.08, 0.4],
      },
      ...(p.blocks ?? []),
    ],
    load: { kind: 'cable' },
    tempo: p.tempo,
    view: p.view,
  };
}

// ---- agachamento ----

export interface SquatParams {
  readonly depthDeg: number;
  readonly ankleMaxDeg: number;
  readonly heelWedgeDeg?: number;
  /** Barra (centro, pose neutra, no tronco). */
  readonly bar: Vec3;
  readonly halfWidth: number;
  readonly pole: Vec3;
  readonly plates: number;
  readonly loadKg: number;
  /** Halter seguro no peito (goblet) em vez da barra. */
  readonly implement?: 'barbell' | 'dumbbell';
  /** Barra guiada nas colunas do Smith (a estação troca a gaiola). */
  readonly smith?: boolean;
  /** Braços pelo `hold`, com a barra apoiada no tronco em `bar`. Mantém a pegada na mesma pose ao inclinar o tronco. */
  readonly fkArms?: boolean;
  readonly hold?: Readonly<Record<string, number>>;
  readonly tempo: Tempo;
  readonly view: View;
}

export interface MoldContext {
  readonly sk: EngineSkeleton;
  readonly masses: readonly PointMass[];
}

/** O tronco sai do equilíbrio estático (o mesmo solver do Lab), amostrado em 9 pontos. */
export function squatClip(p: SquatParams, ctx: MoldContext): Base {
  const solve = createSquatSolver(
    { sk: ctx.sk, body: ctx.masses, hipLimitDeg: 125, lumbarLimitDeg: 30 },
    {
      depthDeg: p.depthDeg,
      ankleMaxDeg: p.ankleMaxDeg,
      heelWedgeDeg: p.heelWedgeDeg ?? 0,
      load: {
        segment: 'trunk',
        local: [p.bar[0], p.bar[1] - 1.1593, p.bar[2] + 0.011],
        mass: p.loadKg,
      },
      hold: {},
    },
  );
  const us = Array.from({ length: 9 }, (_, i) => i / 8);
  // O solver usa d como fração da profundidade (0 em pé, 1 no fundo); no clipe u = 0 é o fundo (alongado).
  const frames = us.map((d) => ({ u: 1 - d, f: solve(d) })).reverse();
  const track = (dof: string, key: string) => ({
    dof,
    keys: frames.map(({ u, f }) => ({
      u,
      deg: Math.round((f.dofDeg[key] ?? 0) * 100) / 100,
    })),
  });
  return {
    support: 'standing',
    root: { mode: 'plant', ...(p.heelWedgeDeg && { heelWedgeDeg: p.heelWedgeDeg }) },
    // Base aberta: joelho segue a ponta do pé, aberta uns 15° (a planta acompanha a rotação do quadril).
    hold: { hip_abd: 10, hip_rot: -15, forearm_pro: 80, ...p.hold },
    tracks: [track('hip_flex', 'hip_flex_r'), track('knee_flex', 'knee_flex_r'), track('ankle_dorsi', 'ankle_dorsi_r'), track('lumbar_flex', 'lumbar_flex')],
    reach: p.fkArms
      ? []
      : [
          {
            limb: 'arm',
            side: 'both',
            target: {
              kind: 'attach',
              segment: 'trunk',
              point: [-p.halfWidth, p.bar[1], p.bar[2]],
            },
            pole: p.pole,
          },
        ],
    // Goblet: as palmas aparam a cabeça de cima do halter, dedos meio fechados em volta dela.
    // Na pegada autorada, a barra acompanha o tronco e os dedos fecham parcialmente em volta dela.
    ...(p.implement === 'dumbbell' ? { fingers: { r: 0.4, l: 0.4 } } : p.fkArms ? { fingers: { r: 0.7, l: 0.7 } } : {}),
    equipment:
      p.implement === 'dumbbell'
        ? [
            { kind: 'dumbbell', hands: 'shared' },
            ...(p.heelWedgeDeg
              ? [{ kind: 'block' as const, role: 'step' as const, center: [0, 0.021, 0.004] as Vec3, size: [0.74, 0.036, 0.34] as Vec3, pitch: p.heelWedgeDeg }]
              : []),
          ]
        : [
            { kind: 'barbell', plates: p.plates, ...(p.fkArms ? { on: p.bar } : {}), ...(p.smith ? { bar: 'smith' as const } : {}) },
            { kind: 'station', id: p.smith ? 'smith_machine' : 'power_rack' },
          ],
    load: { kind: 'gravity' },
    tempo: p.tempo,
    view: p.view,
  };
}

export type MoldId = 'curl' | 'press' | 'row' | 'squat';

/** Expande um molde. Os parâmetros vêm do JSON; o clipe gerado passa pelo schema no teste. */
export function expandMold(mold: MoldId, params: Readonly<Record<string, unknown>>, ctx: MoldContext): Base {
  switch (mold) {
    case 'curl':
      return curlClip(params as unknown as CurlParams);
    case 'press':
      return pressClip(params as unknown as PressParams);
    case 'row':
      return rowClip(params as unknown as RowParams);
    case 'squat':
      return squatClip(params as unknown as SquatParams, ctx);
  }
}
