// The tab editor's grid. Pure, no DOM. Reads a staff through the shared tab
// model (staff.ts), lets notes sit in fixed slots per measure, and writes the
// canonical text back: "e|-3---5-|", every column as wide as its widest cell
// on any string, so two-digit frets never push a string out of line.
//
// A measure never refuses a note: one that holds more than its nominal slots
// says how many it is over.

import { parseStaff, staffNames } from './staff.ts';
import { tabPrefix } from './parse.ts';

export type Resolution = 8 | 16 | 3; // eighths, sixteenths, eighth-note triplets
export interface Measure {
  /** cells[string][slot]: "" empty, else a fret with its marks ("5h", "x", "(7)", "12~"). */
  cells: string[][];
  /** Chords above the measure, at their slot. */
  chords: { slot: number; name: string }[];
}
export interface Grid {
  names: string[];
  /** The staff was written without string names: keep it that way. */
  bare: boolean;
  slots: number; // nominal slots per measure
  measures: Measure[];
  /** A repeat count after the last bar ("x2"), kept per string. */
  tails: string[];
  /** Opening and closing bars as written ("|", "||", "|:", ":|"). */
  open: string;
  close: string;
  /** Palm-mute lines above the staff, kept verbatim. */
  above: string[];
  below: string[];
}

/** Slots per measure for a time signature ("4/4", "6/8") and a resolution. */
export function slotsFor(time: string | undefined, res: Resolution): number {
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})/.exec(time ?? '');
  const num = m ? +m[1] : 4, den = m ? +m[2] : 4;
  const perQuarter = res === 8 ? 2 : res === 16 ? 4 : 3;
  return Math.max(1, Math.round((num * perQuarter * 4) / den));
}

const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** String names, top string first, for open-string pitches low to high (the top string lower case when it repeats the lowest). */
export function namesFor(midi: number[]): string[] {
  const n = midi.map(m => NOTE[((m % 12) + 12) % 12]).reverse();
  if (n.length > 1 && n[0] === n[n.length - 1]) n[0] = n[0].toLowerCase();
  return n;
}

const empty = (strings: number, slots: number): Measure => ({ cells: Array.from({ length: strings }, () => Array(slots).fill('')), chords: [] });

/** A new staff: two empty measures. */
export function newGrid(names: string[], slots: number, measures = 2): Grid {
  return { names, bare: false, slots, measures: Array.from({ length: measures }, () => empty(names.length, slots)), tails: names.map(() => ''), open: '|', close: '|', above: [], below: [] };
}

// A cell in a row of text: optional "(" or "<", a fret or x, then marks.
const CELL = /[(<]?(?:\d{1,2}|[xXoO])[)>]?(?:[hpbrst\/\\]|~+|[)>])*/g;

/**
 * Read a staff (its string lines, palm-mute lines beside it, and the chord
 * line directly above) into a grid. Null when it does not read as a staff.
 */
export function readGrid(lines: string[], chordLine: string | null, slots: number, kinds?: number[]): Grid | null {
  const ks = kinds ?? lines.map(() => 1);
  const strings = lines.filter((_, i) => ks[i] === 1);
  const st = parseStaff(strings);
  if (!st) return null;
  const first = ks.indexOf(1), last = ks.lastIndexOf(1);
  const above = lines.slice(0, first), below = lines.slice(last + 1);
  const rows = st.rows;
  // Measure edges: bars every string shares, plus the body's start and end.
  const head = st.head;
  const opened = rows.every(r => r.marks.some(m => m.k === 'bar' && m.col === r.start));
  const firstBeat = opened ? Math.max(...rows.map(r => { const b = r.marks.find(m => m.k === 'bar' && m.col === r.start)!; return b.k === 'bar' ? b.col + b.len : r.start })) : head;
  const ends = rows.map(r => { const b = r.marks.find(m => m.k === 'bar' && m.col + m.len === r.end); return b ? b.col : r.end });
  // Repeat dots belong to the outer bars. Counting them as rests moves
  // a note on the first beat when a short measure is opened and saved.
  const startCol = firstBeat + (opened && strings.every(l => l[firstBeat] === ':') ? 1 : 0);
  const endCol = Math.max(...ends) - (strings.every((l,i) => l[ends[i]-1] === ':') ? 1 : 0);
  const edges = [startCol - 1, ...st.cuts.filter(c => c >= startCol && c < endCol), endCol];
  const names = st.rows.map(r => r.name);
  const bare = names.every(n => !n);
  const tails = rows.map(r => r.tail ? r.tail.text.replace('×', 'x') : '');
  const measures: Measure[] = [];
  for (let m = 0; m + 1 < edges.length; m++) {
    const a = edges[m] + 1, b = edges[m + 1]; // content columns [a, b)
    const found: { s: number; col: number; text: string }[] = [];
    strings.forEach((l, s) => {
      const body = l.slice(a, b);
      for (const x of body.matchAll(CELL)) found.push({ s, col: a + x.index!, text: x[0] });
    });
    const cols = [...new Set(found.map(f => f.col))].sort((p, q) => p - q);
    const n = Math.max(slots, cols.length);
    // Spread by position, keeping order; never two columns in one slot.
    const at = new Map<number, number>();
    let prev = -1;
    cols.forEach((c, i) => {
      let s = Math.round(((c - a) / Math.max(1, b - a)) * slots);
      s = Math.max(s, prev + 1);
      s = Math.min(s, n - (cols.length - i)); // leave room for the rest
      at.set(c, s); prev = s;
    });
    const me = empty(rows.length, n);
    for (const f of found) me.cells[f.s][at.get(f.col)!] = f.text;
    if (chordLine) {
      const from = m ? a - 1 : 0;
      for (const x of chordLine.slice(from, b).matchAll(/\S+/g)) {
        const col = from + x.index!;
        if (x[0] === '|' || /^[|:]+$/.test(x[0])) continue;
        let s = Math.round(((Math.max(a, col) - a) / Math.max(1, b - a)) * slots);
        // Over a note: its slot.
        const near = [...cols].sort((p, q) => Math.abs(p - col) - Math.abs(q - col)).find(c => Math.abs(c - col) <= 2);
        if (near !== undefined) s = at.get(near)!;
        me.chords.push({ slot: Math.min(n - 1, s), name: x[0] });
      }
    }
    measures.push(me);
  }
  if (!measures.length) return null;
  const r0 = strings[0], b0 = rows[0];
  const open = /^\|+:?/.exec(r0.slice(b0.start))?.[0] ?? '|';
  const close = /:?\|+$/.exec(r0.slice(0, b0.end))?.[0] ?? '|';
  return { names: bare ? staffNames(strings).map(() => '') : names, bare, slots, measures, tails, open, close, above, below };
}

/** Slot widths: every column as wide as its widest cell on any string. */
function widths(me: Measure): number[] {
  return me.cells[0].map((_, s) => Math.max(1, ...me.cells.map(r => r[s].length)));
}

/** The grid as text: the chord line (when there are chords), palm-mute lines, then the strings. */
export function writeGrid(g: Grid): string[] {
  const nameW = g.bare ? 0 : Math.max(...g.names.map(n => n.length));
  const pre = g.names.map(n => (g.bare ? '' : n.padEnd(nameW)) + g.open);
  const rows = pre.slice();
  let chord = ' '.repeat(pre[0].length);
  const place = (col: number, name: string) => {
    const used = chord.trimEnd().length;
    chord = chord.padEnd(Math.max(col, used ? used + 1 : 0)) + name;
  };
  for (const me of g.measures) {
    const w = widths(me), start = rows[0].length;
    const colOf: number[] = [];
    let x = start;
    for (const ww of w) { colOf.push(x + 1); x += ww + 1 }
    for (const [s, r] of me.cells.entries()) {
      let t = '';
      r.forEach((c, i) => { t += '-' + c.padEnd(w[i], '-') });
      rows[s] += t + '-' + (me === g.measures[g.measures.length - 1] ? g.close : '|');
    }
    for (const c of [...me.chords].sort((p, q) => p.slot - q.slot)) place(colOf[Math.min(c.slot, colOf.length - 1)], c.name);
  }
  const out = rows.map((r, i) => (g.tails[i] ? r + ' ' + g.tails[i] : r));
  return [...(chord.trim() ? [chord.trimEnd()] : []), ...g.above, ...out, ...g.below];
}

// ---------- operations (each returns a new grid) ----------
const clone = (g: Grid): Grid => JSON.parse(JSON.stringify(g));

/** Put text in a cell; the measure grows when the slot is past its end. */
export function setCell(g: Grid, m: number, s: number, slot: number, text: string): Grid {
  const n = clone(g), me = n.measures[m];
  while (me.cells[0].length <= slot) me.cells.forEach(r => r.push(''));
  me.cells[s][slot] = text.trim();
  return n;
}
export const clearCell = (g: Grid, m: number, s: number, slot: number) => setCell(g, m, s, slot, '');

/** An empty measure after m (or at the end). */
export function addMeasure(g: Grid, after = g.measures.length - 1): Grid {
  const n = clone(g);
  n.measures.splice(after + 1, 0, empty(n.names.length, n.slots));
  return n;
}
/** Remove measure m; the last one stays (emptied). */
export function removeMeasure(g: Grid, m: number): Grid {
  const n = clone(g);
  if (n.measures.length > 1) n.measures.splice(m, 1);
  else n.measures[0] = empty(n.names.length, n.slots);
  return n;
}
/** A copy of measure m right after it (chords included). */
export function copyMeasure(g: Grid, m: number): Grid {
  const n = clone(g);
  n.measures.splice(m + 1, 0, JSON.parse(JSON.stringify(n.measures[m])));
  return n;
}
/**
 * Move a note one slot left or right. It stays in its measure: past the end
 * the measure grows (and says it is over), at the start nothing moves. A
 * note already in the target slot swaps places.
 */
export function shiftCell(g: Grid, m: number, s: number, slot: number, dir: -1 | 1): { grid: Grid; slot: number } {
  const to = slot + dir;
  if (to < 0) return { grid: g, slot };
  const n = clone(g), me = n.measures[m];
  while (me.cells[0].length <= to) me.cells.forEach(r => r.push(''));
  const row = me.cells[s];
  [row[slot], row[to]] = [row[to], row[slot]];
  // A grown measure shrinks back when its extra slots are empty again.
  while (me.cells[0].length > n.slots && me.cells.every(r => !r[r.length - 1]) && to < me.cells[0].length - 1) me.cells.forEach(r => r.pop());
  return { grid: n, slot: to };
}
/** Set the chords of a measure from typed names, spread evenly over it. */
export function setChords(g: Grid, m: number, text: string): Grid {
  const n = clone(g), me = n.measures[m], names = text.split(/\s+/).filter(Boolean);
  const len = me.cells[0].length;
  const kept = me.chords.map(c => c.name).join(' ') === names.join(' ');
  if (!kept) me.chords = names.map((name, i) => ({ name, slot: Math.min(len - 1, Math.round((i * n.slots) / names.length)) }));
  return n;
}

/** How full a measure is: "vol", "n over", or "". */
export function fullness(g: Grid, m: number): { over: number; full: boolean } {
  const me = g.measures[m], used = me.cells[0].map((_, s) => me.cells.some(r => r[s]));
  let last = used.lastIndexOf(true) + 1;
  if (last < 0) last = 0;
  return { over: Math.max(0, last - g.slots), full: used.slice(0, g.slots).every(Boolean) };
}

/** Typed input on a cell: digits build a fret (up to 24), x mutes, h/p/b/s/~ (and / \ r) add a mark. */
export function typeInto(cell: string, key: string, fresh: boolean): string {
  if (/^\d$/.test(key)) {
    if (!fresh && /^\d$/.test(cell) && +(cell + key) <= 24) return cell + key;
    return key;
  }
  if (key === 'x' || key === 'X') return 'x';
  if (/^[hpbsr~\/\\]$/.test(key) && /\d/.test(cell)) return cell + key;
  return cell;
}

/** Names for a staff without its own: the standard ones for the string count. */
export const defaultNames = (n: number) => staffNames(Array(n).fill('|---'));
export { tabPrefix };
