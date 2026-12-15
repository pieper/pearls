// Balance: bots play every level headless over many seeds and report how often they win, how long it
// takes and how close the strand came to the abyss. Two players:
//   careful — reads every angle and both pearls each turn (a patient player in a turn-based game)
//   casual  — notices only a few of the openings, aims a little loosely
// Each attempt is one life: a drain is a loss.
//
//   npm run balance                        all levels, 16 seeds
//   npm run balance -- --seeds 40 --levels 1-3 --who careful

import { fieldFor } from '../../src/sim/tracks';
import { choose } from '../../src/sim/bot';
import { LEVELS } from '../../src/sim/levels';
import { mulberry32 } from '../../src/sim/rng';
import { Sim } from '../../src/sim/sim';

const args = process.argv.slice(2);
const flag = (name: string, dflt: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const seeds = Number(flag('seeds', '16'));
const [l0, l1] = flag('levels', `1-${LEVELS.length}`).split('-').map(Number);
const who = flag('who', 'both');
// --field <aspect>: play on a touch screen's field (e.g. 1.6 for a phone held upright)
const fieldArg = flag('field', '');
const field = fieldArg ? fieldFor(Number(fieldArg)) : undefined;

interface Player { name: string; samples: number; skill: number; jitter: number }
const PLAYERS: Player[] = [
  { name: 'careful', samples: 120, skill: 1, jitter: 0 },
  { name: 'casual', samples: 8, skill: 0.4, jitter: 0.025 },
].filter((p) => who === 'both' || p.name === who);

interface Result { won: boolean; turns: number; peak: number; score: number; maxCombo: number; progress: number }

function play(level: number, seed: number, P: Player): Result {
  const sim = new Sim({ seed, level, lives: 1, field });
  const rnd = mulberry32(seed * 7919 + 17);
  let peak = 0;
  for (let i = 0; i < 120 * 60 * 30; i++) {
    sim.step();
    sim.events.length = 0;
    if (sim.phase === 'won' || sim.phase === 'drain' || sim.phase === 'lost' || sim.phase === 'over') break;
    if (sim.canFire()) {
      peak = Math.max(peak, sim.danger());
      const c = choose(sim, rnd, P.samples, P.skill);
      if (c.swap) sim.swap();
      sim.setAim(c.angle + (rnd() * 2 - 1) * P.jitter);
      sim.fire();
    }
  }
  return {
    won: sim.phase === 'won', turns: sim.turns, peak, score: sim.score, maxCombo: sim.stats.maxCombo,
    progress: Math.min(1, sim.gauge / sim.level.quota),
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const t0 = Date.now();
console.log(`seeds ${seeds}, one life per attempt\n`);
console.log('level                    player   win   turns  peak  gauge  combo');
for (let L = l0 - 1; L < l1; L++) {
  for (const P of PLAYERS) {
    const rs: Result[] = [];
    for (let s = 1; s <= seeds; s++) rs.push(play(L, s * 1013 + L, P));
    const win = rs.filter((r) => r.won).length / rs.length;
    console.log(
      `${String(L + 1).padStart(2)} ${LEVELS[L].name.padEnd(21)} ${P.name.padEnd(8)} ${(win * 100).toFixed(0).padStart(3)}%  ${mean(rs.map((r) => r.turns)).toFixed(0).padStart(5)}  ${mean(rs.map((r) => r.peak)).toFixed(2)}  ${(mean(rs.map((r) => r.progress)) * 100).toFixed(0).padStart(4)}%  ${mean(rs.map((r) => r.maxCombo)).toFixed(1)}`,
    );
  }
}
console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`);
