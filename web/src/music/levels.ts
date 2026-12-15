// Levels in the recording editor, pure (levels.test.ts): the whole
// recording's volume, the normalising gain, chapter gains, the level the
// band hears and where it clips.
//
// The level chain (DESIGN §9), all in dB relative to the uploaded file:
//   normalising (when on: the server's loudness-normalised copy, or in the
//   browser a gain that brings the loud part to LOUD_TARGET)
//   + the recording's volume ("Volume hele opname", -24..+24 dB)
//   + the chapter's volume (-24..+12 dB)
// Playback applies it with Web Audio (and a limiter), server renders with
// loudnorm and the same gains.

export const MIN_REC_GAIN = -24, MAX_REC_GAIN = 24;
/** The level normalising brings the loud part (95th percentile of the peaks) to, dBFS. */
export const LOUD_TARGET = -3;
/** The most normalising may boost (dB). */
export const MAX_NORM = 30;

export const dbToGain = (db: number) => Math.pow(10, db / 20);
export const gainToDb = (g: number) => g > 0 ? 20 * Math.log10(g) : -Infinity;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** A dB value for people: "+3,5 dB", "−2 dB", "0 dB". */
export function fmtDb(db: number, unit = true): string {
  if (!Number.isFinite(db)) return '−∞' + (unit ? ' dB' : '');
  const v = r1(db), s = (v > 0 ? '+' : v < 0 ? '−' : '') + String(Math.abs(v)).replace('.', ',');
  return s + (unit ? ' dB' : '');
}

/** Clamp a recording volume to its range, in 0.1 dB steps. */
export const clampRecGain = (db: number) => r1(Math.min(MAX_REC_GAIN, Math.max(MIN_REC_GAIN, Number.isFinite(db) ? db : 0)));

/**
 * Absolute amplitudes (0..1) of int8 min/max peak pairs. The stored overview
 * is scaled so 127 is its loudest point; `ref` is that point in dBFS (the
 * analysis measured it). Without ref the peaks are taken as they are.
 */
export function amplitudes(pairs: ArrayLike<number>, ref?: number | null): Float32Array {
  const n = Math.floor(pairs.length / 2), k = (ref !== undefined && ref !== null && Number.isFinite(ref) ? dbToGain(ref) : 1) / 127;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.max(Math.abs(pairs[2 * i]), Math.abs(pairs[2 * i + 1])) * k);
  return out;
}

export interface Stats { peak: number; loud: number } // dBFS: the loudest point, the loud part (95th percentile)

export function stats(amp: ArrayLike<number>): Stats {
  if (!amp.length) return { peak: -Infinity, loud: -Infinity };
  const v = Array.from(amp).sort((a, b) => a - b);
  return { peak: gainToDb(v[v.length - 1]), loud: gainToDb(v[Math.min(v.length - 1, Math.floor(v.length * 0.95))]) };
}

/**
 * The normalising gain (dB) for the browser: the loud part to LOUD_TARGET,
 * at most MAX_NORM. 0 when there is nothing to measure.
 */
export function normDb(s: Stats): number {
  if (!Number.isFinite(s.loud) || s.loud < -90) return 0;
  return r1(Math.min(MAX_NORM, Math.max(-12, LOUD_TARGET - s.loud)));
}

export interface Level { norm: boolean; normDb: number; gain: number }
/** The whole-recording gain in dB at the current settings. */
export const recDb = (l: Level) => (l.norm ? l.normDb : 0) + (l.gain || 0);

/** The chapter gain at t (0 outside chapters). */
export function chapterDb(t: number, chapters: { start: number; end: number; gain?: number }[]): number {
  for (const c of chapters) if (t >= c.start && t < c.end) return c.gain ?? 0;
  return 0;
}

/**
 * Parts that clip at these settings: where an amplitude times its gain
 * reaches full scale. amp[i] covers [i*step, (i+1)*step) seconds. Close
 * parts (within `join` s) are one. Returned with how many bins clipped.
 */
export function clipping(amp: ArrayLike<number>, step: number, dbAt: (t: number) => number, join = 1): { spans: { start: number; end: number }[]; bins: number } {
  const spans: { start: number; end: number }[] = [];
  let bins = 0;
  for (let i = 0; i < amp.length; i++) {
    const t = i * step;
    if (amp[i] * dbToGain(dbAt(t + step / 2)) < 0.999) continue;
    bins++;
    const last = spans[spans.length - 1];
    if (last && t - last.end <= join) last.end = t + step; else spans.push({ start: t, end: t + step });
  }
  return { spans, bins };
}

/** The peak after the gains (dBFS), for "Piek na versterking". */
export function peakAfter(amp: ArrayLike<number>, step: number, dbAt: (t: number) => number): number {
  let m = 0;
  for (let i = 0; i < amp.length; i++) m = Math.max(m, amp[i] * dbToGain(dbAt((i + 0.5) * step)));
  return gainToDb(m);
}

/** A meter's fill (0..1) for a level in dBFS, over the range floor..0 dB. */
export const meterFill = (db: number, floor = -60) => !Number.isFinite(db) ? 0 : Math.max(0, Math.min(1, (db - floor) / -floor));
