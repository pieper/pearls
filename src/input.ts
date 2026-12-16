// Pointer, touch and keyboard input, unified on Pointer Events.
//   The pointer stands behind the shot, like drawing a sling: the pearl flies away from it, so a finger
//   never hides what it aims at (the mouse works the same way, for consistency).
//   Mouse / trackpad: the aim points away from the pointer; click fires. Over the clasp the aim holds
//                still, so a click on the pearl in the clasp fires it the way it was aimed.
//   Touch / pen: press and drag behind the clasp to aim (the guide shows), lift to fire; a tap on the pearl
//                in the clasp fires it the way it is aimed; drag back onto the clasp to cancel the shot.
//   There is no swapping: the next pearl is shown as a clue, but the pearl in the clasp is the one you play.
//   Touch layout: the strip beyond the board is an aim dial, the rim of a great wheel round the
//                board: sliding along it turns the aim, lifting shoots, sliding up onto the board cancels.
//                (A wheel turns rigidly, so pushing its rim swings the aim the same way as dragging behind.)
//   Keys: ←/→ aim, Space/Enter fire, Esc/P pause.

import { pixelToBoard, type Layout } from './render/layout';

export interface InputSink {
  aim(angle: number): void;
  /** The current aim (the dial turns it). */
  getAim(): number;
  fire(): void;
  pause(): void;
  /** Any first gesture (audio unlock). */
  gesture(): void;
}

const CLASP_HIT = 0.16;   // board units
/** Aim dial: radians per CSS px slid along it. */
const DIAL_RATE = 0.0055;

export class Input {
  /** A touch is pressed and aiming (show the guide). */
  aiming = false;
  /** The mouse is over the board (subtle guide). */
  hovering = false;
  pointerType: string = 'mouse';
  /** A finger is on the aim dial. */
  dialing = false;
  private down: { id: number; x: number; y: number; onClasp: boolean; moved: boolean; dial: boolean; lx: number; ly: number } | null = null;
  private keys = new Set<string>();

  constructor(private canvas: HTMLCanvasElement, private getLayout: () => Layout, private sink: InputSink) {
    const c = canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', () => { this.down = null; this.aiming = false; this.dialing = false; });
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.hovering = false; });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
  }

  private board(e: PointerEvent): [number, number] {
    const L = this.getLayout();
    const r = this.canvas.getBoundingClientRect();
    return pixelToBoard(L, (e.clientX - r.left) * (L.W / r.width), (e.clientY - r.top) * (L.H / r.height));
  }

  private px(e: PointerEvent): [number, number] {
    const L = this.getLayout();
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (L.W / r.width), (e.clientY - r.top) * (L.H / r.height)];
  }

  private inDial(e: PointerEvent): boolean {
    const D = this.getLayout().dial;
    if (!D) return false;
    const [x, y] = this.px(e);
    return x >= D.x && x <= D.x + D.w && y >= D.y && y <= D.y + D.h;
  }

  /** On the board (or its frame), clear of the dial strip: sliding there from the dial cancels. */
  private overBoard(e: PointerEvent): boolean {
    const L = this.getLayout(), D = L.dial;
    if (!D) {
      const [x, y] = this.board(e);
      return Math.abs(x) < L.field.hx && Math.abs(y) < L.field.hy;
    }
    // the board ends where the dial begins: a little way past its edge (a molding's width) still counts as the dial
    const [px, py] = this.px(e), tol = 0.06 * L.k;
    return L.portrait ? py < D.y - tol : px < D.x - tol;
  }

  /** Aim away from the pointer: it stands behind the clasp, the pearl flies the other way. Over the
   *  clasp itself the aim holds (so it does not swing about as the pointer crosses the centre). */
  private aimAt(e: PointerEvent) {
    const [x, y] = this.board(e);
    if (Math.hypot(x, y) >= CLASP_HIT) this.sink.aim(Math.atan2(-y, -x));
  }

  private onDown(e: PointerEvent) {
    this.sink.gesture();
    this.pointerType = e.pointerType;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const [x, y] = this.board(e);
    const dial = this.inDial(e);
    // a press on the clasp keeps the aim: a tap there fires the pearl as it is aimed
    const onClasp = !dial && Math.hypot(x, y) < CLASP_HIT;
    this.down = { id: e.pointerId, x: e.clientX, y: e.clientY, onClasp, moved: false, dial, lx: e.clientX, ly: e.clientY };
    try { this.canvas.setPointerCapture(e.pointerId); } catch {}
    if (dial) { this.dialing = true; this.aiming = true; }
    else if (!onClasp) { this.aimAt(e); if (e.pointerType !== 'mouse') this.aiming = true; }
    e.preventDefault();
  }

  private onMove(e: PointerEvent) {
    this.pointerType = e.pointerType;
    if (e.pointerType === 'mouse') this.hovering = true;
    const d = this.down;
    if (d && d.id === e.pointerId) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) d.moved = true;
      if (d.dial) {
        // the tangential part of the slide, about the board centre, turns the aim
        const [x, y] = this.board(e);
        const r = Math.hypot(x, y) || 1;
        const dx = e.clientX - d.lx, dy = -(e.clientY - d.ly);
        d.lx = e.clientX; d.ly = e.clientY;
        this.aiming = this.dialing = !this.overBoard(e);
        if (this.dialing) this.sink.aim(this.sink.getAim() + ((x * dy - y * dx) / r) * DIAL_RATE);
        return;
      }
      if (d.onClasp && !d.moved) return;
      if (d.onClasp && d.moved) { d.onClasp = false; if (e.pointerType !== 'mouse') this.aiming = true; }
      const [x, y] = this.board(e);
      this.aiming = e.pointerType !== 'mouse' && Math.hypot(x, y) >= CLASP_HIT;
      this.aimAt(e);
      return;
    }
    if (e.pointerType === 'mouse') this.aimAt(e);
  }

  private onUp(e: PointerEvent) {
    const d = this.down;
    if (!d || d.id !== e.pointerId) return;
    this.down = null;
    this.aiming = false;
    if (d.dial) {
      this.dialing = false;
      if (!this.overBoard(e)) this.sink.fire();   // slid up onto the board: cancelled
      return;
    }
    const [x, y] = this.board(e);
    const onClaspNow = Math.hypot(x, y) < CLASP_HIT;
    // a finger dragged back onto the clasp cancels; a tap on it (or any click) fires
    if (onClaspNow && e.pointerType !== 'mouse' && !(d.onClasp && !d.moved)) return;
    this.aimAt(e);
    this.sink.fire();
  }

  private onKey(e: KeyboardEvent, isDown: boolean) {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key;
    if (isDown) {
      this.sink.gesture();
      if (k === ' ' || k === 'Enter') { e.preventDefault(); this.sink.fire(); }
      else if (k === 'Escape' || k === 'p' || k === 'P') this.sink.pause();
    }
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
      e.preventDefault();
      if (isDown) this.keys.add(k); else this.keys.delete(k);
    }
  }

  /** Keyboard aim: radians per second applied by the game loop. */
  keyTurn(): number {
    let t = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('ArrowUp')) t += 1;
    if (this.keys.has('ArrowRight') || this.keys.has('ArrowDown')) t -= 1;
    return t * 1.8;
  }
}
