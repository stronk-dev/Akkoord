// Beats, meter and the first beat of the bar from times alone, pure: no text,
// no DOM, no audio. Inputs are seconds on one clock (docs/TRACKS.md, "Which
// clock?"): tempo spans from analysis (pulse.ts), taps on first beats, chord
// change times, section starts, stressed line starts. song/barlines.ts turns
// the result into bar lines on chord rows and tab staves (AANVULLEN.md §4).

import { clicks } from './beat.ts';
import type { TempoSpan } from './pulse.ts';

/** A beat of the grid: its time and the tempo span it belongs to (-1: a tempo from the field). */
export interface Beat { t: number; span: number }

export interface Grid {
  beats: Beat[];
  /** Consistency of the grid, 0..1: 1 for taps, the spans' own for analysis, ½ for a tempo from the field. */
  conf: number;
  /** Start times of the spans after the first, where the tempo changes. */
  changes: number[];
  /** The beat level was ambiguous between ×½, ×1 and ×2 (conf lowered). */
  tie?: boolean;
}

/** A tempo span with an optional consistency (share of analysis windows that agree). */
export type Span = TempoSpan & { conf?: number };

/** Beat times of tempo spans from analysis, each span on its own grid (beat.ts clicks). */
export function spanBeats(spans: Span[]): Grid {
  const beats: Beat[] = [];
  spans.forEach((s, i) => {
    for (const c of clicks(s.start, s.end, s.bpm, { beats: 1, unit: 4 }, s.phase)) beats.push({ t: c.t, span: i });
  });
  beats.sort((a, b) => a.t - b.t);
  const conf = spans.length ? spans.reduce((a, s) => a + (s.conf ?? 0.9), 0) / spans.length : 0;
  return { beats, conf, changes: spans.slice(1).map(s => s.start) };
}

/** A steady grid from a tempo: beat k at origin + k·60/bpm, over [from, to). */
export function tempoBeats(bpm: number, origin: number, from: number, to: number): Grid {
  return { beats: clicks(from, to, bpm, { beats: 1, unit: 4 }, origin).map(c => ({ t: c.t, span: -1 })), conf: 0.5, changes: [] };
}

const near = (x: number, targets: number[], tol: number) => targets.some(t => Math.abs(x / t - 1) <= tol);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0;
};

/**
 * Half or double tempo (§4.2): try every span at ×1, ×½ and ×2 and keep the
 * level at which the median gap between chord changes is 2, 4 or 8 beats and
 * the tempo lies in 60–200. When more than one level fits, ×1 stays and the
 * grid is marked a tie; when none fits, ×1 stays.
 */
export function chooseLevel(spans: Span[], changes: number[]): { spans: Span[]; factor: number[]; tie: boolean } {
  let tie = false;
  const factor: number[] = [];
  const out = spans.map(s => {
    const inside = changes.filter(t => t >= s.start && t < s.end).sort((a, b) => a - b);
    const gaps = inside.slice(1).map((t, i) => t - inside[i]).filter(g => g > 0.05);
    if (gaps.length < 2) { factor.push(1); return s }
    const gap = median(gaps);
    const fits = [1, 0.5, 2].filter(f => {
      const bpm = s.bpm * f;
      return bpm >= 60 && bpm <= 200 && near(gap * bpm / 60, [2, 4, 8], 0.15);
    });
    if (fits.length > 1) tie = true;
    const f = fits.includes(1) || !fits.length ? 1 : fits[0];
    factor.push(f);
    return f === 1 ? s : { ...s, bpm: s.bpm * f };
  });
  return { spans: out, factor, tie };
}

/**
 * The origin of a steady grid at `bpm` that best fits weighted event times:
 * the circular mean of their phases, the least-squares fit on a circle.
 * Returns a time in [0, beat).
 */
export function fitOrigin(bpm: number, events: { t: number; w: number }[]): number {
  const d = 60 / bpm;
  let x = 0, y = 0;
  for (const e of events) { const a = (2 * Math.PI * e.t) / d; x += e.w * Math.cos(a); y += e.w * Math.sin(a) }
  if (!x && !y) return 0;
  const a = Math.atan2(y, x);
  return ((((a / (2 * Math.PI)) * d) % d) + d) % d;
}

/** Evidence for where the bars start. Times in seconds. */
export interface Evidence {
  /** Chord change times (weight 1 each). */
  changes?: number[];
  /** Section starts (weight 2 each). */
  sections?: number[];
  /** First stressed syllables of sung lines, with their weight (1 with word times, ½ without). */
  stresses?: { t: number; w: number }[];
  /** Onset strength per beat of the grid, when analysis has it (weight ½ in all). */
  accents?: number[];
}

const mod = (a: number, m: number) => ((a % m) + m) % m;

/** Index of the beat nearest t (beats sorted), with its distance and the local beat length. */
export function nearestBeat(beats: Beat[], t: number): { k: number; d: number; len: number } {
  let lo = 0, hi = beats.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (beats[m].t < t) lo = m + 1; else hi = m }
  let k = lo;
  if (k > 0 && Math.abs(beats[k - 1].t - t) <= Math.abs(beats[k].t - t)) k--;
  const len = k + 1 < beats.length ? beats[k + 1].t - beats[k].t : k > 0 ? beats[k].t - beats[k - 1].t : 0.5;
  return { k, d: Math.abs(beats[k].t - t), len };
}

export interface Score {
  m: number;
  p: number;
  /** Explained share of the evidence above chance, 0..1. */
  score: number;
  /** Weight of the evidence that fell on the grid. */
  weight: number;
  /** Weight of the chord and section evidence among it. */
  hard: number;
}

/**
 * How well bar starts on beats k ≡ p (mod m) explain the evidence (§4.3),
 * above what a random phase would explain: (hit − chance) / (1 − chance).
 * Only beats with index in [from, to) and evidence near them count.
 */
export function scoreMeter(beats: Beat[], ev: Evidence, m: number, p: number, from = 0, to = beats.length): Score {
  let explained = 0, total = 0, chance = 0, hard = 0;
  const inRange = (k: number) => k >= from && k < to;
  // The middle of the bar (beat 3 of 4, eighth 4 of 6); a bar of two has none.
  const half = m % 2 === 0 && m >= 4 ? m / 2 : -1;
  if (beats.length) {
    for (const t of ev.changes ?? []) {
      const { k, d, len } = nearestBeat(beats, t);
      if (!inRange(k) || d > len / 4) continue;
      const r = mod(k - p, m);
      explained += r === 0 ? 1 : r === half ? 0.5 : 0;
      total += 1; hard += 1;
      chance += 1 / m + (half > 0 ? 0.5 / m : 0);
    }
    for (const t of ev.sections ?? []) {
      const { k, d, len } = nearestBeat(beats, t);
      if (!inRange(k) || d > len / 2) continue;
      explained += mod(k - p, m) === 0 ? 2 : 0;
      total += 2; hard += 2;
      chance += 2 / m;
    }
    for (const s of ev.stresses ?? []) {
      const { k, d, len } = nearestBeat(beats, s.t);
      if (!inRange(k) || d > len / 4) continue;
      explained += mod(k - p, m) === 0 ? s.w : 0;
      total += s.w;
      chance += s.w / m;
    }
    if (ev.accents?.length) {
      const sums = new Array(m).fill(0), counts = new Array(m).fill(0);
      for (let k = from; k < Math.min(to, ev.accents.length); k++) { sums[mod(k - p, m)] += ev.accents[k]; counts[mod(k - p, m)]++ }
      const means = sums.map((s, i) => (counts[i] ? s / counts[i] : 0)), top = Math.max(...means);
      if (top > 0) { explained += 0.5 * (means[0] / top); total += 0.5; chance += 0.5 * (means.reduce((a, b) => a + b, 0) / m / top) }
    }
  }
  if (!total) return { m, p, score: 0, weight: 0, hard: 0 };
  const hit = explained / total, c = Math.min(0.95, chance / total);
  return { m, p, score: Math.max(0, (hit - c) / (1 - c)), weight: total, hard };
}

/** Two bar grids that agree where they overlap: one meter divides the other and the phases line up. */
const compatible = (a: Score, b: Score) =>
  (a.m % b.m === 0 && mod(a.p - b.p, b.m) === 0) || (b.m % a.m === 0 && mod(b.p - a.p, a.m) === 0);

export interface Fit {
  /** Beats per bar: 4, 3, 2 or 6 (6/8 counted in eighths), or the meter from Time:. */
  m: number;
  /** Bars start on beats k ≡ p (mod m). */
  p: number;
  score: number;
  /** Downbeat confidence: min(1, score) · (1 − second/best); at most ½ without chord or section evidence. */
  conf: number;
  /** Best score of a grid that disagrees with this one. */
  second: number;
  /** How sure the meter is, apart from the phase: its best score against the best of an unrelated meter. */
  meterConf: number;
  /** Weight of the evidence. */
  weight: number;
  hard: number;
}

/**
 * The meter and the first beat that explain the evidence best (§4.3). With
 * `fixed` (Time:) only the phase is searched. Ties between related meters go
 * to the larger of 4 and 2 (4/4 with two chords per bar, not 2/4) and to the
 * smaller of 3 and 6 (3/4, unless 6 clearly fits better).
 */
export function fitMeter(beats: Beat[], ev: Evidence, fixed?: number, from = 0, to = beats.length): Fit {
  const meters = fixed ? [fixed] : [4, 3, 2, 6];
  const all: Score[] = [];
  for (const m of meters) for (let p = 0; p < m; p++) all.push(scoreMeter(beats, ev, m, p, from, to));
  const bestOf = (m: number) => all.filter(s => s.m === m).reduce((a, s) => (s.score > a.score ? s : a));
  let best = all.reduce((a, s) => (s.score > a.score + 1e-9 ? s : a));
  if (!fixed) {
    const b4 = bestOf(4), b2 = bestOf(2), b3 = bestOf(3), b6 = bestOf(6);
    if (best.m === 2 && b4.score >= 0.5 * b2.score) best = b4;
    if (best.m === 6 && b3.score >= b6.score - 0.1) best = b3;
    if (best.score <= 0) best = b4;
  }
  const second = Math.max(0, ...all.filter(s => !compatible(s, best)).map(s => s.score));
  let conf = best.score > 0 ? Math.min(1, best.score) * (1 - second / best.score) : 0;
  if (!best.hard) conf = Math.min(conf, 0.5);
  const rival = Math.max(0, ...all.filter(s => s.m % best.m !== 0 && best.m % s.m !== 0).map(s => s.score));
  let meterConf = fixed ? 1 : best.score > 0 ? Math.min(1, best.score) * (1 - rival / best.score) : 0;
  if (!best.hard && !fixed) meterConf = Math.min(meterConf, 0.5);
  return { m: best.m, p: best.p, score: best.score, conf: Math.max(0, conf), second, meterConf: Math.max(0, meterConf), weight: best.weight, hard: best.hard };
}

/** Score of one phase for a given meter over a beat range, for the per-passage search. */
export function phaseScores(beats: Beat[], ev: Evidence, m: number, from: number, to: number): Score[] {
  return Array.from({ length: m }, (_, p) => scoreMeter(beats, ev, m, p, from, to));
}

export interface TapBars {
  /** First beats, after filling missed taps and dropping extra ones. */
  starts: number[];
  /** Indices in starts of first beats that were filled in. */
  filled: number[];
  /** Tap times that were dropped (about half a bar after the one before). */
  dropped: number[];
  /** Beats: every bar divided into m. */
  beats: Beat[];
}

/**
 * Bars from taps on first beats (§4.2.3, Meetikken): a tap missed (a gap near
 * twice the median) is filled in, an extra one (near half) dropped.
 */
export function tapBars(taps: number[], m: number): TapBars {
  const sorted = [...taps].sort((a, b) => a - b);
  const med = median(sorted.slice(1).map((t, i) => t - sorted[i]).filter(g => g > 0.05));
  const starts: number[] = [], filled: number[] = [], dropped: number[] = [];
  for (const t of sorted) {
    const prev = starts.at(-1);
    if (prev === undefined || !med) { starts.push(t); continue }
    const gap = t - prev;
    if (gap < 0.6 * med) { dropped.push(t); continue }
    const n = Math.round(gap / med);
    if (n >= 2 && gap > 1.6 * med) for (let j = 1; j < n; j++) { filled.push(starts.length); starts.push(prev + (gap * j) / n) }
    starts.push(t);
  }
  const beats: Beat[] = [];
  starts.forEach((s, i) => {
    const len = (starts[i + 1] ?? s + med) - s;
    for (let b = 0; b < m; b++) beats.push({ t: s + (len * b) / m, span: -1 });
  });
  return { starts, filled, dropped, beats };
}

/**
 * Bars at the end that stretch: indices of the trailing bars (bar i is
 * [starts[i], starts[i+1])) more than 8% longer than the median bar.
 */
export function slowing(starts: number[]): number[] {
  const lens = starts.slice(1).map((t, i) => t - starts[i]);
  if (lens.length < 4) return [];
  const med = median(lens), out: number[] = [];
  for (let i = lens.length - 1; i >= 0 && lens[i] > med * 1.08; i--) out.unshift(i);
  return out.length < lens.length / 2 ? out : [];
}

export type Level = 'Zeker' | 'Waarschijnlijk' | 'Nakijken';
/** Zeker ≥ 0.8, Waarschijnlijk ≥ 0.5, Nakijken below (§4.7; the same words as the catalogue match). */
export const levelOf = (conf: number): Level => (conf >= 0.8 ? 'Zeker' : conf >= 0.5 ? 'Waarschijnlijk' : 'Nakijken');
/** One level up or down: the confidence moved to the edge of the next level. */
export function stepLevel(conf: number, dir: 1 | -1): number {
  if (dir > 0) return conf >= 0.8 ? conf : conf >= 0.5 ? 0.8 : 0.5;
  return conf >= 0.8 ? 0.79 : conf >= 0.5 ? 0.49 : conf;
}

/**
 * The meter over passages that may each sit on their own phase (a short bar
 * between sections shifts the phase, a tempo change starts a new grid): per
 * meter, every passage scores with its own best phase, weighted by its
 * evidence; a passage with less than 4 units of evidence joins the next one.
 * The same tie rules as fitMeter. conf: min(1, best) · (1 −
 * (rival/best)²) against the best unrelated meter (squared: with a free phase
 * per short passage an unrelated meter explains part of the evidence by
 * chance); at most ½ without chord or section evidence.
 */
export function meterOver(beats: Beat[], ev: Evidence, ranges: [number, number][], fixed?: number): { m: number; conf: number } {
  if (fixed) return { m: fixed, conf: 1 };
  // A passage with little evidence joins the next one: alone, any meter fits it.
  const merged: [number, number][] = [];
  let cur: [number, number] | null = null;
  for (const [from, to] of ranges) {
    cur = cur ? [cur[0], to] : [from, to];
    if (scoreMeter(beats, ev, 4, 0, cur[0], cur[1]).weight >= 4) { merged.push(cur); cur = null }
  }
  if (cur) { if (merged.length) merged[merged.length - 1][1] = cur[1]; else merged.push(cur) }
  ranges = merged;
  const meters = [4, 3, 2, 6], score = new Map<number, number>();
  let hard = 0;
  for (const m of meters) {
    let s = 0, w = 0;
    for (const [from, to] of ranges) {
      const best = phaseScores(beats, ev, m, from, to).reduce((a, x) => (x.score > a.score ? x : a));
      s += best.score * best.weight; w += best.weight;
      if (m === 4) hard += best.hard;
    }
    score.set(m, w ? s / w : 0);
  }
  const at = (m: number) => score.get(m)!;
  let m = meters.reduce((a, x) => (at(x) > at(a) + 1e-9 ? x : a));
  if (m === 2 && at(4) >= 0.5 * at(2)) m = 4;
  if (m === 6 && at(3) >= at(6) - 0.1) m = 3;
  if (at(m) <= 0) return { m: 4, conf: 0 };
  const rival = Math.max(0, ...meters.filter(x => x % m !== 0 && m % x !== 0).map(at));
  let conf = Math.min(1, at(m)) * (1 - (rival / at(m)) ** 2);
  if (!hard) conf = Math.min(conf, 0.5);
  return { m, conf: Math.max(0, conf) };
}
