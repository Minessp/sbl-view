/**
 * Avalia um clipe de movimento num instante da repetição: graus → apoio (raiz) → IK das pernas → IK dos braços (com ritmo
 * escapuloumeral) → FK final, mais o equipamento e o vetor da carga no mundo. Puro e determinístico.
 */
import type { Angle, Equipment, MotionClip, Place, Reach, StationId } from '@/data/schema/motion';
import { MIDFOOT_AHEAD_OF_ANKLE } from '../exercises/squat';
import { forwardKinematics, pointToWorld } from '../kinematics/fk';
import { mirrorId } from '../kinematics/skeleton';
import type { EngineSkeleton, Pose } from '../kinematics/types';
import { TOE_LENGTH } from '../kinematics/grip';
import { must } from '../math/arr';
import {
  add,
  angleBetween,
  cross,
  DEG,
  distance,
  dot,
  length,
  lerp,
  mirrorX,
  normalize,
  quatConj,
  quatFromAxisAngle,
  quatMul,
  QUAT_IDENTITY,
  rotate,
  scale,
  sub,
  type Quat,
  type Transform,
  type Vec3,
} from '../math/vec';
import { centerOfMass, type PointMass } from '../statics/mass';
import { anglesFromRotation, chainOf, solveTwoBone, type TwoBoneChain } from './ik';
import { evalCurve, evalPath, makeCurve, makePath, type Curve, type PathCurve } from './keys';

/** Centro da palma na pose neutra (mundo, lado direito): 45% do punho à ponta da mão, um pouco à frente. */
export function defaultGrip(sk: EngineSkeleton): Vec3 {
  const hand = must(sk.byId, 'hand_r', 'segmento');
  const o = must(sk.neutralOrigin, 'hand_r', 'segmento');
  return add(add(o, scale(hand.tip, 0.45)), [0, 0, 0.012 * (sk.stature / 1.75)]);
}

/**
 * Ritmo escapuloumeral: depois de 30° de elevação do braço, a cintura escapular soma 0,4° por grau (a relação clássica de
 * ~2:1 entre glenoumeral e escapulotorácica; Ludewig 2009, a verificar), metade na clavícula e metade na escápula.
 */
export const RHYTHM = { startDeg: 30, ratio: 0.4, kneeDeg: 10 } as const;

/** max(0, x) com a quina arredondada em ±w (parábola de mesma derivada nas pontas): a escápula não arranca de repente. */
/** Teto de passadas do IK dos braços: para quando os ângulos assentam, senão o resto da iteração salta entre quadros. */
const ARM_PASSES = 12;

/** 0 em a, 1 em b, curva suave entre os dois (a > b também vale). */
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const smoothRamp = (x: number, w: number) => (x <= -w ? 0 : x >= w ? x : ((x + w) * (x + w)) / (4 * w));

const curveOf = (a: Angle): Curve => makeCurve(typeof a === 'number' ? [{ u: 0, v: a }] : a.map((k) => ({ u: k.u, v: k.deg })));

/** Ponto fixo ou caminho: o caminho vira curva; o ponto fixo fica como está. */
type CompiledPlace = { readonly fixed: Vec3 } | { readonly path: PathCurve };
const placeOf = (p: Place): CompiledPlace => (p.length > 0 && typeof p[0] === 'number' ? { fixed: p as Vec3 } : { path: makePath(p as { u: number; p: Vec3 }[]) });
const placeAt = (c: CompiledPlace, u: number): Vec3 => ('fixed' in c ? c.fixed : evalPath(c.path, u));

interface CompiledReach {
  readonly spec: Reach;
  readonly sides: readonly ('r' | 'l')[];
  readonly chains: Readonly<Record<'r' | 'l', TwoBoneChain>>;
  readonly path: PathCurve | null;
  /** Alvo do pé (perna). */
  readonly ball: CompiledPlace | null;
  readonly pitch: Curve | null;
  readonly yaw: Curve | null;
}

export interface CompiledClip {
  readonly clip: MotionClip;
  readonly sk: EngineSkeleton;
  readonly hold: Readonly<Record<string, number>>;
  readonly tracks: readonly { readonly dof: string; readonly curve: Curve }[];
  readonly pitch: Curve | null;
  readonly roll: Curve | null;
  readonly yaw: Curve | null;
  /** Onde a raiz presa fica (modo `pin`). */
  readonly rootAt: CompiledPlace | null;
  readonly legs: readonly CompiledReach[];
  readonly arms: readonly CompiledReach[];
  /** Pegada no frame da mão (por lado). */
  readonly grip: Readonly<Record<'r' | 'l', Vec3>>;
  readonly masses: readonly PointMass[];
  /** Barra segura pelas duas mãos: pegada supinada (palmas para cima/à frente) ou pronada, por lado. Sem barra: null. */
  readonly bar: Readonly<Record<'r' | 'l', boolean>> | null;
  /** Quanto cada mão fecha (0 espalmada … 1 fechada). */
  readonly fingers: Readonly<Record<'r' | 'l', number>>;
}

/** Mão fechada no implemento; corda pede um pouco mais; mão solta meio aberta; espalmada no chão ou no banco. */
export const FINGERS = { grip: 0.85, rope: 0.9, loose: 0.15, flat: 0 } as const;

/**
 * Quanto a mão fecha, pelo que ela segura: barra, halter, pegador ou barra fixa = fechada; corda um pouco mais; braço
 * sem alvo ou pendurado sem implemento = solta; alvo de caminho sem implemento: pegador de máquina ou barras paralelas
 * fecham, o resto (chão, banco) fica espalmado. `clip.fingers` sobrescreve.
 */
function fingersOf(clip: MotionClip): Record<'r' | 'l', number> {
  const leftReaches = clip.reach.some((r) => r.limb === 'arm' && r.side !== 'r');
  const holds = (s: 'r' | 'l'): number | null => {
    for (const e of clip.equipment) {
      if (e.kind === 'barbell') return FINGERS.grip;
      if (e.kind === 'dumbbell' && (s === 'r' || e.hands !== 'r')) return FINGERS.grip;
      // Pegador simples: só a direita, salvo cabo espelhado ou a esquerda com alvo no mesmo pegador (pallof, lenhador).
      if (e.kind === 'cable' && !e.wristCuff && (s === 'r' || e.handle !== 'single' || e.mirror || leftReaches))
        return e.handle === 'rope' ? FINGERS.rope : FINGERS.grip;
    }
    return null;
  };
  const machine = clip.equipment.some((e) => e.kind === 'pad' || e.kind === 'rail' || e.kind === 'swing');
  const of = (s: 'r' | 'l') => {
    const held = holds(s);
    if (held !== null) return held;
    const arm = clip.reach.find((r) => r.limb === 'arm' && (r.side === 'both' || r.side === s));
    if (!arm || arm.target.kind === 'hang') return FINGERS.loose;
    if (arm.target.kind === 'path' && (machine || clip.support === 'hanging')) return FINGERS.grip;
    return FINGERS.flat;
  };
  return { r: clip.fingers?.r ?? of('r'), l: clip.fingers?.l ?? of('l') };
}

/** Nome de DOF do dado → ids do esqueleto (sem lado = os dois). */
function sided(ids: ReadonlySet<string>, id: string): string[] {
  if (ids.has(id)) return [id];
  if (ids.has(`${id}_r`)) return [`${id}_r`, `${id}_l`];
  throw new Error(`DOF desconhecido no clipe: ${id}`);
}

/** Ponto da pose neutra (mundo) → frame local do segmento, com espelho para o lado esquerdo. */
function localOf(sk: EngineSkeleton, segment: string, worldNeutral: Vec3, side: 'r' | 'l'): { segment: string; local: Vec3 } {
  const seg = side === 'l' ? mirrorId(segment) : segment;
  const p = side === 'l' ? mirrorX(worldNeutral) : worldNeutral;
  return {
    segment: seg,
    local: sub(p, must(sk.neutralOrigin, seg, 'segmento')),
  };
}

export function compileClip(clip: MotionClip, sk: EngineSkeleton, masses: readonly PointMass[] = []): CompiledClip {
  const ids = new Set(sk.segments.flatMap((s) => s.dofs.map((d) => d.id)));
  const hold: Record<string, number> = {};
  for (const [id, v] of Object.entries(clip.hold)) for (const d of sided(ids, id)) hold[d] = v;
  const tracks = clip.tracks.flatMap((t) => {
    const curve = curveOf(t.keys);
    return sided(ids, t.dof).map((dof) => ({ dof, curve }));
  });
  const reach = (r: Reach): CompiledReach => {
    const [top, mid] = r.limb === 'arm' ? ['upperarm', 'forearm'] : ['thigh', 'shank'];
    return {
      spec: r,
      sides: r.side === 'both' ? ['r', 'l'] : [r.side],
      chains: {
        r: chainOf(sk, `${top}_r`, `${mid}_r`),
        l: chainOf(sk, `${top}_l`, `${mid}_l`),
      },
      path: r.target.kind === 'path' ? makePath(r.target.keys) : null,
      ball: r.target.kind === 'ball' ? placeOf(r.target.point) : null,
      pitch: r.target.kind === 'ball' ? curveOf(r.target.pitch ?? 0) : null,
      yaw: r.target.kind === 'ball' && r.target.yaw !== undefined ? curveOf(r.target.yaw) : null,
    };
  };
  const g = clip.grip ?? defaultGrip(sk);
  const hasBar = clip.equipment.some((e) => (e.kind === 'barbell' && !e.on && !e.pivot) || (e.kind === 'cable' && e.handle === 'bar' && !e.mirror));
  const supinated = (s: 'r' | 'l') => (hold[`forearm_pro_${s}`] ?? 0) < 80;
  return {
    clip,
    sk,
    hold,
    tracks,
    pitch: clip.root.mode === 'pin' && clip.root.pitch !== undefined ? curveOf(clip.root.pitch) : null,
    roll: clip.root.mode === 'pin' && clip.root.roll !== undefined ? curveOf(clip.root.roll) : null,
    yaw: clip.root.mode === 'pin' && clip.root.yaw !== undefined ? curveOf(clip.root.yaw) : null,
    rootAt: clip.root.mode === 'pin' ? placeOf(clip.root.at) : null,
    legs: clip.reach.filter((r) => r.limb === 'leg').map(reach),
    arms: clip.reach.filter((r) => r.limb === 'arm').map(reach),
    grip: {
      r: localOf(sk, 'hand_r', g, 'r').local,
      l: localOf(sk, 'hand_r', g, 'l').local,
    },
    masses,
    bar: hasBar ? { r: supinated('r'), l: supinated('l') } : null,
    fingers: fingersOf(clip),
  };
}

/** Passos do desvio do punho na grade da pegada (a amplitude inteira, ~5°; a busca ternária refina). */
const DEV_STEPS = 10;

/**
 * Pegada na barra: a pronação gira a mão até o eixo da palma (do polegar ao mínimo) ficar ao longo da barra. Supinada:
 * o mínimo aponta para a outra mão (rosca); pronada: para fora (supino, remada). O giro é em volta do antebraço, então
 * o que ele não alcança (barra fora do perpendicular ao antebraço) o desvio do punho completa, dentro da amplitude.
 */
function alignBarGrip(c: CompiledClip, pose: Pose, rad: Record<string, number>): boolean {
  if (!c.bar) return false;
  let changed = false;
  for (const side of ['r', 'l'] as const) {
    const hand = must(c.sk.byId, `hand_${side}`, 'segmento');
    const [pro, flex, dev] = hand.dofs;
    if (!pro || !flex || !dev) continue;
    const other = side === 'r' ? 'l' : 'r';
    const g = (s: 'r' | 'l') => pointToWorld(pose, `hand_${s}`, c.grip[s]);
    const toOther = normalize(sub(g(other), g(side)));
    const want = c.bar[side] ? toOther : scale(toOther, -1);
    const forearm = must(pose.world, `forearm_${side}`, 'segmento');
    const t = rotate(quatConj(forearm.rotation), want);
    const ax = pro.axis;
    const tp = sub(t, scale(ax, dot(t, ax)));
    if (Math.hypot(...tp) < 0.2) continue;
    const flexQ = quatFromAxisAngle(flex.axis, (rad[flex.id] ?? 0) * flex.sign);
    // Por desvio: pronação analítica (ângulo de w até t em volta do antebraço) e o erro que sobra em 3D. O custo do desvio
    // é liso (quadrático + parede perto das pontas): o ótimo anda contínuo e não bate na amplitude de uma vez.
    const mid = (dev.max + dev.min) / 2,
      half = (dev.max - dev.min) / 2;
    const devCost = (dv: number) => 1.5 * dv * dv + 0.5 * ((dv - mid) / half) ** 8;
    const solve = (dv: number) => {
      const w = rotate(quatMul(flexQ, quatFromAxisAngle(dev.axis, dv * dev.sign)), [side === 'r' ? 1 : -1, 0, 0]);
      const wp = sub(w, scale(ax, dot(w, ax)));
      const phi = Math.atan2(dot(ax, cross(wp, tp)), dot(wp, tp));
      let v = rad[pro.id] ?? 0,
        score = Infinity;
      // Fora da amplitude, fica a ponta que deixa o eixo mais perto do pedido (não a que só passa menos da faixa).
      for (const k of [-2, -1, 0, 1, 2]) {
        const x = Math.min(pro.max, Math.max(pro.min, (phi + k * 2 * Math.PI) / pro.sign));
        const sc = Math.acos(Math.min(1, Math.max(-1, dot(rotate(quatFromAxisAngle(ax, x * pro.sign), w), t)))) + devCost(dv);
        if (sc < score - 1e-9) {
          score = sc;
          v = x;
        }
      }
      return { v, score };
    };
    // Grade na amplitude e depois busca ternária em volta do melhor: contínuo entre quadros (a grade sozinha salta).
    const step = (dev.max - dev.min) / DEV_STEPS;
    let bestDev = dev.min,
      top = Infinity;
    for (let i = 0; i <= DEV_STEPS; i++) {
      const dv = dev.min + step * i;
      const sc = solve(dv).score;
      if (sc < top) {
        top = sc;
        bestDev = dv;
      }
    }
    let lo = Math.max(dev.min, bestDev - step),
      hi = Math.min(dev.max, bestDev + step);
    for (let i = 0; i < 20; i++) {
      const m1 = lo + (hi - lo) / 3,
        m2 = hi - (hi - lo) / 3;
      if (solve(m1).score < solve(m2).score) hi = m2;
      else lo = m1;
    }
    bestDev = (lo + hi) / 2;
    const best = solve(bestDev).v;
    if (Math.abs(bestDev - (rad[dev.id] ?? 0)) > 1e-6) changed = true;
    rad[dev.id] = bestDev;
    if (Math.abs(best - (rad[pro.id] ?? 0)) > 1e-6) changed = true;
    rad[pro.id] = best;
  }
  return changed;
}

export type ResolvedEquipment =
  | {
      readonly kind: 'barbell';
      readonly center: Vec3;
      readonly axis: Vec3;
      readonly plates: number;
      readonly bar: 'olympic' | 'curl' | 'fixed' | 'smith' | 'hex';
      readonly pad: boolean;
      /** Landmine: o pivô (mundo) da ponta presa; o centro e o eixo seguem do pivô à pegada. */
      readonly pivot?: Vec3;
    }
  | { readonly kind: 'weight'; readonly shape: 'ankle' | 'plate'; readonly centers: readonly Vec3[]; readonly axes: readonly Vec3[] }
  | { readonly kind: 'band'; readonly from: Vec3; readonly to: Vec3 }
  | { readonly kind: 'wheel'; readonly center: Vec3; readonly axis: Vec3; readonly radius: number }
  | { readonly kind: 'rail'; readonly from: Vec3; readonly to: Vec3; readonly gauge: number }
  | { readonly kind: 'swing'; readonly pivot: Vec3; readonly end: Vec3 }
  | { readonly kind: 'dumbbell'; readonly center: Vec3; readonly axis: Vec3; readonly style: 'round' | 'hex' }
  | {
      readonly kind: 'station';
      readonly id: StationId;
      readonly at: Vec3 | undefined;
      readonly yaw: number;
      readonly params: Readonly<Record<string, number>>;
    }
  | {
      readonly kind: 'cable';
      readonly grips: readonly Vec3[];
      readonly pulley: Vec3;
      readonly handle: Extract<Equipment, { kind: 'cable' }>['handle'];
      readonly axis: Vec3;
      /** Eixo da pegada de cada mão (atravessa o punho fechado), na ordem de `grips`. */
      readonly through: readonly Vec3[];
      /** Um de um par espelhado (cada mão na sua roldana). */
      readonly mirror: boolean;
    }
  | {
      readonly kind: 'block';
      readonly role: string;
      readonly center: Vec3;
      readonly size: Vec3;
      readonly pitch: number;
      /** Anda com um segmento (o renderizador atualiza a cada quadro). */
      readonly moving: boolean;
    }
  | {
      readonly kind: 'pad';
      readonly centers: readonly Vec3[];
      readonly pivot: Vec3 | null;
    };

export interface MotionFrame {
  readonly u: number;
  /** Graus finais por DOF (com lado), antes do limite do FK: o teste confere a amplitude. */
  readonly deg: Readonly<Record<string, number>>;
  readonly pose: Pose;
  /** Raiz dada ao FK (antes dos DOFs da pelve): com `deg`, refaz a pose (mistura entre rotas). */
  readonly root: Transform;
  readonly grips: Readonly<Record<'r' | 'l', Vec3>>;
  /** Quanto cada mão fecha (0 espalmada … 1 fechada). */
  readonly fingers: Readonly<Record<'r' | 'l', number>>;
  /** Dobra dos dedos do pé (rad; + = extensão) para seguirem no apoio (alvo `ball` com `flat`). */
  readonly toes: Readonly<Record<'r' | 'l', number>>;
  /** Onde cada pé com alvo `ball` apoia (mundo): a ponta ou, com `flat`, a cabeça dos metatarsos. */
  readonly balls: Readonly<Partial<Record<'r' | 'l', Vec3>>>;
  readonly equipment: readonly ResolvedEquipment[];
  /** Ponto de aplicação e direção (unitária) da carga. */
  readonly load: { readonly point: Vec3; readonly dir: Vec3 } | null;
  /** Pontos do corpo apoiados no chão (sombra de contato). */
  readonly contacts: readonly Vec3[];
  /** Maior distância (m) entre ponta e alvo das restrições. */
  readonly error: number;
}

const toRad = (deg: Readonly<Record<string, number>>) => Object.fromEntries(Object.entries(deg).map(([k, v]) => [k, v * DEG]));
const toDeg = (rad: Readonly<Record<string, number>>) => Object.fromEntries(Object.entries(rad).map(([k, v]) => [k, v / DEG]));

/** Ângulo (rad) de uma rotação em torno de X (supõe rotação pura em X). */
const xAngle = (q: readonly [number, number, number, number]) => 2 * Math.atan2(q[0], q[3]);

/** Pose com a raiz já posicionada (apoio). */
function placeRoot(c: CompiledClip, rad: Readonly<Record<string, number>>, u: number): Transform {
  const sk = c.sk;
  const base: Transform = {
    position: must(sk.neutralOrigin, 'pelvis', 'segmento'),
    rotation: QUAT_IDENTITY,
  };
  const root = c.clip.root;
  if (root.mode === 'plant') {
    // Só a parte sagital da âncora: o pé direito volta à inclinação e à altura/profundidade neutras. Com abdução
    // simétrica, a âncora rígida rolaria o corpo inteiro; assim a pelve fica no meio e de nível.
    const anchor = root.foot === 'l' ? 'foot_l' : 'foot_r';
    const raw = forwardKinematics(sk, rad, { clampToRom: false, root: base });
    const foot = must(raw.world, anchor, 'segmento');
    const f = rotate(foot.rotation, [0, 0, 1]);
    const wedge = (root.heelWedgeDeg ?? 0) * DEG;
    const dq = quatFromAxisAngle([1, 0, 0], Math.atan2(f[1], Math.hypot(f[0], f[2])) + wedge);
    const p = rotate(dq, sub(foot.position, base.position));
    const neutral = must(sk.neutralOrigin, anchor, 'segmento');
    const ball: Vec3 = [neutral[0], 0, (0.15 * sk.stature) / 1.75];
    const n = wedge ? add(ball, rotate(quatFromAxisAngle([1, 0, 0], wedge), sub(neutral, ball))) : neutral;
    return {
      position: [base.position[0], n[1] - p[1], n[2] - p[2]],
      rotation: dq,
    };
  }
  const pitch = c.pitch ? evalCurve(c.pitch, u) : 0;
  const roll = c.roll ? evalCurve(c.roll, u) : 0;
  const yaw = c.yaw ? evalCurve(c.yaw, u) : 0;
  const tilt = quatFromAxisAngle([1, 0, 0], pitch * DEG);
  const rotated: Transform = {
    position: base.position,
    rotation: roll || yaw ? quatMul(quatFromAxisAngle([0, 1, 0], yaw * DEG), quatMul(quatFromAxisAngle([0, 0, 1], roll * DEG), tilt)) : tilt,
  };
  const raw = forwardKinematics(sk, rad, { clampToRom: false, root: rotated });
  const { segment, local } = localOf(sk, root.segment, root.point, 'r');
  const p = pointToWorld(raw, segment, local);
  const at = c.rootAt ? placeAt(c.rootAt, u) : p;
  return {
    position: add(rotated.position, sub(at, p)),
    rotation: rotated.rotation,
  };
}

/** Raio (m) da frente da coxa e da canela até a linha do osso, perto da ponta proximal e da distal (malha, de perfil). */
const LEG_FRONT = { thigh: [0.085, 0.06], shank: [0.05, 0.035] } as const;
/** Meia barra do landmine (m): o centro do desenho fica a meio caminho do pivô à ponta. */
const LANDMINE_HALF = 1.0;
/** Raio da barra olímpica + folga até a pele. */
const BAR_CLEAR = 0.02;

/** Frente da perna (z) na altura y: a linha da coxa ou da canela mais o raio da frente. Fora da perna: −∞. */
function legFront(pose: Pose, side: 'r' | 'l', y: number): number {
  let z = -Infinity;
  for (const seg of ['thigh', 'shank'] as const) {
    const t = must(pose.world, `${seg}_${side}`, 'segmento');
    const next = must(pose.world, `${seg === 'thigh' ? 'shank' : 'foot'}_${side}`, 'segmento');
    const a = t.position,
      b = next.position;
    if ((y - a[1]) * (y - b[1]) > 0 || Math.abs(a[1] - b[1]) < 1e-6) continue;
    const k = (y - a[1]) / (b[1] - a[1]);
    const [r0, r1] = LEG_FRONT[seg];
    z = softMax(z, a[2] + (b[2] - a[2]) * k + r0 + (r1 - r0) * k);
  }
  return z;
}

/** Máximo com a quina arredondada (~1 cm): a barra passa da canela à coxa e da perna ao prumo sem tranco. */
const softMax = (a: number, b: number, k = 0.02) => (Number.isFinite(a) && Number.isFinite(b) ? (a + b + Math.hypot(a - b, k)) / 2 : Math.max(a, b));

/**
 * Pegada no prumo: na vertical sobre o meio do pé, à distância do ombro que o braço tem; se a perna estiver mais à
 * frente nessa altura, a barra encosta nela.
 */
function plumbTarget(c: CompiledClip, pose: Pose, side: 'r' | 'l', shoulder: Vec3, reach: number, target: Extract<Reach['target'], { kind: 'plumb' }>): Vec3 {
  const heightAt = (z: number) => shoulder[1] - Math.sqrt(Math.max(0, reach * reach - (z - shoulder[2]) ** 2));
  if (target.lineZ !== undefined) return [shoulder[0], heightAt(target.lineZ), target.lineZ];
  const ankle = must(pose.world, `foot_${side}`, 'segmento').position;
  const z0 = ankle[2] + MIDFOOT_AHEAD_OF_ANKLE * (c.sk.stature / 1.75) + (target.ahead ?? 0);
  let z = z0,
    y = shoulder[1] - reach;
  for (let i = 0; i < 4; i++) {
    y = heightAt(z);
    z = softMax(z0, legFront(pose, side, y) + BAR_CLEAR);
  }
  return [shoulder[0], y, z];
}

/**
 * Eixo do joelho com o pé parado: a perna gira em torno da linha quadril–tornozelo até o joelho chegar ao plano vertical da
 * linha do pé (sobre o 2º dedo). O eixo do pé puro deixava a perna num plano vertical e o joelho caía para dentro.
 */
const KNEE_TWIST_DEG = 15;
function kneeOverFoot(hip: Vec3, ankle: Vec3, thigh: number, shank: number, foot: Quat): Vec3 {
  const axis = rotate(foot, [1, 0, 0]);
  const toe = rotate(foot, [0, 0, 1]);
  const fwd = normalize([toe[0], 0, toe[2]]);
  const n: Vec3 = [fwd[2], 0, -fwd[0]];
  const ha = sub(ankle, hip);
  const d = length(ha);
  if (d < 1e-6) return axis;
  const e = scale(ha, 1 / d);
  const a = (d * d + thigh * thigh - shank * shank) / (2 * d);
  const r = Math.sqrt(Math.max(0, thigh * thigh - a * a));
  // Perna quase reta: o plano da dobra some e a rotação da coxa sai do eixo do pé.
  const w = smoothstep(0.02, 0.08, r);
  const ax = sub(axis, scale(e, dot(axis, e)));
  if (w <= 0 || length(ax) < 1e-6) return axis;
  // Giro θ a partir do plano que o eixo do pé daria (e1 = joelho nesse plano, à frente).
  let e1 = normalize(cross(e, normalize(ax)));
  if (dot(e1, fwd) < 0) e1 = scale(e1, -1);
  const e2 = cross(e, e1);
  // n·(centro + r(cos θ e1 + sen θ e2) − tornozelo) = 0, a solução mais perto de θ = 0; sem solução, o ponto mais perto.
  const k0 = dot(n, sub(add(hip, scale(e, a)), ankle));
  const al = dot(n, e1),
    be = dot(n, e2);
  const rho = Math.hypot(al, be);
  if (rho < 1e-9) return axis;
  const phi = Math.atan2(be, al);
  const ac = Math.acos(Math.max(-1, Math.min(1, -k0 / (r * rho))));
  const wrap = (t: number) => Math.atan2(Math.sin(t), Math.cos(t));
  const [t1, t2] = [wrap(phi + ac), wrap(phi - ac)];
  const want = Math.abs(t1) <= Math.abs(t2) ? t1 : t2;
  // O joelho não gira: o giro passa para o pé (adução), então fica limitado a KNEE_TWIST_DEG, sem quina (tanh).
  const cap = KNEE_TWIST_DEG * DEG;
  const t = w * cap * Math.tanh(want / cap);
  const knee = add(scale(e1, Math.cos(t)), scale(e2, Math.sin(t)));
  const h = normalize(cross(knee, e));
  return dot(h, axis) < 0 ? scale(h, -1) : h;
}

/** Pé plantado sem alvo: ponta e abertura no chão, tiradas do quadro de joelhos mais estendidos (fica parado na repetição). */
interface PlantedFoot {
  readonly tip: Vec3;
  readonly q: Quat;
}
const plantedCache = new WeakMap<CompiledClip, Partial<Record<'r' | 'l', PlantedFoot>>>();

function plantedFeet(c: CompiledClip): Partial<Record<'r' | 'l', PlantedFoot>> {
  const hit = plantedCache.get(c);
  if (hit) return hit;
  const out: Partial<Record<'r' | 'l', PlantedFoot>> = {};
  plantedCache.set(c, out);
  let best = 0;
  let bend = Infinity;
  for (let i = 0; i <= 8; i++) {
    const deg: Record<string, number> = { ...c.hold };
    for (const t of c.tracks) deg[t.dof] = evalCurve(t.curve, i / 8);
    const k = Math.abs(deg.knee_flex_r ?? deg.knee_flex ?? 0) + Math.abs(deg.knee_flex_l ?? deg.knee_flex ?? 0);
    if (k < bend - 1e-6) [bend, best] = [k, i / 8];
  }
  const fr = frameAt(c, best, false);
  for (const side of ['r', 'l'] as const) {
    if (c.legs.some((r) => r.sides.includes(side))) continue;
    const foot = must(c.sk.byId, `foot_${side}`, 'segmento');
    out[side] = { tip: pointToWorld(fr.pose, foot.id, foot.tip), q: must(fr.pose.world, foot.id, 'segmento').rotation };
  }
  return out;
}

function solveFrame(c: CompiledClip, u: number, ankleOffset: number, pinFeet = true) {
  const sk = c.sk;
  const deg: Record<string, number> = { ...c.hold };
  for (const t of c.tracks) deg[t.dof] = evalCurve(t.curve, u);
  if (ankleOffset !== 0) for (const s of ['r', 'l']) deg[`ankle_dorsi_${s}`] = (deg[`ankle_dorsi_${s}`] ?? 0) + ankleOffset;
  const rad: Record<string, number> = toRad(deg);
  let root = placeRoot(c, rad, u);
  const fk = () => forwardKinematics(sk, rad, { clampToRom: false, root });
  let pose = fk();
  let error = 0;

  // ---- Pernas: cabeça dos metatarsos num ponto, pé com a inclinação e a abertura pedidas ----
  // O eixo do joelho segue o do pé; o pé (dorsiflexão, inversão, adução) gira até a orientação pedida e o que ele erra
  // (amplitude) volta ao alvo do tornozelo.
  const feet: {
    side: 'r' | 'l';
    ball: Vec3;
    local: Vec3;
    q: Quat;
    hinge: Vec3;
    chain: TwoBoneChain;
    ankle: Vec3;
    pole: Vec3;
  }[] = [];
  for (const r of c.legs) {
    const tg = r.spec.target;
    if (tg.kind !== 'ball') throw new Error(`Perna só aceita alvo "ball" (${c.clip.id})`);
    const pitchQ = quatFromAxisAngle([1, 0, 0], (r.pitch ? evalCurve(r.pitch, u) : 0) * DEG);
    const yaw = (r.yaw ? evalCurve(r.yaw, u) : 0) * DEG;
    for (const side of r.sides) {
      // Abertura: + = ponta do pé para fora (direito para −X, esquerdo para +X).
      const yawQ = quatFromAxisAngle([0, 1, 0], side === 'r' ? -yaw : yaw);
      const q = quatMul(yawQ, pitchQ);
      const pt = r.ball ? placeAt(r.ball, u) : [0, 0, 0] as Vec3;
      const ball = side === 'l' ? mirrorX(pt) : pt;
      const local = ballLocal(sk, side, tg.flat !== undefined);
      feet.push({
        side,
        ball,
        local,
        q,
        hinge: rotate(yawQ, [1, 0, 0]),
        chain: r.chains[side],
        ankle: sub(ball, rotate(q, local)),
        pole: side === 'l' ? mirrorX(r.spec.pole) : r.spec.pole,
      });
    }
  }
  for (let it = 0; it < (feet.length ? 4 : 0); it++) {
    for (const f of feet) {
      const res = solveTwoBone(f.chain, pose, must(sk.byId, `foot_${f.side}`, 'segmento').jointOffset, f.ankle, f.pole, rad, f.hinge);
      Object.assign(rad, res.angles);
    }
    pose = fk();
    for (const f of feet) {
      const shank = must(pose.world, `shank_${f.side}`, 'segmento');
      Object.assign(rad, anglesFromRotation(must(sk.byId, `foot_${f.side}`, 'segmento'), quatMul(quatConj(shank.rotation), f.q)));
    }
    pose = fk();
    for (const f of feet) f.ankle = add(f.ankle, sub(f.ball, pointToWorld(pose, `foot_${f.side}`, f.local)));
  }
  for (const f of feet) error = Math.max(error, distance(pointToWorld(pose, `foot_${f.side}`, f.local), f.ball));

  // ---- Pés plantados sem alvo: a planta assenta no chão (sem rolar com a abdução). A ponta aponta para onde apontaria com a
  // perna estendida (quadril e joelho a 0): com o quadril fletido a mesma rotação não gira mais em torno da vertical, e a
  // ponta fechava ao agachar ----
  if (c.clip.root.mode === 'plant') {
    const wedge = (c.clip.root.heelWedgeDeg ?? 0) * DEG;
    const plantFoot = c.clip.root.foot;
    const free = (['r', 'l'] as const).filter((s) => !feet.some((f) => f.side === s) && !((s === 'r' && plantFoot === 'l') || (s === 'l' && plantFoot === 'r')));
    const pinned = pinFeet ? plantedFeet(c) : {};
    // Pé parado no chão: a perna vai por IK até a ponta e a abertura do quadro de referência, o joelho no plano do pé
    // (com abdução e rotação fixas, o FK arrastava o pé pelo chão ao fletir o quadril).
    const held = free.flatMap((side) => {
      const ref = pinned[side];
      if (!ref) return [];
      const foot = must(sk.byId, `foot_${side}`, 'segmento');
      const fwd = rotate(ref.q, [0, 0, 1]);
      return [{ side, ref, foot, chain: chainOf(sk, `thigh_${side}`, `shank_${side}`), ankle: sub(ref.tip, rotate(ref.q, foot.tip)), pole: [fwd[0], 0, fwd[2]] as Vec3 }];
    });
    // Perto de estendido, a pelve vai à altura em que o joelho do clipe alcança o pé preso (senão ele trava reto antes do
    // topo); no fundo não, onde a pelve mais baixa passaria da flexão do quadril e o IK fecharia os joelhos.
    if (held.length) {
      let dy = 0;
      for (const h of held) {
        const hip = must(pose.world, `thigh_${h.side}`, 'segmento').position;
        const len = distance(hip, must(pose.world, h.foot.id, 'segmento').position);
        const flat = Math.hypot(h.ankle[0] - hip[0], h.ankle[2] - hip[2]);
        const w = smoothstep(60, 20, deg[`knee_flex_${h.side}`] ?? deg.knee_flex ?? 0);
        dy += w * (h.ankle[1] + Math.sqrt(Math.max(0, len * len - flat * flat)) - hip[1]);
      }
      root = { ...root, position: add(root.position, [0, dy / held.length, 0]) };
      pose = fk();
    }
    for (let it = 0; it < (held.length ? 4 : 0); it++) {
      for (const h of held) {
        const hip = must(pose.world, `thigh_${h.side}`, 'segmento').position;
        const hinge = kneeOverFoot(hip, h.ankle, length(h.chain.mid.jointOffset), length(h.foot.jointOffset), h.ref.q);
        Object.assign(rad, solveTwoBone(h.chain, pose, h.foot.jointOffset, h.ankle, h.pole, rad, hinge).angles);
      }
      pose = fk();
      for (const h of held) Object.assign(rad, anglesFromRotation(h.foot, quatMul(quatConj(must(pose.world, `shank_${h.side}`, 'segmento').rotation), h.ref.q)));
      pose = fk();
      for (const h of held) h.ankle = add(h.ankle, sub(h.ref.tip, pointToWorld(pose, h.foot.id, h.foot.tip)));
    }
    for (const h of held) error = Math.max(error, distance(pointToWorld(pose, h.foot.id, h.foot.tip), h.ref.tip));
    for (const side of free.filter((s) => !held.some((h) => h.side === s))) {
      const upright = forwardKinematics(sk, { ...rad, [`hip_flex_${side}`]: 0, [`knee_flex_${side}`]: 0 }, { clampToRom: false, root });
      const fwd = rotate(must(upright.world, `foot_${side}`, 'segmento').rotation, [0, 0, 1]);
      const yaw = quatFromAxisAngle([0, 1, 0], Math.atan2(fwd[0], fwd[2]));
      const supportRotation = wedge ? quatMul(quatFromAxisAngle([1, 0, 0], wedge), yaw) : yaw;
      const shank = must(pose.world, `shank_${side}`, 'segmento');
      Object.assign(rad, anglesFromRotation(must(sk.byId, `foot_${side}`, 'segmento'), quatMul(quatConj(shank.rotation), supportRotation)));
    }
    if (free.length) pose = fk();
  }

  // ---- Braços: passadas até assentar (a cintura escapular acompanha a elevação e o IK refaz) ----
  const gripWorld = (p: Pose, side: 'r' | 'l') => pointToWorld(p, `hand_${side}`, c.grip[side]);
  const targets: { side: 'r' | 'l'; target: Vec3 }[] = [];
  if (c.arms.length) {
    const girdle0: Record<string, number> = {};
    for (const s of ['r', 'l']) for (const d of [`clav_elev_${s}`, `scap_uprot_${s}`]) girdle0[d] = rad[d] ?? 0;
    let before: Record<string, number> = { ...rad };
    for (let pass = 0; pass < ARM_PASSES; pass++) {
      targets.length = 0;
      for (const r of c.arms) {
        for (const side of r.sides) {
          const tg = r.spec.target;
          const shoulder = must(pose.world, `upperarm_${side}`, 'segmento').position;
          const forearm = must(pose.world, `forearm_${side}`, 'segmento');
          const endLocal = rotate(quatConj(forearm.rotation), sub(gripWorld(pose, side), forearm.position));
          let target: Vec3;
          if (tg.kind === 'path' && r.path) target = side === 'l' ? mirrorX(evalPath(r.path, u)) : evalPath(r.path, u);
          else if (tg.kind === 'attach') {
            const a = localOf(sk, tg.segment, tg.point, side);
            target = pointToWorld(pose, a.segment, a.local);
          } else if (tg.kind === 'hang') {
            const len = distance(shoulder, gripWorld(pose, side));
            const out = Math.min(tg.out ?? 0, len * 0.9);
            target = add(shoulder, [side === 'r' ? -out : out, -Math.sqrt(len * len - out * out), 0]);
          }
          // Alcance do cotovelo reto: a distância do quadro realimenta a dobra e o cotovelo pisca.
          else if (tg.kind === 'plumb') target = plumbTarget(c, pose, side, shoulder, length(r.chains[side].mid.jointOffset) + length(endLocal), tg);
          else throw new Error(`Braço não aceita alvo "${tg.kind}" (${c.clip.id})`);
          const pole = side === 'l' ? mirrorX(r.spec.pole) : r.spec.pole;
          Object.assign(rad, solveTwoBone(r.chains[side], pose, endLocal, target, pole, rad).angles);
          targets.push({ side, target });
        }
      }
      pose = fk();
      if (pass === ARM_PASSES - 1 || (pass > 0 && Object.entries(rad).every(([k, v]) => Math.abs(v - (before[k] ?? 0)) < 1e-5))) break;
      before = { ...rad };
      // Ritmo: elevação do braço em relação ao tórax.
      for (const { side } of targets) {
        const arm = sub(must(pose.world, `forearm_${side}`, 'segmento').position, must(pose.world, `upperarm_${side}`, 'segmento').position);
        const down = rotate(must(pose.world, 'trunk', 'segmento').rotation, [0, -1, 0]);
        const elev = angleBetween(arm, down) / DEG;
        const extra = smoothRamp(elev - RHYTHM.startDeg, RHYTHM.kneeDeg) * RHYTHM.ratio * 0.5 * DEG;
        rad[`clav_elev_${side}`] = (girdle0[`clav_elev_${side}`] ?? 0) + extra;
        rad[`scap_uprot_${side}`] = (girdle0[`scap_uprot_${side}`] ?? 0) + extra;
      }
      pose = fk();
      if (alignBarGrip(c, pose, rad)) pose = fk();
    }
    for (const t of targets) error = Math.max(error, distance(gripWorld(pose, t.side), t.target));
  }

  // Braços só por FK (rosca em pé): a barra segue as mãos, a pegada alinha uma vez.
  if (!c.arms.length && alignBarGrip(c, pose, rad)) pose = fk();

  const grips = { r: gripWorld(pose, 'r'), l: gripWorld(pose, 'l') };
  return { deg: toDeg(rad), rad, root, pose, grips, error };
}

function resolveEquipment(c: CompiledClip, pose: Pose, grips: Readonly<Record<'r' | 'l', Vec3>>, eq: Equipment): ResolvedEquipment[] {
  const sk = c.sk;
  const handAxis = (side: 'r' | 'l') => rotate(must(pose.world, `hand_${side}`, 'segmento').rotation, [1, 0, 0]);
  switch (eq.kind) {
    case 'barbell': {
      const on = eq.on && localOf(sk, 'trunk', eq.on, 'r').local;
      if (eq.pivot) {
        const right = c.arms.some((a) => a.sides.includes('r'));
        const left = c.arms.some((a) => a.sides.includes('l'));
        const grip = right === left ? lerp(grips.r, grips.l, 0.5) : grips[right ? 'r' : 'l'];
        const dir = normalize(sub(grip, eq.pivot));
        return [
          {
            kind: 'barbell',
            center: add(eq.pivot, scale(dir, LANDMINE_HALF)),
            axis: dir,
            plates: eq.plates,
            bar: eq.bar ?? 'olympic',
            pad: false,
            pivot: eq.pivot,
          },
        ];
      }
      return [
        {
          kind: 'barbell',
          center: on ? pointToWorld(pose, 'trunk', on) : lerp(grips.r, grips.l, 0.5),
          axis: on ? rotate(must(pose.world, 'trunk', 'segmento').rotation, [1, 0, 0]) : normalize(sub(grips.l, grips.r)),
          plates: eq.plates,
          bar: eq.bar ?? (eq.plates > 0 ? 'olympic' : 'curl'),
          pad: eq.pad ?? false,
        },
      ];
    }
    case 'rail':
      return [{ kind: 'rail', from: eq.from, to: eq.to, gauge: eq.gauge }];
    case 'swing': {
      const a = localOf(sk, eq.segment, eq.point, 'r');
      return [{ kind: 'swing', pivot: eq.pivot, end: pointToWorld(pose, a.segment, a.local) }];
    }
    case 'dumbbell':
      // Um halter nas duas mãos: pendurado no prumo, a face de dentro da cabeça de cima apoiada nas palmas.
      if (eq.hands === 'shared') return [{ kind: 'dumbbell', center: add(lerp(grips.r, grips.l, 0.5), [0, -0.085, 0]), axis: [0, 1, 0], style: eq.style ?? 'round' }];
      return (eq.hands === 'r' ? (['r'] as const) : (['r', 'l'] as const)).map((s) => ({
        kind: 'dumbbell',
        center: grips[s],
        axis: handAxis(s),
        style: eq.style ?? 'round',
      }));
    case 'station':
      return [{ kind: 'station', id: eq.id, at: eq.at, yaw: eq.yaw ?? 0, params: eq.params ?? {} }];
    case 'weight': {
      const sides = eq.both ? (['r', 'l'] as const) : (['r'] as const);
      const at = sides.map((s) => {
        const a = localOf(sk, eq.segment, eq.point, s);
        return { p: pointToWorld(pose, a.segment, a.local), ax: rotate(must(pose.world, a.segment, 'segmento').rotation, [0, 1, 0]) };
      });
      return [{ kind: 'weight', shape: eq.shape, centers: at.map((x) => x.p), axes: at.map((x) => x.ax) }];
    }
    case 'band': {
      const at = (e: Vec3 | { segment: string; point: Vec3 }): Vec3 => {
        if (Array.isArray(e)) return e as unknown as Vec3;
        const t = e as { segment: string; point: Vec3 };
        const a = localOf(sk, t.segment, t.point, 'r');
        return pointToWorld(pose, a.segment, a.local);
      };
      return [{ kind: 'band', from: at(eq.anchor), to: eq.to === 'grips' ? lerp(grips.r, grips.l, 0.5) : at(eq.to) }];
    }
    case 'wheel':
      return [{ kind: 'wheel', center: lerp(grips.r, grips.l, 0.5), axis: normalize(sub(grips.l, grips.r)), radius: eq.radius }];
    case 'cable': {
      const attachment = eq.wristCuff ? { segment: 'forearm_r', point: [-0.276, 0.881, 0.061] as Vec3 } : eq.attach;
      if (attachment) {
        const a = localOf(sk, attachment.segment, attachment.point, 'r');
        const at = pointToWorld(pose, a.segment, a.local);
        return [{ kind: 'cable', grips: [at], pulley: eq.pulley, handle: 'cuff', axis: rotate(must(pose.world, a.segment, 'segmento').rotation, [0, 1, 0]), through: [], mirror: false }];
      }
      const axis = normalize(sub(grips.l, grips.r));
      if (eq.mirror)
        return (['r', 'l'] as const).map((s) => ({
          kind: 'cable',
          grips: [grips[s]],
          pulley: s === 'l' ? mirrorX(eq.pulley) : eq.pulley,
          handle: 'single',
          axis,
          through: [handAxis(s)],
          mirror: true,
        }));
      return [
        {
          kind: 'cable',
          // Pegador simples só na direita. Os demais pegadores usam as duas mãos, mesmo sem alvo de braço.
          grips: eq.handle === 'single' ? [grips.r] : [grips.r, grips.l],
          pulley: eq.pulley,
          handle: eq.handle,
          axis,
          through: eq.handle === 'single' ? [handAxis('r')] : [handAxis('r'), handAxis('l')],
          mirror: false,
        },
      ];
    }
    case 'block': {
      if (eq.segment) {
        const a = localOf(sk, eq.segment, eq.center, 'r');
        const rot = must(pose.world, a.segment, 'segmento').rotation;
        return [
          {
            kind: 'block',
            role: eq.role,
            center: pointToWorld(pose, a.segment, a.local),
            size: eq.size,
            pitch: xAngle(rot) / DEG + (eq.pitch ?? 0),
            moving: true,
          },
        ];
      }
      return [
        {
          kind: 'block',
          role: eq.role,
          center: eq.center,
          size: eq.size,
          pitch: eq.pitch ?? 0,
          moving: false,
        },
      ];
    }
    case 'pad': {
      const sides = eq.both ? (['r', 'l'] as const) : (['r'] as const);
      const centers = sides.map((s) => {
        const a = localOf(sk, eq.segment, eq.point, s);
        return pointToWorld(pose, a.segment, a.local);
      });
      const seg = eq.segment;
      const joint = pointToWorld(pose, seg, [0, 0, 0]);
      return [
        {
          kind: 'pad',
          centers,
          pivot: eq.lever ? [eq.both ? joint[0] : (centers[0]?.[0] ?? joint[0]), joint[1], joint[2]] : null,
        },
      ];
    }
  }
}

/** Pontos do pé perto do chão (tornozelo e ponta), para a sombra. */
function contactsOf(sk: EngineSkeleton, pose: Pose): Vec3[] {
  const out: Vec3[] = [];
  for (const s of ['r', 'l'] as const) {
    const foot = must(sk.byId, `foot_${s}`, 'segmento');
    for (const p of [pointToWorld(pose, foot.id, [0, 0, 0]), pointToWorld(pose, foot.id, foot.tip)]) if (p[1] < 0.15) out.push(p);
  }
  return out;
}

function frameAt(c: CompiledClip, u: number, pinFeet = true): ReturnType<typeof solveFrame> {
  const bal = c.clip.balance;
  if (!bal || c.clip.root.mode !== 'plant') return solveFrame(c, u, 0, pinFeet);
  // Equilíbrio: o centro de massa (corpo + carga nas mãos) sobre o meio do pé. Mais dorsiflexão = corpo à frente.
  const k = c.sk.stature / 1.75;
  const target = must(c.sk.neutralOrigin, 'foot_r', 'segmento')[2] + MIDFOOT_AHEAD_OF_ANKLE * k;
  const load: PointMass[] =
    bal.massKg > 0
      ? (['r', 'l'] as const).map((s) => ({
          id: `load_${s}`,
          segment: `hand_${s}`,
          local: c.grip[s],
          mass: bal.massKg / 2,
        }))
      : [];
  const ms = [...c.masses, ...load];
  const f = (off: number) => {
    const fr = solveFrame(c, u, off, pinFeet);
    return { fr, z: centerOfMass(fr.pose, ms)[2] - target };
  };
  let [lo, hi] = bal.rangeDeg;
  const a = f(lo);
  if (a.z >= 0) return a.fr;
  const b = f(hi);
  if (b.z <= 0) return b.fr;
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid).z < 0) lo = mid;
    else hi = mid;
  }
  return f((lo + hi) / 2).fr;
}

export function evaluateClip(c: CompiledClip, u: number): MotionFrame {
  const fr = frameAt(c, u);
  const equipment = c.clip.equipment.flatMap((e) => resolveEquipment(c, fr.pose, fr.grips, e));
  return {
    u,
    deg: fr.deg,
    pose: fr.pose,
    root: fr.root,
    grips: fr.grips,
    fingers: c.fingers,
    toes: toesOf(c, u),
    balls: ballsOf(c, fr.pose),
    equipment,
    load: loadOf(c, u, fr, equipment),
    contacts: contactsOf(c.sk, fr.pose),
    error: fr.error,
  };
}

function ballsOf(c: CompiledClip, pose: Pose): Partial<Record<'r' | 'l', Vec3>> {
  const out: Partial<Record<'r' | 'l', Vec3>> = {};
  for (const r of c.legs) {
    const tg = r.spec.target;
    if (tg.kind !== 'ball') continue;
    for (const s of r.sides) out[s] = pointToWorld(pose, `foot_${s}`, ballLocal(c.sk, s, tg.flat !== undefined));
  }
  return out;
}

/** Pé que passa da inclinação em que a sola assenta (`flat`): os dedos ficam no apoio e a junta da base estende. */
function toesOf(c: CompiledClip, u: number): Record<'r' | 'l', number> {
  const t = { r: 0, l: 0 };
  for (const r of c.legs) {
    const tg = r.spec.target;
    if (tg.kind !== 'ball' || tg.flat === undefined || !r.pitch) continue;
    // Flexão dos dedos até 35° (calcanhar abaixo do apoio), extensão até 60°.
    const a = Math.min(60, Math.max(-35, evalCurve(r.pitch, u) - tg.flat)) * DEG;
    for (const s of r.sides) t[s] = a;
  }
  return t;
}

/**
 * Ponto do pé que vai ao alvo `ball`, no frame do pé: a ponta dos dedos ou, com `flat`, a cabeça dos metatarsos, onde o
 * pé gira sobre a borda do apoio e os dedos dobram.
 */
export function ballLocal(sk: EngineSkeleton, side: 'r' | 'l', flat: boolean): Vec3 {
  const tip = must(sk.byId, `foot_${side}`, 'segmento').tip;
  return flat ? add(tip, [0, 0, -TOE_LENGTH * (sk.stature / 1.75)]) : tip;
}

function loadOf(c: CompiledClip, u: number, fr: ReturnType<typeof solveFrame>, eq: readonly ResolvedEquipment[]): MotionFrame['load'] {
  const L = c.clip.load;
  const handle =
    c.arms.some((a) => a.sides.length === 2) || eq.some((e) => e.kind === 'barbell' || (e.kind === 'cable' && e.grips.length === 2))
      ? lerp(fr.grips.r, fr.grips.l, 0.5)
      : fr.grips.r;
  if (L.kind === 'gravity') {
    if (L.segment && L.point) {
      const a = localOf(c.sk, L.segment, L.point, 'r');
      return {
        point: pointToWorld(fr.pose, a.segment, a.local),
        dir: [0, -1, 0],
      };
    }
    const bar = eq.find((e) => e.kind === 'barbell');
    return {
      point: bar && bar.kind === 'barbell' ? bar.center : handle,
      dir: [0, -1, 0],
    };
  }
  if (L.kind === 'cable') {
    const cab = eq.find((e) => e.kind === 'cable');
    if (!cab || cab.kind !== 'cable') return null;
    const at = cab.grips.length === 1 ? (cab.grips[0] ?? fr.grips.r) : handle;
    return { point: at, dir: normalize(sub(cab.pulley, at)) };
  }
  if (L.kind === 'band') {
    const b = eq.find((e) => e.kind === 'band');
    if (!b || b.kind !== 'band') return null;
    return { point: b.to, dir: normalize(sub(b.from, b.to)) };
  }
  if (L.kind === 'guided') {
    // Contra o caminho do ponto na fase concêntrica (diferença finita em u).
    const pointOf = (pose: Pose, grips: Readonly<Record<'r' | 'l', Vec3>>): Vec3 => {
      if (L.segment && L.point) {
        const a = localOf(c.sk, L.segment, L.point, 'r');
        return pointToWorld(pose, a.segment, a.local);
      }
      return c.arms.some((a) => a.sides.length === 2) ? lerp(grips.r, grips.l, 0.5) : grips.r;
    };
    const here = pointOf(fr.pose, fr.grips);
    const du = u < 0.98 ? 0.02 : -0.02;
    const next = solveFrame(c, u + du, 0);
    const vel = scale(sub(pointOf(next.pose, next.grips), here), Math.sign(du));
    if (length(vel) < 1e-6) return null;
    // A concêntrica é sempre u crescente: a carga aponta contra.
    return { point: here, dir: normalize(scale(vel, -1)) };
  }
  // Alavanca: perpendicular ao braço da máquina (no plano sagital), contra a fase concêntrica.
  const pad = eq.find((e) => e.kind === 'pad' && e.pivot);
  if (!pad || pad.kind !== 'pad' || !pad.pivot) return null;
  const center = pad.centers[0] ?? pad.pivot;
  const r = sub(center, pad.pivot);
  let dir = normalize(cross([1, 0, 0], r));
  // Sentido: o rolo anda para lá quando u cresce; a carga vai contra a concêntrica.
  const du = u < 0.98 ? 0.02 : -0.02;
  const next = solveFrame(c, u + du, 0);
  const pe = c.clip.equipment.find((e) => e.kind === 'pad' && e.lever);
  if (pe && pe.kind === 'pad') {
    const a = localOf(c.sk, pe.segment, pe.point, 'r');
    const vel = scale(sub(pointToWorld(next.pose, a.segment, a.local), center), Math.sign(du));
    // A concêntrica é u crescente: a resistência vai contra esse sentido.
    const towardOut = vel[0] * dir[0] + vel[1] * dir[1] + vel[2] * dir[2] > 0;
    if (towardOut) dir = scale(dir, -1);
  }
  return length(dir) > 0 ? { point: center, dir } : null;
}
