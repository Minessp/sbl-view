/**
 * Clipe de movimento: uma repetição de um exercício como dado. O motor (`engine/motion/`) avalia o clipe em u ∈ [0, 1]:
 * u = 0 é a ponta em que os músculos-alvo ficam alongados e u = 1 a ponta encurtada (a concêntrica vai sempre de 0 a 1).
 * O tempo diz de que ponta a repetição parte e quanto dura cada trecho.
 *
 * Convenções (iguais às do esqueleto): graus; DOF sem sufixo de lado vale para os dois lados; pontos do corpo são dados na
 * pose neutra (mundo, 1,75 m) do lado direito, e o esquerdo sai por espelhamento em X.
 */
import { z } from 'zod';
import { Evidence } from './evidence';

const Vec3 = z.tuple([z.number(), z.number(), z.number()]).readonly();
const Dof = z.string().regex(/^[a-z_]+$/);

/** Valores por quadro-chave em u (graus). Interpolação monótona: não passa dos valores dados. */
export const DegKeys = z.array(z.object({ u: z.number().min(0).max(1), deg: z.number() })).min(2);
export type DegKeys = z.infer<typeof DegKeys>;

/** Trilha de um DOF. Mesmo formato de `KeyTrajectory` (exercise.ts), com u no lugar de t. */
export const MotionTrack = z.object({ dof: Dof, keys: DegKeys });

/** Ponto fixo (mundo) ou caminho por quadros-chave em u. */
const Place = z.union([Vec3, z.array(z.object({ u: z.number().min(0).max(1), p: Vec3 })).min(1)]);
export type Place = z.infer<typeof Place>;

/** Graus fixos ou por quadro-chave. */
const Angle = z.union([z.number(), DegKeys]);
export type Angle = z.infer<typeof Angle>;

export const Support = z.enum(['standing', 'seated', 'supine', 'prone', 'incline', 'hanging', 'kneeling', 'quadruped', 'side_lying']);
export type Support = z.infer<typeof Support>;

/**
 * Onde o corpo se apoia.
 * - plant: pés no chão (o pé direito fica na transformação neutra; a pose é simétrica, então o esquerdo também).
 * - pin: um ponto do corpo fica preso a um ponto do mundo (assento, banco, degrau) ou segue um caminho em u (barra fixa,
 *   trenó do hack); a raiz gira por `pitch` (graus em X: + = inclina para a frente, −90 = deitado de costas, +90 = de bruços).
 *   Segmento com lado explícito (`shank_l`: joelho esquerdo no banco) recebe o ponto do próprio lado, sem espelho.
 */
export const RootSpec = z.discriminatedUnion('mode', [
  /** `foot: 'l' | 'r'`: só esse pé ancora; a outra perna fica livre (FK pelas trilhas do lado oposto). */
  z.object({ mode: z.literal('plant'), foot: z.enum(['both', 'l', 'r']).optional(), heelWedgeDeg: z.number().min(0).max(30).optional() }),
  z.object({
    mode: z.literal('pin'),
    segment: z.string(),
    point: Vec3,
    at: Place,
    pitch: Angle.optional(),
    /** Giro em Z (deitado de lado = ±90) e em Y, em graus. */
    roll: Angle.optional(),
    yaw: Angle.optional(),
  }),
]);
export type RootSpec = z.infer<typeof RootSpec>;

/**
 * Alvo de uma cadeia de dois ossos (braço: ombro + cotovelo, ponta = pegada na mão; perna: quadril + joelho, ponta =
 * tornozelo).
 * - path: caminho no mundo por quadros-chave (lado direito).
 * - attach: ponto de outro segmento (barra nas costas, barra no quadril).
 * - hang: braço solto na vertical, abaixo do ombro; `out` (m) afasta a mão para fora (halter que passaria pela coxa).
 * - plumb: barra no prumo do meio do pé (+ `ahead`, m), rente às pernas: a pegada desce na vertical sobre o meio do pé
 *   e, onde a coxa ou a canela estão mais à frente, encosta nelas por fora. `lineZ` fixa a linha em Z no mundo.
 * - ball: perna com a cabeça dos metatarsos presa num ponto (ou num caminho: plataforma do leg press) e o pé com inclinação
 *   dada (0 = apoiado, + = calcanhar sobe) e abertura `yaw` (graus, + = ponta para fora; o joelho acompanha a ponta).
 */
export const ReachTarget = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('path'),
    keys: z.array(z.object({ u: z.number().min(0).max(1), p: Vec3 })).min(1),
  }),
  z.object({ kind: z.literal('attach'), segment: z.string(), point: Vec3 }),
  z.object({ kind: z.literal('hang'), out: z.number().min(0).max(0.3).optional() }),
  z.object({ kind: z.literal('plumb'), ahead: z.number().optional(), lineZ: z.number().optional() }),
  /** `flat`: inclinação do pé (graus) em que a sola assenta no apoio; fora dela os dedos dobram e ficam nele. */
  z.object({ kind: z.literal('ball'), point: Place, pitch: Angle.optional(), yaw: Angle.optional(), flat: z.number().optional() }),
]);
export type ReachTarget = z.infer<typeof ReachTarget>;

/**
 * `side: 'l'` = só o membro esquerdo, com o alvo dado no lado direito (espelhado em X), como todo ponto do clipe: avanço
 * (perna de trás), apoio da mão no banco.
 */
export const Reach = z.object({
  limb: z.enum(['arm', 'leg']),
  side: z.enum(['both', 'r', 'l']),
  target: ReachTarget,
  /** Para onde aponta o cotovelo/joelho (mundo, lado direito). */
  pole: Vec3,
});
export type Reach = z.infer<typeof Reach>;

/** Equilíbrio: o tornozelo ajusta para o centro de massa (corpo + carga) ficar sobre o meio do pé. Só com `plant`. */
export const Balance = z.object({
  massKg: z.number().min(0),
  rangeDeg: z.tuple([z.number(), z.number()]),
});

/** Estação: estrutura desenhada a partir das peças do próprio clipe (`scene/motion/gear/stations/`). */
export const StationId = z.enum([
  'power_rack',
  'bench_rack',
  'flat_bench',
  'adjustable_bench',
  'preacher_bench',
  'lat_tower',
  'row_station',
  'dip_station',
  'hyper_bench',
  'nordic_anchor',
  'leg_extension',
  'leg_curl_seated',
  'leg_curl_lying',
  'hack_squat',
  'pendulum',
  'leg_press',
  'calf_standing',
  'calf_seated',
  'hip_abductor',
  'pec_deck',
  'chest_press',
  'shoulder_press',
  'smith_machine',
  'belt_squat_machine',
  'ghd_bench',
  'hip_thrust_machine',
  'reverse_hyper_machine',
  'leg_curl_standing',
  'incline_press_machine',
  'tbar_row_machine',
  'high_row_machine',
  'lateral_raise_machine',
  'seal_row_bench',
  'landmine_base',
  'neutral_pullup_station',
  'preacher_machine',
  'captain_chair',
  'decline_bench',
  'donkey_calf_machine',
]);
export type StationId = z.infer<typeof StationId>;

export const Equipment = z.discriminatedUnion('kind', [
  /**
   * Barra entre as duas pegadas. `bar`: olímpica (2,2 m, mangas e anilhas; padrão com anilhas), curta (barra fixa de
   * rosca, padrão sem anilhas) ou fixa (barra de pegada da estação de barra fixa, com montantes até o chão). `on`: barra
   * apoiada no tronco (ponto na pose neutra), não nas mãos; a pronação não gira pela barra (apoio frontal: o punho não
   * chega à extensão que a mão ao longo da barra pediria).
   */
  z.object({
    kind: z.literal('barbell'),
    plates: z.number().int().min(0).max(4),
    bar: z.enum(['olympic', 'curl', 'fixed', 'smith', 'hex']).optional(),
    on: Vec3.optional(),
    /** Landmine: a barra gira num pivô (mundo) e vai do pivô até a pegada. */
    pivot: Vec3.optional(),
    /** Espuma no meio da barra (elevação pélvica): a barra apoia no quadril sem marcar o osso. */
    pad: z.boolean().optional(),
  }),
  /**
   * Halter em cada mão, só na direita (`hands: 'r'`) ou um só nas duas (`shared`: em pé, as palmas sob a cabeça de cima,
   * como no goblet e no pullover); cabeça redonda (padrão) ou sextavada.
   */
  z.object({ kind: z.literal('dumbbell'), hands: z.enum(['both', 'r', 'shared']).optional(), style: z.enum(['round', 'hex']).optional() }),
  /**
   * Cabo da pegada (média das mãos) até a roldana. `single` = pegador de uma mão (só a direita). `mirror` = um cabo por
   * mão, cada um na sua roldana (a esquerda espelhada): crucifixo, cross-over.
   */
  z.object({
    kind: z.literal('cable'),
    pulley: Vec3,
    handle: z.enum(['bar', 'rope', 'v', 'parallel', 'single', 'cuff']),
    mirror: z.boolean().optional(),
    /** Alterna o pegador pela munhequeira direita nas variações da elevação lateral. */
    wristCuff: z.union([z.literal(0), z.literal(1)]).optional(),
    /** Tornozeleira ou munhequeira: o cabo sai de um ponto do segmento (pose neutra), não da pegada. */
    attach: z.object({ segment: z.string(), point: Vec3 }).optional(),
  }),
  /** Caneleira (`ankle`) ou anilha solta (`plate`) presa a um ponto de segmento; `both`: um em cada lado. */
  z.object({
    kind: z.literal('weight'),
    shape: z.enum(['ankle', 'plate']),
    segment: z.string(),
    point: Vec3,
    both: z.boolean().optional(),
  }),
  /** Elástico da âncora (mundo ou ponto de segmento) até as pegadas ou outro ponto de segmento. */
  z.object({
    kind: z.literal('band'),
    anchor: z.union([Vec3, z.object({ segment: z.string(), point: Vec3 })]),
    to: z.union([z.literal('grips'), z.object({ segment: z.string(), point: Vec3 })]),
  }),
  /** Roda abdominal entre as pegadas. */
  z.object({ kind: z.literal('wheel'), radius: z.number().positive() }),
  /**
   * Peça: banco, assento, encosto, degrau, plataforma. Caixa com inclinação em X (graus). Com `segment`, a peça anda com o
   * segmento (centro dado na pose neutra; inclinação somada à do segmento): plataforma do leg press, trenó do hack.
   */
  z.object({
    kind: z.literal('block'),
    role: z.enum(['bench', 'seat', 'back', 'step', 'platform']),
    center: Vec3,
    size: Vec3,
    pitch: z.number().optional(),
    segment: z.string().optional(),
  }),
  /** Trilhos da máquina (hack, leg press): dois tubos paralelos de `from` a `to` (mundo), afastados `gauge` (m). */
  z.object({ kind: z.literal('rail'), from: Vec3, to: Vec3, gauge: z.number().positive() }),
  /** Braço pendular (pêndulo): tubo do eixo fixo `pivot` até um ponto de segmento (pose neutra), que anda com ele. */
  z.object({ kind: z.literal('swing'), pivot: Vec3, segment: z.string(), point: Vec3 }),
  /**
   * Rolo preso a um segmento (ponto na pose neutra). `lever`: o braço da máquina gira na articulação proximal do
   * segmento (joelho, no rolo da perna). `both`: um rolo de cada lado (ombreiras).
   */
  z.object({
    kind: z.literal('pad'),
    segment: z.string(),
    point: Vec3,
    lever: z.boolean(),
    both: z.boolean(),
  }),
  /**
   * Estação (gaiola, suporte de supino, bancos): lê a barra, os blocos, os rolos e os cabos do clipe e desenha a estrutura
   * que os liga ao chão, sem repetir coordenada. `at`/`yaw` deslocam e giram a estação inteira; `params` são medidas
   * próprias de cada uma (m).
   */
  z.object({
    kind: z.literal('station'),
    id: StationId,
    at: Vec3.optional(),
    yaw: z.number().optional(),
    params: z.record(z.string(), z.number()).optional(),
  }),
]);
export type Equipment = z.infer<typeof Equipment>;

/**
 * Vetor da carga (o que o músculo-alvo enfrenta).
 * - gravity: peso na pegada (ou num ponto de segmento).
 * - cable: da pegada para a roldana.
 * - lever: no rolo com alavanca, perpendicular ao braço da máquina, contra a fase concêntrica.
 * - guided: máquina de trilho ou de braço (hack, leg press, supino máquina, abdutora): contra o caminho do ponto (pegada ou
 *   ponto de segmento) na fase concêntrica.
 */
export const Load = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('gravity'),
    segment: z.string().optional(),
    point: Vec3.optional(),
  }),
  z.object({ kind: z.literal('cable') }),
  /** Elástico: do ponto preso para a âncora; cresce com o estiramento (só a direção vale no vetor). */
  z.object({ kind: z.literal('band') }),
  z.object({ kind: z.literal('lever') }),
  z.object({
    kind: z.literal('guided'),
    segment: z.string().optional(),
    point: Vec3.optional(),
  }),
]);
export type Load = z.infer<typeof Load>;

/**
 * Segundos de cada trecho: excêntrica (u 1 → 0), pausa alongado (u = 0), concêntrica (u 0 → 1), pausa encurtado (u = 1).
 * `start`: ponta de onde o exercício parte (rosca e puxada partem alongadas; agachamento e supino, encurtadas).
 */
export const Tempo = z.object({
  eccentric: z.number().positive(),
  stretched: z.number().min(0),
  concentric: z.number().positive(),
  shortened: z.number().min(0),
  start: z.enum(['stretched', 'shortened']),
});
export type Tempo = z.infer<typeof Tempo>;

export const MotionClip = z.object({
  id: z.string().regex(/^[a-z_]+$/),
  support: Support,
  root: RootSpec,
  /** Pose fixa (graus). */
  hold: z.record(Dof, z.number()),
  tracks: z.array(MotionTrack),
  reach: z.array(Reach),
  balance: Balance.optional(),
  /** Ponto de pegada na mão (pose neutra, lado direito). Padrão: centro da palma (`engine/motion/evaluate.ts`). */
  grip: Vec3.optional(),
  /** Quanto cada mão fecha (0 espalmada … 1 fechada). Sem isso, sai do implemento (`engine/motion/evaluate.ts`). */
  fingers: z.object({ r: z.number().min(0).max(1).optional(), l: z.number().min(0).max(1).optional() }).optional(),
  equipment: z.array(Equipment),
  load: Load,
  tempo: Tempo,
  /** Câmera inicial do player. */
  view: z.enum(['front', 'side', 'back', 'diagonal']),
  evidence: Evidence,
});
export type MotionClip = z.infer<typeof MotionClip>;

/** Arquivo: clipe completo ou molde parametrizado (expandido pelo motor, `engine/motion/molds.ts`). */
export const ClipEntry = z.union([
  MotionClip,
  z.object({
    id: z.string().regex(/^[a-z_]+$/),
    mold: z.enum(['curl', 'press', 'row', 'squat', 'fly', 'raise', 'pulldown', 'legswing', 'hinge']),
    params: z.record(z.string(), z.unknown()),
    evidence: Evidence,
  }),
]);
export type ClipEntry = z.infer<typeof ClipEntry>;
export const ClipFile = z.array(ClipEntry);
