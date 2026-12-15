// The strand's "alive" motion: a travelling wave across the track and a gentle float.
// Shared by the renderer AND the shot hit tests, so what you see is exactly what you hit.

import { PEARL_D, PEARL_R } from './path';

const TAU = Math.PI * 2;
const K = TAU / (6.5 * PEARL_D);

/** Lateral offset (across the track, board units) and float height for a pearl at arc length s. */
export function alive(strand: number, s: number, t: number, energy: number): [number, number] {
  const ph = strand * 1.7;
  const amp = PEARL_D * (0.018 + 0.05 * energy);
  const lat = amp * (Math.sin(K * s - 2.4 * t + ph) * 0.8 + Math.sin(K * 0.43 * s + 1.1 * t + ph * 2.0) * 0.2);
  const z = PEARL_R * (0.16 + 0.07 * Math.sin(K * 0.7 * s - 1.3 * t + ph) + 0.05 * energy);
  return [lat, z];
}
