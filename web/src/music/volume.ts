// The listening volume (one per device, shared by every player: app/listen.ts).
// Pure: the mapping between the slider (percent), the gain and decibels, the
// clamping and stepping, and what an embedded player can do with it.
//
// 0..200 %: 100 % is the recording as it is, above it a boost of up to +6 dB
// (quiet rehearsal recordings), with a limiter so the boost does not clip.
// The slider is linear in percent; 100 % sits in the middle.

/** The highest volume (200 %, +6 dB). */
export const MAX = 2;
/** One step of the keys (↑/↓) and the slider: 5 %. */
export const STEP = 0.05;
/** Near 100 % the slider snaps to it (within 3 %): easy to get back to "as recorded". */
export const SNAP = 0.03;

/** A volume in 0..MAX (NaN and junk: 100 %), on the 1 % grid. */
export function clampVol(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 1;
  return Math.round(Math.max(0, Math.min(MAX, n)) * 100) / 100;
}
/** From the slider: clamped, and snapped to 100 % when close to it. */
export function snapVol(v: number): number {
  const c = clampVol(v);
  return Math.abs(c - 1) <= SNAP + 1e-9 ? 1 : c;
}
/** One key step up (1) or down (-1), landing on the 5 % grid. */
export function stepVol(v: number, dir: 1 | -1): number {
  const k = Math.round(clampVol(v) / STEP + 1e-9), at = Math.abs(k * STEP - clampVol(v)) < 1e-9;
  // Off the grid (a dragged 37 %): the next grid point in that direction.
  const next = at ? k + dir : dir > 0 ? Math.ceil(clampVol(v) / STEP) : Math.floor(clampVol(v) / STEP);
  return clampVol(next * STEP);
}
/** Percent for display and the slider (0..200). */
export const pct = (v: number) => Math.round(clampVol(v) * 100);
/** The gain the music plays at (0 when muted). */
export const gainOf = (v: number, muted: boolean) => (muted ? 0 : clampVol(v));
/** Decibels relative to as recorded (−∞ at 0). */
export const volDb = (v: number) => (v <= 0 ? -Infinity : 20 * Math.log10(v));
/** The limiter is needed only for a boost: at or below 100 % the signal is left exactly as it is. */
export const boosts = (v: number, muted: boolean) => gainOf(v, muted) > 1 + 1e-9;

/** The limiter (listen.ts): a DynamicsCompressor with no knee, just under full scale. */
export const LIMIT = { threshold: -1, ratio: 20 };
/**
 * The compressor's automatic makeup gain (Web Audio spec: (1 / full-range
 * gain)^0.6, the full-range gain being the curve's output at 0 dBFS), linear.
 * The boost divides by it, so below the threshold 150 % is exactly 150 %.
 */
export function makeup(threshold = LIMIT.threshold, ratio = LIMIT.ratio): number {
  const fullDb = threshold + (0 - threshold) / ratio; // output level at 0 dBFS in, knee 0
  return Math.pow(10, (-fullDb * 0.6) / 20);
}

/** The speaker icon's level: off (muted or 0), low, mid, high (boost). */
export function level(v: number, muted: boolean): 'off' | 'low' | 'mid' | 'high' {
  const g = gainOf(v, muted);
  return g <= 0 ? 'off' : g < 0.5 ? 'low' : g <= 1 ? 'mid' : 'high';
}

/** In Dutch, for aria-valuetext and the tooltip: "120 % (+1,6 dB)", "Uit". */
export function volText(v: number, muted: boolean): string {
  if (muted) return `Uit (${pct(v)} %)`;
  const p = pct(v);
  if (p === 0) return '0 % (stil)';
  if (p === 100) return '100 %';
  const db = volDb(clampVol(v));
  return `${p} % (${db > 0 ? '+' : '−'}${Math.abs(db).toFixed(1).replace('.', ',')} dB)`;
}

/**
 * What a change in YouTube's own volume control means for the listening volume:
 * its volume (0..100) as 0..1 and its mute. A listening volume above 100 % that
 * YouTube shows as 100 stays where it is (YouTube cannot boost).
 */
export function youtubeOwn(volume: number, muted: boolean, current: number): { volume: number; mute: boolean } {
  const v = Math.max(0, Math.min(100, Math.round(volume)));
  return { volume: v === 100 && current > 1 ? current : v / 100, mute: muted };
}

/** What the YouTube player gets: its volume (0..100, it cannot boost) and mute. */
export function youtubeVol(v: number, muted: boolean): { volume: number; mute: boolean } {
  const p = Math.min(100, pct(v));
  return { volume: p, mute: muted || p === 0 };
}
