// Markers inside recording chapters, loop ranges for practice and favourite
// takes, pure (tested in recmarks.test.ts). Times are seconds on the
// recording's own timeline.

export interface Mark { t: number; label: string }
export interface MarkedChapter { start: number; end: number; title: string; id?: string; song?: number; marks?: Mark[] }
export interface Range { start: number; end: number }

const round = (v: number) => Math.round(v * 1000) / 1000;
export const MAX_MARKS = 50;

/** The chapter with a marker added at t (clamped into it, sorted); unchanged when full or the label is empty. */
export function addMark<T extends MarkedChapter>(ch: T, t: number, label: string): T {
  const l = label.trim().slice(0, 60), marks = ch.marks ?? [];
  if (!l || marks.length >= MAX_MARKS) return ch;
  const m = { t: round(Math.max(ch.start, Math.min(ch.end, t))), label: l };
  return { ...ch, marks: [...marks, m].sort((a, b) => a.t - b.t) };
}

/** The chapter without its i-th marker. */
export function removeMark<T extends MarkedChapter>(ch: T, i: number): T {
  const marks = (ch.marks ?? []).filter((_, k) => k !== i);
  return { ...ch, marks: marks.length ? marks : undefined };
}

/** Markers of chapters that were moved or resized: those outside their chapter are dropped. */
export function keepMarksInside<T extends MarkedChapter>(chs: T[]): T[] {
  return chs.map(c => {
    if (!c.marks?.length) return c;
    const marks = c.marks.filter(m => m.t >= c.start - 0.001 && m.t <= c.end + 0.001);
    return marks.length === c.marks.length ? c : { ...c, marks: marks.length ? marks : undefined };
  });
}

/** Split chapter marks between the two halves of a split at t (the second half is a new chapter: no id, song or item). */
export function splitMarks<T extends MarkedChapter & { item?: number }>(a: T, b: T): [T, T] {
  const all = a.marks ?? [];
  const left = all.filter(m => m.t < a.end), right = all.filter(m => m.t >= b.start);
  const { id: _id, song: _song, item: _item, ...rest } = b;
  return [{ ...a, marks: left.length ? left : undefined }, { ...(rest as T), marks: right.length ? right : undefined }];
}

/** All markers in time order, with their chapter index. */
export function allMarks(chs: MarkedChapter[]): (Mark & { ch: number })[] {
  return chs.flatMap((c, ch) => (c.marks ?? []).map(m => ({ ...m, ch }))).sort((a, b) => a.t - b.t);
}

/** The next (dir 1) or previous (dir -1) marker time from t, or null. */
export function stepMark(t: number, chs: MarkedChapter[], dir: 1 | -1): number | null {
  const ms = allMarks(chs);
  if (dir > 0) return ms.find(m => m.t > t + 0.25)?.t ?? null;
  for (let i = ms.length - 1; i >= 0; i--) if (ms[i].t < t - 1) return ms[i].t;
  return null;
}

/** Times a loop edge may snap to: chapter edges and markers. */
export function snapPoints(chs: MarkedChapter[]): number[] {
  return [...new Set(chs.flatMap(c => [c.start, c.end, ...(c.marks ?? []).map(m => m.t)]))].sort((a, b) => a - b);
}

/** t snapped to the nearest point within tol seconds, else t. */
export function snap(t: number, points: number[], tol: number): number {
  let best = t, bd = tol;
  for (const p of points) { const d = Math.abs(p - t); if (d <= bd) { bd = d; best = p } }
  return best;
}

/** A loop from two (unordered) drag points: sorted, at least minLen long, inside [0, duration]. */
export function loopRange(a: number, b: number, duration: number, minLen = 1): Range | null {
  let s = Math.max(0, Math.min(a, b)), e = Math.min(duration, Math.max(a, b));
  if (e - s < minLen) return null;
  return { start: round(s), end: round(e) };
}

/** Where a looping player goes next from t: back to the start when it passed the end (or is before the start). */
export function loopTarget(t: number, loop: Range | null): number | null {
  if (!loop) return null;
  if (t >= loop.end - 0.02 || t < loop.start - 0.5) return loop.start;
  return null;
}

/**
 * Herhaal sectie with one action (a tap on the section's name, the pedal, R):
 * the loop after acting on section i, or on the section playing at t when i
 * is undefined. Acting on the section already repeating turns it off (null);
 * with no section named, any loop turns off. undefined: nothing to repeat
 * (no section here, or it lies outside the media).
 * A musician notices a mistake as the section ends and reacts a moment later:
 * within `grace` seconds after a section's start, "the one playing" means the
 * section that just ended (when it ended right there, not across a gap).
 */
export function sectionRepeat(loop: Range | null, spans: readonly Range[], t: number, duration: number, i?: number, grace = 2): Range | null | undefined {
  if (i === undefined) {
    if (loop) return null;
    i = spans.findIndex(s => s.start <= t && t < s.end);
    if (i > 0 && t - spans[i].start < grace && Math.abs(spans[i - 1].end - spans[i].start) < 0.05) i--;
  }
  const s = spans[i];
  if (!s) return undefined;
  const end = Math.min(s.end, duration > 0 ? duration : Infinity);
  if (end - s.start < 0.5) return undefined;
  if (loop && Math.abs(loop.start - s.start) < 0.05 && Math.abs(loop.end - end) < 0.05) return null;
  return { start: s.start, end };
}

/** One step slower among the offered rates (never below half speed); from the slowest back to normal. */
export function slowerRate(current: number, rates: readonly number[]): number {
  const lower = rates.filter(r => r >= 0.5 && r < current - 0.001);
  return lower.length ? Math.max(...lower) : 1;
}

/** Practice speeds (pitch kept). */
export const LOOP_SPEEDS = [0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1];

// ---------- favourite takes ----------
export interface TakeVote { member: number; name: string; recording: number; chapter: string; song?: number }
export interface TakeRef { recording: number; chapter?: string; day: string }

/** Votes per take, keyed "recording:chapter". */
export function votesByTake(votes: TakeVote[]): Map<string, TakeVote[]> {
  const out = new Map<string, TakeVote[]>();
  for (const v of votes) { const k = `${v.recording}:${v.chapter}`; out.set(k, [...(out.get(k) ?? []), v]) }
  return out;
}
export const takeKey = (t: { recording: number; chapter?: string }) => `${t.recording}:${t.chapter ?? ''}`;

/** Takes ordered for the song panel: most votes first, then newest day first. Stable otherwise. */
export function orderTakes<T extends TakeRef>(takes: T[], votes: TakeVote[]): T[] {
  const v = votesByTake(votes), n = (t: T) => t.chapter ? (v.get(takeKey(t))?.length ?? 0) : 0;
  return takes.map((t, i) => ({ t, i })).sort((a, b) => n(b.t) - n(a.t) || b.t.day.localeCompare(a.t.day) || a.i - b.i).map(x => x.t);
}
export interface Tally { key: string; recording: number; good: number; ok: number; bad: number; favourites?: number; reference?: boolean }
export function rejected(t?: Tally) {
  return !!t && !t.reference && t.bad > t.good + t.ok;
}

/** One published rendition replaces its source. Only ballots with a rating
 * count for the majority. A favourite breaks a tie, it isn't another vote. */
export function rankTakes<T>(items: T[], describe: (item: T) => TakeRef & { tally?: Tally; reference?: boolean; favourites?: number }, show = false) {
  const best = new Map<string, T>();
  const rows = items.map(item => {
    const { recording, day, tally, reference, favourites } = describe(item);
    if (tally && (tally.recording === recording || !best.has(tally.key))) best.set(tally.key, item);
    return { item, recording, day, tally, ref: Number(reference ?? tally?.reference ?? false),
      score: tally ? tally.good - tally.bad : 0, stars: favourites ?? tally?.favourites ?? 0 };
  }).filter(r => !r.tally || best.get(r.tally.key) === r.item);
  const hidden = rows.filter(r => !r.ref && rejected(r.tally));
  const visible = show ? rows : rows.filter(r => r.ref || !rejected(r.tally));
  visible.sort((a, b) => b.ref - a.ref || b.score - a.score || b.stars - a.stars ||
    b.day.localeCompare(a.day) || b.recording - a.recording);
  return { items: visible.map(r => r.item), hidden: hidden.length };
}

export function orderSongTakes<T extends TakeRef>(takes: T[], votes: TakeVote[], ref?: number): T[] {
  const v = votesByTake(votes);
  return rankTakes(takes, t => ({ ...t, favourites: v.get(takeKey(t))?.length, reference: t.recording === ref })).items;
}
