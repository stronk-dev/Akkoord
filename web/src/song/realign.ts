// Alignment edits on chords-over-lyrics text: what the Uitlijnen mode, the
// sheet's context menu and the importer's review use. Every function returns
// new plain text (the source of truth); nothing here holds state. Pure, no DOM.
// See docs/ANCHORING.md §6.

import { tokenize, bareToken } from './chord.ts';
import { layoutPair, moveChord, type Mark } from './anchor.ts';
import { pairRows } from './edit.ts';
import { lineKinds } from './parse.ts';
import { syllables, stepCol, english, sylAt, type Syl } from './syllable.ts';

const exp = (s: string) => s.replace(/\r$/, '').replace(/\t/g, '    ');
const marks = (chords: string): Mark[] => tokenize(chords).map(t => ({ at: t.col, text: t.text }));

/** Language guess for a whole song text (syllable rules differ a little). */
export function songEnglish(src: string): boolean {
  const kinds = lineKinds(src);
  return english(src.split('\n').filter((_, i) => kinds[i]?.kind === 'text'));
}

/** Move one chord a syllable (unit 'syl') or a character left or right. */
export function stepChord(chords: string, lyric: string, tok: number, dir: 1 | -1, unit: 'syl' | 'char' = 'syl', en = false): [string, string] {
  const t = tokenize(chords)[tok];
  if (!t) return [chords, lyric];
  const to = unit === 'char' ? Math.max(0, t.col + dir) : stepCol(lyric, t.col, dir, en);
  const m = moveChord(chords, lyric, tok, to);
  return [m.chords, m.lyric];
}

/** Move every chord on a line one syllable (or character) left or right, keeping their order. */
export function shiftLine(chords: string, lyric: string, dir: 1 | -1, unit: 'syl' | 'char' = 'syl', en = false): [string, string] {
  const ms = marks(chords);
  if (!ms.length) return [chords, lyric];
  // Blocked at the edge: a chord already at column 0 cannot go left, so nothing moves.
  const next = ms.map(m => ({ ...m, at: unit === 'char' ? m.at + dir : stepCol(lyric, m.at, dir, en) }));
  if (next.some((m, i) => m.at < 0 || (dir < 0 && m.at >= ms[i].at))) return [chords, lyric];
  const r = layoutPair(lyric, next);
  return [r.chords, r.lyric];
}

/** Remove one token from a chord line; the others keep their columns. */
export function removeChord(chords: string, tok: number): string {
  const ms = marks(chords).filter((_, i) => i !== tok);
  return layoutPair('', ms, { room: false }).chords;
}

/** Rename one chord (keeping bar marks around it); the lyric widens if the name got longer. */
export function renameChord(chords: string, lyric: string, tok: number, name: string): [string, string] {
  const ms = marks(chords);
  const t = ms[tok];
  if (!t || !/^\S+$/.test(name)) return [chords, lyric];
  const bare = bareToken(t.text), i = t.text.indexOf(bare);
  t.text = t.text.slice(0, i) + name + t.text.slice(i + bare.length);
  const r = layoutPair(lyric, ms);
  return [r.chords, r.lyric];
}

/** The chord symbols of a line in order (bar marks left out): what "same progression" compares. */
export const progression = (chords: string) => tokenize(chords).filter(t => t.chord).map(t => bareToken(t.text));

/** Where a chord sits, in syllables: before the words, on syllable n (+ offset), or past the end. */
export interface SylPos { kind: 'lead' | 'on' | 'trail'; n: number; off: number; gap: boolean }
export function sylPos(lyric: string, col: number, syls: Syl[] = syllables(lyric)): SylPos {
  if (!syls.length) return { kind: 'trail', n: 0, off: col, gap: false };
  if (col < syls[0].col) return { kind: 'lead', n: 0, off: syls[0].col - col, gap: false };
  const i = sylAt(syls, col);
  if (i < 0) return { kind: 'trail', n: syls.length, off: col - lyric.replace(/\s+$/, '').length, gap: false };
  const s = syls[i];
  // On a space between words: it belongs to the next syllable, as a beat before it.
  return col < s.col ? { kind: 'on', n: i, off: 0, gap: true } : { kind: 'on', n: i, off: col - s.col, gap: false };
}
/** The column for a SylPos in another lyric (offsets inside a syllable are clamped to it). */
export function colOf(lyric: string, p: SylPos, syls: Syl[] = syllables(lyric)): number {
  const end = lyric.replace(/\s+$/, '').length;
  if (!syls.length) return Math.max(0, p.off);
  if (p.kind === 'lead') return Math.max(0, syls[0].col - p.off);
  if (p.kind === 'trail' || p.n >= syls.length) return end + Math.max(1, p.off);
  const s = syls[p.n];
  if (p.gap) return s.col > 0 && /\s/.test(lyric[s.col - 1]) ? s.col - 1 : s.col;
  return Math.min(s.col + p.off, s.end - 1);
}

/**
 * Copy the alignment of one line to another sung to the same melody: chord k
 * goes on the syllable with the same number as in the model line. The target
 * keeps its own chord names when it has the same number of chords (so a verse
 * with one different chord still gets the timing); with no chord line at all
 * it gets the model's chords. Returns null when the chord counts differ.
 */
export function copyLine(fromChords: string, fromLyric: string, toChords: string | null, toLyric: string, en = false): [string, string] | null {
  const src = tokenize(fromChords), fs = syllables(fromLyric, en), ts = syllables(toLyric, en);
  const dst = toChords === null ? src : tokenize(toChords);
  if (dst.length !== src.length) return null;
  const ms: Mark[] = src.map((t, i) => ({ at: colOf(toLyric, sylPos(fromLyric, t.col, fs), ts), text: dst[i].text }));
  for (let i = 1; i < ms.length; i++) if (ms[i].at < ms[i - 1].at) ms[i].at = ms[i - 1].at; // keep the order
  const r = layoutPair(toLyric, ms);
  return [r.chords, r.lyric];
}

// ---------- whole-text helpers ----------

export interface PairRef { row: number; chords: string; lyric: string }
export interface SectionRef { row: number; name: string; pairs: PairRef[] }

/** Sections (by header row) with their chord/lyric pairs, in text order. Pairs before any header go in a nameless section at row -1. */
export function sectionsOf(src: string): SectionRef[] {
  const lines = src.split('\n'), kinds = lineKinds(src), pr = pairRows(src);
  const out: SectionRef[] = [{ row: -1, name: '', pairs: [] }];
  lines.forEach((l, i) => {
    if (kinds[i]?.kind === 'header') out.push({ row: i, name: (/\[([^\]@]+)/.exec(l)?.[1] ?? '').trim(), pairs: [] });
    if (pr.has(i)) out[out.length - 1].pairs.push({ row: i, chords: exp(l), lyric: exp(lines[i + 1] ?? '') });
  });
  return out.filter(s => s.row >= 0 || s.pairs.length);
}
/** The section a source row belongs to. */
export function sectionOfRow(src: string, row: number): SectionRef | null {
  return sectionAt(sectionsOf(src), row);
}
export function sectionAt(sections: SectionRef[], row: number): SectionRef | null {
  let best: SectionRef | null = null;
  for (const s of sections) if (s.row <= row) best = s;
  return best;
}
const progKey = (s: SectionRef) => s.pairs.map(p => progression(p.chords).join(' ')).join(' / ');
const countKey = (s: SectionRef) => s.pairs.map(p => tokenize(p.chords).length).join(' ');

/**
 * Other sections the alignment of `row`'s section can be copied to: same
 * number of lines with the same chords (same progression), or failing that
 * the same number of chords per line.
 */
export function copyTargets(src: string, row: number): { row: number; name: string; same: boolean }[] {
  const sections = sectionsOf(src);
  const from = sectionAt(sections, row);
  return from ? matchingSections(sections, from) : [];
}

/** Reuse the editor's parsed sheet while selecting different lines. */
export function matchingSections(sections: SectionRef[], from: SectionRef) {
  if (!from.pairs.length) return [];
  const counts = countKey(from), progression = progKey(from);
  return sections.filter(s => s.row !== from.row && s.pairs.length === from.pairs.length && countKey(s) === counts)
    .map(s => ({ row: s.row, name: s.name, same: progKey(s) === progression }));
}

/** Replace pair rows in a text: rows maps a chord-line row to its new [chords, lyric]. */
export function withPairs(src: string, rows: Map<number, [string, string]>): string {
  const lines = src.split('\n');
  for (const [r, [c, l]] of rows) {
    const cr = lines[r].endsWith('\r') ? '\r' : '', lr = (lines[r + 1] ?? '').endsWith('\r') ? '\r' : '';
    lines[r] = c + cr; lines[r + 1] = l + lr;
  }
  return lines.join('\n');
}
/** Edit one pair of a text. */
export function editRow(src: string, row: number, f: (chords: string, lyric: string) => [string, string] | null): string {
  const lines = src.split('\n');
  if (!pairRows(src).has(row)) return src;
  const r = f(exp(lines[row]), exp(lines[row + 1]));
  if (!r || (r[0] === exp(lines[row]) && r[1] === exp(lines[row + 1]))) return src;
  return withPairs(src, new Map([[row, r]]));
}

/** Copy the alignment of the section at `fromRow` to the section at `toRow`. */
export function copySection(src: string, fromRow: number, toRow: number): string {
  const all = sectionsOf(src), en = songEnglish(src);
  const a = all.find(s => s.row === fromRow), b = all.find(s => s.row === toRow);
  if (!a || !b || a.pairs.length !== b.pairs.length) return src;
  const rows = new Map<number, [string, string]>();
  b.pairs.forEach((p, i) => { const r = copyLine(a.pairs[i].chords, a.pairs[i].lyric, p.chords, p.lyric, en); if (r) rows.set(p.row, r) });
  return withPairs(src, rows);
}

/** Shift all chords of every line in a section one syllable (or character). */
export function shiftSection(src: string, row: number, dir: 1 | -1, unit: 'syl' | 'char' = 'syl'): string {
  const s = sectionOfRow(src, row), en = songEnglish(src);
  if (!s) return src;
  const rows = new Map<number, [string, string]>();
  for (const p of s.pairs) rows.set(p.row, shiftLine(p.chords, p.lyric, dir, unit, en));
  return withPairs(src, rows);
}

/** Remove a chord; a chord line left empty disappears, so its lyric becomes a plain lyric line. */
export function removeAt(src: string, row: number, tok: number): string {
  const lines = src.split('\n');
  if (!pairRows(src).has(row)) return src;
  const next = removeChord(exp(lines[row]), tok);
  if (next.trim()) { lines[row] = next; return lines.join('\n') }
  lines.splice(row, 1);
  return lines.join('\n');
}

/** The smallest replaced span turning a into b (one editor undo step). */
export function diffSpan(a: string, b: string): { from: number; to: number; text: string } {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return { from: i, to: a.length - j, text: b.slice(i, b.length - j) };
}
