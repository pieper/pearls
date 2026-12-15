// Alchimie: a reaction-diffusion field (Gray-Scott) laid over the velvet, stirred by the spell's eddies.
// A chain reaction seeds catalyst where its pearls melted and breathes "life" into the field round
// them; the pattern then grows like coral, is carried round by the whirlpools (semi-Lagrangian
// advection) and, as the life ebbs away, the kill rate rises and the pattern dissolves back into the
// velvet. A dye channel carries the stage's colour and diffuses slowly, so later stages tint the field.
//
// State texture (rgba32float, ping-pong): r = substrate A, g = catalyst B, b = life, a = dye (stage hue).
// It only runs while a spell is alive; frozen view time (dt = 0) freezes it too.

import { PEARL_R } from '../sim/path';
import type { Field } from '../sim/tracks';
import { ALL } from './wgsl';

const IT_RATE = 540;       // reaction iterations per second of view time
const MAX_IT = 12;         // per frame
const LIFE_DECAY = 0.27;   // life per second
export const MAX_VORT = 32;
const MAX_SEEDS = 32;
const U_FLOATS = 12 + 4 * MAX_VORT + 4 * MAX_SEEDS;

export interface Seed { discs: Array<[number, number]>; cx: number; cy: number; radius: number; life: number; hue: number }

const COMPUTE_WGSL = /* wgsl */ `
struct RDU {
  info: vec4f,    // N, seconds per iteration, life decay per iteration, vortex count
  seed: vec4f,    // disc count, hue, life, random
  zone: vec4f,    // life zone centre xy, radius; w: the grid covers [-w, w]^2 in board units
  vort: array<vec4f, ${MAX_VORT}>,    // x, y, sigma, angular speed (rad/s, signed)
  discs: array<vec4f, ${MAX_SEEDS}>,  // x, y, radius
};
@group(0) @binding(0) var<uniform> U: RDU;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba32float, write>;
const DA = 1.0;
const DB = 0.5;
const FEED = 0.055;
const KILL = 0.062;
fn ld(c: vec2i) -> vec4f { let n = i32(U.info.x); return textureLoad(src, clamp(c, vec2i(0), vec2i(n - 1)), 0); }
fn bil(p: vec2f) -> vec4f {
  let q = p - 0.5; let i = vec2i(floor(q)); let f = q - floor(q);
  return mix(mix(ld(i), ld(i + vec2i(1, 0)), f.x), mix(ld(i + vec2i(0, 1)), ld(i + vec2i(1, 1)), f.x), f.y);
}
fn boardOf(pc: vec2f) -> vec2f { return (pc / U.info.x * 2.0 - 1.0) * U.zone.w; }
fn flow(b: vec2f) -> vec2f {
  var v = vec2f(0.0);
  for (var k = 0u; k < u32(U.info.w); k++) {
    let V = U.vort[k];
    let d = b - V.xy;
    v += V.w * exp(-dot(d, d) / (V.z * V.z)) * vec2f(-d.y, d.x);
  }
  return v;
}
@compute @workgroup_size(8, 8) fn react(@builtin(global_invocation_id) id: vec3u) {
  let n = u32(U.info.x);
  if (id.x >= n || id.y >= n) { return; }
  let c = vec2i(id.xy);
  let pc = vec2f(id.xy) + 0.5;
  // carried round by the eddies, then diffusion and the reaction
  let vb = flow(boardOf(pc)) * U.info.y;
  let s = bil(pc - vb / (2.0 * U.zone.w) * U.info.x);
  let lap = (ld(c + vec2i(1, 0)) + ld(c - vec2i(1, 0)) + ld(c + vec2i(0, 1)) + ld(c - vec2i(0, 1))) * 0.2
          + (ld(c + vec2i(1, 1)) + ld(c - vec2i(1, 1)) + ld(c + vec2i(1, -1)) + ld(c + vec2i(-1, 1))) * 0.05 - ld(c);
  let A = s.x; let B = s.y; let life = s.z;
  // as the life ebbs, the kill rate rises past the point where the pattern can sustain itself
  let k = KILL + (1.0 - min(life, 1.0)) * 0.04;
  let r = A * B * B;
  let nA = A + DA * lap.x - r + FEED * (1.0 - A);
  let nB = B + DB * lap.y + r - (k + FEED) * B;
  let nL = max(0.0, life + 0.12 * lap.z - U.info.z);
  let nH = s.w + 0.3 * lap.w;
  textureStore(dst, c, vec4f(clamp(nA, 0.0, 1.0), clamp(nB, 0.0, 1.0), nL, nH));
}
@compute @workgroup_size(8, 8) fn seed(@builtin(global_invocation_id) id: vec3u) {
  let n = u32(U.info.x);
  if (id.x >= n || id.y >= n) { return; }
  let c = vec2i(id.xy);
  let pc = vec2f(id.xy) + 0.5;
  let b = boardOf(pc);
  let s = ld(c);
  var o = s;
  // life round the cleared run
  let dz = length(b - U.zone.xy) / U.zone.z;
  let zl = U.seed.z * (1.0 - smoothstep(0.45, 1.0, dz));
  o.z = max(s.z, zl);
  // speckles of catalyst where the pearls melted
  var m = 0.0;
  for (var k = 0u; k < u32(U.seed.x); k++) {
    let D = U.discs[k];
    m = max(m, 1.0 - smoothstep(D.z * 0.55, D.z, length(b - D.xy)));
  }
  let h = fract(sin(dot(pc + U.seed.w * 97.0, vec2f(12.9898, 78.233))) * 43758.5453);
  let sp = step(0.5, h) * m;
  o.y = max(o.y, sp * 0.8);
  o.x = min(o.x, 1.0 - 0.5 * sp);
  o.w = mix(s.w, U.seed.y, max(m, zl / max(U.seed.z, 1e-3) * 0.35));
  textureStore(dst, c, o);
}
`;

const DRAW_WGSL = ALL + /* wgsl */ `
@group(1) @binding(0) var state: texture_2d<f32>;
@group(1) @binding(1) var boardMat: texture_2d<f32>;
@group(1) @binding(2) var<uniform> EXTU: vec4f;   // x: the grid covers [-x, x]^2
fn ld(c: vec2i) -> vec4f { let n = i32(textureDimensions(state).x); return textureLoad(state, clamp(c, vec2i(0), vec2i(n - 1)), 0); }
fn bil(p: vec2f) -> vec4f {
  let q = p - 0.5; let i = vec2i(floor(q)); let f = q - floor(q);
  return mix(mix(ld(i), ld(i + vec2i(1, 0)), f.x), mix(ld(i + vec2i(0, 1)), ld(i + vec2i(1, 1)), f.x), f.y);
}
// the stage's colour: gold, rose, violet, azure, then sea-green
fn dyeCol(h: f32) -> vec3f {
  let x = clamp(h, 0.0, 1.0) * 4.0;
  var c = array<vec3f, 5>(vec3f(1.0, 0.72, 0.3), vec3f(1.0, 0.5, 0.55), vec3f(0.72, 0.42, 1.0), vec3f(0.42, 0.62, 1.0), vec3f(0.4, 1.0, 0.78));
  let i = min(u32(x), 3u);
  return mix(c[i], c[i + 1u], x - f32(i));
}
struct VOut { @builtin(position) pos: vec4f, @location(0) bp: vec2f };
@vertex fn vs(@builtin(vertex_index) vi: u32) -> VOut {
  var cs = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  var o: VOut;
  o.bp = cs[vi] * EXTU.x;
  o.pos = clipOfBoard(o.bp);
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let n = f32(textureDimensions(state).x);
  let pc = (i.bp / EXTU.x * 0.5 + 0.5) * n;
  let s = bil(pc);
  let B = s.y;
  let aa = fwidth(B);
  if (B < 0.03 || textureLoad(boardMat, vec2i(i.pos.xy), 0).z > 0.5) { discard; }
  let gx = bil(pc + vec2f(1.0, 0.0)).y - bil(pc - vec2f(1.0, 0.0)).y;
  let gy = bil(pc + vec2f(0.0, 1.0)).y - bil(pc - vec2f(0.0, 1.0)).y;
  // gold-leaf filigree: the pattern drawn as fine contour lines (a constant width on the board, never
  // thinner than a pixel), over a faint glow through its body; iridescent along the lines
  let g = length(vec2f(gx, gy)) * 0.5 * n / (2.0 * EXTU.x);
  let hw = max(g * 0.0022, aa * 0.8);
  let l1 = 1.0 - smoothstep(hw * 0.4, hw * 1.4, abs(B - 0.2));
  let l2 = 1.0 - smoothstep(hw * 0.4, hw * 1.4, abs(B - 0.34));
  let body = smoothstep(0.1, 0.32, B);
  let film = 0.5 + 0.5 * cos(TAU * (B * 2.0 + s.w + vec3f(0.0, 0.33, 0.67)));
  let dye = dyeCol(s.w);
  let line = mix(dye, film, 0.35);
  let c = dye * body * 0.07 + line * (l1 * 0.75 + l2 * 0.35);
  return vec4f(c * smoothstep(0.03, 0.12, B) * FXL, 0.0);
}
`;

export class Reaction {
  readonly n: number;
  private tex: GPUTexture[];
  private views: GPUTextureView[];
  private uBuf: GPUBuffer;
  private u = new Float32Array(U_FLOATS);
  private stepPipe: GPUComputePipeline;
  private seedPipe: GPUComputePipeline;
  private drawPipe: GPURenderPipeline;
  private cbg: GPUBindGroup[];
  private dbgl: GPUBindGroupLayout;
  private dbg: Array<GPUBindGroup | null> = [null, null];
  private mat: GPUTextureView | null = null;
  private cur = 0;
  private acc = 0;
  private pending: Seed[] = [];
  private activeUntil = -1;
  private stale = true;
  /** The grid covers [-ext, ext]^2: the field plus a margin. */
  private ext = 1.08;
  private extBuf: GPUBuffer;

  constructor(private device: GPUDevice, frameBGL: GPUBindGroupLayout, hdr: GPUTextureFormat, depth: GPUTextureFormat, mobile: boolean) {
    const d = device;
    this.n = mobile ? 256 : 384;
    this.tex = [0, 1].map((i) => d.createTexture({
      label: `reaction-${i}`, size: [this.n, this.n], format: 'rgba32float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    }));
    this.views = this.tex.map((t) => t.createView());
    this.uBuf = d.createBuffer({ label: 'reaction-u', size: this.u.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const cbgl = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba32float' } },
      ],
    });
    const cmod = d.createShaderModule({ label: 'reaction', code: COMPUTE_WGSL });
    const clayout = d.createPipelineLayout({ bindGroupLayouts: [cbgl] });
    this.stepPipe = d.createComputePipeline({ label: 'reaction-step', layout: clayout, compute: { module: cmod, entryPoint: 'react' } });
    this.seedPipe = d.createComputePipeline({ label: 'reaction-seed', layout: clayout, compute: { module: cmod, entryPoint: 'seed' } });
    this.cbg = [0, 1].map((i) => d.createBindGroup({
      layout: cbgl,
      entries: [{ binding: 0, resource: { buffer: this.uBuf } }, { binding: 1, resource: this.views[i] }, { binding: 2, resource: this.views[1 - i] }],
    }));
    this.dbgl = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    this.extBuf = d.createBuffer({ label: 'reaction-ext', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.extBuf, 0, new Float32Array([this.ext, 0, 0, 0]));
    const dmod = d.createShaderModule({ label: 'reaction-draw', code: DRAW_WGSL });
    this.drawPipe = d.createRenderPipeline({
      label: 'reaction-draw', layout: d.createPipelineLayout({ bindGroupLayouts: [frameBGL, this.dbgl] }),
      vertex: { module: dmod, entryPoint: 'vs' },
      fragment: { module: dmod, entryPoint: 'fs', targets: [{ format: hdr, blend: { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }] },
      depthStencil: { format: depth, depthWriteEnabled: false, depthCompare: 'always' },
      primitive: { topology: 'triangle-list' },
    });
  }

  seed(s: Seed, t: number) {
    this.pending.push(s);
    this.activeUntil = Math.max(this.activeUntil, t + s.life / LIFE_DECAY + 1.5);
  }

  clear() { this.pending = []; this.activeUntil = -1; this.stale = true; }

  setField(f: Field) {
    const ext = Math.max(f.hx, f.hy) + 0.08;
    if (ext === this.ext) return;
    this.ext = ext;
    this.device.queue.writeBuffer(this.extBuf, 0, new Float32Array([ext, 0, 0, 0]));
    this.clear();
  }

  get active() { return this.activeUntil > 0; }

  /** Advance the field by dt seconds of view time, stirred by `vort` (x, y, sigma, rad/s)×k. */
  run(enc: GPUCommandEncoder, t: number, dt: number, vort: number[]) {
    if (this.activeUntil < 0) return;
    if (t > this.activeUntil && !this.pending.length) { this.activeUntil = -1; this.stale = true; return; }
    if (this.stale) {
      for (const view of this.views) enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: { r: 1, g: 0, b: 0, a: 0 } }] }).end();
      this.stale = false;
      this.acc = 0;
    }
    const u = this.u;
    u.fill(0);
    const itDt = 1 / IT_RATE;
    const nv = Math.min(MAX_VORT, vort.length / 4);
    u.set([this.n, itDt, LIFE_DECAY * itDt, nv], 0);
    u.set(vort.slice(0, nv * 4), 12);
    u[11] = this.ext;
    const s = this.pending.shift();
    if (s) {
      const nd = Math.min(MAX_SEEDS, s.discs.length);
      u.set([nd, s.hue, s.life, Math.random()], 4);
      u.set([s.cx, s.cy, s.radius, this.ext], 8);
      s.discs.slice(0, nd).forEach(([x, y], i) => u.set([x, y, PEARL_R * 1.05, 0], 12 + 4 * MAX_VORT + i * 4));
    }
    this.device.queue.writeBuffer(this.uBuf, 0, u);
    this.acc = Math.min(this.acc + dt * IT_RATE, MAX_IT);
    const steps = Math.floor(this.acc);
    this.acc -= steps;
    if (!s && !steps) return;
    const pass = enc.beginComputePass({ label: 'reaction' });
    const wg = Math.ceil(this.n / 8);
    if (s) { pass.setPipeline(this.seedPipe); pass.setBindGroup(0, this.cbg[this.cur]); pass.dispatchWorkgroups(wg, wg); this.cur ^= 1; }
    pass.setPipeline(this.stepPipe);
    for (let i = 0; i < steps; i++) { pass.setBindGroup(0, this.cbg[this.cur]); pass.dispatchWorkgroups(wg, wg); this.cur ^= 1; }
    pass.end();
  }

  draw(pass: GPURenderPassEncoder, frameBG: GPUBindGroup, mat: GPUTextureView) {
    if (this.activeUntil < 0 || this.stale) return;
    if (mat !== this.mat) { this.mat = mat; this.dbg = [null, null]; }
    const bg = (this.dbg[this.cur] ??= this.device.createBindGroup({
      layout: this.dbgl, entries: [{ binding: 0, resource: this.views[this.cur] }, { binding: 1, resource: mat }, { binding: 2, resource: { buffer: this.extBuf } }],
    }));
    pass.setPipeline(this.drawPipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, bg);
    pass.draw(6);
  }
}
