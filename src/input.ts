// Pointer, touch and keyboard input, unified on Pointer Events.
//   Mouse / trackpad: the aim follows the pointer; click fires; right-click or a click on the clasp swaps.
//   Touch / pen: press and drag to aim (the guide shows), lift to fire; tap the clasp to swap;
//                drag back onto the clasp to cancel the shot.
//   Keys: ←/→ aim, Space/Enter fire, Tab/S swap, Esc/P pause.

import { pixelToBoard, type Layout } from './render/layout';

export interface InputSink {
  aim(angle: number): void;
  fire(): void;
  swap(): void;
  pause(): void;
  /** Any first gesture (audio unlock). */
  gesture(): void;
}

const CLASP_HIT = 0.16;   // board units

export class Input {
  /** A touch is pressed and aiming (show the guide). */
  aiming = false;
  /** The mouse is over the board (subtle guide). */
  hovering = false;
  pointerType: string = 'mouse';
  private down: { id: number; x: number; y: number; onClasp: boolean; moved: boolean } | null = null;
  private keys = new Set<string>();

  constructor(private canvas: HTMLCanvasElement, private getLayout: () => Layout, private sink: InputSink) {
    const c = canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', () => { this.down = null; this.aiming = false; });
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

  private aimAt(e: PointerEvent) {
    const [x, y] = this.board(e);
    if (Math.hypot(x, y) > 0.02) this.sink.aim(Math.atan2(y, x));
  }

  private onDown(e: PointerEvent) {
    this.sink.gesture();
    this.pointerType = e.pointerType;
    if (e.pointerType === 'mouse' && e.button === 2) { this.sink.swap(); return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const [x, y] = this.board(e);
    const onClasp = Math.hypot(x, y) < CLASP_HIT;
    this.down = { id: e.pointerId, x: e.clientX, y: e.clientY, onClasp, moved: false };
    try { this.canvas.setPointerCapture(e.pointerId); } catch {}
    if (!onClasp) { this.aimAt(e); if (e.pointerType !== 'mouse') this.aiming = true; }
    e.preventDefault();
  }

  private onMove(e: PointerEvent) {
    this.pointerType = e.pointerType;
    if (e.pointerType === 'mouse') this.hovering = true;
    const d = this.down;
    if (d && d.id === e.pointerId) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) d.moved = true;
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
    const [x, y] = this.board(e);
    const onClaspNow = Math.hypot(x, y) < CLASP_HIT;
    if (d.onClasp && !d.moved) { this.sink.swap(); return; }
    if (onClaspNow) return; // dragged back onto the clasp: cancel
    this.aimAt(e);
    this.sink.fire();
  }

  private onKey(e: KeyboardEvent, isDown: boolean) {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key;
    if (isDown) {
      this.sink.gesture();
      if (k === ' ' || k === 'Enter') { e.preventDefault(); this.sink.fire(); }
      else if (k === 'Tab' || k === 's' || k === 'S') { e.preventDefault(); this.sink.swap(); }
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
