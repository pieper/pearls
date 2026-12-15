// Sortilège: the extra magic a chain reaction calls up, growing with every stage of the combo. Nothing
// bursts or flashes: it grows, flows and fades.
//   alchimie — a reaction-diffusion pattern (reaction.ts) seeded where the run melted, growing like
//              coral and stirred by a cluster of whirlpools (a great slow swirl over the run, small
//              counter-turning eddies along its edge, and from the third stage on, wider ones farther
//              out), then dissolving as the spell's life ebbs. Under the pearls.
//   swirls   — the same whirlpools made visible: fine marbled filaments of light combed round them, like
//              marbled endpapers. Faint at the first chain reaction, fuller from the next stage on.
//   worms    — soft glowing worms that crawl and writhe along the outline of the cleared run, weaving
//              over and under the neighbouring pearls; more of them with each stage.
//   waves    — slow rings of shimmer spreading from the run that gently bend the picture as they pass
//              (applied in the post composite; see waves()).
// Colour climbs with the stage: gold, then gold and violet, then the opal spectrum. Each new stage takes
// over from the last, which then gives way quickly, so the stages escalate rather than pile up.

import { PEARL_R } from '../sim/path';
import type { ClearedPearl } from '../sim/sim';
import type { Layout } from './layout';
import { MAX_VORT, Reaction } from './reaction';
import { SQUARE, type Field } from '../sim/tracks';
import { ALL, FX_LEVEL } from './wgsl';

const MAX_SPELLS = 8;
const OUT_N = 64;          // outline points per spell
const MAX_EDDY = 16;
const MAX_WORMS = 32;
const SEG = 20;            // segments per worm
const SPELL_FLOATS = 20;
export const MAX_WAVES = 16;
export const WAVE_FLOATS = 4 + MAX_WAVES * 8;

/** Stage of a combo → spell level: the second stage (the first chain reaction) is level 1. */
export const spellLevel = (combo: number) => Math.max(0, combo - 1);

interface Spell {
  t0: number; lv: number; over: number; cx: number; cy: number; dur: number; seed: number; perim: number; worms: number;
  color: [number, number, number]; eddies: number[]; box: [number, number, number, number]; outline: Float32Array; end: number;
}

const COMMON = ALL + /* wgsl */ `
struct Spell { a: vec4f, b: vec4f, c: vec4f, d: vec4f, e: vec4f };
// a: centre xy, t0, level   b: duration, seed, outline perimeter, worms   c: run colour rgb, eddies
// d: swirl box (min xy, max xy)   e: x the time the next stage took over (this spell then fades quickly)
@group(1) @binding(0) var<storage, read> spells: array<Spell>;
@group(1) @binding(1) var<storage, read> outline: array<vec4f>;   // x, y, outward nx, ny
@group(1) @binding(2) var<storage, read> eddies: array<vec4f>;    // x, y, sigma, turn (signed)
@group(1) @binding(3) var boardMat: texture_2d<f32>;
const OUT_N = ${OUT_N}u;
const MAX_EDDY = ${MAX_EDDY}u;
const MAX_WORMS = ${MAX_WORMS}u;
const SEG = ${SEG}u;
fn corner(vi: u32) -> vec2f {
  var c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  return c[vi];
}
fn depthOf(z: f32) -> f32 { return clamp(0.5 - z * 0.5, 0.0, 1.0); }
fn covered(px: vec2f) -> bool { return textureLoad(boardMat, vec2i(px), 0).z > 0.5; }
fn handover(S: Spell) -> f32 { let x = clamp((F.time.x - S.e.x) / 0.7, 0.0, 1.0); return 1.0 - x * x * (3.0 - 2.0 * x); }
fn rot2(a: f32) -> mat2x2f { let c = cos(a); let s = sin(a); return mat2x2f(c, s, -s, c); }
fn opal(x: f32) -> vec3f { return 0.5 + 0.5 * cos(TAU * (x + vec3f(0.0, 0.33, 0.67))); }
fn outlineAt(si: u32, u: f32) -> vec4f {
  let x = fract(u) * f32(OUT_N);
  let i0 = min(u32(x), OUT_N - 1u);
  let i1 = (i0 + 1u) % OUT_N;
  return mix(outline[si * OUT_N + i0], outline[si * OUT_N + i1], x - f32(i0));
}
// gold (with a breath of the run's own colour); gold and violet; then the opal spectrum
fn spellCol(S: Spell, x: f32) -> vec3f {
  let lv = S.a.w;
  let gold = vec3f(1.0, 0.72, 0.32);
  let vio = vec3f(0.7, 0.4, 1.0);
  var c = mix(gold, S.c.rgb, 0.3);
  c = mix(c, mix(gold, vio, 0.5 + 0.5 * sin(x * TAU)), smoothstep(1.5, 2.5, lv));
  c = mix(c, opal(x) * 1.1, smoothstep(2.5, 3.5, lv) * 0.85);
  return c;
}
`;

const SWIRL_WGSL = COMMON + /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) bp: vec2f, @location(1) @interpolate(flat) si: u32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var o: VOut;
  let S = spells[ii];
  let k = (F.time.x - S.a.z) / S.b.x;
  if (k <= 0.0 || k >= 1.0) { o.pos = vec4f(0.0, 0.0, -2.0, 1.0); return o; }
  let p = mix(S.d.xy, S.d.zw, corner(vi) * 0.5 + 0.5);
  o.pos = clipOfBoard(p);
  o.bp = p;
  o.si = ii;
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let S = spells[i.si];
  let R = F.board.w;
  let t = F.time.x;
  let a = t - S.a.z;
  let k = a / S.b.x;
  let lv = S.a.w;
  let seed = S.b.y;
  // the whirlpools wind up, then keep turning lazily
  let wind = (1.0 - exp(-a * 1.5)) * (0.65 + 0.15 * min(lv, 4.0)) + a * 0.2;
  let p = i.bp;
  var q = p;
  var sup = 0.0;
  let ne = u32(S.c.w);
  for (var e = 0u; e < ne; e++) {
    let E = eddies[i.si * MAX_EDDY + e];
    let dp = p - E.xy;
    sup = max(sup, exp(-dot(dp, dp) / (E.z * E.z) * 0.5));
    // a Gaussian vortex moves each point round its centre by an angle that falls off with radius
    let d = q - E.xy;
    q = E.xy + rot2(E.w * exp(-dot(d, d) / (E.z * E.z)) * wind) * d;
  }
  // two families of fine filaments, combed through the eddies like marbled endpapers
  let qs = q / R;
  let n = vnoise(qs * 0.9 + seed * 31.0);
  let u1 = dot(qs, vec2f(0.8, 0.6)) * 0.62 + n * 1.2 + a * 0.25;
  let u2 = dot(qs, vec2f(-0.55, 0.83)) * 0.5 - n * 1.0 - a * 0.2 + 0.37;
  let w1 = fwidth(u1); let w2 = fwidth(u2);
  if (covered(i.pos.xy) || sup < 0.01) { discard; }
  // where the swirl winds the lines tighter than a pixel, fade to their average instead of noise
  let f1 = mix(pow(max(0.5 + 0.5 * cos(TAU * u1), 0.0), 30.0), 0.1, smoothstep(0.12, 0.45, w1));
  let f2 = mix(pow(max(0.5 + 0.5 * cos(TAU * u2), 0.0), 40.0), 0.09, smoothstep(0.12, 0.45, w2)) * smoothstep(1.5, 2.5, lv) * 0.6;
  // a slow sheen drifts along them (no glints)
  let sheen = 0.8 + 0.2 * sin(t * 1.3 + u1 * 2.0);
  let env = smoothstep(0.0, 0.15, k) * (1.0 - smoothstep(0.45, 1.0, k)) * handover(S);
  let c = spellCol(S, u1 * 0.13 + n * 0.3) * f1 + spellCol(S, u2 * 0.13 + 0.5) * f2 * 0.8;
  // faint at the first chain reaction, fuller from the next stage on
  let amt = (0.11 + 0.025 * min(lv, 4.0)) * mix(0.4, 1.0, smoothstep(1.0, 2.0, lv)) * env * sup * sup;
  return vec4f(c * sheen * amt * FXL, 0.0);
}
`;

const WORM_WGSL = COMMON + /* wgsl */ `
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) v: f32,
  @location(1) f: f32,
  @location(2) m: f32,
  @location(3) @interpolate(flat) info: vec2f,   // spell, hue
  @location(4) cap: f32,                          // distance beyond the head, in half-widths
  @location(5) segs: f32,                         // body segments along the worm
};
struct Worm { u0: f32, dir: f32, speed: f32, lane: f32, len: f32, amp: f32, lam: f32, om: f32, ph: f32, birth: f32, life: f32, hue: f32 };
fn worm(S: Spell, si: u32, w: u32) -> Worm {
  let R = F.board.w;
  let lv = S.a.w;
  let hw = hash22(vec2f(f32(w) * 1.37 + S.b.y * 91.0, f32(si) * 7.1 + 0.3));
  let hv = hash22(hw * 47.1 + vec2f(2.3, 5.9));
  let hz = hash22(hv * 23.7 + vec2f(9.1, 1.3));
  var o: Worm;
  o.u0 = fract(f32(w) / S.b.w + hw.x * 0.13);
  o.dir = select(-1.0, 1.0, (w & 1u) == 0u);
  o.speed = R * (0.8 + 1.0 * hz.x) * (1.0 + 0.08 * lv);
  o.lane = R * mix(-0.2, 1.2, hz.y);
  o.len = R * (2.0 + 1.4 * hw.y) * (1.0 + 0.08 * lv);
  o.amp = R * (0.2 + 0.12 * hv.x);
  o.lam = R * (2.1 + 1.0 * hz.x);
  o.om = 2.6 + 2.0 * hw.y;
  o.ph = hz.x * TAU;
  o.birth = hv.x * 0.28 * S.b.x;
  o.life = S.b.x * (0.48 + 0.3 * hv.y);
  o.hue = hw.y;
  return o;
}
// a point sig back from the head: carried along the outline, rippling sideways and up and down
fn spine(S: Spell, si: u32, W: Worm, sig: f32, age: f32, m: f32) -> vec3f {
  let R = F.board.w;
  let u = W.u0 + W.dir * (W.speed * age - sig) / S.b.z;
  let O = outlineAt(si, u);
  let body = smoothstep(0.0, W.lam * 0.6, sig);
  let lat = W.lane + R * 0.9 * m * m
    + W.amp * (0.45 + 0.55 * body) * sin(TAU * sig / W.lam + W.om * age + W.ph)
    + 0.35 * W.amp * sin(TAU * sig / (2.3 * W.lam) - 0.6 * W.om * age + W.ph * 1.7);
  let z = R * (0.8 + 0.55 * sin(TAU * sig / (1.9 * W.lam) + 0.7 * W.om * age + W.ph * 2.0));
  return vec3f(O.xy + O.zw * lat, z);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var o: VOut;
  let per = MAX_WORMS * SEG;
  let si = ii / per; let rem = ii % per;
  let w = rem / SEG; let j = rem % SEG;
  let S = spells[si];
  let W = worm(S, si, w);
  let age = F.time.x - S.a.z - W.birth;
  let m = age / W.life;
  if (f32(w) >= S.b.w || m <= 0.0 || m >= 1.0) { o.pos = vec4f(0.0, 0.0, -2.0, 1.0); return o; }
  let R = F.board.w;
  // it crawls out of nothing to its full length
  let Lc = W.len * smoothstep(0.0, 0.22, m);
  let c = corner(vi);
  let f = (f32(j) + c.x * 0.5 + 0.5) / f32(SEG);
  let hw0 = R * 0.15;
  // the first segment reaches past the head so the head ends in a rounded glow, not a cut
  let lead = select(0.0, hw0 * 2.6, j == 0u && c.x < 0.0);
  let sig = f * Lc - lead;
  let P = spine(S, si, W, sig, age, m);
  let d = R * 0.12;
  let tn = normalize(spine(S, si, W, sig + d, age, m).xy - spine(S, si, W, sig - d, age, m).xy + vec2f(1e-7));
  let nrm = vec2f(-tn.y, tn.x);
  // plump, tapering to a thin tail, with a slightly fuller head
  let hw = R * (0.11 * (1.0 - 0.65 * f) + 0.04 * exp(-f * f * 60.0));
  o.pos = clipOfBoard(P.xy + nrm * c.y * hw * 2.6);
  o.cap = -min(sig, 0.0) / hw0;
  o.segs = max(3.0, Lc / (R * 0.32));
  o.pos.z = depthOf(P.z);
  o.v = c.y;
  o.f = f;
  o.m = m;
  o.info = vec2f(f32(si), W.hue);
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  if (covered(i.pos.xy)) { discard; }
  let S = spells[u32(i.info.x + 0.5)];
  let a = F.time.x - S.a.z;
  let x = i.v * 2.6;
  let r2 = x * x + i.cap * i.cap;
  let core = exp(-r2 * 1.6);
  let halo = exp(-r2 * 0.3) * 0.18;
  // the body is ringed in segments, like a glow-worm's
  let seg = 0.55 + 0.45 * smoothstep(0.15, 0.75, 0.5 + 0.5 * cos(TAU * i.f * i.segs));
  let fade = smoothstep(0.0, 0.25, i.m) * (1.0 - smoothstep(0.55, 1.0, i.m)) * pow(max(1.0 - i.f, 0.0), 0.7) * handover(S);
  var col = spellCol(S, i.info.y + i.f * 0.35 + a * 0.15);
  col = mix(col, vec3f(1.0, 0.9, 0.7), exp(-i.f * 18.0) * 0.35);
  let k = (0.3 + 0.06 * S.a.w) * fade * FXL;
  return vec4f(col * (core * seg + halo) * k, 0.0);
}
`;

export class ComboFx {
  private spells: Spell[] = [];
  private sBuf: GPUBuffer;
  private oBuf: GPUBuffer;
  private sData = new Float32Array(MAX_SPELLS * SPELL_FLOATS);
  private oData = new Float32Array(MAX_SPELLS * OUT_N * 4);
  private eData = new Float32Array(MAX_SPELLS * MAX_EDDY * 4);
  private eBuf: GPUBuffer;
  private swirlPipe: GPURenderPipeline;
  private n = 0;
  private bgl: GPUBindGroupLayout;
  private bg: GPUBindGroup | null = null;
  private mat: GPUTextureView | null = null;
  private wormPipe: GPURenderPipeline;
  private reaction: Reaction;
  private waveData = new Float32Array(WAVE_FLOATS);

  constructor(private device: GPUDevice, frameBGL: GPUBindGroupLayout, hdr: GPUTextureFormat, depth: GPUTextureFormat, mobile: boolean) {
    const d = device;
    this.reaction = new Reaction(d, frameBGL, hdr, depth, mobile);
    this.sBuf = d.createBuffer({ label: 'spells', size: this.sData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.oBuf = d.createBuffer({ label: 'spell-outline', size: this.oData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.eBuf = d.createBuffer({ label: 'spell-eddies', size: this.eData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const vf = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.bgl = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: vf, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: vf, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: vf, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    const layout = d.createPipelineLayout({ bindGroupLayouts: [frameBGL, this.bgl] });
    const blend: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
    const mk = (label: string, code: string, depthCompare: GPUCompareFunction) => {
      const module = d.createShaderModule({ label, code });
      return d.createRenderPipeline({
        label, layout,
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: hdr, blend }] },
        depthStencil: { format: depth, depthWriteEnabled: false, depthCompare },
        primitive: { topology: 'triangle-list' },
      });
    };
    this.wormPipe = mk('spell-worms', WORM_WGSL, 'less-equal');
    this.swirlPipe = mk('spell-swirls', SWIRL_WGSL, 'always');
  }

  /** A chain reaction cleared `pearls` (in strand order) at stage `combo`, view time t0. */
  add(pearls: ClearedPearl[], combo: number, t0: number) {
    const lv = spellLevel(combo);
    if (lv < 1 || !pearls.length) return;
    const R = PEARL_R;
    let cx = 0, cy = 0;
    for (const p of pearls) { cx += p.x; cy += p.y; }
    cx /= pearls.length; cy /= pearls.length;
    let ext = 0;
    for (const p of pearls) ext = Math.max(ext, Math.hypot(p.x - cx, p.y - cy));
    ext += R;
    const seed = (t0 * 7.31 + combo * 0.37) % 1;
    let s = Math.floor(seed * 2 ** 31) | 1;
    const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
    const { pts: outline, perim } = buildOutline(pearls.map((p) => [p.x, p.y]), R * 1.35);
    const at = (u: number) => {
      const x = (((u % 1) + 1) % 1) * OUT_N, i0 = Math.floor(x) % OUT_N, i1 = (i0 + 1) % OUT_N, f = x - Math.floor(x);
      const o = outline;
      return [0, 1, 2, 3].map((c) => o[i0 * 4 + c] * (1 - f) + o[i1 * 4 + c] * f);
    };
    // the whirlpools: a great slow swirl over the run, small counter-turning eddies along its edge,
    // and from the third stage on, wider ones farther out
    const E: number[] = [];
    const spin = rnd() < 0.5 ? -1 : 1;
    E.push(cx, cy, ext + R * (1.2 + 0.4 * lv), spin * (0.8 + 0.2 * lv));
    const K = Math.min(2 + 2 * lv, 10);
    for (let k = 0; k < K; k++) {
      const [x, y, nx, ny] = at((k + 0.3 + 0.4 * rnd()) / K);
      const off = R * (-0.2 + 1.1 * rnd());
      E.push(x + nx * off, y + ny * off, R * (0.85 + 0.5 * rnd()) * (1 + 0.12 * lv), (k % 2 ? 1 : -1) * spin * (1.8 + 1.0 * rnd()));
    }
    const outer = Math.min(2 * (lv - 1), MAX_EDDY - 1 - K);
    for (let k = 0; k < outer; k++) {
      const ang = (k / outer) * Math.PI * 2 + rnd() * 0.8;
      const r = ext + R * (2.4 + 1.6 * rnd());
      E.push(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, R * (1.3 + 0.7 * rnd()) * (1 + 0.1 * lv), (k % 2 ? -1 : 1) * (1.3 + 0.8 * rnd()));
    }
    const box: Spell['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < E.length; i += 4) {
      const r = E[i + 2] * 3;
      box[0] = Math.min(box[0], E[i] - r); box[1] = Math.min(box[1], E[i + 1] - r);
      box[2] = Math.max(box[2], E[i] + r); box[3] = Math.max(box[3], E[i + 1] + r);
    }
    const fx = this.field.hx + 0.08, fy = this.field.hy + 0.08;
    box[0] = Math.max(box[0], -fx); box[1] = Math.max(box[1], -fy); box[2] = Math.min(box[2], fx); box[3] = Math.min(box[3], fy);
    const dur = Math.min(2.6 + 0.45 * lv, 4.6);
    const col = GLOW[pearls[0].color % 6];
    // the new stage takes over: earlier spells give way quickly, so they escalate rather than pile up
    for (const sp of this.spells) sp.over = Math.min(sp.over, t0 + 0.15);
    this.spells.push({
      t0, lv, over: 1e6, cx, cy, dur, seed, perim, worms: Math.min(3 + 3 * lv, MAX_WORMS), color: col, eddies: E, box, outline, end: t0 + Math.max(dur, waveLife(lv) + 1),
    });
    while (this.spells.length > MAX_SPELLS) this.spells.shift();
    // the alchemy: catalyst where the pearls melted, life round the run, the stage's dye
    this.reaction.seed({
      discs: pearls.map((p) => [p.x, p.y]), cx, cy, radius: ext + R * (1.6 + 0.7 * Math.min(lv, 4)),
      life: 1.05 + 0.2 * Math.min(lv, 4), hue: Math.min(1, (lv - 1) * 0.25),
    }, t0);
  }

  clear() { this.spells = []; this.reaction.clear(); }

  private field: Field = SQUARE;
  setField(f: Field) { this.field = f; this.reaction.setField(f); this.clear(); }

  /** Run the reaction-diffusion field, stirred by the eddies of the living spells. */
  compute(enc: GPUCommandEncoder, t: number, dt: number) {
    if (!this.reaction.active) return;
    const V: number[] = [];
    for (let i = this.spells.length - 1; i >= 0 && V.length < MAX_VORT * 4; i--) {
      const sp = this.spells[i];
      const a = t - sp.t0;
      if (a < 0) continue;
      const env = Math.min(1, a * 3) * Math.max(0, 1 - a / (sp.dur * 1.6)) * (t > sp.over ? Math.max(0, 1 - (t - sp.over) / 1.2) : 1);
      if (env <= 0) continue;
      // the whirlpools start briskly and slow to a lazy turn
      const w = (0.45 + 1.3 * Math.exp(-a * 1.1)) * env;
      for (let k = 0; k < sp.eddies.length && V.length < MAX_VORT * 4; k += 4) V.push(sp.eddies[k], sp.eddies[k + 1], sp.eddies[k + 2], sp.eddies[k + 3] * w);
    }
    this.reaction.run(enc, t, dt, V);
  }

  update(t: number, mat: GPUTextureView) {
    this.spells = this.spells.filter((sp) => t < sp.end);
    const S = this.sData;
    this.n = this.spells.length;
    this.spells.forEach((sp, i) => {
      S.set([sp.cx, sp.cy, sp.t0, sp.lv, sp.dur, sp.seed, sp.perim, sp.worms, ...sp.color, sp.eddies.length / 4, ...sp.box, sp.over, 0, 0, 0], i * SPELL_FLOATS);
      this.oData.set(sp.outline, i * OUT_N * 4);
      this.eData.set(sp.eddies, i * MAX_EDDY * 4);
    });
    if (this.n) {
      this.device.queue.writeBuffer(this.sBuf, 0, S, 0, this.n * SPELL_FLOATS);
      this.device.queue.writeBuffer(this.oBuf, 0, this.oData, 0, this.n * OUT_N * 4);
      this.device.queue.writeBuffer(this.eBuf, 0, this.eData, 0, this.n * MAX_EDDY * 4);
    }
    if (mat !== this.mat || !this.bg) {
      this.mat = mat;
      this.bg = this.device.createBindGroup({
        layout: this.bgl,
        entries: [
          { binding: 0, resource: { buffer: this.sBuf } },
          { binding: 1, resource: { buffer: this.oBuf } },
          { binding: 2, resource: { buffer: this.eBuf } },
          { binding: 3, resource: mat },
        ],
      });
    }
  }

  /** The alchemy and the swirls, on the velvet under the pearls. */
  drawUnder(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (this.mat) this.reaction.draw(pass, frameBG, this.mat);
    if (!this.n || !this.bg) return;
    pass.setPipeline(this.swirlPipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    pass.draw(6, this.n);
  }

  /** The worms, weaving over and under the pearls. */
  drawOver(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (!this.n || !this.bg) return;
    pass.setPipeline(this.wormPipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    pass.draw(6, this.n * MAX_WORMS * SEG);
  }

  /**
   * The shimmer rings for the post composite, in device px: a header (count, time) then per ring
   * (centre x, y, radius, width) and (displacement, glow, hue, -).
   */
  waves(t: number, L: Layout): Float32Array {
    const W = this.waveData;
    W.fill(0);
    const R = PEARL_R;
    let n = 0;
    for (const sp of this.spells) {
      const life = waveLife(sp.lv);
      const rings = Math.min(sp.lv + 1, 4);
      for (let r = 0; r < rings && n < MAX_WAVES; r++) {
        const ar = t - sp.t0 - r * 0.3;
        if (ar <= 0 || ar >= life) continue;
        const left = 1 - ar / life;
        const rad = R * 1.2 + (0.45 + 0.06 * sp.lv) * ar;
        const width = R * (0.45 + 0.3 * ar);
        const amp = FX_LEVEL * R * (0.05 + 0.02 * Math.min(sp.lv, 4)) * left ** 1.5 * (1 - 0.12 * r) * Math.min(1, ar * 2.5);
        const glow = FX_LEVEL * 0.012 * left * left * Math.min(1, ar * 2.5);
        W.set([L.cx + sp.cx * L.k, L.cy - sp.cy * L.k, rad * L.k, width * L.k, amp * L.k, glow, (sp.seed + r * 0.17) % 1, 0], 4 + n * 8);
        n++;
      }
    }
    W[0] = n;
    W[1] = t % 100;
    return W;
  }
}

const waveLife = (lv: number) => 1.6 + 0.15 * lv;

const GLOW: Array<[number, number, number]> = [[1.0, 0.92, 0.82], [1.0, 0.5, 0.04], [0.1, 1.0, 0.3], [0.15, 0.35, 1.0], [0.7, 0.2, 1.0], [0.25, 1.0, 0.7]];

/**
 * A closed, smoothed outline at distance ro round a chain of pearl centres (a capsule bent along the
 * strand), resampled to OUT_N points evenly spaced in arc length: (x, y, outward nx, ny).
 */
export function buildOutline(c: number[][], ro: number): { pts: Float32Array; perim: number } {
  const n = c.length;
  const raw: number[][] = [];
  const tanAt = (i: number) => {
    const a = c[Math.max(0, i - 1)], b = c[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    return l > 1e-9 ? [dx / l, dy / l] : [1, 0];
  };
  const CAP = 8;
  if (n === 1) {
    for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; raw.push([c[0][0] + Math.cos(a) * ro, c[0][1] + Math.sin(a) * ro]); }
  } else {
    for (let i = 0; i < n; i++) { const [tx, ty] = tanAt(i); raw.push([c[i][0] - ty * ro, c[i][1] + tx * ro]); }
    // round the front end, from the left side to the right
    { const [tx, ty] = tanAt(n - 1); const a0 = Math.atan2(tx, -ty); for (let k = 1; k < CAP; k++) { const a = a0 - (Math.PI * k) / CAP; raw.push([c[n - 1][0] + Math.cos(a) * ro, c[n - 1][1] + Math.sin(a) * ro]); } }
    for (let i = n - 1; i >= 0; i--) { const [tx, ty] = tanAt(i); raw.push([c[i][0] + ty * ro, c[i][1] - tx * ro]); }
    { const [tx, ty] = tanAt(0); const a0 = Math.atan2(-tx, ty); for (let k = 1; k < CAP; k++) { const a = a0 - (Math.PI * k) / CAP; raw.push([c[0][0] + Math.cos(a) * ro, c[0][1] + Math.sin(a) * ro]); } }
  }
  // resample evenly, then smooth away the kinks the inner side makes on tight bends
  const m = raw.length;
  const cum = [0];
  for (let i = 0; i < m; i++) { const a = raw[i], b = raw[(i + 1) % m]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const total = cum[m];
  let pts: number[][] = [];
  let j = 0;
  for (let k = 0; k < OUT_N; k++) {
    const s = (k / OUT_N) * total;
    while (j < m - 1 && cum[j + 1] < s) j++;
    const f = (s - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    const a = raw[j], b = raw[(j + 1) % m];
    pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  for (let it = 0; it < 3; it++) pts = pts.map((p, k) => { const a = pts[(k + OUT_N - 1) % OUT_N], b = pts[(k + 1) % OUT_N]; return [0.25 * a[0] + 0.5 * p[0] + 0.25 * b[0], 0.25 * a[1] + 0.5 * p[1] + 0.25 * b[1]]; });
  let area = 0, perim = 0;
  for (let k = 0; k < OUT_N; k++) { const a = pts[k], b = pts[(k + 1) % OUT_N]; area += a[0] * b[1] - b[0] * a[1]; perim += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  const sgn = area > 0 ? 1 : -1;   // counter-clockwise: outward is to the right of travel
  const out = new Float32Array(OUT_N * 4);
  for (let k = 0; k < OUT_N; k++) {
    const a = pts[(k + OUT_N - 1) % OUT_N], b = pts[(k + 1) % OUT_N];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    out.set([pts[k][0], pts[k][1], (sgn * dy) / l, (-sgn * dx) / l], k * 4);
  }
  return { pts: out, perim };
}
