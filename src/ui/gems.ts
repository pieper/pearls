// The jewels of the jewel box, drawn as small SVGs. The cut shows the grade: a polished oval, a
// faceted step cut, a brilliant round. Facets are shaded for a light from the upper left; a slow sheen
// can cross a gem once when it is revealed (CSS: .sheen), never a flash.

import type { Grade, JewelKind } from '../records';

export interface JewelInfo {
  name: string;
  /** Body colour, light and dark facet colours. */
  c: [string, string, string];
  /** How it is earned (hidden treasures show this only once found). */
  how: string;
  hidden?: boolean;
  /** A stone that is always a cabochon (no faceted cuts). */
  cab?: 'pearl' | 'star' | 'moon' | 'opal';
}

export const JEWELS: Record<JewelKind, JewelInfo> = {
  diamond: { name: 'Diamond', c: ['#dfe9f5', '#ffffff', '#8ea3bd'], how: 'beat your best score' },
  topaz: { name: 'Topaz', c: ['#ff8a12', '#ffd08a', '#a84300'], how: 'a new best on a level' },
  emerald: { name: 'Emerald', c: ['#0f9a4c', '#7ff0a8', '#05502a'], how: 'a new best on a level' },
  sapphire: { name: 'Sapphire', c: ['#1d47e8', '#8fb0ff', '#0a1f7a'], how: 'a new best on a level' },
  amethyst: { name: 'Amethyst', c: ['#8a2bd8', '#d7a6ff', '#45127a'], how: 'a new best on a level' },
  aquamarine: { name: 'Aquamarine', c: ['#38c2d6', '#b8f4ff', '#14707f'], how: 'a new best on a level' },
  pearl: { name: 'Seed pearl', c: ['#f3ebe4', '#ffffff', '#b9a7b3'], how: 'bind a level for the first time', cab: 'pearl' },
  starSapphire: { name: 'Star sapphire', c: ['#2b3fae', '#a9b8ff', '#101c5c'], how: 'a chain of five or more', hidden: true, cab: 'star' },
  alexandrite: { name: 'Alexandrite', c: ['#1f8a7a', '#c86aa8', '#3a1640'], how: 'bind a level at the first try, with shots to spare', hidden: true },
  moonstone: { name: 'Moonstone', c: ['#d9e2ee', '#f6fbff', '#8aa0c8'], how: 'three gap shots in one level', hidden: true, cab: 'moon' },
  blackOpal: { name: 'Black opal', c: ['#151a2a', '#5cf0c8', '#05070d'], how: 'bind the last level', hidden: true, cab: 'opal' },
};

/** The order of the settings in the jewel box. */
export const JEWEL_ORDER: JewelKind[] = ['diamond', 'pearl', 'topaz', 'emerald', 'sapphire', 'amethyst', 'aquamarine', 'starSapphire', 'alexandrite', 'moonstone', 'blackOpal'];

let uid = 0;
const P = (pts: Array<[number, number]>) => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
const LIGHT = (-3 * Math.PI) / 4;   // upper left (SVG y is down)

/** Mix two #rrggbb colours. */
function mixHex(a: string, b: string, t: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
/** A facet facing `ang` (radians, SVG coords), lit from the upper left. */
function facet(info: JewelInfo, ang: number, k = 1) {
  const lit = 0.5 + 0.5 * Math.cos(ang - LIGHT);
  return lit > 0.5 ? mixHex(info.c[0], info.c[1], (lit - 0.5) * 1.6 * k) : mixHex(info.c[0], info.c[2], (0.5 - lit) * 1.5 * k);
}

function brilliant(info: JewelInfo, id: string) {
  const n = 8, R = 44, T = 22;
  const g = (a: number, r: number): [number, number] => [Math.cos(a) * r, Math.sin(a) * r];
  let s = `<polygon points="${P(Array.from({ length: 16 }, (_, i) => g((i * Math.PI) / 8, R)))}" fill="${info.c[2]}"/>`;
  for (let i = 0; i < n; i++) {
    const a0 = (i * 2 * Math.PI) / n + Math.PI / 8, a1 = a0 + (2 * Math.PI) / n, am = (a0 + a1) / 2;
    // the kite (bezel) facet under each table corner, and the two upper-girdle facets beside it
    s += `<polygon points="${P([g(a0, T), g(a0 - Math.PI / 8, R), g(a0, R), g(a0 + Math.PI / 8, R)])}" fill="${facet(info, a0)}"/>`;
    s += `<polygon points="${P([g(a0, T), g(a1, T), g(am, R * 0.72)])}" fill="${facet(info, am + 0.4, 0.8)}"/>`;
    s += `<polygon points="${P([g(a0, T), g(am, R * 0.72), g(a0 + Math.PI / 8, R)])}" fill="${facet(info, am - 0.5)}"/>`;
    s += `<polygon points="${P([g(a1, T), g(am, R * 0.72), g(a1 - Math.PI / 8, R)])}" fill="${facet(info, am + 0.5)}"/>`;
  }
  s += `<polygon points="${P(Array.from({ length: 8 }, (_, i) => g((i * 2 * Math.PI) / 8 + Math.PI / 8, T)))}" fill="url(#t${id})"/>`;
  return { body: s, clip: `<circle r="${R}"/>` };
}

function step(info: JewelInfo, id: string) {
  const W = 46, H = 34, C = 11;
  const oct = (k: number): Array<[number, number]> => {
    const w = W * k, h = H * k, c = C * k;
    return [[-w + c, -h], [w - c, -h], [w, -h + c], [w, h - c], [w - c, h], [-w + c, h], [-w, h - c], [-w, -h + c]];
  };
  const angs = [-Math.PI / 2, -Math.PI / 4, 0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (-3 * Math.PI) / 4];
  let s = '';
  const rings = [1, 0.78, 0.58];
  for (let r = 0; r < rings.length; r++) {
    const o = oct(rings[r]), inner = oct(r + 1 < rings.length ? rings[r + 1] : 0.42);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      s += `<polygon points="${P([o[i], o[j], inner[j], inner[i]])}" fill="${facet(info, angs[i], 1 - r * 0.25)}"/>`;
    }
  }
  s += `<polygon points="${P(oct(0.42))}" fill="url(#t${id})"/>`;
  return { body: s, clip: `<polygon points="${P(oct(1))}"/>` };
}

function oval(info: JewelInfo, id: string) {
  const s = `<ellipse rx="42" ry="34" fill="url(#c${id})"/><ellipse rx="42" ry="34" fill="none" stroke="${info.c[2]}" stroke-opacity="0.5" stroke-width="2"/>`;
  return { body: s, clip: `<ellipse rx="42" ry="34"/>` };
}

function cabochon(info: JewelInfo, id: string) {
  const kind = info.cab!;
  const r = kind === 'pearl' ? 34 : 40;
  let s = `<circle r="${r}" fill="url(#c${id})"/>`;
  if (kind === 'star') for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3 + 0.3;
    s += `<line x1="${(Math.cos(a) * -r * 0.85).toFixed(1)}" y1="${(Math.sin(a) * -r * 0.85).toFixed(1)}" x2="${(Math.cos(a) * r * 0.85).toFixed(1)}" y2="${(Math.sin(a) * r * 0.85).toFixed(1)}" stroke="#e8eeff" stroke-opacity="0.55" stroke-width="1.6" stroke-linecap="round"/>`;
  }
  if (kind === 'moon') s += `<ellipse cx="-6" cy="-4" rx="${r * 0.7}" ry="${r * 0.5}" fill="#7fb6ff" opacity="0.35"/>`;
  if (kind === 'opal') {
    const flecks: Array<[number, number, string]> = [[-14, -10, '#5cf0c8'], [10, -16, '#ff6aa8'], [16, 8, '#ffd05c'], [-8, 14, '#6a8cff'], [2, 0, '#b86aff'], [-20, 4, '#ff9a4a']];
    for (const [x, y, c] of flecks) s += `<circle cx="${x}" cy="${y}" r="7" fill="${c}" opacity="0.55"/>`;
  }
  return { body: s, clip: `<circle r="${r}"/>` };
}

/** An SVG gem, `px` CSS pixels square. */
export function gemSvg(kind: JewelKind, grade: Grade, px = 40): string {
  const info = JEWELS[kind];
  const id = `g${++uid}`;
  const shape = info.cab ? cabochon(info, id) : grade === 2 ? brilliant(info, id) : grade === 1 ? step(info, id) : oval(info, id);
  const defs = `<defs>
    <radialGradient id="c${id}" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="${info.c[1]}"/><stop offset="0.45" stop-color="${info.c[0]}"/><stop offset="1" stop-color="${info.c[2]}"/></radialGradient>
    <radialGradient id="t${id}" cx="40%" cy="35%" r="80%"><stop offset="0" stop-color="${info.c[1]}"/><stop offset="1" stop-color="${info.c[0]}"/></radialGradient>
    <linearGradient id="s${id}" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.32"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <clipPath id="k${id}">${shape.clip}</clipPath>
  </defs>`;
  const glint = `<ellipse cx="-14" cy="-16" rx="9" ry="5" fill="#fff" opacity="0.55" transform="rotate(-30 -14 -16)"/>`;
  return `<svg class="gem" viewBox="-50 -50 100 100" width="${px}" height="${px}" aria-hidden="true">${defs}${shape.body}${glint}<g clip-path="url(#k${id})"><rect class="sheen" x="-60" y="-60" width="40" height="120" fill="url(#s${id})" transform="rotate(20)"/></g></svg>`;
}

/** An empty setting in the jewel box, for a jewel not yet found. */
export function settingSvg(hidden: boolean, px = 40): string {
  return `<svg class="gem empty" viewBox="-50 -50 100 100" width="${px}" height="${px}" aria-hidden="true"><circle r="36" fill="none" stroke="#c8973c" stroke-opacity="0.45" stroke-width="2.5" stroke-dasharray="${hidden ? '4 6' : 'none'}"/>${hidden ? '<text y="9" text-anchor="middle" font-size="28" fill="#c8973c" fill-opacity="0.5" font-family="Georgia, serif">?</text>' : ''}</svg>`;
}

export const gradeLabel = (kind: JewelKind, grade: Grade) =>
  JEWELS[kind].cab || JEWELS[kind].hidden ? JEWELS[kind].name : `${['Polished', 'Faceted', 'Brilliant'][grade]} ${JEWELS[kind].name.toLowerCase()}`;
