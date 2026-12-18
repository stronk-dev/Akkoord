// Metronome timing, pure: meters, tempo, click times, tap tempo. The Web Audio
// side (app/metronome.ts) only schedules what these functions compute.

export interface Meter { beats: number; unit: number }

/** "3/4", "6/8", "4" -> meter; anything else (or nothing) is 4/4. */
export function parseMeter(s = ''): Meter {
  const m = /^\s*(\d{1,2})\s*(?:\/\s*(\d{1,2}))?\s*$/.exec(s);
  const beats = m ? +m[1] : 4, unit = m?.[2] ? +m[2] : 4;
  return beats >= 1 && beats <= 16 && [1, 2, 4, 8, 16].includes(unit) ? { beats, unit } : { beats: 4, unit: 4 };
}

export const MIN_BPM = 30, MAX_BPM = 300;
export const clampBpm = (b: number) => Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(b)));

/** "92", "92 bpm", "ca. 120", "♩=96" -> beats per minute, or null. */
export function parseTempo(s = ''): number | null {
  const m = /(?:^|[^\d])(\d{2,3}(?:[.,]\d+)?)(?!\d)/.exec(s);
  if (!m) return null;
  const b = parseFloat(m[1].replace(',', '.'));
  return b >= MIN_BPM && b <= MAX_BPM ? b : null;
}

/** Seconds per click. The tempo counts the meter's own beats (eighths in 6/8). */
export const beatLen = (bpm: number) => 60 / bpm;
export const barLen = (bpm: number, m: Meter) => m.beats * beatLen(bpm);

export interface Click { t: number; beat: number; accent: boolean }

/**
 * Clicks of a beat grid in [from, to): grid beat k sits at origin + k * beatLen,
 * beat 0 of every bar (k % beats === 0) is accented. Negative k are allowed,
 * so a grid can start before its origin.
 */
export function clicks(from: number, to: number, bpm: number, m: Meter, origin = 0): Click[] {
  const d = beatLen(bpm), out: Click[] = [];
  for (let k = Math.ceil((from - origin) / d - 1e-9); origin + k * d < to - 1e-9; k++) {
    const beat = ((k % m.beats) + m.beats) % m.beats;
    out.push({ t: origin + k * d, beat, accent: beat === 0 });
  }
  return out;
}

/** One bar of count-in clicks ending exactly at `start`. */
export function countIn(start: number, bpm: number, m: Meter): Click[] {
  return clicks(start - barLen(bpm, m), start, bpm, m, start - barLen(bpm, m));
}

/** Where a time falls in the grid: bar (from 1) and beat (from 1). */
export function position(t: number, bpm: number, m: Meter, origin = 0) {
  const k = Math.floor((t - origin) / beatLen(bpm) + 1e-9);
  return { bar: Math.floor(k / m.beats) + 1, beat: (((k % m.beats) + m.beats) % m.beats) + 1 };
}

/**
 * Tap tempo: tap times in seconds, oldest first. Uses the taps after the last
 * pause (> 2 s) and the median interval, so one sloppy tap does not matter.
 */
export function tapTempo(taps: number[]): number | null {
  let s = taps.length - 1;
  while (s > 0 && taps[s] - taps[s - 1] <= 2) s--;
  const run = taps.slice(Math.max(s, taps.length - 9));
  if (run.length < 3) return null;
  const iv = run.slice(1).map((t, i) => t - run[i]).sort((a, b) => a - b);
  const mid = iv.length >> 1, med = iv.length % 2 ? iv[mid] : (iv[mid - 1] + iv[mid]) / 2;
  return med > 0 ? clampBpm(60 / med) : null;
}
