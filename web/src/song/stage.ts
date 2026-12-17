// Layout for the stage and for print sheets that need wrapping. Keep the original Line objects (ink keys, source rows
// and chord token indices) even when a row needs several visual lines.
import { blocks, fit, pack, ROWS, type Block, type Extra, type Fit, type FitOptions, type Frame, type Placed } from './layout.ts';
import { spread, retext, type Spread } from './anchor.ts';
import { showChord, PLAIN, type Notation } from './display.ts';
import { tokenize, bareToken } from './chord.ts';
import { sameHead, type Line, type Section } from './parse.ts';

export interface Slice {
  start: number;
  end: number;
  scale: number;
  chordRow: boolean;
}
export type Flow = Map<Line, Slice[]>;
// On wide screens a single strip can share the title row.
export interface StageFrame extends Frame {
  stripWidth?: number;
}
export function stageHeader(frame: StageFrame, row: number) {
  const title = frame.headRows * row,
    grips = frame.headExtra ?? 0;
  return frame.stripWidth ? Math.max(title, grips) : title + grips;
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
  lyric?: string;
  marks?: Pick<Spread['chords'][number], 'col' | 'text'>[];
}

function shapesOf(sections: Section[], n: Notation) {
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
        const sp = spread(l.chords, l.lyric, (t) => retext(t, (b) => showChord(b, n)));
        shapes.set(l, { width: sp.width, lyric: sp.lyric, marks: sp.chords });
      } else if (l.kind === 'lyric') shapes.set(l, { width: l.lyric.length, lyric: l.lyric });
      else if (l.kind === 'chords') {
        let width = l.chords.length;
        for (const t of tokenize(l.chords))
          if (t.chord) {
            const bare = bareToken(t.text);
            width += showChord(bare, n).length - bare.length;
          }
        shapes.set(l, { width });
      } else if (l.kind === 'label') shapes.set(l, { width: l.text.length });
    }
  }
  return shapes;
}

// Cut through whitespace between words, never through an overlying token.
// A slightly wide row or an indivisible token can shrink locally.
export function slices(s: Shape, cap: number): Slice[] {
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
  first: number;
  later: number;
  cost: number;
}

// Redistribute whole blocks across the available slots. Minimise squared
// unused height so a tiny tail does not get a screen to itself.
function balance(c: Candidate) {
  const bs = c.blocks,
    n = bs.length,
    slots = c.pages * c.columns;
  if (slots < 2 || n > 160 || slots > n + 3) return;
  let costs = [0];
  const cuts: number[][] = [];
  for (let slot = 0; slot < slots; slot++) {
    const cap = slot < c.columns ? c.first : c.later;
    const next = Array(n + 1).fill(Infinity),
      cut: number[] = [];
    for (let i = 0; i < costs.length; i++) {
      if (!Number.isFinite(costs[i])) continue;
      let h = 0;
      for (let j = i; j <= n; j++) {
        if (j > i) h += bs[j - 1].rows + (j > i + 1 ? ROWS.gap : 0);
        if (h > cap + 1e-6) break;
        // Only allow empty slots at the end or under a very tall title.
        if (j === i && i < n && (slot >= c.columns || bs[i].rows <= cap)) continue;
        const cost = costs[i] + (cap - h) ** 2;
        if (cost < next[j]) {
          next[j] = cost;
          cut[j] = i;
        }
      }
    }
    costs = next;
    cuts.push(cut);
  }
  if (!Number.isFinite(costs[n])) return;
  let end = n;
  for (let slot = slots - 1; slot >= 0; slot--) {
    const start = cuts[slot][end];
    let y = 0;
    for (let i = start; i < end; i++) {
      c.placed[i] = { block: i, page: Math.floor(slot / c.columns), col: slot % c.columns, y };
      y += bs[i].rows + ROWS.gap;
    }
    end = start;
  }
}

export function stageFit(
  sections: Section[],
  frame: StageFrame,
  o: FitOptions,
  scroll: boolean,
  extra?: Extra,
  n: Notation = PLAIN,
): StageFit {
  const source = blocks(sections),
    shapes = shapesOf(sections, n);
  const width = frame.width - 2 * frame.margin;
  const floor = Math.ceil(o.readable * 0.85);
  function trySize(font: number, columns: number): Candidate | null {
    const col = (width - (columns - 1) * frame.gutter) / columns;
    const cap = Math.max(1, Math.floor(col / (font * o.charWidth)));
    if (columns > 1 && cap < 24) return null;
    const row = font * o.lineHeight;
    const later = (frame.height - 2 * frame.margin - 46) / row;
    const head = stageHeader(frame, row) / row;
    const first = later - head;
    const flow: Flow = new Map();
    const bs: Block[] = [],
      placed: Placed[] = [];
    let page = 0,
      column = 0,
      y = 0,
      wraps = 0,
      compressed = 0,
      count = 0;
    for (const b of source) {
      const lines = b.section.lines;
      const sizes = lines.map((l) => {
        if (l.kind === 'blank') return ROWS.blank;
        if (l.kind === 'note') return stageNoteRows(l.text, font, col, o.charWidth);
        const shape = shapes.get(l)!;
        const parts = flow.get(l) ?? slices(shape, cap);
        flow.set(l, parts);
        count++;
        wraps += parts.length - 1;
        compressed += parts.reduce((sum, p) => sum + 1 - p.scale, 0);
        return parts.reduce((sum, p) => sum + (p.chordRow ? 2 : 1), 0);
      });
      const heading = b.section.name ? ROWS.header : 0;
      const strip = extra ? extra(b, col) / row : 0;
      let from = 0,
        part = 0,
        remaining = sizes.reduce((a, h) => a + h, 0);
      do {
        const above = heading + (part ? 0 : strip);
        let to = lines.length,
          h = remaining + above;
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
            if (lines[i].kind === 'tab' && lines[i + 1]?.kind === 'tab') continue;
            const distance = Math.abs(used - target) - (lines[i].kind === 'blank' ? 2 : 0);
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
        if (!scroll && y + (y ? ROWS.gap : 0) + h > (page ? later : first)) {
          if (++column >= columns || (!page && h > first)) {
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
        bs.push({ ...b, section, rows: h, keys: b.keys?.slice(from, to), part, inkOcc: b.occ, at: part ? undefined : b.at });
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
      (1 + density * 0.65 + (bs.length - source.length) * 0.035);
    return {
      blocks: bs,
      placed,
      font,
      columns,
      pages,
      height,
      flow,
      first,
      later,
      over: false,
      split: bs.length > source.length,
      cost,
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
    }
  }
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
  balance(best);
  return best;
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
  const normal = fit(sections, frame, o, extra);
  if (!normal.over && normal.pages <= 1 && normal.font >= o.readable) return normal;
  const source = blocks(sections),
    shapes = shapesOf(sections, n);
  const width = frame.width - 2 * frame.margin;
  const floor = normal.over ? o.minFont : Math.min(o.readable, normal.font);
  let best: Candidate | undefined;
  for (const columns of o.columns) {
    if (columns === 1 && !normal.over) continue;
    const col = (width - (columns - 1) * frame.gutter) / columns;
    for (let font = o.maxFont; font >= floor - 1e-6; font -= o.step) {
      const row = font * o.lineHeight,
        cap = Math.floor(col / (font * o.charWidth));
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
            rows += stageNoteRows(l.text, font, col, o.charWidth);
            continue;
          }
          const parts = flow.get(l) ?? slices(shapes.get(l)!, cap);
          flow.set(l, parts);
          for (const part of parts) {
            smallest = Math.min(smallest, font * part.scale);
            rows += part.chordRow ? 2 : 1;
          }
        }
        // pack() already knows the height of every wrapped line here.
        return { ...b, rows: rows + (extra ? extra(b, col) / row : 0), notes: [], chars: b.section.name.length };
      });
      if (smallest < o.minFont - 0.01 && !normal.over) continue;
      const placed = pack(bs, frame, font, columns, o);
      if (!placed || (placed[0]?.page ?? 0) > 0) continue;
      const pages = (placed.at(-1)?.page ?? 0) + 1;
      if (pages > normal.pages) continue;
      if (pages === normal.pages && !(normal.over && normal.split) && (font <= normal.font || normal.font >= o.readable)) continue;
      const later = (frame.height - 2 * frame.margin) / row,
        first = later - stageHeader(frame, row) / row;
      // Prefer readable type, falling below the target only to meet maxPages.
      const over = o.maxPages !== undefined && pages > o.maxPages;
      const cost = (over ? 10000 : 0) + (font < o.readable ? 1000 : 0) + pages * 100 - font;
      if (!best || cost < best.cost)
        best = { blocks: bs, placed, font, columns, pages, height: frame.height, flow, first, later, over, split: false, cost };
    }
  }
  if (!best) return normal;
  balance(best);
  return best;
}
