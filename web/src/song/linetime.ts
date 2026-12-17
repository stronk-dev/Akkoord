// When is each sung line sung? Pure, for Meezingen (sing along with a track,
// docs/UX.md §4b3). The time anchors a song text carries are its section
// stamps ("[Refrein @1:02]", via timeline.ts) and, after a timed lyric import,
// "Line times:" (one time per sung line of the vocal sections). Lines between
// anchors are interpolated: inside a section the span is shared by bars (one
// bar per chord on a line, one for a line without chords), so a line with
// four chord changes takes longer than a line with one.
//
// "Line times:" are the cues of a timed lyric import (LRCLIB syncedLyrics or an
// LRC file, song/import.ts): derived from that recording, cached in the text's
// metadata (DESIGN §4), and dropped by lineTimes when the sung lines no longer
// match them. They belong to the original recording's clock, so with cues:
// 'fallback' (another source plays, e.g. a backing track) they are used only
// when the song has no section stamps; with 'always' (the original plays: its
// YouTube/Spotify link or the Origineel track) they win for every vocal line.

import { tokenize } from './chord.ts';
import type { Song } from './parse.ts';
import { arranged } from './parse.ts';
import { timeline, type TimelineOpts } from './timeline.ts';
import { lineTimes, vocalNames } from './import.ts';

export interface LineTime {
  seq: number; // the section's index in play order (data-seq on the sheet)
  occ: number; // which play of that section (0 = first)
  sec: string; // section name
  text: string; // the lyric line (never sent anywhere: members only, AGENTS rule 1)
  chords: string; // the chord line over it, '' without
  start: number; // seconds
  end: number;
  timed: boolean; // from "Line times:" or a section stamp at its first line, not interpolated
}

/** Bars a line takes: its chords (at least one). */
const barsOf = (chords: string) => Math.max(1, tokenize(chords).filter(t => t.chord).length);

export interface LineOpts extends TimelineOpts {
  /** When "Line times:" apply: always (default; the original plays) or only without section stamps. */
  cues?: 'always' | 'fallback';
}

/** Every sung line in play order with its start and end time. */
export function lineTimeline(song: Song, o: LineOpts = {}): LineTime[] {
  const secs = arranged(song), tl = timeline(song, o);
  const out: LineTime[] = [];
  secs.forEach((s, seq) => {
    const sp = tl[seq];
    if (!sp) return;
    // Weights of every line that takes time (chord-only lines are bars too, but are not sung).
    const rows = s.lines.flatMap(l =>
      l.kind === 'pair' ? [{ w: barsOf(l.chords), text: l.lyric, chords: l.chords }]
        : l.kind === 'lyric' ? [{ w: 1, text: l.lyric, chords: '' }]
          : l.kind === 'chords' ? [{ w: barsOf(l.chords), text: '', chords: l.chords }] : []);
    const total = rows.reduce((a, r) => a + r.w, 0) || 1;
    let acc = 0;
    for (const [k, r] of rows.entries()) {
      const a = sp.start + ((sp.end - sp.start) * acc) / total;
      acc += r.w;
      const b = sp.start + ((sp.end - sp.start) * acc) / total;
      if (r.text.trim()) out.push({ seq, occ: sp.occ, sec: s.name, text: r.text, chords: r.chords, start: a, end: b, timed: sp.timed && k === 0 });
    }
  });
  // Line times of a timed import: they win where they exist, for the vocal sections.
  const voices = new Set(vocalNames(song));
  const vocalIdx: number[] = [];
  let count = 0;
  secs.forEach((s, seq) => {
    if (!voices.has(s.name)) return;
    for (const l of s.lines) if (l.kind === 'pair' || l.kind === 'lyric') {
      const i = out.findIndex((x, j) => x.seq === seq && !vocalIdx.includes(j) && x.text === l.lyric);
      vocalIdx.push(i); count++;
    }
  });
  const stamped = tl.some(sp => sp.timed);
  const times = o.cues === 'fallback' && stamped ? undefined : lineTimes(song, count);
  if (times) vocalIdx.forEach((i, k) => {
    if (i < 0) return;
    const l = out[i];
    // A late imported cue can start beyond its estimated end. Keep its
    // estimated span in that case, especially for the last line of the song.
    if (times[k] >= l.end) l.end = times[k] + (l.end - l.start);
    l.start = times[k]; l.timed = true;
  });
  // Ends: a line lasts until the next one starts (or its own interpolated end, whichever is first).
  out.sort((a, b) => a.start - b.start);
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1]?.start, own = out[i].end, s = out[i].start;
    out[i].end = next === undefined ? Math.max(own, s) : own > s ? Math.min(own, next) : Math.max(s, next);
  }
  return out;
}

/** The last line that has started (-1 before the first), even during a rest. */
export function lineAt(lines: LineTime[], t: number): number {
  let lo = 0, hi = lines.length - 1, best = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (lines[m].start <= t + 1e-6) { best = m; lo = m + 1 } else hi = m - 1;
  }
  return best;
}

/** Leave the active slot empty during an intro, break or outro. */
export function sungAt(lines: LineTime[], t: number) {
  const i = lineAt(lines, t);
  return { active: i >= 0 && t < lines[i].end ? i : -1, next: i + 1 };
}

/** One occurrence in play order, on the take's clock. rest is the start of
 * an optional instrumental break ending at this entrance. */
export interface TakePoint { line: number; at: number; rest?: number }

/** A temporary map for one performance. Interpolate between tapped lines,
 * translate outside them, and keep a marked solo out of the elapsed singing
 * time. Always work from the unmodified sheet, including after a backward seek.
 * Reject crossing points rather than silently moving a previous correction. */
export function takeTimeline(lines: LineTime[], points: TakePoint[]): LineTime[] | null {
  if (!points.length) return lines;
  const anchors = [...points].sort((a, b) => a.line - b.line);
  // An explicit break replaces the sheet's rest instead of stretching it twice.
  const boundary = (p: TakePoint) => p.rest !== undefined && p.line > 0 ? lines[p.line - 1].end : lines[p.line].start;
  for (const [k, p] of anchors.entries()) {
    const prev = anchors[k - 1], before = p.rest ?? p.at;
    if (!lines[p.line] || !Number.isFinite(p.at) || !Number.isFinite(before) || before < 0 || before > p.at ||
        (prev && (before <= prev.at || boundary(p) <= lines[prev.line].start))) return null;
  }
  let k = 0;
  return lines.map((l, i) => {
    if (anchors[k]?.line === i) k++;
    const a = anchors[k - 1], b = anchors[k];
    const map = (t: number) => {
      if (!a) return (b.rest ?? b.at) + (t - boundary(b));
      const dt = t - lines[a.line].start;
      if (!b) return a.at + dt;
      return a.at + dt * ((b.rest ?? b.at) - a.at) / (boundary(b) - lines[a.line].start);
    };
    return { ...l, start: map(l.start), end: map(l.end), timed: a?.line === i };
  });
}

/** How far into line i we are at t (0..1), for a progress wipe. */
export function lineProgress(lines: LineTime[], i: number, t: number): number {
  const l = lines[i];
  if (!l) return 0;
  const d = l.end - l.start;
  return d > 0 ? Math.max(0, Math.min(1, (t - l.start) / d)) : 1;
}
