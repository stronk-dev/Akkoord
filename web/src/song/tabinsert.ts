// Tab invoegen: a staff fragment at one spot of the song text (docs/AANVULLEN.md
// §7.4, A10). Pure, no DOM. Three ways to start a staff for a chord row:
//   - empty: one measure per bar of the row, its chords above their measure;
//   - from the grips: the same, with the band's grip of each chord written as
//     one column where the chord starts (a chord-shape staff, not the riff);
//   - pasted: the person's own staff, read as it is.
// The fragment then opens in the tab editor (tabgrid.ts, tabedit.ts), and
// goes into the text under the row it belongs to.
//
// The API is generic so other features can place short staves too: a fragment
// is just lines (`staffLines`), and `insertFragment` puts any lines after a
// row with the blank-line rules of the editor.

import { lineKinds, tabRows } from './parse.ts';
import { pairRows } from './edit.ts';
import { bareToken, tokenize } from './chord.ts';
import { newGrid, readGrid, slotsFor, writeGrid, type Grid } from './tabgrid.ts';

export type TabStart = 'empty' | 'grips' | 'paste';

/** One measure of a staff to be: the chords written above it, in order. */
export interface MeasureSpec { chords: string[] }

/** What a staff fragment is made from. */
export interface StaffSpec {
  /** String names, top string first ("e B G D A E"). */
  names: string[];
  /** Maat: of the song ("4/4" when absent). */
  time?: string;
  measures: MeasureSpec[];
  /** Frets of a chord's grip, lowest string first (null or negative: not played); null when there is none. */
  grip?: (chord: string) => (number | null)[] | null;
}

/**
 * The measures of a chord row: the chords between its bar lines ("| E5 | G5 A5 |"
 * gives [E5] [G5 A5]); "%" repeats the measure before. A row without bar lines
 * gives one measure per chord.
 */
export function rowMeasures(line: string): MeasureSpec[] {
  const toks = tokenize(line.replace(/\r$/, ''));
  if (!toks.some(t => t.text.includes('|'))) return toks.filter(t => t.chord).map(t => ({ chords: [bareToken(t.text)] }));
  const out: MeasureSpec[] = [];
  let cur: string[] | null = null;
  const close = () => { if (cur && cur.length) out.push({ chords: cur }); cur = [] };
  for (const t of toks) {
    for (const part of t.text.split(/(:?\|+:?)/)) {
      if (!part) continue;
      if (/^:?\|+:?$/.test(part)) { close(); continue }
      if (cur === null) cur = [];
      if (part === '%' && out.length) { cur.push(...out[out.length - 1].chords); continue }
      if (t.chord || bareToken(part) && tokenize(part)[0]?.chord) cur.push(bareToken(part).replace(/\*+$/, ''));
    }
  }
  close();
  return out;
}

/** A staff fragment as grid: empty, or with the grips as columns where each chord starts. */
export function staffGrid(spec: StaffSpec, res: 8 | 16 | 3 = 8): Grid {
  const slots = slotsFor(spec.time, res);
  const measures = spec.measures.length ? spec.measures : [{ chords: [] }, { chords: [] }];
  const g = newGrid(spec.names, slots, measures.length);
  measures.forEach((m, i) => {
    const me = g.measures[i];
    me.chords = m.chords.map((name, k) => ({ name, slot: Math.min(slots - 1, Math.round((k * slots) / m.chords.length)) }));
    if (!spec.grip) return;
    for (const c of me.chords) {
      const f = spec.grip(c.name);
      // Only a grip for these strings: the staff lists the top string first, a grip the lowest first.
      if (!f || f.length !== spec.names.length) continue;
      f.slice().reverse().forEach((fret, s) => { me.cells[s][c.slot] = fret === null || fret === undefined || fret < 0 ? 'x' : String(fret) });
    }
  });
  return g;
}

/** The fragment's lines: the chord line (when there are chords) and the strings. */
export const staffLines = (spec: StaffSpec, res: 8 | 16 | 3 = 8): string[] => writeGrid(staffGrid(spec, res));

/**
 * A pasted staff, read as written: its lines (strings and palm-mute lines),
 * their kinds (1 a string, 2 an annotation) and a chord line directly above,
 * or null when no staff is in the text.
 */
export function readPasted(text: string): { lines: string[]; kinds: number[]; chord: string | null } | null {
  const rows = text.replace(/\r/g, '').split('\n');
  while (rows.length && !rows[0].trim()) rows.shift();
  while (rows.length && !rows[rows.length - 1].trim()) rows.pop();
  if (!rows.length) return null;
  const ks = tabRows(rows);
  const first = ks.findIndex(k => k === 1), last = ks.lastIndexOf(1);
  if (first < 0) return null;
  let from = first;
  while (from > 0 && ks[from - 1] === 2) from--;
  let to = last + 1;
  while (to < rows.length && ks[to] === 2) to++;
  const lines = rows.slice(from, to), kinds = ks.slice(from, to).map(k => k || 1);
  const above = from > 0 ? rows[from - 1] : null;
  const chord = above && tokenize(above).some(t => t.chord) && tokenize(above).every(t => t.chord || /^[|:%.]+$/.test(t.text)) ? above : null;
  if (!readGrid(lines, chord, 8, kinds)) return null;
  return { lines, kinds, chord };
}

/** Where a staff for the spot at `row` goes, and the chord row it is made for. */
export interface TabPlace {
  /** The new lines go after this row. */
  after: number;
  /** The chord row the staff belongs to, or -1 (a section without one). */
  row: number;
  measures: MeasureSpec[];
  /** The section's name, for the editor's title. */
  where: string;
  /** A staff is already there: the row of it, to open instead. */
  staff?: number;
}

/**
 * The place of a new staff for a tapped row: under a chord row, or under the
 * lyric of a sung line (its chords give the measures), or, for a section
 * header, under the section's first chord row. A tapped staff, or one right
 * under the chord row, is named so it opens instead of a second one.
 */
export function tabPlace(src: string, row: number): TabPlace | null {
  const kinds = lineKinds(src), rows = src.split('\n'), pairs = pairRows(src);
  if (row < 0 || row >= kinds.length) return null;
  const where = (r: number) => {
    let name = '';
    for (let k = r; k >= 0; k--) if (kinds[k]?.kind === 'header') { name = /\[([^\]]*)\]/.exec(rows[k])?.[1]?.trim() ?? ''; break }
    return name;
  };
  const k = kinds[row]?.kind;
  if (k === 'tab') return { after: row, row: -1, measures: [], where: where(row), staff: row };
  let chord = -1;
  if (k === 'header') {
    for (let r = row + 1; r < kinds.length && kinds[r]?.kind !== 'header'; r++) if (kinds[r]?.kind === 'chord') { chord = r; break }
    if (chord < 0) return { after: row, row: -1, measures: [], where: where(row) };
  } else if (pairs.has(row)) chord = row;
  else if (pairs.has(row - 1)) chord = row - 1;
  else if (k === 'chord') chord = row;
  else return null;
  const after = pairs.has(chord) ? chord + 1 : chord;
  const next = kinds[after + 1]?.kind === 'tab' ? after + 1 : -1;
  return { after, row: chord, measures: rowMeasures(rows[chord]), where: where(chord), ...(next >= 0 ? { staff: next } : {}) };
}

/**
 * Lines inserted after `after` (-1: at the top). A staff stands on its own
 * lines: right under the chord row it belongs to, with a blank line after it
 * unless one follows already or the text ends.
 */
export function insertFragment(src: string, after: number, lines: string[], o: { gapBefore?: boolean } = {}): { text: string; rows: [number, number] } {
  const rows = src.split('\n');
  const at = Math.max(0, Math.min(rows.length, after + 1));
  const block = lines.slice();
  const before = at > 0 ? rows[at - 1] : '';
  if (o.gapBefore && before.trim()) block.unshift('');
  const nextLine = rows[at];
  if (nextLine !== undefined && nextLine.trim()) block.push('');
  const lead = o.gapBefore && before.trim() ? 1 : 0;
  rows.splice(at, 0, ...block);
  return { text: rows.join('\n'), rows: [at + lead, at + lead + lines.length] };
}
