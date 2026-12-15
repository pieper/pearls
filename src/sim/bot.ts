// A greedy player: tries candidate aim angles (and the swapped pearl), reads where each shot would
// land with the simulation's own probe, and scores the run it would make, weighting pearls near the
// goal. Used by the balance tool and by the debug autoplay.

import type { Sim } from './sim';
import { PEARL_R } from './path';

export interface BotChoice { angle: number; swap: boolean; score: number; run: number }

function runIfInserted(sim: Sim, strand: number, index: number, ahead: boolean, color: number): number {
  const ps = sim.strands[strand].pearls;
  // the new pearl sits between left and right
  const left = ahead ? index : index - 1;
  const right = ahead ? index + 1 : index;
  let run = 1;
  for (let i = left; i >= 0 && ps[i].color === color; i--) {
    if (i < left && ps[i + 1].s - ps[i].s > PEARL_R * (ps[i].w + ps[i + 1].w) + 0.002) break;
    run++;
  }
  for (let i = right; i < ps.length && ps[i].color === color; i++) {
    if (i > right && ps[i].s - ps[i - 1].s > PEARL_R * (ps[i].w + ps[i - 1].w) + 0.002) break;
    run++;
  }
  return run;
}

export function choose(sim: Sim, rnd: () => number, samples = 120, skill = 1): BotChoice {
  let best: BotChoice = { angle: sim.aim, swap: false, score: -Infinity, run: 0 };
  for (const swap of [false, true]) {
    const color = sim.ammo[swap ? 1 : 0];
    for (let i = 0; i < samples; i++) {
      const a = ((i + rnd() * 0.8) / samples) * Math.PI * 2;
      const hit = sim.probe(a);
      if (!hit) continue;
      const st = sim.strands[hit.strand];
      const p = st.pearls[hit.index];
      const run = runIfInserted(sim, hit.strand, hit.index, hit.ahead, color);
      const danger = p.s / st.path.length;
      let score = (run >= 3 ? 10 + run * 2 : run === 2 ? 3 : 0) * (1 + 2.5 * danger * danger) + (p.charm ? 4 : 0);
      score += rnd() * (1.5 / skill) - (swap ? 0.3 : 0);
      if (score > best.score) best = { angle: a, swap, score, run };
    }
  }
  return best;
}
