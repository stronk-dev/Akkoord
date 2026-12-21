// Tab staves as a drawing. Pure, no DOM: the one tab model for the sheet, the
// stage, print and the tab editor.
//
// A staff is a run of consecutive tab lines (parse.ts tabRows) split into
// systems where the string names repeat. Every character keeps its column, so
// a chord line directly above lines up with the notes, and a drawing in `ch`
// units keeps the timing of the text (equal characters, equal widths). A
// block that does not read cleanly is shown as the text it is (null).

import { tabPrefix, tabRows, type Line } from './parse.ts';

export type Mark =
  | { k: 'fret'; col: number; len: number; text: string; fret: number }
  | { k: 'mute'; col: number }
  | { k: 'bar'; col: number; len: number }
  | { k: 'rep'; col: number }
  | { k: 'slur'; col: number; text: string; from: number; to: number } // h, p, t: from/to are note centres
  | { k: 'bend'; col: number }
  | { k: 'rel'; col: number }
  | { k: 'slide'; col: number; up: boolean; from: number; to: number } // from/to: columns of the gap
  | { k: 'vib'; col: number; len: number }
  | { k: 'glyph'; col: number; text: string };

export interface StaffRow {
  text: string;
  name: string;
  /** Columns of the body: from the first bar or dash to the last one. */
  start: number;
  end: number;
  marks: Mark[];
  /** A repeat count after the last bar ("x2"), at its column. */
  tail?: { col: number; text: string };
  /** A palm-mute line beside the staff ("PM----"). */
  annot?: boolean;
}

export interface Staff {
  rows: StaffRow[];
  width: number;
  /** Columns before the body (the string names): repeated on every wrapped line. */
  head: number;
  /** Bar columns shared by every string: where a long staff may wrap. */
  cuts: number[];
  /**
   * Columns where every string has only a dash (and no chord above runs
   * through): where a staff without enough bars may wrap so it keeps a
   * readable size. A piece ends before the column; the next starts at it.
   */
  soft: number[];
}

const FILL = /[-—–= ]/;
const TAIL = /\|\s*([x×]\s?\d{1,2}|\d{1,2}\s?x)\s*$/i;

/** Standard names, top string first, for staves written without them. */
const DEFAULT_NAMES: Record<number, string[]> = { 4: ['G', 'D', 'A', 'E'], 5: ['G', 'D', 'A', 'E', 'B'], 6: ['e', 'B', 'G', 'D', 'A', 'E'], 7: ['e', 'B', 'G', 'D', 'A', 'E', 'B'] };
/** String names of one system, with the standard ones for nameless lines. */
export function staffNames(lines: string[]): string[] {
  const own = lines.map(l => tabPrefix(l).name);
  if (own.every(Boolean)) return own;
  const std = DEFAULT_NAMES[lines.length] ?? DEFAULT_NAMES[6];
  return own.map((n, i) => n || std[i % std.length]);
}

/** Split a run of staff lines into systems (two staves without a blank line between). */
export function splitSystems(lines: string[]): string[][] {
  const names = lines.map(l => tabPrefix(l).name);
  if (names.every(Boolean)) {
    for (let p = 3; p < names.length; p++)
      if (names.length % p === 0 && names.every((n, i) => n === names[i % p])) {
        const out: string[][] = [];
        for (let i = 0; i < lines.length; i += p) out.push(lines.slice(i, i + p));
        return out;
      }
    return [lines];
  }
  for (const p of [6, 4])
    if (lines.length > p && lines.length % p === 0) {
      const out: string[][] = [];
      for (let i = 0; i < lines.length; i += p) out.push(lines.slice(i, i + p));
      return out;
    }
  return [lines];
}

/** One staff line -> its marks, or null when a character is not tab notation. */
function readRow(text: string): StaffRow | null {
  const { name, body } = tabPrefix(text);
  let line = text, tail: StaffRow['tail'];
  const t = TAIL.exec(line);
  if (t) {
    const at = t.index + t[0].indexOf(t[1]);
    tail = { col: at, text: t[1].replace(/\s/g, '').replace(/x/i, '×') };
    line = line.slice(0, t.index + 1);
  }
  const marks: Mark[] = [];
  let start = -1, end = body;
  for (let c = body; c < line.length; c++) {
    const ch = line[c];
    if (ch === ' ' && start < 0) continue;
    if (start < 0) start = c;
    if (FILL.test(ch)) { if (ch !== ' ') end = c + 1; continue }
    end = c + 1;
    if (/\d/.test(ch)) {
      let e = c;
      while (e < line.length && /\d/.test(line[e])) e++;
      let s = line.slice(c, e), at = c;
      while (s) { // "1012": two frets written without a gap
        const n = s.length > 1 && +s.slice(0, 2) <= 24 ? 2 : 1;
        marks.push({ k: 'fret', col: at, len: n, text: s.slice(0, n), fret: +s.slice(0, n) });
        at += n; s = s.slice(n);
      }
      end = e; c = e - 1; continue;
    }
    if (ch === '|') {
      let e = c;
      while (line[e] === '|') e++;
      marks.push({ k: 'bar', col: c, len: e - c });
      end = e; c = e - 1; continue;
    }
    if (ch === '~') {
      let e = c;
      while (line[e] === '~') e++;
      marks.push({ k: 'vib', col: c, len: e - c });
      end = e; c = e - 1; continue;
    }
    if (ch === ':') marks.push({ k: 'rep', col: c });
    else if (ch === 'x' || ch === 'X') marks.push({ k: 'mute', col: c });
    else if (ch === 'h' || ch === 'p' || ch === 't') marks.push({ k: 'slur', col: c, text: ch, from: c, to: c + 1 });
    else if (ch === 'b') marks.push({ k: 'bend', col: c });
    else if (ch === 'r') marks.push({ k: 'rel', col: c });
    else if (ch === '/' || ch === '\\' || ch === 's') marks.push({ k: 'slide', col: c, up: ch !== '\\', from: c, to: c + 1 });
    else if ('()<>.*^oO+'.includes(ch)) marks.push({ k: 'glyph', col: c, text: ch });
    else return null;
  }
  if (start < 0) return null;
  // Slurs and slides join the notes on either side.
  const frets = marks.filter((m): m is Extract<Mark, { k: 'fret' }> => m.k === 'fret');
  for (const m of marks) {
    if (m.k !== 'slur' && m.k !== 'slide') continue;
    const a = [...frets].reverse().find(f => f.col + f.len <= m.col && m.col - (f.col + f.len) <= 2);
    const b = frets.find(f => f.col > m.col && f.col - m.col <= 3);
    if (m.k === 'slur') { m.from = a ? a.col + a.len / 2 : m.col; m.to = b ? b.col + b.len / 2 : m.col + 1 }
    else {
      m.from = a ? a.col + a.len : m.col; m.to = b ? b.col : m.col + 1;
      if (line[m.col] === 's' && a && b) m.up = b.fret >= a.fret;
    }
  }
  return { text, name, start, end, marks, ...(tail ? { tail } : {}) };
}

/** A palm-mute line: its labels and dashed extents as glyph and vib-free marks. */
function readAnnot(text: string): StaffRow {
  const marks: Mark[] = [];
  const re = /(P\.?\s?M\.?|let ring)([-.\s|]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    marks.push({ k: 'glyph', col: m.index, text: m[1] });
    const run = /^[-.\s|]*?([-.|][-.\s|]*[-.|])?\s*$/.exec(m[2]);
    if (run?.[1]) marks.push({ k: 'vib', col: m.index + m[1].length + m[2].indexOf(run[1]), len: run[1].length });
  }
  const start = /^\s*/.exec(text)![0].length;
  return { text, name: '', start, end: text.length, marks, annot: true };
}

/** One system of staff lines (with palm-mute lines beside it), or null to show the text as it is. */
export function parseStaff(lines: string[], kinds: number[] = lines.map(() => 1)): Staff | null {
  const rows: StaffRow[] = [];
  for (const [i, l] of lines.entries()) {
    const r = kinds[i] === 2 ? readAnnot(l) : readRow(l);
    if (!r) return null;
    rows.push(r);
  }
  const strings = rows.filter(r => !r.annot);
  if (strings.length < 2 || strings.length > 8) return null;
  const head = Math.min(...strings.map(r => r.start));
  const width = Math.max(...lines.map(l => l.length));
  // Bars every string has: a long staff wraps there.
  const barsOf = (r: StaffRow) => new Set(r.marks.flatMap(m => (m.k === 'bar' ? [m.col + m.len - 1] : [])));
  const sets = strings.map(barsOf);
  const cuts = [...sets[0]].filter(c => c > head && sets.every(s => s.has(c))).sort((a, b) => a - b);
  // The closing bar is no place to wrap.
  const last = Math.max(...strings.map(r => r.end));
  // Rest columns: every string a dash, a palm-mute line blank or dashed there.
  // Never within the last bar's reach of the end, so a repeat count stays with the last piece.
  const soft: number[] = [];
  const lo = Math.max(...strings.map(r => r.start)) + 2;
  for (let c = lo; c < last - 4; c++)
    if (rows.every(r => r.annot ? /^[-. ]?$/.test(r.text[c] ?? '') : /[-\u2014\u2013=]/.test(r.text[c] ?? ' ') && c < r.end)) soft.push(c);
  return { rows, width, head, cuts: cuts.filter(c => c < last - 1), soft };
}

/** Move complete measures onto a shared ruler. Keep the written row
 * (including its original fret columns) intact for accessibility and edits. */
export function alignStaff(staff: Staff, from: number[], grid: number[]): Staff {
  const move = (at: number) => {
    let i = from.length - 1;
    while (i > 0 && at < from[i]) i--;
    return at + grid[i] - from[i];
  };
  return {...staff, head: grid[0], width: move(staff.width), cuts: grid.slice(1,-1), soft: [],
    rows: staff.rows.map(row => ({...row, start: move(row.start), end: move(row.end),
      tail: row.tail && {...row.tail, col: move(row.tail.col)},
      marks: row.marks.map(m => 'from' in m ? {...m, col: move(m.col), from: move(m.from), to: move(m.to)}
        : {...m, col: move(m.col)})
    }))};
}

export interface StaffGroup {
  /** Index range [from, to) of the section's lines, the chord line above included. */
  from: number;
  to: number;
  /** Index of a chord line directly above the staff. */
  chord?: number;
  staff: Staff | null;
}

/** Staves among a section's lines: each system once, with a chord line directly above it. */
export function staffGroups(lines: Line[]): StaffGroup[] {
  const out: StaffGroup[] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i].kind !== 'tab') { i++; continue }
    let j = i;
    while (j < lines.length && lines[j].kind === 'tab') j++;
    const texts = lines.slice(i, j).map(l => (l as { text: string }).text);
    const kinds = tabRows(texts).map(k => k || 1);
    // Systems of staff lines; a palm-mute line goes with the staff below it (or above, at the end).
    const staffIdx = texts.flatMap((_, k) => (kinds[k] === 1 ? [k] : []));
    const systems = splitSystems(staffIdx.map(k => texts[k]));
    const ends: number[] = [];
    let n = 0;
    for (const sys of systems) { n += sys.length; ends.push(staffIdx[n - 1] + 1) }
    for (const [si, end] of ends.entries()) {
      const a = si ? ends[si - 1] : 0, b = si === ends.length - 1 ? texts.length : end;
      const chord = !si && i > 0 && lines[i - 1].kind === 'chords' ? i - 1 : undefined;
      const staff = parseStaff(texts.slice(a, b), kinds.slice(a, b));
      // A chord name above is never cut in two.
      if (staff && chord !== undefined) {
        const over = (lines[chord] as { chords: string }).chords;
        staff.soft = staff.soft.filter(c => !(/\S/.test(over[c - 1] ?? ' ') && /\S/.test(over[c] ?? ' ')));
      }
      out.push({ from: chord ?? i + a, to: i + b, ...(chord !== undefined ? { chord } : {}), staff });
    }
    i = j;
  }
  return out;
}

/** The least size a staff piece may shrink to before it wraps at a rest column: frets at 85% of the page's text. */
export const STAFF_READABLE = 0.85;

/**
 * Where a long staff wraps: [start, end) column slices that fit cap columns
 * with the names repeated. At bar lines, as before; only when that would
 * leave a piece shrunk below STAFF_READABLE does it wrap at a rest column
 * (soft) instead. Without one it shrinks, as before.
 */
export function staffSlices(s: Pick<Staff, 'width' | 'cuts' | 'head'> & { soft?: number[] }, cap: number): { start: number; end: number; width: number }[] {
  const out: { start: number; end: number; width: number }[] = [];
  let start = 0;
  for (;;) {
    const lead = start ? s.head : 0, w = (end: number) => end - start + lead;
    if (w(s.width) <= cap) { out.push({ start, end: s.width, width: w(s.width) }); break }
    // A bar piece ends after its bar and the next repeats it.
    const ok = s.cuts.filter(c => c > start && w(c + 1) <= cap);
    const c = ok.length ? ok[ok.length - 1] : s.cuts.find(c => c > start);
    let piece = c === undefined ? { end: s.width, next: -1 } : { end: c + 1, next: c };
    if (w(piece.end) * STAFF_READABLE > cap) {
      // Too small to read: a rest piece ends before its column, the widest that fits, else the narrowest that still reads.
      const rest = (s.soft ?? []).filter(r => r > start + 2);
      const fits = rest.filter(r => w(r) <= cap), reads = rest.filter(r => w(r) * STAFF_READABLE <= cap);
      // Leave a dash after the last note of a piece when that costs at most a few columns.
      const calm = fits.filter(r => rest.includes(r - 1) && r >= fits[fits.length - 1] - 4);
      const r = calm.length ? calm[calm.length - 1] : fits.length ? fits[fits.length - 1] : reads[0];
      if (r !== undefined) piece = { end: r, next: r };
    }
    out.push({ start, end: piece.end, width: w(piece.end) });
    if (piece.next < 0) break;
    start = piece.next;
  }
  return out;
}

// ---------- drawing ----------

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const n2 = (x: number) => +x.toFixed(2);
const at = (col: number, len = 1) => `left:${n2(col)}ch;width:${n2(len)}ch`;
const svg = (cls: string, col: number, len: number, view: string, body: string, extra = '') =>
  `<svg class="ak-sv ${cls}" style="${at(col, len)}${extra}" viewBox="${view}" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`;

/**
 * One row of a staff as HTML, for the columns [start, end) (a wrapped piece
 * starts at a bar and repeats the names). Positions are in `ch`, so it scales
 * with the sheet's font and matches the chord line's columns. The original
 * line stays in the row as its text alternative.
 */
export function staffRowHtml(st: Staff, r: number, start = 0, end = st.width, sourceRow?: number): string {
  const row = st.rows[r], strings = st.rows.filter(x => !x.annot);
  const si = strings.indexOf(row), first = si === 0, last = si === strings.length - 1;
  const lead = start ? st.head : 0, x = (c: number) => c - start + lead;
  const inside = (c: number) => c >= start && c < end;
  let h = '';
  if (row.name && (start === 0 || lead)) h += `<span class="ak-sn" style="${at(0, Math.max(1, st.head))}"><span>${esc(row.name)}</span></span>`;
  if (row.annot) {
    for (const m of row.marks) {
      if (m.k === 'glyph' && inside(m.col)) h += `<span class="ak-sa" style="${at(x(m.col), m.text.length)}"><span>${esc(m.text)}</span></span>`;
      if (m.k === 'vib') {
        const a = Math.max(m.col, start), b = Math.min(m.col + m.len, end);
        if (b > a) h += `<span class="ak-sm" style="${at(x(a) + 0.2, b - a - 0.4)}"></span>`;
      }
    }
    return `<span class="ak-sr">${esc(row.text)}</span><span class="ak-sd" aria-hidden="true">${h}</span>`;
  }
  // The string, broken where a note or a sign sits on it.
  const holes: [number, number][] = [];
  for (const m of row.marks) {
    if (m.k === 'fret') holes.push([m.col + 0.05, m.col + m.len - 0.05]);
    else if (m.k === 'mute' || m.k === 'glyph' || m.k === 'slur' || m.k === 'rep') holes.push([m.col + 0.1, m.col + 0.9]);
    else if (m.k === 'vib') holes.push([m.col, m.col + m.len]);
  }
  holes.sort((a, b) => a[0] - b[0]);
  const barStart = row.marks.find(m => m.k === 'bar' && m.col === row.start);
  const barEnd = row.marks.find(m => m.k === 'bar' && m.col + m.len === row.end);
  // A piece cut at a rest column (no bar there) opens with a system line and runs on to its end.
  const barAt = (c: number) => row.marks.some(m => m.k === 'bar' && m.col <= c && c < m.col + m.len);
  const restStart = start > row.start && !barAt(start), restEnd = end < row.end && !barAt(end - 1);
  let from = Math.max(start, barStart ? row.start + 0.5 : row.start);
  const to = Math.min(end < row.end && !restEnd ? end - 0.5 : end, barEnd ? row.end - 0.5 : row.end); // a wrapped piece ends at its bar
  if (start > row.start) from = Math.max(from, start + 0.5); // a wrapped piece starts at its bar
  const seg = (a: number, b: number) => { if (b - a > 0.05) h += `<span class="ak-sl" style="${at(x(a), b - a)}"></span>` };
  for (const [a, b] of holes) { if (b <= from) continue; if (a >= to) break; seg(from, Math.min(a, to)); from = Math.max(from, b) }
  seg(from, to);
  const vert = first && last ? 'top:25%;height:50%' : first ? 'top:50%;height:50%' : last ? 'top:0;height:50%' : 'top:0;height:100%';
  if (restStart) h += `<span class="ak-sb" style="left:${n2(x(start) + 0.5)}ch;${vert}"></span>`;
  for (const m of row.marks) {
    if (m.k === 'bar') {
      for (let c = m.col; c < m.col + m.len; c++) {
        if (!inside(c) && !(c === start && start)) continue;
        // Double bars sit close together; the closing one of a staff is heavier.
        const off = m.len > 1 ? (c - m.col - (m.len - 1) / 2) * 0.32 : 0;
        const heavy = m.len > 1 && c === m.col + m.len - 1 && m.col + m.len === row.end;
        h += `<span class="ak-sb${heavy ? ' ak-sbh' : ''}" style="left:${n2(x(m.col + (m.len - 1) / 2) + 0.5 + off)}ch;${vert}"></span>`;
      }
      continue;
    }
    if (!inside(m.col)) continue;
    switch (m.k) {
      case 'fret': h += `<span class="ak-sf"${sourceRow === undefined ? '' : ` data-fret-row="${sourceRow}" data-col="${m.col}"`} style="${at(x(m.col), m.len)}">${esc(m.text)}</span>`; break;
      case 'mute': h += svg('ak-sx', x(m.col), 1, '0 0 10 12', '<path d="M3 4L7 8M7 4L3 8"/>'); break;
      case 'rep': h += `<span class="ak-sp" style="${at(x(m.col))}"></span>`; break;
      case 'glyph': h += `<span class="ak-sg2" style="${at(x(m.col))}">${esc(m.text)}</span>`; break;
      case 'slur': {
        const a = Math.max(m.from, start), b = Math.min(m.to, end);
        h += svg('ak-sc', x(a), Math.max(0.6, b - a), '0 0 100 100', '<path d="M2 95Q50 -25 98 95"/>', ';top:2%;height:30%');
        h += `<span class="ak-sk" style="${at(x(m.col))}"><span>${m.text}</span></span>`;
        break;
      }
      case 'bend': h += svg('ak-sc', x(m.col), 1.1, '0 0 10 12', '<path d="M1 7C5 7 7 5.5 7 1.5"/><path d="M5 3.2L7 .8L9 3.2"/>', ';top:0;height:100%'); break;
      case 'rel': h += svg('ak-sc', x(m.col), 1.1, '0 0 10 12', '<path d="M1 1.5C5 1.5 7 3 7 7"/><path d="M5 5.2L7 7.6L9 5.2"/>', ';top:0;height:100%'); break;
      case 'slide': {
        const a = Math.max(m.from, start) + 0.1, b = Math.min(m.to, end) - 0.1;
        h += svg('ak-sc', x(a), Math.max(0.5, b - a), '0 0 10 10', m.up ? '<path d="M0 8L10 2"/>' : '<path d="M0 2L10 8"/>', ';top:20%;height:60%');
        break;
      }
      case 'vib': {
        const waves = Array.from({ length: m.len * 2 }, (_, i) => `Q${i * 5 + 2.5} ${i % 2 ? 9 : 1} ${i * 5 + 5} 5`).join('');
        h += svg('ak-sc', x(m.col), m.len, `0 0 ${m.len * 10} 10`, `<path d="M0 5${waves}"/>`, ';top:35%;height:30%');
        break;
      }
    }
  }
  if (row.tail && row.tail.col >= start && end >= st.width) // with the last piece
    h += `<span class="ak-st2" style="${at(x(row.tail.col), row.tail.text.length)}"><span>${esc(row.tail.text)}</span></span>`;
  return `<span class="ak-sr">${esc(row.text)}</span><span class="ak-sd" aria-hidden="true">${h}</span>`;
}

/**
 * The least stroke width for a page drawn at scale s on screen: whole CSS pixels
 * (browsers round a border down to them) that stay at least one screen pixel, so
 * a staff line never fades out.
 */
export const strokeFloor = (s: number) => `${Math.max(1, Math.ceil(1 / Math.max(s, 0.05) - 1e-3))}px`;

/**
 * Styles for drawn staves; shared by the sheet, the stage and print (paper colours: pages are white in every theme).
 * The lines (strings, bars, palm mute) scale with --ak-sw: a staff shrunk to fit a narrow column sets it so they keep the
 * weight of the page's text; signs drawn as SVG stay in proportion with the frets beside them.
 * --ak-px is the least stroke: a page drawn smaller on screen (a CSS scale) sets it (strokeFloor) so a line stays a whole pixel.
 * Positions are in ch of the row: smaller text (names, a repeat count, palm mute) sits in an inner span so it keeps its column.
 */
export const STAFF_CSS = `
.ak-st{position:relative}
.ak-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:pre}
.ak-sd>*{position:absolute;top:0;height:100%;display:block;text-align:center}
.ak-sn{color:var(--st-label,#6b645c);text-align:left!important}.ak-sn>span{font-size:.85em}
.ak-sl{top:50%!important;height:0!important;border-top:max(var(--ak-px,0px),calc(var(--ak-sw,1) * .075em)) solid var(--st-string,#8f877d)}
.ak-sb{width:0!important;border-left:max(var(--ak-px,0px),calc(var(--ak-sw,1) * .09em)) solid var(--st-fret,#141210)}.ak-sbh{border-left-width:max(var(--ak-px,0px),calc(var(--ak-sw,1) * .22em))}
.ak-sf{color:var(--st-fret,#141210);font-weight:600}
#pages .ak-sf[data-fret-row]{cursor:pointer;pointer-events:auto}
.ak-sk>span{position:relative;top:-.05em;font-size:.6em;font-style:italic;color:var(--st-label,#6b645c)}
.ak-sg2{color:var(--st-label,#6b645c)}
.ak-sp::after{content:"";position:absolute;left:50%;top:50%;width:.22em;height:.22em;margin:-.11em;border-radius:50%;background:var(--st-fret,#141210)}
.ak-sv{overflow:visible;fill:none;stroke:var(--st-fret,#141210);stroke-width:.075em;stroke-linecap:round;stroke-linejoin:round}
.ak-sv path{vector-effect:non-scaling-stroke}
.ak-sx{top:0;height:100%}.ak-sx path{stroke-width:.1em}
.ak-st2{font-style:italic;color:var(--st-label,#6b645c);text-align:left!important;white-space:pre}.ak-st2>span{font-size:.8em}
.ak-sa{font-style:italic;color:var(--st-label,#6b645c);text-align:left!important;white-space:pre}.ak-sa>span{font-size:.7em}
.ak-sm{top:55%!important;height:0!important;border-top:max(var(--ak-px,0px),calc(var(--ak-sw,1) * .07em)) dashed var(--st-string,#8f877d)}
`;
