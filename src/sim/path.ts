// Track geometry: a dense polyline resampled to uniform arc length, with tangents and tunnels.
// Board space is the unit square [-1,1]^2, y up, the shooter at the origin.

export type V2 = [number, number];

export const PEARL_R = 0.06;
export const PEARL_D = PEARL_R * 2;

export class Path {
  readonly n: number;
  readonly step: number;
  readonly length: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly tx: Float64Array;
  readonly ty: Float64Array;
  /** Arc-length intervals where the strand runs under a cover (cannot be hit, drawn clipped). */
  tunnels: Array<[number, number]> = [];

  constructor(dense: V2[], step = 0.004) {
    const m = dense.length;
    if (m < 2) throw new Error('path needs at least 2 points');
    const cum = new Float64Array(m);
    for (let i = 1; i < m; i++) cum[i] = cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]);
    const L = cum[m - 1];
    const n = Math.max(2, Math.ceil(L / step) + 1);
    this.n = n;
    this.length = L;
    this.step = L / (n - 1);
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.tx = new Float64Array(n);
    this.ty = new Float64Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = i * this.step;
      while (j < m - 2 && cum[j + 1] < s) j++;
      const seg = cum[j + 1] - cum[j];
      const f = seg > 0 ? Math.min(1, Math.max(0, (s - cum[j]) / seg)) : 0;
      this.x[i] = dense[j][0] + (dense[j + 1][0] - dense[j][0]) * f;
      this.y[i] = dense[j][1] + (dense[j + 1][1] - dense[j][1]) * f;
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      const dx = this.x[b] - this.x[a], dy = this.y[b] - this.y[a];
      const l = Math.hypot(dx, dy) || 1;
      this.tx[i] = dx / l;
      this.ty[i] = dy / l;
    }
  }

  /** Position at arc length s; beyond the ends it continues straight along the end tangent. */
  pos(s: number): V2 {
    if (s <= 0) return [this.x[0] + this.tx[0] * s, this.y[0] + this.ty[0] * s];
    const L = this.length;
    if (s >= L) {
      const k = this.n - 1;
      return [this.x[k] + this.tx[k] * (s - L), this.y[k] + this.ty[k] * (s - L)];
    }
    const u = s / this.step;
    const i = Math.min(this.n - 2, Math.floor(u));
    const f = u - i;
    return [this.x[i] + (this.x[i + 1] - this.x[i]) * f, this.y[i] + (this.y[i + 1] - this.y[i]) * f];
  }

  /** Unit tangent at s (direction of travel). */
  tan(s: number): V2 {
    const u = Math.min(this.n - 1, Math.max(0, s / this.step));
    const i = Math.min(this.n - 2, Math.floor(u));
    const f = u - i;
    const x = this.tx[i] + (this.tx[i + 1] - this.tx[i]) * f;
    const y = this.ty[i] + (this.ty[i + 1] - this.ty[i]) * f;
    const l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  }

  /** 0 = in the open, 1 = fully under a cover. Ramps over one pearl radius at each mouth. */
  cover(s: number): number {
    let c = 0;
    for (const [a, b] of this.tunnels) {
      if (s < a - PEARL_R || s > b + PEARL_R) continue;
      const inside = Math.min(s - a, b - s);
      c = Math.max(c, Math.min(1, Math.max(0, (inside + PEARL_R) / (2 * PEARL_R))));
    }
    return c;
  }

  /** Nearest sample to a point: arc length and distance. Brute force (a few thousand samples). */
  nearest(px: number, py: number): { s: number; d: number } {
    let best = Infinity, bi = 0;
    for (let i = 0; i < this.n; i++) {
      const dx = this.x[i] - px, dy = this.y[i] - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) { best = d2; bi = i; }
    }
    return { s: bi * this.step, d: Math.sqrt(best) };
  }

  /**
   * Self-crossings (and crossings with other paths): returns arc-length pairs where the polyline
   * crosses `other` (or itself when other === this, skipping near-neighbours).
   */
  crossings(other: Path): Array<{ sa: number; sb: number }> {
    const out: Array<{ sa: number; sb: number }> = [];
    const stride = 3;
    const self = other === this;
    for (let i = 0; i + stride < this.n; i += stride) {
      const ax = this.x[i], ay = this.y[i], bx = this.x[i + stride], by = this.y[i + stride];
      for (let j = self ? i + stride * 8 : 0; j + stride < other.n; j += stride) {
        const cx = other.x[j], cy = other.y[j], dx = other.x[j + stride], dy = other.y[j + stride];
        const r = segIntersect(ax, ay, bx, by, cx, cy, dx, dy);
        if (r) out.push({ sa: (i + r[0] * stride) * this.step, sb: (j + r[1] * stride) * other.step });
      }
    }
    return out;
  }
}

function segIntersect(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): [number, number] | null {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = cx - ax, qy = cy - ay;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [t, u];
}

// ------------------------------------------------------------------ polyline builders

/** Archimedean spiral: angle a0 → a1 (radians, decreasing = clockwise), radius linear in angle. */
export function spiral(r0: number, r1: number, a0: number, a1: number, cx = 0, cy = 0, n = 0): V2[] {
  const N = n || Math.max(16, Math.ceil(Math.abs(a1 - a0) * Math.max(r0, r1) / 0.01));
  const out: V2[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const a = a0 + (a1 - a0) * t;
    const r = r0 + (r1 - r0) * t;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

export function arc(cx: number, cy: number, r: number, a0: number, a1: number, n = 0): V2[] {
  return spiral(r, r, a0, a1, cx, cy, n);
}

export function line(a: V2, b: V2, n = 0): V2[] {
  const N = n || Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.01));
  const out: V2[] = [];
  for (let i = 0; i <= N; i++) { const t = i / N; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  return out;
}

/** Centripetal-ish uniform Catmull-Rom through control points (open curve). */
export function catmull(pts: V2[], per = 32): V2[] {
  const at = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  const out: V2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Join polylines, dropping a duplicated joint point. */
export function join(...parts: V2[][]): V2[] {
  const out: V2[] = [];
  for (const p of parts) {
    for (const q of p) {
      const last = out[out.length - 1];
      if (last && Math.hypot(last[0] - q[0], last[1] - q[1]) < 1e-6) continue;
      out.push(q);
    }
  }
  return out;
}

/** Rotate (radians, CCW) and optionally mirror (x → -x) a polyline. */
export function transform(pts: V2[], rot = 0, mirror = false): V2[] {
  const c = Math.cos(rot), s = Math.sin(rot);
  return pts.map(([x0, y]) => {
    const x = mirror ? -x0 : x0;
    return [x * c - y * s, x * s + y * c] as V2;
  });
}
