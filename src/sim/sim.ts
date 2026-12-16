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
// Scoring rewards chain reactions above all: every pearl melts for 10, but each stage of a chain
// multiplies its own pearls (×2, ×3, ×4 …), and a chain earns a bonus when it ends that grows with the
// square of its length. Setting up a chain is worth far more than taking sets one at a time.
// Now and then a special pearl comes to the clasp: a rainbow pearl takes the colour of the first pearl
// it touches; a fire pearl, when its set melts, bursts and takes one more pearl from each side.
//
// The turn:  aim ──fire──▶ resolve (shot, inserts, clears, pull-backs) ──still──▶ advance ──still──▶ aim
// (the player may already fire during the advance glide; that shot's turn resolves once the glide rests)

import { Path, PEARL_D, PEARL_R } from './path';
import { SQUARE, buildTrack, type Field } from './tracks';
import { LEVELS, type LevelDef, type Special } from './levels';
import { mulberry32, type Rng } from './rng';
import { alive } from './motion';

export const DT = 1 / 120;
export const CLASP_R = 0.15;
export const SHOT_SPEED = 24 * PEARL_D;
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
export const DRAIN_SPEED = 9 * PEARL_D;
export const INSERT_TIME = 0.14;
export const INTRO_TIME = 1.4;
/** Points for each pearl melted, before the chain multiplier. */
export const PEARL_POINTS = 10;
/** A chain of n stages earns CHAIN_BONUS × (n−1)n/2 when it ends: 50, 150, 300, 500 … */
export const CHAIN_BONUS = 50;
/** A fire pearl's burst reaches a neighbour this close (centre to centre). */
export const FIRE_REACH = 1.6 * PEARL_D;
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
  /** A fire pearl: bursts when its set melts. */
  fire: boolean;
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
  /** Distance the rear segment still has to move this turn. */
  advanceLeft: number;
}

export type Turn = 'aim' | 'resolve' | 'advance';

export interface Shot {
  id: number;
  x: number; y: number;
  dx: number; dy: number;
  color: number;
  /** A rainbow pearl takes the colour of what it hits; a fire pearl keeps its colour and is armed. */
  special: Special | null;
  /**
   * The pearl the aim line showed when it was fired, the side it would go, and the contact point
   * relative to that pearl. The shot follows that point if the strand glides on while it flies, so
   * what you aimed at is what you get (at rest it flies dead straight, as aimed).
   */
  lock: { strand: number; id: number; ahead: boolean; ox: number; oy: number } | null;
  speed: number;
  crossings: number;
  band: boolean[];
  q: Quat;
  dist: number;
}

/** burst: taken by a fire pearl's burst (not part of the set itself). */
export interface ClearedPearl { x: number; y: number; z: number; color: number; q: Quat; fire: boolean; burst: boolean }

export type SimEvent =
  | { type: 'levelStart'; level: number }
  | { type: 'rush' }
  | { type: 'shoot'; color: number; angle: number }
  | { type: 'insert'; x: number; y: number; color: number; strand: number; id: number }
  | { type: 'clear'; strand: number; pearls: ClearedPearl[]; combo: number; score: number; x: number; y: number; cause: 'shot' | 'combo' }
  | { type: 'merge'; x: number; y: number; strength: number }
  /** A special pearl came to the clasp's next slot. */
  | { type: 'special'; kind: Special }
  /** A rainbow pearl touched a pearl and took its colour. */
  | { type: 'wild'; x: number; y: number; color: number }
  /** A fire pearl burst as its set melted. */
  | { type: 'burst'; x: number; y: number; strand: number }
  /** A chain reaction of `stages` stages ended: its bonus. */
  | { type: 'chain'; stages: number; bonus: number; x: number; y: number }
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

export interface SimOptions {
  seed: number; level?: number; lives?: number; field?: Field;
  /** Picks each level's field as it starts (a touch screen's shape suits each track differently). */
  chooseField?: (level: number) => Field;
}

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
  /** Special pearls in the clasp [0] and the next slot [1]. */
  ammoKind: Array<Special | null> = [null, null];
  shots: Shot[] = [];
  reload = 0;
  streak = 0;
  events: SimEvent[] = [];
  attempt = 0;
  /** End-of-level sweep: light runs along unused track. */
  sweep = 0;
  wonBonus = 0;
  stats = { shots: 0, clears: 0, maxCombo: 0, gaps: 0, cleared: 0, chains: 0 };
  /** The longest chain this turn, and where its last stage melted (for the chain bonus). */
  private turnChain = 0;
  private chainAt: [number, number] = [0, 0];
  /** Debug/tests: the source emits nothing. */
  noSpawn = false;
  private nextId = 1;
  private rngChain!: Rng;
  private rngAmmo!: Rng;
  private rngSpecial!: Rng;
  private rngLook!: Rng;
  private specialClock = 0;

  /** The playing field of the current level. */
  field: Field = SQUARE;
  /** A new field to play on, taken up at the next level start. */
  nextField: Field | null = null;
  /** If set, chooses the field of each level as it starts (it overrides nextField). */
  chooseField: ((level: number) => Field) | null = null;
  /** Track length on this field over its length on the square: the rush and advance scale by it. */
  pace = 1;

  constructor(opts: SimOptions) {
    this.seed = opts.seed >>> 0;
    if (opts.lives) this.lives = opts.lives;
    if (opts.field) this.field = opts.field;
    if (opts.chooseField) this.chooseField = opts.chooseField;
    this.startLevel(opts.level ?? 0);
  }

  // ------------------------------------------------------------------ level lifecycle

  private rushCount() { return Math.max(4, Math.round(this.level.rush * this.pace)); }

  startLevel(idx: number) {
    this.levelIdx = Math.max(0, Math.min(LEVELS.length - 1, idx));
    this.level = LEVELS[this.levelIdx];
    const chosen = this.chooseField?.(this.levelIdx);
    if (chosen) { this.field = chosen; this.nextField = null; }
    else if (this.nextField) { this.field = this.nextField; this.nextField = null; }
    this.paths = buildTrack(this.level.track, this.level.rot ?? 0, this.level.mirror ?? false, this.field);
    // the same difficulty on any field: the opening rush and each turn's advance are the same share of the track
    const total = (ps: Path[]) => ps.reduce((a, p) => a + p.length, 0);
    this.pace = this.field === SQUARE ? 1 : (total(this.paths) / total(buildTrack(this.level.track))) * TOUCH_EASE;
    const base = (this.seed ^ Math.imul(this.levelIdx + 1, 0x9e3779b1) ^ Math.imul(this.attempt + 1, 0x85ebca6b)) >>> 0;
    this.rngChain = mulberry32(base);
    this.rngAmmo = mulberry32(base ^ 0x1234567);
    this.rngSpecial = mulberry32(base ^ 0x7654321);
    this.rngLook = mulberry32(base ^ 0x2468ace);
    this.strands = this.paths.map((path, idx) => ({
      idx, path, pearls: [], pushV: 0, rushLeft: this.rushCount(), energy: 0, combo: 0, comboT: 0, maxLead: 0, drained: 0,
      advanceLeft: 0,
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
    this.specialClock = -Math.round(this.level.specialEvery * 0.5);
    this.turnChain = 0;
    this.sweep = 0;
    this.wonBonus = 0;
    this.stats = { shots: 0, clears: 0, maxCombo: 0, gaps: 0, cleared: 0, chains: 0 };
    this.ammo = [this.rngAmmo() * this.level.colors | 0, this.rngAmmo() * this.level.colors | 0];
    this.ammoKind = [null, null];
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

  /**
   * The next pearl may fly once the last shot has played out: every insert, melt and chain reaction is
   * done. It need not wait for the strand's slow glide forward after a turn that cleared nothing (nor
   * the glide after the opening rush): a click then would feel ignored, and the guide shows where the
   * shot will land. The turn that shot starts resolves once the glide too has come to rest.
   */
  canFire(): boolean {
    if (this.phase !== 'play' || this.reload > 0 || this.shots.length) return false;
    if (this.turn === 'aim') return true;
    return this.turn === 'advance' && this.strands.every((st) => st.rushLeft === 0);
  }

  fire(): boolean {
    if (!this.canFire()) return false;
    const dx = Math.cos(this.aim), dy = Math.sin(this.aim);
    const color = this.ammo[0];
    const hit = this.probe(this.aim);
    const target = hit ? this.strands[hit.strand].pearls[hit.index] : null;
    const lock = hit && target ? { strand: hit.strand, id: target.id, ahead: hit.ahead, ox: hit.x - target.x, oy: hit.y - target.y } : null;
    this.shots.push({
      id: this.nextId++, x: dx * CLASP_R * 0.5, y: dy * CLASP_R * 0.5, dx, dy, color, special: this.ammoKind[0], lock, speed: SHOT_SPEED, crossings: 0,
      band: this.strands.map(() => false), q: randQuat(this.rngLook), dist: 0,
    });
    this.ammo[0] = this.ammo[1];
    this.ammoKind[0] = this.ammoKind[1];
    this.ammo[1] = this.pickAmmo();
    this.ammoKind[1] = this.pickSpecial();
    this.turnChain = 0;
    this.reload = RELOAD;
    this.stats.shots++;
    this.turn = 'resolve';
    this.turnCleared = false;
    this.onTurn();
    this.events.push({ type: 'shoot', color, angle: this.aim });
    return true;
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
      id: this.nextId++, color, s, ps: s, v: 0, w: 1, ins: 1, fx: 0, fy: 0, fire: false,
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
        target = Math.sign(st.advanceLeft) * Math.min(ADVANCE_SPEED, Math.sqrt(2 * ADVANCE_DECEL * a) + 0.08 * PEARL_D);
      }
      const rate = st.rushLeft > 0 || draining ? 12 : 6;
      st.pushV += (target - st.pushV) * Math.min(1, dt * rate);
      if (gliding) {
        if (st.advanceLeft > 0) st.pushV = Math.max(0, Math.min(st.pushV, st.advanceLeft / dt));
        else if (st.advanceLeft < 0) st.pushV = Math.min(0, Math.max(st.pushV, st.advanceLeft / dt));
        else st.pushV = 0;
      }
      st.energy += (Math.min(1, Math.abs(st.pushV) / (1.2 * PEARL_D)) - st.energy) * Math.min(1, dt * 3);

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
      // (a strand emptied mid-glide has nothing left to move: its glide is over, or the turn would never end)
      if (ps.length === 0) { if (gliding) { st.advanceLeft = 0; st.pushV = 0; } continue; }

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
    if (this.shots.length) return false;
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
      // a chain reaction has played out: its bonus, growing with the square of its length
      if (this.turnChain >= 2) {
        const n = this.turnChain;
        const bonus = (CHAIN_BONUS * (n - 1) * n) / 2;
        this.addScore(bonus);
        this.stats.chains++;
        this.events.push({ type: 'chain', stages: n, bonus, x: this.chainAt[0], y: this.chainAt[1] });
      }
      this.turnChain = 0;
      const dist = this.turnCleared ? 0 : this.level.advance * PEARL_D * this.pace;
      if (dist > 0 && this.pearlCount() > 0) {
        for (const st of this.strands) if (st.pearls.length) st.advanceLeft = dist;
        this.turn = 'advance';
        this.events.push({ type: 'advance', distance: dist / PEARL_D });
        return;
      }
    }
    this.turn = 'aim';
    this.events.push({ type: 'ready' });
  }

  /** A shot was fired. */
  private onTurn() {
    this.turns++;
  }

  /**
   * Melt the set ps[a..b]. A fire pearl in it bursts, taking one more pearl from each side (one more
   * per fire pearl; a fire pearl caught in a burst bursts in turn). Pearls score PEARL_POINTS each,
   * times the chain stage.
   */
  private removeRange(st: Strand, a: number, b: number, combo: number, cause: 'shot' | 'combo') {
    const ps = st.pearls;
    const set0 = a, set1 = b;
    const bursts: Pearl[] = [];
    for (let fired = 0; ;) {
      let fires = 0;
      for (let k = a; k <= b; k++) if (ps[k].fire) fires++;
      if (fires === fired) break;
      for (let m = fired; m < fires; m++) {
        if (a > 0 && ps[a].s - ps[a - 1].s <= FIRE_REACH) a--;
        if (b + 1 < ps.length && ps[b + 1].s - ps[b].s <= FIRE_REACH) b++;
      }
      fired = fires;
    }
    for (let k = a; k <= b; k++) if (ps[k].fire) bursts.push(ps[k]);
    const removed = ps.splice(a, b - a + 1);
    const n = removed.length;
    const base = PEARL_POINTS * n * combo;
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
    if (combo >= this.turnChain) { this.turnChain = combo; this.chainAt = [cx, cy]; }
    for (const p of bursts) this.events.push({ type: 'burst', x: p.x, y: p.y, strand: st.idx });
    this.events.push({
      type: 'clear', strand: st.idx, combo, score, x: cx, y: cy, cause,
      pearls: removed.map((p, i) => ({ x: p.x, y: p.y, z: p.z, color: p.color, q: p.q, fire: p.fire, burst: a + i < set0 || a + i > set1 })),
    });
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
        if (sh.lock) {
          // follow the pearl it was aimed at (it may be gliding); lose the lock if that pearl is gone
          const L = sh.lock;
          const t = this.strands[L.strand].pearls.find((p) => p.id === L.id);
          if (!t) sh.lock = null;
          else {
            const ax = t.x + L.ox - sh.x, ay = t.y + L.oy - sh.y;
            const d = Math.hypot(ax, ay);
            if (d > PEARL_R * 0.5) { sh.dx = ax / d; sh.dy = ay / d; }
          }
        }
        sh.x += sh.dx * ds;
        sh.y += sh.dy * ds;
        sh.dist += ds;
        sh.q = qroll(sh.q, -sh.dy, sh.dx, ds / PEARL_R);
        const hit = this.hitTest(sh.x, sh.y);
        if (hit) {
          const L = sh.lock;
          const onTarget = L && hit.strand === L.strand && this.strands[L.strand].pearls[hit.index].id === L.id;
          this.insert(sh, hit.strand, hit.index, onTarget ? L.ahead : hit.ahead);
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
        if (Math.abs(sh.x) > Math.max(1.2, this.field.hx + 0.2) || Math.abs(sh.y) > Math.max(1.2, this.field.hy + 0.2)) {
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
    // a rainbow pearl takes the colour of the pearl it touched
    const color = sh.special === 'wild' ? hitP.color : sh.color;
    const p = this.newPearl(color, 0);
    p.fire = sh.special === 'fire';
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
    if (sh.special === 'wild') this.events.push({ type: 'wild', x: sh.x, y: sh.y, color });
    this.events.push({ type: 'insert', x: sh.x, y: sh.y, color, strand: si, id: p.id });
  }

  // ------------------------------------------------------------------ ammo, end of level

  private pickAmmo(): number {
    const on = [...this.colorsOnBoard()].sort((a, b) => a - b);
    if (on.length === 0) return (this.rngAmmo() * this.level.colors) | 0;
    return on[(this.rngAmmo() * on.length) | 0];
  }

  /** Now and then the pearl coming to the next slot is a special one. */
  private pickSpecial(): Special | null {
    const lv = this.level;
    if (!lv.specialEvery || !lv.specials.length || ++this.specialClock < lv.specialEvery) return null;
    this.specialClock = -Math.floor(this.rngSpecial() * lv.specialEvery * 0.4);
    const kind = lv.specials[(this.rngSpecial() * lv.specials.length) | 0];
    this.events.push({ type: 'special', kind });
    return kind;
  }

  private rerollAmmo() {
    const on = this.colorsOnBoard();
    if (on.size === 0) return;
    // (a rainbow pearl has no colour of its own to lose)
    for (let i = 0; i < 2; i++) if (this.ammoKind[i] !== 'wild' && !on.has(this.ammo[i])) this.ammo[i] = this.pickAmmo();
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
  insertColor(strand: number, index: number, ahead: boolean, color: number, crossings = 0, special: Special | null = null) {
    const p = this.strands[strand].pearls[index];
    this.insert({
      id: this.nextId++, x: p.x, y: p.y, dx: 0, dy: 0, color, special, lock: null, speed: 0, crossings, band: [], q: [0, 0, 0, 1], dist: 0,
    }, strand, index, ahead);
    this.turn = 'resolve';
    this.turnCleared = false;
    this.turnChain = 0;
  }

  // ------------------------------------------------------------------ snapshot (debug / tests)

  snapshot() {
    return {
      level: this.levelIdx, name: this.level.name, phase: this.phase, turn: this.turn, turns: this.turns, t: +this.t.toFixed(3), score: this.score, lives: this.lives,
      gauge: +this.gauge.toFixed(1), quota: this.level.quota, sealed: this.sealed, ammo: [...this.ammo], ammoKind: [...this.ammoKind], aim: +this.aim.toFixed(3),
      shots: this.shots.length, danger: +this.danger().toFixed(3), streak: this.streak,
      strands: this.strands.map((s) => ({
        pearls: s.pearls.length, pushV: +(s.pushV / PEARL_D).toFixed(2), rushLeft: s.rushLeft, advanceLeft: +(s.advanceLeft / PEARL_D).toFixed(2),
        lead: s.pearls.length ? +(s.pearls[s.pearls.length - 1].s / s.path.length).toFixed(3) : 0,
        colors: s.pearls.map((p) => p.color).join(''),
      })),
      stats: { ...this.stats },
    };
  }
}
