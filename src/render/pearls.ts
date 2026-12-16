// Pearls as sphere impostors: an analytic sphere per instanced quad, rotated by each pearl's rolling
// quaternion so its pattern and nacre roll with it as it travels. Layers: a wrap-lit translucent body, thin-film nacre
// interference (three wavelengths), the luster reflection of the atelier, an iridescent orient at the
// rim, faint growth rings, a breathing inner glow. Special pearls: a rainbow pearl is striped in six
// jewel colours (painted on the pearl, so the stripes roll); a fire pearl keeps its colour and pattern
// with an ember and a starburst of light at its heart.
// Writes depth so the force ribbon can weave in front of and behind them. Also draws soft shadows.

import { ALL } from './wgsl';

export const INSTANCE_FLOATS = 16;
export const MAX_PEARLS = 768;

/** Instance flags. */
export const FLAG_CLIP = 1;     // clip against tunnel covers
export const FLAG_GHOST = 2;    // aim preview ghost
export const FLAG_AMMO = 4;     // the pearl held in the clasp
export const FLAG_PREVIEW = 8;  // the small pearl where the aim line meets the strand
export const FLAG_WILD = 16;    // a rainbow pearl
/** Sigil (instance a.y): the fire pearl's starburst. */
export const SIGIL_FIRE = 1;

const COMMON = ALL + /* wgsl */ `
struct Inst { p: vec4f, q: vec4f, a: vec4f, e: vec4f };
// p: x, y, z (float height), radius   q: orientation
// a: colour, sigil (0 none, 1 fire), glow, flags
// e: alpha, -, seed, emphasis
@group(1) @binding(0) var<storage, read> inst: array<Inst>;
@group(1) @binding(1) var boardMat: texture_2d<f32>;

fn qrot(q: vec4f, v: vec3f) -> vec3f { let t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
fn corner(vi: u32) -> vec2f {
  var c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  return c[vi];
}
fn hasFlag(f: f32, bit: u32) -> bool { return (u32(f + 0.5) & bit) != 0u; }
`;

const PEARL_WGSL = COMMON + /* wgsl */ `
const MARGIN = 1.7;
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) lp: vec2f,
  @location(1) @interpolate(flat) p: vec4f,
  @location(2) @interpolate(flat) q: vec4f,
  @location(3) @interpolate(flat) a: vec4f,
  @location(4) @interpolate(flat) e: vec4f,
};
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let I = inst[ii];
  let c = corner(vi) * MARGIN;
  var o: VOut;
  o.pos = clipOfBoard(I.p.xy + c * I.p.w);
  o.lp = c;
  o.p = I.p; o.q = I.q; o.a = I.a; o.e = I.e;
  return o;
}

// --- the fire pearl's starburst (in the pearl's face, unit radius): eight fine rays round an ember
fn fireRays(p: vec2f) -> f32 {
  let a = atan2(p.y, p.x);
  let r = length(p);
  let k = abs(fract(a / (TAU / 8.0) + 0.5) - 0.5) * (TAU / 8.0);
  // rays taper outward, from the ember's edge to half the radius
  let w = r * sin(k) - 0.035 * (1.0 - smoothstep(0.16, 0.55, r));
  return max(w, max(0.17 - r, r - 0.55));
}

// --- the rainbow pearl: six jewel stripes twisted round it, meeting in soft white at the poles
const RAINBOW = array<vec3f, 6>(
  vec3f(0.85, 0.02, 0.06),  // ruby
  vec3f(1.0, 0.40, 0.0),    // topaz
  vec3f(0.95, 0.75, 0.02),  // citrine
  vec3f(0.0, 0.5, 0.1),     // emerald
  vec3f(0.02, 0.12, 1.0),   // sapphire
  vec3f(0.48, 0.02, 1.0),   // amethyst
);
fn rainbow(No: vec3f, aa: f32) -> vec3f {
  let pxy = length(No.xy);
  let u = atan2(No.y, No.x) / TAU + No.z * 0.45 + 0.5;
  let f = fract(u) * 6.0;
  let k0 = u32(floor(f)) % 6u;
  let k1 = (k0 + 1u) % 6u;
  // a pixel spans more of a stripe toward the poles
  let e = clamp(aa * 6.0 / (TAU * max(pxy, 0.08)), 0.03, 0.5);
  var col = mix(RAINBOW[k0], RAINBOW[k1], smoothstep(1.0 - e, 1.0, fract(f)));
  return mix(col, vec3f(0.85, 0.83, 0.8), smoothstep(0.88, 0.99, abs(No.z)));
}

// --- colour patterns, so every colour can be told at a glance (uv: a hemisphere of the pearl, unit radius)
fn bandMask(r: f32, r0: f32, r1: f32, aa: f32) -> f32 { return smoothstep(r0 - aa, r0 + aa, r) * (1.0 - smoothstep(r1 - aa, r1 + aa, r)); }
fn pearlPattern(ci: u32, uv: vec2f, aa: f32) -> f32 {
  let r = length(uv);
  let a = atan2(uv.y, uv.x);
  if (ci == 1u) {          // Topaz: rings, like a circled pearl
    return bandMask(r, 0.24, 0.38, aa) + bandMask(r, 0.62, 0.76, aa);
  }
  if (ci == 2u) {          // Emerald: a dot at the heart and six around it (fourteen dots all round)
    var d = r - 0.2;
    for (var k = 0; k < 6; k++) {
      let ang = f32(k) * TAU / 6.0;
      d = min(d, length(uv - vec2f(cos(ang), sin(ang)) * 0.6) - 0.18);
    }
    return 1.0 - smoothstep(-aa, aa, d);
  }
  if (ci == 3u) {          // Sapphire: a two-armed swirl
    let f = sin(2.0 * a + r * 8.5);
    return smoothstep(0.2 - aa * 6.0, 0.2 + aa * 6.0, f) * smoothstep(0.08, 0.22, r);
  }
  if (ci == 4u) {          // Amethyst: a six-rayed star
    let sector = TAU / 6.0;
    let k = abs(fract(a / sector + 0.5) - 0.5) * sector;
    let d = r * sin(k) - 0.11 * (1.0 - 0.75 * r);
    return (1.0 - smoothstep(-aa, aa, d)) * (1.0 - smoothstep(0.86, 0.96, r));
  }
  if (ci == 5u) {          // Black opal: flecks of gold
    let g = uv * 4.2;
    let cell = floor(g);
    var m = 0.0;
    for (var j = -1; j <= 1; j++) {
      for (var i = -1; i <= 1; i++) {
        let c = cell + vec2f(f32(i), f32(j));
        let h = hash22(c + 7.3);
        let sz = 0.1 + 0.1 * h.y;
        let o = c + 0.2 + 0.6 * h;
        m = max(m, (1.0 - smoothstep(sz - aa * 4.2, sz + aa * 4.2, length(g - o))) * step(0.25, h.x));
      }
    }
    return m;
  }
  return 0.0;
}

// Each pinlight's spot on a unit sphere (the row along the top of the field, left to right; the
// middle one is the brightest and largest). Spots stay small and apart so each reads on its own.
const PIN_SIZE = array<f32, 5>(0.042, 0.052, 0.06, 0.05, 0.04);

struct FOut { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };

@fragment fn fs(i: VOut) -> FOut {
  var o: FOut;
  let R = i.p.w;
  let lp = i.lp;
  let r2 = dot(lp, lp);
  let r = sqrt(r2);
  let ci = u32(i.a.x + 0.5) % 6u;
  let flags = i.a.w;
  let wild = hasFlag(flags, 16u);
  let fire = i.a.y > 0.5;
  // (a rainbow pearl's own light is white)
  let glowC = select(PEARL_GLOW[ci], vec3f(1.0, 0.93, 0.86), wild);
  let throb = F.time.y;
  let alpha = i.e.x;
  if (hasFlag(flags, 1u)) {
    let cov = textureLoad(boardMat, vec2i(i.pos.xy), 0).z;
    if (cov > 0.5) { discard; }
  }
  let pxR = R * F.board.z;
  let aaW = 1.5 / max(pxR, 1.0);
  if (r > 1.0 + aaW) {
    // aura: the pearl's own light on the air (additive: alpha 0, premultiplied)
    let k = (r - 1.0) / (MARGIN - 1.0);
    var aura = glowC * (0.05 + 0.06 * throb + 0.9 * i.a.z) * exp(-k * 5.0) * (1.0 - k);
    if (fire) {
      // a warm glow round a fire pearl, breathing slowly (it never flickers)
      let breathe = 0.8 + 0.2 * sin(F.time.x * 1.6 + i.e.z * 10.0);
      aura += vec3f(1.0, 0.5, 0.18) * 0.3 * breathe * exp(-k * 3.0) * (1.0 - k);
    }
    if (hasFlag(flags, 2u)) { aura *= 0.0; }
    if (hasFlag(flags, 8u)) { aura *= 0.5; }
    o.color = vec4f(aura * alpha, 0.0);
    o.depth = 1.0;
    return o;
  }
  let edge = 1.0 - smoothstep(1.0 - aaW, 1.0 + aaW, r);
  let rr = min(r2, 1.0);
  let N = normalize(vec3f(lp, sqrt(max(1.0 - rr, 0.0))));
  let V = vec3f(0.0, 0.0, 1.0);
  let NdV = max(N.z, 0.0);
  let No = qrot(vec4f(-i.q.xyz, i.q.w), N);
  var body = PEARL_BODY[ci];
  let over = PEARL_OVERTONE[ci];
  // the colour's pattern is painted on the pearl itself, so it rolls with it along the track: the
  // design is centred on each pole of the pearl (mirrored on the far one) and seen face on whenever
  // a pole turns toward you. (uv: the hemisphere around the nearer pole, unit radius at the equator)
  let pxy = length(No.xy);
  let fromPole = acos(clamp(abs(No.z), 0.0, 1.0)) / (PI * 0.5);
  let uvO = select(vec2f(0.0), No.xy / max(pxy, 1e-5) * fromPole, pxy > 1e-5);
  // toward the rim a pixel spans more of the surface
  let aaP = aaW * 1.6 / max(NdV, 0.2);
  let patK = select(1.0, 0.7, fire);
  let pat = select(pearlPattern(ci, uvO, aaP) * patK, 0.0, wild);
  body = mix(body, PEARL_INK[ci], pat * 0.8);
  if (wild) { body = rainbow(No, aaP); }
  // how much of a jewel this is: the coloured ones keep their hue through the luster; white and black stay pearls
  let bmax = max(body.r, max(body.g, body.b));
  let bmin = min(body.r, min(body.g, body.b));
  let jewel = smoothstep(0.15, 0.5, bmax - bmin);

  // nacre: thin-film interference in aragonite platelets (n = 1.53), thickness drifting in object space
  let seed = i.e.z;
  let thick = 330.0 + 300.0 * fbm3(No * 2.1 + vec3f(seed * 11.0, F.time.x * 0.025, seed * 3.0));
  let sinT = sqrt(max(0.0, 1.0 - NdV * NdV)) / 1.53;
  let cosT = sqrt(max(0.0, 1.0 - sinT * sinT));
  let opd = 2.0 * 1.53 * thick * cosT;
  let film = 0.5 + 0.5 * cos(TAU * opd / vec3f(640.0, 535.0, 455.0));

  // --- light. The window's pinlights hang in a row along the top of the field, so every pearl is lit
  // from above and shades away below it: that gives the depth. Nothing shines from the eye, so the
  // middle of a pearl keeps its true colour and pattern, and the pinlights' points stand out against it.
  let pos = vec3f(i.p.xy, i.p.z);
  var lit = roomLight(N) * 0.55;
  var pinL: array<vec4f, 5>;
  for (var k = 0; k < PIN_N; k++) {
    let pl = pinLight(k, pos);
    pinL[k] = pl;
    lit += PIN_COL[k] * pl.w * max((dot(N, pl.xyz) + 0.3) / 1.3, 0.0);
  }
  // the spell light wanders the board, faintly violet
  let sp = vec3f(F.spell.xy - i.p.xy, F.spell.z - i.p.z);
  let Ls = normalize(sp);
  let spI = F.spell.w / (1.0 + dot(sp, sp) * 6.0);
  lit += F.spellCol.rgb * spI * 0.5 * max((dot(N, Ls) + 0.4) / 1.4, 0.0);
  // (kept below the tone curve's shoulder, so the hue stays true: no washing toward yellow or white)
  var c = body * lit * 0.2;
  // limb: the body dims toward the rim where the light skims the nacre
  c *= 0.78 + 0.22 * pow(NdV, 0.6);
  // overtone: a translucent tint that rises toward the rim
  c *= mix(vec3f(1.0), over, 0.45 * pow(1.0 - NdV, 1.3));
  // growth rings: faint circles in the nacre
  let rings = sin(No.z * 34.0 + fbm3(No * 4.0 + seed) * 6.0);
  c *= 1.0 + 0.04 * rings;

  // luster: the window reflected. Dark straight up (the eye), the lit top of the window as a soft
  // band toward the upper rim, red velvet below
  let Rv = reflect(-V, N);
  let fres = mix(0.1, 0.04, jewel) + mix(0.8, 0.5, jewel) * pow(1.0 - NdV, 4.0);
  let irid = mix(vec3f(1.0), film * 1.7, mix(0.4, 0.12, jewel));
  // coloured pearls have coloured luster: the broad reflection takes the body's hue
  let hue = body / max(max(body.r, body.g), max(body.b, 0.06));
  c += showEnv(Rv) * fres * irid * mix(vec3f(1.0), hue, mix(0.2, 0.7, jewel));
  c += specGGX(N, V, Ls, vec3f(0.1), 0.16) * F.spellCol.rgb * spI * irid * 0.5;
  // the inner light, true to the pearl's own colour: the jewels glow in their hue, pattern and all;
  // the white pearl warm, the black opal its green fire. Steady through the middle (breathing a
  // little), and gathered low in the stone, where the light from the top of the window comes out.
  let gcol = mix(glowC, hue, jewel);
  let cz = lp - vec2f(0.0, -0.45);
  let caus = exp(-dot(cz, cz) * 4.0);
  c += gcol * ((0.05 + 0.03 * throb) * pow(NdV, 1.4) + mix(0.045, 0.14, jewel) * caus);
  // orient: iridescence glowing under the surface
  c += film * over * pow(1.0 - NdV, 1.4) * mix(0.12, 0.06, jewel) * (0.7 + 0.3 * throb);
  c += film * mix(0.03, 0.012, jewel) * (0.5 + 0.5 * sin(F.time.x * 0.7 + seed * 20.0));
  // the black pearl's gold flecks catch the light
  if (ci == 5u && !wild) { c += PEARL_INK[5] * pat * (0.1 + 0.08 * sin(F.time.x * 2.0 + seed * 30.0)); }
  // a flare of inner light (melting, combos) and the insert ripple
  c += gcol * i.a.z * (0.5 + 0.5 * NdV) * 1.4;
  c += vec3f(1.0, 0.95, 0.85) * i.e.w * 0.25 * (1.0 - NdV);

  // the fire pearl: an ember at its heart and a still starburst of light round it
  if (fire) {
    let fp = lp / 0.86;
    let d = fireRays(fp);
    let ray = 1.0 - smoothstep(-aaW, aaW + 0.01, d);
    let er = length(fp);
    let ember = exp(-er * er / 0.022);
    c = mix(c, c * 0.4, 0.55 * (1.0 - smoothstep(0.1, 0.6, er)));
    c += vec3f(1.0, 0.5, 0.16) * ray * 1.7;
    c += vec3f(1.0, 0.3, 0.05) * ember * 1.6 + vec3f(1.0, 0.85, 0.6) * exp(-er * er / 0.004) * 1.2;
  }
  // one notch richer: the jewels' colour pushed away from grey
  let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3f(lum), c, 1.0 + 0.22 * jewel), vec3f(0.0));
  // the pinlights: a crisp white point each where the surface faces halfway between the light and the
  // eye, with only a narrow ring of the nacre's colour, so the points stay apart and distinct
  let px1 = 1.0 / max(pxR, 1.0);
  for (var k = 0; k < PIN_N; k++) {
    let pl = pinL[k];
    let H = normalize(pl.xyz + V);
    let d = length(N - H);
    let rad = max(PIN_SIZE[k], 1.1 * px1);
    let core = 1.0 - smoothstep(rad - px1, rad + px1, d);
    let halo = exp(-(d * d) / (rad * rad * 4.0));
    c += PIN_COL[k] * pl.w * (core * 4.0 + halo * 0.25 * irid);
  }
  if (hasFlag(flags, 2u)) { c = mix(c, glowC * 0.4, 0.5); }
  let a = edge * alpha;
  o.color = vec4f(c * a, a);
  o.depth = clamp(0.5 - (i.p.z + N.z * R) * 0.5, 0.0, 1.0);
  return o;
}
`;

const SHADOW_WGSL = COMMON + /* wgsl */ `
const SM = 2.2;
struct VOut { @builtin(position) pos: vec4f, @location(0) lp: vec2f, @location(1) @interpolate(flat) p: vec4f, @location(2) @interpolate(flat) a: vec4f, @location(3) @interpolate(flat) e: vec4f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let I = inst[ii];
  let L = normalize(F.key.xyz);
  let off = -L.xy / max(L.z, 0.2) * (I.p.z + I.p.w * 0.85);
  let c = corner(vi) * SM;
  var o: VOut;
  o.pos = clipOfBoard(I.p.xy + off + c * I.p.w);
  o.lp = c; o.p = I.p; o.a = I.a; o.e = I.e;
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  if (hasFlag(i.a.w, 1u)) {
    let cov = textureLoad(boardMat, vec2i(i.pos.xy), 0).z;
    if (cov > 0.5) { discard; }
  }
  if (hasFlag(i.a.w, 2u) || hasFlag(i.a.w, 8u)) { discard; }
  let soft = 0.55 + i.p.z / i.p.w * 1.6;
  let d = length(i.lp) / soft;
  let a = 0.72 * exp(-d * d * 1.6) * i.e.x;
  return vec4f(0.0, 0.0, 0.0, a);
}
`;

export class Pearls {
  private pipe: GPURenderPipeline;
  private shadowPipe: GPURenderPipeline;
  private buf: GPUBuffer;
  private bgl: GPUBindGroupLayout;
  private bg: GPUBindGroup | null = null;
  private matView: GPUTextureView | null = null;
  data = new Float32Array(MAX_PEARLS * INSTANCE_FLOATS);
  count = 0;

  constructor(private device: GPUDevice, frameBGL: GPUBindGroupLayout, hdr: GPUTextureFormat, depth: GPUTextureFormat) {
    this.buf = device.createBuffer({ label: 'pearl-instances', size: this.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [frameBGL, this.bgl] });
    const mod = device.createShaderModule({ label: 'pearls', code: PEARL_WGSL });
    this.pipe = device.createRenderPipeline({
      label: 'pearls', layout,
      vertex: { module: mod, entryPoint: 'vs' },
      fragment: {
        module: mod, entryPoint: 'fs',
        targets: [{ format: hdr, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }],
      },
      depthStencil: { format: depth, depthWriteEnabled: true, depthCompare: 'less-equal' },
      primitive: { topology: 'triangle-list' },
    });
    const smod = device.createShaderModule({ label: 'pearl-shadows', code: SHADOW_WGSL });
    this.shadowPipe = device.createRenderPipeline({
      label: 'pearl-shadows', layout,
      vertex: { module: smod, entryPoint: 'vs' },
      fragment: {
        module: smod, entryPoint: 'fs',
        targets: [{ format: hdr, blend: { color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }],
      },
      depthStencil: { format: depth, depthWriteEnabled: false, depthCompare: 'always' },
      primitive: { topology: 'triangle-list' },
    });
  }

  begin() { this.count = 0; }

  push(x: number, y: number, z: number, r: number, q: ArrayLike<number>, color: number, sigil: number, glow: number, flags: number,
    alpha = 1, spare = 1, seed = 0, emph = 0) {
    if (this.count >= MAX_PEARLS) return;
    const o = this.count++ * INSTANCE_FLOATS, d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = r;
    d[o + 4] = q[0]; d[o + 5] = q[1]; d[o + 6] = q[2]; d[o + 7] = q[3];
    d[o + 8] = color; d[o + 9] = sigil; d[o + 10] = glow; d[o + 11] = flags;
    d[o + 12] = alpha; d[o + 13] = spare; d[o + 14] = seed; d[o + 15] = emph;
  }

  upload(matView: GPUTextureView) {
    if (this.count) this.device.queue.writeBuffer(this.buf, 0, this.data, 0, this.count * INSTANCE_FLOATS);
    if (matView !== this.matView || !this.bg) {
      this.matView = matView;
      this.bg = this.device.createBindGroup({ layout: this.bgl, entries: [{ binding: 0, resource: { buffer: this.buf } }, { binding: 1, resource: matView }] });
    }
  }

  get buffer() { return this.buf; }

  drawShadows(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (!this.count || !this.bg) return;
    pass.setPipeline(this.shadowPipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    pass.draw(6, this.count);
  }

  draw(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (!this.count || !this.bg) return;
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.bg);
    pass.draw(6, this.count);
  }
}
