// Shared WGSL chunks: frame uniforms, noise, the jewellery-atelier environment, BRDFs, pearl palette.
// Board space: the unit square [-1,1]^2, y up, viewed straight down (view vector +z).

export const FRAME_FLOATS = 72;

/** The show window's pinlights: how many, and their colours (positions come with each frame). */
export const PIN_N = 5;

export const FRAME = /* wgsl */ `
struct Frame {
  b2c: vec4f,      // board -> clip: clip = board * b2c.xy + b2c.zw
  screen: vec4f,   // W, H, 1/W, 1/H (device px)
  board: vec4f,    // centre px x, centre px y, px per board unit, pearl radius
  time: vec4f,     // t, throb 0..1, danger 0..1, intro 0..1
  key: vec4f,      // direction TO the key light, w intensity
  keyCol: vec4f,
  fill: vec4f,     // direction TO the fill light, w intensity
  fillCol: vec4f,
  spell: vec4f,    // moving spell light: board xy, height z, w intensity
  spellCol: vec4f,
  fx: vec4f,       // seer, stasis, rewind, sealed (0..1 envelopes)
  gauge: vec4f,    // gauge fill 0..1, combo flash, aim angle, ready 0..1
  pins: array<vec4f, 5>,  // the pinlights along the top of the field: board xyz, w brightness
  pinK: vec4f,     // x: distance falloff of the pinlights
};
@group(0) @binding(0) var<uniform> F: Frame;

const PI = 3.14159265;
const TAU = 6.2831853;

fn boardOfPixel(px: vec2f) -> vec2f { return vec2f(px.x - F.board.x, F.board.y - px.y) / F.board.z; }
fn clipOfBoard(b: vec2f) -> vec4f { return vec4f(b * F.b2c.xy + F.b2c.zw, 0.5, 1.0); }
`;

export const NOISE = /* wgsl */ `
fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
fn hash13(p: vec3f) -> f32 {
  var p3 = fract(p * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
fn hash22(p: vec2f) -> vec2f {
  var p3 = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2f(1, 0)), u.x), mix(hash12(i + vec2f(0, 1)), hash12(i + vec2f(1, 1)), u.x), u.y);
}
fn vnoise3(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(mix(hash13(i), hash13(i + vec3f(1, 0, 0)), u.x), mix(hash13(i + vec3f(0, 1, 0)), hash13(i + vec3f(1, 1, 0)), u.x), u.y);
  let b = mix(mix(hash13(i + vec3f(0, 0, 1)), hash13(i + vec3f(1, 0, 1)), u.x), mix(hash13(i + vec3f(0, 1, 1)), hash13(i + vec3f(1, 1, 1)), u.x), u.y);
  return mix(a, b, u.z);
}
fn fbm(p0: vec2f) -> f32 {
  var p = p0; var a = 0.5; var s = 0.0;
  for (var i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2f(17.1, 9.2); a *= 0.5; }
  return s;
}
fn fbm3(p0: vec3f) -> f32 {
  var p = p0; var a = 0.5; var s = 0.0;
  for (var i = 0; i < 4; i++) { s += a * vnoise3(p); p = p * 2.07 + vec3f(17.1, 9.2, 4.3); a *= 0.5; }
  return s;
}
`;

// A dim atelier: a large north-light window (the pearl's luster highlight), a cool softbox, candle
// flames low on the horizon, gilt and red velvet all round below. Roughness widens and dims lobes.
export const ENV = /* wgsl */ `
fn envLobe(d: vec3f, dir: vec3f, sharp: f32, rough: f32) -> f32 {
  let r = clamp(rough, 0.0, 1.0);
  let e = mix(sharp, 4.0, r);
  return pow(max(dot(d, normalize(dir)), 0.0), e) * mix(1.0, 0.05, r);
}
fn envColor(d: vec3f, rough: f32) -> vec3f {
  let up = clamp(d.z, -1.0, 1.0);
  // below the horizon: the velvet and gilt of the box; above: the warm dark room
  var c = mix(vec3f(0.10, 0.008, 0.016), vec3f(0.018, 0.012, 0.012), smoothstep(-0.05, 0.5, up));
  c += vec3f(0.06, 0.04, 0.015) * smoothstep(0.25, -0.05, abs(up - 0.05));
  // a broad warm glow overhead (the room's ceiling light), so flat gilt reads as gold
  c += vec3f(1.0, 0.86, 0.66) * 0.9 * envLobe(d, vec3f(0.0, 0.1, 1.0), 6.0, rough);
  c += vec3f(1.0, 0.93, 0.84) * 5.5 * envLobe(d, vec3f(-0.5, 0.55, 0.67), 60.0, rough);
  c += vec3f(1.0, 0.97, 0.92) * 9.0 * envLobe(d, vec3f(-0.42, 0.48, 0.77), 400.0, rough);
  c += vec3f(0.7, 0.82, 1.0) * 1.4 * envLobe(d, vec3f(0.62, -0.25, 0.74), 40.0, rough);
  c += vec3f(1.0, 0.62, 0.3) * 5.0 * envLobe(d, vec3f(0.9, 0.35, 0.18), 300.0, rough);
  c += vec3f(1.0, 0.55, 0.25) * 4.0 * envLobe(d, vec3f(-0.8, -0.55, 0.15), 300.0, rough);
  return c;
}
`;

// The show window. Light comes from a row of pinlights along the top of the field and from the dim
// room, never from the eye: seen from straight above, a light "overhead" would be a headlight that
// washes the middle of every pearl and every cushion flat.
export const SHOW = /* wgsl */ `
const PIN_N = 5;
const PIN_COL = array<vec3f, 5>(
  vec3f(1.0, 0.95, 0.88), vec3f(0.96, 0.97, 1.0), vec3f(1.0, 0.97, 0.93), vec3f(0.95, 0.97, 1.0), vec3f(1.0, 0.94, 0.86),
);
/** Pinlight k as seen from p: direction to it, and its brightness there (soft distance falloff). */
fn pinLight(k: i32, p: vec3f) -> vec4f {
  let pk = F.pins[k];
  let Lv = pk.xyz - p;
  return vec4f(normalize(Lv), pk.w / (1.0 + F.pinK.x * dot(Lv, Lv)));
}
/** The dim room's light on a surface facing N: warmer and stronger from the top of the field. */
fn roomLight(N: vec3f) -> vec3f {
  let k = smoothstep(-0.5, 1.0, N.y * 0.8 + N.z * 0.45);
  return mix(vec3f(0.05, 0.025, 0.03), vec3f(0.3, 0.25, 0.21), k);
}
/** What a pearl reflects: dark straight up (where the eye is), the lit top of the window as a soft
 *  band low toward the top of the field, the red velvet all round below. */
fn showEnv(d: vec3f) -> vec3f {
  var c = mix(vec3f(0.12, 0.012, 0.022), vec3f(0.02, 0.014, 0.014), smoothstep(-0.05, 0.45, d.z));
  let band = smoothstep(0.05, 0.85, d.y) * (1.0 - smoothstep(0.25, 0.85, d.z));
  c += vec3f(1.0, 0.93, 0.82) * 0.45 * band;
  return c;
}
`;

export const BRDF = /* wgsl */ `
fn D_GGX(NdH: f32, a: f32) -> f32 { let a2 = a * a; let d = NdH * NdH * (a2 - 1.0) + 1.0; return a2 / (PI * d * d + 1e-7); }
fn V_SmithJoint(NdV: f32, NdL: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = NdL * sqrt(NdV * NdV * (1.0 - a2) + a2);
  let gl = NdV * sqrt(NdL * NdL * (1.0 - a2) + a2);
  return 0.5 / (gv + gl + 1e-5);
}
fn F_Schlick(f0: vec3f, VdH: f32) -> vec3f { return f0 + (1.0 - f0) * pow(1.0 - VdH, 5.0); }
// Estevez & Kulla "Charlie" sheen distribution with Neubelt's visibility: velvet.
fn D_Charlie(NdH: f32, rough: f32) -> f32 {
  let inv = 1.0 / max(rough, 0.05);
  let s2 = max(1.0 - NdH * NdH, 0.0078125);
  return (2.0 + inv) * pow(s2, inv * 0.5) / TAU;
}
fn V_Neubelt(NdV: f32, NdL: f32) -> f32 { return 1.0 / (4.0 * (NdL + NdV - NdL * NdV) + 1e-4); }
fn specGGX(N: vec3f, V: vec3f, L: vec3f, f0: vec3f, rough: f32) -> vec3f {
  let H = normalize(V + L);
  let NdL = max(dot(N, L), 0.0);
  let NdV = max(dot(N, V), 1e-4);
  let a = max(rough * rough, 0.002);
  return D_GGX(max(dot(N, H), 0.0), a) * V_SmithJoint(NdV, NdL, a) * F_Schlick(f0, max(dot(V, H), 0.0)) * NdL;
}
`;

/**
 * Pearl colours: six jewel hues, each with its own pattern (see pearls.ts):
 *   0 Pearl white (plain)  1 Topaz (rings)  2 Emerald (dots)  3 Sapphire (swirl)  4 Amethyst (star)  5 Black opal (gold flecks)
 * Body (linear albedo), overtone (the tint rising toward the rim), inner-glow tint, and pattern ink.
 */
export const PALETTE = /* wgsl */ `
const PEARL_BODY = array<vec3f, 6>(
  vec3f(0.88, 0.86, 0.82),  // Pearl white
  vec3f(1.0, 0.40, 0.0),    // Topaz
  vec3f(0.0, 0.42, 0.07),   // Emerald
  vec3f(0.01, 0.09, 1.0),   // Sapphire
  vec3f(0.48, 0.01, 1.0),   // Amethyst
  vec3f(0.02, 0.03, 0.04),  // Black opal
);
const PEARL_OVERTONE = array<vec3f, 6>(
  vec3f(1.0, 0.88, 0.9),
  vec3f(1.0, 0.7, 0.3),
  vec3f(0.5, 1.0, 0.7),
  vec3f(0.5, 0.7, 1.0),
  vec3f(1.0, 0.55, 1.0),
  vec3f(0.3, 1.0, 0.75),
);
const PEARL_GLOW = array<vec3f, 6>(
  vec3f(1.0, 0.92, 0.82),
  vec3f(1.0, 0.5, 0.04),
  vec3f(0.1, 1.0, 0.3),
  vec3f(0.15, 0.35, 1.0),
  vec3f(0.7, 0.2, 1.0),
  vec3f(0.25, 1.0, 0.7),
);
const PEARL_INK = array<vec3f, 6>(
  vec3f(0.88, 0.86, 0.82),
  vec3f(0.36, 0.08, 0.0),
  vec3f(0.3, 0.95, 0.42),
  vec3f(0.2, 0.5, 1.0),
  vec3f(0.9, 0.38, 1.0),
  vec3f(1.0, 0.72, 0.25),
);
`;

/**
 * How strong the decorative effects are: combo spells, the melt's glow, the ribbon and motes, bursts,
 * trails and bloom. 1 is the full show; a third keeps them gentle for eyes troubled by floaters or
 * by brightness (the user's choice, 2026-12-15).
 */
export const FX_LEVEL = 0.33;
const FX = /* wgsl */ `
const FXL: f32 = ${FX_LEVEL};
`;

export const ALL = FRAME + NOISE + ENV + SHOW + BRDF + PALETTE + FX;
