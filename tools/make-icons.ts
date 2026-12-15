// Home Screen icons (iOS needs PNG): a lit pearl in a gold bezel on crimson velvet.
//   npx vite-node tools/make-icons.ts
import fs from 'node:fs';
import { encodePng } from './png';

function render(size: number): Uint8Array {
  const out = new Uint8Array(size * size * 3);
  const SS = 4;
  const lin2s = (c: number) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = ((px + (sx + 0.5) / SS) / size) * 2 - 1, y = 1 - ((py + (sy + 0.5) / SS) / size) * 2;
      const rr = Math.hypot(x, y);
      // velvet with a soft vignette and fine pile noise
      const n = Math.sin(x * 517.1 + y * 211.7) * Math.sin(x * 97.3 - y * 401.9);
      let c = [0.2 * (1 - 0.45 * rr * rr) * (1 + 0.04 * n), 0.012, 0.024];
      // gold bezel ring
      const ring = Math.abs(rr - 0.6);
      if (ring < 0.05) {
        const t = 1 - ring / 0.05;
        const lit = 0.55 + 0.45 * (-(x + y) / Math.SQRT2 / Math.max(rr, 1e-3));
        c = [1.0 * lit * t + c[0] * (1 - t), 0.66 * lit * t + c[1] * (1 - t), 0.25 * lit * t + c[2] * (1 - t)];
      }
      if (rr < 0.5) {
        const nx = x / 0.5, ny = y / 0.5, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const L = [-0.45, 0.55, 0.7], ll = Math.hypot(...L);
        const ndl = Math.max(0, (nx * L[0] + ny * L[1] + nz * L[2]) / ll);
        const body = 0.25 + 0.75 * ndl;
        const hx = nx * L[0] / ll, hy = ny * L[1] / ll; void hx; void hy;
        const h = [L[0] / ll, L[1] / ll, L[2] / ll + 1]; const hl = Math.hypot(...h);
        const ndh = Math.max(0, (nx * h[0] + ny * h[1] + nz * h[2]) / hl);
        const spec = ndh ** 90 * 2.2;
        const rim = (1 - nz) ** 2;
        const film = 0.5 + 0.5 * Math.cos(6.0 * nz + 2.0 * nx);
        c = [0.86 * body + spec + rim * 0.35 * film, 0.8 * body + spec + rim * 0.25 * (1 - film), 0.78 * body + spec + rim * 0.45];
      }
      r += c[0]; g += c[1]; b += c[2];
    }
    const k = (py * size + px) * 3, inv = 1 / (SS * SS);
    out[k] = lin2s(r * inv); out[k + 1] = lin2s(g * inv); out[k + 2] = lin2s(b * inv);
  }
  return out;
}
for (const s of [180, 512]) fs.writeFileSync(`public/icon-${s}.png`, encodePng(s, s, render(s)));
console.log('wrote public/icon-180.png, public/icon-512.png');
