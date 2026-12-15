// Chord anchors: which lyric character each chord on a chord line belongs to.
// Pure, no DOM. See docs/ANCHORING.md.
//
// The text stays the source of truth: a chord's anchor is the lyric character
// under its first column. Everything here derives anchors from that, or writes
// a new valid chord line + lyric that keeps them (transposition, moving a chord,
// following lyric edits). Nothing here invents syntax.

import { tokenize, bareToken, transposeChord, type Token } from './chord.ts';

/**
 * Filler for the derived stage/capo views and the renderer: marks lyric padding
 * that is not in the song text. Never written to saved text; lineKeys drops it
 * and the renderer draws it as a space between words or a light "-" inside one.
 */
export const FILL = '';
const FILLS = //g;
export const unfill = (s: string) => s.replace(FILLS, '');

export type AnchorKind = 'lead' | 'on' | 'gap' | 'trail';
export interface Anchor {
  tok: number; // index of the token on the chord line
  col: number; // its column = the lyric index it belongs to
  text: string;
  chord: boolean; // false for bar marks and remarks ("|", "x2", "(stil)")
  kind: AnchorKind; // before the first word, on a letter, on a space between words, past the end
  word: number; // index of the word it is on (kind 'on'), else -1
  off: number; // offset inside that word (kind 'on'), else 0
}

const isSpace = (c: string | undefined) => c === undefined || c === ' ' || c === '\t';

/** Anchors of every token on a chord line over a lyric. */
export function anchors(chords: string, lyric: string): Anchor[] {
  const words: { start: number; end: number }[] = [];
  for (const m of lyric.matchAll(/\S+/g)) words.push({ start: m.index!, end: m.index! + m[0].length });
  const first = words.length ? words[0].start : Infinity, end = words.length ? words[words.length - 1].end : 0;
  return tokenize(chords).map((t, tok): Anchor => {
    const base = { tok, col: t.col, text: t.text, chord: !!t.chord, word: -1, off: 0 };
    if (t.col < first) return { ...base, kind: 'lead' };
    if (t.col >= end) return { ...base, kind: 'trail' };
    const w = words.findIndex(w => t.col >= w.start && t.col < w.end);
    return w < 0 ? { ...base, kind: 'gap' } : { ...base, kind: 'on', word: w, off: t.col - words[w].start };
  });
}

/** One chord (or mark) to write: the lyric index it belongs to and its text. */
export interface Mark { at: number; text: string }
export interface LayoutOpts {
  /** Widen the lyric to keep anchors (default true). Off while typing: chords slide instead. */
  room?: boolean;
  /** Pad with this character instead of spaces, also inside words (derived views only). */
  fill?: string;
}
export interface Laid { chords: string; lyric: string; cols: number[]; drift: number }

/**
 * Write a chord line over a lyric with each mark on its anchor. A mark needs
 * its text plus one space before the next anchor; where it is too long the
 * lyric is widened between the two anchors, at a word boundary (spaces change
 * no word). With no boundary between them (both in one word) the later mark
 * slides right instead, unless a fill character is given, which may split the
 * word. Marks must be in anchor order. cols: where each mark ended up;
 * drift: how many marks are not on their anchor.
 */
export function layoutPair(lyric: string, marks: Mark[], o: LayoutOpts = {}): Laid {
  const room = o.room ?? true, pad = o.fill ?? ' ';
  let out = lyric, shift = 0, line = '', end = -2, prev = -1, drift = 0;
  const cols: number[] = [];
  for (const m of marks) {
    let pos = Math.max(0, m.at) + shift;
    const need = end + 1;
    if (pos < need && room && pos < out.length) {
      const extra = need - pos;
      let q = -1;
      // Closest word boundary after the previous mark's column, at or before this anchor.
      for (let i = pos; i > prev; i--) if (i > 0 && (isSpace(out[i - 1]) || isSpace(out[i]))) { q = i; break }
      if (q < 0 && o.fill && pos > prev) q = pos;
      if (q >= 0) { out = out.slice(0, q) + pad.repeat(extra) + out.slice(q); shift += extra; pos += extra }
    }
    if (pos < need) { pos = need; drift++ }
    if (line.length < pos) line += ' '.repeat(pos - line.length);
    line += m.text;
    end = pos + m.text.length; prev = pos;
    cols.push(pos);
  }
  return { chords: line.replace(/\s+$/, ''), lyric: out, cols, drift };
}

const marksOf = (chords: string, text: (t: Token) => string = t => t.text): Mark[] => tokenize(chords).map(t => ({ at: t.col, text: text(t) }));

/** A token with its chord name replaced (bar marks and "*" footnotes kept). */
export function retext(t: Token, name: (bare: string) => string): string {
  if (!t.chord) return t.text;
  const bare = bareToken(t.text), i = t.text.indexOf(bare);
  return t.text.slice(0, i) + name(bare) + t.text.slice(i + bare.length);
}

/** Transpose a chord line over its lyric, keeping every chord on its syllable. */
export function transposePair(chords: string, lyric: string, semis: number, flats: boolean | null = null, fill?: string): [string, string] {
  const r = layoutPair(lyric, marksOf(chords, t => retext(t, b => transposeChord(b, semis, flats))), { fill });
  return [r.chords, r.lyric];
}

/**
 * Move token `tok` of a chord line to lyric index `at`; the others keep their
 * anchors (the lyric is widened at a word boundary if needed). Returns the new
 * lines and where the chord landed (> at when it could not get closer).
 */
export function moveChord(chords: string, lyric: string, tok: number, at: number): { chords: string; lyric: string; col: number } {
  const ms = marksOf(chords).map((m, i) => ({ ...m, i }));
  if (!ms[tok]) return { chords, lyric, col: -1 };
  ms[tok].at = Math.max(0, at);
  // On another chord's character the moved one goes after it (it never pushes the others).
  ms.sort((a, b) => a.at - b.at || +(a.i === tok) - +(b.i === tok) || a.i - b.i);
  const r = layoutPair(lyric, ms);
  const k = ms.findIndex(m => m.i === tok);
  // Only the moved chord's new position counts; the lyric's own widening shifts it too.
  return { chords: r.chords, lyric: r.lyric, col: r.cols[k] };
}

/**
 * Drift protection: the lyric under a chord line was edited at index p,
 * deleting d characters and inserting n. Chords after the edit move along,
 * chords on deleted characters go to p, chords before it stay. Chords floating
 * past the end stay when text is appended. Returns the new chord line.
 */
export function followEdit(chords: string, oldLen: number, p: number, d: number, n: number): string {
  const ms = tokenize(chords).map(t => {
    let a = t.col;
    if (a >= oldLen && p >= oldLen) return { at: a, text: t.text };
    if (a >= p + d) a += n - d;
    else if (a >= p) a = d > 0 ? p : a + n;
    return { at: a, text: t.text };
  });
  return layoutPair('', ms, { room: false }).chords;
}

export interface Spread {
  chords: { col: number; tok: number; text: string; chord: boolean }[];
  lyric: string; // with FILL where it was spread apart
  width: number;
}

/**
 * Lay a pair out for display: each token over its anchor with its displayed
 * name; where a name would run into the next one, the lyric is spread apart
 * with FILL (a space between words, "-" inside one). For valid source text
 * with names shown as typed this is the identity.
 */
export function spread(chords: string, lyric: string, show: (t: Token) => string = t => t.text): Spread {
  const toks = tokenize(chords);
  const shown = toks.map(show);
  const r = layoutPair(lyric, toks.map((t, i) => ({ at: t.col, text: shown[i] })), { fill: FILL });
  return {
    chords: toks.map((t, i) => ({ col: r.cols[i], tok: i, text: shown[i], chord: !!t.chord })),
    lyric: r.lyric,
    width: Math.max(r.chords.length, r.lyric.length),
  };
}

/** Runs of FILL in a lyric: [start, end, inside a word]. */
export function fillRuns(lyric: string): [number, number, boolean][] {
  const out: [number, number, boolean][] = [];
  const solid = (c: string | undefined) => c !== undefined && c !== FILL && !isSpace(c);
  for (const m of lyric.matchAll(/+/g)) {
    const a = m.index!, b = a + m[0].length;
    out.push([a, b, solid(lyric[a - 1]) && solid(lyric[b])]);
  }
  return out;
}

/** Lyric index in the song text for a column of a displayed lyric (FILL removed). */
export function sourceCol(shown: string, col: number): number {
  let n = 0;
  for (let i = 0; i < Math.min(col, shown.length); i++) if (shown[i] !== FILL) n++;
  return n + Math.max(0, col - shown.length);
}

// ---------- edits on the whole song text ----------

/**
 * Rewrite the pair whose chord line is source row `row` (0-based, "\n" lines).
 * Returns the replaced span so the editor can apply it through its undo stack.
 */
export function editPair(src: string, row: number, f: (chords: string, lyric: string) => [string, string] | null): { from: number; to: number; text: string } | null {
  const lines = src.split('\n');
  if (row < 0 || row + 1 >= lines.length) return null;
  const exp = (s: string) => s.replace(/\r$/, '').replace(/\t/g, '    ');
  const r = f(exp(lines[row]), exp(lines[row + 1]));
  if (!r) return null;
  const from = lines.slice(0, row).reduce((a, l) => a + l.length + 1, 0);
  const to = from + lines[row].length + 1 + lines[row + 1].length;
  const cr = lines[row + 1].endsWith('\r') ? '\r' : '';
  return { from, to, text: r[0] + (lines[row].endsWith('\r') ? '\r' : '') + '\n' + r[1] + cr };
}
