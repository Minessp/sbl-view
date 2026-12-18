/**
 * Materiais do equipamento sob a luz do estúdio (a mesma do corpo, `LIGHT_GLSL`). Um shader só, com cinco acabamentos:
 * - chrome: cromo da barra e dos puxadores, reflexo do ambiente (céu/chão do estúdio) e faixa da softbox da key;
 * - steel: aço pintado do quadro, acetinado;
 * - iron: ferro fundido das anilhas, fosco com grão;
 * - pad: estofado, quase fosco, brilho de couro na borda e costura;
 * - rubber: borracha (pegadores, piso da plataforma), fosca.
 * Desenhos procedurais no espaço do objeto (sem textura): recartilhado em cilindro de eixo Y, chapa xadrez no plano XZ.
 */
import { ShaderMaterial, Vector3 } from 'three';
import { LIGHT_GLSL } from '../../body/material';
import { palette, rig } from '../../body/rig';

export type Finish = 'chrome' | 'steel' | 'iron' | 'pad' | 'rubber' | 'cable';
/** 0 liso; 1 recartilhado; 2 chapa xadrez; 3 costura de estofado; 4 trama e costura da cinta. */
export type Pattern = 0 | 1 | 2 | 3 | 4;

const vertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vO;
  varying vec2 vUv;
  varying float vWy;
  void main() {
    vO = position;
    vUv = uv;
    vWy = (modelMatrix * vec4(position, 1.0)).y;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = mv.xyz;
    vN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mv;
  }
`;

/** Altura (m) acima da qual nada do equipamento passa (coluna da polia): a frente da montagem vai do chão até aqui. */
const APPEAR_TOP = 2.6;

/** Montagem do equipamento (0 = nada, 1 = inteiro): um uniform para todos os materiais; o player anima na troca de rota. */
export const gearAppear = { value: 1 };

const fragment = /* glsl */ `
  #define APPEAR_TOP ${APPEAR_TOP.toFixed(2)}
  uniform vec3 uColor;
  uniform float uMetal;
  uniform float uGloss;
  uniform float uSpec;
  uniform float uGrain;
  uniform float uSheen;
  uniform int uPattern;
  uniform float uScale;
  uniform vec3 uSize;
  uniform float uAppear;
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vO;
  varying vec2 vUv;
  varying float vWy;
  ${LIGHT_GLSL}

  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }

  void main() {
    // Montagem (troca de rota): revela de baixo para cima com uma linha acesa na frente.
    float front = mix(-0.06, APPEAR_TOP, uAppear);
    if (uAppear < 1.0 && vWy > front) discard;
    vec3 n = normalize(vN);
    if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(-vView);
    vec3 albedo = toLinear(uColor);
    float spec = uSpec;
    float gloss = uGloss;
    // Grão do material (ferro fundido, couro).
    float g = noise3(vO * 900.0) * 0.6 + noise3(vO * 180.0) * 0.4;
    albedo *= 1.0 + (g - 0.5) * uGrain;

    if (uPattern == 1) {
      // Recartilhado: losangos em volta do cilindro (eixo Y), cada um com uma face que pega a luz.
      // Passo de 2,5 mm; some quando o losango fica menor que ~2 px (sem moiré).
      float a = atan(vO.x, vO.z) * uScale / 0.0025;
      float y = vO.y / 0.0025;
      float d1 = abs(fract((a + y) * 0.5) - 0.5), d2 = abs(fract((a - y) * 0.5) - 0.5);
      float k = mix(smoothstep(0.08, 0.22, min(d1, d2)), 0.7, smoothstep(0.25, 0.6, fwidth(y)));
      albedo *= mix(0.45, 1.0, k);
      spec *= mix(0.25, 1.15, k);
      gloss *= mix(0.4, 1.0, k);
    } else if (uPattern == 2) {
      // Chapa xadrez: gomos alternados a 45°.
      vec2 q = vO.xz / uScale;
      vec2 c = floor(q);
      vec2 f = fract(q) - 0.5;
      float flip = mod(c.x + c.y, 2.0);
      vec2 r = flip > 0.5 ? vec2(f.x + f.y, f.x - f.y) : vec2(f.x - f.y, f.x + f.y);
      float bead = 1.0 - smoothstep(0.08, 0.14, abs(r.x) * 0.5 + max(abs(r.y) - 0.28, 0.0));
      albedo *= mix(0.8, 1.25, bead);
      spec *= mix(0.6, 1.6, bead);
    } else if (uPattern == 3) {
      // Costura do estofado: friso a 1,5 cm da borda do topo.
      vec2 e = uSize.xz * 0.5 - abs(vO.xz);
      float seam = smoothstep(0.003, 0.0, abs(min(e.x, e.y) - 0.015)) * step(uSize.y * 0.5 - 0.004, vO.y);
      albedo *= 1.0 - seam * 0.45;
    } else if (uPattern == 4) {
      // Cinta de nylon/tecido: trama fosca escura e costura dupla nas bordas, sem brilho metálico.
      vec2 q = vUv * vec2(170.0, 26.0);
      float tw = sin((q.x + q.y) * 6.2831853) * 0.5 + sin((q.x - q.y) * 6.2831853) * 0.3;
      float aa = 1.0 - smoothstep(0.25, 0.85, max(fwidth(q.x), fwidth(q.y)));
      float band = step(abs(vUv.y), 0.49);
      float edgeLine = 1.0 - smoothstep(0.014, 0.036, abs(abs(vUv.y) - 0.37));
      float dash = smoothstep(0.18, 0.34, abs(fract(vUv.x * 75.0) - 0.5));
      float stitch = edgeLine * dash * band;
      albedo = (albedo * 0.85 + vec3(0.004, 0.0038, 0.0035)) * (1.0 + 0.22 * tw * aa);
      albedo = mix(albedo, vec3(0.16, 0.14, 0.11), stitch * 0.8);
      spec *= 0.04;
    }

    float ndl;
    vec3 diffuse = studio(albedo, n, v, 0.15, vec3(0.0), ndl) * (1.0 - uMetal * 0.85);
    // Reflexo do ambiente do estúdio: chão escuro embaixo, céu em cima, a softbox da key como faixa clara.
    vec3 r = reflect(-v, n);
    vec3 env = mix(toLinear(uGround), toLinear(uSky) * 1.6, smoothstep(-0.25, 0.35, r.y));
    float box = smoothstep(0.86, 0.97, dot(r, normalize(uKeyDir)));
    env += toLinear(uKeyColor) * box * 2.4 * smoothstep(0.25, 1.0, uLight);
    float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
    vec3 refl = env * mix(vec3(0.04), albedo * 1.4 + 0.1, uMetal) * (1.0 + fres * 2.0) * spec;
    vec3 H = normalize(normalize(uKeyDir) + v);
    float sp = pow(max(dot(n, H), 0.0), gloss) * spec;
    vec3 key = toLinear(uKeyColor) * smoothstep(0.25, 1.0, uLight) * sp * mix(vec3(1.0), albedo * 3.0 + 0.2, uMetal);
    // Brilho rasante (couro, borracha): só na borda; tecido fosco da cinta não reflete azul.
    vec3 sheen = uPattern == 4 ? vec3(0.0) : toLinear(uRimColor) * uSheen * fres * 0.6;
    float edge = uAppear < 1.0 ? smoothstep(0.035, 0.0, front - vWy) : 0.0;
    vec3 seam = toLinear(uKeyColor) * edge * 3.0;
    gl_FragColor = vec4(finish(diffuse + refl + key + sheen + seam), 1.0);
  }
`;

interface FinishSpec {
  readonly color: 'gear-chrome' | 'gear-steel' | 'gear-iron' | 'gear-pad' | 'gear-rubber' | 'gear-cable';
  readonly metal: number;
  readonly gloss: number;
  readonly spec: number;
  readonly grain: number;
  readonly sheen: number;
}

const FINISH: Record<Finish, FinishSpec> = {
  chrome: { color: 'gear-chrome', metal: 1, gloss: 140, spec: 1, grain: 0.04, sheen: 0 },
  steel: { color: 'gear-steel', metal: 0.25, gloss: 40, spec: 0.55, grain: 0.06, sheen: 0.15 },
  iron: { color: 'gear-iron', metal: 0.35, gloss: 18, spec: 0.35, grain: 0.35, sheen: 0.1 },
  pad: { color: 'gear-pad', metal: 0, gloss: 12, spec: 0.22, grain: 0.18, sheen: 0.6 },
  rubber: { color: 'gear-rubber', metal: 0, gloss: 8, spec: 0.12, grain: 0.25, sheen: 0.25 },
  cable: { color: 'gear-cable', metal: 0.8, gloss: 60, spec: 0.7, grain: 0, sheen: 0 },
};

export interface GearMaterial extends ShaderMaterial {
  readonly finish: Finish;
}

export function createGearMaterial(finish: Finish, pattern: Pattern = 0, scale = 1, size: readonly [number, number, number] = [1, 1, 1]): GearMaterial {
  const f = FINISH[finish];
  const m = new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      ...rig,
      uColor: { value: new Vector3().copy(palette[f.color]) },
      uMetal: { value: f.metal },
      uGloss: { value: f.gloss },
      uSpec: { value: f.spec },
      uGrain: { value: f.grain },
      uSheen: { value: f.sheen },
      uPattern: { value: pattern },
      uScale: { value: scale },
      uSize: { value: new Vector3(size[0], size[1], size[2]) },
      uAppear: gearAppear,
    },
  }) as GearMaterial;
  Object.defineProperty(m, 'finish', { value: finish });
  return m;
}

/** Relê a cor da paleta (troca de tema). */
export function refreshGearMaterial(m: GearMaterial) {
  m.uniforms.uColor?.value.copy(palette[FINISH[m.finish].color]);
}
