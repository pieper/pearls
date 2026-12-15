// Screen layout: where the velvet board sits in the jewel box, and the HUD compartments around it.
//   Desktop: a square board; portrait puts the plaques above and below it, landscape left and right.
//   Touch (compact): the playing field takes the shape of the screen (see tracks.ts, Field) and fills
//   as much of it as it can; a slim plaque strip holds the level and score, and the strip on the far
//   side is the aim dial, where a finger can turn the aim without covering the board.

import { SQUARE, fieldFor, type Field } from '../sim/tracks';
import { PEARL_R } from '../sim/path';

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

/** The gilt molding round the velvet, board units. */
const RIM = 0.06;
/** Compact strips, CSS px: the plaque strip, the least the dial may have, the menu button's corner. */
const STRIP = 62, DIAL = 84, MARGIN = 4, MENU = 54;

/** Touch layout: the space the board gets (device px) and the side strips. */
function compactArea(aw: number, ah: number, dpr: number, portrait: boolean) {
  const strip = Math.max(STRIP * dpr, Math.max(aw, ah) * 0.065), m = MARGIN * dpr;
  // the dial gets a tenth of a tall screen (an iPad's), at least DIAL
  if (portrait) return { bw: aw - 2 * m, bh: ah - strip - Math.max(DIAL * dpr, ah * 0.1), strip, side: 0 };
  const side = Math.max(strip * 2.3, aw * 0.16), dial = Math.max(DIAL * 1.3 * dpr, aw * 0.13);
  return { bw: aw - side - dial, bh: ah - 2 * m, strip, side };
}

export function computeLayout(W: number, H: number, dpr: number, safe: Insets, compact = false, field: Field = SQUARE): Layout {
  const t = safe.top * dpr, r = safe.right * dpr, b = safe.bottom * dpr, l = safe.left * dpr;
  const aw = W - l - r, ah = H - t - b;
  const portrait = ah >= aw * 1.12;
  let cx: number, cy: number, k: number;
  let hud: [Rect, Rect];
  let dial: Rect | null = null;
  if (compact) {
    const { bw, bh, strip, side } = compactArea(aw, ah, dpr, portrait);
    k = Math.min(bw / (2 * (field.hx + RIM)), bh / (2 * (field.hy + RIM)));
    if (portrait) {
      // plaque strip on top (clear of the menu button), the board as large as it fits, the rest below is the dial
      cx = l + aw / 2;
      const boardH = 2 * (field.hy + RIM) * k;
      cy = t + strip + boardH / 2;
      const bot = cy + boardH / 2;
      hud = [{ x: l, y: t, w: aw - MENU * dpr, h: strip }, { x: l, y: bot, w: aw, h: t + ah - bot }];
      dial = hud[1];
    } else {
      // plaques on the left, the dial on the right
      const boardW = 2 * (field.hx + RIM) * k;
      cx = l + side + (bw - boardW) / 2 + boardW / 2;
      cy = t + ah / 2;
      const left = cx - boardW / 2, right = cx + boardW / 2;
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

/** The field a touch screen of this size should play on next: the shape of the space the board gets. */
export function touchField(W: number, H: number, dpr: number, safe: Insets): Field {
  const aw = W - (safe.left + safe.right) * dpr, ah = H - (safe.top + safe.bottom) * dpr;
  const { bw, bh } = compactArea(aw, ah, dpr, ah >= aw * 1.12);
  // (hy + RIM) / (hx + RIM) should match the space; with hx * hy = 1 the field aspect is a bit larger
  const a = bh / bw;
  return fieldFor(Math.pow(a, 1.12));
}

/** Device px → board units. */
export function pixelToBoard(L: Layout, px: number, py: number): [number, number] {
  return [(px - L.cx) / L.k, (L.cy - py) / L.k];
}
