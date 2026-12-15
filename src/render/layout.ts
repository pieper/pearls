// Screen layout: where the velvet board sits in the jewel box, and the HUD compartments around it.
// Portrait puts the plaques above and below the board; landscape puts them left and right.

export interface Rect { x: number; y: number; w: number; h: number }

export interface Layout {
  W: number; H: number; dpr: number;
  portrait: boolean;
  /** Board centre in device px (y down) and px per board unit. */
  cx: number; cy: number; k: number;
  /** HUD compartments in device px: [top|left, bottom|right]. */
  hud: [Rect, Rect];
  /** board → clip transform: clip = board * [sx, sy] + [ox, oy] */
  b2c: [number, number, number, number];
}

export interface Insets { top: number; right: number; bottom: number; left: number }

export function computeLayout(W: number, H: number, dpr: number, safe: Insets): Layout {
  const t = safe.top * dpr, r = safe.right * dpr, b = safe.bottom * dpr, l = safe.left * dpr;
  const aw = W - l - r, ah = H - t - b;
  const portrait = ah >= aw * 1.12;
  let S: number, cx: number, cy: number;
  let hud: [Rect, Rect];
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
  const k = S / 2 / 1.06;
  const b2c: [number, number, number, number] = [(2 * k) / W, (2 * k) / H, (2 * cx) / W - 1, 1 - (2 * cy) / H];
  return { W, H, dpr, portrait, cx, cy, k, hud, b2c };
}

/** Device px → board units. */
export function pixelToBoard(L: Layout, px: number, py: number): [number, number] {
  return [(px - L.cx) / L.k, (L.cy - py) / L.k];
}
