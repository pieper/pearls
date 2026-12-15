import { describe, expect, it } from 'vitest';
import { HALL_SIZE, Records, gradeFor, type KV, type RecordEvent } from '../src/records';

function store(init?: unknown): KV & { v: unknown } {
  const s = { v: init === undefined ? undefined : JSON.parse(JSON.stringify(init)), get() { return s.v === undefined ? undefined : JSON.parse(JSON.stringify(s.v)); }, set(v: unknown) { s.v = JSON.parse(JSON.stringify(v)); } };
  return s;
}
let clock = 1000;
const now = () => ++clock;
const types = (ev: RecordEvent[]) => ev.map((e) => e.type);

function play(rec: Records, scores: number[], level = 0) {
  const ev: RecordEvent[] = [];
  rec.startLevel(level);
  for (const s of scores) ev.push(...rec.score(s, level, s));
  return ev;
}

describe('records', () => {
  it('keeps a hall of the best runs, best first, at most HALL_SIZE', () => {
    const kv = store();
    const rec = new Records(kv, 0, now);
    for (let i = 1; i <= HALL_SIZE + 3; i++) { rec.startRun(0); play(rec, [i * 100]); rec.endRun(); }
    const hall = rec.hall();
    expect(hall.length).toBe(HALL_SIZE);
    expect(hall[0].score).toBe((HALL_SIZE + 3) * 100);
    expect(hall.map((r) => r.score)).toEqual([...hall.map((r) => r.score)].sort((a, b) => b - a));
    // and it survives a reload
    expect(new Records(kv, 0, now).hall().map((r) => r.score)).toEqual(hall.map((r) => r.score));
  });

  it('seeds the hall from the old single best score', () => {
    const rec = new Records(store(), 4321, now);
    expect(rec.hall()[0].score).toBe(4321);
    expect(rec.best).toBe(4321);
  });

  it('marks the moment the best is passed, once, then improves the cut, then sets a diamond', () => {
    const rec = new Records(store(), 0, now);
    rec.startRun(0); play(rec, [1000]); rec.endRun();
    rec.startRun(0);
    expect(rec.best).toBe(1000);
    const ev = play(rec, [500, 900, 1050, 1080, 1150, 1300]);
    expect(types(ev).filter((t) => t === 'best')).toHaveLength(1);
    expect(ev.filter((e) => e.type === 'cut').map((e) => (e as any).grade)).toEqual([1, 2]);
    const sum = rec.endRun()!;
    expect(sum.newBest).toBe(true);
    expect(sum.rank).toBe(1);
    expect(sum.jewels.find((j) => j.kind === 'diamond')?.grade).toBe(2);
    expect(rec.best).toBe(1300);
  });

  it('a run is recorded at its peak, even if a lost life lowers the running score', () => {
    const rec = new Records(store(), 0, now);
    rec.startRun(0); play(rec, [800, 1200, 700]);
    expect(rec.endRun()!.score).toBe(1200);
  });

  it('notes climbing past other runs in the hall', () => {
    const rec = new Records(store(), 0, now);
    for (const s of [3000, 2000, 1000]) { rec.startRun(0); play(rec, [s]); rec.endRun(); }
    rec.startRun(0);
    const ev = play(rec, [500, 1500, 2500]);
    expect(ev.filter((e) => e.type === 'rank').map((e) => (e as any).rank)).toEqual([3, 2]);
  });

  it('a level gives a seed pearl the first time, then a gem cut by the margin', () => {
    const rec = new Records(store(), 0, now);
    const info = { firstTry: false, thrift: 0, gaps: 0, last: false, name: 'First Light' };
    rec.startRun(0); rec.startLevel(0);
    expect(rec.levelWon(0, 1000, info).map((e) => (e as any).jewel.kind)).toEqual(['pearl']);
    rec.startLevel(0);
    expect(rec.levelBest).toBe(1000);
    const passed = rec.score(1200, 0, 1200);
    expect(types(passed)).toContain('levelPassed');
    const gem = rec.levelWon(0, 1300, info)[0] as any;
    expect(gem.jewel.kind).toBe('topaz');
    expect(gem.jewel.grade).toBe(gradeFor(0.3));
    // not beating it gives nothing
    rec.startLevel(0);
    expect(rec.levelWon(0, 900, info)).toEqual([]);
  });

  it('hidden treasures are found once a run', () => {
    const rec = new Records(store(), 0, now);
    rec.startRun(0);
    expect(rec.chain(4, 0)).toEqual([]);
    expect(rec.chain(5, 0)).toHaveLength(1);
    expect(rec.chain(6, 0)).toEqual([]);
    rec.endRun(); rec.startRun(0);
    expect(rec.chain(5, 0)).toHaveLength(1);
  });

  it('a run left open when the page closed is closed on the next visit, with its diamond', () => {
    const kv = store();
    const a = new Records(kv, 0, now);
    a.startRun(0); play(a, [1000]); a.endRun();
    a.startRun(0); play(a, [1400]);   // the page closes here
    const b = new Records(kv, 0, now);
    expect(b.welcome.map((j) => j.kind)).toEqual(['diamond']);
    expect(b.hall()[0].score).toBe(1400);
    expect(b.hall().some((r) => r.open)).toBe(false);
  });

  it('shrugs off a damaged store', () => {
    expect(() => new Records(store('nonsense'), 0, now)).not.toThrow();
    expect(new Records(store({ runs: 'x', jewels: [null] }), 0, now).hall()).toEqual([]);
  });
});
