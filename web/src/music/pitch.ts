// Pitch detection for the tuner (pure, no DOM): a normalized autocorrelation
// (the "NSDF" of McLeod's method) over a block of samples, the first peak
// close to the highest, refined by parabolic interpolation. Plus notes,
// cents and the nearest string of a tuning against a reference A4.

export interface Pitch { hz: number; clarity: number }

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/**
 * The fundamental of buf (Hz), or null for silence or noise. Range 30–1500 Hz
 * covers a low B on a 5-string bass up to a high voice.
 */
export function detectPitch(buf: Float32Array, rate: number, minHz = 30, maxHz = 1500): Pitch | null {
  const n = buf.length;
  let rms = 0;
  for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.01) return null; // silence
  const minLag = Math.max(2, Math.floor(rate / maxHz)), maxLag = Math.min(n >> 1, Math.ceil(rate / minHz));
  if (maxLag <= minLag + 2) return null;
  const nsdf = new Float32Array(maxLag + 2);
  for (let lag = 0; lag <= maxLag + 1; lag++) {
    let acf = 0, m = 0;
    for (let i = 0; i + lag < n; i++) { const a = buf[i], b = buf[i + lag]; acf += a * b; m += a * a + b * b }
    nsdf[lag] = m > 0 ? (2 * acf) / m : 0;
  }
  // Key maxima: the highest point between each positive-going and negative-going zero crossing.
  const peaks: number[] = [];
  let pos = false, best = -1;
  for (let lag = 1; lag <= maxLag; lag++) {
    if (nsdf[lag] > 0 && nsdf[lag - 1] <= 0) { pos = true; best = -1 }
    else if (nsdf[lag] <= 0 && nsdf[lag - 1] > 0) { if (pos && best >= minLag) peaks.push(best); pos = false }
    if (pos && (best < 0 || nsdf[lag] > nsdf[best])) best = lag;
  }
  if (pos && best >= minLag) peaks.push(best);
  if (!peaks.length) return null;
  const top = Math.max(...peaks.map(p => nsdf[p]));
  if (top < 0.5) return null; // noise
  const lag = peaks.find(p => nsdf[p] >= 0.9 * top)!;
  // Parabolic interpolation around the peak.
  const a = nsdf[lag - 1], b = nsdf[lag], c = nsdf[lag + 1], den = a - 2 * b + c;
  const shift = den ? (a - c) / (2 * den) : 0;
  const hz = rate / (lag + Math.max(-1, Math.min(1, shift)));
  return hz >= minHz && hz <= maxHz ? { hz, clarity: b } : null;
}

/** MIDI number (fractional) of a frequency, against A4 = a4 Hz. */
export const midiOf = (hz: number, a4 = 440) => 69 + 12 * Math.log2(hz / a4);
export const hzOf = (midi: number, a4 = 440) => a4 * 2 ** ((midi - 69) / 12);

export interface Note { midi: number; name: string; octave: number; cents: number }
/** The nearest note and how far off it is, in cents (−50..50). */
export function noteOf(hz: number, a4 = 440): Note {
  const m = midiOf(hz, a4), midi = Math.round(m);
  return { midi, name: NAMES[((midi % 12) + 12) % 12], octave: Math.floor(midi / 12) - 1, cents: Math.round((m - midi) * 100) };
}
export const noteName = (midi: number) => NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);

/** The string of a tuning (MIDI numbers, low to high) nearest to hz, with cents off. */
export function nearestString(hz: number, strings: number[], a4 = 440): { i: number; midi: number; cents: number } | null {
  if (!strings.length) return null;
  const m = midiOf(hz, a4);
  let i = 0;
  for (let k = 1; k < strings.length; k++) if (Math.abs(strings[k] - m) < Math.abs(strings[i] - m)) i = k;
  return { i, midi: strings[i], cents: Math.round((m - strings[i]) * 100) };
}
