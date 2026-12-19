// Inputs for bar lines (barlines.ts writeBars) from a band take and from
// Meetikken, pure: no DOM, no fetch (AANVULLEN.md §4.1, A6 and A7).
//
// A take gives numbers only, never words:
// - the server's peaks (the "peaks" job, on a machine where the placement
//   allows it) or the decoded audio give an onset curve, and from it the
//   tempo spans and an accent per beat (music/pulse.ts tempoOf);
// - chord changes come from ChordEstimator on the decoded audio;
// - section and sung-line starts come from the take's Timing (the "align"
//   job: audio out, numbers back).
// Everything is moved from the recording's own clock onto the take's play
// clock (skips taken out, music/playline.ts), the clock of its Timing and of
// Meespelen.
//
// Meetikken gives the first beats directly, on the clock of whatever plays in
// Meespelen (a take, a track, the YouTube or Spotify player, the manual clock).

import { ONSET_RATE, tempoOf, type TempoSpan } from '../music/pulse.ts';
import { chooseLevel, fitOrigin, spanBeats, type Span } from '../music/downbeat.ts';
import { toR, toV, type Line } from '../music/playline.ts';
import type { Meter } from '../music/beat.ts';
import type { Change } from '../music/estimate.ts';
import type { Block } from './performance.ts';
import { textInputs, type BarInputs, type TimedLine } from './barlines.ts';

/**
 * An onset curve at ONSET_RATE from server peak pairs (min, max as int8 per
 * pair, `perSec` pairs per second): the loudest sample per pair, resampled,
 * and its rises (the same rule as PulseDetector: more than 15% up).
 */
export function peakOnsets(pairs: Int8Array, perSec: number): number[] {
  const n = pairs.length >> 1;
  if (!n || perSec <= 0) return [];
  const amp = new Float32Array(n);
  for (let i = 0; i < n; i++) amp[i] = Math.max(Math.abs(pairs[2 * i]), Math.abs(pairs[2 * i + 1])) / 128;
  const out: number[] = [], frames = Math.floor((n / perSec) * ONSET_RATE);
  let prev = 0;
  for (let k = 0; k < frames; k++) {
    const x = (k / ONSET_RATE) * perSec, i = Math.floor(x), f = x - i;
    const e = (amp[i] ?? 0) * (1 - f) + (amp[i + 1] ?? amp[i] ?? 0) * f;
    out.push(e > prev * 1.15 ? e - prev : 0);
    prev = e;
  }
  return out;
}

/** Onset strength at time t (seconds on the curve's clock): the strongest frame within ±2 frames. */
export function onsetAt(onset: readonly number[], t: number): number {
  const k = Math.round(t * ONSET_RATE);
  let best = 0;
  for (let i = k - 2; i <= k + 2; i++) if (i >= 0 && i < onset.length && onset[i] > best) best = onset[i];
  return best;
}

/**
 * The phase of a span refined below the detector's lag bins (about 15 ms):
 * the circular mean of the onsets inside it, each weighted by its strength,
 * kept only when it stays within a tenth of a beat of the detector's.
 */
export function refinePhase(onset: readonly number[], s: TempoSpan): TempoSpan {
  const ev: { t: number; w: number }[] = [];
  for (let i = Math.max(0, Math.ceil(s.start * ONSET_RATE)); i < Math.min(onset.length, s.end * ONSET_RATE); i++) if (onset[i] > 0) ev.push({ t: i / ONSET_RATE, w: onset[i] });
  if (ev.length < 8) return s;
  const d = 60 / s.bpm, p = fitOrigin(s.bpm, ev);
  const off = ((p - s.phase) % d + 1.5 * d) % d - d / 2;
  return Math.abs(off) <= d / 10 ? { ...s, phase: (((s.phase + off) % d) + d) % d } : s;
}

/** Pieces of a line: the recording spans between its gaps. */
function pieces(line: Line): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let t = line.lo;
  for (const g of line.gaps) { if (g.start > t) out.push({ start: t, end: g.start }); t = Math.max(t, g.end) }
  if (line.hi > t) out.push({ start: t, end: line.hi });
  return out;
}

/**
 * Tempo spans on the recording clock moved onto the play clock: a span is cut
 * at every skip, and each piece keeps its beats (the origin shifts with the
 * time taken out before it).
 */
export function spansOnLine(spans: TempoSpan[], line?: Line): TempoSpan[] {
  if (!line) return spans;
  const out: TempoSpan[] = [];
  for (const s of spans) for (const p of pieces(line)) {
    const a = Math.max(s.start, p.start), b = Math.min(s.end, p.end);
    if (b - a < 0.5) continue;
    const d = 60 / s.bpm, shift = a - toV(line, a);
    out.push({ start: toV(line, a), end: toV(line, b), bpm: s.bpm, phase: ((((s.phase - shift) % d) + d) % d) });
  }
  return out;
}

/** What a take gave: an onset curve (recording clock), chord changes, its Timing (play clock). */
export interface TakeEvidence {
  /** Onset strength at ONSET_RATE (peakOnsets, or PulseDetector.onsets), its first value at `onsetStart`. */
  onset?: readonly number[];
  /** Recording time of the onset curve's first value (a chapter of a long session starts later). */
  onsetStart?: number;
  /** Where the onset curve came from: the decoded audio is a little surer than peaks. */
  from?: 'peaks' | 'audio';
  /** Chord changes from ChordEstimator, on the recording clock. */
  changes?: Change[];
  /** The take's Timing (the saved one, else the server's proposal), on the play clock. */
  blocks?: Block[];
  /** Recording clock -> play clock (practicetake.ts takeLine). Without it both are the same. */
  line?: Line;
  /** Length of the play clock. */
  duration?: number;
}

/** What the plan line says was used, in the proposal's words. */
export type Used = 'tellen' | 'akkoordwissels' | 'secties' | 'regeltijden' | 'getikt';
export const USED_LABEL: Record<Used, string> = {
  tellen: 'tellen uit de opname',
  akkoordwissels: 'akkoordwissels uit de opname',
  secties: 'secties uit Timing',
  regeltijden: 'regeltijden uit Timing',
  getikt: 'getikte maten',
};

export interface TakeInputs {
  inputs: BarInputs;
  used: Used[];
  /** The main tempo found, for a Tempo: check. */
  bpm?: number;
}

/** Section and sung-line starts of a Timing (play clock). */
export function timingInputs(blocks: Block[] = [], duration?: number): Pick<BarInputs, 'sections' | 'lines'> {
  const real = blocks.filter(b => b.seq >= 0).sort((a, b) => a.start - b.start);
  const sections = real.map((b, i) => ({ seq: b.seq, start: b.start, ...(i === real.length - 1 && duration ? { end: duration } : {}) }));
  const lines: TimedLine[] = [];
  for (const b of real) (b.lines ?? []).forEach((t, line) => {
    if (t < 0) return;
    const end = b.ends?.[line] ?? -1;
    lines.push({ seq: b.seq, line, start: t, ...(end > t ? { end } : {}) });
  });
  return { ...(sections.length ? { sections } : {}), ...(lines.length ? { lines } : {}) };
}

/**
 * Bar inputs from a take (§4.1): tempo spans and accents from the onset
 * curve, chord changes, section and line starts, all on the play clock.
 */
export function takeInputs(ev: TakeEvidence): TakeInputs {
  const used: Used[] = [], inputs: BarInputs = {};
  const line = ev.line;
  const onLine = (t: number) => !line || (t >= line.lo && t <= line.hi && !line.gaps.some(g => t > g.start && t < g.end));
  const changes = (ev.changes ?? []).filter(c => onLine(c.at)).map(c => ({ at: line ? toV(line, c.at) : c.at, chord: c.chord }));
  if (changes.length) { inputs.changes = changes; used.push('akkoordwissels') }
  let bpm: number | undefined;
  if (ev.onset?.length) {
    const t = tempoOf(ev.onset), len = ev.onset.length / ONSET_RATE, o0 = ev.onsetStart ?? 0;
    // Spans on the curve's own clock, refined there, then moved to the recording's.
    const raw: TempoSpan[] = (t.spans.length ? t.spans : t.steady ? [{ start: 0, end: len, ...t.steady }] : [])
      .map(s => refinePhase(ev.onset!, s)).map(s => ({ start: s.start + o0, end: s.end + o0, bpm: s.bpm, phase: s.phase + o0 }));
    const spans = spansOnLine(raw, line);
    if (spans.length) {
      // The beat level is chosen here (×½, ×1, ×2), so the accents line up with
      // the grid writeBars builds; choosing again there keeps this level.
      const conf = ev.from === 'audio' ? 0.9 : 0.85;
      const lv = chooseLevel(spans.map(s => ({ ...s, conf })), changes.map(c => c.at));
      const leveled: Span[] = lv.spans.map(s => (lv.tie ? { ...s, conf: conf * 0.8 } : s));
      inputs.beats = leveled;
      inputs.accents = spanBeats(leveled).beats.map(b => onsetAt(ev.onset!, (line ? toR(line, b.t) : b.t) - o0));
      const longest = leveled.reduce((a, s) => (s.end - s.start > a.end - a.start ? s : a));
      bpm = Math.round(longest.bpm);
      used.push('tellen');
    }
  }
  const tm = timingInputs(ev.blocks, ev.duration);
  if (tm.sections) { inputs.sections = tm.sections; used.push('secties') }
  if (tm.lines) { inputs.lines = tm.lines; used.push('regeltijden') }
  const duration = ev.duration ?? (line ? line.length : undefined);
  if (duration) inputs.duration = duration;
  return { inputs, used, ...(bpm ? { bpm } : {}) };
}

/** Bar inputs from Meetikken: the taps, with the Timing of the same source when there is one. */
export function tapInputs(taps: number[], o: { blocks?: Block[]; meter?: Meter; duration?: number } = {}): TakeInputs {
  const tm = timingInputs(o.blocks, o.duration);
  const used: Used[] = ['getikt'];
  if (tm.sections) used.push('secties');
  if (tm.lines) used.push('regeltijden');
  return {
    inputs: { taps: [...taps].sort((a, b) => a - b), ...tm, ...(o.meter ? { meter: o.meter } : {}), ...(o.duration ? { duration: o.duration } : {}) },
    used,
  };
}

/**
 * Inputs from a take or taps combined with the text: Time: and Tempo: come
 * from the text (Time: wins over a meter asked in Meetikken); the text's own
 * stamps, line times and Duration: are on the Origineel's clock, not the
 * take's, so they are left out.
 */
export function withText(src: string, take: BarInputs): BarInputs {
  const t = textInputs(src);
  return { ...take, ...(t.meter ? { meter: t.meter } : {}), ...(t.bpm ? { bpm: t.bpm } : {}) };
}

// ---------- the size prompt (AANVULLEN.md §8: decided) ----------

export type Net = 'cellular' | 'wifi' | 'unknown';

/** The kind of connection, from the Network Information API where the browser has it. */
export function netOf(c?: { type?: string; saveData?: boolean } | null): Net {
  if (!c) return 'unknown';
  if (c.type === 'cellular' || c.saveData) return 'cellular';
  if (c.type === 'wifi' || c.type === 'ethernet') return 'wifi';
  return 'unknown';
}

/** Ask before downloading a take: every time on mobile data, once per device otherwise. */
export const askFirst = (net: Net, agreedOnDevice: boolean) => net === 'cellular' || !agreedOnDevice;

/** Bytes of a recording needed for [start, end) of it: the share of its length, at least 64 KB. */
export function bytesFor(size: number, duration: number, start = 0, end = duration): number {
  if (!size) return 0;
  if (!(duration > 0)) return size;
  const share = Math.max(0, Math.min(duration, end) - Math.max(0, start)) / duration;
  return Math.min(size, Math.max(64 << 10, Math.round(size * share)));
}

/** A download size in the prompt's words: "4 MB", "1,2 GB". */
export const sizeLabel = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(n / (1 << 20))) + ' MB';

// ---------- Meetikken ----------

/** Meters Meetikken asks for when Time: says nothing. */
export const TAP_METERS: { label: string; meter: Meter }[] = [
  { label: '4/4', meter: { beats: 4, unit: 4 } },
  { label: '3/4', meter: { beats: 3, unit: 4 } },
  { label: '6/8', meter: { beats: 6, unit: 8 } },
];

/** A tap within this many seconds of the one before is a double tap and ignored. */
export const TAP_BOUNCE = 0.12;

/** Adds a tap at t, keeping the list sorted; a bounce or a negative time is ignored. Returns the new list. */
export function addTap(taps: readonly number[], t: number): number[] {
  if (!(t >= 0) || taps.some(x => Math.abs(x - t) < TAP_BOUNCE)) return [...taps];
  return [...taps, t].sort((a, b) => a - b);
}

/** A short line about the taps so far: how many bars and the tempo they imply. */
export function tapSummary(taps: readonly number[], m: number): string {
  if (!taps.length) return 'Nog niets getikt';
  if (taps.length === 1) return '1 tik';
  const gaps = taps.slice(1).map((t, i) => t - taps[i]).sort((a, b) => a - b);
  const med = gaps[gaps.length >> 1];
  const bpm = med > 0 ? Math.round((60 * m) / med) : 0;
  return `${taps.length - 1} ${taps.length === 2 ? 'maat' : 'maten'}${bpm >= 30 && bpm <= 300 ? ` · ongeveer ${bpm} bpm` : ''}`;
}
