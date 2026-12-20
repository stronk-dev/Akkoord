// Fit a song onto pages (print) or a screen (stage). Pure: works on rows and
// characters of a monospace font, so the same result renders anywhere.
//
// Rules (lessons from Guitar-Sheet-Parser, plus columns from hand-made sheets):
//  1. never split a section; only if a section can't fit at the minimum font,
//     split it at blank lines (stanzas), never mid-stanza;
//  2. use as few pages as possible at a readable font (`readable`, ~10pt);
//     only go below it (down to minFont) when that is the only way to stay
//     within maxPages;
//  3. then use the largest font that keeps that page count;
//  4. ties go to fewer columns.

import { sameHead, kantsOn, sectionKants, type Section, type Song } from './parse.ts';
import { spread, unfill } from './anchor.ts';
import type { Token } from './chord.ts';

export const ROWS = { header: 1.15, pair: 2, line: 1, blank: 0.5, gap: 0.7 };

export interface Block {
  section: Section;
  part: number; // 0 = whole section or its first stanza group; >0 = continuation
  rows: number;
  chars: number;
  occ: number; // how many earlier blocks started this same section (repeats)
  seq?: number; // index of the source section in the list given to blocks()
  at?: number; // start time of this play of the section ("[Refrein @1:02 @2:30]"), first part only
  notes: number[]; // lengths of note lines: they wrap, so their height depends on font and column
  kants?: number[]; // lengths of its kanttekeningen (section, then lines): they stack in the margin
  name?: string; // the section's own name (section.name may say "(vervolg)")
  inkOcc?: number; // occurrence for ink anchoring (continuations share their first part's)
  keys?: string[]; // per line of section.lines: a stable anchor for ink (see lineKeys)
}

/** Stable keys for a section's lines, for anchoring ink: they survive transpose,
 *  hidden tab staves, stanza splits and edits elsewhere. Lyric lines key on their
 *  words, chord-only lines and tab lines (whose frets change on transpose) on
 *  their position among their kind; duplicates get a counter. Blank lines get "". */
export function lineKeys(lines: Section['lines']): string[] {
  const seen = new Map<string, number>();
  let chordOnly = 0, tab = 0;
  return lines.map(l => {
    let k: string;
    switch (l.kind) {
      case 'pair': case 'lyric': k = 'l:' + unfill(l.lyric).trim().replace(/\s+/g, ' ').toLowerCase(); break;
      case 'chords': k = 'c:' + chordOnly++; break;
      case 'tab': k = 't:' + tab++; break;
      case 'label': case 'note': k = l.kind[0] + ':' + l.text.trim(); break;
      default: return '';
    }
    const n = seen.get(k) ?? 0; seen.set(k, n + 1);
    return n ? `${k}#${n}` : k;
  });
}

/**
 * Kanttekeningen sit in a margin on the right of every column, `ch` monospace
 * characters wide (Frame.kant): wide on paper and wide screens, narrower on a
 * narrow pane (still with the note written out), a marker strip on a phone.
 * The text column is that much narrower.
 */
export const KANT_SIDE = 15, KANT_MID = 10, KANT_DOT = 2.6, KANT_SIZE = 0.8;
/** The margin for a sheet `width` px wide on screen (paper always gets KANT_SIDE). */
export function kantMargin(width: number): number {
  return width >= 640 ? KANT_SIDE : width >= 400 ? KANT_MID : KANT_DOT;
}
/** Width left for the text of a column. */
export function textWidth(colW: number, font: number, charWidth: number, frame: { kant?: number }): number {
  return colW - (frame.kant ?? 0) * charWidth * font;
}
/** Whether a section has any kanttekening (the song then gets a margin). */
export function hasKant(sections: Section[]): boolean {
  return sections.some(s => s.kant || s.lines.some(l => kantsOn.has(l)));
}
/** Rows a kanttekening of `len` characters takes in a side margin of `ch` characters (at most 5 lines).
 *  It is set in a proportional hand, wrapped at words: count a fifth fewer characters per line than fit. */
export function kantRows(len: number, ch: number): number {
  return ch < 6 ? 0 : Math.min(5, Math.max(1, Math.ceil(len / Math.max(1, 0.8 * (ch - 1.5) / KANT_SIZE))));
}
/** Rows the kanttekeningen of a block need beyond its own height, when they stack in the margin. */
export function kantOver(b: Pick<Block, 'kants' | 'rows'>, ch: number): number {
  if (!b.kants?.length || ch < 6) return 0;
  return Math.max(0, b.kants.reduce((a, n) => a + kantRows(n, ch), 0) - b.rows);
}

/** Rows a performance note takes: it wraps to the column instead of widening it. */
export function noteRows(len: number, font: number, colW: number, charWidth: number): number {
  return Math.max(1, Math.ceil(((len + 3) * charWidth * font * 0.95) / Math.max(colW, 1)));
}

/**
 * A chord name with room for drawing it k times the text size: trailing
 * spaces the spread keeps free, so a bigger chord never runs into the next.
 * The renderer draws the name in a box of the widened length.
 */
export function roomy(show: (t: Token) => string, k = 1): (t: Token) => string {
  if (k <= 1) return show;
  return t => { const s = show(t); return t.chord ? s + ' '.repeat(Math.ceil(s.length * (k - 1) - 1e-9)) : s };
}
/** Spread width including the room after the last chord. */
export function spreadWidth(chords: string, lyric: string, show: (t: Token) => string = t => t.text, k = 1): number {
  const sp = spread(chords, lyric, roomy(show, k));
  return Math.max(sp.width, ...sp.chords.map(c => c.col + c.text.length));
}

function lineChars(l: Section['lines'][number], k: number): number {
  switch (l.kind) {
    case 'pair': return spreadWidth(l.chords, l.lyric, undefined, k); // as rendered: chords never overlap
    case 'chords': return k === 1 ? l.chords.length : spreadWidth(l.chords, '', undefined, k);
    case 'lyric': return l.lyric.length;
    case 'label': case 'tab': return l.text.length;
    case 'note': return 0; // wraps
    default: return 0;
  }
}

/** Rows of a line; a chord row is k rows high when chords are drawn k times the text size. */
function lineRows(l: Section['lines'][number], k: number): number {
  return l.kind === 'pair' ? ROWS.pair - 1 + k : l.kind === 'chords' ? k : l.kind === 'blank' ? ROWS.blank : ROWS.line;
}

/** A piece of a section shown on its own (a Podium chunk, song/chunks.ts): the whole section's
 *  name, occurrence and line keys, so ink anchors to the same lines as on the full sheet. */
export const inkIdentity = new WeakMap<Section, { name: string; occ: number; keys: string[] }>();
const idKeys = (s: Section) => { const id = inkIdentity.get(s); return id ? new Map(s.lines.map((l, i) => [l, id.keys[i] ?? ''] as const)) : undefined };

function measure(section: Section, lines: Section['lines'], part: number, keys?: Map<Section['lines'][number], string>, k = 1): Block {
  keys ??= idKeys(section);
  const header = section.name ? (part ? `${section.name} (vervolg)` : section.name) : '';
  return {
    section: part ? { ...section, name: header, lines } : sameHead(section, { ...section, name: header, lines }),
    part,
    occ: 0,
    name: inkIdentity.get(section)?.name ?? section.name,
    keys: keys ? lines.map(l => keys.get(l) ?? '') : lineKeys(lines),
    notes: lines.flatMap(l => (l.kind === 'note' ? [l.text.length] : [])),
    // A note is written where its first line is; a part it only continues into shows its brace.
    kants: [...(!part && section.kant ? [section.kant.length] : []), ...sectionKants(lines).filter(k => lines.includes(k.from)).map(k => k.text.length)],
    rows: (header ? ROWS.header : 0) + lines.reduce((a, l) => a + lineRows(l, k), 0),
    chars: Math.max(header.length, ...lines.map(l => lineChars(l, k)), 1),
  };
}

export function blocks(sections: Section[], splitStanzas = false, chordScale = 1): Block[] {
  const out: Block[] = [], plays = new Map<Section, number>();
  for (const [seq, s] of sections.entries()) {
    const n0 = out.length;
    if (splitStanzas) splitInto(out, s, chordScale);
    else out.push(measure(s, s.lines, 0, undefined, chordScale));
    for (let i = n0; i < out.length; i++) out[i].seq = seq;
    const k = plays.get(s) ?? 0, at = k ? s.reps?.[k - 1] : s.at;
    plays.set(s, k + 1);
    if (at !== undefined && out.length > n0) out[n0].at = at;
  }
  const seen = new Map<string, number>();
  for (const b of out) {
    if (b.part === 0) { b.occ = seen.get(b.section.name) ?? 0; seen.set(b.section.name, b.occ + 1) }
    else b.inkOcc = (seen.get(b.name ?? '') ?? 1) - 1; // continuation: same occurrence as its first part
    const id = inkIdentity.get(b.section) ?? inkIdentity.get(sections[b.seq ?? -1]);
    if (id) { if (b.part === 0) b.occ = id.occ; else b.inkOcc = id.occ }
  }
  return out;
}
/** A section as stanza blocks (split at blank lines). */
function splitInto(out: Block[], s: Section, k: number) {
  const ks = lineKeys(s.lines), keys = idKeys(s) ?? new Map(s.lines.map((l, i) => [l, ks[i]] as const));
  let cur: Section['lines'] = [], part = 0;
  for (const l of s.lines) {
    if (l.kind === 'blank') { if (cur.length) out.push(measure(s, cur, part++, keys, k)); cur = []; continue }
    cur.push(l);
  }
  if (cur.length || !part) out.push(measure(s, cur, part, keys, k));
}

/** Fixed extra height inside a block (e.g. a grip strip), in frame units, for a column width. */
export type Extra = (b: Block, colW: number) => number;

export interface Frame {
  width: number; // pt (print) or px (screen)
  height: number;
  margin: number;
  gutter: number; // between columns
  headRows: number; // rows reserved on the first page for title/meta (0 = none)
  headExtra?: number; // extra fixed space under the title on page 1 (grip strip), in frame units
  kant?: number; // margin for kanttekeningen on the right of each column, in characters (0 = none)
  binding?: number; // paper: extra room on the punched (inner) side for binder holes, beyond margin (paper.ts)
  duplex?: boolean; // paper: the inner side alternates, left on fronts (odd pages) and right on backs
  pageBase?: number; // paper: pages printed before this frame's first page (its parity decides front or back)
}

/** Width between the margins (and the binding gutter): what the text and columns may use. */
export const contentWidth = (f: Frame) => f.width - 2 * f.margin - (f.binding ?? 0);
/** Whether page i of the frame is a front (an odd page of the print, its inner side on the left). */
export const isFront = (f: Frame, i: number) => ((f.pageBase ?? 0) + i) % 2 === 0;
/** Left edge of the content on page i: the binding gutter is on the left of a front, on the right of a back. */
export function pageLeft(f: Frame, i: number): number {
  const b = f.binding ?? 0;
  return f.margin + (b && (!f.duplex || isFront(f, i)) ? b : 0);
}

export interface FitOptions {
  minFont: number; // hard floor
  readable: number; // preferred floor; smaller only to stay within maxPages
  maxFont: number;
  step: number;
  columns: number[]; // candidates, e.g. [1, 2]
  charWidth: number; // advance of one monospace char, in em (≈0.6)
  lineHeight: number; // row height, in em
  maxPages?: number; // soft cap: reported via `over`, never violated by splitting mid-stanza
  fill?: boolean; // use up to maxPages when that makes the text larger (a song's own page count)
  chordScale?: number; // chord names k times the text size (a song's own layout); 1 = same
}

export const PRINT: FitOptions = { minFont: 7, readable: 10, maxPages: 2, maxFont: 16, step: 0.25, columns: [1, 2], charWidth: 0.6, lineHeight: 1.2 };

export interface Placed { block: number; page: number; col: number; y: number } // y in rows from column top
export interface Fit {
  font: number;
  columns: number;
  pages: number;
  split: boolean; // sections were split at stanzas
  over: boolean; // more pages than maxPages
  placed: Placed[];
  blocks: Block[];
}

/** Place blocks at a given font size and column count; null if something can't fit. */
export function pack(bs: Block[], frame: Frame, font: number, ncols: number, o: FitOptions, extra?: Extra): Placed[] | null {
  return packRows(bs, frame, font, ncols, o, extra)?.placed ?? null;
}

interface Packed { placed: Placed[]; rows: number[]; cap: (page: number) => number }

function packRows(bs: Block[], frame: Frame, font: number, ncols: number, o: FitOptions, extra?: Extra): Packed | null {
  const full = (contentWidth(frame) - (ncols - 1) * frame.gutter) / ncols, colW = textWidth(full, font, o.charWidth, frame);
  const rowH = o.lineHeight * font;
  const colRows = (frame.height - 2 * frame.margin) / rowH;
  const headRows = frame.headRows; // head rows are sized relative to the body font too
  const placed: Placed[] = [];
  const heights: number[] = [];
  let page = 0, col = 0, y = 0;
  const headEx = (frame.headExtra ?? 0) / rowH;
  const cap = (p: number) => colRows - (p === 0 ? headRows + headEx : 0);
  const avail = () => cap(page);
  for (let i = 0; i < bs.length; i++) {
    const b0 = bs[i];
    if (b0.chars * o.charWidth * font > colW) return null;
    const wrap = b0.notes.reduce((a, n) => a + noteRows(n, font, colW, o.charWidth) - 1, 0);
    const ex = (extra ? extra(b0, full) / rowH : 0) + wrap + kantOver(b0, frame.kant ?? 0);
    const b = ex ? { ...b0, rows: b0.rows + ex } : b0;
    heights.push(b.rows);
    const gap = y > 0 ? ROWS.gap : 0;
    if (y + gap + b.rows > avail()) {
      col++; y = 0;
      if (col >= ncols) { col = 0; page++ }
      if (b.rows > avail()) return null;
      placed.push({ block: i, page, col, y: 0 });
      y = b.rows;
      continue;
    }
    placed.push({ block: i, page, col, y: y + gap });
    y += gap + b.rows;
  }
  return { placed, rows: heights, cap };
}

/**
 * Even out the columns of every page (P36): the blocks pack() put on a page
 * keep their order and their page, whole sections stay whole, but they are
 * spread so the columns end at about the same height instead of the first
 * being full and the last nearly empty. Columns are only left empty at the
 * end of a page with fewer blocks than columns.
 */
export function balanceColumns(placed: Placed[], rows: number[], ncols: number, cap: (page: number) => number): Placed[] {
  if (ncols < 2) return placed;
  const out: Placed[] = [];
  for (let start = 0; start < placed.length;) {
    const page = placed[start].page;
    let end = start;
    while (end < placed.length && placed[end].page === page) end++;
    const items = placed.slice(start, end), m = items.length, c = cap(page);
    // Height of items[i..j) stacked in one column.
    const height = (i: number, j: number) => {
      let h = 0;
      for (let k = i; k < j; k++) h += rows[items[k].block] + (k > i ? ROWS.gap : 0);
      return h;
    };
    // cost[k][i]: least squared slack putting items[i..] into columns k..ncols-1.
    const cost: number[][] = Array.from({ length: ncols + 1 }, () => Array(m + 1).fill(Infinity));
    const cut: number[][] = Array.from({ length: ncols + 1 }, () => Array(m + 1).fill(m));
    cost[ncols][m] = 0;
    for (let k = ncols - 1; k >= 0; k--) {
      for (let i = m; i >= 0; i--) {
        if (i === m) { cost[k][i] = (ncols - k) * c * c; cut[k][i] = m; continue } // the rest of the page stays empty
        for (let j = i + 1; j <= m; j++) {
          const h = height(i, j);
          if (h > c + 1e-6) break;
          const v = (c - h) ** 2 + cost[k + 1][j];
          if (v <= cost[k][i] + 1e-9) { cost[k][i] = v; cut[k][i] = j } // a tie keeps the first column the taller one
        }
      }
    }
    if (!Number.isFinite(cost[0][0])) { out.push(...items); start = end; continue }
    let i = 0;
    for (let k = 0; k < ncols && i < m; k++) {
      const j = cut[k][i];
      let y = 0;
      for (let t = i; t < j; t++) {
        if (t > i) y += ROWS.gap;
        out.push({ ...items[t], col: k, y });
        y += rows[items[t].block];
      }
      i = j;
    }
    start = end;
  }
  return out;
}

const pagesOf = (p: Placed[]) => (p.length ? p[p.length - 1].page + 1 : 1);

export function fit(sections: Section[], frame: Frame, o: FitOptions = PRINT, extra?: Extra): Fit {
  for (const split of [false, true]) {
    const bs = blocks(sections, split, o.chordScale ?? 1);
    const fewest = (font: number) => {
      let b = Infinity;
      for (const n of o.columns) {
        const p = pack(bs, frame, font, n, o, extra);
        if (p) b = Math.min(b, pagesOf(p));
      }
      return b;
    };
    // Fewest pages at a readable font; shrink below it only to meet maxPages.
    let best = fewest(Math.max(o.readable, o.minFont));
    if (!Number.isFinite(best) || (o.maxPages !== undefined && best > o.maxPages)) best = Math.min(best, fewest(o.minFont));
    if (!Number.isFinite(best)) continue;
    // A song's own page count: fill those pages, as large as they allow.
    if (o.fill && o.maxPages !== undefined && best < o.maxPages) best = o.maxPages;
    // Largest font that keeps that page count, per column count.
    let pick: Fit | null = null;
    for (const n of o.columns) {
      for (let f = o.maxFont; f >= o.minFont - 1e-9; f -= o.step) {
        const r = packRows(bs, frame, f, n, o, extra), p = r?.placed;
        if (r && p && pagesOf(p) <= best) {
          if (!pick || f > pick.font + 1e-9)
            pick = { font: f, columns: n, pages: pagesOf(p), split, over: false, placed: balanceColumns(p, r.rows, n, r.cap), blocks: bs };
          break;
        }
      }
    }
    if (pick) { pick.over = o.maxPages !== undefined && pick.pages > o.maxPages; return pick }
  }
  // Even stanzas don't fit (absurdly long lines): one column at min font, let it overflow.
  const bs = blocks(sections, true, o.chordScale ?? 1);
  return { font: o.minFont, columns: 1, pages: bs.length, split: true, over: true,
    placed: bs.map((_, i) => ({ block: i, page: i, col: 0, y: 0 })), blocks: bs };
}

/** Frame for an A4 portrait page in points. */
export function a4(headRows = 3.2): Frame {
  return { width: 595.28, height: 841.89, margin: 36, gutter: 22, headRows };
}

export const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const;
/** Frame for a portrait page in points. */
export function paper(size: keyof typeof PAPER, margin: number, headRows = 3.2): Frame {
  const [width, height] = PAPER[size];
  return { width, height, margin, gutter: Math.max(14, margin * 0.6), headRows };
}

/** Rows needed for the title block. */
export function headRows(song: Song): number {
  return song.title || song.artist ? 3.2 : 0;
}
