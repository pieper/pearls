// A greedy player: tries candidate aim angles for the pearl in the clasp, reads where each shot would
// land with the simulation's own probe, and scores the run it would make, weighting pearls near the
// goal. It looks one step into a chain reaction (do the pearls either side of the melted set match?),
// knows a rainbow pearl takes the colour it touches, and that a fire pearl's burst takes a neighbour
// from each side. Used by the balance tool and by the debug autoplay.

import type { Pearl, Sim } from './sim';
import { FIRE_REACH } from './sim';
import { PEARL_R } from './path';

export interface BotChoice { angle: number; score: number; run: number }

const touching = (a: Pearl, b: Pearl) => b.s - a.s <= PEARL_R * (a.w + b.w) + 0.002;

/** The set a pearl of `color` would make inserted beside ps[index]: its run length and the pearls either side. */
function runIfInserted(ps: Pearl[], index: number, ahead: boolean, color: number): { run: number; lo: number; hi: number } {
  // the new pearl sits between left and right
  const left = ahead ? index : index - 1;
  const right = ahead ? index + 1 : index;
  let run = 1, lo = left + 1, hi = right - 1;
  for (let i = left; i >= 0 && ps[i].color === color; i--) {
    if (i < left && !touching(ps[i], ps[i + 1])) break;
    run++; lo = i;
  }
  for (let i = right; i < ps.length && ps[i].color === color; i++) {
    if (i > right && !touching(ps[i - 1], ps[i])) break;
    run++; hi = i;
  }
  return { run, lo, hi };
}

/** After melting ps[lo..hi] (plus the fire's reach), would the pearls left either side match and pull together? */
function chainAfter(ps: Pearl[], lo: number, hi: number, fire: boolean): boolean {
  let a = lo - 1, b = hi + 1;
  if (fire) {
    if (a >= 0 && ps[a + 1] && ps[a + 1].s - ps[a].s <= FIRE_REACH) a--;
    if (b < ps.length && ps[b - 1] && ps[b].s - ps[b - 1].s <= FIRE_REACH) b++;
  }
  if (a < 0 || b >= ps.length || ps[a].color !== ps[b].color) return false;
  // the pair that meets must become a set: at least three of the colour in contact
  let n = 2;
  for (let i = a - 1; i >= 0 && ps[i].color === ps[a].color && touching(ps[i], ps[i + 1]); i--) n++;
  for (let i = b + 1; i < ps.length && ps[i].color === ps[b].color && touching(ps[i - 1], ps[i]); i++) n++;
  return n >= 3;
}

export function choose(sim: Sim, rnd: () => number, samples = 120, skill = 1): BotChoice {
  let best: BotChoice = { angle: sim.aim, score: -Infinity, run: 0 };
  const kind = sim.ammoKind[0];
  for (let i = 0; i < samples; i++) {
    const a = ((i + rnd() * 0.8) / samples) * Math.PI * 2;
    const hit = sim.probe(a);
    if (!hit) continue;
    const st = sim.strands[hit.strand];
    const ps = st.pearls;
    const p = ps[hit.index];
    const color = kind === 'wild' ? p.color : sim.ammo[0];
    const { run, lo, hi } = runIfInserted(ps, hit.index, hit.ahead, color);
    const danger = p.s / st.path.length;
    let score = (run >= 3 ? 10 + run * 2 : run === 2 ? 3 : 0) * (1 + 2.5 * danger * danger);
    if (run >= 3) {
      if (kind === 'fire') score += 4;
      // (lo..hi index the strand before the insert; the set spans them plus the new pearl)
      if (chainAfter(ps, lo, hi, kind === 'fire')) score += 14 * skill;
    }
    // a special pearl is worth keeping for a set
    if (kind && run < 3) score -= 4;
    score += rnd() * (1.5 / skill);
    if (score > best.score) best = { angle: a, score, run };
  }
  return best;
}
