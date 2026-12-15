// Render every track to a PNG (pearl-sized discs along the path, tunnels dimmed) and report the
// tightest clearance between strands that are not covered by a tunnel.
//   npx vite-node tools/track-preview.ts -- [outDir] [--field <h/w aspect>]   (e.g. 1.56: a tall phone)
import fs from 'node:fs';
import path from 'node:path';
import { SQUARE, TRACKS, buildTrack, fieldFor } from '../src/sim/tracks';
import { PEARL_D, PEARL_R } from '../src/sim/path';
import { encodePng as png } from './png';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const fi = argv.indexOf('--field');
const field = fi >= 0 ? fieldFor(Number(argv[fi + 1])) : SQUARE;
if (fi >= 0) argv.splice(fi, 2);
const outDir = argv[0] || 'captures/tracks';
const EXT = Math.max(field.hx, field.hy);
fs.mkdirSync(outDir, { recursive: true });

const W = 320;

const ids = Object.keys(TRACKS);
const COLS = 3, ROWS = Math.ceil(ids.length / COLS);
const sheet = new Uint8Array(W * COLS * W * ROWS * 3);
for (const [ti, id] of ids.entries()) {
  const paths = buildTrack(id, 0, false, field);
  const img = new Uint8Array(W * W * 3);
  for (let i = 0; i < W * W; i++) {
    const [x, y] = [((i % W) / W * 2 - 1) * EXT, (1 - Math.floor(i / W) / W * 2) * EXT];
    const inside = Math.abs(x) < field.hx && Math.abs(y) < field.hy;
    img[i * 3] = inside ? 60 : 25; img[i * 3 + 1] = 8; img[i * 3 + 2] = inside ? 14 : 8;
  }
  const toPx = (x: number, y: number) => [((x / EXT + 1) / 2) * W, ((1 - y / EXT) / 2) * W];
  const disc = (x: number, y: number, r: number, c: number[]) => {
    const [cx, cy] = toPx(x, y), rp = (r / EXT / 2) * W;
    for (let py = Math.floor(cy - rp); py <= cy + rp; py++) for (let px = Math.floor(cx - rp); px <= cx + rp; px++) {
      if (px < 0 || py < 0 || px >= W || py >= W) continue;
      if ((px - cx) ** 2 + (py - cy) ** 2 > rp * rp) continue;
      const k = (py * W + px) * 3; img[k] = c[0]; img[k + 1] = c[1]; img[k + 2] = c[2];
    }
  };
  // velvet bounds and clasp
  disc(0, 0, 0.15, [200, 160, 60]);
  const palette = [[240, 230, 210], [240, 120, 150], [230, 180, 80], [40, 140, 130], [90, 130, 240], [160, 100, 220]];
  let minClear = Infinity, where = '';
  paths.forEach((p, pi) => {
    let k = 0;
    for (let s = 0; s < p.length; s += PEARL_D, k++) {
      const [x, y] = p.pos(s);
      const cov = p.cover(s);
      const c = palette[(k >> 1) % palette.length].map((v) => Math.round(v * (1 - 0.75 * cov)));
      disc(x, y, PEARL_R * 0.92, c);
    }
    disc(p.x[0], p.y[0], 0.05, [255, 220, 120]);
    disc(p.x[p.n - 1], p.y[p.n - 1], 0.05, [120, 40, 200]);
    // clearance against all other samples (other paths, or far along this one)
    paths.forEach((q, qi) => {
      for (let i = 0; i < p.n; i += 4) {
        if (p.cover(i * p.step) > 0) continue;
        for (let j = qi === pi ? i + Math.ceil((PEARL_D * 3) / p.step) : 0; j < q.n; j += 4) {
          if (q.cover(j * q.step) > 0) continue;
          const d = Math.hypot(p.x[i] - q.x[j], p.y[i] - q.y[j]);
          if (d < minClear) { minClear = d; where = `${pi}@${(i * p.step).toFixed(2)} vs ${qi}@${(j * q.step).toFixed(2)}`; }
        }
      }
    });
    // keep pearls inside the velvet and clear of the clasp
    for (let i = 0; i < p.n; i++) {
      if (Math.abs(p.x[i]) + PEARL_R > field.hx - 0.01 || Math.abs(p.y[i]) + PEARL_R > field.hy - 0.01) { where += ` | OUT@${(i * p.step).toFixed(2)}`; break; }
      if (Math.hypot(p.x[i], p.y[i]) - PEARL_R < 0.2) { where += ` | CLASP@${(i * p.step).toFixed(2)}`; break; }
    }
  });
  const file = path.join(outDir, `${id}.png`);
  fs.writeFileSync(file, png(W, W, img));
  const ox = (ti % COLS) * W, oy = Math.floor(ti / COLS) * W;
  for (let y = 0; y < W; y++) sheet.set(img.subarray(y * W * 3, (y + 1) * W * 3), ((oy + y) * W * COLS + ox) * 3);
  console.log(`${id.padEnd(9)} len ${paths.map((p) => (p.length / PEARL_D).toFixed(0) + 'D').join('+')}  tunnels ${paths.map((p) => p.tunnels.length).join('+')}  minClear ${(minClear / PEARL_D).toFixed(2)}D (${where})  ${file}`);
}
fs.writeFileSync(path.join(outDir, 'all.png'), png(W * COLS, W * ROWS, sheet));
