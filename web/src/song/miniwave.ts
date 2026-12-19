// The mini waveform of a take in Bronnen (U56): a few dozen bar heights from
// the recording's stored overview peaks, and the song's sections over it, from
// the take's own timing when it fits, else estimated over its length.

import type { Song } from './parse.ts';
import { timeline } from './timeline.ts';
import { estimated, performanceSpans, validBlocks, type Alignment } from './performance.ts';

/**
 * n bar heights (0..1) of overview peaks (lo/hi pairs in ±128 over `duration`
 * seconds) between `start` and `end`, scaled to the loudest bar so a quiet
 * take still shows its shape.
 */
export function waveBars(peaks: number[], duration: number, start: number, end: number, n: number): number[] {
  const pairs = peaks.length >> 1;
  if (!pairs || !(duration > 0) || !(end > start) || n < 1) return [];
  const raw = Array.from({ length: n }, (_, i) => {
    const t0 = start + (end - start) * i / n, t1 = start + (end - start) * (i + 1) / n;
    const i0 = Math.max(0, Math.min(pairs - 1, Math.floor(t0 / duration * pairs)));
    const i1 = Math.min(pairs, Math.max(i0 + 1, Math.ceil(t1 / duration * pairs)));
    let a = 0;
    for (let j = i0; j < i1; j++) a = Math.max(a, Math.abs(peaks[2 * j]), Math.abs(peaks[2 * j + 1]));
    return Math.min(1, a / 128);
  });
  const top = Math.max(0.05, ...raw);
  return raw.map(a => Math.round(a / top * 100) / 100);
}

export interface Band { name: string; start: number; end: number; timed: boolean }
/** The sections over a take of `length` seconds: its own timing when it fits this song, else an estimate. */
export function sectionBands(song: Song, length: number, m?: Alignment): Band[] {
  if (!(length > 0)) return [];
  const count = timeline(song, {}).length;
  if (!count) return [];
  const own = m && !m.stale && validBlocks(m.blocks, count, length) ? m.blocks : null;
  const blocks = own ?? estimated(song, {}, length);
  return performanceSpans(song, blocks, length, !!own).map(s => ({ name: s.name, start: s.start, end: Math.min(length, s.end), timed: !!own }))
    .filter(b => b.end > b.start);
}
