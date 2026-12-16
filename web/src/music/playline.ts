// The timeline of what is playing now, bound to its context, pure (tested in
// playline.test.ts). The player keeps positions on the recording's own
// timeline; the "Nu speelt" scrubber, ±5/±15, the lock screen and the time
// shown work on a *line*: the part of the recording this context plays, with
// the parts it does not play taken out.
//
//   take            the take's own timeline (nothing taken out but its skips)
//   one chapter     only that chapter (`bound`): ±s clamps at its edges
//   whole session   the session as played: skips (and, for the condensed
//                   version, its cuts) collapsed out, so a drag or ±s never
//                   lands inside one and crosses chapter edges smoothly
//   everything      "Alles afspelen": the full recording
//
// Line time ("virtual") runs from 0 to `length`; a point where a gap was taken
// out maps back to the gap's end (the music after it, as toLong does).

export interface Span { start: number; end: number }
export interface LineChapter extends Span { title: string }
export interface LineIn {
  duration: number;
  chapters: LineChapter[];
  /** Jumped over when skipping (the band's playback). */
  skips: Span[];
  /** The condensed version's cuts, when it is what plays. */
  cuts?: Span[];
  /** Play as the band hears it: skips and cuts are not on the line. */
  skipping: boolean;
  /** One chapter (or one song inside a longer recording): the line is only this. */
  bound?: Span | null;
}
export interface LineMark { v: number; t: number; title: string; ch: number }
export interface Line {
  lo: number; hi: number;
  /** Line length (seconds). */
  length: number;
  /** Recording spans inside [lo, hi] that are not on the line: sorted, merged. */
  gaps: Span[];
  /** Where each chapter (that is on the line) starts, in line and recording time. */
  marks: LineMark[];
}

const EPS = 1e-6;

/** Sorted, merged spans clipped to [lo, hi]; empty ones dropped. */
export function mergeSpans(spans: Span[], lo: number, hi: number): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const a = Math.max(lo, s.start), b = Math.min(hi, s.end);
    if (b - a <= EPS) continue;
    const last = out[out.length - 1];
    if (last && a <= last.end + EPS) last.end = Math.max(last.end, b);
    else out.push({ start: a, end: b });
  }
  return out;
}

/** The line of a context. */
export function makeLine(i: LineIn): Line {
  const d = Math.max(0, i.duration || 0);
  let lo = 0, hi = d;
  if (i.bound) { lo = Math.max(0, i.bound.start); hi = d ? Math.min(d, i.bound.end) : i.bound.end; if (hi < lo) hi = lo }
  const gaps = i.skipping ? mergeSpans([...i.skips, ...(i.cuts ?? [])], lo, hi) : [];
  const length = Math.max(0, hi - lo - gaps.reduce((s, g) => s + g.end - g.start, 0));
  const line: Line = { lo, hi, length, gaps, marks: [] };
  i.chapters.forEach((c, ch) => {
    if (c.end <= lo + EPS || c.start >= hi - EPS) return;
    const t0 = Math.max(lo, c.start), v = toV(line, t0), v1 = toV(line, Math.min(hi, c.end));
    if (v1 - v <= EPS) return; // all of it taken out
    line.marks.push({ v, t: toR(line, v), title: c.title, ch });
  });
  return line;
}

/** Recording time -> line time (clamped to the line; inside a gap: where the gap was taken out). */
export function toV(l: Line, t: number): number {
  const x = Math.max(l.lo, Math.min(l.hi, t));
  let gone = 0;
  for (const g of l.gaps) {
    if (x >= g.end) gone += g.end - g.start;
    else if (x > g.start) return g.start - l.lo - gone;
    else break;
  }
  return x - l.lo - gone;
}

/** Line time -> recording time (clamped; a point where a gap was taken out maps to the gap's end). */
export function toR(l: Line, v: number): number {
  let out = l.lo + Math.max(0, Math.min(l.length, v));
  for (const g of l.gaps) {
    if (out >= g.start - EPS) out += g.end - g.start;
    else break;
  }
  return Math.min(l.hi, out);
}

/** Where ±ds seconds on the line from recording time t lands (recording time), clamped to the context. */
export const nudge = (l: Line, t: number, ds: number): number => toR(l, toV(l, t) + ds);

/** True when t is on the line (inside the context, not in a gap). */
export const onLine = (l: Line, t: number): boolean => t >= l.lo - EPS && t <= l.hi + EPS && !l.gaps.some(g => t > g.start + EPS && t < g.end - EPS);

/** A loop kept inside the context: clipped to [lo, hi]; null when (almost) nothing of it is on the line. */
export function clampLoop(l: Line, r: Span | null, min = 0.5): Span | null {
  if (!r) return null;
  const s = Math.max(l.lo, r.start), e = Math.min(l.hi, r.end);
  if (toV(l, e) - toV(l, s) < min) return null;
  return { start: s, end: e };
}

/** The mark (chapter) at line time v: the last one starting at or before it; -1 before the first. */
export function markAt(l: Line, v: number): number {
  let k = -1;
  for (let i = 0; i < l.marks.length; i++) if (l.marks[i].v <= v + 0.05) k = i;
  return k;
}

/**
 * The line time of the next (dir 1) or previous (dir -1) chapter start from
 * line time v, or null. Back from more than 2 s into a chapter restarts it.
 */
export function stepMarkV(l: Line, v: number, dir: 1 | -1): number | null {
  if (dir > 0) return l.marks.find(m => m.v > v + 0.5)?.v ?? null;
  for (let i = l.marks.length - 1; i >= 0; i--) if (l.marks[i].v < v - 2) return l.marks[i].v;
  return l.marks.length ? l.marks[0].v : null;
}
