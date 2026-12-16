// Fixtures drawn as instanced quads with analytic shapes:
//   vortex  — the goal: a still whirlpool going down into a black throat, with a gilt mouth
//   shell   — the source: a gilded scallop (coquille Saint-Jacques) the pearls emerge from
//   clasp   — the claw setting that holds your pearl, ringed by the spell gauge (liquid light)
//   guide   — the aim line, a thread of light with drifting beads
//   burst   — an expanding ring of light (inserts, spells, seals)
//   comet   — a travelling glow (end-of-level sweep)
//   trail   — the light a shot leaves behind it

import { ALL } from './wgsl';

export const FIX_FLOATS = 12;
export const MAX_FIX = 128;
export const FX = { vortex: 0, shell: 1, clasp: 2, guide: 3, burst: 4, comet: 5, trail: 6 } as const;

const WGSL = ALL + /* wgsl */ `
struct Fx { a: vec4f, b: vec4f, c: vec4f };
// a: x, y, size (quad half-extent, board units), type
// b, c: per-type parameters
@group(1) @binding(0) var<storage, read> fx: array<Fx>;

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) lp: vec2f,                         // board-space offset from the centre
  @location(1) @interpolate(flat) a: vec4f,
  @location(2) @interpolate(flat) b: vec4f,
  @location(3) @interpolate(flat) c: vec4f,
};
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var cs = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let f = fx[ii];
  var o: VOut;
  var corner = cs[vi] * f.a.z;
  let ty = u32(f.a.w + 0.5);
  if (ty == 3u || ty == 6u) {
    // guide, trail: a long thin quad from (x,y) to (b.x,b.y)
    let p0 = f.a.xy; let p1 = f.b.xy;
    let d = normalize(p1 - p0 + vec2f(1e-6)); let n = vec2f(-d.y, d.x);
    let t = cs[vi].x * 0.5 + 0.5;
    let w = f.a.z;
    let p = mix(p0, p1, t) + n * cs[vi].y * w;
    o.pos = clipOfBoard(p);
    o.lp = vec2f(t * length(p1 - p0), cs[vi].y * w);
    o.a = f.a; o.b = f.b; o.c = f.c;
    return o;
  }
  o.pos = clipOfBoard(f.a.xy + corner);
  o.lp = corner;
  o.a = f.a; o.b = f.b; o.c = f.c;
  return o;
}

fn goldShadeK(n: vec3f, rough: f32, glint: f32) -> vec3f {
  let V = vec3f(0.0, 0.0, 1.0);
  let gold = vec3f(1.0, 0.72, 0.32);
  var c = envColor(reflect(-V, n), rough) * F_Schlick(gold, max(n.z, 0.0)) * 0.9;
  c += specGGX(n, V, normalize(F.key.xyz), gold, rough) * F.keyCol.rgb * F.key.w * glint;
  c += specGGX(n, V, normalize(F.fill.xyz), gold, rough) * F.fillCol.rgb * F.fill.w * glint;
  return c;
}
fn goldShade(n: vec3f, rough: f32) -> vec3f { return goldShadeK(n, rough, 1.0); }
/** The clasp's gold: its glints at half strength, so the centre does not blaze. */
const CLASP_GLINT = 0.45;
fn ringN(r: f32, r0: f32, r1: f32, dir: vec2f) -> vec3f {
  let t = clamp((r - r0) / (r1 - r0) * 2.0 - 1.0, -1.0, 1.0);
  return normalize(vec3f(dir * t * 1.1, sqrt(max(0.05, 1.0 - t * t))));
}
fn band(r: f32, r0: f32, r1: f32, aa: f32) -> f32 { return smoothstep(r0 - aa, r0 + aa, r) * (1.0 - smoothstep(r1 - aa, r1 + aa, r)); }

fn vortex(i: VOut) -> vec4f {
  let R = F.board.w;
  let p = i.lp; let r = length(p);
  let size = i.a.z;
  let danger = i.b.x;
  let aa = 1.2 / F.board.z;
  let ang = atan2(p.y, p.x);
  let rn = max(r / R, 1e-3);
  let dir = p / max(r, 1e-6);
  let tng = vec2f(-dir.y, dir.x);
  // A whirlpool going down, perfectly still: a funnel combed into a tight spiral, its walls steepening
  // into a black throat. Lit from the top of the field, the wall below the throat (facing the lights)
  // catches the light and the wall above falls into shade, so it reads as depth.
  let ARMS = 2.0;
  let WIND = 12.0;
  // log-spiral grooves: the phase is constant along r = exp((c - ARMS * ang) / WIND)
  let ph = ARMS * ang + WIND * log(rn);
  // the grooves crowd toward the throat; fade them out before they alias
  let perPx = sqrt(WIND * WIND + ARMS * ARMS) / (r * F.board.z + 1e-4);
  let seen = 1.0 - smoothstep(1.0, 2.2, perPx);
  let gdir = normalize(dir * WIND + tng * ARMS);
  let ridge = sin(ph) * seen;
  let slope = 0.3 + 0.45 / (rn + 0.1);
  let n = normalize(vec3f(-dir * slope - gdir * cos(ph) * 0.6 * seen, 1.0));
  let L = normalize(F.key.xyz);
  let lit = max(dot(n, L), 0.0);
  let deep = pow(smoothstep(0.0, 1.0, rn), 1.15);
  // dark in the troughs, lighter on the shoulders
  let comb = mix(0.25, 1.15, 0.5 + 0.5 * ridge);
  var col = vec3f(0.004, 0.0, 0.008) + vec3f(0.32, 0.12, 0.55) * (0.03 + 0.24 * lit * lit) * deep * comb;
  // the crests catch a thin line of light
  col += vec3f(0.7, 0.5, 1.0) * pow(max(ridge, 0.0), 6.0) * (0.2 + lit) * deep * 0.16;
  // as the strand draws near, a steady violet light rises along the grooves (it never pulses)
  col += vec3f(0.55, 0.18, 1.0) * danger * danger * (0.5 + 0.5 * ridge) * smoothstep(0.08, 0.5, rn) * (1.0 - 0.5 * rn) * 0.35;
  var a = 1.0 - smoothstep(1.0 * R - aa, 1.0 * R + aa, r);
  // the gilt mouth
  let rim = band(r, 1.0 * R, 1.24 * R, aa);
  if (rim > 0.0) {
    let rn2 = ringN(r, 1.0 * R, 1.24 * R, dir);
    let notch = 0.85 + 0.15 * cos(ang * 16.0);
    col = mix(col, goldShade(rn2, 0.22) * notch, rim);
    a = max(a, rim);
  }
  // a still halo of violet light round it, swelling (steadily) with danger (additive)
  let halo = vec3f(0.6, 0.2, 1.0) * (0.03 + 0.24 * danger * danger) * exp(-max(r - 1.24 * R, 0.0) / (0.5 * R)) * (1.0 - smoothstep(size * 0.7, size, r));
  return vec4f(col * a + halo * (1.0 - a), a);
}

fn shell(i: VOut) -> vec4f {
  let R = F.board.w;
  let aa = 1.2 / F.board.z;
  // local frame: x along the track tangent (the opening faces forward), origin at the hinge
  let th = i.b.x;
  let ct = cos(th); let st = sin(th);
  let p = vec2f(ct * i.lp.x + st * i.lp.y, -st * i.lp.x + ct * i.lp.y) + vec2f(0.55 * R, 0.0);
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let ribs = 13.0;
  let fan = 1.25;
  let scallop = 1.55 * R * (1.0 + 0.045 * cos(ang * ribs * 2.0 / fan * PI / 2.0));
  var a = (1.0 - smoothstep(scallop - aa, scallop + aa, r)) * (1.0 - smoothstep(fan - 0.02, fan + 0.02, abs(ang)));
  // the hinge ears
  let ear = max(abs(p.x - 0.05 * R) - 0.22 * R, abs(p.y) - 0.62 * R);
  a = max(a, 1.0 - smoothstep(-aa, aa, ear));
  if (a <= 0.001) { discard; }
  let rib = sin(ang * ribs / fan * PI);
  let dome = clamp(r / scallop, 0.0, 1.0);
  let n = normalize(vec3f(vec2f(cos(ang), sin(ang)) * (dome * 0.9 - 0.2) + vec2f(-sin(ang), cos(ang)) * rib * 0.45, 1.0));
  var c = goldShade(n, 0.24) * (0.75 + 0.25 * abs(rib));
  c += vec3f(1.0, 0.8, 0.5) * 0.04 * (0.6 + 0.4 * F.time.y);
  // engraved growth lines
  c *= 0.85 + 0.15 * smoothstep(0.2, 0.5, abs(fract(r / (0.18 * R)) - 0.5));
  return vec4f(c * a, a);
}

fn clasp(i: VOut) -> vec4f {
  let R = F.board.w;
  let aa = 1.2 / F.board.z;
  let p = i.lp; let r = length(p);
  let dir = normalize(p + vec2f(1e-6));
  let ang = atan2(p.y, p.x);
  let aim = i.b.x;
  let gauge = clamp(i.b.y, 0.0, 1.0);
  let sealed = i.b.z;
  let ready = i.b.w;
  let t = F.time.x;
  var col = vec3f(0.0); var a = 0.0;

  // bezel
  let bez = band(r, 1.04 * R, 1.3 * R, aa);
  if (bez > 0.0) { col = goldShadeK(ringN(r, 1.04 * R, 1.3 * R, dir), 0.2, CLASP_GLINT); a = bez; }
  // claws: six prongs gripping the pearl, turning with the aim
  let k = TAU / 6.0;
  let rel = ang - aim + k * 0.5;
  let sector = rel - floor(rel / k) * k - k * 0.5;
  let cw = abs(sector) * r;
  let clawR = 0.11 * R * smoothstep(0.75 * R, 1.25 * R, r) + 0.03 * R;
  let claw = (1.0 - smoothstep(clawR - aa, clawR + aa, cw)) * band(r, 0.84 * R, 1.3 * R, aa);
  if (claw > 0.0) {
    let tt = clamp(cw / clawR, 0.0, 1.0);
    let tang = vec2f(-dir.y, dir.x) * sign(sector);
    let n = normalize(vec3f(tang * tt * 0.9 + dir * 0.35 * smoothstep(1.0 * R, 0.84 * R, r), sqrt(1.0 - tt * tt * 0.8)));
    col = mix(col, goldShadeK(n, 0.16, CLASP_GLINT), claw);
    a = max(a, claw);
  }
  // the gauge channel: ebony groove, gilt edges, filled clockwise from the top with liquid light
  let g0 = 1.88 * R; let g1 = 2.12 * R;
  let ch = band(r, g0, g1, aa);
  if (ch > 0.0) {
    let ga = fract((PI * 0.5 - ang) / TAU);  // 0 at top, clockwise
    var cc = vec3f(0.01, 0.006, 0.008);
    let filled = 1.0 - smoothstep(gauge - 0.004, gauge + 0.004, ga);
    let flow = fbm(vec2f(ga * 40.0 - t * 1.5, r / R * 4.0));
    var liquid = mix(vec3f(1.0, 0.62, 0.22), vec3f(0.7, 0.35, 1.0), 0.5 + 0.5 * sin(ga * 12.0 - t * 2.0)) * (0.6 + 0.8 * flow);
    liquid *= 1.0 + sealed * (0.8 + 0.3 * sin(t * 2.0));
    cc = mix(cc, liquid, filled);
    // the meniscus at the leading edge
    cc += vec3f(1.0, 0.9, 0.7) * 1.5 * exp(-abs(ga - gauge) * 300.0) * step(0.002, gauge) * (1.0 - sealed);
    col = mix(col, cc, ch); a = max(a, ch);
  }
  for (var e = 0; e < 2; e++) {
    let rr = select(g1, g0, e == 0);
    let edge = band(r, rr - 0.06 * R, rr + 0.06 * R, aa);
    if (edge > 0.0) { col = mix(col, goldShadeK(ringN(r, rr - 0.06 * R, rr + 0.06 * R, dir), 0.2, CLASP_GLINT), edge); a = max(a, edge); }
  }
  // the aim pointer: a small gilt fleuron on the gauge ring
  let pa = vec2f(cos(aim), sin(aim));
  let pt = vec2f(dot(p, pa), dot(p, vec2f(-pa.y, pa.x)));
  let tip = (pt.x - 2.2 * R) / (0.38 * R);
  let fl = abs(pt.y) - 0.16 * R * (1.0 - clamp(tip, -1.0, 1.0)) * step(-1.0, tip) * step(tip, 1.0);
  let flm = 1.0 - smoothstep(-aa, aa, max(fl, max(-tip - 1.0, tip - 1.0)));
  if (flm > 0.0) {
    let n = normalize(vec3f(vec2f(-pa.y, pa.x) * sign(pt.y) * 0.5, 1.0));
    col = mix(col, goldShadeK(n, 0.16, CLASP_GLINT) * (0.8 + 0.4 * ready), flm); a = max(a, flm);
  }
  return vec4f(col * a, a);
}

fn guide(i: VOut) -> vec4f {
  let len = length(i.b.xy - i.a.xy);
  let x = i.lp.x; let y = i.lp.y;
  let w = i.a.z;           // the quad's half-width
  let strength = i.b.w;
  let ci = u32(i.c.x + 0.5) % 6u;
  let col = mix(PEARL_GLOW[ci], vec3f(1.0, 0.9, 0.7), 0.45);
  let fade = smoothstep(0.0, 0.06, x) * (1.0 - smoothstep(len - 0.02, len, x));
  // a steady thread, with round beads of light drifting slowly out along it
  let thread = exp(-(y * y) / (w * w * 0.045));
  let P = 0.075;
  let dx = (fract((x - F.time.x * 0.045) / P) - 0.5) * P;
  let bead = exp(-(dx * dx + y * y) / (w * w * 0.085));
  let line = (0.6 * thread + 0.8 * bead) * fade;
  return vec4f(col * line * 0.55 * strength, 0.0);
}

fn burst(i: VOut) -> vec4f {
  let r = length(i.lp) / i.a.z;
  let t = i.b.x;          // 0..1
  let col = i.c.rgb;
  let ring = exp(-pow((r - t) / (0.06 + 0.12 * t), 2.0)) * (1.0 - t) * (1.0 - t);
  let core = 0.35 * exp(-r * r * 30.0) * max(0.0, 1.0 - t * 3.0);
  return vec4f(col * (ring + core) * i.b.y * FXL, 0.0);
}

fn trail(i: VOut) -> vec4f {
  let len = max(length(i.b.xy - i.a.xy), 1e-4);
  let x = clamp(i.lp.x / len, 0.0, 1.0);    // 0 at the tail, 1 at the shot
  let y = i.lp.y / i.a.z;
  let ci = u32(i.c.x + 0.5) % 6u;
  let col = mix(PEARL_GLOW[ci], vec3f(1.0, 0.92, 0.8), 0.4);
  let wid = 0.2 + 0.8 * x;
  let core = exp(-(y * y) / (wid * wid * 0.1)) + 0.15 * exp(-(y * y) / (wid * wid * 0.8));
  let shimmer = 0.65 + 0.35 * sin(i.lp.x / F.board.w * 5.0 - F.time.x * 40.0);
  return vec4f(col * core * x * x * shimmer * i.b.z * 0.5, 0.0);
}

fn comet(i: VOut) -> vec4f {
  let r = length(i.lp) / i.a.z;
  let c = i.c.rgb * (exp(-r * r * 9.0) * 2.0 + exp(-r * 3.0) * 0.4) * i.b.y * FXL;
  return vec4f(c, 0.0);
}

@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let ty = u32(i.a.w + 0.5);
  if (ty == 0u) { return vortex(i); }
  if (ty == 1u) { return shell(i); }
  if (ty == 2u) { return clasp(i); }
  if (ty == 3u) { return guide(i); }
  if (ty == 4u) { return burst(i); }
  if (ty == 6u) { return trail(i); }
  return comet(i);
}
`;

export class Fixtures {
  private pipe: GPURenderPipeline;
  private buf: GPUBuffer;
  private bg: GPUBindGroup;
  data = new Float32Array(MAX_FIX * FIX_FLOATS);
  count = 0;
  /** Instances [0, underCount) draw beneath the pearls. */
  underCount = 0;

  constructor(private device: GPUDevice, frameBGL: GPUBindGroupLayout, hdr: GPUTextureFormat, depth: GPUTextureFormat) {
    this.buf = device.createBuffer({ label: 'fixtures', size: this.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const bgl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } }] });
    const mod = device.createShaderModule({ label: 'fixtures', code: WGSL });
    this.pipe = device.createRenderPipeline({
      label: 'fixtures',
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameBGL, bgl] }),
      vertex: { module: mod, entryPoint: 'vs' },
      fragment: {
        module: mod, entryPoint: 'fs',
        targets: [{ format: hdr, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }],
      },
      depthStencil: { format: depth, depthWriteEnabled: false, depthCompare: 'always' },
      primitive: { topology: 'triangle-list' },
    });
    this.bg = device.createBindGroup({ layout: bgl, entries: [{ binding: 0, resource: { buffer: this.buf } }] });
  }

  begin() { this.count = 0; this.underCount = 0; }
  markUnder() { this.underCount = this.count; }

  push(type: number, x: number, y: number, size: number, b: ArrayLike<number> = [0, 0, 0, 0], c: ArrayLike<number> = [0, 0, 0, 0]) {
    if (this.count >= MAX_FIX) return;
    const o = this.count++ * FIX_FLOATS, d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = size; d[o + 3] = type;
    for (let i = 0; i < 4; i++) { d[o + 4 + i] = b[i] ?? 0; d[o + 8 + i] = c[i] ?? 0; }
  }

  upload() { if (this.count) this.device.queue.writeBuffer(this.buf, 0, this.data, 0, this.count * FIX_FLOATS); }

  drawUnder(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (!this.underCount) return;
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    pass.draw(6, this.underCount, 0, 0);
  }

  drawOver(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    const n = this.count - this.underCount;
    if (n <= 0) return;
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    pass.draw(6, n, 0, this.underCount);
  }
}
