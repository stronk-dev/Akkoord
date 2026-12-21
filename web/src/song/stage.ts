// Layout for the stage and for print sheets that need wrapping. Keep the original Line objects (ink keys, source rows
// and chord token indices) even when a row needs several visual lines.
import { blocks, fit, pack, roomy, ROWS, textWidth, kantOver, contentWidth, type Block, type Extra, type Fit, type FitOptions, type Frame, type Placed } from './layout.ts';
import { spread, retext, type Spread } from './anchor.ts';
import { showChord, PLAIN, type Notation } from './display.ts';
import { tokenize, bareToken, isBarMark } from './chord.ts';
import { partStacks, type Aligned, type Stack } from './partview.ts';
import { rowOf, kantsOn, sameHead, type Line, type Section } from './parse.ts';
import { staffGroups, staffSlices } from './staff.ts';

export interface Slice extends Aligned {
  /** Repeated string names on a wrapped measure and the end of its words. */
  lead?: number;
  wordsEnd?: number;
  start: number;
  end: number;
  scale: number;
  chordRow: boolean;
}
export type Flow = Map<Line, Slice[]>;
// On wide screens a single strip can share the title row.
export interface StageFrame extends Frame {
  stripWidth?: number;
  /** How wide the grip diagrams under the title really are (a short strip leaves the columns beside it free). */
  stripSpan?: number;
}
/**
 * Height of the first page's head above a column spanning [x0, x1) of the
 * content width: the title, plus the grip strip only where the strip lies over
 * that column. A column beside the strip starts right under the title, so a
 * short or inline strip never leaves a blank band across the whole page.
 */
export function stageHeader(frame: StageFrame, row: number, x0 = 0, x1 = Infinity) {
  const title = frame.headRows * row,
    grips = frame.headExtra ?? 0;
  if (!grips) return title;
  const width = contentWidth(frame);
  const from = frame.stripWidth ? width - frame.stripWidth : 0,
    to = frame.stripWidth ? width : Math.min(width, frame.stripSpan ?? width);
  const over = x0 < to - 0.5 && x1 > from + 0.5;
  if (!over) return title;
  return frame.stripWidth ? Math.max(title, grips) : title + grips;
}
/** Rows the first page leaves for each of `columns` columns of width `col`. */
export function firstRows(frame: StageFrame, row: number, later: number, columns: number, col: number): number[] {
  return Array.from({ length: columns }, (_, c) => later - stageHeader(frame, row, c * (col + frame.gutter), c * (col + frame.gutter) + col) / row);
}

// Allow space for the pencil, padded inline backgrounds and word breaks.
export function stageNoteRows(text: string, font: number, width: number, charWidth: number) {
  const cap = Math.max(1, Math.floor(width / (font * charWidth)) - 2);
  let rows = 1,
    used = 2;
  for (const word of text.split(/\s+/)) {
    if (used && used + word.length > cap) {
      rows++;
      used = 0;
    }
    used += word.length;
    while (used > cap) {
      rows++;
      used -= cap;
    }
    used++;
  }
  return rows + 0.15;
}

export interface StageFit extends Fit {
  flow: Flow;
  height: number;
}
interface Shape {
  width: number;
  /** A drawn staff: wraps at these bar columns, repeating head columns of names. */
  cuts?: number[];
  /** Rest columns where it may wrap instead of shrinking below a readable size (staff.ts staffSlices). */
  soft?: number[];
  head?: number;
  lyric?: string;
  marks?: Pick<Spread['chords'][number], 'col' | 'text'>[];
}

function shapesOf(sections: Section[], n: Notation, k = 1) {
  const shapes = new Map<Line, Shape>();
  for (const s of sections) {
    let tab: Shape | undefined;
    for (const l of s.lines) {
      if (l.kind === 'tab') {
        // The entire staff needs the same fret spacing.
        tab ??= { width: 0 };
        tab.width = Math.max(tab.width, l.text.length);
        shapes.set(l, tab);
        continue;
      }
      tab = undefined;
      if (l.kind === 'pair') {
        const sp = spread(l.chords, l.lyric, roomy((t) => retext(t, (b) => showChord(b, n)), k));
        shapes.set(l, { width: Math.max(sp.width, ...sp.chords.map((c) => c.col + c.text.length)), lyric: sp.lyric, marks: sp.chords });
      } else if (l.kind === 'lyric') shapes.set(l, { width: l.lyric.length, lyric: l.lyric });
      else if (l.kind === 'chords') {
        let width = l.chords.length;
        if (k !== 1) {
          const sp = spread(l.chords, '', roomy((t) => retext(t, (b) => showChord(b, n)), k));
          width = Math.max(sp.width, ...sp.chords.map((c) => c.col + c.text.length));
        } else for (const t of tokenize(l.chords))
          if (t.chord) {
            const bare = bareToken(t.text);
            width += showChord(bare, n).length - bare.length;
          }
        shapes.set(l, { width });
      } else if (l.kind === 'label') shapes.set(l, { width: l.text.length });
    }
    // A drawn staff wraps at its bar lines, the chord line above with it.
    for (const g of staffGroups(s.lines)) {
      if (!g.staff) continue;
      const shape: Shape = { width: g.staff.width, cuts: g.staff.cuts, soft: g.staff.soft, head: g.staff.head };
      for (let i = g.from; i < g.to; i++) {
        const w = shapes.get(s.lines[i])?.width ?? 0;
        shape.width = Math.max(shape.width, w);
      }
      for (let i = g.from; i < g.to; i++) shapes.set(s.lines[i], shape);
    }
  }
  return shapes;
}

// Cut through whitespace between words, never through an overlying token.
// A slightly wide row or an indivisible token can shrink locally.
export function slices(s: Shape, cap: number): Slice[] {
  if (s.cuts) return staffSlices({ width: s.width, cuts: s.cuts, soft: s.soft, head: s.head ?? 0 }, cap)
    .map(p => ({ start: p.start, end: p.end, chordRow: false, scale: Math.min(1, cap / Math.max(1, p.width)) }));
  const { lyric, marks, width } = s;
  const out: Slice[] = [];
  let start = 0;
  do {
    let end = width;
    if (lyric && width - start > cap * 1.12) {
      const safe = (i: number) =>
        lyric[i - 1] === ' ' && lyric[i] !== ' ' && !marks?.some((m) => m.col < i && m.col + m.text.length > i);
      let i = start + cap;
      while (i > start && !safe(i)) i--;
      if (i === start || !lyric.slice(start, i).trim()) {
        i = start + cap + 1;
        while (i < lyric.length && !safe(i)) i++;
      }
      if (i < lyric.length) end = i;
    }
    const chordRow = !!marks?.some((m) => m.col >= start && m.col < end);
    out.push({ start, end, chordRow, scale: Math.min(1, cap / Math.max(1, end - start)) });
    start = end;
  } while (start < width);
  return out;
}

interface Candidate extends StageFit {
  firsts: number[]; // rows per column on the first page
  later: number;
  cost: number;
  /** Continuations of a section split to fill a column: they open a column, never a page. */
  glued?: Set<Block>;
  fill?: boolean;
}

// A repeat is a musical break, even if the lyric and chord spacing differ.
// Never infer a break through a staff, note, or separately labelled passage.
function repeatBreak(lines: Line[], phrases?: Set<number>) {
  if (lines.length < 4) return 0;
  const rows: number[] = [], pattern: string[] = [];
  const starts = new Map<number, number>(), bars: number[] = [];
  for (const [i, l] of lines.entries()) {
    if (l.kind === 'blank') continue;
    if (l.kind !== 'pair' && l.kind !== 'chords' && l.kind !== 'lyric') return 0;
    rows.push(i);
    if (l.kind === 'lyric') continue;
    starts.set(pattern.length, rows.length - 1);
    const tokens = tokenize(l.chords);
    if (phrases && tokens.some(t => isBarMark(t.text))) bars.push(i);
    for (const token of tokens) if (token.chord) pattern.push(bareToken(token.text));
  }
  if (rows.length < 4) return 0;
  if (phrases) {
    // All complete cycles, including three or five repetitions. A cycle
    // boundary inside a sung line is not a legal column break.
    for (let period = 1; period * 2 <= pattern.length; period++) {
      if (pattern.length % period || !pattern.every((s, i) => s === pattern[i % period])) continue;
      for (let i = period; i < pattern.length; i += period) {
        const at = starts.get(i);
        if (at !== undefined && at >= 2 && rows.length - at >= 2) phrases.add(rows[at]);
      }
      break;
    }
    // With no repeat, keep written groups of bars on whole lines.
    if (!phrases.size) for (const i of bars) {
      if (i >= rows[2] && i <= rows[rows.length - 2]) phrases.add(i);
    }
  }
  const mid = pattern.length / 2;
  const pivot = starts.get(mid);
  // A line with no chord can belong to the preceding phrase. Count the
  // chord sequence rather than requiring identical lyric line breaks.
  if (mid >= 2 && pivot !== undefined && pivot >= 2 && rows.length - pivot >= 2 &&
      pattern.slice(0, mid).every((symbol, i) => symbol === pattern[mid + i])) return rows[pivot];
  const cut = rows[rows.length / 2];
  return cut && lines[cut - 1].kind === 'blank' ? cut : 0;
}

interface Break { line: number; rows: number }

// Optimise the winning screen size only. A virtual midpoint costs nothing
// unless it becomes a column boundary, when it needs a continuation heading.
// Penalise a break so a small improvement never fragments a readable verse.
function balance(c: Candidate, breaks?: Map<Block, Break>) {
  const slots = c.pages * c.columns;
  if (slots < 2 || c.blocks.length > 160) return;
  const bs: Block[] = [];
  const continuation = new Set<number>();
  for (const b of c.blocks) {
    bs.push(b);
    if (breaks?.has(b)) {
      continuation.add(bs.length);
      bs.push(b);
    }
  }
  const n = bs.length;
  if (slots > n + 3) return;
  let costs = [0];
  const cuts: number[][] = [];
  for (let slot = 0; slot < slots; slot++) {
    const cap = slot < c.columns ? c.firsts[slot] : c.later;
    const next = Array(n + 1).fill(Infinity), cut: number[] = [];
    for (let i = 0; i < costs.length; i++) {
      if (!Number.isFinite(costs[i])) continue;
      let h = 0;
      for (let j = i; j <= n; j++) {
        if (j > i) {
          const b = bs[j - 1], mid = breaks?.get(b);
          // A piece split off to fill a column keeps opening its own column.
          if (j > i + 1 && c.glued?.has(b) && !continuation.has(j - 1)) break;
          if (continuation.has(j - 1)) h += b.rows - mid!.rows + (j === i + 1 && b.section.name ? ROWS.header : 0);
          else h += (mid?.rows ?? b.rows) + (j > i + 1 ? ROWS.gap : 0);
        }
        if (h > cap + 1e-6) break;
        if (j === i && i < n && (slot >= c.columns || bs[i].rows <= cap)) continue;
        // A voluntary split stays on the same screen, even during page turns.
        if ((continuation.has(j) || (j < n && c.glued?.has(bs[j]))) && (slot + 1) % c.columns === 0) continue;
        const cost = costs[i] + (cap - h) ** 2 + (continuation.has(j) ? (cap * .32) ** 2 : 0);
        if (cost < next[j]) { next[j] = cost; cut[j] = i }
      }
    }
    costs = next;
    cuts.push(cut);
  }
  if (!Number.isFinite(costs[n])) return;
  const ends = [n];
  for (let slot = slots - 1; slot >= 0; slot--) ends.unshift(cuts[slot][ends[0]]);
  c.blocks = [];
  c.placed = [];
  for (let slot = 0; slot < slots; slot++) {
    let y = 0;
    for (let i = ends[slot]; i < ends[slot + 1]; i++) {
      let b = bs[i];
      const mid = breaks?.get(b);
      if (mid && !continuation.has(i) && i + 1 < ends[slot + 1]) i++;
      else if (mid) {
        const second = continuation.has(i);
        const lines = second ? b.section.lines.slice(mid.line) : b.section.lines.slice(0, mid.line);
        const section = second ? { ...b.section, lines, name: b.name ? b.name + ' (vervolg)' : '' }
          : sameHead(b.section, { ...b.section, lines });
        b = { ...b, section, part: second ? 1 : 0, at: second ? undefined : b.at,
          keys: second ? b.keys?.slice(mid.line) : b.keys?.slice(0, mid.line),
          rows: second ? b.rows - mid.rows + (b.section.name ? ROWS.header : 0) : mid.rows };
        c.split = true;
      }
      c.placed.push({ block: c.blocks.length, page: Math.floor(slot / c.columns), col: slot % c.columns, y });
      c.blocks.push(b);
      y += b.rows + ROWS.gap;
    }
  }
}

// Some tabs run straight from the lowest string into the next staff.
// Trust only complete, repeated tuning sequences, never a fixed line count.
function staffStarts(lines: Line[]) {
  const starts = new Set<number>();
  for (let i = 0; i < lines.length;) {
    if (lines[i].kind !== 'tab') { i++; continue }
    const tuning: string[] = [], start = i;
    while (i < lines.length) {
      const l = lines[i];
      if (l.kind !== 'tab') break;
      tuning.push(l.text.split('|', 1)[0].trim());
      i++;
    }
    if (tuning.length < 8 || tuning.some(t => !t) || new Set(tuning).size < 2) continue;
    for (let n = 4; n <= 8 && n * 2 <= tuning.length; n++) {
      if (tuning.length % n || !tuning.every((t, j) => t === tuning[j % n])) continue;
      for (let j = n; j < tuning.length; j += n) starts.add(start + j);
      break;
    }
  }
  return starts;
}

// Expand a wrapped stack into consecutive visual systems, one copy of
// the anchor, part label and every string per piece. The page fitter then
// has real break points between systems, never between their rows.
function stackRows(block: Block, stacks: Map<number, Stack>, cap: number, flow: Flow) {
  const lines: Line[] = [], keys: string[] = [], keep = new Set<number>();
  const source = block.section.lines;
  for (let i = 0; i < source.length; i++) {
    const stack = stacks.get(i);
    if (!stack) { lines.push(source[i]); keys.push(block.keys?.[i] ?? ''); continue }
    for (const {start, end, width} of staffSlices(stack, cap)) {
      for (let j = i; j < stack.to; j++) {
        const original = source[j], l = start ? {...original} : original;
        if (start) {
          const row = rowOf.get(original);
          if (row !== undefined) rowOf.set(l, row);
          const notes = kantsOn.get(original);
          if (notes) kantsOn.set(l, notes);
        }
        if (j + 1 < stack.to) keep.add(lines.length);
        lines.push(l);
        keys.push(start ? '' : block.keys?.[j] ?? '');
        const used = l.kind === 'label' ? l.text.length + 3 : width;
        flow.set(l, [{start, end, chordRow: l.kind === 'pair', scale: Math.min(1, cap / used),
          lead: start ? stack.head : 0, wordsEnd: end < stack.width ? end - 1 : end, ...stack.rows.get(original)}]);
      }
    }
    i = stack.to - 1;
  }
  return { lines, keys, keep };
}

export function stageFit(
  sections: Section[],
  frame: StageFrame,
  o: FitOptions,
  scroll: boolean,
  extra?: Extra,
  n: Notation = PLAIN,
): StageFit {
  return splitFit(sections, frame, o, scroll, extra, n, false)!;
}

// The screen can always fall back to scrolling. Paper cannot, so use the
// same measured line breaks only after the normal stanza rules fail.
function splitFit(
  sections: Section[], frame: StageFrame, o: FitOptions, scroll: boolean,
  extra: Extra | undefined, n: Notation, print: boolean,
): StageFit | null {
  const k = o.chordScale ?? 1,
    source = blocks(sections, false, k),
    shapes = shapesOf(sections, n, k);
  const width = contentWidth(frame);
  const floor = print ? o.minFont : Math.ceil(o.readable * 0.85);
  const stacks = source.map(b => partStacks(b.section, n, k));
  const staves = source.map(b => staffStarts(b.section.lines));
  const phrases = source.map(() => new Set<number>());
  const midpoints = source.map((b,i) => scroll || stacks[i].size ? 0 : repeatBreak(b.section.lines, print ? undefined : phrases[i]));
  const musical = phrases.map((cuts, i) => {
    const center = source[i].section.lines.length / 2;
    let at = midpoints[i];
    for (const cut of cuts) if (!at || Math.abs(cut-center) < Math.abs(at-center)) at = cut;
    return at;
  });
  const breaks = new Map<Block, Break>();
  // fill: a section that does not fit what is left of a column may split there
  // (at a blank line, between pairs, never inside a staff) so the column is used
  // instead of left blank; its continuation opens the next column of the same screen.
  function trySize(font: number, columns: number, collect = false, fill = false, byPhrase = false): Candidate | null {
    const col = (width - (columns - 1) * frame.gutter) / columns, tcol = textWidth(col, font, o.charWidth, frame);
    const cap = Math.max(1, Math.floor(tcol / (font * o.charWidth)));
    if (columns > 1 && cap < 24) return null;
    const row = font * o.lineHeight;
    const later = (frame.height - 2 * frame.margin - (print ? 0 : 46)) / row;
    const head = stageHeader(frame, row) / row;
    const firsts = firstRows(frame, row, later, columns, col);
    const firstAt = (c: number) => firsts[c] ?? firsts[0];
    const glued = new Set<Block>();
    const flow: Flow = new Map();
    const bs: Block[] = [],
      placed: Placed[] = [];
    let page = 0,
      column = 0,
      y = 0,
      wraps = 0,
      compressed = 0,
      smallest = font,
      count = 0;
    for (const [index, b] of source.entries()) {
      const expanded = stacks[index].size ? stackRows(b, stacks[index], cap, flow) : undefined;
      const lines = expanded?.lines ?? b.section.lines;
      const preferred = (at: number) => byPhrase && phrases[index].has(at);
      const systems = expanded ? staffStarts(lines) : staves[index];
      const sizes = lines.map((l) => {
        if (l.kind === 'blank') return ROWS.blank;
        if (l.kind === 'note') return stageNoteRows(l.text, font, tcol, o.charWidth);
        const shape = shapes.get(l)!;
        const parts = flow.get(l) ?? slices(shape, cap);
        flow.set(l, parts);
        count++;
        wraps += parts.length - 1;
        if (print) for (const p of parts) smallest = Math.min(smallest, font * p.scale);
        compressed += parts.reduce((sum, p) => sum + 1 - p.scale, 0);
        return parts.reduce((sum, p) => sum + (p.chordRow ? 1 + k : l.kind === 'chords' ? k : 1), 0);
      });
      const heading = b.section.name || b.section.hiddenParts?.length ? ROWS.header : 0;
      // Kanttekeningen that stack below the section's own text lengthen it.
      const over = kantOver({ kants: b.kants, rows: heading + sizes.reduce((a, h) => a + h, 0) }, frame.kant ?? 0);
      if (over && sizes.length) sizes[sizes.length - 1] += over;
      const strip = extra ? extra(b, col) / row : 0;
      let from = 0,
        part = 0,
        gluedNext = false,
        remaining = sizes.reduce((a, h) => a + h, 0);
      do {
        const above = heading + (part ? 0 : strip);
        let to = lines.length,
          h = remaining + above,
          filled = false;
        const first = firstAt(column);
        // Where a section may break: never inside a staff or between a chord line and its staff.
        const breakable = (i: number) => !expanded?.keep.has(i) &&
          !(lines[i].kind === 'label' && lines[i + 1]?.kind === 'tab') &&
          !(lines[i].kind === 'tab' && lines[i + 1]?.kind === 'tab' && !systems.has(i + 1)) &&
          !(lines[i].kind === 'chords' && lines[i + 1]?.kind === 'tab');
        // Split sections too tall for the screen under the header. Balance the
        // pieces, keeping chord/lyric pairs and tab staves together.
        if (!scroll && (h > later || (!page && h > first && first >= above + 4 && lines.length > 1))) {
          if (later <= above) return null;
          const limit = !page && first >= above + 4 ? first : later;
          const target = Math.min(limit - above, remaining / Math.max(2, Math.ceil(remaining / (later - above))));
          let best = Infinity,
            used = 0;
          to = from;
          for (let i = from; i < lines.length; i++) {
            used += sizes[i];
            if (used + above > limit) break;
            if (!breakable(i)) continue;
            const distance = (preferred(i + 1) || (!part && i + 1 === midpoints[index]) ? -3 : 0) + Math.abs(used - target) - (lines[i].kind === 'blank' ? 2 : 0);
            if (distance < best) {
              best = distance;
              to = i + 1;
              h = above + used;
            }
          }
          if (to === from) {
            if (h > later) return null;
            to = lines.length;
          }
        }
        const room = (page ? later : first) - y - (y ? ROWS.gap : 0);
        if (fill && !scroll && !print && y && h > room && column + 1 < columns && room >= above + 3) {
          // Fill what is left of this column: the longest piece that fits, a blank line counting as two rows more.
          let used = 0, best = -Infinity, cut = 0, tail = 0;
          for (let i = from; i < to - 1; i++) {
            used += sizes[i];
            if (above + used > room) break;
            // At least two rows on each side of the break.
            if (!breakable(i) || used < 2 || remaining - used < 2) continue;
            const score = used + (preferred(i + 1) ? 3 : lines[i].kind === 'blank' ? 2 : 0);
            if (score > best) { best = score; cut = i + 1; tail = used }
          }
          if (cut) { to = cut; h = above + tail; filled = true }
        }
        if (!scroll && y + (y ? ROWS.gap : 0) + h > (page ? later : first)) {
          column++;
          while (!page && column < columns && h > firstAt(column)) column++;
          if (column >= columns) {
            column = 0;
            page++;
          }
          y = 0;
        }
        if (!scroll && page && !placed.length) return null;
        if (y) y += ROWS.gap;
        const cut = {
          ...b.section,
          lines: lines.slice(from, to),
          name: part && b.name ? b.name + ' (vervolg)' : b.section.name,
        }, section = part ? cut : sameHead(b.section, cut);
        placed.push({ block: bs.length, page, col: column, y });
        bs.push({ ...b, section, rows: h, keys: (expanded?.keys ?? b.keys)?.slice(from, to), part, inkOcc: b.occ, at: part ? undefined : b.at });
        if (gluedNext) glued.add(bs[bs.length - 1]);
        gluedNext = filled;
        const mid = (byPhrase ? musical : midpoints)[index];
        if (collect && mid && !part && to === lines.length) {
          breaks.set(bs[bs.length - 1], { line: mid, rows: above + sizes.slice(0, mid).reduce((a, v) => a + v, 0) });
        }
        y += h;
        remaining -= h - above;
        from = to;
        part++;
      } while (from < lines.length);
    }
    const pages = page + 1;
    const height = scroll ? Math.ceil(2 * frame.margin + (head + y) * row + 52) : frame.height;
    const density = (wraps + compressed * 2) / Math.max(count, 1);
    // Fewer turns at a legible size. A larger font matters most below the
    // preferred size. Reward natural lines over narrow columns full of wraps.
    const cost =
      pages *
      Math.pow(o.readable / Math.min(font, o.readable), 1.55) *
      Math.pow(o.readable / Math.max(font, o.readable), 0.58) *
      (1 + density * 0.65 + (bs.length - source.length) * 0.035 + glued.size * 0.12);
    return {
      blocks: bs,
      placed,
      font,
      columns,
      pages,
      height,
      flow,
      firsts,
      later,
      glued,
      fill,
      over: print && pages > (o.maxPages ?? Infinity),
      split: bs.length > source.length,
      // A song's own page count (fill) prefers whole lines over larger, wrapped ones.
      cost: print ? paperCost(pages, smallest, o) + (o.fill ? wraps * 50 : 0) : cost,
    };
  }
  if (scroll) {
    const font = Math.min(o.maxFont, Math.max(o.readable * 0.72, Math.floor(width / (o.charWidth * 36))));
    return trySize(font, 1)!;
  }
  let best: Candidate | undefined;
  for (const columns of o.columns) {
    for (let font = o.maxFont; font >= floor - 1e-6; font -= o.step) {
      const c = trySize(font, columns);
      if (c && (!best || c.cost < best.cost)) best = c;
      // The same size with sections split to fill their columns, when that wins.
      const f = !print && columns > 1 ? trySize(font, columns, false, true) : null;
      if (f?.glued?.size && (!best || f.cost < best.cost)) best = f;
    }
  }
  if (!best && print) return null;
  if (!best) {
    for (let font = floor - 1; font >= o.minFont - 1e-6; font -= o.step) {
      const c = trySize(font, 1);
      if (c) {
        best = c;
        break;
      }
    }
  }
  if (!best) {
    const fallback = stageFit(sections, frame, o, true, extra, n);
    return { ...fallback, over: true };
  }
  // Compare at the winning size so phrase boundaries never shrink the
  // text or cost an extra page. Shared screens use the same source units.
  let byPhrase = false;
  if (phrases.some(p => p.size)) {
    for (const columns of o.columns) {
      if (columns > best.columns) continue;
      for (const fill of columns > 1 ? [false,true] : [false]) {
        const c = trySize(best.font, columns, false, fill, true);
        if (!c || (fill && !c.glued?.size) || c.pages > best.pages || c.cost > best.cost) continue;
        best = c;
        byPhrase = true;
      }
    }
  }
  if (best.columns > 1 && (byPhrase ? musical : midpoints).some(Boolean))
    best = trySize(best.font, best.columns, true, best.fill, byPhrase)!;
  balance(best, breaks);
  return best;
}

function paperCost(pages: number, font: number, o: FitOptions) {
  // A song's own page count (fill): any count up to it is fine, the larger text wins.
  return (pages > (o.maxPages ?? Infinity) ? 10000 : 0) + (font < o.readable ? 1000 : 0) + (o.fill ? 0 : pages * 100) - font;
}

// Keep print's normal fit, including its stanza and paper-size rules. Try
// wrapping whole words only when it can save paper or rescue a failed fit.
export function paperFit(
  sections: Section[],
  frame: Frame,
  o: FitOptions,
  extra?: Extra,
  n: Notation = PLAIN,
): Fit & { flow?: Flow } {
  // Anchored parts need the common measure ruler even on a single page.
  if (sections.some(s => s.lanes?.some(l => l.anchor !== undefined && s.lines.includes(l.lines[0])))) {
    const joined = splitFit(sections, frame, o, false, extra, n, true);
    if (joined) return joined;
  }
  const normal = fit(sections, frame, o, extra);
  if (!normal.over && normal.pages <= 1 && normal.font >= o.readable) return normal;
  const k = o.chordScale ?? 1,
    source = blocks(sections, false, k),
    shapes = shapesOf(sections, n, k);
  const width = contentWidth(frame);
  const floor = normal.over ? o.minFont : Math.min(o.readable, normal.font);
  let best: Candidate | undefined;
  for (const columns of o.columns) {
    if (columns === 1 && !normal.over) continue;
    const col = (width - (columns - 1) * frame.gutter) / columns;
    for (let font = o.maxFont; font >= floor - 1e-6; font -= o.step) {
      const row = font * o.lineHeight, tcol = textWidth(col, font, o.charWidth, frame),
        cap = Math.floor(tcol / (font * o.charWidth));
      if (cap < 1) continue;
      const flow: Flow = new Map();
      let smallest = font;
      const bs = source.map((b) => {
        let rows = b.section.name ? ROWS.header : 0;
        for (const l of b.section.lines) {
          if (l.kind === 'blank') {
            rows += ROWS.blank;
            continue;
          }
          if (l.kind === 'note') {
            rows += stageNoteRows(l.text, font, tcol, o.charWidth);
            continue;
          }
          const parts = flow.get(l) ?? slices(shapes.get(l)!, cap);
          flow.set(l, parts);
          for (const part of parts) {
            smallest = Math.min(smallest, font * part.scale);
            rows += part.chordRow ? 1 + k : l.kind === 'chords' ? k : 1;
          }
        }
        // pack() already knows the height of every wrapped line here.
        rows += kantOver({ kants: b.kants, rows }, frame.kant ?? 0);
        return { ...b, rows: rows + (extra ? extra(b, col) / row : 0), notes: [], kants: [], chars: b.section.name.length };
      });
      if (smallest < o.minFont - 0.01 && !normal.over) continue;
      const placed = pack(bs, frame, font, columns, o);
      if (!placed || (placed[0]?.page ?? 0) > 0) continue;
      const pages = (placed.at(-1)?.page ?? 0) + 1;
      if (pages > normal.pages) continue;
      // A song's own page count fills its pages with whole lines; wrap only to rescue a failed fit.
      if (o.fill && !normal.over) continue;
      if (pages === normal.pages && !(normal.over && normal.split) && (font <= normal.font || normal.font >= o.readable)) continue;
      const later = (frame.height - 2 * frame.margin) / row,
        firsts = firstRows(frame, row, later, columns, col);
      // Prefer readable type, falling below the target only to meet maxPages.
      const over = o.maxPages !== undefined && pages > o.maxPages;
      const cost = paperCost(pages, font, o);
      if (!best || cost < best.cost)
        best = { blocks: bs, placed, font, columns, pages, height: frame.height, flow, firsts, later, over, split: false, cost };
    }
  }
  if (!best) {
    // An unsplittable stanza can leave a title-only page or overflow the
    // minimum-font fallback. An extra page is preferable to missing music.
    if (normal.placed[0]?.page > 0 || (normal.over && !pack(normal.blocks, frame, normal.font, normal.columns, o, extra))) {
      return splitFit(sections, frame, o, false, extra, n, true) ?? normal;
    }
    return normal;
  }
  balance(best);
  return best;
}
