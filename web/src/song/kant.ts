// Kanttekeningen (margin notes) in the song text, DESIGN §4. A brace in the
// margin spans what a note covers and the note stands beside it:
//   ">> text" right under a section header: the whole section;
//   ">> text" right under any other line: that line (under the lyric of a
//     chord/lyric pair, under the last string of a tab staff);
//   ">> text {" … ">> }": the lines in between (a run within one section).
// Pure text edits; the parser (parse.ts) reads them back.

import { parseSong, rowOf, headRow, kantRowOf, sectionKants, KANT, type Line, type Section } from './parse.ts';

/** The last source row of the header or line that starts at `row` (where its kanttekening goes under), or null. */
export function kantEnd(src: string, row: number): number | null {
  const song = parseSong(src);
  for (const s of song.sections) {
    if (headRow.get(s) === row) return row;
    for (let i = 0; i < s.lines.length; i++) {
      const l = s.lines[i];
      if (l.kind === 'blank' || rowOf.get(l) !== row) continue;
      return lastRow(s.lines, i);
    }
  }
  return null;
}
function lastRow(lines: Line[], i: number): number {
  const l = lines[i], row = rowOf.get(l)!;
  if (l.kind === 'pair') return row + 1;
  if (l.kind === 'tab') { let j = i; while (lines[j + 1]?.kind === 'tab') j++; return rowOf.get(lines[j]) ?? row }
  return row;
}

/** Whether the row is a section header (its kanttekening is the section's). */
export function isHeadRow(src: string, row: number): boolean {
  return parseSong(src).sections.some(s => headRow.get(s) === row);
}

/** The single kanttekening of the header or line at `row` ('' when it has none; a run is not counted). */
export function kantAt(src: string, row: number): string {
  const end = kantEnd(src, row);
  if (end === null) return '';
  const lines = src.split('\n'), out: string[] = [];
  for (let i = end + 1; i < lines.length; i++) {
    const m = KANT.exec(lines[i]);
    if (!m) break;
    const t = (m[1] ?? m[2] ?? '').trim();
    if (t === '}' || t.endsWith('{')) break;
    if (t) out.push(t);
  }
  return out.join(' · ');
}

/**
 * Set (or with an empty text remove) the single kanttekening of the header or
 * line at `row`: one ">> text" line under it, replacing what was there. The
 * text is one line. Returns the text unchanged when the row holds nothing to note.
 */
export function setKant(src: string, row: number, text: string): string {
  const end = kantEnd(src, row);
  if (end === null) return src;
  const t = clean(text);
  const lines = src.split('\n');
  let n = 0;
  while (end + 1 + n < lines.length && single(lines[end + 1 + n])) n++;
  lines.splice(end + 1, n, ...(t ? ['>> ' + t] : []));
  return lines.join('\n');
}
const clean = (t: string) => t.replace(/\s+/g, ' ').replace(/\s*\{$/, '').trim();
/** A ">> text" line that is neither the start nor the end of a run. */
function single(l: string): boolean {
  const m = KANT.exec(l);
  if (!m) return false;
  const t = (m[1] ?? m[2] ?? '').trim();
  return t !== '}' && !t.endsWith('{');
}

/** One kanttekening as the sheet edits it: its text, its ">>" row and the rows it spans. */
export interface KantSpan {
  text: string;
  row: number; // source row of its ">>" line (what identifies it)
  end?: number; // source row of a run's ">> }"
  from: number; // first source row covered (a header row for a whole section)
  to: number; // last source row covered
  anchor?: number; // a single note: the header or line it is written under (setKant's row)
  section: string; // name of its section
  whole: boolean; // covers the whole section
}

function sectionEnd(s: Section): number | undefined {
  for (let i = s.lines.length - 1; i >= 0; i--) if (s.lines[i].kind !== 'blank' && rowOf.has(s.lines[i])) return lastRow(s.lines, i);
  return undefined;
}

/** Every kanttekening of the song, in text order. */
export function kantSpans(src: string): KantSpan[] {
  const out: KantSpan[] = [];
  for (const s of parseSong(src).sections) {
    const hr = headRow.get(s), kr = kantRowOf.get(s);
    if (s.kant && hr !== undefined && kr !== undefined)
      out.push({ text: s.kant, row: kr, from: hr, to: sectionEnd(s) ?? hr, anchor: hr, section: s.name, whole: true });
    for (const k of sectionKants(s.lines)) {
      const i = s.lines.indexOf(k.to), from = rowOf.get(k.from);
      if (from === undefined || i < 0) continue;
      out.push({ text: k.text, row: k.row, end: k.end, from, to: lastRow(s.lines, i), anchor: k.run ? undefined : from, section: s.name, whole: false });
    }
  }
  return out.sort((a, b) => a.row - b.row);
}

/** The kanttekening whose ">>" line is at `row`, if any. */
export function kantByRow(src: string, row: number): KantSpan | undefined {
  return kantSpans(src).find(k => k.row === row);
}

/** The section a source row belongs to (its header or one of its lines): header row, first and last covered rows, name. */
export function sectionRange(src: string, row: number): { head?: number; first?: number; last?: number; name: string } | null {
  for (const s of parseSong(src).sections) {
    const hr = headRow.get(s), last = sectionEnd(s);
    const rows = s.lines.filter(l => l.kind !== 'blank').map(l => rowOf.get(l)).filter((r): r is number => r !== undefined);
    if (hr === row || (rows.length && last !== undefined && row >= rows[0] && row <= last)) return { head: hr, first: rows[0], last, name: s.name };
  }
  return null;
}
const sectionOf = sectionRange;
/** Every section with its header row and the rows of its first and last line (own margin notes, ownmargin.ts). */
export function sectionSpans(src: string): { head?: number; first?: number; last?: number; name: string }[] {
  return parseSong(src).sections.map(s => {
    const rows = s.lines.filter(l => l.kind !== 'blank').map(l => rowOf.get(l)).filter((r): r is number => r !== undefined);
    return { head: headRow.get(s), first: rows[0], last: sectionEnd(s), name: s.name };
  });
}

/** How many sheet lines (a chord line over its lyric is one) start between rows `lo` and `hi`. */
export function sheetLineCount(src: string, lo: number, hi: number): number {
  let n = 0;
  for (const s of parseSong(src).sections) for (const l of s.lines) { const r = rowOf.get(l); if (l.kind !== 'blank' && r !== undefined && r >= lo && r <= hi) n++ }
  return n;
}

/**
 * Add a kanttekening over the rows `from`..`to` (start rows of sheet lines,
 * or a header row for the whole section). One line, or a run that ends up
 * being the whole section, is written as a single ">> text"; any other run as
 * ">> text {" before its first line and ">> }" after its last. A run never
 * crosses a section header: it stops at the end of the section `from` is in.
 * Returns the new text and the row of the note's ">>" line.
 */
export function addKant(src: string, from: number, to: number, text: string): { text: string; row: number } | null {
  const t = clean(text);
  if (!t) return null;
  if (to < from) [from, to] = [to, from];
  const sec = sectionOf(src, from);
  if (!sec) return null;
  if (sec.head === from) to = sec.last ?? from;
  if (sec.last !== undefined && to > sec.last) to = sec.last;
  const toEnd = kantEnd(src, to) ?? to;
  const whole = sec.head !== undefined && (from === sec.head || (from === sec.first && toEnd === sec.last));
  if (whole) {
    const was = kantAt(src, sec.head!);
    const next = setKant(src, sec.head!, was ? `${was} · ${t}` : t);
    return { text: next, row: sec.head! + 1 };
  }
  const fromEnd = kantEnd(src, from);
  if (fromEnd === null) return null;
  if (toEnd === fromEnd) {
    const was = kantAt(src, from);
    return { text: setKant(src, from, was ? `${was} · ${t}` : t), row: fromEnd + 1 };
  }
  const lines = src.split('\n');
  // After the last line's own single notes, so they keep their line.
  let close = toEnd + 1;
  while (close < lines.length && single(lines[close])) close++;
  lines.splice(close, 0, '>> }');
  lines.splice(from, 0, `>> ${t} {`);
  return { text: lines.join('\n'), row: from };
}

/** Change the text of the kanttekening at `row` (its ">>" line); an empty text removes it. */
export function editKant(src: string, row: number, text: string): string {
  const k = kantByRow(src, row);
  if (!k) return src;
  const t = clean(text);
  if (!t) return removeKant(src, row);
  if (k.anchor !== undefined) return setKant(src, k.anchor, t);
  const lines = src.split('\n');
  lines[row] = `>> ${t} {`;
  return lines.join('\n');
}

/** Remove the kanttekening at `row`: its ">>" line(s), and a run's ">> }". */
export function removeKant(src: string, row: number): string {
  const k = kantByRow(src, row);
  if (!k) return src;
  if (k.anchor !== undefined) return setKant(src, k.anchor, '');
  const lines = src.split('\n');
  if (k.end !== undefined) lines.splice(k.end, 1);
  lines.splice(row, 1);
  return lines.join('\n');
}

/** Move the kanttekening at `row` to cover `from`..`to` instead (same text). */
export function respanKant(src: string, row: number, from: number, to: number): { text: string; row: number } | null {
  const k = kantByRow(src, row);
  if (!k) return null;
  const without = removeKant(src, row);
  // Rows below the removed lines moved up (from and to are rows of sheet lines, never of a ">>" line).
  const gone = src.split('\n').length - without.split('\n').length;
  const adj = (r: number) => k.anchor !== undefined ? (r > row ? r - gone : r) : r - (r > row ? 1 : 0) - (k.end !== undefined && r > k.end ? 1 : 0);
  return addKant(without, adj(from), adj(to), k.text);
}

/**
 * A section's lines written back as text, with their kanttekeningen around
 * them: what goes before (a run's ">> text {") and after (a single note, a
 * run's ">> }") each line. For writers that rebuild a section (ChordPro, the
 * vocal import).
 */
export function kantMarks(lines: Line[]): { before: Map<Line, string[]>; after: Map<Line, string[]> } {
  const before = new Map<Line, string[]>(), after = new Map<Line, string[]>();
  const push = (m: Map<Line, string[]>, l: Line, t: string) => m.set(l, [...(m.get(l) ?? []), t]);
  const ks = sectionKants(lines);
  for (const k of ks) if (!k.run) push(after, k.to, k.text); // a line's own notes first, then the runs it ends
  for (const k of ks) if (k.run) push(before, k.from, k.text + ' {');
  for (const k of [...ks].reverse()) if (k.run) push(after, k.to, '}'); // an inner run closes first
  return { before, after };
}

/** Whether two texts differ only in their kanttekening lines (">> …"). */
export function onlyKantChanged(a: string, b: string): boolean {
  const rest = (t: string) => t.split('\n').filter(l => !KANT.test(l)).join('\n');
  return a !== b && rest(a) === rest(b);
}
