// Reward chimes: glass-harmonica tones, each a few exponentially decaying partials (modal synthesis in
// miniature, after pinwar's modal.ts). The figures rise and resolve to the tonic, because the pleasure
// of a musical resolution comes from expecting it and then hearing it arrive. Quiet, soft-edged, no
// percussive attack. The first gesture unlocks audio (iOS), and the Sound setting silences it.

export type ChimeKind = 'rank' | 'levelPassed' | 'best' | 'cut' | 'jewel' | 'hidden';

/** Scale steps in semitones above the tonic (D5). */
const FIGURES: Record<ChimeKind, Array<[number, number]>> = {   // [semitones, onset s]
  rank: [[7, 0], [12, 0.16]],
  levelPassed: [[0, 0], [4, 0.14], [7, 0.28]],
  best: [[0, 0], [2, 0.15], [4, 0.3], [7, 0.45], [12, 0.68]],
  cut: [[12, 0], [16, 0.13], [19, 0.26]],
  jewel: [[0, 0], [7, 0.16], [12, 0.34]],
  hidden: [[0, 0], [4, 0.15], [6, 0.3], [7, 0.45], [14, 0.66]],   // a Lydian turn: the unexpected note
};
const TONIC = 587.33;
/** Glass: near-harmonic partials, the high ones dying faster. */
const PARTIALS: Array<[number, number, number]> = [[1, 1, 2.2], [2.0, 0.32, 1.1], [3.01, 0.12, 0.6], [4.2, 0.05, 0.35]];   // ratio, amp, t60

export class Chimes {
  enabled = true;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;

  constructor() {
    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
  }

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.out = this.ctx.createGain();
        this.out.gain.value = 0.16;
        this.out.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch { /* no audio */ }
  }

  play(kind: ChimeKind) {
    const ctx = this.ctx, out = this.out;
    if (!this.enabled || !ctx || !out || ctx.state !== 'running') return;
    const t0 = ctx.currentTime + 0.03;
    const fig = FIGURES[kind];
    fig.forEach(([semi, at], i) => {
      const last = i === fig.length - 1;
      const f0 = TONIC * Math.pow(2, semi / 12);
      const vel = (last ? 1 : 0.7) * (kind === 'rank' ? 0.6 : 1);
      for (const [ratio, amp, t60] of PARTIALS) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f0 * ratio;
        const ring = t60 * (last ? 1.6 : 1);
        const t = t0 + at;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(amp * vel * 0.5, t + 0.012);
        g.gain.exponentialRampToValueAtTime(1e-4, t + ring);
        o.connect(g).connect(out);
        o.start(t);
        o.stop(t + ring + 0.05);
      }
    });
  }
}
