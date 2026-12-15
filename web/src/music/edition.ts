// Editions, pure (DESIGN §9 "Publiceer selectie als eigen opname"): which
// audio of a recording goes into a published selection, and the waveform of
// the result. The server plans the same (internal/server/editions.go
// planEdition) and is the authority on the edition's chapters; the browser
// only needs this to show lengths and, without ffmpeg on the server, to
// render the audio it uploads.

import { keepSpans, lengthOf, type Span } from './export.ts';
import { audible } from './timeline.ts';

export interface SelChapter extends Span { omit?: boolean }

/** Per chapter its kept spans (none for an omitted chapter); all: in order, what goes in. */
export function selection(chapters: SelChapter[], skips: Span[], duration: number): { per: Span[][]; all: Span[]; length: number } {
  const per = chapters.map(c => c.omit ? [] : keepSpans(skips, c.start, Math.min(c.end, duration)));
  const all = per.flat();
  return { per, all, length: Math.round(lengthOf(all) * 1000) / 1000 };
}

/**
 * The length each chapter contributes when it is selected (omitted or not):
 * its played song segments, as the editor shows them. A chapter with audible
 * time is never 0, whatever the stored duration says.
 */
export const chapterLengths = (chapters: SelChapter[], skips: Span[], duration: number) =>
  audible({ chapters: chapters.map(c => ({ start: c.start, end: c.end, title: '' })), skips }, duration);

/** Min/max int8 pairs over a stream of `total` frames, at most `pairs` pairs (the stored overview). */
export class PeakBins {
  bins: number; total: number; seen = 0;
  lo: Float32Array; hi: Float32Array;
  constructor(total: number, pairs = 4000) {
    this.total = Math.max(1, total);
    this.bins = Math.max(1, Math.min(pairs, this.total));
    this.lo = new Float32Array(this.bins); this.hi = new Float32Array(this.bins);
  }
  /** One block, one Float32Array per channel. */
  add(chs: Float32Array[]) {
    const n = chs[0]?.length ?? 0;
    for (let i = 0; i < n; i++) {
      const k = Math.min(this.bins - 1, Math.floor(((this.seen + i) * this.bins) / this.total));
      for (const c of chs) { const v = c[i]; if (v < this.lo[k]) this.lo[k] = v; if (v > this.hi[k]) this.hi[k] = v }
    }
    this.seen += n;
  }
  /** [min, max, min, max, ...] as int8. */
  pairs(): number[] {
    const q = (v: number) => Math.max(-128, Math.min(127, Math.round(v * 127)));
    const out: number[] = [];
    for (let k = 0; k < this.bins; k++) out.push(q(this.lo[k]), q(this.hi[k]));
    return out;
  }
}
