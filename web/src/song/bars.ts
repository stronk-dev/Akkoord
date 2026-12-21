// Bar lines and section boundaries as text edits: what the sheet's drag,
// keyboard nudge and context menu do to the measure dividers ("|" on a chord
// line) and to the [Section] headers. Every function takes the song text and
// returns new plain text (the source of truth); nothing here holds state.
// Pure, no DOM. See docs/UX.md (Song, read mode).
//
// A bar on a chord-only line moves by character column and never touches the
// chords: it takes the nearest free column (one space from every other
// token). A bar on a chord line over a lyric is a token with an anchor like a
// chord (anchor.ts): it snaps to the gap before a word or a syllable start.
// A section boundary moves by whole sheet lines: a chord line over its lyric
// is one line, blank lines are not lines.

import { tokenize, isBarMark, type Token } from './chord.ts';
import { layoutPair, type Mark } from './anchor.ts';
import { pairRows } from './edit.ts';
import { lineKinds } from './parse.ts';
import { syllables } from './syllable.ts';
import { removeChord, withPairs } from './realign.ts';

const exp = (s: string) => s.replace(/\r$/, '').replace(/\t/g, '    ');

/** A bar edit: the new text and where the bar is now (chord-line row, token index), for focus. */
export interface BarEdit { text: string; row: number; tok: number }

// ---------- one chord-only line ----------

const fits = (toks: Token[], c: number, w: number) => c >= 0 && toks.every(o => c + w + 1 <= o.col || c >= o.col + o.text.length + 1);

/**
 * The column nearest `to` where a token `w` wide fits on `line` one space from
 * every other token (token `skip` left out). With dir, only that way from
 * `to` (inclusive); -1 when there is none to the left.
 */
export function freeCol(line: string, skip: number, to: number, w: number, dir?: 1 | -1): number {
  const toks = tokenize(line).filter((_, i) => i !== skip);
  const end = toks.length ? Math.max(...toks.map(t => t.col + t.text.length)) + 1 : 0;
  const lim = Math.max(end, to) + w + 1;
  for (let d = 0; d <= lim; d++)
    for (const c of dir ? [to + dir * d] : d ? [to - d, to + d] : [to]) if (fits(toks, c, w)) return c;
  return dir === -1 ? -1 : Math.max(end, to);
}

const place = (toks: Token[], tok: number, at: number, text?: string) => {
  const ms = toks.map((t, i) => ({ at: i === tok ? at : t.col, text: i === tok && text ? text : t.text, i }));
  ms.sort((a, b) => a.at - b.at || a.i - b.i);
  return { line: layoutPair('', ms, { room: false }).chords, tok: ms.findIndex(m => m.i === tok), marks: ms };
};

/** Move token `tok` of a chord-only line to the free column nearest `to`; every other token keeps its column. */
export function moveMark(line: string, tok: number, to: number): { line: string; tok: number; col: number } | null {
  const toks = tokenize(line), t = toks[tok];
  if (!t) return null;
  const col = freeCol(line, tok, Math.max(0, to), t.text.length);
  const r = place(toks, tok, col);
  return { line: r.line, tok: r.tok, col };
}

/**
 * One column left or right, jumping over the one token in the way when there
 * is room behind it; null when there is none (the start of the line, or chords
 * packed one space apart: the bar never pushes them).
 */
export function stepMark(line: string, tok: number, dir: 1 | -1): { line: string; tok: number; col: number } | null {
  const toks = tokenize(line), t = toks[tok];
  if (!t) return null;
  const col = freeCol(line, tok, t.col + dir, t.text.length, dir);
  const next = toks[tok + dir], reach = next ? Math.abs(next.col - t.col) + next.text.length + t.text.length + 1 : Infinity;
  return col < 0 || Math.abs(col - t.col) > reach ? null : moveMark(line, tok, col);
}

// ---------- over a lyric ----------

/** Where a bar over a lyric may sit: the space before a word, a syllable start inside one, or past the words. */
export function barCols(lyric: string, en = false): number[] {
  const out = new Set<number>();
  for (const s of syllables(lyric, en)) out.add(s.idx === 0 && s.col > 0 && /\s/.test(lyric[s.col - 1]) ? s.col - 1 : s.col);
  out.add(lyric.replace(/\s+$/, '').length + 1);
  return [...out].sort((a, b) => a - b);
}
/** Nearest place for a bar (ties go left); past the words the column is kept. */
export function snapBar(lyric: string, col: number, en = false): number {
  const cs = barCols(lyric, en), tail = cs[cs.length - 1];
  if (col >= tail) return Math.max(0, col);
  let best = cs[0];
  for (const c of cs) if (Math.abs(c - col) < Math.abs(best - col)) best = c;
  return best;
}
/** The next (dir 1) or previous (dir -1) place for a bar from col. */
export function stepBar(lyric: string, col: number, dir: 1 | -1, en = false): number {
  const cs = barCols(lyric, en);
  if (dir > 0) return cs.find(c => c > col) ?? col + 1;
  for (let i = cs.length - 1; i >= 0; i--) if (cs[i] < col) return cs[i];
  return Math.max(0, col - 1);
}

// ---------- on the whole text ----------

type Where = { kind: 'pair'; chords: string; lyric: string } | { kind: 'line'; chords: string } | null;
function where(src: string, row: number): Where {
  const lines = src.split('\n');
  if (row < 0 || row >= lines.length) return null;
  if (pairRows(src).has(row)) return { kind: 'pair', chords: exp(lines[row]), lyric: exp(lines[row + 1] ?? '') };
  return lineKinds(src)[row]?.kind === 'chord' ? { kind: 'line', chords: exp(lines[row]) } : null;
}
function withLine(src: string, row: number, line: string): string {
  const lines = src.split('\n');
  lines[row] = line + (lines[row].endsWith('\r') ? '\r' : '');
  return lines.join('\n');
}

/** Is token `tok` of chord line `row` a bar line? */
export function isBarAt(src: string, row: number, tok: number): boolean {
  const w = where(src, row), t = w && tokenize(w.chords)[tok];
  return !!t && isBarMark(t.text);
}

/**
 * Move bar `tok` of the chord line at `row` to column `to` (a lyric column
 * over a lyric, else a character column). Over a lyric the others keep their
 * syllables (null where one would be pushed off it); on a chord-only line they
 * keep their columns.
 */
export function moveBarAt(src: string, row: number, tok: number, to: number): BarEdit | null {
  const w = where(src, row);
  if (!w) return null;
  if (w.kind === 'line') {
    const m = moveMark(w.chords, tok, to);
    return m ? { text: withLine(src, row, m.line), row, tok: m.tok } : null;
  }
  const m = moveInPair(w.chords, w.lyric, tok, to);
  return m && { text: withPairs(src, new Map([[row, [m.chords, m.lyric]]])), row, tok: m.tok };
}

/**
 * Move a token over a lyric like moveChord, but only where nothing gets pushed
 * off its syllable (no word boundary to widen between it and a chord): null.
 */
function moveInPair(chords: string, lyric: string, tok: number, to: number): { chords: string; lyric: string; tok: number } | null {
  const ms = tokenize(chords).map((t, i) => ({ at: t.col, text: t.text, i }));
  if (!ms[tok]) return null;
  const was = layoutPair(lyric, ms).drift;
  ms[tok].at = Math.max(0, to);
  ms.sort((a, b) => a.at - b.at || +(a.i === tok) - +(b.i === tok) || a.i - b.i);
  const r = layoutPair(lyric, ms), k = ms.findIndex(m => m.i === tok);
  if (r.drift > was) return null;
  return { chords: r.chords, lyric: r.lyric, tok: k };
}

/** One step left or right: a bar place over a lyric (unit 'char': a letter), a column on a chord-only line. */
export function stepBarAt(src: string, row: number, tok: number, dir: 1 | -1, unit: 'syl' | 'char' = 'syl', en = false): BarEdit | null {
  const w = where(src, row), t = w && tokenize(w.chords)[tok];
  if (!w || !t) return null;
  if (w.kind === 'line') {
    const m = stepMark(w.chords, tok, dir);
    return m ? { text: withLine(src, row, m.line), row, tok: m.tok } : null;
  }
  // The next place where it fits without pushing a chord off its syllable.
  for (let to = t.col, n = 0; n < 200; n++) {
    const next = unit === 'char' ? to + dir : stepBar(w.lyric, to, dir, en);
    if (next < 0 || next === to) return null;
    to = next;
    const m = moveBarAt(src, row, tok, to);
    if (m) return m;
  }
  return null;
}

/** A new bar at the free place nearest column `col` of chord line `row`; nothing else moves. */
export function insertBarAt(src: string, row: number, col: number): BarEdit | null {
  const w = where(src, row);
  if (!w) return null;
  const toks = tokenize(w.chords), c = freeCol(w.chords, -1, Math.max(0, col), 1);
  const r = place([...toks, { col: c, text: '|', chord: null }], toks.length, c);
  return { text: w.kind === 'pair' ? withPairs(src, new Map([[row, [r.line, w.lyric]]])) : withLine(src, row, r.line), row, tok: r.tok };
}

/**
 * A new bar right before token `tok`. Where there is no room between it and
 * the token before, a chord-only line moves the rest two columns right; over
 * a lyric two spaces go in before the word (the words stay the same). Null
 * when the token before sits in the same word.
 */
export function insertBarBefore(src: string, row: number, tok: number): BarEdit | null {
  const w = where(src, row), toks = w ? tokenize(w.chords) : [], t = toks[tok];
  if (!w || !t) return null;
  const prev = toks[tok - 1], lo = prev ? prev.col + prev.text.length + 1 : 0;
  const c = freeCol(w.chords, -1, t.col - 2, 1, -1);
  const done = (chords: string, lyric?: string, at = -1): BarEdit => ({
    text: w.kind === 'pair' ? withPairs(src, new Map([[row, [chords, lyric ?? w.lyric]]])) : withLine(src, row, chords), row, tok: at < 0 ? tok : at,
  });
  if (c >= lo) { const r = place([...toks, { col: c, text: '|', chord: null }], toks.length, c); return done(r.line, undefined, r.tok) }
  const shift = () => done(w.chords.slice(0, t.col) + '| ' + w.chords.slice(t.col));
  if (w.kind === 'line' || t.col >= w.lyric.replace(/\s+$/, '').length) return shift();
  let q = t.col;
  while (q > 0 && !/\s/.test(w.lyric[q - 1])) q--;
  if (prev && prev.col >= q) return null;
  const lyric = w.lyric.slice(0, q) + '  ' + w.lyric.slice(q);
  const ms: Mark[] = toks.map(x => ({ at: x.col >= q ? x.col + 2 : x.col, text: x.text }));
  ms.splice(tok, 0, { at: q, text: '|' });
  const r = layoutPair(lyric, ms);
  return done(r.chords, r.lyric, tok);
}

/** Remove token `tok` of a chord line; the others keep their columns (an empty line goes). */
export function removeBarAt(src: string, row: number, tok: number): string {
  const w = where(src, row);
  if (!w || !tokenize(w.chords)[tok]) return src;
  const next = removeChord(w.chords, tok), lines = src.split('\n');
  if (next.trim()) return withLine(src, row, next);
  lines.splice(row, 1);
  return lines.join('\n');
}

// ---------- section boundaries ----------

/** A sheet line in the text: rows [start, end) (a chord line over its lyric is two rows). */
export interface Unit { start: number; end: number }

/**
 * Boundaries that can move at least one musical line without emptying
 * either side. Use the editor's existing parse for the permanent handles.
 */
export function movableHeads(kinds: ReturnType<typeof lineKinds>, pairs: ReturnType<typeof pairRows>): Set<number> {
  const out = new Set<number>();
  let head = -1, prev = 0, count = 0;
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i].kind === 'header') {
      if (head >= 0 && count > 1) out.add(i);
      prev = head; head = i; count = 0;
    } else if (kinds[i].kind !== 'blank' && !pairs.has(i - 1)) {
      if (++count === 2 && prev >= 0) out.add(head);
    }
  }
  return out;
}

/** The [Section] headers and sheet lines of a text, in order. */
export function sheetLines(src: string): { heads: number[]; units: Unit[] } {
  const kinds = lineKinds(src), pr = pairRows(src), heads: number[] = [], units: Unit[] = [];
  const first = kinds.findIndex(k => k.kind === 'header');
  if (first < 0) return { heads, units };
  for (let i = first; i < kinds.length; i++) {
    const k = kinds[i].kind;
    if (k === 'header') heads.push(i);
    else if (k !== 'blank') { const n = pr.has(i) ? 2 : 1; units.push({ start: i, end: i + n }); i += n - 1 }
  }
  return { heads, units };
}

/** The lines on both sides of the header at `head`: the section before it and its own. */
export function aroundHead(src: string, head: number): { prevHead: number; prev: Unit[]; own: Unit[] } | null {
  const { heads, units } = sheetLines(src), i = heads.indexOf(head);
  if (i < 0) return null;
  const prevHead = i > 0 ? heads[i - 1] : -1, next = heads[i + 1] ?? Infinity;
  return { prevHead, prev: prevHead < 0 ? [] : units.filter(u => u.start > prevHead && u.start < head), own: units.filter(u => u.start > head && u.start < next) };
}

/** One step: the header at `head` one sheet line later (dir 1) or earlier (-1). */
function step(src: string, head: number, dir: 1 | -1): { text: string; row: number } | null {
  const a = aroundHead(src, head);
  if (!a || a.prevHead < 0) return null; // the first section has no section before it to give or take a line
  const L = src.split('\n');
  if (dir > 0) {
    if (a.own.length < 2) return null; // a section keeps at least one line
    const u = a.own[0], ins = a.prev.length ? a.prev[a.prev.length - 1].end : a.prevHead + 1;
    const rest = a.own.length > 1 ? L.slice(a.own[1].start) : L.slice(u.end);
    const out = [...L.slice(0, ins), ...L.slice(u.start, u.end), ...L.slice(ins, head + 1), ...L.slice(head + 1, u.start), ...rest];
    return { text: out.join('\n'), row: head + (u.end - u.start) };
  }
  if (a.prev.length < 2) return null;
  const u = a.prev[a.prev.length - 1], cut = a.prev.length > 1 ? a.prev[a.prev.length - 2].end : u.start;
  const out = [...L.slice(0, cut), ...L.slice(u.end, head + 1), ...L.slice(u.start, u.end), ...L.slice(head + 1)];
  return { text: out.join('\n'), row: cut + head - u.end };
}

/**
 * Move the section boundary at header row `head` by `by` sheet lines (down:
 * the section starts later, its first line joins the section before; up: it
 * starts earlier). Stops where a section would be left without lines; the
 * first section has no boundary above it. Null when it cannot move at all.
 */
export function moveBoundary(src: string, head: number, by: number): { text: string; row: number } | null {
  let r: { text: string; row: number } | null = null, text = src, row = head;
  for (let i = 0; i < Math.abs(by); i++) {
    const s = step(text, row, by > 0 ? 1 : -1);
    if (!s) break;
    r = s; text = s.text; row = s.row;
  }
  return r;
}
