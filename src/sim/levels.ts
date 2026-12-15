// The level table: one track per level plus the tuning knobs researched from the genre, adapted to
// turns. Distances are in pearl diameters (D); the quota is pearls cleared to fill the spell gauge.
// Tuned with the balance bots (npm run balance): a careful player should feel the strand creep close
// from the first level, and a relaxed one should find the later levels a real contest.

export type CharmKind = 'rewind' | 'stasis' | 'seer' | 'unravel';
export const CHARMS: CharmKind[] = ['rewind', 'stasis', 'seer', 'unravel'];

/** Latin spell names shown to the player, with a plain-English gloss. */
export const CHARM_INFO: Record<CharmKind, { name: string; gloss: string }> = {
  rewind: { name: 'Retrorsum', gloss: 'the strand recoils into the shell' },
  stasis: { name: 'Quies', gloss: 'the strand rests for three turns' },
  seer: { name: 'Oculus', gloss: 'true sight for five shots' },
  unravel: { name: 'Solve', gloss: 'nearby pearls dissolve' },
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
  /** Turns between charm pearls appearing (0 = none). */
  charmEvery: number;
  charms: CharmKind[];
  /** Par in shots for the thrift bonus. */
  par: number;
}

const ALL = CHARMS;

export const LEVELS: LevelDef[] = [
  { name: 'Première Lumière', track: 'spiral', colors: 4, rush: 44, advance: 2.6, quota: 80, repeat: 0.28, charmEvery: 0, charms: [], par: 53 },
  { name: 'L\'Épingle', track: 'hairpin', colors: 4, rush: 46, advance: 2.6, quota: 88, repeat: 0.27, charmEvery: 7, charms: ['seer', 'stasis'], par: 63 },
  { name: 'Le Serpent', track: 'serpent', colors: 5, rush: 34, advance: 2.4, quota: 90, repeat: 0.32, charmEvery: 7, charms: ['rewind', 'stasis', 'seer'], par: 70 },
  { name: 'La Rosace', track: 'rosette', colors: 5, rush: 30, advance: 1.8, quota: 96, repeat: 0.32, charmEvery: 6, charms: ALL, par: 65 },
  { name: 'Les Jumelles', track: 'twin', colors: 5, rush: 20, advance: 1.6, quota: 104, repeat: 0.32, charmEvery: 6, charms: ALL, par: 82 },
  { name: 'La Croisée', track: 'crossing', colors: 5, rush: 30, advance: 1.8, quota: 112, repeat: 0.3, charmEvery: 6, charms: ALL, par: 75 },
  { name: 'Spirale du Soir', track: 'spiral', rot: Math.PI / 2, mirror: true, colors: 6, rush: 34, advance: 2.4, quota: 120, repeat: 0.29, charmEvery: 6, charms: ALL, par: 88 },
  { name: 'Épingle de Lune', track: 'hairpin', rot: Math.PI, colors: 6, rush: 36, advance: 2.6, quota: 130, repeat: 0.28, charmEvery: 5, charms: ALL, par: 104 },
  { name: 'Serpent Lové', track: 'serpent', rot: Math.PI / 2, mirror: true, colors: 6, rush: 38, advance: 2.0, quota: 140, repeat: 0.28, charmEvery: 5, charms: ALL, par: 110 },
  { name: 'Lunes Jumelles', track: 'twin', mirror: true, colors: 6, rush: 24, advance: 1.4, quota: 156, repeat: 0.26, charmEvery: 5, charms: ALL, par: 120 },
];
