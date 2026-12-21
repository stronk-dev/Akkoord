// Where in the song are we at time t? Pure: sections in play order get start
// times from their "@m:ss" stamps; sections without one are estimated from
// their bars (chords) and the tempo, or spread between the stamps around them.

import { lineBarCount } from './gridline.ts';
import { arranged, fmtClock, headerName, parseClock, type Section, type Song } from './parse.ts';

export interface Span {
  name: string;
  occ: number; // 0 = first play of this section, 1 = second (Order: repeats it) ...
  start: number; // seconds
  end: number;
  timed: boolean; // start comes from an @ stamp (not estimated)
}

/**
 * Rough length of a section in bars: the measures of a chord line with bar
 * marks ("%" and beat dots included, gridline.ts), else one bar per chord,
 * and one per lyric line without chords. Never less than one bar.
 */
export function sectionBars(s: Section): number {
  let n = 0;
  // Parallel notation describes the same measures as the shared chart.
  const parallel = new Set(s.lanes?.flatMap(l => l.lines));
  for (const l of s.lines) {
    if (parallel.has(l)) continue;
    if (l.kind === 'pair' || l.kind === 'chords') n += lineBarCount(l.chords);
    else if (l.kind === 'lyric') n += 1;
  }
  return Math.max(1, n);
}

/** Song length from "Duration:" (m:ss), or null. */
export function songLength(song: Song): number | null {
  const d = parseClock(song.meta.duration || '');
  return d && d > 0 ? d : null;
}

export interface TimelineOpts {
  bpm?: number | null; // from Tempo:, or the metronome
  beats?: number; // beats per bar (Time:)
}

/** Start/end of every section in play order. */
export function timeline(song: Song, o: TimelineOpts = {}): Span[] {
  const secs = arranged(song);
  if (!secs.length) return [];
  const beats = o.beats ?? 4, length = songLength(song);
  const bars = secs.map(sectionBars), total = bars.reduce((a, b) => a + b, 0);
  // Seconds per bar: from the tempo; else the song's length spread over all bars; else 2 s (120 bpm in 4/4).
  const bar = o.bpm ? (beats * 60) / o.bpm : length ? length / total : 2;
  const seen = new Map<Section, number>();
  const known = secs.map(s => {
    const occ = seen.get(s) ?? 0; seen.set(s, occ + 1);
    return { occ, t: occ === 0 ? s.at : s.reps?.[occ - 1] };
  });
  const start: number[] = new Array(secs.length);
  const anchors = known.flatMap((k, i) => (k.t !== undefined ? [i] : []));
  // Between two stamps, sections share the gap by bars; before the first stamp, from 0.
  const spread = (a: number, ta: number, b: number, tb: number) => {
    const w = bars.slice(a, b).reduce((x, y) => x + y, 0);
    let t = ta;
    for (let i = a; i < b; i++) { start[i] = t; t += ((tb - ta) * bars[i]) / w }
  };
  if (!anchors.length) {
    let t = 0;
    for (let i = 0; i < secs.length; i++) { start[i] = t; t += bars[i] * bar }
  } else {
    const f = anchors[0];
    if (f > 0) spread(0, 0, f, known[f].t!);
    for (let j = 0; j < anchors.length; j++) {
      const a = anchors[j], b = anchors[j + 1];
      start[a] = known[a].t!;
      if (b !== undefined) spread(a, known[a].t!, b, known[b].t!);
      else for (let i = a + 1; i < secs.length; i++) start[i] = start[i - 1] + bars[i - 1] * bar;
    }
  }
  return secs.map((s, i) => {
    const next = i + 1 < secs.length ? start[i + 1] : Math.max(length ?? 0, start[i] + bars[i] * bar);
    return { name: s.name, occ: known[i].occ, start: start[i], end: Math.max(start[i], next), timed: known[i].t !== undefined };
  });
}

/** Index of the span playing at time t: the last one that has started (-1 before the first). */
export function spanAt(tl: Span[], t: number): number {
  let best = -1;
  for (let i = 0; i < tl.length; i++) if (tl[i].start <= t + 1e-6 && (best < 0 || tl[i].start >= tl[best].start)) best = i;
  return best;
}

const HEADER = /^(\s*\[)([^\]]{1,60})(\]\s*)$/;

/** Rows of [Section] headers in the source, in text order. */
export function headerRows(src: string): number[] {
  return src.split('\n').flatMap((l, i) => (HEADER.test(l) ? [i] : []));
}

/**
 * Stamp a time on a header line: occ 0 sets the first time, occ n the time of
 * the n-th repeat (appended when earlier repeats have no time yet). Returns the
 * line unchanged if it is no header.
 */
export function stampHeader(line: string, t: number, occ = 0): string {
  const m = HEADER.exec(line);
  if (!m) return line;
  const { name, times } = headerName(m[2]);
  const next = times.slice();
  if (occ < next.length) next[occ] = t; else next.push(t);
  return m[1] + name + next.map(x => ' @' + fmtClock(x)).join('') + m[3];
}

/** Remove all times from a header line. */
export function unstampHeader(line: string): string {
  const m = HEADER.exec(line);
  return m ? m[1] + headerName(m[2]).name + m[3] : line;
}
