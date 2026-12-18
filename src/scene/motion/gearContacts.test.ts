/**
 * Atravessamento contra o equipamento como é desenhado (estações, barra, halteres, cabos), em 13 amostras por clipe.
 * Falha para os lotes já revistos (`GEAR_ENFORCED`); o resto só relata (`--silent=false` para ver) até a revisão chegar nele.
 */
import { describe, expect, it } from 'vitest';
import { evaluateClip } from '@/engine/motion/evaluate';
import { library } from '@/features/library/catalog';
import { compiledClip } from '@/features/library/motion';
import { EquipmentView } from './equipment';
import { GEAR_LIMIT, gearHits } from './gearContacts';

const GEAR_ENFORCED = new Set<string>([
  'dumbbell_curl', 'dumbbell_preacher_curl', 'machine_preacher_curl', 'hammer_preacher_curl', 'cable_hammer_curl',
  'high_cable_curl', 'concentration_curl', 'lying_dumbbell_curl', 'katana_extension', 'cross_body_cable_extension',
  'single_arm_pushdown', 'jm_press', 'triceps_dip', 'dumbbell_skull_crusher', 'cable_wrist_curl',
  'ab_wheel_rollout', 'decline_crunch', 'reverse_crunch', 'hanging_knee_raise', 'lying_leg_raise',
  'side_back_extension', 'neck_flexion', 'neck_extension', 'single_leg_calf_raise', 'donkey_calf_raise',
  'donkey_kick', 'fire_hydrant', 'side_lying_hip_abduction', 'ankle_weight_leg_curl', 'copenhagen_adduction',
  'smith_bench_press', 'smith_incline_press', 'machine_incline_press', 'deficit_push_up', 'seated_cable_fly',
  'high_to_low_cable_fly', 'dumbbell_fly', 'cable_press_around', 'neutral_grip_pulldown', 'wide_grip_pulldown',
  'neutral_grip_pull_up', 'wide_grip_cable_row', 'single_arm_cable_row', 't_bar_row', 'meadows_row',
  'pendlay_row', 'seal_row', 'inverted_row', 'machine_high_row', 'kelso_shrug',
  'rear_delt_row', 'cable_lateral_raise', 'machine_lateral_raise', 'lean_away_lateral_raise', 'cable_y_raise',
  'reverse_cable_fly', 'arnold_press', 'landmine_press', 'cable_upright_row', 'cable_internal_rotation',
  'squat', 'front_squat', 'goblet_squat', 'deadlift', 'romanian_deadlift', 'bench_press', 'lat_pulldown', 'barbell_row', 'seated_cable_row',
  'barbell_curl', 'hack_squat', 'pendulum_squat', 'leg_press', 'bulgarian_split_squat', 'reverse_lunge', 'sissy_squat', 'reverse_nordic',
  'leg_extension', 'reclined_leg_extension', 'standing_calf_raise', 'seated_calf_raise', 'leg_press_calf_raise', 'tibialis_raise',
  'seated_leg_curl', 'lying_leg_curl', 'seated_hip_abduction', 'leaned_hip_abduction', 'seated_hip_adduction', 'hip_thrust', 'back_extension',
  'nordic_curl', 'stiff_leg_deadlift', 'incline_bench_press', 'dumbbell_bench_press', 'incline_dumbbell_press', 'close_grip_bench_press',
  'machine_chest_press', 'cable_fly', 'low_to_high_cable_fly', 'pec_deck', 'chest_dip', 'push_up', 'pull_up', 'chin_up', 'single_arm_pulldown',
  'chest_supported_row', 'one_arm_dumbbell_row', 'cable_pullover', 'dumbbell_pullover', 'shrug', 'face_pull', 'reverse_pec_deck', 'overhead_press', 'seated_dumbbell_press', 'machine_shoulder_press', 'lateral_raise',
  'behind_back_cable_lateral_raise', 'cable_external_rotation', 'incline_y_raise', 'crunch', 'cable_crunch', 'hanging_leg_raise',
  'incline_dumbbell_curl', 'bayesian_curl', 'preacher_curl', 'hammer_curl', 'spider_curl', 'reverse_curl', 'overhead_triceps_extension', 'triceps_pushdown',
  'skull_crusher', 'overhead_dumbbell_extension', 'wrist_curl', 'reverse_wrist_curl',
  'dumbbell_rdl', 'b_stance_rdl', 'sumo_deadlift', 'low_bar_squat', 'single_leg_extension',
  'glute_bridge', 'single_leg_hip_thrust', 'heel_elevated_squat', 'glute_ham_raise', 'cossack_squat',
  'front_foot_elevated_split_squat', 'forward_lunge', 'step_up',
  'smith_squat', 'single_leg_press', 'belt_squat', 'machine_hip_thrust', 'standing_leg_curl',
  'reverse_hyper', 'glute_back_extension',
  'trap_bar_deadlift', 'cable_glute_kickback', 'cable_hip_abduction', 'cable_hip_adduction',
  'cable_hip_flexion', 'glute_medius_kickback',
]);
const GEAR_EXCEPTIONS: Record<string, string> = {
  bayesian_curl: 'o cabo da polia baixa passa rente ao braço atrás do tronco; clipe aprovado pelo usuário, a cápsula acusa ~4 cm a mais que a pele',
};
// Pares em que a cápsula exagera a pele (conferidos de perto na folha): só esse par sai da conta, com o motivo.
const SHOULDER_PAD = [/^trunk×pad\d$/, 'ombreira no trapézio: o domo da cápsula do tronco acusa ~5 cm a mais que a pele (`foco=ombro`)'] as const;
const LEG_PRESS_SEAT = [/^pelvis×block0$/, 'glúteo no assento: com o quadril fletido a cápsula da pelve passa da pele (`foco=quadril`)'] as const;
const PREACHER = [/^((forearm_[rl]|trunk)×block0|(thigh_[rl]|pelvis)×block1)$/, 'peito no alto do estofado e pelve no assento (apoios do exercício): as cápsulas acusam até 4 cm a mais que a pele (`foco=ombro`)'] as const;
const SMITH_GUIDE = [/^barbell0×smith_carriage$/, 'a barra encaixa no mancal do carro'] as const;
const LANDMINE_PIVOT = [/^barbell0×landmine_base$/, 'a extremidade da barra encaixa no pivô'] as const;
const SCOTT_PAD = [/^(upperarm_[rl]×block0|pelvis×block1)$/, 'braço na almofada Scott e pelve no assento'] as const;
const RIGHT_ANKLE_WEIGHT = [/^shank_r×weight0$/, 'a caixa da caneleira inclui a própria canela'] as const;
const RIGHT_ANKLE_CUFF = [/^shank_r×cuff0$/, 'a tornozeleira envolve a própria canela'] as const;
const SINGLE_HANDLE = [/^forearm_r×cable0$/, 'a caixa do pegador alcança a parte distal do antebraço junto à pegada'] as const;
const SOFT_PAIRS: Record<string, readonly [RegExp, string]> = {
  dumbbell_preacher_curl: SCOTT_PAD,
  machine_preacher_curl: SCOTT_PAD,
  hammer_preacher_curl: SCOTT_PAD,
  concentration_curl: [/^pelvis×block0$/, 'pelve apoiada no estofado do banco'],
  katana_extension: SINGLE_HANDLE,
  single_arm_pushdown: SINGLE_HANDLE,
  jm_press: SMITH_GUIDE,
  lying_leg_raise: [/^shank_[rl]×weight0$/, 'as caixas das caneleiras incluem as próprias canelas'],
  donkey_kick: RIGHT_ANKLE_WEIGHT,
  fire_hydrant: RIGHT_ANKLE_WEIGHT,
  side_lying_hip_abduction: RIGHT_ANKLE_WEIGHT,
  ankle_weight_leg_curl: RIGHT_ANKLE_WEIGHT,
  side_back_extension: [/^(thigh_l×(block0|decline_bench)|(foot_l|shank_l)×(block1|decline_bench))$/, 'coxa no estofado e perna inferior no apoio inclinado'],
  smith_bench_press: SMITH_GUIDE,
  smith_incline_press: SMITH_GUIDE,
  smith_squat: SMITH_GUIDE,
  inverted_row: SMITH_GUIDE,
  meadows_row: LANDMINE_PIVOT,
  landmine_press: LANDMINE_PIVOT,
  preacher_curl: PREACHER,
  hack_squat: SHOULDER_PAD,
  pendulum_squat: SHOULDER_PAD,
  standing_calf_raise: SHOULDER_PAD,
  leg_press: LEG_PRESS_SEAT,
  leg_press_calf_raise: LEG_PRESS_SEAT,
  single_leg_press: LEG_PRESS_SEAT,
  standing_leg_curl: [/^shank_r×pad0$/, 'a canela encosta no rolo distal durante a flexão'],
  cable_glute_kickback: RIGHT_ANKLE_CUFF,
  cable_hip_abduction: RIGHT_ANKLE_CUFF,
  cable_hip_adduction: RIGHT_ANKLE_CUFF,
  cable_hip_flexion: RIGHT_ANKLE_CUFF,
  glute_medius_kickback: RIGHT_ANKLE_CUFF,
};

describe('atravessamento contra o equipamento desenhado', () => {
  it('nada passa do limite fora dos contatos declarados', () => {
    const lines: string[] = [];
    const wrong: string[] = [];
    for (const ex of library) {
      const c = compiledClip(ex.id);
      if (!c) continue;
      const view = new EquipmentView([0, 0.25, 0.5, 0.75, 1].map((u) => evaluateClip(c, u)));
      const worst = new Map<string, { d: number; u: number }>();
      for (let i = 0; i <= 12; i++) {
        const f = evaluateClip(c, i / 12);
        view.update(f, false);
        for (const h of gearHits(view, c, f)) {
          if (h.depthM <= GEAR_LIMIT[h.kind]) continue;
          if (SOFT_PAIRS[ex.id]?.[0].test(`${h.a}×${h.b}`)) continue;
          const k = `${h.a}×${h.b}`;
          if ((worst.get(k)?.d ?? 0) < h.depthM) worst.set(k, { d: h.depthM, u: f.u });
        }
      }
      view.dispose();
      if (!worst.size) continue;
      const desc = [...worst].sort((a, b) => b[1].d - a[1].d).map(([k, v]) => `${k} ${(v.d * 100).toFixed(1)} cm (u ${v.u.toFixed(2)})`);
      lines.push(`${ex.id}: ${desc.join('; ')}`);
      if (GEAR_ENFORCED.has(ex.id) && !(ex.id in GEAR_EXCEPTIONS)) wrong.push(`${ex.id}: ${desc.join('; ')}`);
    }
    console.log(`[equipamento] ${lines.length} de ${library.length} exercícios com atravessamento\n${lines.join('\n')}`);
    expect(wrong).toEqual([]);
  }, 120_000);
});
