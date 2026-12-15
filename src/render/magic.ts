// The invisible force that draws the strand along, made just visible:
//   ribbon — two faint filaments of light coiled round each run of pearls (a double helix). They are
//            depth-tested against the pearls, so they weave over and under them; the coil turns
//            forward with the push (backward under Ebb) and sparks run along it.
//   motes  — dust of light whirling round the strand and drifting along the track, thick where the
//            pearls are, a faint trickle on the empty track ahead; brighter with speed and danger.
// Both are pure functions of time plus a few integrated phases, so there is no particle state.

import { PEARL_D, PEARL_R, type Path } from '../sim/path';
import { alive } from '../sim/motion';
import type { Sim } from '../sim/sim';
import { ALL } from './wgsl';

const MAX_STRANDS = 4;
const GPU_STEP = 0.012;            // path resample for the motes
const RIB_STEP = PEARL_R * 0.4;    // ribbon point spacing
const MAX_RIB = 4096;
const STRAND_FLOATS = 12;

const COMMON = ALL + /* wgsl */ `
struct Strand { a: vec4f, b: vec4f, c: vec4f };
// a: path offset, count, step, length   b: rear s, lead s, mote flow, energy   c: helix phase, strength, -, -
struct Magic { s: array<Strand, ${MAX_STRANDS}>, misc: vec4f };   // misc: strands, motes per strand
@group(1) @binding(0) var<uniform> M: Magic;
@group(1) @binding(1) var<storage, read> path: array<vec4f>;      // x, y, tx, ty
@group(1) @binding(2) var<storage, read> rib: array<vec4f>;       // pairs: (x, y, z, s), (nx, ny, taper, strand*2 + joins)
@group(1) @binding(3) var boardMat: texture_2d<f32>;
fn corner(vi: u32) -> vec2f {
  var c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  return c[vi];
}
fn depthOf(z: f32) -> f32 { return clamp(0.5 - z * 0.5, 0.0, 1.0); }
fn covered(px: vec2f) -> bool { return textureLoad(boardMat, vec2i(px), 0).z > 0.5; }
const HELIX_K = ${(Math.PI * 2) / (3.4 * PEARL_D)};
`;

const RIBBON_WGSL = COMMON + /* wgsl */ `
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) v: f32,
  @location(1) s: f32,
  @location(2) @interpolate(flat) info: vec4f,   // strand, filament, strength, -
  @location(3) lift: f32,
  @location(4) taper: f32,
};
fn helix(i: u32, fil: f32) -> vec4f {
  let a = rib[i * 2u]; let b = rib[i * 2u + 1u];
  let si = u32(b.w * 0.5);
  let R = F.board.w;
  let th = a.w * HELIX_K - M.s[si].c.x + fil * PI + f32(si) * 1.3;
  let lat = 1.12 * R * cos(th);
  let lift = sin(th);
  return vec4f(a.xy + b.xy * lat, a.z + R * (1.02 * lift + 0.14), lift);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var o: VOut;
  let i = ii / 2u;
  let fil = f32(ii % 2u);
  let b0 = rib[i * 2u + 1u];
  if (fract(b0.w * 0.5) < 0.25) { o.pos = vec4f(0.0, 0.0, -2.0, 1.0); return o; }
  let h0 = helix(i, fil); let h1 = helix(i + 1u, fil);
  let c = corner(vi);
  let t = c.x * 0.5 + 0.5;
  let d = normalize(h1.xy - h0.xy + vec2f(1e-7));
  let n = vec2f(-d.y, d.x);
  let R = F.board.w;
  let w = R * 0.2;
  let h = mix(h0, h1, t);
  o.pos = clipOfBoard(h.xy + n * c.y * w);
  o.pos.z = depthOf(h.z);
  o.v = c.y;
  let a0 = rib[i * 2u]; let a1 = rib[i * 2u + 2u];
  o.s = mix(a0.w, a1.w, t);
  let si = u32(b0.w * 0.5);
  o.info = vec4f(f32(si), fil, M.s[si].c.y, 0.0);
  o.lift = h.w;
  o.taper = mix(b0.z, rib[i * 2u + 3u].z, t);
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  if (covered(i.pos.xy)) { discard; }
  let si = u32(i.info.x + 0.5);
  let S = M.s[si];
  let t = F.time.x;
  let energy = S.b.w;
  let D = 2.0 * F.board.w;
  let core = exp(-i.v * i.v * 14.0);
  let glow = exp(-i.v * i.v * 2.5) * 0.25;
  // sparks running along the coil with the force
  let spark = pow(max(0.5 + 0.5 * sin(i.s / D * 1.3 - S.c.x * 0.9 + i.info.y * 2.0), 0.0), 14.0);
  let danger = smoothstep(0.65, 1.0, i.s / S.a.w);
  var col = mix(vec3f(1.0, 0.8, 0.5), vec3f(0.78, 0.5, 1.0), i.info.y);
  col = mix(col, vec3f(1.0, 0.45, 0.85), danger * 0.6);
  // Hush cools it to silver
  col = mix(col, vec3f(0.7, 0.85, 1.0), F.fx.y * 0.7);
  let under = 0.45 + 0.55 * smoothstep(-0.6, 0.3, i.lift);
  let k = ((0.05 + 0.3 * energy + (0.55 + energy) * spark) * FXL + 0.35 * danger * 0.5) * under * i.taper * i.info.z;
  return vec4f(col * (core + glow) * k, 0.0);
}
`;

const MOTES_WGSL = COMMON + /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) lp: vec2f, @location(1) col: vec3f };
fn pathAt(si: u32, s: f32) -> vec4f {
  let S = M.s[si];
  let u = clamp(s / S.a.z, 0.0, S.a.y - 1.001);
  let i0 = u32(u);
  let f = u - f32(i0);
  let off = u32(S.a.x);
  return mix(path[off + i0], path[off + i0 + 1u], f);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var o: VOut;
  let per = u32(M.misc.y);
  let si = ii / per; let j = ii % per;
  let S = M.s[si];
  let L = S.a.w;
  let R = F.board.w; let D = 2.0 * R;
  let fj = f32(j);
  let h = hash22(vec2f(fj * 0.731 + f32(si) * 17.0, fj * 0.117 + 3.0));
  let h2 = hash22(h * 57.3 + vec2f(1.3, 7.9));
  let h3 = hash22(h2 * 31.7 + vec2f(5.1, 2.3));
  let s = fract(h.x + S.b.z * (0.55 + 0.9 * h.y) / L) * L;
  // dense round the strand, a trickle elsewhere; fade at the ends of the track
  let band = smoothstep(S.b.x - 3.0 * D, S.b.x - 0.5 * D, s) * (1.0 - smoothstep(S.b.y + 0.5 * D, S.b.y + 3.0 * D, s));
  let ends = smoothstep(0.0, 2.0 * D, s) * (1.0 - smoothstep(L - 1.5 * D, L, s));
  let vis = (0.12 + 0.88 * band) * ends * S.c.y;
  if (vis < 0.01) { o.pos = vec4f(0.0, 0.0, -2.0, 1.0); return o; }
  let P = pathAt(si, s);
  let tn = normalize(P.zw + vec2f(1e-6));
  let nrm = vec2f(-tn.y, tn.x);
  let rr = R * (1.08 + 1.0 * h2.x * h2.x);
  let spin = select(-1.0, 1.0, h2.y > 0.3);
  let th = h3.x * TAU + F.time.x * (0.7 + 1.8 * h3.y) * spin + S.c.x * 0.4;
  let z = R * 0.16 + rr * sin(th) * 0.75;
  let pos = P.xy + nrm * rr * cos(th);
  let size = R * (0.04 + 0.05 * h3.y);
  let c = corner(vi);
  o.pos = clipOfBoard(pos + c * size * 5.0);
  o.pos.z = depthOf(z);
  o.lp = c;
  let tw = pow(max(0.5 + 0.5 * sin(F.time.x * (1.2 + 4.0 * h.y) + h2.x * 40.0), 0.0), 3.0);
  let danger = smoothstep(0.65, 1.0, s / L);
  let energy = S.b.w;
  let under = 0.35 + 0.65 * smoothstep(-0.4 * R, 0.4 * R, z);
  var col = select(vec3f(1.0, 0.82, 0.55), vec3f(0.75, 0.5, 1.0), h3.x > 0.72);
  col = mix(col, vec3f(1.0, 0.45, 0.85), danger * 0.5);
  col = mix(col, vec3f(0.7, 0.85, 1.0), F.fx.y * 0.7);
  o.col = col * vis * under * (0.15 + 0.85 * tw) * ((0.35 + 0.8 * energy) * FXL + 1.1 * danger * 0.5);
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  if (covered(i.pos.xy)) { discard; }
  let r2 = dot(i.lp, i.lp) * 25.0;
  let k = exp(-r2 * 1.8) * 1.8 + exp(-r2 * 0.2) * 0.08;
  return vec4f(i.col * k, 0.0);
}
`;

export class MagicFx {
  private uBuf: GPUBuffer;
  private pathBuf: GPUBuffer | null = null;
  private ribBuf: GPUBuffer;
  private u = new Float32Array(MAX_STRANDS * STRAND_FLOATS + 4);
  private rib = new Float32Array(MAX_RIB * 8);
  private nRib = 0;
  private bgl: GPUBindGroupLayout;
  private bg: GPUBindGroup | null = null;
  private mat: GPUTextureView | null = null;
  private ribbon: GPURenderPipeline;
  private motes: GPURenderPipeline;
  private paths: Path[] = [];
  private gpuInfo: Array<{ off: number; count: number; step: number }> = [];
  private flow = new Float64Array(MAX_STRANDS);
  private helix = new Float64Array(MAX_STRANDS);
  private strength = new Float64Array(MAX_STRANDS);
  readonly motesPer: number;

  constructor(private device: GPUDevice, frameBGL: GPUBindGroupLayout, hdr: GPUTextureFormat, depth: GPUTextureFormat, mobile: boolean) {
    this.motesPer = mobile ? 420 : 900;
    this.uBuf = device.createBuffer({ label: 'magic-u', size: this.u.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.ribBuf = device.createBuffer({ label: 'ribbon', size: this.rib.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const vf = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: vf, buffer: { type: 'uniform' } },
        { binding: 1, visibility: vf, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: vf, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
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
        depthStencil: { format: depth, depthWriteEnabled: false, depthCompare: 'less-equal' },
        primitive: { topology: 'triangle-list' },
      });
    };
    this.ribbon = mk('ribbon', RIBBON_WGSL);
    this.motes = mk('motes', MOTES_WGSL);
  }

  setTrack(paths: Path[]) {
    this.paths = paths.slice(0, MAX_STRANDS);
    this.gpuInfo = [];
    const pts: number[] = [];
    for (const p of this.paths) {
      const count = Math.max(2, Math.ceil(p.length / GPU_STEP) + 1);
      const step = p.length / (count - 1);
      this.gpuInfo.push({ off: pts.length / 4, count, step });
      for (let i = 0; i < count; i++) {
        const s = i * step;
        const [x, y] = p.pos(s);
        const [tx, ty] = p.tan(s);
        pts.push(x, y, tx, ty);
      }
    }
    this.pathBuf?.destroy();
    const data = new Float32Array(pts);
    this.pathBuf = this.device.createBuffer({ label: 'magic-path', size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(this.pathBuf, 0, data);
    this.bg = null;
    this.flow.fill(0);
    this.helix.fill(0);
    this.strength.fill(0);
  }

  update(sim: Sim, dt: number, mat: GPUTextureView) {
    if (!this.pathBuf) return;
    const u = this.u;
    u.fill(0);
    let nr = 0;
    const R = this.rib;
    const n = Math.min(sim.strands.length, this.paths.length);
    for (let si = 0; si < n; si++) {
      const st = sim.strands[si], path = st.path, ps = st.pearls, g = this.gpuInfo[si];
      // integrate phases so speed changes never make the light jump
      const v = st.pushV;
      this.flow[si] += dt * (1.1 * PEARL_D + 2.2 * v);
      this.helix[si] += dt * (1.6 + 5.0 * st.energy) * (v < -0.2 * PEARL_D ? -1.6 : 1);
      const want = sim.phase === 'play' || sim.phase === 'intro' || sim.phase === 'drain' ? 1 : sim.phase === 'won' ? 0 : 0.4;
      this.strength[si] += (want - this.strength[si]) * Math.min(1, dt * 2);
      const rear = ps.length ? ps[0].s : 0, lead = ps.length ? ps[ps.length - 1].s : -10;
      u.set([g.off, g.count, g.step, path.length, rear, lead, this.flow[si], st.energy, this.helix[si], this.strength[si], 0, 0], si * STRAND_FLOATS);
      // ribbon points along each run of touching pearls
      let a = 0;
      while (a < ps.length) {
        let b = a;
        while (b + 1 < ps.length && ps[b + 1].s - ps[b].s < PEARL_D * 1.35) b++;
        const s0 = ps[a].s - PEARL_R * 0.7, s1 = ps[b].s + PEARL_R * 0.7;
        const m = Math.max(2, Math.ceil((s1 - s0) / RIB_STEP) + 1);
        if (nr + m > MAX_RIB) break;
        for (let k = 0; k < m; k++) {
          const s = s0 + ((s1 - s0) * k) / (m - 1);
          const [bx, by] = path.pos(s);
          const [tx, ty] = path.tan(s);
          const [lat, z] = alive(si, s, sim.t, st.energy);
          const taper = Math.min(1, (s - s0) / PEARL_D, (s1 - s) / PEARL_D);
          R.set([bx - ty * lat, by + tx * lat, z, s, -ty, tx, Math.max(0, taper), si * 2 + (k < m - 1 ? 1 : 0)], nr * 8);
          nr++;
        }
        a = b + 1;
      }
    }
    u.set([n, this.motesPer, 0, 0], MAX_STRANDS * STRAND_FLOATS);
    this.nRib = nr;
    this.device.queue.writeBuffer(this.uBuf, 0, u);
    if (nr) this.device.queue.writeBuffer(this.ribBuf, 0, R, 0, nr * 8);
    if (mat !== this.mat || !this.bg) {
      this.mat = mat;
      this.bg = this.device.createBindGroup({
        layout: this.bgl,
        entries: [
          { binding: 0, resource: { buffer: this.uBuf } },
          { binding: 1, resource: { buffer: this.pathBuf } },
          { binding: 2, resource: { buffer: this.ribBuf } },
          { binding: 3, resource: mat },
        ],
      });
    }
    this.nStrands = n;
  }

  private nStrands = 0;

  draw(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (!this.bg) return;
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    if (this.nRib > 1) {
      pass.setPipeline(this.ribbon);
      pass.draw(6, (this.nRib - 1) * 2);
    }
    if (this.nStrands) {
      pass.setPipeline(this.motes);
      pass.draw(6, this.nStrands * this.motesPer);
    }
  }
}
