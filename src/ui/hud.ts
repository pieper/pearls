// DOM HUD over the WebGPU canvas: two plaques set into the cartouches, score floats, spell
// announcements, the records (the best to beat, the Hall of Pearls, the jewel box, jewels revealed),
// and the modal cards (title, pause and settings, level won, life lost, game over).

import type { Layout } from '../render/layout';
import type { Sim } from '../sim/sim';
import { LEVELS } from '../sim/levels';
import { GRADE_NAMES, fmt, isHidden, type Grade, type Jewel, type JewelKind, type Records, type RunSummary } from '../records';
import { JEWELS, JEWEL_ORDER, gemSvg, gradeLabel, settingSvg } from './gems';

export type AimGuide = 'off' | 'subtle' | 'full';
export interface Settings { guide: AimGuide; sound: boolean }

/** The stages of a chain reaction. */
const STAGE = ['', '', 'Double', 'Triple', 'Quadruple', 'Quintuple', 'Sextuple', 'Septuple', 'Octuple'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
export const roman = (n: number) => ROMAN[n - 1] ?? String(n);
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

export interface HudActions {
  start(level: number): void;
  /** Back to the title from a game in hand: the run ends. */
  abandon(): RunSummary | null;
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
  private hallEl: HTMLElement;
  private boxEl: HTMLElement;
  private revealEl: HTMLElement;
  private reveals: Array<{ kind: JewelKind; grade: Grade; title: string; sub: string }> = [];
  private revealing = false;
  private progKey = '';
  private sideKey = '';
  private note: { text: string; until: number } | null = null;
  /** The records the HUD shows (set by the game). */
  records: Records | null = null;
  modalOpen = false;
  /** The title card is up: no game in hand, a safe moment to load a new version. */
  atTitle = false;
  onTitle: (() => void) | null = null;

  constructor(root: HTMLElement, private actions: HudActions, public settings: Settings, public unlocked: () => number) {
    this.root = root;
    root.innerHTML = `
      <div class="plaque a"><div class="lvl"></div><div class="name"></div><div class="lbest"><i class="bar"><b></b></i><span></span></div></div>
      <div class="plaque b"><div class="bonus"></div><div class="score"></div><i class="bar"><b></b></i><div class="row2"><span class="bt"></span><div class="lives"></div></div></div>
      <div class="hall side" hidden></div>
      <div class="box side" hidden></div>
      <div class="reveal"></div>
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
    this.hallEl = root.querySelector('.hall.side')!;
    this.boxEl = root.querySelector('.box.side')!;
    this.revealEl = root.querySelector('.reveal')!;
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
    // desktop, side by side: the hall under the score's cartouche, the jewel box under the level's;
    // jewels are revealed above the score. Elsewhere a jewel is revealed in place of the level plaque.
    const side = !L.compact && !L.portrait;
    this.hallEl.hidden = this.boxEl.hidden = !side;
    this.root.classList.toggle('side', side);
    if (side) {
      const [h0, h1] = L.hud;
      const wcap = 300 * d;
      at(this.hallEl, h1.x + h1.w / 2, h1.y + h1.h * 0.765, Math.min(h1.w * 0.76, wcap));
      at(this.boxEl, h0.x + h0.w / 2, h0.y + h0.h * 0.765, Math.min(h0.w * 0.76, wcap));
      at(this.revealEl, h1.x + h1.w / 2, h1.y + h1.h * 0.13, Math.min(h1.w * 0.76, wcap));
    } else {
      const r = this.a.getBoundingClientRect();
      this.revealEl.style.left = this.a.style.left;
      this.revealEl.style.top = this.a.style.top;
      this.revealEl.style.width = `${Math.max(r.width, parseFloat(this.a.style.width) || 0)}px`;
    }
    this.sideKey = '';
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

  // ------------------------------------------------------------------ records

  /** The best to beat beside the score, this level's best beside its name, and (desktop) the hall and box. */
  progress(sim: Sim) {
    const R = this.records;
    if (!R) return;
    const best = R.best, score = Math.floor(this.shown);
    const lb = R.levelBest, ls = sim.levelScore;
    const now = performance.now();
    if (this.note && now > this.note.until) this.note = null;
    const key = `${best}|${score}|${R.passed}|${lb}|${ls}|${R.levelBeaten}|${R.inRun}|${this.note?.text ?? ''}|${sim.levelIdx}`;
    if (key !== this.progKey) {
      this.progKey = key;
      // the score's side: how far to the best, then how far past it
      const bar = this.b.querySelector<HTMLElement>('.bar')!, bt = this.b.querySelector<HTMLElement>('.bt')!;
      const has = best > 0 && R.inRun;
      const frac = has ? Math.min(1, score / best) : 0;
      bar.hidden = !has;
      (bar.firstElementChild as HTMLElement).style.width = `${(frac * 100).toFixed(1)}%`;
      const passed = R.passed && has;
      this.b.classList.toggle('near', has && !passed && frac >= 0.9);
      this.b.classList.toggle('passed', passed);
      bt.textContent = this.note?.text ?? (passed ? `new best +${fmt(score - best)}` : has ? `best ${fmt(best)}` : best > 0 ? `best ${fmt(best)}` : '');
      // the level's side
      const lbe = this.a.querySelector<HTMLElement>('.lbest')!;
      const lhas = lb > 0 && R.inRun;
      lbe.hidden = !lhas;
      if (lhas) {
        (lbe.querySelector('.bar b') as HTMLElement).style.width = `${(Math.min(1, ls / lb) * 100).toFixed(1)}%`;
        lbe.querySelector('span')!.textContent = R.levelBeaten ? 'past your best here' : `best here ${fmt(lb)}`;
      }
      this.a.classList.toggle('passed', lhas && R.levelBeaten);
      this.a.classList.toggle('near', lhas && !R.levelBeaten && ls / lb >= 0.9);
    }
    if (!this.hallEl.hidden) {
      const skey = `${score}|${R.jewels.length}|${R.rank()}|${R.hall().length}`;
      if (skey !== this.sideKey) {
        this.sideKey = skey;
        this.hallEl.innerHTML = this.hallHtml(5);
        this.boxEl.innerHTML = this.boxHtml(26, true);
      }
    }
  }

  /** A passing word beside the score (a climb in the hall), for a few seconds. */
  notice(text: string, ms = 3200) { this.note = { text, until: performance.now() + ms }; }

  /** A jewel appears beside the plaques, a sheen crosses it once, and it fades. One at a time. */
  reveal(kind: JewelKind, grade: Grade, title: string, sub: string) {
    this.reveals.push({ kind, grade, title, sub });
    if (!this.revealing) this.nextReveal();
  }

  private nextReveal() {
    const r = this.reveals.shift();
    if (!r) { this.revealing = false; this.root.classList.remove('revealing'); return; }
    this.revealing = true;
    this.root.classList.add('revealing');
    // on a phone strip, only the first clause of the subtitle
    const sub = this.compact ? r.sub.split(' · ')[0] : r.sub;
    this.revealEl.innerHTML = `${gemSvg(r.kind, r.grade, this.compact ? 34 : 48)}<div class="rt"><b>${r.title}</b><span>${sub}</span></div>`;
    this.revealEl.classList.remove('show');
    void this.revealEl.offsetWidth;
    this.revealEl.classList.add('show');
    setTimeout(() => this.nextReveal(), 5600);
  }

  private hallHtml(n: number): string {
    const R = this.records;
    if (!R) return '';
    const rows = R.hall();
    if (!rows.length) return '';
    let shown = rows.slice(0, n);
    const cur = rows.find((r) => r.current);
    if (cur && cur.rank > n) shown = [...rows.slice(0, n - 1), cur];
    const day = (t: number) => {
      const d = new Date(t), today = new Date();
      return d.toDateString() === today.toDateString() ? 'today' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    };
    return `<h3>Hall of Pearls</h3><ol>${shown.map((r, i) => `${i > 0 && r.rank > shown[i - 1].rank + 1 ? '<li class="gap">⋯</li>' : ''}<li class="${r.current ? 'cur' : ''}"><em>${r.rank}</em><b>${fmt(r.score)}</b><span>${roman(r.level + 1)}</span><time>${day(r.at)}</time></li>`).join('')}</ol>`;
  }

  private boxHtml(px: number, small = false): string {
    const R = this.records;
    if (!R) return '';
    const counts = R.counts();
    const best = new Map<JewelKind, Grade>();
    for (const j of R.jewels) best.set(j.kind, Math.max(best.get(j.kind) ?? 0, j.grade) as Grade);
    const cells = JEWEL_ORDER.map((k) => {
      const n = counts[k] ?? 0;
      const info = JEWELS[k];
      const title = n ? `${info.name} × ${n}: ${info.how}` : info.hidden ? 'A hidden treasure' : `${info.name}: ${info.how}`;
      return `<div class="slot${n ? ' got' : ''}" title="${title}">${n ? gemSvg(k, best.get(k) ?? 0, px) : settingSvg(!!info.hidden, px)}${n > 1 ? `<sup>${n}</sup>` : ''}</div>`;
    }).join('');
    const found = JEWEL_ORDER.filter((k) => counts[k]).length;
    return `<h3>Jewel box <small>${found} of ${JEWEL_ORDER.length}</small></h3><div class="gems${small ? ' small' : ''}">${cells}</div>`;
  }

  private jewelRows(js: readonly Jewel[]): string {
    return js.map((j) => `<div class="jrow">${gemSvg(j.kind, j.grade, 46)}<div><b>${isHidden(j.kind) ? `A hidden treasure: ${JEWELS[j.kind].name}` : gradeLabel(j.kind, j.grade)}</b><span>${j.note}</span></div></div>`).join('');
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

  /** The newest multiplier label: it gives way when the next stage's label comes, so they never pile up. */
  private lastMult: HTMLElement | null = null;

  /** A float's position in CSS px, kept clear of the edges so a label is never cut off. */
  private floatAt(L: Layout, bx: number, by: number, el: HTMLElement, margin: number) {
    const w = this.floats.clientWidth || innerWidth, h = this.floats.clientHeight || innerHeight;
    const x = Math.min(w - margin, Math.max(margin, (L.cx + bx * L.k) / L.dpr));
    const y = Math.min(h - margin, Math.max(margin, (L.cy - by * L.k) / L.dpr));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  /** A stage of a chain reaction: its multiplier floats up, larger with every stage, with its points beneath. */
  multiplier(L: Layout, bx: number, by: number, stage: number, points: number) {
    const prev = this.lastMult?.querySelector<HTMLElement>('.in');
    if (prev) prev.style.opacity = '0';
    const el = document.createElement('div');
    el.className = 'float mult';
    el.innerHTML = `<div class="in"><b>×${stage}</b><small>+${points.toLocaleString('en-US')}</small></div>`;
    el.style.setProperty('--s', String(Math.min(1.6, 1 + 0.2 * (stage - 2))));
    this.floatAt(L, bx, by, el, 60);
    this.floats.appendChild(el);
    this.lastMult = el;
    setTimeout(() => el.remove(), 2300);
  }

  /** A chain reaction has ended: its bonus floats up where it finished. */
  chain(L: Layout, bx: number, by: number, stages: number, bonus: number) {
    const el = document.createElement('div');
    el.className = 'float chainf';
    el.innerHTML = `<span>${STAGE[stages] ?? `×${stages}`} chain</span><b>+${bonus.toLocaleString('en-US')}</b>`;
    this.floatAt(L, bx, by, el, 80);
    this.floats.appendChild(el);
    setTimeout(() => el.remove(), 2900);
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

  showTitle(best: number, last: RunSummary | null = null) {
    const n = this.unlocked();
    const R = this.records;
    const away = R?.welcome.splice(0) ?? [];
    const lastHtml = last && last.score > 0 ? this.runHtml(last) : '';
    const levels = LEVELS.slice(0, n).map((l, i) => `<button class="lv" data-i="${i}"><em>${roman(i + 1)}</em>${l.name}</button>`).join('');
    this.open(`
      <div class="sigil">◈</div>
      <h1>Pearls</h1>
      <p class="tag">Match three to melt them into light.<br/>Take your time: the strand stirs only after each shot.</p>
      <button class="go primary">Begin</button>
      ${n > 1 ? `<div class="levels">${levels}</div>` : ''}
      ${lastHtml}
      ${away.length ? `<p class="best">Set in your jewel box since your last visit</p><div class="jewels">${this.jewelRows(away)}</div>` : ''}
      ${R && R.hall().length ? `<div class="hall">${this.hallHtml(5)}</div>` : best > 0 ? `<p class="best">Best score · ${best.toLocaleString('en-US')}</p>` : ''}
      ${R ? `<div class="box">${this.boxHtml(30)}</div>` : ''}
      <p class="how">${this.compact ? 'Slide along the dial to aim, lift to shoot · or drag on the board: the pearl flies away from your finger · the small pearl shows what comes next' : 'The pearl flies away from the pointer · click to shoot · the small pearl shows what comes next'}</p>
      <p class="how">Chain reactions multiply: ×2, ×3, ×4… and a long chain earns a rich bonus · a rainbow pearl takes the colour it touches · a fire pearl's set bursts one more pearl on each side</p>`, (el) => {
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
      <div class="row2"><button class="restart">Restart level</button><button class="title">Title</button></div>
      ${this.records?.hall().length ? `<div class="hall">${this.hallHtml(5)}</div>` : ''}
      ${this.records ? `<div class="box">${this.boxHtml(28)}</div>` : ''}`, (el) => {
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
      this.btn(el, '.title', () => { const sum = this.actions.abandon(); this.showTitle(0, sum); });
    });
  }

  showWon(sim: Sim, bonus: number, timeBonus: number, jewels: Jewel[] = [], levelBefore = 0) {
    const gotLevel = jewels.some((j) => !isHidden(j.kind));
    const close = !gotLevel && levelBefore > 0
      ? `<p class="best">Your best here is ${fmt(levelBefore)} · this time ${fmt(sim.levelScore)}, ${Math.round((100 * sim.levelScore) / levelBefore)}% of it</p>` : '';
    this.open(`
      <div class="sigil">✶</div>
      <h2>Spellbound</h2>
      <p class="tag">${sim.level.name} is bound.</p>
      <div class="final"><div><label>Track unspent</label><b>+${bonus}</b></div><div><label>Thrift</label><b>+${timeBonus}</b></div><div><label>Score</label><b>${sim.score.toLocaleString('en-US')}</b></div></div>
      ${jewels.length ? `<div class="jewels">${this.jewelRows(jewels)}</div>` : close}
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

  /** What a run came to: framed by what it gained. */
  private runHtml(sum: RunSummary): string {
    let h = '';
    if (sum.newBest) {
      const rises = sum.rises.slice(-5).map((r) => fmt(r.score)).join(' → ');
      h += `<p class="best">A new personal best · ${fmt(sum.score)}</p>${sum.rises.length > 1 ? `<p class="stats">Your best over time: ${rises}</p>` : ''}`;
    } else if (sum.bestBefore > 0) {
      h += `<p class="best">This run reached ${fmt(sum.score)} · ${Math.round((100 * sum.score) / sum.bestBefore)}% of your best, ${fmt(sum.bestBefore)}</p>`;
    } else if (sum.score > 0) {
      h += `<p class="best">Your first run in the Hall of Pearls · ${fmt(sum.score)}</p>`;
    }
    if (sum.rank > 1) h += `<p class="stats">${ordinal(sum.rank)} of ${sum.runs} in the Hall of Pearls</p>`;
    if (sum.jewels.length) h += `<div class="jewels">${this.jewelRows(sum.jewels.slice(-6))}</div>${sum.jewels.length > 6 ? `<p class="stats">and ${sum.jewels.length - 6} more in your jewel box</p>` : ''}`;
    return h;
  }

  showOver(sim: Sim, sum: RunSummary | null = null) {
    this.open(`
      <div class="sigil dim">☾</div>
      <h2>The End</h2>
      <p class="tag">The spell is broken at ${sim.level.name}.</p>
      <div class="final"><div><label>Score</label><b>${sim.score.toLocaleString('en-US')}</b></div></div>
      ${sum ? this.runHtml(sum) : ''}
      ${this.records?.hall().length ? `<div class="hall">${this.hallHtml(5)}</div>` : ''}
      <button class="go primary">Begin Again</button>`, (el) => {
      this.btn(el, '.go', () => { this.close(); this.actions.newGame(); });
    });
  }
}
