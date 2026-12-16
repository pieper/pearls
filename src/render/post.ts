// Post: HDR bloom chain (prefilter → downsample → additive upsample) and the composite
// (combo shimmer waves, ACES tonemap, warm grade, a violet danger vignette, grain, sRGB). Adapted from pinwar.

import { MAX_WAVES, WAVE_FLOATS } from './spell';

const POST_WGSL = /* wgsl */ `
struct PostU { texel: vec4f, params: vec4f, grade: vec4f, tint: vec4f };
// texel: 1/w,1/h of SOURCE, z the canvas is Display P3, w vivid (touch screens); params: x threshold, y knee, z bloom strength, w time
// grade: x exposure, y vignette, z grain, w saturation; tint: danger colour rgb, w amount
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> U: PostU;
@group(0) @binding(3) var bloomTex: texture_2d<f32>;
// combo shimmer rings in device px: n = (count, time), then per ring (centre xy, radius, width), (shift, glow, hue, -)
struct Waves { n: vec4f, r: array<vec4f, ${MAX_WAVES * 2}> };
@group(0) @binding(4) var<uniform> WV: Waves;
const TAU = 6.2831853;

struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vsFull(@builtin(vertex_index) vi: u32) -> VOut {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  var o: VOut;
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn tap5(uv: vec2f, t: vec2f) -> vec3f {
  var c = textureSample(src, samp, uv).rgb * 0.5;
  c += textureSample(src, samp, uv + vec2f(-t.x, -t.y)).rgb * 0.125;
  c += textureSample(src, samp, uv + vec2f(t.x, -t.y)).rgb * 0.125;
  c += textureSample(src, samp, uv + vec2f(-t.x, t.y)).rgb * 0.125;
  c += textureSample(src, samp, uv + vec2f(t.x, t.y)).rgb * 0.125;
  return c;
}
@fragment fn fsPrefilter(i: VOut) -> @location(0) vec4f {
  var c = min(tap5(i.uv, U.texel.xy), vec3f(48.0));
  let l = lum(c);
  let knee = U.params.x * U.params.y;
  var soft = clamp(l - U.params.x + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  let w = max(soft, l - U.params.x) / max(l, 1e-4);
  return vec4f(c * w, 1.0);
}
@fragment fn fsDown(i: VOut) -> @location(0) vec4f { return vec4f(tap5(i.uv, U.texel.xy), 1.0); }
@fragment fn fsUp(i: VOut) -> @location(0) vec4f {
  let t = U.texel.xy;
  var c = textureSample(src, samp, i.uv).rgb * 4.0;
  c += textureSample(src, samp, i.uv + vec2f(-t.x, 0.0)).rgb * 2.0;
  c += textureSample(src, samp, i.uv + vec2f(t.x, 0.0)).rgb * 2.0;
  c += textureSample(src, samp, i.uv + vec2f(0.0, -t.y)).rgb * 2.0;
  c += textureSample(src, samp, i.uv + vec2f(0.0, t.y)).rgb * 2.0;
  c += textureSample(src, samp, i.uv + vec2f(-t.x, -t.y)).rgb;
  c += textureSample(src, samp, i.uv + vec2f(t.x, -t.y)).rgb;
  c += textureSample(src, samp, i.uv + vec2f(-t.x, t.y)).rgb;
  c += textureSample(src, samp, i.uv + vec2f(t.x, t.y)).rgb;
  return vec4f(c / 16.0, 1.0);
}
fn aces(x: vec3f) -> vec3f {
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}
fn srgb(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
@fragment fn fsComposite(i: VOut) -> @location(0) vec4f {
  // shimmer waves: each ring is a travelling lens that bends the picture, with fine ripples riding on
  // it and an opal fringe (the three channels are bent by slightly different amounts)
  let dims = vec2f(textureDimensions(src));
  let px = i.uv * dims;
  var off = vec2f(0.0);
  var ring = vec3f(0.0);
  let nw = u32(WV.n.x);
  for (var k = 0u; k < nw; k++) {
    let A = WV.r[k * 2u]; let B = WV.r[k * 2u + 1u];
    let d = px - A.xy;
    let dist = max(length(d), 1e-3);
    let x = (dist - A.z) / A.w;
    if (abs(x) > 3.5) { continue; }
    let g = exp(-x * x);
    let sh = sin(dist / A.w * 9.0 - WV.n.y * 22.0 + B.z * TAU);
    off += d / dist * B.x * (-x * g * 1.65 + 0.4 * g * sh);
    ring += (0.55 + 0.45 * cos(TAU * (x * 0.3 + B.z + vec3f(0.0, 0.33, 0.67)))) * g * B.y * (0.75 + 0.25 * sh);
  }
  let o = off / dims;
  var hdr = vec3f(textureSample(src, samp, i.uv + o * 1.2).r, textureSample(src, samp, i.uv + o).g, textureSample(src, samp, i.uv + o * 0.8).b);
  hdr += ring;
  let bloom = textureSample(bloomTex, samp, i.uv + o).rgb;
  hdr += bloom * U.params.z;
  let v = i.uv - 0.5;
  let vig = dot(v, v);
  // danger: a violet bruise creeping in from the corners, pulsing
  hdr = mix(hdr, hdr * 0.6 + U.tint.rgb * 0.08, clamp(U.tint.w * smoothstep(0.08, 0.5, vig) * 1.4, 0.0, 1.0));
  var c = aces(hdr * U.grade.x);
  // a Display P3 canvas: the same colours in its coordinates, so the saturation below can carry the
  // jewels on past sRGB into the screen's wider gamut
  if (U.texel.z > 0.5) {
    c = mat3x3f(vec3f(0.8225, 0.0332, 0.0171), vec3f(0.1774, 0.9669, 0.0724), vec3f(0.0, 0.0, 0.9108)) * c;
  }
  let l = lum(c);
  c = mix(vec3f(l), c, U.grade.w);
  // warm candle-lit grade: honey highlights, plum shadows
  c += vec3f(0.012, 0.0, 0.01) * (1.0 - smoothstep(0.0, 0.3, l));
  c *= mix(vec3f(1.0), vec3f(1.04, 0.99, 0.92), smoothstep(0.35, 1.0, l));
  c *= 1.0 - U.grade.y * vig * 1.8;
  c = srgb(clamp(c, vec3f(0.0), vec3f(1.0)));
  c += (hash(i.uv * 1000.0 + U.params.w) - 0.5) * U.grade.z;
  return vec4f(c, 1.0);
}
`;

export interface PostParams {
  bloom: number; exposure: number; danger: number; time: number; waves?: Float32Array;
  /** The canvas is Display P3 (colours are converted to it). */
  p3?: boolean;
  /** Touch screens: richer colour, a lighter vignette and finer grain (phone screens, often matte and
   *  seen in a lit room, wash a dark board out). */
  vivid?: boolean;
}

interface RT { tex: GPUTexture; view: GPUTextureView }

/** The touch screens' grade (the desk keeps exposure 1, vignette 0.42, grain 0.03, saturation 1.04). */
export const VIVID = { exposure: 1.14, vignette: 0.18, grain: 0.014, saturation: 1.24 };

export class Post {
  private bgl: GPUBindGroupLayout;
  private prefilter: GPURenderPipeline;
  private down: GPURenderPipeline;
  private up: GPURenderPipeline;
  private composite: GPURenderPipeline;
  private ubos: GPUBuffer[] = [];
  private waveBuf: GPUBuffer;
  private noWaves = new Float32Array(WAVE_FLOATS);
  private sampler: GPUSampler;
  private bloom: RT[] = [];
  private dummy: RT;
  private w = 0;
  private h = 0;

  constructor(private device: GPUDevice, private hdr: GPUTextureFormat, swapFormat: GPUTextureFormat, private levels: number) {
    const d = device;
    this.bgl = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    this.waveBuf = d.createBuffer({ label: 'waves', size: WAVE_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const mod = d.createShaderModule({ label: 'post', code: POST_WGSL });
    const layout = d.createPipelineLayout({ bindGroupLayouts: [this.bgl] });
    const mk = (entry: string, format: GPUTextureFormat, additive = false) => d.createRenderPipeline({
      label: entry, layout,
      vertex: { module: mod, entryPoint: 'vsFull' },
      fragment: {
        module: mod, entryPoint: entry,
        targets: [{ format, ...(additive ? { blend: { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } } } : {}) }],
      },
      primitive: { topology: 'triangle-list' },
    });
    this.prefilter = mk('fsPrefilter', hdr);
    this.down = mk('fsDown', hdr);
    this.up = mk('fsUp', hdr, true);
    this.composite = mk('fsComposite', swapFormat);
    for (let i = 0; i < 20; i++) this.ubos.push(d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    this.sampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    const t = d.createTexture({ size: [1, 1], format: hdr, usage: GPUTextureUsage.TEXTURE_BINDING });
    this.dummy = { tex: t, view: t.createView() };
  }

  private ensure(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    for (const b of this.bloom) b.tex.destroy();
    this.bloom = [];
    let bw = w >> 1, bh = h >> 1;
    for (let i = 0; i < this.levels; i++) {
      const tex = this.device.createTexture({ size: [Math.max(1, bw), Math.max(1, bh)], format: this.hdr, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      this.bloom.push({ tex, view: tex.createView() });
      bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
    }
  }

  run(enc: GPUCommandEncoder, hdrView: GPUTextureView, w: number, h: number, swap: GPUTextureView, P: PostParams, after?: (pass: GPURenderPassEncoder) => void) {
    this.ensure(w, h);
    const d = this.device;
    d.queue.writeBuffer(this.waveBuf, 0, P.waves ?? this.noWaves);
    let k = 0;
    const pass = (pipe: GPURenderPipeline, src: GPUTextureView, sw: number, sh: number, dst: GPUTextureView, load: boolean, bloomView?: GPUTextureView, cb?: (p: GPURenderPassEncoder) => void) => {
      const ubo = this.ubos[k++];
      d.queue.writeBuffer(ubo, 0, new Float32Array([
        1 / sw, 1 / sh, P.p3 ? 1 : 0, P.vivid ? 1 : 0,
        1.0, 0.65, P.bloom, P.time % 100,
        P.exposure * (P.vivid ? VIVID.exposure : 1), P.vivid ? VIVID.vignette : 0.42, P.vivid ? VIVID.grain : 0.03, P.vivid ? VIVID.saturation : 1.04,
        0.55, 0.12, 1.0, P.danger,
      ]));
      const bg = d.createBindGroup({
        layout: this.bgl,
        entries: [{ binding: 0, resource: src }, { binding: 1, resource: this.sampler }, { binding: 2, resource: { buffer: ubo } }, { binding: 3, resource: bloomView ?? this.dummy.view }, { binding: 4, resource: { buffer: this.waveBuf } }],
      });
      const p = enc.beginRenderPass({ colorAttachments: [{ view: dst, loadOp: load ? 'load' : 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
      p.setPipeline(pipe);
      p.setBindGroup(0, bg);
      p.draw(3);
      cb?.(p);
      p.end();
    };
    pass(this.prefilter, hdrView, w, h, this.bloom[0].view, false);
    for (let i = 0; i + 1 < this.bloom.length; i++) {
      const s = this.bloom[i].tex;
      pass(this.down, this.bloom[i].view, s.width, s.height, this.bloom[i + 1].view, false);
    }
    for (let i = this.bloom.length - 1; i > 0; i--) {
      const s = this.bloom[i].tex;
      pass(this.up, this.bloom[i].view, s.width, s.height, this.bloom[i - 1].view, true);
    }
    pass(this.composite, hdrView, w, h, swap, false, this.bloom[0].view, after);
  }
}
