// Where an opmerking sits on a song (G25 B4, DESIGN §4f). An opmerking is a
// message with an optional anchor: a range of words or a point in the source
// (text), bars of a tab staff (bars), a stretch of a take (take) or of the
// reference (ref), or a whole section (section). The mark on the sheet is
// derived from the anchor and the current text on every render; the text is
// never edited to place it (AGENTS rule 3).
//
// Text, bars and section anchors name the revision they were made on.
// reanchor moves them to a newer revision through a line diff (a chord line
// counts by its lyric, so a transpose keeps the place) and then a column diff
// inside the line. A section is its header row: a rename in place keeps it
// (its stable reference, derived and never written into the text). Whenever
// the place is not certain the answer is null (Plek kwijt), never a guess.
// Anchors carry rows and columns only, never line text (a line can hold
// lyrics). Columns count Unicode code points of the raw source line. Times
// are seconds in the source, as messages.at on a recording.
//
// Pure. internal/remark/anchor.go is its Go twin; both run the golden cases
// in testdata/remarkanchor.

import { headerLine, headerName, lineKinds, metaEnd } from './parse.ts';

export interface TextAnchor { kind: 'text'; rev: number; row: number; col: number; row2: number; col2: number }
export interface BarsAnchor { kind: 'bars'; rev: number; row: number; bar: number; bar2: number }
export interface TakeAnchor { kind: 'take'; rec: number; at?: number; end?: number }
export interface RefAnchor { kind: 'ref'; link: string; at: number; end?: number }
/** A section: its header row in revision rev; a section thread from before has only its name. */
export interface SectionAnchor { kind: 'section'; rev?: number; row?: number; name?: string }
export type RemarkAnchor = TextAnchor | BarsAnchor | TakeAnchor | RefAnchor | SectionAnchor;

/** The pen mark's shape (DESIGN §4f): one word or chord, several words, a point, bars, a section, a time mapped onto lines. */
export type Shape = 'ring' | 'wavy' | 'caret' | 'bracket' | 'section' | 'dotted';
/** Columns [from, to) on one source row. */
export interface Span { row: number; from: number; to: number }
export interface Place { shape: Shape; spans: Span[] }
/** A sung line's time in a source, from an alignment: [at, end) in seconds. */
export interface LineTime { row: number; at: number; end: number }

/** Line kinds as the anchor needs them. */
export type Kind = 'blank' | 'meta' | 'header' | 'note' | 'tab' | 'chord' | 'text';

const norm = (src: string) => src.replace(/\r\n?/g, '\n');
const cps = (s: string) => Array.from(s);
const isSpace = (c: string | undefined) => c === ' ' || c === '\t';

/** The kind of every source row. */
export function kindsOf(src: string): Kind[] {
  src = norm(src);
  const first = metaEnd(src.split('\n'));
  return lineKinds(src).map((k, i): Kind => {
    if (k.kind === 'blank') return 'blank';
    if (i < first) return 'meta';
    if (k.kind === 'header' || k.kind === 'note' || k.kind === 'tab' || k.kind === 'chord') return k.kind;
    return 'text';
  });
}

/** A row's key for the line diff: a chord line is known by the lyric under it. */
function keysOf(lines: string[], kinds: Kind[]): string[] {
  return lines.map((l, i) => kinds[i] !== 'chord' ? l : '\u0000chords' + (kinds[i + 1] === 'text' ? '|' + lines[i + 1] : ''));
}

/**
 * For every item of a, the index of the same item in b by a longest common
 * subsequence (common head and tail first), or -1. The Go twin breaks ties
 * the same way.
 */
export function seqMap<T>(a: T[], b: T[]): Int32Array {
  const out = new Int32Array(a.length).fill(-1);
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) { out[lo] = lo; lo++ }
  let ea = a.length, eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb--; out[ea] = eb }
  const n = ea - lo, m = eb - lo;
  if (!n || !m || n * m > 4_000_000) return out; // a huge rewrite: the middle stays unmatched
  const w = m + 1, L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i * w + j] = a[lo + i] === b[lo + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[lo + i] === b[lo + j]) { out[lo + i] = lo + j; i++; j++ }
    else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
    else j++;
  }
  return out;
}

const count = (xs: string[], x: string) => xs.reduce((n, y) => n + (y === x ? 1 : 0), 0);

/**
 * Where old row r is in the new text, or null. An unchanged line is found by
 * the line diff; when it occurs a different number of times than before (a
 * repeat added or removed), both neighbours must have come along. A changed
 * line is found only in a changed run of the same length on both sides
 * (lines edited in place).
 */
function mapRow(KA: string[], KB: string[], map: Int32Array, r: number): number | null {
  const m = map[r];
  if (m >= 0) {
    if (count(KA, KA[r]) !== count(KB, KA[r])) {
      const prev = r === 0 ? m === 0 : map[r - 1] === m - 1;
      const next = r === KA.length - 1 ? m === KB.length - 1 : map[r + 1] === m + 1;
      if (!prev || !next) return null;
    }
    return m;
  }
  let lo = r - 1, hi = r + 1;
  while (lo >= 0 && map[lo] < 0) lo--;
  while (hi < KA.length && map[hi] < 0) hi++;
  const ns = lo >= 0 ? map[lo] + 1 : 0, ne = hi < KA.length ? map[hi] : KB.length;
  return hi - lo - 1 === ne - ns ? ns + (r - lo - 1) : null;
}

/** Whitespace-separated tokens of a line with their code point columns [from, to). */
function tokens(l: string[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let i = 0; i < l.length;) {
    if (isSpace(l[i])) { i++; continue }
    let j = i;
    while (j < l.length && !isSpace(l[j])) j++;
    out.push({ from: i, to: j }); i = j;
  }
  return out;
}

/** How columns of an old line land on its new version; null: not certain. */
interface Cols {
  point(c: number): number | null;
  range(c: number, c2: number): [number, number] | null;
  start(c: number): number | null;
  end(c2: number): number | null;
}

function colsOf(oldLine: string, newLine: string, chords: boolean): Cols {
  if (oldLine === newLine) {
    const id = (c: number) => c;
    return { point: id, start: id, end: id, range: (c, c2) => [c, c2] };
  }
  const a = cps(oldLine), b = cps(newLine);
  // Chord lines with as many chords: chord k stays chord k (a transpose, a changed chord).
  const ta = chords ? tokens(a) : [], tb = chords ? tokens(b) : [];
  const tok = chords && ta.length > 0 && ta.length === tb.length;
  const tokStart = (c: number) => { const k = tok ? ta.findIndex(t => t.from === c) : -1; return k >= 0 ? tb[k].from : null };
  const tokEnd = (c: number) => { const k = tok ? ta.findIndex(t => t.to === c) : -1; return k >= 0 ? tb[k].to : null };
  // Otherwise a character diff, and only between lines that are alike (half the characters kept).
  const pos = seqMap(a, b);
  let kept = 0;
  for (const p of pos) if (p >= 0) kept++;
  const alike = kept * 2 >= Math.max(a.length, b.length);
  const cStart = (c: number): number | null => {
    if (!alike) return null;
    if (c < a.length) return pos[c] >= 0 ? pos[c] : null;
    if (!a.length) return 0;
    return pos[a.length - 1] >= 0 ? pos[a.length - 1] + 1 : null;
  };
  const cEnd = (c2: number): number | null => {
    if (!alike) return null;
    if (c2 > 0) return pos[c2 - 1] >= 0 ? pos[c2 - 1] + 1 : null;
    if (!a.length) return 0;
    return pos[0] >= 0 ? pos[0] : null;
  };
  return {
    point: c => tokStart(c) ?? cStart(c),
    start: c => tokStart(c) ?? cStart(c),
    end: c2 => tokEnd(c2) ?? cEnd(c2),
    range: (c, c2) => {
      const s = tokStart(c), e = tokEnd(c2);
      if (s !== null && e !== null) return [s, e];
      if (!alike) return null;
      for (let k = c; k < c2; k++) if (pos[k] < 0 || pos[k] !== pos[c] + (k - c)) return null;
      return [pos[c], pos[c2 - 1] + 1];
    },
  };
}

/** Bars of a staff line: the columns between its bar lines (empty ones skipped); no bar line: one bar. */
export function barsOf(line: string): { from: number; to: number }[] {
  const l = cps(line), out: { from: number; to: number }[] = [];
  const pipes: number[] = [];
  l.forEach((c, i) => { if (c === '|') pipes.push(i) });
  if (!pipes.length) {
    const t = tokens(l);
    return t.length ? [{ from: t[0].from, to: t[t.length - 1].to }] : [];
  }
  for (let k = 0; k < pipes.length; k++) {
    const from = pipes[k] + 1, to = k + 1 < pipes.length ? pipes[k + 1] : l.length;
    if (l.slice(from, to).some(c => !isSpace(c))) out.push({ from, to });
  }
  return out;
}

const lenOf = (s: string) => cps(s).length;
const isInt = (n: unknown): n is number => Number.isInteger(n);

function validText(lines: string[], a: TextAnchor): boolean {
  const ok = (r: number, c: number) => isInt(r) && isInt(c) && r >= 0 && r < lines.length && c >= 0 && c <= lenOf(lines[r]);
  return ok(a.row, a.col) && ok(a.row2, a.col2) && (a.row < a.row2 || (a.row === a.row2 && a.col <= a.col2));
}
function validBars(lines: string[], kinds: Kind[], a: BarsAnchor): boolean {
  if (!isInt(a.row) || a.row < 0 || a.row >= lines.length || kinds[a.row] !== 'tab') return false;
  return isInt(a.bar) && isInt(a.bar2) && a.bar >= 1 && a.bar2 >= a.bar && a.bar2 <= barsOf(lines[a.row]).length;
}
const validHead = (kinds: Kind[], row: number | undefined): row is number => isInt(row) && row >= 0 && row < kinds.length && kinds[row] === 'header';

/**
 * The anchor moved from the text it was made on to a newer text, or null
 * when its place there is not certain (Plek kwijt). Text, bars and section
 * anchors with a row depend on the text; others come back unchanged. rev is
 * the caller's to set.
 */
export function reanchor<A extends RemarkAnchor>(oldSrc: string, newSrc: string, a: A): A | null {
  if (a.kind !== 'text' && a.kind !== 'bars' && !(a.kind === 'section' && a.row !== undefined)) return a;
  oldSrc = norm(oldSrc); newSrc = norm(newSrc);
  const A = oldSrc.split('\n'), B = newSrc.split('\n');
  const kA = kindsOf(oldSrc), kB = kindsOf(newSrc);
  if (a.kind === 'bars' ? !validBars(A, kA, a) : a.kind === 'section' ? !validHead(kA, a.row) : !validText(A, a)) return null;
  if (oldSrc === newSrc) return a;
  const KA = keysOf(A, kA), KB = keysOf(B, kB), map = seqMap(KA, KB);
  if (a.kind === 'section') {
    // A header renamed in place is the same section.
    const r = mapRow(KA, KB, map, a.row!);
    return r === null || kB[r] !== 'header' ? null : { ...a, row: r };
  }
  if (a.kind === 'bars') {
    const r = mapRow(KA, KB, map, a.row);
    if (r === null || kB[r] !== 'tab' || barsOf(B[r]).length !== barsOf(A[a.row]).length) return null;
    return { ...a, row: r };
  }
  const r1 = mapRow(KA, KB, map, a.row), r2 = a.row2 === a.row ? r1 : mapRow(KA, KB, map, a.row2);
  if (r1 === null || r2 === null || r2 < r1) return null;
  const cols = (o: number, n: number) => colsOf(A[o], B[n], kA[o] === 'chord' && kB[n] === 'chord');
  const c1 = cols(a.row, r1);
  if (a.row === a.row2) {
    if (a.col === a.col2) {
      const p = c1.point(a.col);
      return p === null ? null : { ...a, row: r1, row2: r1, col: p, col2: p };
    }
    const rg = c1.range(a.col, a.col2);
    return rg ? { ...a, row: r1, row2: r1, col: rg[0], col2: rg[1] } : null;
  }
  const s = c1.start(a.col), e = cols(a.row2, r2).end(a.col2);
  if (s === null || e === null || (r1 === r2 && e < s)) return null;
  return { ...a, row: r1, col: s, row2: r2, col2: e };
}

/** The non-space part of [from, to) on a line, or null when it is all space. */
function trimmed(l: string[], from: number, to: number): [number, number] | null {
  while (from < to && isSpace(l[from])) from++;
  while (to > from && isSpace(l[to - 1])) to--;
  return to > from ? [from, to] : null;
}

/** A header's section name, without its start times ("[Refrein @1:02]" → Refrein). */
export function sectionName(line: string): string {
  const h = headerLine(line);
  return h ? headerName(h.raw).name : line.trim().replace(/\s*:$/, '');
}

/**
 * A section thread keyed by name only (from before section anchors): the
 * header row of the one section of that name, or null when no section or
 * more than one has it (never a guess).
 */
export function sectionRow(src: string, name: string): number | null {
  src = norm(src);
  const lines = src.split('\n'), kinds = kindsOf(src), want = name.trim().toLowerCase();
  let hit: number | null = null;
  for (let r = 0; r < lines.length; r++) {
    if (kinds[r] !== 'header' || sectionName(lines[r]).toLowerCase() !== want) continue;
    if (hit !== null) return null;
    hit = r;
  }
  return hit;
}

/**
 * Where and how the anchor is drawn on this text, or null when it has no
 * place there (Zonder plek op het blad). A text, bars or section anchor must
 * already be on this text (reanchor first). A take or ref anchor is placed
 * through the sung lines' times of its source (an alignment), and a ref
 * anchor also through the section start times in the headers
 * ("[Refrein @1:02]").
 */
export function placeOf(a: RemarkAnchor, src: string, opts: { lines?: LineTime[] } = {}): Place | null {
  src = norm(src);
  const lines = src.split('\n'), kinds = kindsOf(src), L = lines.map(cps);
  const extent = (r: number) => trimmed(L[r], 0, L[r].length);
  const head = (r: number): Place | null => { const e = extent(r); return e ? { shape: 'section', spans: [{ row: r, from: e[0], to: e[1] }] } : null };
  if (a.kind === 'text') {
    if (!validText(lines, a)) return null;
    if (a.row === a.row2 && a.col === a.col2) return { shape: 'caret', spans: [{ row: a.row, from: a.col, to: a.col }] };
    if (a.row === a.row2 && kinds[a.row] === 'header') return head(a.row);
    const spans: Span[] = [];
    for (let r = a.row; r <= a.row2; r++) {
      const k = kinds[r], edge = r === a.row || r === a.row2;
      if (k === 'blank' || (!edge && k !== 'text' && k !== 'tab')) continue;
      const t = trimmed(L[r], r === a.row ? a.col : 0, r === a.row2 ? a.col2 : L[r].length);
      if (t) spans.push({ row: r, from: t[0], to: t[1] });
    }
    if (!spans.length) return { shape: 'caret', spans: [{ row: a.row, from: a.col, to: a.col }] };
    const one = spans.length === 1 && !L[spans[0].row].slice(spans[0].from, spans[0].to).some(isSpace);
    return { shape: one ? 'ring' : 'wavy', spans };
  }
  if (a.kind === 'bars') {
    if (!validBars(lines, kinds, a)) return null;
    const bars = barsOf(lines[a.row]), from = bars[a.bar - 1].from, to = bars[a.bar2 - 1].to, spans: Span[] = [];
    for (let r = a.row; r < lines.length && kinds[r] === 'tab'; r++) spans.push({ row: r, from, to });
    return { shape: 'bracket', spans };
  }
  if (a.kind === 'section') {
    if (a.row !== undefined) return validHead(kinds, a.row) ? head(a.row) : null;
    const r = a.name ? sectionRow(src, a.name) : null;
    return r === null ? null : head(r);
  }
  // A time on a take or the reference, in seconds.
  if (typeof a.at !== 'number' || !Number.isFinite(a.at)) return null;
  const at = a.at, end = a.end ?? a.at;
  if (opts.lines?.length) {
    const spans: Span[] = [];
    for (const lt of [...opts.lines].sort((x, y) => x.at - y.at || x.row - y.row)) {
      const hit = lt.at <= end && (lt.end > at || lt.at === at);
      if (!hit || lt.row < 0 || lt.row >= lines.length || spans.some(s => s.row === lt.row)) continue;
      const e = extent(lt.row);
      if (e) spans.push({ row: lt.row, from: e[0], to: e[1] });
    }
    return spans.length ? { shape: 'dotted', spans } : null;
  }
  if (a.kind === 'ref') {
    let hit: { t: number; row: number } | null = null;
    for (let r = 0; r < lines.length; r++) {
      if (kinds[r] !== 'header') continue;
      const h = headerLine(lines[r]);
      for (const t of h ? headerName(h.raw).times : []) if (t <= at && (!hit || t > hit.t)) hit = { t, row: r };
    }
    if (hit) return head(hit.row);
  }
  return null;
}

/**
 * The rows a kanttekening made from this place covers (Op het blad zetten,
 * DESIGN §4f), for kant.ts addKant: the start rows of the first and last
 * sheet line (a chord line over its lyric starts at the chord line), the
 * header row for a section, the staff's first row for bars. A word widens
 * to its line.
 */
export function kantRows(src: string, p: Place): { from: number; to: number } | null {
  if (!p.spans.length) return null;
  const kinds = kindsOf(src);
  const startRow = (r: number) => (kinds[r] === 'text' && kinds[r - 1] === 'chord' ? r - 1 : r);
  const first = p.spans[0].row, last = p.spans[p.spans.length - 1].row;
  if (p.shape === 'bracket' || p.shape === 'section') return { from: first, to: first };
  return { from: startRow(first), to: startRow(last) };
}
