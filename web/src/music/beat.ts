// Metronome timing, pure: meters, tempo, click times, tap tempo. The Web Audio
// side (app/metronome.ts) only schedules what these functions compute.

export interface Meter { beats: number; unit: number; subdivision?: 2 | 3; groups?: number[] }

/** An optional grouping spells out the lengths between strong beats. */
export function parseGroups(s: string, beats: number): number[] | null {
  if (!/^\s*\d{1,2}(?:\s*\+\s*\d{1,2})*\s*$/.test(s)) return null;
  const groups = s.split('+').map(Number);
  return groups.every(n => n > 0) && groups.reduce((a,b) => a+b, 0) === beats ? groups : null;
}

export function accentGroups(m: Meter): number[] {
  if (m.groups) return m.groups;
  if (m.unit === 8) {
    if (m.beats === 7) return [2,2,3];
    if ([6,9,12].includes(m.beats)) return Array(m.beats / 3).fill(3);
  }
  return [m.beats];
}

export const subdivisionSuffix = /\b(triolen|triplets|achtsten|eighths|dubbel)\s*$/i;
export function subdivision(tempo: string): 2 | 3 | undefined {
  const match = subdivisionSuffix.exec(tempo);
  if (match) return /^tri/i.test(match[1]) ? 3 : 2;
}

export function readMeter(s: string): Meter | null {
  if (s.length > 128) return null;
  const match = /^\s*(\d{1,2})\s*(?:\/\s*(\d{1,2}))?(?:\s+([\d+\s]+))?\s*$/.exec(s);
  if (!match) return null;
  const beats = +match[1], unit = match[2] ? +match[2] : 4;
  if (beats < 1 || beats > 16 || ![1, 2, 4, 8, 16].includes(unit)) return null;
  const groups = parseGroups(match[3] ?? '', beats);
  return groups ? { beats, unit, groups } : { beats, unit };
}

/** "3/4", "6/8", "7/8 3+2+2", "4". A bad grouping leaves the meter intact. */
export function parseMeter(s = '', tempo = ''): Meter {
  const meter = readMeter(s) ?? { beats: 4, unit: 4 };
  const div = subdivision(tempo);
  return div ? { ...meter, subdivision: div } : meter;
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

/** Seconds per main beat. The tempo counts the meter's own beats (eighths in 6/8). */
export const beatLen = (bpm: number) => 60 / bpm;
export const barLen = (bpm: number, m: Meter) => m.beats * beatLen(bpm);

export interface Click { t: number; beat: number; accent: boolean; sub?: number }

/**
 * Clicks of a beat grid in [from, to): grid beat k sits at origin + k * beatLen,
 * each group starts with an accent. Negative k are allowed,
 * so a grid can start before its origin.
 */
export function clicks(from: number, to: number, bpm: number, m: Meter, origin = 0): Click[] {
  const div = m.subdivision ?? 1, d = beatLen(bpm) / div, out: Click[] = [];
  const accents = new Set<number>();
  let offset = 0;
  for (const n of accentGroups(m)) { accents.add(offset); offset += n }
  for (let k = Math.ceil((from - origin) / d - 1e-9); origin + k * d < to - 1e-9; k++) {
    const beat = ((Math.floor(k / div) % m.beats) + m.beats) % m.beats;
    const sub = ((k % div) + div) % div;
    out.push({ t: origin + k * d, beat, accent: !sub && accents.has(beat), ...(sub ? {sub} : {}) });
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
