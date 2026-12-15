// Track recipes. Every level picks one (optionally rotated/mirrored). A track is one or more
// strands (polylines in board space), each becoming a Path with its own source and goal.
// Self-crossings are found automatically and the later pass runs under a velvet bridge (tunnel).

import { Path, PEARL_D, PEARL_R, arc, catmull, join, line, spiral, transform, type V2 } from './path';

export interface TrackDef {
  id: string;
  name: string;
  strands: () => V2[][];
  /** Which pass of a crossing goes under the bridge. */
  under?: 'first' | 'second';
}

const TAU = Math.PI * 2;

/** Inward clockwise spiral, the genre's classic layout. */
const firstLight: TrackDef = {
  id: 'spiral',
  name: 'Première Lumière',
  strands: () => [spiral(0.92, 0.36, Math.PI * 0.75, Math.PI * 0.75 - TAU * 2.25)],
};

/**
 * Doubled-back double spiral: in from the rim, a hairpin, then back out between its own loops.
 * Neighbouring strands flow in opposite directions; the goal sits on the rim.
 */
const hairpin: TrackDef = {
  id: 'hairpin',
  name: 'L\'Épingle',
  strands: () => {
    const a0 = Math.PI / 2, rIn0 = 0.9, pitch = 0.34, turns = 1.5;
    const rIn = (th: number) => rIn0 - (pitch * th) / TAU;
    const thEnd = TAU * turns;
    const inbound = spiral(rIn(0), rIn(thEnd), a0, a0 - thEnd);
    // Hairpin: semicircle from r=rIn(thEnd) out to r=rIn(thEnd)+pitch/2 on the far side.
    const phi = a0 - thEnd;
    const u: V2 = [Math.cos(phi), Math.sin(phi)];
    const t: V2 = [Math.sin(phi), -Math.cos(phi)];
    const half = pitch / 4;
    const c: V2 = [u[0] * (rIn(thEnd) + half), u[1] * (rIn(thEnd) + half)];
    const pin: V2[] = [];
    for (let i = 0; i <= 24; i++) {
      const b = (Math.PI * i) / 24;
      pin.push([c[0] + half * (-u[0] * Math.cos(b) + t[0] * Math.sin(b)), c[1] + half * (-u[1] * Math.cos(b) + t[1] * Math.sin(b))]);
    }
    const thOut = Math.PI;
    const outbound = spiral(rIn(thEnd) + pitch / 2, rIn(thOut) + pitch / 2, phi, a0 - thOut);
    return [join(inbound, pin, outbound)];
  },
};

/** Back-and-forth meander: six rows folded over each other; inner rows shield the outer ones. */
const serpent: TrackDef = {
  id: 'serpent',
  name: 'Le Serpent',
  strands: () => {
    const R = 0.12;
    return [join(
      line([-0.86, 0.84], [0.74, 0.84]),
      arc(0.74, 0.72, R, Math.PI / 2, -Math.PI / 2),
      line([0.74, 0.6], [-0.74, 0.6]),
      arc(-0.74, 0.48, R, Math.PI / 2, (3 * Math.PI) / 2),
      line([-0.74, 0.36], [0.5, 0.36]),
      arc(0.5, 0, 0.36, Math.PI / 2, -Math.PI / 2),
      line([0.5, -0.36], [-0.74, -0.36]),
      arc(-0.74, -0.48, R, Math.PI / 2, (3 * Math.PI) / 2),
      line([-0.74, -0.6], [0.74, -0.6]),
      arc(0.74, -0.72, R, Math.PI / 2, -Math.PI / 2),
      line([0.74, -0.84], [-0.86, -0.84]),
    )];
  },
};

/**
 * Great arcs around the rim that curl into small loops on the inner ring (a prolate cycloid wrapped
 * round the clasp). Each curl crosses itself, and the second pass runs under a bridge.
 */
const rosette: TrackDef = {
  id: 'rosette',
  name: 'La Rosace',
  strands: () => {
    const pts: V2[] = [];
    const k = 4, ring = 0.42, ratio = 2.8, turns = 0.84, lift = 0.8, a0 = Math.PI * 0.62, N = 3000;
    const a = ring / k, b = ratio * a, U = TAU * k * turns;
    for (let i = 0; i <= N; i++) {
      const u = (U * i) / N;
      const x = a * u - b * Math.sin(u), y = b * (1 - Math.cos(u));
      const phi = a0 - x / ring, r = ring + y * lift;
      pts.push([r * Math.cos(phi), r * Math.sin(phi)]);
    }
    return [pts];
  },
};

/** Two interleaved inward spirals from opposite corners, each with its own goal. */
const twin: TrackDef = {
  id: 'twin',
  name: 'Les Jumelles',
  strands: () => {
    const a = spiral(0.92, 0.4, Math.PI * 0.75, Math.PI * 0.75 - TAU * 1.5);
    return [a, transform(a, Math.PI)];
  },
};

/** A figure-eight above the clasp (the second pass crosses under a bridge), then round the bottom. */
const crossing: TrackDef = {
  id: 'crossing',
  name: 'La Croisée',
  strands: () => [catmull([
    [-0.86, -0.86], [-0.87, -0.25], [-0.8, 0.42], [-0.5, 0.84], [-0.17, 0.66], [0, 0.46],
    [0.24, 0.24], [0.66, 0.24], [0.84, 0.56], [0.52, 0.86], [0.18, 0.66], [0, 0.46],
    [-0.3, 0.2], [-0.5, -0.12], [-0.38, -0.5], [0, -0.62], [0.42, -0.56], [0.62, -0.3], [0.86, -0.12],
  ], 40)],
};

export const TRACKS: Record<string, TrackDef> = Object.fromEntries(
  [firstLight, hairpin, serpent, rosette, twin, crossing].map((t) => [t.id, t]),
);

/** Build the paths of a track, rotated/mirrored, with tunnels at every crossing. */
export function buildTrack(id: string, rot = 0, mirror = false): Path[] {
  const def = TRACKS[id];
  if (!def) throw new Error(`unknown track '${id}'`);
  const paths = def.strands().map((s) => new Path(transform(s, rot, mirror)));
  const under = def.under ?? 'second';
  for (let i = 0; i < paths.length; i++) {
    for (let j = i; j < paths.length; j++) {
      const A = paths[i], B = paths[j];
      for (const { sa, sb } of A.crossings(B)) {
        // Crossing angle sets how long the hidden pass must stay covered to never overlap.
        const ta = A.tan(sa), tb = B.tan(sb);
        const sin = Math.abs(ta[0] * tb[1] - ta[1] * tb[0]);
        const half = Math.min(PEARL_R * 7, (PEARL_D * 1.25) / Math.max(0.3, sin));
        const hideB = i === j ? (under === 'second') === sb > sa : under === 'second';
        const P = hideB ? B : A, s = hideB ? sb : sa;
        P.tunnels.push([Math.max(0, s - half), Math.min(P.length, s + half)]);
      }
    }
  }
  for (const p of paths) {
    p.tunnels.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const t of p.tunnels) {
      const last = merged[merged.length - 1];
      if (last && t[0] <= last[1]) last[1] = Math.max(last[1], t[1]);
      else merged.push([t[0], t[1]]);
    }
    p.tunnels = merged;
  }
  return paths;
}
