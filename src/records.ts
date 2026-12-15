// Personal records, kept in the browser: the Hall of Pearls (the best runs), each level's best score,
// and the jewel box. Pure logic over a tiny key-value store, so it can be unit-tested.
//
// The rewards follow what reliably moves people, and leave out what hooks them:
//   - anticipation and surprise: dopamine answers a reward that is better than expected and the run-up
//     to it, so the best to beat is always in view, and each jewel's cut depends on how far you beat it;
//   - a goal that keeps pulling: past your best, the diamond's cut still improves as the lead grows;
//   - competence: what is rewarded is skill (a better score, a long chain, a thrifty clean level);
//   - no chance: nothing here is random, there are no near-misses and nothing is taken away.
// A run's score in the hall is the highest it reached (a lost life takes that level's points off the
// running score, but not off the record of the run).

export type JewelKind =
  | 'diamond' | 'topaz' | 'emerald' | 'sapphire' | 'amethyst' | 'aquamarine' | 'pearl'
  | 'starSapphire' | 'alexandrite' | 'moonstone' | 'blackOpal';
export type Grade = 0 | 1 | 2;
export const GRADE_NAMES = ['polished', 'faceted', 'brilliant'] as const;

export interface Jewel { kind: JewelKind; grade: Grade; at: number; level: number; note: string }
export interface RunEntry {
  id: string;
  /** The highest score the run reached. */
  score: number;
  /** The furthest level index it reached. */
  level: number;
  at: number;
  /** Still in play (or the page was closed mid-run). */
  open?: boolean;
  /** The all-time best when it began. */
  bestBefore?: number;
}
interface Data { v: 1; runs: RunEntry[]; levelBest: number[]; jewels: Jewel[]; rises: Array<{ score: number; at: number }> }

export type RecordEvent =
  | { type: 'rank'; rank: number }
  | { type: 'best'; previous: number }
  | { type: 'cut'; grade: Grade; margin: number }
  | { type: 'levelPassed'; level: number; previous: number }
  | { type: 'jewel'; jewel: Jewel };

export interface RunSummary {
  score: number;
  rank: number;
  bestBefore: number;
  newBest: boolean;
  jewels: Jewel[];
  /** The all-time best as it rose, oldest first. */
  rises: Array<{ score: number; at: number }>;
  runs: number;
}

export interface KV { get(): unknown; set(v: unknown): void }

/** The hall keeps this many runs. */
export const HALL_SIZE = 10;
/** A level's gem, by level: the jewel colours of the pearls. */
const LEVEL_GEMS: JewelKind[] = ['topaz', 'emerald', 'sapphire', 'amethyst', 'aquamarine'];
export const levelGem = (level: number): JewelKind => LEVEL_GEMS[level % LEVEL_GEMS.length];
/** The cut a lead earns: under 10 % polished, under 25 % faceted, then brilliant. */
export const gradeFor = (margin: number): Grade => (margin >= 0.25 ? 2 : margin >= 0.1 ? 1 : 0);
/** Hidden treasures, each found at most once a run. */
const HIDDEN: JewelKind[] = ['starSapphire', 'alexandrite', 'moonstone', 'blackOpal'];
export const isHidden = (k: JewelKind) => HIDDEN.includes(k);

const empty = (): Data => ({ v: 1, runs: [], levelBest: [], jewels: [], rises: [] });

export class Records {
  private d: Data;
  private run: RunEntry | null = null;
  private passedBest = false;
  private cut: Grade = 0;
  private levelIdx = -1;
  private levelBefore = 0;
  private levelPassed = false;
  private haul: Jewel[] = [];
  private found = new Set<JewelKind>();
  /** Jewels set while the game was away (a run closed by leaving the page). */
  readonly welcome: Jewel[] = [];

  constructor(private kv: KV, legacyBest = 0, private now: () => number = () => Date.now()) {
    this.d = Records.parse(kv.get());
    if (!this.d.runs.length && legacyBest > 0) {
      // keep the best score from before the hall existed
      this.d.runs.push({ id: 'legacy', score: legacyBest, level: 0, at: now() });
      this.d.rises.push({ score: legacyBest, at: now() });
    }
    // a run left open when the page closed: close it now, and set its diamond if it earned one
    for (const r of this.d.runs) {
      if (!r.open) continue;
      r.open = false;
      const b = r.bestBefore ?? 0;
      if (b > 0 && r.score > b) this.welcome.push(this.award('diamond', gradeFor((r.score - b) / b), r.level, `a new best, ${fmt(r.score)}`));
    }
    this.save();
  }

  private static parse(raw: unknown): Data {
    const d = empty();
    if (!raw || typeof raw !== 'object') return d;
    const o = raw as Partial<Data>;
    if (Array.isArray(o.runs)) d.runs = o.runs.filter((r) => r && typeof r.score === 'number').slice(0, HALL_SIZE);
    if (Array.isArray(o.levelBest)) d.levelBest = o.levelBest.map((x) => (typeof x === 'number' ? x : 0));
    if (Array.isArray(o.jewels)) d.jewels = o.jewels.filter((j) => j && typeof j.kind === 'string');
    if (Array.isArray(o.rises)) d.rises = o.rises.filter((r) => r && typeof r.score === 'number');
    d.runs.sort((a, b) => b.score - a.score);
    return d;
  }

  private save() { this.kv.set(this.d); }

  private award(kind: JewelKind, grade: Grade, level: number, note: string): Jewel {
    const j: Jewel = { kind, grade, at: this.now(), level, note };
    this.d.jewels.push(j);
    return j;
  }

  // ------------------------------------------------------------------ reading

  /** The best to beat: the all-time best when this run began (or now, between runs). */
  get best(): number { return this.run ? this.run.bestBefore ?? 0 : this.top(); }
  get inRun(): boolean { return !!this.run; }
  get passed(): boolean { return this.passedBest; }
  get grade(): Grade { return this.cut; }
  get levelBest(): number { return this.levelBefore; }
  get levelBeaten(): boolean { return this.levelPassed; }
  get jewels(): readonly Jewel[] { return this.d.jewels; }
  get runHaul(): readonly Jewel[] { return this.haul; }
  bestOfLevel(i: number) { return this.d.levelBest[i] ?? 0; }

  private top(): number { return this.d.runs.find((r) => r !== this.run)?.score ?? 0; }

  /** The hall, best first; `current` marks this run. */
  hall(): Array<RunEntry & { rank: number; current: boolean }> {
    return this.d.runs.map((r, i) => ({ ...r, rank: i + 1, current: r === this.run }));
  }

  /** This run's place in the hall (1 = best), or 0 if it is not in it. */
  rank(): number { return this.run ? this.d.runs.indexOf(this.run) + 1 : 0; }

  counts(): Partial<Record<JewelKind, number>> {
    const c: Partial<Record<JewelKind, number>> = {};
    for (const j of this.d.jewels) c[j.kind] = (c[j.kind] ?? 0) + 1;
    return c;
  }

  // ------------------------------------------------------------------ a run

  startRun(level: number) {
    if (this.run) this.endRun();
    const bestBefore = this.top();
    this.run = { id: `${this.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`, score: 0, level, at: this.now(), open: true, bestBefore };
    this.passedBest = false;
    this.cut = 0;
    this.haul = [];
    this.found.clear();
  }

  /** A level begins (or begins again): its best so far is the one to beat. */
  startLevel(level: number) {
    this.levelIdx = level;
    this.levelBefore = this.d.levelBest[level] ?? 0;
    this.levelPassed = false;
  }

  /** The running score changed. Returns the moments it made. */
  score(score: number, level: number, levelScore: number): RecordEvent[] {
    const r = this.run;
    if (!r) return [];
    const ev: RecordEvent[] = [];
    r.level = Math.max(r.level, level);
    if (score > r.score) {
      // runs this one has just overtaken
      const overtook = this.d.runs.some((x) => x !== r && x.score >= r.score && x.score < score);
      r.score = score;
      if (!this.d.runs.includes(r)) this.d.runs.push(r);
      this.d.runs.sort((a, b) => b.score - a.score);
      if (this.d.runs.length > HALL_SIZE) this.d.runs.splice(HALL_SIZE);
      const now = this.rank();
      const b = r.bestBefore ?? 0;
      if (b > 0 && !this.passedBest && score > b) {
        this.passedBest = true;
        this.d.rises.push({ score, at: this.now() });
        ev.push({ type: 'best', previous: b });
      } else if (now && overtook) {
        ev.push({ type: 'rank', rank: now });
      }
      if (this.passedBest) {
        this.d.rises[this.d.rises.length - 1].score = score;
        const margin = (score - b) / b;
        const g = gradeFor(margin);
        if (g > this.cut) { this.cut = g; ev.push({ type: 'cut', grade: g, margin }); }
      }
    }
    if (level === this.levelIdx && this.levelBefore > 0 && !this.levelPassed && levelScore > this.levelBefore) {
      this.levelPassed = true;
      ev.push({ type: 'levelPassed', level, previous: this.levelBefore });
    }
    this.save();
    return ev;
  }

  private hidden(kind: JewelKind, level: number, note: string): RecordEvent[] {
    if (this.found.has(kind)) return [];
    this.found.add(kind);
    const j = this.award(kind, 2, level, note);
    this.haul.push(j);
    this.save();
    return [{ type: 'jewel', jewel: j }];
  }

  /** A chain reaction reached this stage. */
  chain(combo: number, level: number): RecordEvent[] {
    return this.run && combo >= 5 ? this.hidden('starSapphire', level, `a chain of ${combo}`) : [];
  }

  /** A level was won. Its jewels: a seed pearl the first time, then a gem cut by how far its best was beaten. */
  levelWon(level: number, levelScore: number, info: { firstTry: boolean; thrift: number; gaps: number; last: boolean; name: string }): RecordEvent[] {
    if (!this.run) return [];
    const ev: RecordEvent[] = [];
    const before = this.d.levelBest[level] ?? 0;
    if (levelScore > before) {
      while (this.d.levelBest.length <= level) this.d.levelBest.push(0);
      this.d.levelBest[level] = levelScore;
      const j = before === 0
        ? this.award('pearl', 0, level, `${info.name}, bound for the first time`)
        : this.award(levelGem(level), gradeFor((levelScore - before) / before), level, `a new best on ${info.name}, ${fmt(levelScore)}`);
      this.haul.push(j);
      ev.push({ type: 'jewel', jewel: j });
    }
    this.save();
    if (info.firstTry && info.thrift > 0) ev.push(...this.hidden('alexandrite', level, `${info.name}, first try with shots to spare`));
    if (info.gaps >= 3) ev.push(...this.hidden('moonstone', level, `${info.gaps} gap shots on ${info.name}`));
    if (info.last) ev.push(...this.hidden('blackOpal', level, `the last level bound`));
    return ev;
  }

  /** The run is over (or abandoned). Sets its diamond if it beat the best. */
  endRun(): RunSummary | null {
    const r = this.run;
    if (!r) return null;
    this.run = null;
    r.open = false;
    const b = r.bestBefore ?? 0;
    const newBest = b > 0 && r.score > b;
    if (newBest) this.haul.push(this.award('diamond', gradeFor((r.score - b) / b), r.level, `a new best, ${fmt(r.score)}`));
    const rank = this.d.runs.indexOf(r) + 1;
    // a run that scored nothing leaves no trace
    if (r.score <= 0 && rank) this.d.runs.splice(rank - 1, 1);
    this.save();
    return { score: r.score, rank, bestBefore: b, newBest, jewels: this.haul.slice(), rises: this.d.rises.slice(), runs: this.d.runs.length };
  }
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
