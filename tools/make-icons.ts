// Home Screen icons (iOS needs PNG): a pearl glowing from within, its halo of light spilling onto
// crimson velvet, a fine gilt ring and a few motes drifting round it. Rendered in linear HDR,
// tone-mapped, then sRGB; full-bleed and opaque (iOS rounds the corners itself).
//   npx vite-node tools/make-icons.ts [--out dir]
import fs from 'node:fs';
import path from 'node:path';
import { encodePng } from './png';

type V3 = [number, number, number];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

/** Cheap smooth value noise (deterministic), for the nacre's film thickness and the velvet pile. */
function hash(x: number, y: number) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const fbm = (x: number, y: number) => 0.5 * vnoise(x, y) + 0.25 * vnoise(x * 2.03, y * 2.03) + 0.125 * vnoise(x * 4.1, y * 4.1);

const R = 0.49;                              // the pearl's radius (the icon spans -1..1)
const GLOW: V3 = [1.0, 0.8, 0.58];           // its inner light: warm
const ROSE: V3 = [1.0, 0.72, 0.86];          // the overtone at its rim
const GOLD: V3 = [1.0, 0.72, 0.32];
const L = (() => { const l: V3 = [-0.5, 0.62, 0.6]; const n = Math.hypot(...l); return mul(l, 1 / n); })();
const MOTES: Array<[number, number, number]> = [   // x, y, size
  [-0.66, 0.5, 1.0], [0.72, 0.28, 0.7], [0.55, -0.66, 0.85], [-0.4, -0.74, 0.55], [0.2, 0.8, 0.5], [-0.82, -0.12, 0.45],
];

function shade(x: number, y: number): V3 {
  const r = Math.hypot(x, y);
  // crimson velvet: lit toward the middle by the pearl, deep at the corners, with a soft pile
  const pile = 0.9 + 0.2 * fbm(x * 9 + 3, y * 9 - 1);
  let c: V3 = mul([0.2, 0.006, 0.02], (0.18 + 0.82 * Math.exp(-r * r * 1.3)) * pile);
  // the halo: the pearl's light on the air and the velvet, warm near it, a little rosy further out
  if (r > R * 0.98) {
    const d = r - R;
    const near = Math.exp(-d / 0.03), far = Math.exp(-d / 0.12), wide = Math.exp(-d / 0.35);
    c = add(c, GLOW, 0.5 * near + 0.16 * far);
    c = add(c, [0.8, 0.25, 0.45], 0.05 * wide);
  }
  // a fine gilt ring round the halo, brighter where the light falls on it
  const ringR = 0.8, rw = 0.022;
  const ring = smooth(rw, rw * 0.35, Math.abs(r - ringR));
  if (ring > 0) {
    const t = clamp((r - ringR) / rw, -1, 1);
    const n: V3 = [(x / r) * t, (y / r) * t, Math.sqrt(Math.max(0.05, 1 - t * t))];
    const ndl = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
    const hh: V3 = [L[0], L[1], L[2] + 1]; const hl = Math.hypot(...hh);
    const spec = Math.pow(Math.max(0, (n[0] * hh[0] + n[1] * hh[1] + n[2] * hh[2]) / hl), 40) * 2.2;
    // lit from the pearl, too: its inner edge catches the glow
    const inner = Math.max(0, -t) * 0.35;
    const g = 0.06 + 0.55 * ndl * ndl + inner;
    c = mix(c, add(mul(GOLD, g), GOLD, spec), ring);
  }
  // motes: small soft stars of light
  for (const [mx, my, s] of MOTES) {
    const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
    const core = Math.exp(-d2 / (0.00018 * s * s)) * 2.2 * s;
    const halo = Math.exp(-d2 / (0.004 * s * s)) * 0.22 * s;
    const ray = (Math.exp(-(dy * dy) / 0.00001 - Math.abs(dx) / (0.04 * s)) + Math.exp(-(dx * dx) / 0.00001 - Math.abs(dy) / (0.04 * s))) * 0.3 * s;
    c = add(c, [1.0, 0.86, 0.62], core + halo + ray);
  }
  // the pearl
  if (r < R) {
    const nx = x / R, ny = y / R, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const ndl = nx * L[0] + ny * L[1] + nz * L[2];
    const wrap = Math.max(0, (ndl + 0.5) / 1.5);
    // body: translucent nacre, softly lit
    let p: V3 = mul([0.93, 0.88, 0.9], 0.08 + 0.42 * wrap * wrap);
    // the inner light, strongest through the middle, as if the pearl holds a small flame
    p = add(p, GLOW, 0.42 * Math.pow(nz, 2.4) + 0.04);
    // overtone: a rose tint rising toward the rim
    p = mix(p, mul(ROSE, p[0]), 0.6 * Math.pow(1 - nz, 1.2));
    // orient: thin-film interference in the nacre, rainbow at the rim
    const thick = 360 + 140 * fbm(nx * 1.3 + 5, ny * 1.3 + 1) + 60 * nz;
    const opd = 2 * 1.53 * thick * Math.sqrt(Math.max(0, 1 - (1 - nz * nz) / (1.53 * 1.53)));
    const film: V3 = [640, 535, 455].map((lam) => 0.5 + 0.5 * Math.cos((2 * Math.PI * opd) / lam)) as V3;
    p = add(p, mix(mul(ROSE, 0.55), film, 0.55), 0.3 * Math.pow(1 - nz, 1.6));
    // luster: a crisp window highlight and a broad sheen
    const h: V3 = [L[0], L[1], L[2] + 1]; const hn = Math.hypot(...h);
    const ndh = Math.max(0, (nx * h[0] + ny * h[1] + nz * h[2]) / hn);
    p = add(p, [1, 1, 1], Math.pow(ndh, 300) * 5.0 + Math.pow(ndh, 30) * 0.25);
    // the gold of the ring reflected low on the pearl
    p = add(p, GOLD, 0.12 * Math.pow(1 - nz, 2) * clamp(-ny));
    // anti-aliased edge into the halo
    const e = smooth(R, R - 0.006, r);
    c = mix(c, p, e);
  }
  return c;
}

/** ACES (Narkowicz) tone map, then sRGB. */
const aces = (v: number) => clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14));
const srgb = (c: number) => Math.round(255 * clamp(c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));

function render(size: number): Uint8Array {
  const out = new Uint8Array(size * size * 3);
  const SS = 4, EXPOSURE = 1.0;
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let acc: V3 = [0, 0, 0];
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = ((px + (sx + 0.5) / SS) / size) * 2 - 1, y = 1 - ((py + (sy + 0.5) / SS) / size) * 2;
      acc = add(acc, shade(x, y));
    }
    const k = (py * size + px) * 3, inv = EXPOSURE / (SS * SS);
    for (let i = 0; i < 3; i++) out[k + i] = srgb(aces(acc[i] * inv));
  }
  return out;
}

const oi = process.argv.indexOf('--out');
const dir = oi >= 0 ? process.argv[oi + 1] : 'public';
for (const s of [180, 512]) fs.writeFileSync(path.join(dir, `icon-${s}.png`), encodePng(s, s, render(s)));
console.log(`wrote ${dir}/icon-180.png, ${dir}/icon-512.png`);
