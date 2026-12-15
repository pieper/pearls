// Track recipes. Every level picks one (optionally rotated/mirrored). A track is one or more
// strands (polylines in board space), each becoming a Path with its own source and goal.
// Self-crossings are found automatically and the later pass runs under a velvet bridge (tunnel).
//
// The field: the desktop plays on the square [-1,1]^2. Touch devices get a field shaped like their
// screen with the same area (hx * hy = 1), so the tracks fill a tall phone and the pearls can be drawn
// larger. Recipes are written for an upright field (hx <= hy); spirals become stadiums (straight runs
// up the long sides, keeping their pitch), the serpent gains rows, and the free-form tracks stretch.
// A wide field is the upright one turned a quarter.

import { Path, PEARL_D, PEARL_R, arc, catmull, join, line, spiral, transform, type V2 } from './path';

export interface Field { hx: number; hy: number }
export const SQUARE: Field = { hx: 1, hy: 1 };

/** The field for a screen area of aspect h/w (clamped, quantised so small resizes do not matter). */
export function fieldFor(aspect: number): Field {
  const a = Math.round(Math.min(1.6, Math.max(1 / 1.6, aspect)) * 20) / 20;
  if (Math.abs(a - 1) < 0.08) return SQUARE;
  return { hx: 1 / Math.sqrt(a), hy: Math.sqrt(a) };
}

/** Points above the x-axis move up by h, those below move down; the gap becomes straight runs. */
function stadium(pts: V2[], h: number): V2[] {
  if (h <= 1e-6) return pts;
  const out: V2[] = [];
  let prevY = 0;
  for (const [x, y] of pts) {
    const q: V2 = [x, y + (y >= 0 ? h : -h)];
    const last = out[out.length - 1];
    if (last && (prevY >= 0) !== (y >= 0)) {
      const n = Math.ceil(Math.hypot(q[0] - last[0], q[1] - last[1]) / 0.01);
      for (let i = 1; i < n; i++) out.push([last[0] + ((q[0] - last[0]) * i) / n, last[1] + ((q[1] - last[1]) * i) / n]);
    }
    out.push(q);
    prevY = y;
  }
  return out;
}
const stretch = (pts: V2[], f: Field): V2[] => pts.map(([x, y]) => [x * f.hx, y * f.hy]);

export interface TrackDef {
  id: string;
  name: string;
  strands: (f: Field) => V2[][];
  /** Which pass of a crossing goes under the bridge. */
  under?: 'first' | 'second';
}

const TAU = Math.PI * 2;

/** Inward clockwise spiral, the genre's classic layout. */
const firstLight: TrackDef = {
  id: 'spiral',
  name: 'First Light',
  strands: (f) => {
    const r0 = f.hx - 0.08, r1 = 0.36 - 0.3 * (1 - f.hx), pitch = 0.56 / 2.25;
    return [stadium(spiral(r0, r1, Math.PI * 0.75, Math.PI * 0.75 - (TAU * (r0 - r1)) / pitch), f.hy - f.hx)];
  },
};

/**
 * Doubled-back double spiral: in from the rim, a hairpin, then back out between its own loops.
 * Neighbouring strands flow in opposite directions; the goal sits on the rim.
 */
const hairpin: TrackDef = {
  id: 'hairpin',
  name: 'The Hairpin',
  strands: (f) => {
    // whole half-turns, so the hairpin always sits on the long axis (top or bottom)
    const a0 = Math.PI / 2, rIn0 = f.hx - 0.1, pitch = 0.34, turns = Math.max(1, Math.floor((2 * (rIn0 - 0.36)) / pitch) / 2);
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
    return [stadium(join(inbound, pin, outbound), f.hy - f.hx)];
  },
};

/** Back-and-forth meander: six rows folded over each other; inner rows shield the outer ones. */
const serpent: TrackDef = {
  id: 'serpent',
  name: 'The Serpent',
  strands: (f) => {
    // rows 0.24 apart from the top down to the one that meets the great arc round the clasp; the
    // lower half is the upper half mirrored and run outward
    const R = 0.12, x0 = f.hx - 0.14, xr = f.hx - 0.26, xc = xr - 0.24;
    const rows: number[] = [];
    for (let y = 0.36; y <= f.hy - 0.16 + 1e-6; y += 0.24) rows.unshift(y);
    const parts: V2[][] = [];
    rows.forEach((y, i) => {
      const ltr = (rows.length - 1 - i) % 2 === 0;
      const xs = i === 0 ? (ltr ? -x0 : x0) : (ltr ? -xr : xr);
      const xe = i === rows.length - 1 ? xc : (ltr ? xr : -xr);
      parts.push(line([xs, y], [xe, y]));
      if (i < rows.length - 1) parts.push(ltr ? arc(xr, y - R, R, Math.PI / 2, -Math.PI / 2) : arc(-xr, y - R, R, Math.PI / 2, (3 * Math.PI) / 2));
    });
    const top = join(...parts);
    const bottom = top.map(([x, y]): V2 => [x, -y]).reverse();
    return [join(top, arc(xc, 0, 0.36, Math.PI / 2, -Math.PI / 2), bottom)];
  },
};

/**
 * Great arcs around the rim that curl into small loops on the inner ring (a prolate cycloid wrapped
 * round the clasp). Each curl crosses itself, and the second pass runs under a bridge.
 */
const rosette: TrackDef = {
  id: 'rosette',
  name: 'The Rose Window',
  strands: (f) => {
    const pts: V2[] = [];
    const k = 4, ring = 0.42, ratio = 2.8, turns = 0.84, lift = 0.8, a0 = Math.PI * 0.62, N = 3000;
    const a = ring / k, b = ratio * a, U = TAU * k * turns;
    for (let i = 0; i <= N; i++) {
      const u = (U * i) / N;
      const x = a * u - b * Math.sin(u), y = b * (1 - Math.cos(u));
      const phi = a0 - x / ring, r = ring + y * lift;
      pts.push([r * Math.cos(phi), r * Math.sin(phi)]);
    }
    return [stretch(pts, f)];
  },
};

/** Two interleaved inward spirals from opposite corners, each with its own goal. */
const twin: TrackDef = {
  id: 'twin',
  name: 'The Twins',
  strands: (f) => {
    const r0 = f.hx - 0.08, r1 = 0.4 - 0.5 * (1 - f.hx), pitch = 0.52 / 1.5;
    const a = stadium(spiral(r0, r1, Math.PI * 0.75, Math.PI * 0.75 - (TAU * (r0 - r1)) / pitch), f.hy - f.hx);
    return [a, transform(a, Math.PI)];
  },
};

/** A figure-eight above the clasp (the second pass crosses under a bridge), then round the bottom. */
const crossing: TrackDef = {
  id: 'crossing',
  name: 'The Crossing',
  strands: (f) => [stretch(catmull([
    [-0.86, -0.86], [-0.87, -0.25], [-0.8, 0.42], [-0.5, 0.84], [-0.17, 0.66], [0, 0.46],
    [0.24, 0.24], [0.66, 0.24], [0.84, 0.56], [0.52, 0.86], [0.18, 0.66], [0, 0.46],
    [-0.3, 0.2], [-0.5, -0.12], [-0.38, -0.5], [0, -0.62], [0.42, -0.56], [0.62, -0.3], [0.86, -0.12],
  ], 40), f)],
};

export const TRACKS: Record<string, TrackDef> = Object.fromEntries(
  [firstLight, hairpin, serpent, rosette, twin, crossing].map((t) => [t.id, t]),
);

/** Build the paths of a track on a field, rotated/mirrored, with tunnels at every crossing. */
export function buildTrack(id: string, rot = 0, mirror = false, field: Field = SQUARE): Path[] {
  const def = TRACKS[id];
  if (!def) throw new Error(`unknown track '${id}'`);
  // an oblong field keeps its long axis: quarter turns become half turns, and a wide field is the
  // upright layout turned a quarter
  const wide = field.hx > field.hy;
  const square = Math.abs(field.hx - field.hy) < 1e-6;
  const up: Field = wide ? { hx: field.hy, hy: field.hx } : field;
  const r = square ? rot : (Math.round(rot / Math.PI) % 2) * Math.PI + (wide ? Math.PI / 2 : 0);
  const paths = def.strands(up).map((s) => new Path(transform(s, r, mirror)));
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
