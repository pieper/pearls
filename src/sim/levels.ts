// The level table: one track per level plus the tuning knobs researched from the genre, adapted to
// turns. Distances are in pearl diameters (D); the quota is pearls cleared to fill the spell gauge.
// Tuned with the balance bots (npm run balance): a careful player should feel the strand creep close
// from the first level, and a relaxed one should find the later levels a real contest.

/**
 * Special pearls come to the clasp now and then (shown in the next-pearl slot first, so you can plan):
 *   wild — a rainbow-striped pearl that takes the colour of the first pearl it touches
 *   fire — a coloured pearl with an ember at its heart: when a set it belongs to melts, it bursts and
 *          takes one more pearl from each side of the set. That can join two pearls that match (a chain
 *          reaction) or part a pair that would have (no chain): where you set it matters.
 * A fire pearl that makes no set stays in the strand, still armed.
 */
export type Special = 'wild' | 'fire';

/** Names shown to the player, with a short gloss (shown the first time each appears in a game). */
export const SPECIAL_INFO: Record<Special, { name: string; gloss: string }> = {
  wild: { name: 'Rainbow pearl', gloss: 'it takes the colour of the first pearl it touches' },
  fire: { name: 'Fire pearl', gloss: 'when its set melts it bursts, taking one more pearl from each side' },
};

export interface LevelDef {
  name: string;
  track: string;
  rot?: number;
  mirror?: boolean;
  /** Pearl colours in play (4..6). */
  colors: number;
  /** Pearls that rush in at the start (per strand) before the strand comes to rest. */
  rush: number;
  /** How far the strand glides forward after a turn that cleared nothing, D. */
  advance: number;
  /** Pearls to clear (combo-weighted) to fill the spell gauge and seal the source. */
  quota: number;
  /** Probability a new pearl repeats the previous colour (runs of 2-3 to aim for). */
  repeat: number;
  /** Shots between special pearls coming to the clasp (0 = none), and which may come. */
  specialEvery: number;
  specials: Special[];
  /** Par in shots for the thrift bonus. */
  par: number;
}

const BOTH: Special[] = ['wild', 'fire'];

export const LEVELS: LevelDef[] = [
  { name: 'First Light', track: 'spiral', colors: 4, rush: 44, advance: 2.6, quota: 80, repeat: 0.28, specialEvery: 10, specials: ['wild'], par: 53 },
  { name: 'The Hairpin', track: 'hairpin', colors: 4, rush: 46, advance: 2.6, quota: 88, repeat: 0.27, specialEvery: 9, specials: BOTH, par: 63 },
  { name: 'The Serpent', track: 'serpent', colors: 5, rush: 34, advance: 2.4, quota: 90, repeat: 0.32, specialEvery: 8, specials: BOTH, par: 70 },
  { name: 'The Rose Window', track: 'rosette', colors: 5, rush: 28, advance: 1.4, quota: 96, repeat: 0.32, specialEvery: 8, specials: BOTH, par: 65 },
  { name: 'The Twins', track: 'twin', colors: 5, rush: 20, advance: 1.6, quota: 104, repeat: 0.32, specialEvery: 6, specials: BOTH, par: 82 },
  { name: 'The Crossing', track: 'crossing', colors: 5, rush: 30, advance: 1.8, quota: 112, repeat: 0.3, specialEvery: 8, specials: BOTH, par: 75 },
  { name: 'Evening Spiral', track: 'spiral', rot: Math.PI / 2, mirror: true, colors: 6, rush: 34, advance: 2.4, quota: 120, repeat: 0.29, specialEvery: 8, specials: BOTH, par: 88 },
  { name: 'Moonlit Hairpin', track: 'hairpin', rot: Math.PI, colors: 6, rush: 36, advance: 2.6, quota: 130, repeat: 0.28, specialEvery: 8, specials: BOTH, par: 104 },
  { name: 'Coiled Serpent', track: 'serpent', rot: Math.PI / 2, mirror: true, colors: 6, rush: 38, advance: 2.0, quota: 140, repeat: 0.28, specialEvery: 8, specials: BOTH, par: 110 },
  { name: 'Twin Moons', track: 'twin', mirror: true, colors: 6, rush: 24, advance: 1.4, quota: 156, repeat: 0.26, specialEvery: 6, specials: BOTH, par: 120 },
];
