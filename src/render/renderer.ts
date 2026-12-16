// Frame orchestration: uniforms, instance lists from the simulation, and the passes
//   board lighting → pearl shadows → vortices → melt puddles → combo eddies → pearls → ribbon, motes,
//   combo worms → shells, clasp, guide, bursts → melt mist → bloom/composite (+ combo shimmer waves).

import type { Gpu } from '../gpu/device';
import { PEARL_R } from '../sim/path';
import type { Sim } from '../sim/sim';
import type { Special } from '../sim/levels';
import { Board } from './board';
import { Fixtures, FX } from './fixtures';
import { NEXT_AT, NEXT_R, computeLayout, type Box, type Insets, type Layout } from './layout';
import type { Field } from '../sim/tracks';
import { MagicFx } from './magic';
import { Melt } from './melt';
import { FLAG_AMMO, FLAG_CLIP, FLAG_GHOST, FLAG_PREVIEW, FLAG_WILD, Pearls, SIGIL_FIRE } from './pearls';
import { Post } from './post';
import { ComboFx } from './spell';
import { FRAME_FLOATS, FX_LEVEL } from './wgsl';

const HDR: GPUTextureFormat = 'rgba16float';
const DEPTH: GPUTextureFormat = 'depth24plus';

export interface Burst { x: number; y: number; t0: number; dur: number; size: number; color: [number, number, number]; strength: number }
/** A ripple of light running out both ways along a strand from an inserted pearl. */
export interface Ripple { strand: number; id: number; t0: number }

/** Transient visual state the game keeps alongside the simulation. */
/** The pinlights: x (times the field's half-width), height above the field's top edge, height above
 *  the board, brightness. Spread wide so each leaves its own distinct point on a pearl. */
const PINS: [number, number, number, number][] = [
  [-3.4, 2.1, 0.95, 0.85],
  [-1.4, 1.8, 1.25, 0.95],
  [0.02, 1.45, 1.4, 1.0],
  [1.42, 1.85, 1.2, 0.9],
  [3.4, 2.05, 0.95, 0.8],
];

export interface View {
  t: number;
  throb: number;
  intro: number;
  bursts: Burst[];
  ripples: Ripple[];
  /** color: what the shot would set (a rainbow pearl shows the colour it would take); wild: still a rainbow (no hit). */
  guide: { x0: number; y0: number; x1: number; y1: number; strength: number; color: number; wild: boolean; ghost?: { x: number; y: number }; tip?: { x: number; y: number; r: number } } | null;
  ammoSpin: number;
  comboFlash: number;
}

export class Renderer {
  readonly device: GPUDevice;
  layout!: Layout;
  private frameBuf: GPUBuffer;
  private frameBGL: GPUBindGroupLayout;
  private frameBG: GPUBindGroup;
  private frame = new Float32Array(FRAME_FLOATS);
  board: Board;
  pearls: Pearls;
  fixtures: Fixtures;
  melt: Melt;
  magic: MagicFx;
  spells: ComboFx;
  post: Post;
  private hdr: GPUTexture | null = null;
  private depth: GPUTexture | null = null;
  private trackPaths: unknown = null;
  private layoutKey = '';
  private lastT = 0;
  /** 0..1, swells when it is the player's turn. */
  private ready = 0;
  gpuMs = 0;

  constructor(private gpu: Gpu) {
    const d = (this.device = gpu.device);
    this.frameBuf = d.createBuffer({ label: 'frame', size: FRAME_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.frameBGL = d.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } }],
    });
    this.frameBG = d.createBindGroup({ layout: this.frameBGL, entries: [{ binding: 0, resource: { buffer: this.frameBuf } }] });
    const mobile = gpu.tier !== 'high';
    this.board = new Board(d, this.frameBGL, HDR, DEPTH, mobile);
    this.pearls = new Pearls(d, this.frameBGL, HDR, DEPTH);
    this.fixtures = new Fixtures(d, this.frameBGL, HDR, DEPTH);
    this.melt = new Melt(d, this.frameBGL, HDR, DEPTH);
    this.magic = new MagicFx(d, this.frameBGL, HDR, DEPTH, mobile);
    this.spells = new ComboFx(d, this.frameBGL, HDR, DEPTH, mobile);
    this.post = new Post(d, HDR, gpu.format, mobile ? 5 : 6);
  }

  updateLayout(safe: Insets, compact = false, field?: Field, box?: Box) {
    const L = computeLayout(this.gpu.width, this.gpu.height, this.gpu.dpr, safe, compact, field, box);
    const key = `${L.W}x${L.H}@${L.cx},${L.cy},${L.k.toFixed(3)},${compact},${L.field.hx}`;
    if (key !== this.layoutKey) { this.layoutKey = key; this.board.dirty = true; }
    this.layout = L;
    return L;
  }

  private ensureTargets() {
    const { width: W, height: H } = this.gpu;
    if (this.hdr && this.hdr.width === W && this.hdr.height === H) return;
    this.hdr?.destroy();
    this.depth?.destroy();
    this.hdr = this.device.createTexture({ label: 'hdr', size: [W, H], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.depth = this.device.createTexture({ label: 'depth', size: [W, H], format: DEPTH, usage: GPUTextureUsage.RENDER_ATTACHMENT });
  }

  private writeFrame(sim: Sim, v: View) {
    const L = this.layout, f = this.frame, t = v.t;
    f.set(L.b2c, 0);
    f.set([L.W, L.H, 1 / L.W, 1 / L.H], 4);
    f.set([L.cx, L.cy, L.k, PEARL_R], 8);
    f.set([t, v.throb, sim.danger(), v.intro], 12);
    // the show window: a row of pinlights along the top of the field, high up, the middle one brightest.
    // Nothing sways: a highlight moves only when its pearl does. The key (shadows, gilt, the melt) leans
    // from the middle of the row; the fill is a faint bounce from the bottom of the window.
    const fx0 = L.field.hx, top = L.field.hy;
    for (let k = 0; k < PINS.length; k++) {
      const [x, dy, z, w] = PINS[k];
      f.set([x * fx0, top + dy, z, w], 48 + k * 4);
    }
    f.set([0.08 / (top * top), 0, 0, 0], 68);
    const kx = -0.12, ky = top + 0.55, kz = 1.45, kn = Math.hypot(kx, ky, kz);
    f.set([kx / kn, ky / kn, kz / kn, 2.4], 16);
    f.set([1.0, 0.95, 0.88, 1], 20);
    const fn = Math.hypot(0.3, 0.75, 0.6);
    f.set([0.3 / fn, -0.75 / fn, 0.6 / fn, 0.22], 24);
    f.set([0.85, 0.75, 0.8, 1], 28);
    // the spell light circles the board, breathing
    const sa = t * 0.31;
    f.set([0.72 * Math.cos(sa), 0.72 * Math.sin(sa), 0.3, 0.5 + 0.45 * v.throb], 32);
    f.set([0.85, 0.5, 1.0, 1], 36);
    f.set([0, 0, 0, sim.sealed ? 1 : 0], 40);
    f.set([Math.min(1, sim.gauge / sim.level.quota), v.comboFlash, sim.aim, sim.canFire() ? 1 : 0], 44);
    this.device.queue.writeBuffer(this.frameBuf, 0, f);

    // board glows: each goal's violet maw (steadily stronger with that strand's danger, never pulsing), and the clasp
    const g = new Float32Array(6 * 8 + 4);
    let n = 0;
    for (const st of sim.strands) {
      if (n >= 5) break;
      const p = st.path;
      const lead = st.pearls[st.pearls.length - 1];
      const dz = lead ? Math.max(0, (lead.s / p.length - 0.6) / 0.4) : 0;
      g.set([p.x[p.n - 1], p.y[p.n - 1], 0.1, 0.18, 0.55, 0.2, 1.0, 0.08 + 0.5 * dz * dz], n * 8);
      n++;
    }
    // the clasp's light takes the colour of the pearl it holds, faintly
    const ac = AMMO_LIGHT[sim.ammo[0] % 6];
    g.set([0, 0, 0.12, 0.22, ac[0], ac[1], ac[2], (0.025 + 0.015 * v.throb) * this.ready], n * 8);
    n++;
    new Uint32Array(g.buffer, 6 * 32, 4).set([n, 0, 0, 0]);
    this.device.queue.writeBuffer(this.board.glowU, 0, g);
  }

  private buildInstances(sim: Sim, v: View) {
    const P = this.pearls;
    P.begin();
    const R = PEARL_R;
    // a special pearl in the clasp, the next slot or flying: a rainbow's stripes, a fire pearl's ember
    const wildF = (k: Special | null) => (k === 'wild' ? FLAG_WILD : 0);
    const sig = (k: Special | null) => (k === 'fire' ? SIGIL_FIRE : 0);
    for (const st of sim.strands) {
      const path = st.path, Lp = path.length, ps = st.pearls;
      // ripples: a pulse of light travelling out from the inserted pearl, a pearl every 1/22 s
      const waves: Array<[number, number]> = [];
      for (const r of v.ripples) {
        if (r.strand !== st.idx) continue;
        const at = ps.findIndex((p) => p.id === r.id);
        if (at >= 0) waves.push([at, v.t - r.t0]);
      }
      for (let k = 0; k < ps.length; k++) {
        const p = ps[k];
        let rip = 0;
        for (const [at, age] of waves) {
          const dk = Math.abs(k - at) - age * 22;
          rip += Math.exp(-dk * dk / 1.5) * Math.exp(-age * 2.2);
        }
        const toGoal = Math.max(0, Math.min(1, (Lp - p.s) / (1.4 * R)));
        const rad = R * (0.35 + 0.65 * toGoal);
        const flags = path.cover(p.s) > 0 ? FLAG_CLIP : 0;
        P.push(p.x, p.y, p.z, rad, p.q, p.color, p.fire ? SIGIL_FIRE : 0,
          (p.glow * 0.6 + rip * 0.35) * FX_LEVEL, flags, toGoal, 1, (p.id * 0.618) % 1, Math.min(1, rip));
      }
    }
    // pearls of a cleared run: a flare of inner light, then they slump and sink into the puddle
    for (const { p, k } of this.melt.spheres(v.t)) {
      const flare = smooth(0, 0.16, k), slump = smooth(0.14, 0.48, k);
      P.push(p.x, p.y, p.z * (1 - slump) - R * 0.5 * slump, R * (1 + 0.04 * flare - 0.5 * slump), p.q, p.color,
        p.fire ? SIGIL_FIRE : 0, 0.1 + 1.3 * FX_LEVEL * flare * (1 - 0.5 * slump), FLAG_CLIP, 1 - smooth(0.24, 0.48, k), 1, 0.3, flare);
    }
    for (const sh of sim.shots) P.push(sh.x, sh.y, R * 0.35, R, sh.q, sh.color, sig(sh.special), 0.35, wildF(sh.special), 1, 1, (sh.id * 0.618) % 1, 0.5);
    // the pearl in the clasp, and the next one riding behind it
    const a = sim.aim;
    const spin = v.ammoSpin;
    const qa = [Math.sin(spin) * 0.6, Math.cos(spin * 0.7) * 0.3, Math.sin(spin * 0.5) * 0.4, Math.cos(spin)];
    const ql = Math.hypot(...qa);
    const ready = this.ready;
    const [k0, k1] = sim.ammoKind;
    P.push(0, 0, R * 0.3, R * 0.98 * (0.6 + 0.4 * ready), qa.map((x) => x / ql), sim.ammo[0], sig(k0), 0.02 * v.throb, FLAG_AMMO | wildF(k0), 1, 1, 0.37, 0);
    // (half again as big as it was, and set just outside the gauge ring)
    P.push(-Math.cos(a) * NEXT_AT, -Math.sin(a) * NEXT_AT, R * 0.2, NEXT_R, [0, 0, 0, 1], sim.ammo[1], sig(k1), 0.05, wildF(k1), 1, 1, 0.71, 0);
    // where the aim line meets the strand: a small copy of the pearl in the clasp, turned the same way
    // (a rainbow pearl's preview already wears the colour it would take)
    if (v.guide?.tip) P.push(v.guide.tip.x, v.guide.tip.y, R * 0.3, v.guide.tip.r, qa.map((x) => x / ql), v.guide.color, sig(k0), 0.03, FLAG_PREVIEW, 1, 1, 0.37, 0);
    if (v.guide?.ghost) P.push(v.guide.ghost.x, v.guide.ghost.y, R * 0.2, R * 0.9, [0, 0, 0, 1], v.guide.color, 0, 0.4, FLAG_GHOST, 0.45, 1, 0.5, 0);

    const X = this.fixtures;
    X.begin();
    for (const st of sim.strands) {
      const p = st.path;
      const lead = st.pearls[st.pearls.length - 1];
      const dz = lead ? Math.max(0, (lead.s / p.length - 0.65) / 0.35) : 0;
      X.push(FX.vortex, p.x[p.n - 1], p.y[p.n - 1], R * 2.4, [dz, 0, 0, 0]);
    }
    X.markUnder();
    for (const st of sim.strands) {
      const p = st.path;
      const [tx, ty] = p.tan(0);
      X.push(FX.shell, p.x[0] - tx * R * 0.3, p.y[0] - ty * R * 0.3, R * 1.9, [Math.atan2(ty, tx), 0, 0, 0]);
    }
    for (const sh of sim.shots) {
      const l = Math.hypot(sh.dx, sh.dy) || 1, dx = sh.dx / l, dy = sh.dy / l;
      const len = Math.min(sh.dist, R * 8);
      if (len < R) continue;
      X.push(FX.trail, sh.x - dx * len, sh.y - dy * len, R * 0.55, [sh.x - dx * R * 0.4, sh.y - dy * R * 0.4, 1, 0], [sh.special === 'wild' ? 0 : sh.color, 0, 0, 0]);
    }
    X.push(FX.clasp, 0, 0, R * 2.9, [sim.aim, Math.min(1, sim.gauge / sim.level.quota), sim.sealed ? 1 : 0, ready]);
    if (v.guide) X.push(FX.guide, v.guide.x0, v.guide.y0, R * 0.7, [v.guide.x1, v.guide.y1, 0, v.guide.strength], [v.guide.wild ? 0 : v.guide.color, 0, 0, 0]);
    for (const b of v.bursts) {
      const k = (v.t - b.t0) / b.dur;
      if (k < 0 || k > 1) continue;
      X.push(FX.burst, b.x, b.y, b.size, [k, b.strength, 0, 0], [...b.color, 0]);
    }
    if (sim.phase === 'won' && sim.sweep < 1) {
      for (const st of sim.strands) {
        const s = st.maxLead + (st.path.length - st.maxLead) * sim.sweep;
        const [x, y] = st.path.pos(s);
        X.push(FX.comet, x, y, R * 1.8, [0, 0.8, 0, 0], [1.0, 0.8, 0.45, 0]);
      }
    }
  }

  render(sim: Sim, v: View, capture?: () => void) {
    const d = this.device;
    this.ensureTargets();
    if (sim.paths !== this.trackPaths) {
      this.trackPaths = sim.paths;
      this.board.setTrack(sim.paths, sim.field, this.layout?.compact);
      this.magic.setTrack(sim.paths);
      this.melt.clear();
      this.spells.setField(sim.field);
    }
    const dt = Math.max(0, Math.min(0.1, v.t - this.lastT));
    this.lastT = v.t;
    this.ready += ((sim.canFire() ? 1 : 0) - this.ready) * Math.min(1, dt * 7);
    this.writeFrame(sim, v);
    this.buildInstances(sim, v);
    const enc = d.createCommandEncoder({ label: 'frame' });
    if (this.board.dirty) this.board.bake(enc, this.frameBG, this.layout);
    const mat = this.board.matView();
    if (!mat) return;
    this.pearls.upload(mat);
    this.fixtures.upload();
    this.melt.update(v.t, mat);
    this.magic.update(sim, dt, mat);
    this.spells.update(v.t, mat);
    this.spells.compute(enc, v.t, dt);

    const pass = enc.beginRenderPass({
      label: 'scene',
      colorAttachments: [{ view: this.hdr!.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      depthStencilAttachment: { view: this.depth!.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
    });
    this.board.draw(pass, this.frameBG);
    this.pearls.drawShadows(pass, this.frameBG);
    this.fixtures.drawUnder(pass, this.frameBG);
    this.melt.drawPuddles(pass, this.frameBG);
    this.spells.drawUnder(pass, this.frameBG);
    this.pearls.draw(pass, this.frameBG);
    this.magic.draw(pass, this.frameBG);
    this.spells.drawOver(pass, this.frameBG);
    this.fixtures.drawOver(pass, this.frameBG);
    this.melt.drawMist(pass, this.frameBG);
    pass.end();

    const swap = this.gpu.context.getCurrentTexture().createView();
    this.post.run(enc, this.hdr!.createView(), this.gpu.width, this.gpu.height, swap, {
      bloom: 0.6 * (0.5 + 0.5 * FX_LEVEL), exposure: 1.0, danger: Math.max(0, (sim.danger() - 0.7) / 0.3), time: v.t,
      waves: this.spells.waves(v.t, this.layout),
      p3: this.gpu.p3, vivid: this.layout.compact,
    });
    d.queue.submit([enc.finish()]);
    capture?.();
  }
}

function smooth(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const AMMO_LIGHT: Array<[number, number, number]> = [[1, 0.95, 0.88], [1, 0.62, 0.15], [0.2, 1, 0.4], [0.25, 0.45, 1], [0.72, 0.3, 1], [0.5, 1, 0.8]];
