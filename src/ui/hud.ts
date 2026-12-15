// DOM HUD over the WebGPU canvas: two plaques set into the cartouches, score floats, spell
// announcements, and the modal cards (title, pause and settings, level won, life lost, game over).

import type { Layout } from '../render/layout';
import type { Sim } from '../sim/sim';
import { LEVELS } from '../sim/levels';

export type AimGuide = 'off' | 'subtle' | 'full';
export interface Settings { guide: AimGuide; sound: boolean }

/** Latin for "twice", "thrice"…: the stages of a chain reaction. */
const STAGE = ['', '', 'bis', 'ter', 'quater', 'quinquies', 'sexies', 'septies', 'octies', 'novies', 'decies'];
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

  constructor(root: HTMLElement, private actions: HudActions, public settings: Settings, public unlocked: () => number) {
    this.root = root;
    root.innerHTML = `
      <div class="plaque a"><div class="lvl"></div><div class="name"></div></div>
      <div class="plaque b"><div class="bonus"></div><div class="score"></div><div class="lives"></div></div>
      <button class="menu" aria-label="Menu">❦</button>
      <div class="floats"></div>
      <div class="banner"></div>
      <div class="modal" hidden></div>`;
    this.a = root.querySelector('.plaque.a')!;
    this.b = root.querySelector('.plaque.b')!;
    this.floats = root.querySelector('.floats')!;
    this.banner = root.querySelector('.banner')!;
    this.modal = root.querySelector('.modal')!;
    this.menuBtn = root.querySelector('.menu')!;
    this.scoreEl = this.b.querySelector('.score')!;
    this.bonusEl = this.b.querySelector('.bonus')!;
    this.menuBtn.addEventListener('click', (e) => { e.stopPropagation(); this.showPause(); });
  }

  place(L: Layout) {
    const d = L.dpr;
    const put = (el: HTMLElement, r: { x: number; y: number; w: number; h: number }) => {
      el.style.left = `${(r.x + r.w / 2) / d}px`;
      el.style.top = `${(r.y + r.h / 2) / d}px`;
      el.style.width = `${(r.w * (L.portrait ? 0.44 : 0.72)) / d}px`;
    };
    put(this.a, L.hud[0]);
    put(this.b, L.hud[1]);
    this.root.classList.toggle('portrait', L.portrait);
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
    this.a.querySelector('.lvl')!.textContent = `Niveau ${roman(sim.levelIdx + 1)}`;
    this.a.querySelector('.name')!.textContent = sim.level.name;
    this.scoreEl.textContent = shown.toLocaleString('fr-FR');
    this.b.querySelector('.lives')!.innerHTML = '<i></i>'.repeat(Math.max(0, sim.lives));
  }

  /** A chain-reaction stage paid out: flash the score, with the bonus tallied over the whole chain. */
  bonus(points: number, combo: number) {
    const now = performance.now();
    if (now - this.tallyT > 2600) this.tally = 0;
    this.tally += points;
    this.tallyT = now;
    const word = STAGE[combo] ?? '';
    this.bonusEl.innerHTML = `×${combo}${word ? ` <i>${word}</i>` : ''} <b>+${this.tally.toLocaleString('fr-FR')}</b>`;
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
    this.modal.innerHTML = `<div class="card">${html}</div>`;
    this.modal.hidden = false;
    this.modalOpen = true;
    wire(this.modal);
  }

  close() { this.modal.hidden = true; this.modalOpen = false; }

  private btn(el: HTMLElement, sel: string, fn: () => void) {
    el.querySelector(sel)?.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  }

  showTitle(best: number) {
    const n = this.unlocked();
    const levels = LEVELS.slice(0, n).map((l, i) => `<button class="lv" data-i="${i}"><em>${roman(i + 1)}</em>${l.name}</button>`).join('');
    this.open(`
      <div class="sigil">◈</div>
      <h1>Perles</h1>
      <p class="tag">Match three to melt them into light.<br/>Take your time: the strand stirs only after each shot.</p>
      <button class="go primary">Commencer</button>
      ${n > 1 ? `<div class="levels">${levels}</div>` : ''}
      ${best > 0 ? `<p class="best">Meilleur score · ${best.toLocaleString('fr-FR')}</p>` : ''}
      <p class="how">Drag and release to shoot · tap the clasp to swap</p>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.start(Math.max(0, n - 1)); });
      el.querySelectorAll<HTMLButtonElement>('.lv').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation(); this.close(); this.actions.start(Number(b.dataset.i));
      }));
    });
  }

  showPause() {
    const s = this.settings;
    const opt = (k: string, v: string, label: string, on: boolean) => `<button class="opt${on ? ' on' : ''}" data-k="${k}" data-v="${v}">${label}</button>`;
    this.open(`
      <h2>Pause</h2>
      <div class="row"><label>Aim guide</label>${opt('guide', 'off', 'Off', s.guide === 'off')}${opt('guide', 'subtle', 'Subtle', s.guide === 'subtle')}${opt('guide', 'full', 'Full', s.guide === 'full')}</div>
      <div class="row"><label>Sound</label>${opt('sound', '1', 'On', s.sound)}${opt('sound', '0', 'Off', !s.sound)}</div>
      <button class="go primary">Reprendre</button>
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
      <h2>Sortilège lié</h2>
      <p class="tag">${sim.level.name} is bound.</p>
      <div class="final"><div><label>Track unspent</label><b>+${bonus}</b></div><div><label>Thrift</label><b>+${timeBonus}</b></div><div><label>Score</label><b>${sim.score.toLocaleString('fr-FR')}</b></div></div>
      <p class="stats">Best chain ×${sim.stats.maxCombo} · ${sim.stats.cleared} pearls melted · ${sim.stats.gaps} gap shots</p>
      <button class="go primary">Niveau ${roman(((sim.levelIdx + 1) % LEVELS.length) + 1)}</button>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.next(); });
    });
  }

  showLost(sim: Sim) {
    this.open(`
      <div class="sigil dim">☾</div>
      <h2>L'abîme</h2>
      <p class="tag">The strand slipped into the abyss. ${sim.lives} ${sim.lives === 1 ? 'life remains' : 'lives remain'}.</p>
      <button class="go primary">Encore</button>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.retry(); });
    });
  }

  showOver(sim: Sim) {
    this.open(`
      <div class="sigil dim">☾</div>
      <h2>Fin</h2>
      <p class="tag">The spell is broken at ${sim.level.name}.</p>
      <div class="final"><div><label>Score</label><b>${sim.score.toLocaleString('fr-FR')}</b></div></div>
      <button class="go primary">Recommencer</button>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.newGame(); });
    });
  }
}
