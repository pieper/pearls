// DOM HUD over the WebGPU canvas: two plaques set into the cartouches, score floats, spell
// announcements, and the modal cards (title, pause and settings, level won, life lost, game over).

import type { Layout } from '../render/layout';
import type { Sim } from '../sim/sim';
import { LEVELS } from '../sim/levels';

export type AimGuide = 'off' | 'subtle' | 'full';
export interface Settings { guide: AimGuide; sound: boolean }

/** The stages of a chain reaction. */
const STAGE = ['', '', 'Double', 'Triple', 'Quadruple', 'Quintuple', 'Sextuple', 'Septuple', 'Octuple'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
export const roman = (n: number) => ROMAN[n - 1] ?? String(n);

export interface HudActions {
  start(level: number): void;
  resume(): void;
  retry(): void;
  next(): void;
  newGame(): void;
  settings(s: Settings): void;
}

export class Hud {
  private root: HTMLElement;
  private a: HTMLElement;
  private b: HTMLElement;
  private floats: HTMLElement;
  private banner: HTMLElement;
  private modal: HTMLElement;
  private menuBtn: HTMLButtonElement;
  private dialEl: HTMLElement;
  private rail: HTMLElement;
  private compact = false;
  private dialKey = '';
  private last = '';
  private scoreEl: HTMLElement;
  private bonusEl: HTMLElement;
  /** The score as shown: it counts up to the real one. */
  private shown = 0;
  private shownLevel = -1;
  private tickT = 0;
  private tally = 0;
  private tallyT = -1e9;
  modalOpen = false;
  /** The title card is up: no game in hand, a safe moment to load a new version. */
  atTitle = false;
  onTitle: (() => void) | null = null;

  constructor(root: HTMLElement, private actions: HudActions, public settings: Settings, public unlocked: () => number) {
    this.root = root;
    root.innerHTML = `
      <div class="plaque a"><div class="lvl"></div><div class="name"></div></div>
      <div class="plaque b"><div class="bonus"></div><div class="score"></div><div class="lives"></div></div>
      <button class="menu" aria-label="Menu">❦</button>
      <div class="floats"></div>
      <div class="banner"></div>
      <div class="dial" hidden><div class="rail"></div><span>slide here to aim · lift to shoot</span></div>
      <div class="modal" hidden></div>`;
    this.a = root.querySelector('.plaque.a')!;
    this.b = root.querySelector('.plaque.b')!;
    this.floats = root.querySelector('.floats')!;
    this.banner = root.querySelector('.banner')!;
    this.modal = root.querySelector('.modal')!;
    this.menuBtn = root.querySelector('.menu')!;
    this.dialEl = root.querySelector('.dial')!;
    this.rail = root.querySelector('.dial .rail')!;
    this.scoreEl = this.b.querySelector('.score')!;
    this.bonusEl = this.b.querySelector('.bonus')!;
    this.menuBtn.addEventListener('click', (e) => { e.stopPropagation(); this.showPause(); });
  }

  place(L: Layout) {
    const d = L.dpr;
    const at = (el: HTMLElement, x: number, y: number, w: number) => {
      el.style.left = `${x / d}px`;
      el.style.top = `${y / d}px`;
      el.style.width = `${w / d}px`;
    };
    const put = (el: HTMLElement, r: { x: number; y: number; w: number; h: number }) =>
      at(el, r.x + r.w / 2, r.y + r.h / 2, r.w * (L.portrait ? 0.44 : 0.72));
    this.compact = L.compact;
    this.root.classList.toggle('portrait', L.portrait);
    this.root.classList.toggle('compact', L.compact);
    if (L.compact) {
      // both plaques share the strip: side by side on top, or one above the other on the left
      const r = L.hud[0];
      if (L.portrait) {
        at(this.a, r.x + r.w * 0.27, r.y + r.h / 2, r.w * 0.48);
        at(this.b, r.x + r.w * 0.73, r.y + r.h / 2, r.w * 0.42);
      } else {
        at(this.a, r.x + r.w / 2, r.y + r.h * 0.37, r.w * 0.86);
        at(this.b, r.x + r.w / 2, r.y + r.h * 0.63, r.w * 0.86);
      }
    } else {
      put(this.a, L.hud[0]);
      put(this.b, L.hud[1]);
    }
    const D = L.dial;
    this.dialEl.hidden = !D;
    if (D) {
      const s = this.dialEl.style;
      s.left = `${D.x / d}px`; s.top = `${D.y / d}px`; s.width = `${D.w / d}px`; s.height = `${D.h / d}px`;
    }
  }

  /** The dial's engraved ticks slide with the aim while a finger turns it. */
  dial(on: boolean, aim: number) {
    if (this.dialEl.hidden) return;
    const off = (aim / 0.0055) % 28;
    const key = `${on}|${off.toFixed(1)}`;
    if (key === this.dialKey) return;
    this.dialKey = key;
    this.dialEl.classList.toggle('on', on);
    this.rail.style.backgroundPosition = this.root.classList.contains('portrait') ? `${off}px 0` : `0 ${-off}px`;
  }

  update(sim: Sim) {
    // the score counts up to its new value, glowing while it climbs
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.tickT) / 1000);
    this.tickT = now;
    if (sim.score < this.shown || sim.levelIdx !== this.shownLevel) { this.shown = sim.score; this.shownLevel = sim.levelIdx; }
    if (this.shown < sim.score) this.shown = Math.min(sim.score, this.shown + Math.max(1, (sim.score - this.shown) * (1 - Math.exp(-dt * 5))));
    const shown = Math.floor(this.shown);
    this.scoreEl.classList.toggle('counting', shown < sim.score);
    const key = `${sim.levelIdx}|${shown}|${sim.lives}`;
    if (key === this.last) return;
    this.last = key;
    this.a.querySelector('.lvl')!.textContent = `Level ${roman(sim.levelIdx + 1)}`;
    this.a.querySelector('.name')!.textContent = sim.level.name;
    this.scoreEl.textContent = shown.toLocaleString('en-US');
    this.b.querySelector('.lives')!.innerHTML = '<i></i>'.repeat(Math.max(0, sim.lives));
  }

  /** A chain-reaction stage paid out: flash the score, with the bonus tallied over the whole chain. */
  bonus(points: number, combo: number) {
    const now = performance.now();
    if (now - this.tallyT > 2600) this.tally = 0;
    this.tally += points;
    this.tallyT = now;
    const word = STAGE[combo] ?? '';
    this.bonusEl.innerHTML = `<i>${word || `×${combo}`} chain</i> <b>+${this.tally.toLocaleString('en-US')}</b>`;
    for (const el of [this.bonusEl, this.scoreEl]) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
  }

  float(L: Layout, bx: number, by: number, text: string, color = '#ffe7b0', big = false) {
    const el = document.createElement('div');
    el.className = 'float' + (big ? ' big' : '');
    el.textContent = text;
    el.style.left = `${(L.cx + bx * L.k) / L.dpr}px`;
    el.style.top = `${(L.cy - by * L.k) / L.dpr}px`;
    el.style.color = color;
    this.floats.appendChild(el);
    setTimeout(() => el.remove(), 1400);
  }

  announce(title: string, sub = '') {
    this.banner.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
    this.banner.classList.remove('show');
    void this.banner.offsetWidth;
    this.banner.classList.add('show');
  }

  private open(html: string, wire: (el: HTMLElement) => void) {
    this.atTitle = false;
    this.modal.innerHTML = `<div class="card">${html}</div>`;
    this.modal.hidden = false;
    this.modalOpen = true;
    wire(this.modal);
  }

  close() { this.modal.hidden = true; this.modalOpen = false; this.atTitle = false; }

  private btn(el: HTMLElement, sel: string, fn: () => void) {
    el.querySelector(sel)?.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  }

  showTitle(best: number) {
    const n = this.unlocked();
    const levels = LEVELS.slice(0, n).map((l, i) => `<button class="lv" data-i="${i}"><em>${roman(i + 1)}</em>${l.name}</button>`).join('');
    this.open(`
      <div class="sigil">◈</div>
      <h1>Pearls</h1>
      <p class="tag">Match three to melt them into light.<br/>Take your time: the strand stirs only after each shot.</p>
      <button class="go primary">Begin</button>
      ${n > 1 ? `<div class="levels">${levels}</div>` : ''}
      ${best > 0 ? `<p class="best">Best score · ${best.toLocaleString('en-US')}</p>` : ''}
      <p class="how">${this.compact ? 'Slide along the dial to aim, lift to shoot · or touch the board · tap the clasp or the next pearl to swap' : 'Drag and release to shoot · tap the clasp or the next pearl to swap'}</p>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.start(Math.max(0, n - 1)); });
      el.querySelectorAll<HTMLButtonElement>('.lv').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation(); this.close(); this.actions.start(Number(b.dataset.i));
      }));
    });
    this.atTitle = true;
    this.onTitle?.();
  }

  showPause() {
    const s = this.settings;
    const opt = (k: string, v: string, label: string, on: boolean) => `<button class="opt${on ? ' on' : ''}" data-k="${k}" data-v="${v}">${label}</button>`;
    this.open(`
      <h2>Pause</h2>
      <div class="row"><label>Aim guide</label>${opt('guide', 'off', 'Off', s.guide === 'off')}${opt('guide', 'subtle', 'Subtle', s.guide === 'subtle')}${opt('guide', 'full', 'Full', s.guide === 'full')}</div>
      <div class="row"><label>Sound</label>${opt('sound', '1', 'On', s.sound)}${opt('sound', '0', 'Off', !s.sound)}</div>
      <button class="go primary">Resume</button>
      <div class="row2"><button class="restart">Restart level</button><button class="title">Title</button></div>`, (el) => {
      el.querySelectorAll<HTMLButtonElement>('.opt').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        const k = b.dataset.k!, v = b.dataset.v!;
        if (k === 'guide') s.guide = v as AimGuide;
        if (k === 'sound') s.sound = v === '1';
        this.actions.settings(s);
        this.showPause();
      }));
      this.btn(el, '.go', () => { this.close(); this.actions.resume(); });
      this.btn(el, '.restart', () => { this.close(); this.actions.retry(); });
      this.btn(el, '.title', () => { this.showTitle(0); });
    });
  }

  showWon(sim: Sim, bonus: number, timeBonus: number) {
    this.open(`
      <div class="sigil">✶</div>
      <h2>Spellbound</h2>
      <p class="tag">${sim.level.name} is bound.</p>
      <div class="final"><div><label>Track unspent</label><b>+${bonus}</b></div><div><label>Thrift</label><b>+${timeBonus}</b></div><div><label>Score</label><b>${sim.score.toLocaleString('en-US')}</b></div></div>
      <p class="stats">Best chain ×${sim.stats.maxCombo} · ${sim.stats.cleared} pearls melted · ${sim.stats.gaps} gap shots</p>
      <button class="go primary">Level ${roman(((sim.levelIdx + 1) % LEVELS.length) + 1)}</button>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.next(); });
    });
  }

  showLost(sim: Sim) {
    this.open(`
      <div class="sigil dim">☾</div>
      <h2>The Abyss</h2>
      <p class="tag">The strand slipped into the abyss. ${sim.lives} ${sim.lives === 1 ? 'life remains' : 'lives remain'}.</p>
      <button class="go primary">Try Again</button>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.retry(); });
    });
  }

  showOver(sim: Sim) {
    this.open(`
      <div class="sigil dim">☾</div>
      <h2>The End</h2>
      <p class="tag">The spell is broken at ${sim.level.name}.</p>
      <div class="final"><div><label>Score</label><b>${sim.score.toLocaleString('en-US')}</b></div></div>
      <button class="go primary">Begin Again</button>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.newGame(); });
    });
  }
}
