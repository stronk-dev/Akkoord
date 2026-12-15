// The recording editor's pure parts (Opnames 2, DESIGN §9): an undo/redo
// history of the edit document, snapping a cut to the quietest nearby point,
// the plan for auditioning a cut, the J/K/L shuttle, which peak level to draw
// at a zoom, chapter gain and a normalising gain for listening. The browser
// side is web/src/app/recordings.ts and recplayer.ts.

export interface Span { start: number; end: number }

// ---------- undo / redo ----------

/**
 * Snapshots of the edit document (chapters, skips, markers, gains; as JSON
 * strings) before each change. record() is called with the state from before
 * a change; undo()/redo() take the current state and give the one to apply.
 * Changes with the same key within `coalesceMs` (typing a title) are one step.
 */
export class History {
  private past: string[] = [];
  private future: string[] = [];
  private lastKey = '';
  private lastAt = -Infinity;
  private limit: number;
  private coalesceMs: number;
  constructor(limit = 100, coalesceMs = 1500) { this.limit = limit; this.coalesceMs = coalesceMs }

  record(before: string, key = '', at = Date.now()): void {
    if (key && key === this.lastKey && at - this.lastAt < this.coalesceMs) { this.lastAt = at; return }
    if (this.past[this.past.length - 1] !== before) {
      this.past.push(before);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.future = [];
    this.lastKey = key; this.lastAt = at;
  }
  undo(current: string): string | null {
    const s = this.past.pop();
    if (s === undefined) return null;
    this.future.push(current);
    this.lastKey = '';
    return s;
  }
  redo(current: string): string | null {
    const s = this.future.pop();
    if (s === undefined) return null;
    this.past.push(current);
    this.lastKey = '';
    return s;
  }
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }
  reset() { this.past = []; this.future = []; this.lastKey = '' }
}

// ---------- snapping a cut to silence ----------

/** Loudness over time: values[i] (0..1) for the bin starting at start + i*step seconds. */
export interface Envelope { start: number; step: number; values: ArrayLike<number> }

/** An envelope from int8 min/max peak pairs, pair 0 starting at `start`, `perSec` pairs a second. */
export function envelopeOf(pairs: ArrayLike<number>, start: number, perSec: number): Envelope {
  const n = Math.floor(pairs.length / 2), v = new Float32Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.max(Math.abs(pairs[2 * i]), Math.abs(pairs[2 * i + 1])) / 128;
  return { start, step: 1 / perSec, values: v };
}

/**
 * The quietest point within `radius` seconds of t: the middle of the window
 * (`win` seconds) with the least energy, nearest to t among equals. Stays at
 * t when nothing nearby is clearly quieter (or the envelope is too coarse).
 */
export function snapQuiet(t: number, env: Envelope, radius = 1.5, win = 0.08): number {
  const { start, step, values } = env, n = values.length;
  if (!n || step <= 0 || step > radius / 2) return t;
  const half = Math.max(0, Math.round(win / step / 2));
  const energy = (c: number) => {
    let s = 0, k = 0;
    for (let i = Math.max(0, c - half); i <= Math.min(n - 1, c + half); i++) { s += values[i] * values[i]; k++ }
    return k ? s / k : Infinity;
  };
  const at = Math.floor((t - start) / step);
  const lo = Math.max(0, Math.floor((t - radius - start) / step)), hi = Math.min(n - 1, Math.floor((t + radius - start) / step));
  if (hi < lo) return t;
  let best = -1, be = Infinity;
  for (let i = lo; i <= hi; i++) {
    const e = energy(i);
    if (e < be - 1e-9 || (Math.abs(e - be) <= 1e-9 && Math.abs(i - at) < Math.abs(best - at))) { be = e; best = i }
  }
  const here = at >= 0 && at < n ? energy(at) : Infinity;
  if (best < 0 || !(be < here * 0.7)) return t;
  return Math.round((start + (best + 0.5) * step) * 1000) / 1000;
}

// ---------- auditioning a cut ----------

/** Hear a cut: `pre` seconds before it, jump over it, `post` seconds after it. */
export function auditionPlan(cut: Span, duration: number, pre = 3, post = 3): Span[] {
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const out: Span[] = [];
  const a = { start: r(Math.max(0, cut.start - pre)), end: r(Math.max(0, cut.start)) };
  const b = { start: r(Math.min(duration, cut.end)), end: r(Math.min(duration, cut.end + post)) };
  if (a.end - a.start > 0.05) out.push(a);
  if (b.end - b.start > 0.05) out.push(b);
  return out;
}

/** The cut (a skip) nearest to t: inside one, or the closest edge. */
export function nearestCut(t: number, skips: Span[]): number {
  let best = -1, bd = Infinity;
  skips.forEach((s, i) => {
    const d = t >= s.start && t <= s.end ? 0 : Math.min(Math.abs(t - s.start), Math.abs(t - s.end));
    if (d < bd) { bd = d; best = i }
  });
  return best;
}

// ---------- J / K / L shuttle ----------

export const SHUTTLE_RATES = [1, 1.5, 2, 3];
export interface Shuttle { rate: number; back: number }
export interface ShuttleStep { state: Shuttle; play: boolean; jump: number; rate: number }

/**
 * L plays, and pressed again plays faster (1, 1.5, 2, 3x). J slows a fast
 * forward down; at normal speed (or paused) it jumps back and plays, further
 * each time (5, 10, 20, 30 s). K stops and resets. `playing`: the player runs.
 */
export function shuttle(s: Shuttle, key: 'j' | 'k' | 'l', playing: boolean): ShuttleStep {
  if (key === 'k') return { state: { rate: 1, back: 0 }, play: false, jump: 0, rate: 1 };
  if (key === 'l') {
    const i = SHUTTLE_RATES.indexOf(s.rate);
    const rate = !playing ? 1 : SHUTTLE_RATES[Math.min(SHUTTLE_RATES.length - 1, Math.max(0, i) + 1)];
    return { state: { rate, back: 0 }, play: true, jump: 0, rate };
  }
  if (playing && s.rate > 1) {
    const i = SHUTTLE_RATES.indexOf(s.rate), rate = SHUTTLE_RATES[Math.max(0, i - 1)];
    return { state: { rate, back: 0 }, play: true, jump: 0, rate };
  }
  const back = Math.min(30, s.back ? s.back * 2 : 5);
  return { state: { rate: 1, back }, play: true, jump: -back, rate: 1 };
}

// ---------- zoom levels ----------

export interface PeakLevel { spp: number; count: number }

/**
 * The coarsest server level that still gives at least one peak pair per
 * pixel for `seconds` across `px` pixels, or the finest there is; null when
 * the stored overview (`overview` pairs over `duration`) is detailed enough.
 */
export function pickLevel(levels: PeakLevel[], rate: number, seconds: number, px: number, overview: number, duration: number): number | null {
  if (overview && duration > 0 && (overview / duration) * seconds >= px) return null;
  if (!levels.length || !rate) return null;
  const sorted = [...levels].sort((a, b) => b.spp - a.spp); // coarse first
  for (const l of sorted) if ((rate / l.spp) * seconds >= px) return l.spp;
  return sorted[sorted.length - 1].spp;
}

/** The deepest zoom: at least `minWindow` seconds on screen, and never less than 64x. */
export const maxZoom = (duration: number, minWindow = 4) => Math.max(64, duration / minWindow);

// ---------- levels ----------

export const MIN_GAIN = -24, MAX_GAIN = 12;
export const dbToGain = (db: number) => Math.pow(10, db / 20);

/** The gain (dB) of the chapter playing at t (0 outside chapters). */
export function chapterGain(t: number, chapters: (Span & { gain?: number })[]): number {
  for (const c of chapters) if (t >= c.start && t < c.end) return c.gain ?? 0;
  return 0;
}

/**
 * A listening gain that brings a quiet recording up (the browser's stand-in
 * for the server's loudness-normalised proxy): the loud part of the waveform
 * (95th percentile of the peaks) to about -3 dBFS, between 0.5x and 4x.
 */
export function normGain(peaks: ArrayLike<number> | undefined): number {
  if (!peaks || peaks.length < 20) return 1;
  const v: number[] = [];
  for (let i = 0; i + 1 < peaks.length; i += 2) v.push(Math.max(Math.abs(peaks[i]), Math.abs(peaks[i + 1])) / 128);
  v.sort((a, b) => a - b);
  const p95 = v[Math.floor(v.length * 0.95)];
  if (!(p95 > 0.005)) return 1;
  return Math.round(Math.min(4, Math.max(0.5, 0.7 / p95)) * 100) / 100;
}
