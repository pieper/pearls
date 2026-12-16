// Screen layout: where the velvet board sits in the jewel box, and the HUD compartments around it.
//   Desktop: a square board; portrait puts the plaques above and below it, landscape left and right.
//   Touch (compact): no frame. The velvet runs to the screen's edges and the track itself (not the
//   field it was laid out on) is fitted to the space, so the pearls come as large as the screen allows.
//   Each level's field takes the shape that suits the screen best (see tracks.ts, Field). A slim plaque
//   strip holds the level and score, and the strip on the far side is the aim dial, where a finger can
//   turn the aim without covering the board.

import { SQUARE, buildTrack, fieldFor, type Field } from '../sim/tracks';
import { PEARL_R, type Path } from '../sim/path';
import { LEVELS } from '../sim/levels';

/** The next pearl, riding behind the clasp opposite the aim: its radius and distance (board units). */
export const NEXT_R = PEARL_R * 0.72, NEXT_AT = PEARL_R * 3.05;

export interface Rect { x: number; y: number; w: number; h: number }

export interface Layout {
  W: number; H: number; dpr: number;
  portrait: boolean;
  /** Touch layout: compact plaque strip and an aim dial. */
  compact: boolean;
  field: Field;
  /** Board centre in device px (y down) and px per board unit. */
  cx: number; cy: number; k: number;
  /** HUD compartments in device px: [top|left, bottom|right]. Compact: [plaque strip, dial]. */
  hud: [Rect, Rect];
  /** The aim dial (compact only), device px. */
  dial: Rect | null;
  /** board → clip transform: clip = board * [sx, sy] + [ox, oy] */
  b2c: [number, number, number, number];
}

export interface Insets { top: number; right: number; bottom: number; left: number }

/** A box in board units (y up). */
export interface Box { x0: number; x1: number; y0: number; y1: number }

/** The gilt molding round the velvet, board units. */
const RIM = 0.06;
/** Compact strips, CSS px: the plaque strip, the least the dial may have, the plaque column (wide
 *  screens), the menu button's corner, and the margin kept round the track. */
const STRIP = 54, DIAL = 64, SIDE = 124, MARGIN = 4, MENU = 52;

/** Touch layout: the space the board gets (device px) and the side strips. */
function compactArea(aw: number, ah: number, dpr: number, portrait: boolean) {
  const strip = Math.max(STRIP * dpr, Math.max(aw, ah) * 0.055), m = MARGIN * dpr;
  // the dial gets a slim band of a tall screen, at least DIAL; whatever the board leaves joins it
  if (portrait) return { bw: aw - 2 * m, bh: ah - strip - Math.max(DIAL * dpr, ah * 0.07), strip, side: 0 };
  const side = Math.max(SIDE * dpr, aw * 0.12), dial = Math.max(DIAL * 1.15 * dpr, aw * 0.085);
  return { bw: aw - side - dial, bh: ah - 2 * m, strip, side };
}

/** What the board shows of a track: its pearls with the groove's gilt cord, the shell they come out
 *  of, the whirlpool, and the clasp with the next pearl riding round it. Board units. */
export function contentBox(paths: Path[]): Box {
  const R = PEARL_R, c = NEXT_AT + NEXT_R;
  let x0 = -c, x1 = c, y0 = -c, y1 = c;
  const add = (x: number, y: number, r: number) => {
    x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r); y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r);
  };
  for (const p of paths) {
    for (let s = 0; ; s += R) {
      const [x, y] = p.pos(Math.min(s, p.length));
      add(x, y, 1.6 * R);
      if (s >= p.length) break;
    }
    const [sx, sy] = p.pos(0), [tx, ty] = p.tan(0);
    add(sx - tx * R * 0.3, sy - ty * R * 0.3, 1.6 * R);
  }
  return { x0, x1, y0, y1 };
}

export function computeLayout(W: number, H: number, dpr: number, safe: Insets, compact = false, field: Field = SQUARE, box?: Box): Layout {
  const t = safe.top * dpr, r = safe.right * dpr, b = safe.bottom * dpr, l = safe.left * dpr;
  const aw = W - l - r, ah = H - t - b;
  const portrait = ah >= aw * 1.12;
  let cx: number, cy: number, k: number;
  let hud: [Rect, Rect];
  let dial: Rect | null = null;
  if (compact) {
    const { bw, bh, strip, side } = compactArea(aw, ah, dpr, portrait);
    const B = box ?? { x0: -field.hx - RIM, x1: field.hx + RIM, y0: -field.hy - RIM, y1: field.hy + RIM };
    k = Math.min(bw / (B.x1 - B.x0), bh / (B.y1 - B.y0));
    const boardW = (B.x1 - B.x0) * k, boardH = (B.y1 - B.y0) * k;
    if (portrait) {
      // plaque strip on top (clear of the menu button), the track as large as it fits, the rest below is the dial
      cx = l + aw / 2 - k * (B.x0 + B.x1) / 2;
      cy = t + strip + k * B.y1;
      const bot = t + strip + boardH;
      hud = [{ x: l, y: t, w: aw - MENU * dpr, h: strip }, { x: l, y: bot, w: aw, h: t + ah - bot }];
      dial = hud[1];
    } else {
      // plaques on the left, the dial on the right
      const left = l + side + (bw - boardW) / 2, right = left + boardW;
      cx = left - k * B.x0;
      cy = t + ah / 2 + k * (B.y0 + B.y1) / 2;
      hud = [{ x: l, y: t, w: left - l, h: ah }, { x: right, y: t, w: l + aw - right, h: ah }];
      dial = hud[1];
    }
  } else {
    let S: number;
    if (portrait) {
      const hudH = Math.max(64 * dpr, aw * 0.16);
      S = Math.min(aw * 0.94, ah - 2 * hudH);
      cx = l + aw / 2;
      cy = t + ah / 2;
      const top = cy - S / 2, bot = cy + S / 2;
      hud = [{ x: l, y: t, w: aw, h: top - t }, { x: l, y: bot, w: aw, h: t + ah - bot }];
    } else {
      const hudW = Math.max(120 * dpr, ah * 0.3);
      S = Math.min(ah * 0.94, aw - 2 * hudW);
      cx = l + aw / 2;
      cy = t + ah / 2;
      const left = cx - S / 2, right = cx + S / 2;
      hud = [{ x: l, y: t, w: left - l, h: ah }, { x: right, y: t, w: l + aw - right, h: ah }];
    }
    // the board is [-1,1] plus the gilt molding; leave room for it
    k = S / 2 / (1 + RIM);
  }
  const b2c: [number, number, number, number] = [(2 * k) / W, (2 * k) / H, (2 * cx) / W - 1, 1 - (2 * cy) / H];
  return { W, H, dpr, portrait, compact, field, cx, cy, k, hud, dial, b2c };
}

const fieldCache = new Map<string, Field>();

/** The field a level should be played on with a touch screen of this size: of the fields shaped
 *  between 1:1.6 and 1.6:1 (all of the same area), the one whose track shows its pearls largest. */
export function touchField(W: number, H: number, dpr: number, safe: Insets, level: number): Field {
  const aw = W - (safe.left + safe.right) * dpr, ah = H - (safe.top + safe.bottom) * dpr;
  const { bw, bh } = compactArea(aw, ah, dpr, ah >= aw * 1.12);
  const key = `${level}|${Math.round(bw)}x${Math.round(bh)}`;
  const hit = fieldCache.get(key);
  if (hit) return hit;
  const L = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level))];
  // start from the space's own shape, and take another only if it shows the pearls clearly larger
  const scale = (f: Field) => {
    const B = contentBox(buildTrack(L.track, L.rot ?? 0, L.mirror ?? false, f));
    return Math.min(bw / (B.x1 - B.x0), bh / (B.y1 - B.y0));
  };
  let best = fieldFor(Math.pow(bh / bw, 1.12)), bestK = scale(best) * 1.02;
  const seen = new Set([`${best.hx}`]);
  for (let i = 0; i <= 20; i++) {
    const f = fieldFor(0.6 + i * 0.05);
    if (seen.has(`${f.hx}`)) continue;
    seen.add(`${f.hx}`);
    const k = scale(f);
    if (k > bestK) { best = f; bestK = k; }
  }
  if (fieldCache.size > 64) fieldCache.clear();
  fieldCache.set(key, best);
  return best;
}

/** Device px → board units. */
export function pixelToBoard(L: Layout, px: number, py: number): [number, number] {
  return [(px - L.cx) / L.k, (L.cy - py) / L.k];
}
