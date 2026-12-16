// The game shell: fixed-step simulation, rendering, input, HUD, events → effects, saved progress.

import { resizeGpu, type Gpu } from './gpu/device';
import { Input } from './input';
import { Renderer, type View } from './render/renderer';
import { LEVELS, SPECIAL_INFO, type Special } from './sim/levels';
import { PEARL_D } from './sim/path';

/** The preview pearl at the end of the aim line: a small copy of the one in the clasp. */
const TIP_R = PEARL_D / 2 * 0.6;
import { CLASP_R, DT, Sim, type SimEvent } from './sim/sim';
import { MELT_DUR } from './render/melt';
import { spellLevel } from './render/spell';
import { Hud, roman, type Settings } from './ui/hud';
import type { CaptureResult, DebugHooks } from './debug/api';
import { choose } from './sim/bot';
import { mulberry32 } from './sim/rng';
import { touchField } from './render/layout';
import { SQUARE, type Field } from './sim/tracks';
import { GRADE_NAMES, Records, fmt, type RecordEvent } from './records';
import { JEWELS } from './ui/gems';
import { ordinal } from './ui/hud';
import { Chimes, type ChimeKind } from './audio/chime';

const PALETTE_CSS = ['#fff4e6', '#ffa41f', '#3fe070', '#6a8cff', '#c27aff', '#7ff0c8'];
const PEARL_RGB: Array<[number, number, number]> = [[1, 0.95, 0.88], [1, 0.62, 0.2], [0.3, 0.9, 0.45], [0.42, 0.55, 1], [0.76, 0.48, 1], [0.5, 0.95, 0.8]];

const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/** Touch screens get the compact layout: a field shaped to the screen, larger text, an aim dial.
 *  ?layout=touch or ?layout=desk overrides the guess. */
function isCompact(): boolean {
  const q = new URLSearchParams(location.search).get('layout');
  if (q === 'touch') return true;
  if (q === 'desk') return false;
  return matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
}

const sameField = (a: Field, b: Field) => a.hx === b.hx && a.hy === b.hy;

/** The records' own slot in localStorage, as raw JSON. */
const recordsKV = {
  get() { try { const v = localStorage.getItem('pearls.records'); return v ? JSON.parse(v) : undefined; } catch { return undefined; } },
  set(v: unknown) { try { localStorage.setItem('pearls.records', JSON.stringify(v)); } catch {} },
};

function safeInsets() {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(el);
  const cs = getComputedStyle(el);
  const r = { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 };
  el.remove();
  return r;
}

export class Game {
  sim: Sim;
  renderer: Renderer;
  input: Input;
  hud: Hud;
  view: View = { t: 0, throb: 0, intro: 0, bursts: [], ripples: [], guide: null, ammoSpin: 0, comboFlash: 0 };
  paused = true;
  keepAliveHidden = false;
  /** Debug: a greedy bot plays (and clicks through the cards). */
  autoplay = false;
  private botRng = mulberry32(99);
  settings: Settings;
  progress: { unlocked: number; best: number };
  onEvent: ((e: SimEvent) => void) | null = null;
  onGesture: (() => void) | null = null;
  private acc = 0;
  private last = 0;
  private fps = 60;
  private cpuMs = 0;
  private ticks = 0;
  private insets = safeInsets();
  readonly compact = isCompact();
  /** The Hall of Pearls, level bests and the jewel box. */
  readonly records: Records;
  readonly chimes = new Chimes();
  private lastScore = -1;
  private lastLevelScore = -1;
  private captures: Array<{ scale: number; resolve: (r: CaptureResult) => void }> = [];
  private pendingModal: { at: number; fn: () => void } | null = null;
  /** Debug: view time at which everything stops (a still frame for screenshots). */
  freezeAt: number | null = null;
  /** Debug: freeze `sec` seconds after the clear that reaches combo stage `combo`. */
  private freezeAfterClear: { sec: number; combo: number } | null = null;
  /** Special pearls already explained in this game (each is explained the first time it comes). */
  private explained = new Set<Special>();

  constructor(private gpu: Gpu, hudRoot: HTMLElement, seed: number) {
    this.settings = store.get<Settings>('pearls.settings', { guide: 'subtle', sound: true });
    this.progress = store.get('pearls.progress', { unlocked: 1, best: 0 });
    this.records = new Records(recordsKV, this.progress.best);
    this.chimes.enabled = this.settings.sound;
    resizeGpu(gpu);
    this.sim = new Sim({ seed, field: this.compact ? touchField(gpu.width, gpu.height, gpu.dpr, this.insets) : undefined });
    this.renderer = new Renderer(gpu);
    this.hud = new Hud(hudRoot, {
      start: (lv) => this.begin(lv),
      abandon: () => this.records.endRun(),
      resume: () => { this.paused = false; },
      retry: () => {
        if (this.sim.phase === 'lost') this.sim.retry();
        else { this.sim.score -= this.sim.levelScore; this.sim.startLevel(this.sim.levelIdx); }
        this.paused = false;
      },
      next: () => { this.sim.nextLevel(); this.paused = false; },
      newGame: () => this.begin(0),
      settings: (s) => { this.settings = s; this.chimes.enabled = s.sound; store.set('pearls.settings', s); },
    }, this.settings, () => Math.min(LEVELS.length, this.progress.unlocked));
    this.hud.records = this.records;
    this.input = new Input(gpu.canvas, () => this.renderer.layout, {
      aim: (a) => this.sim.setAim(a),
      getAim: () => this.sim.aim,
      fire: () => { if (!this.paused && !this.hud.modalOpen) this.sim.fire(); },
      pause: () => { if (this.hud.modalOpen) return; this.paused = true; this.hud.showPause(); },
      gesture: () => this.onGesture?.(),
    });
    this.layout();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.keepAliveHidden && !this.paused && !this.hud.modalOpen) { this.paused = true; this.hud.showPause(); }
    });
  }

  /** A new game from this level: a new run in the records. */
  begin(level: number) {
    this.hud.close();
    this.records.startRun(level);
    this.explained.clear();
    this.sim.newGame(level);
    this.lastScore = this.lastLevelScore = -1;
    this.paused = false;
  }

  /** Moments the records made: a chime, and a jewel or a word beside the score. The best of them sounds. */
  private onRecords(ev: RecordEvent[]) {
    if (!ev.length) return;
    const order: ChimeKind[] = ['hidden', 'best', 'cut', 'levelPassed', 'rank'];
    let chime: ChimeKind | null = null;
    const want = (k: ChimeKind) => { if (chime === null || order.indexOf(k) < order.indexOf(chime)) chime = k; };
    for (const e of ev) {
      if (e.type === 'best') {
        want('best');
        this.hud.reveal('diamond', 0, 'A new personal best', `past ${fmt(e.previous)} · the further you go, the finer its cut`);
      } else if (e.type === 'cut') {
        want('cut');
        this.hud.reveal('diamond', e.grade, `Now a ${GRADE_NAMES[e.grade]} diamond`, `${Math.round(e.margin * 100)}% past your old best`);
      } else if (e.type === 'rank') {
        want('rank');
        this.hud.notice(`${ordinal(e.rank)} in the hall`);
      } else if (e.type === 'levelPassed') {
        want('levelPassed');
      } else if (e.type === 'jewel') {
        want('hidden');
        this.hud.reveal(e.jewel.kind, e.jewel.grade, JEWELS[e.jewel.kind].name, `a hidden treasure · ${e.jewel.note}`);
      }
    }
    if (chime) this.chimes.play(chime);
  }

  private layout() {
    resizeGpu(this.gpu);
    const sim = this.sim;
    if (this.compact) {
      // the field follows the screen's shape; a new one waits for the next level, unless this one has not begun
      const want = touchField(this.gpu.width, this.gpu.height, this.gpu.dpr, this.insets);
      if (!sameField(want, sim.nextField ?? sim.field)) {
        sim.nextField = sameField(want, sim.field) ? null : want;
        if (sim.nextField && sim.turns === 0 && sim.shots.length === 0 && sim.levelScore === 0 && sim.phase !== 'won' && sim.phase !== 'lost') {
          sim.startLevel(sim.levelIdx);
        }
      }
    } else if (sim.field !== SQUARE) sim.nextField = SQUARE;
    const L = this.renderer.updateLayout(this.insets, this.compact, sim.field);
    this.hud.place(L);
  }

  start() {
    this.hud.showTitle(this.progress.best);
    const loop = (now: number) => {
      this.frame(now);
      if (document.hidden && this.keepAliveHidden) setTimeout(() => loop(performance.now()), 16);
      else requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private frame(now: number) {
    const t0 = performance.now();
    let dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    const rect = this.gpu.canvas.getBoundingClientRect();
    if (Math.round(rect.width * this.gpu.dpr) !== this.gpu.width || Math.round(rect.height * this.gpu.dpr) !== this.gpu.height) {
      this.insets = safeInsets();
      this.layout();
    } else if (this.renderer.layout.field !== this.sim.field) this.layout();
    const sim = this.sim;
    const frozen = this.freezeAt !== null && this.view.t >= this.freezeAt;
    if (frozen) dt = 0;
    if (this.autoplay) this.autoStep();
    const turn = this.input.keyTurn();
    if (turn) sim.setAim(sim.aim + turn * dt);
    if (!this.paused && !this.hud.modalOpen && !frozen) {
      this.acc += dt;
      while (this.acc >= DT) { sim.step(); this.ticks++; this.acc -= DT; }
    }
    for (const e of sim.events.splice(0)) this.handle(e);
    if (this.pendingModal && this.view.t >= this.pendingModal.at) { const f = this.pendingModal.fn; this.pendingModal = null; f(); }

    const v = this.view;
    v.t += dt;
    v.throb = 0.5 + 0.5 * Math.sin(v.t * Math.PI * 2 * 0.42);
    v.intro = sim.phase === 'intro' ? sim.phaseT / 1.4 : 1;
    v.ammoSpin += dt * 0.6;
    v.comboFlash = Math.max(0, v.comboFlash - dt * 1.5);
    v.bursts = v.bursts.filter((b) => v.t - b.t0 < b.dur);
    v.ripples = v.ripples.filter((r) => v.t - r.t0 < 1.6);
    v.guide = this.guide();
    this.renderer.render(sim, v, () => this.onSubmitted());
    this.hud.update(sim);
    this.hud.dial(this.input.dialing, sim.aim);
    if (sim.score !== this.lastScore || sim.levelScore !== this.lastLevelScore) {
      this.lastScore = sim.score;
      this.lastLevelScore = sim.levelScore;
      this.onRecords(this.records.score(sim.score, sim.levelIdx, sim.levelScore));
    }
    this.hud.progress(sim);
    this.cpuMs += (performance.now() - t0 - this.cpuMs) * 0.05;
  }

  private autoStep() {
    const sim = this.sim;
    if (this.hud.modalOpen && !this.pendingModal) {
      this.hud.close();
      if (sim.phase === 'won') sim.nextLevel();
      else if (sim.phase === 'lost') sim.retry();
      else if (sim.phase === 'over') sim.newGame(0);
      else if (this.paused) sim.newGame(sim.levelIdx);
      this.paused = false;
      return;
    }
    if (!sim.canFire()) return;
    const c = choose(sim, this.botRng, 90);
    sim.setAim(c.angle);
    sim.fire();
  }

  private guide(): View['guide'] {
    const sim = this.sim;
    if (sim.phase !== 'play' || this.paused) return null;
    const mode = this.settings.guide;
    if (mode === 'off') return null;
    const touch = this.input.pointerType !== 'mouse';
    if (touch && !this.input.aiming) return null;
    const hit = sim.probe(sim.aim);
    // a rainbow pearl shows the colour it would take
    const wild = sim.ammoKind[0] === 'wild';
    let color = sim.ammo[0];
    if (hit && wild) color = sim.strands[hit.strand].pearls[hit.index].color;
    const dx = Math.cos(sim.aim), dy = Math.sin(sim.aim);
    const x0 = dx * CLASP_R * 1.15, y0 = dy * CLASP_R * 1.15;
    let far = hit ? hit.dist : 1.5;
    let tip: { x: number; y: number; r: number } | undefined;
    if (hit) {
      // the preview: a small pearl where one flying this line would first touch the pearl it hits
      const p = sim.strands[hit.strand].pearls[hit.index];
      const along = p.x * dx + p.y * dy;
      const off2 = p.x * p.x + p.y * p.y - along * along;
      const touch = PEARL_D / 2 + TIP_R, full = PEARL_D * 0.98;
      far = off2 < touch * touch ? along - Math.sqrt(touch * touch - off2)
        : off2 < full * full ? along - Math.sqrt(full * full - off2) : hit.dist;
      tip = { x: dx * far, y: dy * far, r: TIP_R };
    }
    const strength = mode === 'full' ? 1 : 0.7;
    const g: NonNullable<View['guide']> = { x0, y0, x1: dx * far, y1: dy * far, strength, tip, color, wild: wild && !hit };
    if (hit && (mode === 'full')) {
      const st = sim.strands[hit.strand];
      const p = st.pearls[hit.index];
      const [tx, ty] = st.path.tan(p.s);
      const sgn = hit.ahead ? 1 : -1;
      g.ghost = { x: p.x + tx * PEARL_D * sgn * 0.75, y: p.y + ty * PEARL_D * sgn * 0.75 };
    }
    return g;
  }

  private burst(x: number, y: number, size: number, color: [number, number, number], strength = 1, dur = 0.6) {
    this.view.bursts.push({ x, y, size, color, strength, dur, t0: this.view.t });
  }

  private handle(e: SimEvent) {
    const L = this.renderer.layout, sim = this.sim;
    this.onEvent?.(e);
    switch (e.type) {
      case 'levelStart':
        this.records.startLevel(e.level);
        this.hud.announce(LEVELS[e.level].name, `Level ${roman(e.level + 1)}`);
        this.renderer.melt.clear();
        this.view.ripples = [];
        break;
      case 'insert':
        this.burst(e.x, e.y, PEARL_D * 1.1, [1, 0.95, 0.85], 0.3, 0.3);
        this.view.ripples.push({ strand: e.strand, id: e.id, t0: this.view.t });
        break;
      case 'clear': {
        this.renderer.melt.add(e.pearls, this.view.t, 1 + 0.15 * Math.min(spellLevel(e.combo), 4));
        // a chain reaction calls up the spell: eddies, writhing worms and shimmer waves, more with each stage
        if (e.cause === 'combo') this.renderer.spells.add(e.pearls, e.combo, this.view.t);
        const fz = this.freezeAfterClear;
        if (fz && e.combo >= fz.combo) { this.freezeAt = this.view.t + fz.sec; this.freezeAfterClear = null; }
        // each stage of a chain floats up its multiplier, larger with every stage
        if (e.combo > 1) {
          this.hud.multiplier(L, e.x, e.y, e.combo, e.score);
          this.view.comboFlash = 1;
          this.hud.bonus(e.score, e.combo);
        } else this.hud.float(L, e.x, e.y, `+${e.score}`, PALETTE_CSS[e.pearls[0]?.color ?? 0]);
        this.onRecords(this.records.chain(e.combo, sim.levelIdx));
        break;
      }
      case 'gap':
        this.hud.float(L, e.x, e.y + 0.08, `${e.count > 1 ? `Double ` : ''}gap +${e.score}`, '#e8c170');
        break;
      case 'chain':
        this.hud.chain(L, e.x, e.y, e.stages, e.bonus);
        this.hud.bonus(e.bonus, e.stages);
        break;
      case 'special':
        // the first time each kind comes in a game, say what it does
        if (!this.explained.has(e.kind)) {
          this.explained.add(e.kind);
          const info = SPECIAL_INFO[e.kind];
          this.hud.announce(info.name, info.gloss);
        }
        break;
      case 'wild':
        this.burst(e.x, e.y, PEARL_D * 1.6, PEARL_RGB[e.color], 0.45, 0.7);
        break;
      case 'burst':
        // a warm, soft ring: the fire pearl's burst (no flash)
        this.burst(e.x, e.y, PEARL_D * 2.6, [1, 0.55, 0.25], 0.7, 0.9);
        break;
      case 'seal':
        this.hud.announce('Sealed', 'the source is closed — clear the strand');
        for (const st of sim.strands) this.burst(st.path.x[0], st.path.y[0], PEARL_D * 3, [1, 0.8, 0.4], 0.7, 1.5);
        break;
      case 'drain':
        this.hud.announce('The Abyss', 'the strand is lost');
        break;
      case 'won':
        this.progress.unlocked = Math.max(this.progress.unlocked, Math.min(LEVELS.length, sim.levelIdx + 2));
        this.progress.best = Math.max(this.progress.best, sim.score);
        store.set('pearls.progress', this.progress);
        {
          const levelBefore = this.records.levelBest;
          const got = this.records.levelWon(sim.levelIdx, sim.levelScore, {
            firstTry: sim.attempt === 0, thrift: e.timeBonus, gaps: sim.stats.gaps, last: sim.levelIdx === LEVELS.length - 1, name: sim.level.name,
          });
          const jewels = got.flatMap((g) => (g.type === 'jewel' ? [g.jewel] : []));
          this.pendingModal = {
            at: this.view.t + 2.0,
            fn: () => { this.hud.showWon(sim, e.bonus, e.timeBonus, jewels, levelBefore); if (jewels.length) this.chimes.play(jewels.some((j) => j.kind !== 'pearl' && JEWELS[j.kind].hidden) ? 'hidden' : 'jewel'); },
          };
        }
        break;
      case 'lifeLost':
        if (e.lives > 0) this.pendingModal = { at: this.view.t + 0.6, fn: () => this.hud.showLost(sim) };
        break;
      case 'gameOver':
        this.progress.best = Math.max(this.progress.best, sim.score);
        store.set('pearls.progress', this.progress);
        {
          const sum = this.records.endRun();
          this.pendingModal = { at: this.view.t + 0.6, fn: () => { this.hud.showOver(sim, sum); if (sum?.newBest) this.chimes.play('best'); } };
        }
        break;
      case 'extraLife':
        this.hud.float(L, 0, 0.25, 'An extra pearl', '#fff1d6', true);
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ debug hooks

  private onSubmitted() {
    if (!this.captures.length) return;
    const canvas = this.gpu.canvas;
    for (const c of this.captures.splice(0)) {
      if (c.scale >= 1) { c.resolve({ dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height }); continue; }
      const w = Math.max(1, Math.round(canvas.width * c.scale)), h = Math.max(1, Math.round(canvas.height * c.scale));
      const off = document.createElement('canvas');
      off.width = w; off.height = h;
      off.getContext('2d')!.drawImage(canvas, 0, 0, w, h);
      c.resolve({ dataUrl: off.toDataURL('image/png'), width: w, height: h });
    }
  }

  /**
   * Debug scenarios (pearlctl scenario <name>):
   *   strand[@level]   a long mixed strand, nothing spawning (the force ribbon and motes)
   *   melt[@k]         a run of four clears; with k, freeze k melt-durations after the clear
   *   combo[@k]        a clear that pulls back into two more (chain reaction); k: seconds after the last stage
   *   cascade[@k[:n]]  a five-stage chain reaction; k: seconds after stage n (default the last)
   *   nearGoal[@sec]   the lead pearl at the abyss (danger)
   *   specials         a rainbow pearl in the clasp, a fire pearl next, two armed fire pearls in the strand
   *   fire[@k]         a fire pearl melts with its set and bursts, joining two that match (a chain); k: seconds
   */
  scenario(name: string, seed = 1) {
    const [base, arg] = name.split('@');
    const [ka, na] = (arg ?? '').split(':');
    const k = ka !== '' ? Number(ka) : NaN;
    const stage = na ? Number(na) : 0;
    const sim = this.sim, D = PEARL_D;
    this.hud.close();
    this.autoplay = false;
    this.paused = false;
    this.pendingModal = null;
    this.freezeAt = null;
    this.freezeAfterClear = null;
    sim.newGame(base === 'strand' && Number.isFinite(k) ? Math.max(0, Math.min(LEVELS.length - 1, k - 1)) : 0);
    sim.noSpawn = true;
    const rnd = mulberry32(seed);
    const mixed = (n: number) => {
      const c: number[] = [];
      for (let i = 0; i < n; i++) {
        let x: number;
        do x = Math.floor(rnd() * sim.level.colors); while (i >= 2 && c[i - 1] === x && c[i - 2] === x);
        c.push(x);
      }
      return c;
    };
    const fill = (si: number, leadFrac: number, cols: number[]) => {
      const L = sim.strands[si].path.length;
      sim.setPearls(si, cols, leadFrac * L - (cols.length - 1) * D);
    };
    const others = (from: number, n: number, lead: number) => { for (let si = from; si < sim.strands.length; si++) fill(si, lead, mixed(n)); };
    switch (base) {
      case 'strand':
        others(0, 26, 0.55);
        break;
      case 'melt':
        fill(0, 0.42, [0, 1, 3, 0, 2, 2, 2, 1, 3, 0, 1, 1, 3, 2, 0, 1]);
        others(1, 14, 0.4);
        sim.insertColor(0, 5, true, 2);
        if (Number.isFinite(k)) this.freezeAfterClear = { sec: k * MELT_DUR, combo: 1 };
        break;
      case 'combo':
        fill(0, 0.42, [0, 3, 1, 1, 2, 2, 3, 3, 2, 2, 1, 1, 0, 3, 0, 1]);
        others(1, 14, 0.4);
        sim.insertColor(0, 7, true, 3);
        if (Number.isFinite(k)) this.freezeAfterClear = { sec: k, combo: 3 };
        break;
      case 'cascade':
        fill(0, 0.5, [1, 0, 0, 3, 3, 2, 2, 1, 1, 0, 0, 1, 1, 2, 2, 3, 3, 0, 0, 2]);
        others(1, 14, 0.4);
        sim.insertColor(0, 9, true, 0);
        if (Number.isFinite(k)) this.freezeAfterClear = { sec: k, combo: stage || 5 };
        break;
      case 'nearGoal':
        others(0, 34, 0.94);
        if (Number.isFinite(k)) this.freezeAt = this.view.t + k;
        break;
      case 'specials': {
        others(0, 24, 0.6);
        const ps = sim.strands[0].pearls;
        ps[6].fire = true; ps[15].fire = true;
        sim.ammoKind = ['wild', 'fire'];
        break;
      }
      case 'fire':
        // 3 3 | 0 0 (fire 0 joins) | 1 | ... the burst takes a 1 on each side, and the 3s meet the 3: a chain
        fill(0, 0.45, [0, 2, 3, 3, 1, 0, 0, 1, 3, 2, 1, 0, 2, 1]);
        others(1, 14, 0.4);
        sim.insertColor(0, 6, true, 0, 0, 'fire');
        if (Number.isFinite(k)) this.freezeAfterClear = { sec: k, combo: 1 };
        break;
      default:
        throw new Error(`unknown scenario '${name}': strand[@level] melt[@k] combo[@k] cascade[@k] nearGoal[@sec] specials fire[@k]`);
    }
    return { scenario: name, ...sim.snapshot() };
  }

  debugHooks(): DebugHooks {
    return {
      state: () => ({
        ...this.sim.snapshot(), paused: this.paused, modal: this.hud.modalOpen,
        gpu: { tier: this.gpu.tier, size: [this.gpu.width, this.gpu.height], dpr: this.gpu.dpr, adapter: this.gpu.adapterInfo },
        layout: (({ portrait, compact, k, cx, cy, dpr, field }) => ({ portrait, compact, k: +k.toFixed(1), cx: +cx.toFixed(1), cy: +cy.toFixed(1), dpr, field }))(this.renderer.layout),
      }),
      capture: (scale) => new Promise((resolve) => this.captures.push({ scale: scale || 1, resolve })),
      perf: () => ({ fps: +this.fps.toFixed(1), cpuMs: +this.cpuMs.toFixed(2), ticks: this.ticks, pearls: this.sim.pearlCount() }),
      aim: (deg) => { this.sim.setAim((deg * Math.PI) / 180); return { aim: deg }; },
      scenario: (name, seed) => this.scenario(name, seed),
      fire: () => ({ fired: this.sim.fire() }),
    };
  }
}
