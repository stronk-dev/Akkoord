// Render-only projections. The band's source, parsed rows and timing never
// acquire the extra systems needed to play a riff or wrap a shared measure.
import { FILL, spread, retext, type Spread } from './anchor.ts';
import { isBarMark } from './chord.ts';
import { showChord, type Notation } from './display.ts';
import { roomy } from './layout.ts';
import { rowOf, sameHead, type Line, type Section } from './parse.ts';
import { alignStaff, staffGroups, type Staff } from './staff.ts';

/** Use the parsed definition, even when it was folded in its own section
 * or omitted by Order. Only a displayed reference gets a copy. */
export function expandParts(sections: Section[], source: Section[]) {
  if (!sections.some(s => s.lanes?.some(l => l.definitionRow !== undefined))) return sections;
  const defs = new Map(source.flatMap(s => (s.lanes ?? []).map(l => [l.row, { lane: l, title: s.name }] as const)));
  return sections.map(s => {
    const visible = new Set(s.lines), after = new Map<Line, Line[]>();
    const lanes = s.lanes?.map(l => {
      const def = l.definitionRow === undefined ? undefined : defs.get(l.definitionRow);
      if (!def || !visible.has(l.lines[0])) return l;
      const copy = def.lane.lines.slice(1).map(line => ({...line}));
      after.set(l.lines[0], copy);
      return {...l, remark: `${l.ref} ×${l.times ?? 1} · zoals ${def.title || 'eerder'}`, lines: [...l.lines, ...copy]};
    });
    if (!after.size) return s;
    const lines = s.lines.flatMap(l => [l, ...(after.get(l) ?? [])]);
    return sameHead(s, {...s, lanes, lines});
  });
}

export interface Aligned {
  staff?: Staff;
  pair?: Spread;
}
export interface Stack {
  to: number;
  head: number;
  width: number;
  cuts: number[];
  rows: Map<Line, Aligned>;
}

/** Columns of measure starts and the closing bar. Without written bars,
 * one chord per measure is only a match if the count agrees. */
function barColumns(sp: Spread, count: number) {
  const bars = sp.chords.filter(t => isBarMark(t.text)).map(t => t.col);
  if (!bars.length) {
    const chords = sp.chords.filter(t => t.chord);
    if (chords.length === count) return [0, ...chords.slice(1).map(c => c.col), sp.width];
    return [0, sp.width];
  }
  if (bars[0] !== sp.chords[0].col) bars.unshift(0);
  if (bars.at(-1) !== sp.chords.at(-1)?.col) bars.push(sp.width);
  return bars;
}

/** Add the same room to the words as to their chord anchors. FILL keeps
 * the lyric's original edit offsets and is never part of a saved line. */
function alignPair(sp: Spread, from: number[], to: number[]) {
  let pad = 0;
  for (let i = 0; i < from.length; i++) {
    const extra = to[i] - from[i] - pad;
    if (!extra) continue;
    const col = from[i] + pad;
    for (const token of sp.chords) if (token.col >= col) token.col += extra;
    if (col < sp.lyric.length && i < from.length - 1) {
      sp.lyric = sp.lyric.slice(0, col) + FILL.repeat(extra) + sp.lyric.slice(col);
    }
    pad += extra;
  }
  sp.width = Math.max(sp.lyric.length, ...sp.chords.map(t => t.col + t.text.length));
  return sp;
}

/** One horizontal ruler for a chord/lyric row and the visible parts under
 * it. Never cut a system at a bar that a string or another part lacks. */
export function partStacks(s: Section, n: Notation, k: number) {
  const stacks = new Map<number, Stack>();
  if (!s.lanes?.some(l => l.anchor !== undefined)) return stacks;
  const labels = new Map(s.lanes.map(l => [l.lines[0], l]));
  for (const [i, line] of s.lines.entries()) {
    if (line.kind !== 'pair' && line.kind !== 'chords') continue;
    const anchor = rowOf.get(line);
    if (anchor === undefined) continue;
    const systems: { lines: Line[]; staff: Staff; bars: number[] }[] = [];
    const pairs = new Map<Line, Spread>();
    const addPair = (l: Line) => {
      if ('chords' in l) pairs.set(l, spread(l.chords, l.kind === 'pair' ? l.lyric : '', roomy(t => retext(t, b => showChord(b, n)), k)));
    };
    addPair(line);
    let to = i + 1;
    while (to < s.lines.length) {
      const lane = labels.get(s.lines[to]);
      if (!lane || lane.anchor !== anchor || !lane.lines.every((l,j) => s.lines[to+j] === l)) break;
      const groups = staffGroups(lane.lines);
      if (groups.some(g => !g.staff) || lane.lines.some(l => l.kind === 'note')) break;
      for (const l of lane.lines) addPair(l);
      for (const g of groups) {
        const staff = g.staff!, strings = staff.rows.filter(r => !r.annot);
        const end = Math.max(...strings.map(r => r.end)) - 1;
        const bars = [staff.head, ...staff.cuts, end];
        systems.push({ lines: lane.lines.slice(g.from, g.to), staff, bars });
      }
      to += lane.lines.length;
    }
    if (to === i + 1) continue;
    const count = systems.length ? systems[0].bars.length - 1 : 0;
    const text = [...pairs].map(([l, sp]) => ({l, sp, bars: barColumns(sp, count)}));
    const tracks = [...systems, ...text];
    const head = Math.max(...tracks.map(a => a.bars[0]));
    const shared = Math.min(...tracks.map(a => a.bars.length));
    const grid = [head];
    for (let j = 1; j < shared; j++) grid.push(grid[j-1] + Math.max(...tracks.map(a => a.bars[j] - a.bars[j-1])));
    const rows = new Map<Line, Aligned>();
    let width = 0;
    for (const sys of systems) {
      const staff = alignStaff(sys.staff, sys.bars.slice(0, shared), grid);
      width = Math.max(width, staff.width);
      for (const l of sys.lines) rows.set(l, {staff});
    }
    for (const {l, sp, bars} of text) {
      const pair = alignPair(sp, bars.slice(0, shared), grid);
      width = Math.max(width, pair.width);
      rows.set(l, {...rows.get(l), pair});
    }
    stacks.set(i, {to, head, width, cuts: grid.slice(1, -1), rows});
  }
  return stacks;
}
