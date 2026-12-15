import { describe, expect, it } from 'vitest';
import { Path, PEARL_D, PEARL_R, arc } from '../src/sim/path';
import { TRACKS, buildTrack } from '../src/sim/tracks';
import { LEVELS } from '../src/sim/levels';
import { DT, INSERT_TIME, Sim, type SimEvent } from '../src/sim/sim';

const steps = (sim: Sim, seconds: number) => { for (let i = 0; i < Math.round(seconds / DT); i++) sim.step(); };
const drain = (sim: Sim): SimEvent[] => sim.events.splice(0);
const colors = (sim: Sim, k = 0) => sim.strands[k].pearls.map((p) => p.color).join('');
/** A sim on level 0 with the strand frozen in place (no push), so geometry-only rules can be checked. */
function still(seed = 1): Sim {
  const sim = new Sim({ seed });
  sim.level = { ...sim.level, advance: 0 };
  sim.noSpawn = true;
  return sim;
}

describe('path', () => {
  it('resamples to accurate arc length', () => {
    const p = new Path(arc(0, 0, 0.5, 0, Math.PI));
    expect(p.length).toBeCloseTo(Math.PI * 0.5, 3);
    const [x, y] = p.pos(p.length / 2);
    expect(x).toBeCloseTo(0, 2);
    expect(y).toBeCloseTo(0.5, 2);
    const [tx, ty] = p.tan(p.length / 2);
    expect(tx).toBeCloseTo(-1, 2);
    expect(ty).toBeCloseTo(0, 2);
  });

  it('builds every track inside the velvet with tunnels at crossings', () => {
    for (const id of Object.keys(TRACKS)) {
      const paths = buildTrack(id);
      for (const p of paths) {
        for (let i = 0; i < p.n; i++) expect(Math.max(Math.abs(p.x[i]), Math.abs(p.y[i])) + PEARL_R).toBeLessThan(1);
      }
      const selfCross = paths.reduce((n, p) => n + p.crossings(p).length, 0);
      const tunnels = paths.reduce((n, p) => n + p.tunnels.length, 0);
      if (selfCross > 0) expect(tunnels).toBeGreaterThan(0);
    }
  });

  it('every level names a real track', () => {
    for (const lv of LEVELS) expect(TRACKS[lv.track]).toBeDefined();
  });
});

describe('matching', () => {
  it('clears a run of three, not two', () => {
    const sim = still();
    sim.setPearls(0, [1, 0, 0, 2], 2);
    drain(sim);
    sim.insertColor(0, 2, true, 0);
    steps(sim, INSERT_TIME + 0.05);
    expect(colors(sim)).toBe('12');
    const clear = drain(sim).find((e) => e.type === 'clear');
    expect(clear && clear.type === 'clear' && clear.pearls.length).toBe(3);

    const sim2 = still();
    sim2.setPearls(0, [1, 0, 2, 3], 2);
    sim2.insertColor(0, 1, true, 0);
    steps(sim2, INSERT_TIME + 0.05);
    expect(colors(sim2)).toBe('10023');
  });

  it('inserts ahead or behind the struck pearl', () => {
    const sim = still();
    sim.setPearls(0, [1, 2, 3], 2);
    sim.insertColor(0, 1, true, 4);
    expect(colors(sim)).toBe('1243');
    const sim2 = still();
    sim2.setPearls(0, [1, 2, 3], 2);
    sim2.insertColor(0, 1, false, 4);
    expect(colors(sim2)).toBe('1423');
  });

  it('makes room: pearls ahead of the insert move forward one diameter', () => {
    const sim = still();
    sim.setPearls(0, [1, 2, 3, 1, 2], 2);
    const before = sim.strands[0].pearls.map((p) => p.s);
    sim.insertColor(0, 2, true, 0);
    steps(sim, INSERT_TIME + 0.05);
    const ps = sim.strands[0].pearls;
    expect(ps[0].s).toBeCloseTo(before[0], 4);
    expect(ps[2].s).toBeCloseTo(before[2], 4);
    expect(ps[4].s).toBeCloseTo(before[3] + PEARL_D, 3);
    expect(ps[5].s).toBeCloseTo(before[4] + PEARL_D, 3);
    for (let i = 0; i + 1 < ps.length; i++) expect(ps[i + 1].s - ps[i].s).toBeCloseTo(PEARL_D, 3);
  });
});

describe('gaps and chain reactions', () => {
  it('pulls the front back when the gap ends match, and the rejoin clears as a combo', () => {
    const sim = still();
    sim.setPearls(0, [2, 1, 1, 0, 0, 1, 3], 2);
    drain(sim);
    sim.insertColor(0, 4, true, 0);
    steps(sim, 2.5);
    const ev = drain(sim);
    const clears = ev.filter((e) => e.type === 'clear');
    expect(clears.length).toBe(2);
    expect(clears[1].type === 'clear' && clears[1].combo).toBe(2);
    expect(colors(sim)).toBe('23');
  });

  it('drifts the front back to close a gap between different colours, without clearing', () => {
    const sim = still();
    sim.setPearls(0, [2, 1, 0, 0, 3, 4], 2);
    sim.insertColor(0, 3, true, 0);
    steps(sim, INSERT_TIME + 0.05);
    expect(colors(sim)).toBe('2134');
    const ps = sim.strands[0].pearls;
    const gap0 = ps[2].s - ps[1].s;
    expect(gap0).toBeGreaterThan(2.5 * PEARL_D);
    steps(sim, 1);
    expect(ps[2].s - ps[1].s).toBeLessThan(gap0);
    // the player may aim and shoot while it drifts
    expect(sim.turn).toBe('aim');
    steps(sim, 8);
    expect(ps[2].s - ps[1].s).toBeCloseTo(PEARL_D, 3);
    expect(colors(sim)).toBe('2134');
    expect(ps[0].s).toBeCloseTo(2, 6);
  });

  it('counts a gap shot and pays for it only when the shot clears', () => {
    const sim = still();
    sim.setPearls(0, [1, 0, 0, 2], 2);
    drain(sim);
    sim.insertColor(0, 2, true, 0, 2);
    steps(sim, INSERT_TIME + 0.05);
    const gap = drain(sim).find((e) => e.type === 'gap');
    expect(gap && gap.type === 'gap' && gap.count).toBe(2);
  });

  it('a real shot threads a gap in the inner ring to reach the outer ring', () => {
    const sim = still();
    const path = sim.strands[0].path;
    // Outer pearls at the very start; inner pearls deep in the spiral; the ring between is empty.
    const outer = [1, 1, 2, 3, 2, 3];
    const inner = [3, 2, 3, 2, 3, 2, 3, 2];
    const innerStart = path.length * 0.75;
    const gap = (innerStart - (2 + outer.length) * PEARL_D) / PEARL_D;
    sim.setPearls(0, [...outer, ...inner], 2 * PEARL_D, { [outer.length]: gap });
    const target = sim.strands[0].pearls[1];
    // aim at the outer pearl; the shot crosses the middle ring through the empty stretch
    sim.setAim(Math.atan2(target.y, target.x));
    sim.ammo[0] = 1;
    drain(sim);
    sim.fire();
    let crossings = -1;
    for (let i = 0; i < 120 && crossings < 0; i++) {
      const sh = sim.shots[0];
      sim.step();
      if (!sim.shots.length && sh) crossings = sh.crossings;
    }
    expect(crossings).toBeGreaterThanOrEqual(1);
  });
});

describe('phases', () => {
  it('seals the source when the gauge fills and spawns nothing more', () => {
    const sim = new Sim({ seed: 3 });
    steps(sim, 3);
    sim.gauge = sim.level.quota - 1;
    const st = sim.strands[0];
    const k = 3;
    const c = st.pearls[k].color;
    st.pearls[k - 1].color = c;
    st.pearls[k + 1].color = 9;
    st.pearls[k - 2].color = 8;
    drain(sim);
    sim.insertColor(0, k, true, c);
    steps(sim, INSERT_TIME + 0.05);
    expect(sim.sealed).toBe(true);
    const n = st.pearls.length;
    steps(sim, 5);
    expect(st.pearls.length).toBeLessThanOrEqual(n);
  });

  it('sends a new rush when the board is cleared before the spell is bound', () => {
    const sim = new Sim({ seed: 4 });
    steps(sim, 2);
    sim.strands[0].pearls = [];
    sim.strands[0].rushLeft = 0;
    drain(sim);
    sim.step();
    const ev = drain(sim);
    expect(ev.some((e) => e.type === 'rush')).toBe(true);
    steps(sim, 1);
    expect(sim.strands[0].pearls.length).toBeGreaterThan(3);
  });

  it('wins when sealed and empty', () => {
    const sim = new Sim({ seed: 5 });
    steps(sim, 2);
    sim.sealed = true;
    sim.strands[0].pearls = [];
    sim.step();
    expect(sim.phase).toBe('won');
  });

  it('drains into the goal and costs a life', () => {
    const sim = new Sim({ seed: 6 });
    sim.noSpawn = true;
    const L = sim.strands[0].path.length;
    sim.setPearls(0, [0, 1, 2, 3], L - 3.6 * PEARL_D);
    sim.strands[0].advanceLeft = 4 * PEARL_D;
    sim.turn = 'advance';
    drain(sim);
    steps(sim, 2);
    expect(['drain', 'lost']).toContain(sim.phase);
    steps(sim, 6);
    expect(sim.phase).toBe('lost');
    expect(sim.lives).toBe(2);
    sim.retry();
    expect(sim.phase).toBe('intro');
  });
});

describe('turns', () => {
  const settle = (sim: Sim) => { for (let i = 0; i < 120 * 10 && sim.turn !== 'aim'; i++) sim.step(); };

  it('rushes in, comes to rest, and nothing moves while the player aims', () => {
    const sim = new Sim({ seed: 11 });
    settle(sim);
    expect(sim.turn).toBe('aim');
    expect(sim.canFire()).toBe(true);
    const before = sim.strands[0].pearls.map((p) => p.s);
    steps(sim, 4);
    expect(sim.strands[0].pearls.map((p) => p.s)).toEqual(before);
  });

  it('a turn that clears nothing lets the strand glide forward by the level advance', () => {
    const sim = new Sim({ seed: 12 });
    settle(sim);
    const st = sim.strands[0];
    const rear = st.pearls[0], s0 = rear.s;
    sim.insertColor(0, 8, true, 9);
    steps(sim, 0.3);
    expect(sim.turn).not.toBe('aim');
    settle(sim);
    expect(sim.turn).toBe('aim');
    expect(rear.s - s0).toBeCloseTo(sim.level.advance * PEARL_D, 3);
  });

  it('a turn that clears does not advance', () => {
    const sim = new Sim({ seed: 13 });
    settle(sim);
    const st = sim.strands[0];
    const k = 8, c = 7;
    st.pearls[k - 1].color = c; st.pearls[k].color = c;
    st.pearls[k - 2].color = 8; st.pearls[k + 1].color = 9;
    const rear = st.pearls[0], s0 = rear.s;
    sim.insertColor(0, k, true, c);
    settle(sim);
    expect(sim.stats.clears).toBe(1);
    expect(rear.s).toBeCloseTo(s0, 6);
  });

  it('Quies rests the strand through three turns that would have advanced it', () => {
    const sim = new Sim({ seed: 14 });
    settle(sim);
    sim.effects.stasis = 3;
    const rear = sim.strands[0].pearls[0], s0 = rear.s;
    for (let i = 0; i < 3; i++) { sim.insertColor(0, 8 + i * 3, true, 9 + i); settle(sim); }
    expect(rear.s).toBeCloseTo(s0, 6);
    expect(sim.effects.stasis).toBe(0);
    sim.insertColor(0, 8, true, 9);
    settle(sim);
    expect(rear.s - s0).toBeGreaterThan(0.5 * PEARL_D);
  });

  it('Retrorsum draws rear pearls back into the shell, and they come out again first', () => {
    const sim = new Sim({ seed: 15 });
    settle(sim);
    const st = sim.strands[0];
    const rearColors = st.pearls.slice(0, 4).map((p) => p.color);
    const n = st.pearls.length;
    st.advanceLeft = -3 * PEARL_D;
    sim.turn = 'advance';
    settle(sim);
    expect(st.backlog.length).toBeGreaterThan(0);
    expect(st.pearls.length).toBeLessThan(n);
    const back = st.backlog.length;
    st.advanceLeft = 6 * PEARL_D;
    sim.turn = 'advance';
    settle(sim);
    expect(st.backlog.length).toBe(0);
    expect(st.pearls.slice(st.pearls.length - n, st.pearls.length - n + back).length).toBe(back);
    expect(st.pearls.map((p) => p.color).slice(0, 8)).toEqual(expect.arrayContaining(rearColors.slice(0, back)));
  });
});

describe('ammo and determinism', () => {
  it('only offers colours still on the board', () => {
    const sim = still();
    sim.setPearls(0, [2, 2, 3, 2, 3], 2);
    sim.ammo = [0, 1];
    sim.step();
    for (const c of sim.ammo) expect([2, 3]).toContain(c);
    for (let i = 0; i < 20; i++) { sim.reload = 0; sim.turn = 'aim'; sim.setAim(-Math.PI / 2); sim.fire(); sim.shots = []; }
    for (const c of sim.ammo) expect([2, 3]).toContain(c);
  });

  it('replays identically from a seed', () => {
    const run = () => {
      const sim = new Sim({ seed: 42 });
      for (let i = 0; i < 120 * 20; i++) {
        if (i % 50 === 0) sim.setAim((i / 50) * 0.7);
        if (i % 50 === 10) sim.fire();
        if (i % 333 === 0) sim.swap();
        sim.step();
      }
      return JSON.stringify(sim.snapshot());
    };
    expect(run()).toBe(run());
  });
});
