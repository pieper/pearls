// The game simulation: deterministic, DOM-free, fixed 120 Hz step.
//
// A quiet, turn-based game. While the player aims nothing advances. A shot flies straight out from
// the clasp at the centre, hits the first pearl it meets and is inserted beside it; three or more of
// a colour in contact clear. The strand always wants to be whole: a part cut loose drifts back
// toward the rest in slow surges; if the pearls either side of the gap match, the pull is strong and
// fast (magnetic), and a rejoin that makes a run clears too: a chain reaction (combo).
// When everything has come to rest, a turn that cleared nothing lets the strand glide forward a
// little (the level's `advance`), new pearls entering from the source behind it; then it is the
// player's turn again. Clearing fills the spell gauge; once full the source seals and the board must
// be cleared. A pearl reaching the goal drains the strand and costs a life.
//
// The turn:  aim ──fire──▶ resolve (shot, inserts, clears, pull-backs) ──still──▶ advance ──still──▶ aim

import { Path, PEARL_D, PEARL_R } from './path';
import { SQUARE, buildTrack, type Field } from './tracks';
import { LEVELS, type CharmKind, type LevelDef } from './levels';
import { mulberry32, type Rng } from './rng';
import { alive } from './motion';

export const DT = 1 / 120;
export const CLASP_R = 0.15;
export const SHOT_SPEED = 24 * PEARL_D;
export const SHOT_SPEED_SEER = 32 * PEARL_D;
export const RELOAD = 0.22;
export const RUSH_SPEED = 8 * PEARL_D;
/** After the rush the strand glides this far while slowing to rest. */
export const RUSH_GLIDE = 1.5 * PEARL_D;
export const ADVANCE_SPEED = 2.6 * PEARL_D;
export const ADVANCE_DECEL = 3 * PEARL_D;
export const RETRACT_ACCEL = 16 * PEARL_D;
export const RETRACT_MAX = 7 * PEARL_D;
/** The strand wants to be whole: a detached segment drifts back in slow surges (peak speed, period). */
export const DRIFT_SPEED = 2.6 * PEARL_D;
export const DRIFT_PERIOD = 1.7;
export const REWIND_SPEED = 4 * PEARL_D;
export const REWIND_DIST = 5 * PEARL_D;
export const DRAIN_SPEED = 9 * PEARL_D;
export const INSERT_TIME = 0.14;
export const INTRO_TIME = 1.4;
/** Charm pearls fade after this many turns. */
export const CHARM_LIFE = 8;
/** Hush: the strand rests through this many turns that would have advanced it. */
export const STASIS_TURNS = 3;
/** Second Sight: the full aim guide for this many shots. */
export const SEER_TURNS = 5;
export const UNRAVEL_RADIUS = 2.5 * PEARL_D;
export const EXTRA_LIFE_EVERY = 6000;
export const MAX_LIVES = 5;
const EPS = 1e-4;

export type Quat = [number, number, number, number];

export interface Pearl {
  id: number;
  color: number;
  /** Arc length of the centre along the strand's path. */
  s: number;
  /** Previous s (for rolling). */
  ps: number;
  /** Velocity of a detached segment (units/s); the rear segment uses the strand's push speed. */
  v: number;
  /** Size weight 0..1; grows while being inserted so neighbours make room smoothly. */
  w: number;
  /** Insertion progress 0..1 (1 = settled in the strand). */
  ins: number;
  fx: number; fy: number;
  charm: CharmKind | null;
  charmT: number;
  q: Quat;
  /** Display position (board units) including the alive motion; z = float height. */
  x: number; y: number; z: number;
  glow: number;
  settleCheck: boolean;
  /** Set when a gap closed against this pearl: check for a chain-reaction run. */
  seam: boolean;
  gapBonus: number;
}

export interface Strand {
  idx: number;
  path: Path;
  pearls: Pearl[];
  pushV: number;
  rushLeft: number;
  energy: number;
  combo: number;
  comboT: number;
  maxLead: number;
  drained: number;
  /** Distance the rear segment still has to move this turn (negative: recoiling under Ebb). */
  advanceLeft: number;
  /** Colours drawn back into the source by Ebb; they come out again first. */
  backlog: number[];
}

export type Turn = 'aim' | 'resolve' | 'advance';

export interface Shot {
  id: number;
  x: number; y: number;
  dx: number; dy: number;
  color: number;
  speed: number;
  crossings: number;
  band: boolean[];
  q: Quat;
  dist: number;
}

export interface ClearedPearl { x: number; y: number; z: number; color: number; q: Quat; charm: CharmKind | null }

export type SimEvent =
  | { type: 'levelStart'; level: number }
  | { type: 'rush' }
  | { type: 'shoot'; color: number; angle: number }
  | { type: 'swap' }
  | { type: 'insert'; x: number; y: number; color: number; strand: number; id: number }
  | { type: 'clear'; strand: number; pearls: ClearedPearl[]; combo: number; score: number; x: number; y: number; cause: 'shot' | 'combo' | 'unravel' }
  | { type: 'merge'; x: number; y: number; strength: number }
  | { type: 'charm'; kind: CharmKind; x: number; y: number }
  | { type: 'charmSpawn'; kind: CharmKind; x: number; y: number }
  | { type: 'gap'; count: number; x: number; y: number; score: number }
  | { type: 'miss' }
  | { type: 'seal' }
  | { type: 'drain' }
  | { type: 'swallow'; x: number; y: number; color: number }
  | { type: 'lifeLost'; lives: number }
  | { type: 'won'; bonus: number; timeBonus: number }
  | { type: 'gameOver' }
  | { type: 'extraLife'; lives: number }
  | { type: 'score'; x: number; y: number; amount: number; label?: string }
  | { type: 'advance'; distance: number }
  | { type: 'ready' };

export type Phase = 'intro' | 'play' | 'drain' | 'won' | 'lost' | 'over';

export interface ProbeHit { strand: number; index: number; ahead: boolean; x: number; y: number; dist: number }

/** rewind: 1 while recoiling; stasis: advances still to skip; seer: shots of true sight left. */
export interface Effects { rewind: number; stasis: number; seer: number }

function qmul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
function qroll(q: Quat, ax: number, ay: number, ang: number): Quat {
  const h = ang * 0.5, s = Math.sin(h);
  const r = qmul([ax * s, ay * s, 0, Math.cos(h)], q);
  const l = Math.hypot(r[0], r[1], r[2], r[3]) || 1;
  return [r[0] / l, r[1] / l, r[2] / l, r[3] / l];
}
function randQuat(rng: Rng): Quat {
  const u1 = rng(), u2 = rng() * Math.PI * 2, u3 = rng() * Math.PI * 2;
  const a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
  return [a * Math.sin(u2), a * Math.cos(u2), b * Math.sin(u3), b * Math.cos(u3)];
}
const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

/** On a touch screen's field the strand comes on a little gentler: the bots find the long, narrow
 *  fields harder to aim across (and so does a finger). */
export const TOUCH_EASE = 0.88;

export interface SimOptions { seed: number; level?: number; lives?: number; field?: Field }

export class Sim {
  seed: number;
  levelIdx = 0;
  level!: LevelDef;
  paths: Path[] = [];
  strands: Strand[] = [];
  phase: Phase = 'intro';
  phaseT = 0;
  turn: Turn = 'advance';
  turns = 0;
  /** Something was cleared since the last shot (so the strand will not advance). */
  private turnCleared = false;
  t = 0;
  levelTime = 0;
  score = 0;
  levelScore = 0;
  lives = 3;
  nextLifeAt = EXTRA_LIFE_EVERY;
  gauge = 0;
  sealed = false;
  aim = Math.PI / 2;
  ammo: number[] = [0, 0];
  shots: Shot[] = [];
  reload = 0;
  streak = 0;
  effects: Effects = { rewind: 0, stasis: 0, seer: 0 };
  events: SimEvent[] = [];
  attempt = 0;
  /** End-of-level sweep: light runs along unused track. */
  sweep = 0;
  wonBonus = 0;
  stats = { shots: 0, clears: 0, maxCombo: 0, gaps: 0, cleared: 0 };
  /** Debug/tests: the source emits nothing. */
  noSpawn = false;
  private nextId = 1;
  private rngChain!: Rng;
  private rngAmmo!: Rng;
  private rngCharm!: Rng;
  private rngLook!: Rng;
  private charmClock = 0;
  private pendingCharms: Array<{ kind: CharmKind; x: number; y: number }> = [];

  /** The playing field of the current level. */
  field: Field = SQUARE;
  /** A new field to play on, taken up at the next level start. */
  nextField: Field | null = null;
  /** Track length on this field over its length on the square: the rush and advance scale by it. */
  pace = 1;

  constructor(opts: SimOptions) {
    this.seed = opts.seed >>> 0;
    if (opts.lives) this.lives = opts.lives;
    if (opts.field) this.field = opts.field;
    this.startLevel(opts.level ?? 0);
  }

  // ------------------------------------------------------------------ level lifecycle

  private rushCount() { return Math.max(4, Math.round(this.level.rush * this.pace)); }

  startLevel(idx: number) {
    this.levelIdx = Math.max(0, Math.min(LEVELS.length - 1, idx));
    this.level = LEVELS[this.levelIdx];
    if (this.nextField) { this.field = this.nextField; this.nextField = null; }
    this.paths = buildTrack(this.level.track, this.level.rot ?? 0, this.level.mirror ?? false, this.field);
    // the same difficulty on any field: the opening rush and each turn's advance are the same share of the track
    const total = (ps: Path[]) => ps.reduce((a, p) => a + p.length, 0);
    this.pace = this.field === SQUARE ? 1 : (total(this.paths) / total(buildTrack(this.level.track))) * TOUCH_EASE;
    const base = (this.seed ^ Math.imul(this.levelIdx + 1, 0x9e3779b1) ^ Math.imul(this.attempt + 1, 0x85ebca6b)) >>> 0;
    this.rngChain = mulberry32(base);
    this.rngAmmo = mulberry32(base ^ 0x1234567);
    this.rngCharm = mulberry32(base ^ 0x7654321);
    this.rngLook = mulberry32(base ^ 0x2468ace);
    this.strands = this.paths.map((path, idx) => ({
      idx, path, pearls: [], pushV: 0, rushLeft: this.rushCount(), energy: 0, combo: 0, comboT: 0, maxLead: 0, drained: 0,
      advanceLeft: 0, backlog: [],
    }));
    this.turn = 'advance';
    this.turns = 0;
    this.turnCleared = false;
    this.phase = 'intro';
    this.phaseT = 0;
    this.levelTime = 0;
    this.levelScore = 0;
    this.gauge = 0;
    this.sealed = false;
    this.shots = [];
    this.reload = 0;
    this.streak = 0;
    this.effects = { rewind: 0, stasis: 0, seer: 0 };
    this.charmClock = -Math.round(this.level.charmEvery * 0.5);
    this.pendingCharms = [];
    this.sweep = 0;
    this.wonBonus = 0;
    this.stats = { shots: 0, clears: 0, maxCombo: 0, gaps: 0, cleared: 0 };
    this.ammo = [this.rngAmmo() * this.level.colors | 0, this.rngAmmo() * this.level.colors | 0];
    this.events.push({ type: 'levelStart', level: this.levelIdx });
  }

  /** After a lost life: replay the same level (a fresh arrangement). */
  retry() {
    if (this.phase !== 'lost') return;
    this.attempt++;
    this.score -= this.levelScore;
    this.startLevel(this.levelIdx);
  }

  nextLevel() {
    if (this.phase !== 'won') return;
    this.attempt = 0;
    this.startLevel((this.levelIdx + 1) % LEVELS.length);
  }

  newGame(level = 0) {
    this.score = 0;
    this.lives = 3;
    this.nextLifeAt = EXTRA_LIFE_EVERY;
    this.attempt = 0;
    this.startLevel(level);
  }

  // ------------------------------------------------------------------ player input

  setAim(angle: number) { this.aim = angle; }

  canFire(): boolean {
    return this.phase === 'play' && this.turn === 'aim' && this.reload <= 0 && this.shots.length === 0;
  }

  fire(): boolean {
    if (!this.canFire()) return false;
    const dx = Math.cos(this.aim), dy = Math.sin(this.aim);
    const speed = this.effects.seer > 0 ? SHOT_SPEED_SEER : SHOT_SPEED;
    const color = this.ammo[0];
    this.shots.push({
      id: this.nextId++, x: dx * CLASP_R * 0.5, y: dy * CLASP_R * 0.5, dx, dy, color, speed, crossings: 0,
      band: this.strands.map(() => false), q: randQuat(this.rngLook), dist: 0,
    });
    this.ammo[0] = this.ammo[1];
    this.ammo[1] = this.pickAmmo();
    this.reload = RELOAD;
    this.stats.shots++;
    this.turn = 'resolve';
    this.turnCleared = false;
    this.onTurn();
    this.events.push({ type: 'shoot', color, angle: this.aim });
    return true;
  }

  swap() {
    if (this.phase !== 'play' && this.phase !== 'intro') return;
    [this.ammo[0], this.ammo[1]] = [this.ammo[1], this.ammo[0]];
    this.events.push({ type: 'swap' });
  }

  // ------------------------------------------------------------------ queries

  colorsOnBoard(): Set<number> {
    const set = new Set<number>();
    for (const st of this.strands) for (const p of st.pearls) set.add(p.color);
    return set;
  }

  pearlCount(): number {
    let n = 0;
    for (const st of this.strands) n += st.pearls.length;
    return n;
  }

  /** Lead pearl progress 0..1 across all strands (danger). */
  danger(): number {
    let d = 0;
    for (const st of this.strands) {
      const lead = st.pearls[st.pearls.length - 1];
      if (lead) d = Math.max(d, lead.s / st.path.length);
    }
    return d;
  }

  /** Where a shot fired at `angle` would land (first pearl it would touch), without side effects. */
  probe(angle: number, maxDist = 2): ProbeHit | null {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const step = PEARL_R * 0.4;
    for (let d = CLASP_R * 0.5; d < maxDist; d += step) {
      const x = dx * d, y = dy * d;
      const hit = this.hitTest(x, y);
      if (hit) return { ...hit, x, y, dist: d };
    }
    return null;
  }

  private hitTest(x: number, y: number): { strand: number; index: number; ahead: boolean } | null {
    let best = (PEARL_D * 0.98) ** 2, bs = -1, bi = -1;
    for (const st of this.strands) {
      const ps = st.pearls;
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        const dx = p.x - x, dy = p.y - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < best && st.path.cover(p.s) < 0.5) { best = d2; bs = st.idx; bi = i; }
      }
    }
    if (bs < 0) return null;
    const st = this.strands[bs], p = st.pearls[bi];
    const [tx, ty] = st.path.tan(p.s);
    const ahead = (x - p.x) * tx + (y - p.y) * ty >= 0;
    return { strand: bs, index: bi, ahead };
  }

  // ------------------------------------------------------------------ the step

  step(dt = DT) {
    this.t += dt;
    this.phaseT += dt;
    this.reload -= dt;

    switch (this.phase) {
      case 'intro':
        if (this.phaseT >= INTRO_TIME) { this.phase = 'play'; this.phaseT = 0; this.events.push({ type: 'rush' }); }
        break;
      case 'play':
        this.levelTime += dt;
        this.updateStrands(dt, false);
        this.updateShots(dt);
        this.castCharms();
        this.rerollAmmo();
        this.checkEnd();
        this.updateTurn();
        break;
      case 'drain':
        this.updateStrands(dt, true);
        this.shots = [];
        if (this.strands.every((s) => s.pearls.length === 0)) {
          this.lives--;
          this.events.push({ type: 'lifeLost', lives: this.lives });
          this.phase = this.lives > 0 ? 'lost' : 'over';
          this.phaseT = 0;
          if (this.phase === 'over') this.events.push({ type: 'gameOver' });
        }
        break;
      case 'won': {
        // The light sweeps the unused track; the bonus counts up with it.
        this.sweep = Math.min(1, this.phaseT / 1.6);
        break;
      }
      default:
        break;
    }
    this.updateDisplay(dt);
  }

  // ------------------------------------------------------------------ strands

  private spawnColor(st: Strand): number {
    if (st.backlog.length) return st.backlog.pop()!;
    const rng = this.rngChain, n = this.level.colors;
    const first = st.pearls[0];
    if (!first) return (rng() * n) | 0;
    let run = 1;
    while (run < st.pearls.length && st.pearls[run].color === first.color) run++;
    const p = run >= 3 ? 0 : run === 2 ? this.level.repeat * 0.35 : this.level.repeat;
    if (rng() < p) return first.color;
    let c = (rng() * (n - 1)) | 0;
    if (c >= first.color) c++;
    return c;
  }

  private newPearl(color: number, s: number): Pearl {
    return {
      id: this.nextId++, color, s, ps: s, v: 0, w: 1, ins: 1, fx: 0, fy: 0, charm: null, charmT: 0,
      q: randQuat(this.rngLook), x: 0, y: 0, z: 0, glow: 0, settleCheck: false, seam: false, gapBonus: 0,
    };
  }

  private touching(a: Pearl, b: Pearl): boolean {
    return b.s - a.s <= PEARL_R * (a.w + b.w) + 1e-3;
  }

  private updateStrands(dt: number, draining: boolean) {
    const lv = this.level;
    // Cleared before the spell was bound: another rush comes in.
    if (!draining && !this.sealed && !this.noSpawn && this.strands.every((s) => s.pearls.length === 0 && s.rushLeft === 0)) {
      for (const st of this.strands) st.rushLeft = this.rushCount();
      this.events.push({ type: 'rush' });
    }
    for (const st of this.strands) {
      const ps = st.pearls;
      const L = st.path.length;
      // ---- push speed of the rear segment
      let target = 0;
      const gliding = !draining && st.rushLeft <= 0;
      if (draining) target = DRAIN_SPEED * (1 + this.phaseT * 1.5);
      else if (st.rushLeft > 0) target = RUSH_SPEED;
      else if (st.advanceLeft !== 0) {
        // glide toward the end of this turn's advance (or recoil), slowing smoothly to rest
        const a = Math.abs(st.advanceLeft);
        const vmax = st.advanceLeft < 0 ? REWIND_SPEED : ADVANCE_SPEED;
        target = Math.sign(st.advanceLeft) * Math.min(vmax, Math.sqrt(2 * ADVANCE_DECEL * a) + 0.08 * PEARL_D);
      }
      const rate = st.rushLeft > 0 || draining ? 12 : 6;
      st.pushV += (target - st.pushV) * Math.min(1, dt * rate);
      if (gliding) {
        if (st.advanceLeft > 0) st.pushV = Math.max(0, Math.min(st.pushV, st.advanceLeft / dt));
        else if (st.advanceLeft < 0) st.pushV = Math.min(0, Math.max(st.pushV, st.advanceLeft / dt));
        else st.pushV = 0;
      }
      st.energy += (Math.min(1, Math.abs(st.pushV) / (1.2 * PEARL_D)) - st.energy) * Math.min(1, dt * 3);

      // ---- Ebb draws the rear pearls back into the source; they come out again first
      while (ps.length && ps[0].s < -PEARL_R * 0.3 && st.pushV < 0) {
        const p = ps.shift()!;
        st.backlog.push(p.color);
      }

      // ---- spawn from the source
      if (!draining && !this.sealed && !this.noSpawn && st.advanceLeft >= 0) {
        while (ps.length === 0 || ps[0].s >= PEARL_D) {
          // right behind the rear pearl while it is still near the source; otherwise a new rear segment
          const s = ps.length && ps[0].s < 2 * PEARL_D ? ps[0].s - PEARL_D : 0;
          const p = this.newPearl(this.spawnColor(st), s);
          ps.unshift(p);
          if (st.rushLeft > 0 && --st.rushLeft === 0) st.advanceLeft = RUSH_GLIDE;
        }
      }
      if (ps.length === 0) continue;

      // ---- segments before moving: remember gaps so rejoins can be detected
      const gapAfter: boolean[] = new Array(ps.length).fill(false);
      for (let i = 0; i + 1 < ps.length; i++) gapAfter[i] = !this.touching(ps[i], ps[i + 1]);

      // ---- move: rear segment pushed, detached segments attracted / coasting
      let i = 0;
      let segIdx = 0;
      while (i < ps.length) {
        let j = i;
        while (j + 1 < ps.length && !gapAfter[j]) j++;
        let v: number;
        if (segIdx === 0) v = st.pushV;
        else if (draining) v = st.pushV;
        else {
          v = ps[i].v;
          const back = ps[i - 1], front = ps[i];
          if (back.color === front.color) v = Math.max(v - RETRACT_ACCEL * dt, -RETRACT_MAX);
          else {
            // a slow magic pull back toward the rest of the strand, surging and easing
            const ph = (this.t / DRIFT_PERIOD + front.id * 0.137) % 1;
            const surge = Math.pow(Math.sin(Math.PI * ph), 2);
            const target = -DRIFT_SPEED * (0.2 + 0.8 * surge);
            v += (target - v) * Math.min(1, dt * 4);
          }
        }
        for (let k = i; k <= j; k++) { ps[k].s += v * dt; ps[k].v = v; }
        i = j + 1;
        segIdx++;
      }
      if (gliding && st.advanceLeft !== 0) {
        const left = st.advanceLeft - st.pushV * dt;
        st.advanceLeft = Math.sign(left) !== Math.sign(st.advanceLeft) || Math.abs(left) < 1e-6 ? 0 : left;
        if (st.advanceLeft === 0) st.pushV = 0;
      }

      // ---- grow inserting pearls
      for (const p of ps) {
        if (p.ins < 1) {
          p.ins = Math.min(1, p.ins + dt / INSERT_TIME);
          p.w = smooth(0, 1, p.ins);
        }
      }

      // ---- resolve contacts front-to-back, detect rejoins
      for (let k = 0; k + 1 < ps.length; k++) {
        const a = ps[k], b = ps[k + 1];
        const min = PEARL_R * (a.w + b.w);
        if (b.s - a.s < min || (gapAfter[k] && b.s - a.s <= min + 1e-3)) {
          if (gapAfter[k]) {
            b.seam = true;
            const [x, y] = st.path.pos(a.s + min * 0.5);
            this.events.push({ type: 'merge', x, y, strength: Math.abs(a.v - b.v) / PEARL_D });
          }
          b.s = a.s + min;
          b.v = a.v;
        }
      }

      // ---- settled insertions and closed gaps: match checks (rescan after every clear)
      let rescan = true;
      while (rescan) {
        rescan = false;
        for (let k = 0; k < ps.length; k++) {
          const p = ps[k];
          if (p.settleCheck && p.ins >= 1) {
            p.settleCheck = false;
            if (this.tryClear(st, k, 'shot')) {
              if (p.gapBonus > 0) {
                const score = 50 * p.gapBonus * p.gapBonus;
                this.addScore(score);
                this.stats.gaps += p.gapBonus;
                this.events.push({ type: 'gap', count: p.gapBonus, x: p.x, y: p.y, score });
              }
              this.streak++;
              rescan = true;
              break;
            }
            this.streak = 0;
          } else if (p.seam) {
            p.seam = false;
            if (k > 0 && ps[k - 1].color === p.color && this.tryClear(st, k, 'combo')) { rescan = true; break; }
          }
        }
      }

      // ---- goal / drain
      if (ps.length) {
        const lead = ps[ps.length - 1];
        st.maxLead = Math.max(st.maxLead, lead.s);
        if (draining) {
          while (ps.length && ps[ps.length - 1].s > L + PEARL_R) {
            const p = ps.pop()!;
            st.drained++;
            this.events.push({ type: 'swallow', x: p.x, y: p.y, color: p.color });
          }
        } else if (lead.s >= L - PEARL_R * 0.5 && this.phase === 'play') {
          this.phase = 'drain';
          this.phaseT = 0;
          this.events.push({ type: 'drain' });
        }
      }
      if (st.comboT > 0) { st.comboT -= dt; if (st.comboT <= 0) st.combo = 0; }
    }
  }

  /** Clear the run containing index k if it has 3+ pearls in contact. */
  private tryClear(st: Strand, k: number, cause: 'shot' | 'combo'): boolean {
    const ps = st.pearls;
    const c = ps[k].color;
    let a = k, b = k;
    while (a > 0 && ps[a - 1].color === c && this.touching(ps[a - 1], ps[a])) a--;
    while (b + 1 < ps.length && ps[b + 1].color === c && this.touching(ps[b], ps[b + 1])) b++;
    const n = b - a + 1;
    if (n < 3) return false;
    const combo = cause === 'shot' ? 1 : Math.max(2, st.combo + 1);
    st.combo = combo;
    st.comboT = 2.5;
    this.removeRange(st, a, b, combo, cause);
    return true;
  }

  // ------------------------------------------------------------------ turns

  /**
   * The turn has played out: no shot in flight, nothing inserting, gliding, recoiling or snapping
   * together. (A slow drift closing a gap between different colours may go on while the player aims.)
   */
  isStill(): boolean {
    if (this.shots.length || this.pendingCharms.length) return false;
    for (const st of this.strands) {
      if (st.rushLeft > 0 || st.advanceLeft !== 0 || st.pushV !== 0) return false;
      const ps = st.pearls;
      for (let k = 0; k < ps.length; k++) {
        const p = ps[k];
        if (p.ins < 1 || p.settleCheck || p.seam) return false;
        if (k > 0 && !this.touching(ps[k - 1], p) && ps[k - 1].color === p.color) return false;
      }
    }
    return true;
  }

  private updateTurn() {
    if (this.phase !== 'play' || this.turn === 'aim' || !this.isStill()) return;
    if (this.turn === 'resolve') {
      let dist = 0;
      if (!this.turnCleared) {
        if (this.effects.stasis > 0) this.effects.stasis--;
        else dist = this.level.advance * PEARL_D * this.pace;
      }
      if (dist > 0 && this.pearlCount() > 0) {
        for (const st of this.strands) if (st.pearls.length) st.advanceLeft = dist;
        this.turn = 'advance';
        this.events.push({ type: 'advance', distance: dist / PEARL_D });
        return;
      }
    }
    this.turn = 'aim';
    this.effects.rewind = 0;
    this.events.push({ type: 'ready' });
  }

  /** A shot was fired: charms age, Second Sight counts down, now and then a new charm appears. */
  private onTurn() {
    this.turns++;
    if (this.effects.seer > 0) this.effects.seer--;
    const lv = this.level;
    for (const st of this.strands) for (const p of st.pearls) {
      if (p.charm && --p.charmT <= 0) p.charm = null;
    }
    if (lv.charmEvery > 0 && lv.charms.length && ++this.charmClock >= lv.charmEvery) {
      this.charmClock = -Math.floor(this.rngCharm() * lv.charmEvery * 0.4);
      const cands: Pearl[] = [];
      for (const st of this.strands) for (const p of st.pearls) {
        const f = p.s / st.path.length;
        if (!p.charm && p.ins >= 1 && f > 0.12 && f < 0.85 && st.path.cover(p.s) === 0) cands.push(p);
      }
      if (cands.length) {
        const p = cands[(this.rngCharm() * cands.length) | 0];
        p.charm = lv.charms[(this.rngCharm() * lv.charms.length) | 0];
        p.charmT = CHARM_LIFE;
        this.events.push({ type: 'charmSpawn', kind: p.charm, x: p.x, y: p.y });
      }
    }
  }

  private removeRange(st: Strand, a: number, b: number, combo: number, cause: 'shot' | 'combo' | 'unravel') {
    const ps = st.pearls;
    const removed = ps.splice(a, b - a + 1);
    const n = removed.length;
    const base = cause === 'unravel' ? 10 * n : (10 * n + Math.max(0, n - 3) * 10) * combo;
    const streakBonus = cause === 'shot' && this.streak >= 4 ? 20 * (this.streak - 3) : 0;
    const score = base + streakBonus;
    this.addScore(score);
    this.stats.clears++;
    this.stats.cleared += n;
    this.stats.maxCombo = Math.max(this.stats.maxCombo, combo);
    this.gauge += n * (1 + 0.35 * (combo - 1));
    this.turnCleared = true;
    let cx = 0, cy = 0;
    for (const p of removed) { cx += p.x; cy += p.y; }
    cx /= n; cy /= n;
    this.events.push({
      type: 'clear', strand: st.idx, combo, score, x: cx, y: cy, cause,
      pearls: removed.map((p) => ({ x: p.x, y: p.y, z: p.z, color: p.color, q: p.q, charm: p.charm })),
    });
    for (const p of removed) if (p.charm) this.pendingCharms.push({ kind: p.charm, x: p.x, y: p.y });
    // The part ahead of the gap stops where it is (it may then be pulled back).
    for (let k = a; k < ps.length; k++) ps[k].v = 0;
    if (!this.sealed && this.gauge >= this.level.quota) {
      this.sealed = true;
      this.events.push({ type: 'seal' });
    }
  }

  private addScore(n: number) {
    this.score += n;
    this.levelScore += n;
    while (this.score >= this.nextLifeAt) {
      this.nextLifeAt += EXTRA_LIFE_EVERY;
      if (this.lives < MAX_LIVES) { this.lives++; this.events.push({ type: 'extraLife', lives: this.lives }); }
    }
  }

  // ------------------------------------------------------------------ shots

  private updateShots(dt: number) {
    const keep: Shot[] = [];
    for (const sh of this.shots) {
      const travel = sh.speed * dt;
      const n = Math.max(1, Math.ceil(travel / (PEARL_R * 0.4)));
      const ds = travel / n;
      let alive = true;
      for (let k = 0; k < n && alive; k++) {
        sh.x += sh.dx * ds;
        sh.y += sh.dy * ds;
        sh.dist += ds;
        sh.q = qroll(sh.q, -sh.dy, sh.dx, ds / PEARL_R);
        const hit = this.hitTest(sh.x, sh.y);
        if (hit) {
          this.insert(sh, hit.strand, hit.index, hit.ahead);
          alive = false;
          break;
        }
        // threading a gap: entering a strand's band between its rear and lead pearls
        for (const st of this.strands) {
          const ps = st.pearls;
          if (ps.length < 2) { sh.band[st.idx] = false; continue; }
          const near = st.path.nearest(sh.x, sh.y);
          const inBand = near.d < PEARL_R * 0.9 && st.path.cover(near.s) < 0.5;
          if (inBand && !sh.band[st.idx] && near.s > ps[0].s && near.s < ps[ps.length - 1].s) sh.crossings++;
          sh.band[st.idx] = inBand;
        }
        if (Math.abs(sh.x) > 1.2 || Math.abs(sh.y) > 1.2) {
          alive = false;
          this.streak = 0;
          this.events.push({ type: 'miss' });
        }
      }
      if (alive) keep.push(sh);
    }
    this.shots = keep;
  }

  private insert(sh: Shot, si: number, index: number, ahead: boolean) {
    const st = this.strands[si];
    const ps = st.pearls;
    const hitP = ps[index];
    const p = this.newPearl(sh.color, 0);
    p.q = sh.q;
    p.w = 0;
    p.ins = 0;
    p.fx = sh.x;
    p.fy = sh.y;
    p.v = hitP.v;
    p.settleCheck = true;
    p.gapBonus = sh.crossings;
    if (ahead) { p.s = hitP.s + PEARL_R * hitP.w; ps.splice(index + 1, 0, p); }
    else { p.s = hitP.s - PEARL_R * hitP.w; ps.splice(index, 0, p); }
    p.ps = p.s;
    p.glow = 0.6;  // (the renderer runs a ripple of light out along the strand from here)
    this.events.push({ type: 'insert', x: sh.x, y: sh.y, color: sh.color, strand: si, id: p.id });
  }

  // ------------------------------------------------------------------ charms

  /** Cast charms released by clears (deferred so clears never nest). */
  private castCharms() {
    while (this.pendingCharms.length) {
      const c = this.pendingCharms.shift()!;
      this.events.push({ type: 'charm', kind: c.kind, x: c.x, y: c.y });
      if (c.kind === 'rewind') {
        this.effects.rewind = 1;
        for (const st of this.strands) if (st.pearls.length) st.advanceLeft = -REWIND_DIST;
      } else if (c.kind === 'stasis') this.effects.stasis = STASIS_TURNS;
      else if (c.kind === 'seer') this.effects.seer = SEER_TURNS;
      else if (c.kind === 'unravel') this.unravel(c.x, c.y);
    }
  }

  private unravel(x: number, y: number) {
    const r2 = UNRAVEL_RADIUS * UNRAVEL_RADIUS;
    for (const st of this.strands) {
      // remove from the front so indices stay valid; group contiguous runs into one clear each
      for (let k = st.pearls.length - 1; k >= 0; k--) {
        const p = st.pearls[k];
        if ((p.x - x) ** 2 + (p.y - y) ** 2 > r2) continue;
        let a = k;
        while (a - 1 >= 0 && (st.pearls[a - 1].x - x) ** 2 + (st.pearls[a - 1].y - y) ** 2 <= r2) a--;
        this.removeRange(st, a, k, 1, 'unravel');
        k = a;
      }
    }
  }

  // ------------------------------------------------------------------ ammo, end of level

  private pickAmmo(): number {
    const on = [...this.colorsOnBoard()].sort((a, b) => a - b);
    if (on.length === 0) return (this.rngAmmo() * this.level.colors) | 0;
    return on[(this.rngAmmo() * on.length) | 0];
  }

  private rerollAmmo() {
    const on = this.colorsOnBoard();
    if (on.size === 0) return;
    for (let i = 0; i < 2; i++) if (!on.has(this.ammo[i])) this.ammo[i] = this.pickAmmo();
  }

  private checkEnd() {
    if (this.phase !== 'play') return;
    const empty = this.strands.every((s) => s.pearls.length === 0);
    if (!empty) return;
    if (this.sealed) {
      this.phase = 'won';
      this.phaseT = 0;
      this.shots = [];
      let unused = 0;
      for (const st of this.strands) unused += Math.max(0, st.path.length - st.maxLead) / PEARL_D;
      const bonus = Math.round(unused) * 20;
      // thrift: shots to spare under the level's par
      const timeBonus = Math.max(0, this.level.par - this.stats.shots) * 25;
      this.wonBonus = bonus + timeBonus;
      this.addScore(this.wonBonus);
      this.events.push({ type: 'won', bonus, timeBonus });
    }
  }

  // ------------------------------------------------------------------ display positions & rolling

  private updateDisplay(dt: number) {
    for (const st of this.strands) {
      const path = st.path;
      for (const p of st.pearls) {
        const [bx, by] = path.pos(p.s);
        const [tx, ty] = path.tan(p.s);
        const [lat, z] = alive(st.idx, p.s, this.t, st.energy);
        let x = bx - ty * lat, y = by + tx * lat;
        if (p.ins < 1) {
          const e = smooth(0, 1, p.ins);
          x = p.fx + (x - p.fx) * e;
          y = p.fy + (y - p.fy) * e;
        }
        p.x = x; p.y = y; p.z = z;
        const ds = p.s - p.ps;
        if (ds !== 0) p.q = qroll(p.q, -ty, tx, ds / PEARL_R);
        p.ps = p.s;
        p.glow = Math.max(0, p.glow - dt * 1.6);
      }
    }
  }

  // ------------------------------------------------------------------ hooks for tests & debug scenarios

  /** Replace a strand's pearls: colours placed in contact from arc length s0 (gaps: extra D before index). */
  setPearls(strand: number, colors: number[], s0: number, gaps: Record<number, number> = {}) {
    const st = this.strands[strand];
    st.pearls = [];
    let s = s0;
    colors.forEach((c, i) => {
      if (gaps[i]) s += gaps[i] * PEARL_D;
      st.pearls.push(this.newPearl(c, s));
      s += PEARL_D;
    });
    st.rushLeft = 0;
    st.pushV = 0;
    st.advanceLeft = 0;
    if (this.phase === 'intro') { this.phase = 'play'; this.phaseT = 0; }
    this.turn = 'aim';
    this.updateDisplay(0);
  }

  /** Insert a pearl of `color` beside pearl `index` as if a shot had struck it. */
  insertColor(strand: number, index: number, ahead: boolean, color: number, crossings = 0) {
    const p = this.strands[strand].pearls[index];
    this.insert({
      id: this.nextId++, x: p.x, y: p.y, dx: 0, dy: 0, color, speed: 0, crossings, band: [], q: [0, 0, 0, 1], dist: 0,
    }, strand, index, ahead);
    this.turn = 'resolve';
    this.turnCleared = false;
  }

  // ------------------------------------------------------------------ snapshot (debug / tests)

  snapshot() {
    return {
      level: this.levelIdx, name: this.level.name, phase: this.phase, turn: this.turn, turns: this.turns, t: +this.t.toFixed(3), score: this.score, lives: this.lives,
      gauge: +this.gauge.toFixed(1), quota: this.level.quota, sealed: this.sealed, ammo: [...this.ammo], aim: +this.aim.toFixed(3),
      shots: this.shots.length, effects: { ...this.effects }, danger: +this.danger().toFixed(3), streak: this.streak,
      strands: this.strands.map((s) => ({
        pearls: s.pearls.length, pushV: +(s.pushV / PEARL_D).toFixed(2), rushLeft: s.rushLeft, advanceLeft: +(s.advanceLeft / PEARL_D).toFixed(2),
        lead: s.pearls.length ? +(s.pearls[s.pearls.length - 1].s / s.path.length).toFixed(3) : 0,
        colors: s.pearls.map((p) => p.color).join(''),
      })),
      stats: { ...this.stats },
    };
  }
}
