// Vorm: the band's sheet with less text (W78). A drummer, or anyone reading a
// song cold, keeps the road map: section heads with ×N and the written bars,
// bar lines, shared rhythm directions, labels, notes and kanttekeningen, the
// reader's own drum rows and lane, and one sung line per section as a cue.
// Chord names and the other sung lines are left off. Render-only: the band's
// source, parsed rows and timing are never changed.
//
// Page turns stay the band's: vormPages lays the band's sheet out first and
// projects each of its pages on its own, so "vanaf het tweede refrein" and the
// pedal mean the same line for everyone on the same screen or paper.
import { hasRhythm, isBarMark, rhythmMark, tokenize } from './chord.ts';
import { gridLine } from './gridline.ts';
import { drumRow } from './lanes.ts';
import { inkIdentity, lineKeys, type Block, type Fit } from './layout.ts';
import { kantsOn, rowOf, sameHead, sectionKants, type Kant, type Line, type Section } from './parse.ts';
import { timesOf } from './autoscroll.ts';

/** Beats in the count-in: one bar, as the click counts it (Time: 6/8 → 6, else 4). */
export function vormNote(time: string | undefined): { key: string; vars: Record<string, string> } {
  const beats = /^\s*(\d{1,2})\s*\//.exec(time ?? '')?.[1];
  const n = beats && +beats > 0 ? +beats : 4;
  return { key: 'set.readingVormNote', vars: { n: String(n) } };
}

const REPEAT = /^(?:[x×]\d{1,2}|\d{1,2}[x×]|\([x×]?\d{1,2}[x×]?\))$/i;
/** A line on the measure grid: bar marks or a shared rhythm direction. */
const gridded = (chords: string) => hasRhythm(chords) || tokenize(chords).some(t => t.text.includes('|') || isBarMark(t.text));
/** Bar marks, beats, repeats and directions stay in their columns; chord names become space. */
function skeleton(chords: string): string {
  return chords.replace(/\S+/g, t => rhythmMark(t) || /^[|:.%]+$/.test(t) || REPEAT.test(t) ? t : t.replace(/[^|:]/g, ' '));
}
const sung = (l: Line) => l.kind === 'lyric' ? !!l.lyric.trim() : l.kind === 'pair' && !!l.lyric.trim();

/** Measures a section takes as written, × its header's repeat; null when any chord line has no bar marks. */
export function writtenBars(s: Section): number | null {
  const lanes = new Set(s.lanes?.flatMap(l => l.lines));
  let n = 0, any = false;
  for (const l of s.lines) {
    if (lanes.has(l)) continue;
    if (l.kind === 'lyric' && l.lyric.trim()) return null;
    if (l.kind !== 'pair' && l.kind !== 'chords') continue;
    if (!l.chords.trim()) { if (l.kind === 'pair' && l.lyric.trim()) return null; continue }
    const g = gridLine(l.chords);
    if (!g) return null;
    n += g.measures.length * g.times;
    any = true;
  }
  return any && n > 0 ? n * timesOf(s) : null;
}

export interface VormCtx {
  /** The sung lines that stay: each section's first. */
  cues: Set<Line>;
  /** A section's first line → what its head adds ("8 maten"). */
  heads: Map<Line, string>;
}

/** Context from the whole sheet, so a page piece knows which of its lines open the section. */
export function vormContext(sections: Section[]): VormCtx {
  const cues = new Set<Line>(), heads = new Map<Line, string>();
  for (const s of sections) {
    const first = s.lines.find(sung);
    if (first) cues.add(first);
    const lead = s.lines.find(l => l.kind !== 'blank'), bars = writtenBars(s);
    if (lead && bars) heads.set(lead, `${bars} ${bars === 1 ? 'maat' : 'maten'}`);
  }
  return { cues, heads };
}

const copyRow = (from: Line, to: Line, shift = 0) => { const r = rowOf.get(from); if (r !== undefined) rowOf.set(to, r + shift) };

/** One section (or a piece of one) as Vorm. */
function project(s: Section, ctx: VormCtx): Section {
  const laneLines = new Set((s.lanes ?? []).flatMap(l => l.lines.filter(x => s.lines.includes(x))));
  const id = inkIdentity.get(s);
  const out: { line: Line; at: number; own: boolean; added?: boolean }[] = [];
  s.lines.forEach((l, i) => {
    // The reader's lane and drum rows keep their identity: the measure grid matches them by object.
    if (laneLines.has(l)) { out.push({ line: l, at: i, own: true }); return }
    if (l.kind === 'tab') { if (drumRow.test(l.text)) out.push({ line: l, at: i, own: true }); return }
    if (l.kind === 'label') { out.push({ line: { ...l }, at: i, own: false }); copyRow(l, out.at(-1)!.line); return }
    if (l.kind === 'note') { out.push({ line: { ...l }, at: i, own: false }); copyRow(l, out.at(-1)!.line); return }
    if (l.kind === 'blank') return;
    const cue = ctx.cues.has(l);
    if (l.kind === 'lyric') { if (cue) { out.push({ line: { ...l }, at: i, own: false }); copyRow(l, out.at(-1)!.line) } return }
    // A lane anchored to a line with bars stays on that measure grid; without bars it stands on its own.
    const grid = gridded(l.chords);
    let line: Line | undefined;
    if (l.kind === 'chords') { if (grid) { line = { kind: 'chords', chords: skeleton(l.chords) }; copyRow(l, line) } }
    else if (cue && grid) { line = { kind: 'pair', chords: skeleton(l.chords), lyric: l.lyric }; copyRow(l, line) }
    else if (cue) { line = { kind: 'lyric', lyric: l.lyric }; copyRow(l, line, 1) }
    else if (grid) { line = { kind: 'chords', chords: skeleton(l.chords) }; copyRow(l, line) }
    if (line) out.push({ line, at: i, own: false });
  });
  // Kanttekeningen: a brace spans what is left of its lines; with none left, the note stays as a note.
  const notes: { at: number; text: string }[] = [];
  for (const k of sectionKants(s.lines)) {
    const from = s.lines.indexOf(k.from), to = s.lines.indexOf(k.to);
    const covered = out.filter(o => !o.own && o.at >= from && o.at <= to);
    if (!covered.length) { if (!out.some(o => o.own && o.at >= from && o.at <= to)) notes.push({ at: to, text: k.text }); continue }
    const moved: Kant = { ...k, from: covered[0].line, to: covered.at(-1)!.line };
    for (const c of covered) kantsOn.set(c.line, [...(kantsOn.get(c.line) ?? []), moved]);
  }
  for (const n of notes) {
    const before = out.findIndex(o => o.at > n.at);
    const note = { line: { kind: 'note' as const, text: n.text }, at: n.at, own: false, added: true };
    if (before < 0) out.push(note); else out.splice(before, 0, note);
  }
  const lines = out.map(o => o.line);
  const continued = / \(vervolg\)$/.test(s.name);
  const lead = s.lines.find(l => l.kind !== 'blank'), extra = !continued && lead ? ctx.heads.get(lead) : undefined;
  const remark = [s.remark, extra].filter(Boolean).join(' · ') || undefined;
  const section = sameHead(s, { ...s, lines, remark });
  if (remark === undefined) delete section.remark;
  if (id) inkIdentity.set(section, { ...id, keys: out.map(o => o.added ? '' : id.keys[o.at] ?? '') });
  return section;
}

/** The sections as Vorm. Pass the context of the whole sheet when these are pieces of it. */
export function vormSections(sections: Section[], ctx: VormCtx = vormContext(sections)): Section[] {
  return sections.map(s => project(s, ctx));
}

type Slices = Map<Line, { start: number }[]>;
/** A placed block of the band's fit as a section of its own, with its ink identity. A wrapped staff
 *  repeats its label and rows as layout copies (a slice that starts past 0): Vorm lays its own lines
 *  out again, so only the source lines go in. */
function pieceOf(b: Block, flow?: Slices): Section {
  const s = b.section, keys = b.keys ?? lineKeys(s.lines);
  const own = s.lines.map((l, i) => [l, i] as const).filter(([l]) => !((flow?.get(l)?.[0]?.start ?? 0) > 0));
  const piece = sameHead(s, { ...s, lines: own.map(([l]) => l) });
  inkIdentity.set(piece, { name: b.name ?? s.name, occ: b.part ? b.inkOcc ?? b.occ : b.occ, keys: own.map(([, i]) => keys[i] ?? '') });
  return piece;
}

/**
 * Vorm laid out on the band's pages: every page of `band` holds the same band
 * lines, projected, at the band's size. `refit` lays out one page's sections
 * (page > 0: without the title head) at that size.
 */
export function vormPages<F extends Fit>(band: F, ctx: VormCtx, refit: (sections: Section[], page: number) => F): F {
  const blocks: Block[] = [], placed: Fit['placed'] = [];
  let flow: Map<unknown, unknown> | undefined, page = 0;
  for (let p = 0; p < band.pages; p++) {
    const on = band.placed.filter(x => x.page === p);
    if (!on.length) { page++; continue }
    const src = on.map(x => band.blocks[x.block]);
    const g = refit(vormSections(src.map(b => pieceOf(b, (band as { flow?: Slices }).flow)), ctx), p);
    const gf = (g as { flow?: Map<unknown, unknown> }).flow;
    if (gf) { flow ??= new Map(); for (const [k, v] of gf) flow.set(k, v) }
    for (const q of g.placed) {
      const b = g.blocks[q.block], from = src[b.seq ?? 0];
      // The band's section index, occurrence and timing: a tap or Samen finds the same section.
      blocks.push({ ...b, seq: from.seq, occ: from.occ, inkOcc: from.inkOcc, name: from.name, at: b.part ? undefined : from.at, part: from.part || b.part });
      placed.push({ ...q, block: blocks.length - 1, page: page + q.page });
    }
    page += Math.max(1, g.pages);
  }
  return { ...band, blocks, placed, pages: page, ...(flow ? { flow } : {}) };
}
