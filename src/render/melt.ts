// The dissolve: matched pearls never explode, they come undone like a spell.
//   1. each pearl flares with inner light            (drawn by the renderer as a pearl instance)
//   2. it slumps into a shared puddle of liquid nacre  (metaballs over the whole run, marbled film)
//   3. a noise-threshold front with a gold-violet edge eats the puddle
//   4. luminous mist rises from the front and spirals into the spell gauge at its meniscus
// Each pearl of a run starts a little later the farther it lies from the run's centre, so the spell
// spreads outward. Everything is a function of time since the clear: no simulation state.

import type { ClearedPearl } from '../sim/sim';
import { ALL } from './wgsl';

export const MELT_DUR = 1.15;
const STAGGER = 0.055;
const MIST_PER = 7;
const MIST_LIFE = 1.3;
const MAX_GROUPS = 32;
const MAX_BLOBS = 256;

export interface MeltPearl extends ClearedPearl { delay: number }
export interface MeltGroup { t0: number; pearls: MeltPearl[]; seed: number; strength: number; end: number; box: [number, number, number, number] }

const COMMON = ALL + /* wgsl */ `
struct Group { box: vec4f, info: vec4f };     // box: min xy, max xy   info: t0, first blob, count, seed
struct Blob { a: vec4f, b: vec4f };           // a: x, y, z, delay     b: colour, t0, seed, strength
@group(1) @binding(0) var<storage, read> groups: array<Group>;
@group(1) @binding(1) var<storage, read> blobs: array<Blob>;
@group(1) @binding(2) var boardMat: texture_2d<f32>;
const DUR = ${MELT_DUR};
const MIST_PER = ${MIST_PER}u;
const MIST_LIFE = ${MIST_LIFE};
fn corner(vi: u32) -> vec2f {
  var c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  return c[vi];
}
`;

const PUDDLE_WGSL = COMMON + /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) bp: vec2f, @location(1) @interpolate(flat) gi: u32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let g = groups[ii];
  let pad = 1.7 * F.board.w;
  let p = mix(g.box.xy - pad, g.box.zw + pad, corner(vi) * 0.5 + 0.5);
  var o: VOut;
  o.pos = clipOfBoard(p);
  o.bp = p;
  o.gi = ii;
  return o;
}

@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let g = groups[i.gi];
  let R = F.board.w;
  let p = i.bp;
  let t = F.time.x;
  let first = u32(g.info.y); let n = u32(g.info.z); let seed = g.info.w;
  // metaball field of the slumping pearls, its gradient, and field-weighted erosion, colour, heat
  var f = 0.0; var gr = vec2f(0.0); var er = 0.0; var body = vec3f(0.0); var glow = vec3f(0.0); var heat = 0.0;
  for (var k = 0u; k < n; k++) {
    let b = blobs[first + k];
    let kb = clamp((t - g.info.x - b.a.w) / DUR, 0.0, 1.0);
    let grow = smoothstep(0.08, 0.42, kb);
    if (grow <= 0.0) { continue; }
    let rp = R * (0.7 + 0.85 * grow);
    let d = p - b.a.xy;
    let q = 1.0 - dot(d, d) / (rp * rp);
    if (q <= 0.0) { continue; }
    let w = q * q * grow;
    f += w;
    gr += -4.0 * q * grow * d / (rp * rp);
    er += w * smoothstep(0.34, 1.0, kb);
    let ci = u32(b.b.x + 0.5) % 6u;
    body += w * PEARL_BODY[ci];
    glow += w * PEARL_GLOW[ci];
    heat += w * (1.0 - smoothstep(0.15, 0.6, kb));
  }
  if (f < 0.01) { discard; }
  let inv = 1.0 / f;
  er *= inv; body *= inv; glow *= inv; heat *= inv;
  if (textureLoad(boardMat, vec2i(i.pos.xy), 0).z > 0.5) { discard; }

  // the erosion front: a domain-warped noise threshold rising with each pearl's progress
  let np = p / R;
  let warp = vec2f(fbm(np * 0.8 + vec2f(seed * 7.0, t * 0.2)), fbm(np * 0.8 + vec2f(-t * 0.17, seed * 3.0)));
  let nz = clamp((fbm(np * 1.25 + warp * 1.6 + seed * 13.0) - 0.2) / 0.6, 0.0, 1.0);
  let thr = mix(-0.1, 1.06, er);
  let e = nz - thr;
  let surf = f - 0.33;
  let aa = length(gr) * 1.5 / F.board.z + 1e-4;
  let cov = smoothstep(-aa, aa, surf) * smoothstep(0.0, 0.035, e);

  // liquid nacre: a low glossy dome with marbled thin-film colour that keeps swirling
  let h = clamp(surf / 0.5, 0.0, 1.0);
  let N = normalize(vec3f(-gr * R * 0.3, 1.0));
  let V = vec3f(0.0, 0.0, 1.0);
  let NdV = N.z;
  let marble = fbm(np * 1.9 + warp * 2.4 - vec2f(t * 0.25, t * 0.1));
  let thick = 260.0 + 460.0 * marble + 160.0 * h;
  let film = 0.5 + 0.5 * cos(TAU * 2.0 * 1.45 * thick / vec3f(640.0, 535.0, 455.0));
  let Lk = normalize(F.key.xyz);
  var c = body * (0.16 + 0.1 * h) * (envColor(N, 0.9) * 1.3 + F.keyCol.rgb * F.key.w * max(dot(N, Lk), 0.0) * 0.35);
  let fres = 0.08 + 0.92 * pow(1.0 - NdV, 5.0);
  let irid = mix(vec3f(1.0), film * 1.5, 0.45);
  c += envColor(reflect(-V, N), 0.07) * (0.22 + fres) * irid * 0.9;
  c += specGGX(N, V, Lk, vec3f(0.08), 0.07) * F.keyCol.rgb * F.key.w * irid * 1.4;
  c += film * glow * 0.08;
  // the inner light the pearls give up, hot at first, cooling as the puddle spreads
  c += glow * (0.12 + 1.4 * heat) * (0.4 + 0.6 * h) * FXL;

  // the burning edge: gold where the nacre is thick, violet where it thins
  let ec = mix(vec3f(1.0, 0.7, 0.3), vec3f(0.65, 0.32, 1.0), smoothstep(0.25, 0.75, nz));
  let live = smoothstep(0.0, 0.05, er) * (1.0 - smoothstep(0.88, 1.0, er));
  let edge = exp(-abs(e) / 0.045) * live * smoothstep(-2.0 * aa, 2.0 * aa, surf + 0.06);
  return vec4f(c * cov + ec * edge * 2.4 * FXL, cov);
}
`;

const MIST_WGSL = COMMON + /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) lp: vec2f, @location(1) col: vec3f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var o: VOut;
  let bi = ii / MIST_PER; let j = ii % MIST_PER;
  let b = blobs[bi];
  let h = hash22(vec2f(f32(bi) * 7.13 + b.b.z * 101.0, f32(j) * 3.71 + 0.5));
  let h2 = hash22(h * 91.7 + vec2f(3.1, 1.7));
  let born = b.b.y + b.a.w + DUR * (0.38 + 0.5 * h.x);
  let u = (F.time.x - born) / (MIST_LIFE * (0.8 + 0.4 * h.y));
  if (u <= 0.0 || u >= 1.0) { o.pos = vec4f(0.0, 0.0, -2.0, 1.0); return o; }
  let R = F.board.w;
  let a0 = h2.x * TAU;
  let p0 = b.a.xy + vec2f(cos(a0), sin(a0)) * R * 0.95 * sqrt(h2.y);
  // into the spell gauge, at its meniscus
  let ga = clamp(F.gauge.x, 0.0, 1.0);
  let ta = PI * 0.5 - ga * TAU + (h.x - 0.5) * 0.35;
  let p1 = vec2f(cos(ta), sin(ta)) * 2.0 * R;
  let dir = p1 - p0;
  let len = max(length(dir), 1e-4);
  let nrm = vec2f(-dir.y, dir.x) / len;
  // linger and rise, then rush in on a curving path; a small spiral on top
  let e = u * u * (1.6 - 0.6 * u);
  let side = select(-1.0, 1.0, h2.y > 0.5);
  var p = mix(p0, p1, e) + nrm * side * sin(e * PI) * len * (0.12 + 0.12 * h.y);
  p += vec2f(cos(u * 14.0 + a0), sin(u * 14.0 + a0)) * R * 0.3 * (1.0 - u) * smoothstep(0.0, 0.2, u);
  let size = R * (0.1 + 0.08 * h2.x) * (1.0 - 0.45 * u);
  let c = corner(vi);
  o.pos = clipOfBoard(p + c * size * 4.0);
  o.lp = c;
  let ci = u32(b.b.x + 0.5) % 6u;
  let fade = smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.78, 1.0, u));
  o.col = mix(PEARL_GLOW[ci], vec3f(1.0, 0.85, 0.6), 0.25 + 0.5 * u) * fade * b.b.w;
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let r2 = dot(i.lp, i.lp) * 16.0;
  let k = exp(-r2 * 1.6) * 2.4 + exp(-r2 * 0.18) * 0.12;
  return vec4f(i.col * k * FXL, 0.0);
}
`;

export class Melt {
  groups: MeltGroup[] = [];
  private gBuf: GPUBuffer;
  private bBuf: GPUBuffer;
  private gData = new Float32Array(MAX_GROUPS * 8);
  private bData = new Float32Array(MAX_BLOBS * 8);
  private nGroups = 0;
  private nBlobs = 0;
  private bgl: GPUBindGroupLayout;
  private bg: GPUBindGroup | null = null;
  private mat: GPUTextureView | null = null;
  private puddle: GPURenderPipeline;
  private mist: GPURenderPipeline;

  constructor(private device: GPUDevice, frameBGL: GPUBindGroupLayout, hdr: GPUTextureFormat, depth: GPUTextureFormat) {
    this.gBuf = device.createBuffer({ label: 'melt-groups', size: this.gData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.bBuf = device.createBuffer({ label: 'melt-blobs', size: this.bData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const vf = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: vf, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: vf, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [frameBGL, this.bgl] });
    const blend: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
    const mk = (label: string, code: string) => {
      const module = device.createShaderModule({ label, code });
      return device.createRenderPipeline({
        label, layout,
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: hdr, blend }] },
        depthStencil: { format: depth, depthWriteEnabled: false, depthCompare: 'always' },
        primitive: { topology: 'triangle-list' },
      });
    };
    this.puddle = mk('melt-puddle', PUDDLE_WGSL);
    this.mist = mk('melt-mist', MIST_WGSL);
  }

  /** A run was cleared at view time t0. */
  add(pearls: ClearedPearl[], t0: number, strength = 1) {
    if (!pearls.length) return;
    let cx = 0, cy = 0;
    for (const p of pearls) { cx += p.x; cy += p.y; }
    cx /= pearls.length; cy /= pearls.length;
    // stagger outward from the pearl nearest the centre of the run
    let mid = 0, best = Infinity;
    pearls.forEach((p, i) => { const d = Math.hypot(p.x - cx, p.y - cy); if (d < best) { best = d; mid = i; } });
    const ps = pearls.map((p, i) => ({ ...p, delay: Math.abs(i - mid) * STAGGER }));
    const box: MeltGroup['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of ps) { box[0] = Math.min(box[0], p.x); box[1] = Math.min(box[1], p.y); box[2] = Math.max(box[2], p.x); box[3] = Math.max(box[3], p.y); }
    const maxDelay = Math.max(...ps.map((p) => p.delay));
    this.groups.push({ t0, pearls: ps, seed: (t0 * 7.31) % 1, strength, end: t0 + maxDelay + MELT_DUR * 0.9 + MIST_LIFE * 1.2, box });
    while (this.groups.length > MAX_GROUPS) this.groups.shift();
  }

  clear() { this.groups = []; }

  /** Pearls still visible as spheres (flaring, then slumping into the puddle). */
  *spheres(t: number): Generator<{ p: MeltPearl; k: number; seed: number }> {
    for (const g of this.groups) for (const p of g.pearls) {
      const k = (t - g.t0 - p.delay) / MELT_DUR;
      if (k < 0.48) yield { p, k: Math.max(0, k), seed: g.seed };
    }
  }

  update(t: number, mat: GPUTextureView) {
    this.groups = this.groups.filter((g) => t < g.end);
    let ng = 0, nb = 0;
    const G = this.gData, B = this.bData;
    for (const g of this.groups) {
      if (nb + g.pearls.length > MAX_BLOBS) break;
      G.set([g.box[0], g.box[1], g.box[2], g.box[3], g.t0, nb, g.pearls.length, g.seed], ng * 8);
      for (const p of g.pearls) B.set([p.x, p.y, p.z, p.delay, p.color, g.t0, g.seed, g.strength], nb++ * 8);
      ng++;
    }
    this.nGroups = ng;
    this.nBlobs = nb;
    if (ng) {
      this.device.queue.writeBuffer(this.gBuf, 0, G, 0, ng * 8);
      this.device.queue.writeBuffer(this.bBuf, 0, B, 0, nb * 8);
    }
    if (mat !== this.mat || !this.bg) {
      this.mat = mat;
      this.bg = this.device.createBindGroup({
        layout: this.bgl,
        entries: [{ binding: 0, resource: { buffer: this.gBuf } }, { binding: 1, resource: { buffer: this.bBuf } }, { binding: 2, resource: mat }],
      });
    }
  }

  drawPuddles(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (!this.nGroups || !this.bg) return;
    pass.setPipeline(this.puddle);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    pass.draw(6, this.nGroups);
  }

  drawMist(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (!this.nBlobs || !this.bg) return;
    pass.setPipeline(this.mist);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    pass.draw(6, this.nBlobs * MIST_PER);
  }
}

