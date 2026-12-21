// The Aanvullen proposal (docs/AANVULLEN.md §5.2, §7 A2 and A4). Pure, no
// DOM. One proposal for the whole song (or a narrowed part): a list of
// changes, each a rewritten row or an added field, with a confidence and a
// reason. The person takes or leaves each change; the text with the taken
// changes is saved as one revision. The text stays the source of truth: the
// proposal and its confidence never go into it.
//
// Fed by the text itself (A4, §4.6): bar lines on chord-only rows and tab
// staves from Tempo: plus the line and word times, or counted from Tempo:,
// Time: and Duration: (song/barlines.ts writeBars), and Time: when it is
// missing. And by the sources the person brought in (A8, A9, fill.ts): a
// chord chart (the catalogue or pasted) for sections without chords, words
// (LRCLIB or pasted) for sections without words. Each source kind is a group
// whose source can be swapped per section; a chart that sounds higher offers
// its shapes with Capo: as one switch; a doubtful chart makes every one of its
// changes Nakijken. Where a source writes a row, bar lines for that row are
// proposed separately. Paired rows must preserve the columns of the chords.
//
// An uncertain change (Nakijken) carries a question mark and starts
// unchecked. Saving the selection creates one revision.

import { levelOf, type Level } from '../music/downbeat.ts';
import { sheetGaps, type GapScope } from './gaps.ts';
import { pairedBars } from './pairedBars.ts';
import { lineKinds, parseSong } from './parse.ts';
import { textInputs, writeBars, type Bar, type BarInputs, type BarResult, type BarScope, type BarSource } from './barlines.ts';
import { withText } from './takeinputs.ts';
import { chordsIntoText, textIntoChords, type ChordChart, type FillEdit, type FillResult } from './fill.ts';
import type { Imported } from './import.ts';
import type { Verdict } from './plausible.ts';

export type ChangeKind = 'bars' | 'field' | 'chords' | 'lyrics';

export interface Change {
  /** Stable within one proposal: the kind and the first source row. */
  id: string;
  kind: ChangeKind;
  /** Index in song.sections, or -1 for a field of the song. */
  section: number;
  /** The section's name ("" for a field or an unnamed section). */
  where: string;
  /** Source rows [from, to) replaced by `after`; an added field has from === to. */
  from: number;
  to: number;
  before: string[];
  after: string[];
  level: Level;
  /** One short reason for the card. */
  why: string;
  /** Taken unless the person leaves it: every change that is not Nakijken. */
  take: boolean;
  /** The bars of a bar-line change, or a mark per placed chord or unsure line of a source change, for the inline marks. */
  bars?: Bar[];
  /** Bar marks only, with every chord still over the same word. */
  paired?: boolean;
  /** Where a source change came from, short ("Chordonomicon", "LRCLIB", "Geplakt"). */
  source?: string;
  /** Words under a chord grid: offer to remove its bar marks. */
  dropsBars?: boolean;
  /** Alternate rows for explicit removal only. */
  withoutBars?: string[];
  /** A tool's change (Gereedschap, song/tools.ts): the label part of its tool ("Gewist: akkoorden", "Getransponeerd +2"). */
  tool?: string;
}

/** A chord chart the person brought in: a catalogue chart or a pasted one. */
export interface ChordSource { id: string; label: string; chart: ChordChart }
/** Words the person brought in: an LRCLIB record or pasted words. */
export interface TextSource { id: string; label: string; lyrics: Imported | string }

/**
 * The sources of one proposal. `pick` is the source of the whole group;
 * `bySection` swaps it for single sections (index in song.sections → id).
 */
export interface Sources {
  includePaired?: boolean;
  /**
   * Bar lines from a take (A6, takeanalysis.ts) or Meetikken (A7) instead of
   * the text's own times: the inputs on that source's clock, what was used (the
   * plan line's words) and the source's name ("Uit de opname · take 12 mei").
   */
  bars?: { inputs: BarInputs; used: string[]; label: string };
  chords?: { list: ChordSource[]; pick: string; bySection?: Record<number, string>; shapes?: boolean };
  text?: { list: TextSource[]; pick: string; bySection?: Record<number, string> };
}

/** P29's verdict on a chart in use. A doubtful chart makes every change of it Nakijken. */
export interface ChartCheck { source: string; verdict: Verdict; text: string; shift: number; doubt: boolean }

/** The piece a source card offers: shown only when sheetGaps says it is missing in scope. */
export type Card = 'chords' | 'lyrics';

/** A row left as it is, with its reason. */
export interface Kept { section: number; where: string; row: number; level: Level; why: string }

export interface Proposal {
  /** The text the proposal was made from. */
  base: string;
  changes: Change[];
  kept: Kept[];
  /** Where the bars came from. */
  source: BarSource;
  meter: BarResult['meter'];
  /** What the plan line says was used. */
  used: string[];
  /** Pieces that are missing in scope but not in this proposal (A8 and later). */
  later: string[];
  /** Source cards to offer: what is missing in scope and needs a source the person picks. */
  cards: Card[];
  pairedOffer?: number;
  pairedSkipped?: number;
  /** The chord sources in use: P29's verdicts, the capo shapes (when every chart in use has the same), parts no section took. */
  chords?: { checks: ChartCheck[]; shapes?: { capo: number; label: string; on: boolean }; unused: string[] };
  /** The word sources in use: stanzas no section took. */
  text?: { unused: string[] };
}

export type Scope = GapScope & BarScope;

const PIECE_NL: Record<string, string> = {
  sections: 'secties', lyrics: 'tekst', chords: 'akkoorden', positions: 'akkoordposities',
  key: 'toonsoort', tempo: 'tempo', lineTimes: 'regeltijden', wordTimes: 'woordtijden', tab: 'tab',
};

/** The row where a new field goes: after Tempo:, else after the last field above the first section, else on top. */
function fieldRow(src: string): number {
  const kinds = lineKinds(src);
  let last = -1, tempo = -1;
  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i];
    if (k.kind === 'header') break;
    if (k.kind === 'chord' || k.kind === 'text' || k.kind === 'tab') break;
    if (k.kind === 'kv' || k.kind === 'grip' || k.kind === 'link') {
      last = i;
      if (k.kind === 'kv' && /^(tempo|bpm)$/i.test(k.key.trim())) tempo = i;
    }
  }
  return (tempo >= 0 ? tempo : last) + 1;
}

const shortName = (label: string) => label.split(' · ')[0] || label;
const DOUBT: ReadonlySet<Verdict> = new Set(['twijfelachtig', 'past niet']);

/** A change of a source (fill.ts FillEdit); a doubtful chart makes it Nakijken. */
export function fromEdit(e: FillEdit, source: string, doubt: boolean): Change {
  const level = doubt ? 'Nakijken' : e.level, take = doubt ? false : e.taken;
  const id = e.kind === 'field' ? `field:${e.after[0].split(':')[0].trim().toLowerCase()}` : `${e.kind}:${e.from}${e.from === e.to ? '+' : ''}`;
  const bars = doubt ? e.bars.map(b => ({ ...b, level: 'Nakijken' as Level })) : e.bars;
  return {
    id, kind: e.kind, section: e.section, where: e.where, from: e.from, to: e.to, before: e.before, after: e.after,
    level, why: e.why, take, bars, source,
    ...(e.dropsBars ? { dropsBars: true, withoutBars: e.withoutBars } : {}),
  };
}

/** Runs of one source kind: the group's source, and a source per swapped section. */
function runs<T extends { id: string }>(s: { list: T[]; pick: string; bySection?: Record<number, string> }, scope: Scope): { src: T; scope: Scope; skip: Set<number> }[] {
  const find = (id: string) => s.list.find(x => x.id === id);
  const swapped = Object.entries(s.bySection ?? {}).flatMap(([i, id]) => (id !== s.pick && find(id) ? [[+i, find(id)!] as [number, T]] : []));
  const skip = new Set(swapped.map(x => x[0]));
  const out: { src: T; scope: Scope; skip: Set<number> }[] = [];
  const def = find(s.pick);
  if (def) out.push({ src: def, scope, skip });
  for (const [i, src] of swapped) if (!scope.sections || scope.sections.includes(i)) out.push({ src, scope: { ...scope, sections: [i] }, skip: new Set() });
  return out;
}

function chordChanges(src: string, scope: Scope, s: NonNullable<Sources['chords']>): { changes: Change[]; info: NonNullable<Proposal['chords']> } {
  const done = runs(s, scope).map(r => ({ ...r, res: chordsIntoText(src, r.src.chart, { scope: r.scope }) }));
  const edits = (r: (typeof done)[number], list: FillEdit[]) => list.filter(e => e.kind === 'field' || !r.skip.has(e.section));
  const active = done.filter(r => edits(r, r.res.edits).length);
  // The capo shapes are one switch when every chart in use offers the same capo.
  const capo = active[0]?.res.shapes?.capo;
  const shapes = active.length && capo && active.every(r => r.res.shapes?.capo === capo) ? { capo, label: active[0].res.shapes!.label, on: !!s.shapes } : undefined;
  const changes: Change[] = [], checks: ChartCheck[] = [];
  let field = false;
  for (const r of done) {
    const c = r.res.check;
    const doubt = !!c && DOUBT.has(c.verdict);
    if (c && edits(r, r.res.edits).length) checks.push({ source: r.src.label, verdict: c.verdict, text: c.text, shift: c.shift, doubt });
    const list = shapes?.on && r.res.shapes ? edits(r, r.res.shapes.edits).filter(e => e.kind !== 'field' || !field) : edits(r, r.res.edits);
    for (const e of list) { if (e.kind === 'field') field = true; changes.push(fromEdit(e, shortName(r.src.label), doubt)) }
  }
  const unused = [...new Set(done.filter(r => r.src.id === s.pick).flatMap(r => r.res.unused))];
  return { changes, info: { checks, shapes, unused } };
}

function textChanges(src: string, scope: Scope, s: NonNullable<Sources['text']>): { changes: Change[]; info: NonNullable<Proposal['text']> } {
  const changes: Change[] = [];
  let unused: string[] = [];
  for (const r of runs(s, scope)) {
    const res: FillResult = textIntoChords(src, r.src.lyrics, { scope: r.scope, source: shortName(r.src.label) });
    for (const e of res.edits) if (!r.skip.has(e.section)) changes.push(fromEdit(e, shortName(r.src.label), false));
    if (r.src.id === s.pick) unused = res.unused;
  }
  return { changes, info: { unused } };
}

export const overlaps = (a: Change, b: Change) => a.to > a.from && b.to > b.from ? a.from < b.to && b.from < a.to : a.from === a.to && b.from === b.to && a.from === b.from && a.section === b.section;

/** One proposal for the song or the part in `scope`, from the text and the sources the person brought in. */
export function buildProposal(src: string, scope: Scope = {}, sources: Sources = {}): Proposal {
  const song = parseSong(src);
  const name = (i: number) => song.sections[i]?.name ?? '';
  const inputs = sources.bars ? withText(src, sources.bars.inputs) : textInputs(src);
  const bars = writeBars(src, inputs, scope);
  // A source owns its entire replacement, including any existing grid.
  const ch = sources.chords?.list.length ? chordChanges(src, scope, sources.chords) : null;
  const tx = sources.text?.list.length ? textChanges(src, scope, sources.text) : null;
  const words = tx?.changes ?? [];
  // An empty sung section takes the words first; its chords follow in a next round.
  const chordList = (ch?.changes ?? []).filter(c => !words.some(w => overlaps(w, c)));
  const filled = [...chordList, ...words];
  const changes: Change[] = bars.edits.map(e => ({
    id: `bars:${e.from}`, kind: 'bars' as const, section: e.section, where: name(e.section),
    from: e.from, to: e.to, before: e.before, after: e.after, level: e.level, why: e.why, take: e.taken, bars: e.bars,
  })).filter(b => !filled.some(f => overlaps(f, b)));
  // Time: when it is missing and there are bars to go with it.
  if (!song.meta.time && changes.length) {
    const row = fieldRow(src), m = bars.meter;
    const level = levelOf(m.conf);
    const cr = src.split('\n')[Math.max(0, row - 1)]?.endsWith('\r') ? '\r' : '';
    changes.unshift({
      id: `field:time`, kind: 'field', section: -1, where: '', from: row, to: row, before: [], after: [`Time: ${m.beats}/${m.unit}${cr}`],
      level, why: level === 'Nakijken' ? 'maatsoort geraden: weinig houvast' : 'maatsoort uit de akkoordwissels', take: level !== 'Nakijken',
    });
  }
  changes.push(...filled);
  changes.sort((a, b) => a.from - b.from || (a.from === a.to ? 0 : 1) - (b.from === b.to ? 0 : 1));
  const kept: Kept[] = bars.notes.map(n => ({ section: n.section, where: name(n.section), row: n.row, level: n.level, why: n.why }));
  // What the bar lines came from: said when there are bar lines (or the person chose their source).
  const barsUsed = sources.bars ? [sources.bars.label, ...sources.bars.used] : bars.source === 'tempo' ? ['Tempo', inputs.lines?.length ? 'regeltijden' : 'sectietijden']
    : bars.source === 'count' ? ['geteld uit ' + ([inputs.bpm ? 'Tempo' : '', inputs.meter ? 'Maat' : '', inputs.duration ? 'Duur' : ''].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' en $1') || 'de akkoorden')]
    : [bars.source === 'taps' ? 'getikte tellen' : 'analyse'];
  const used = changes.some(c => c.kind === 'bars') || sources.bars ? barsUsed : [];
  for (const c of filled) if (c.source && !used.includes(c.source)) used.push(c.source);
  const gaps = sheetGaps(src, scope);
  const cards: Card[] = [];
  if (gaps.open.includes('chords')) cards.push('chords');
  if (gaps.open.includes('lyrics')) cards.push('lyrics');
  // Keep the first review short when there are other repairs. Otherwise
  // go straight to the bar suggestions, still unchecked.
  const paired = pairedBars(song, src, scope);
  const candidates = paired.changes.filter(c => !changes.some(f => overlaps(f, c)));
  const expand = sources.includePaired || (!changes.length && !cards.length && !ch && !tx);
  if (expand && candidates.length) {
    changes.push(...candidates);
    changes.sort((a, b) => a.from - b.from || a.to - b.to);
  }
  // A piece a card offers is not "later"; nor are chord positions while chords come from a source.
  const later = gaps.open.filter(k => k !== 'bars' && !(k === 'tempo' && gaps.song.tempo.fields?.every(f => f === 'Time'))
    && !cards.includes(k as Card) && !(k === 'positions' && (cards.includes('chords') || ch))).map(k => PIECE_NL[k] ?? k);
  return {
    base: src, changes, kept, source: bars.source, meter: bars.meter, used, later, cards,
    pairedOffer: expand ? 0 : candidates.length, pairedSkipped: paired.skipped,
    ...(ch ? { chords: ch.info } : {}), ...(tx ? { text: tx.info } : {}),
  };
}

/** Whether a change is taken: the person's choice, else its default. */
export const taken = (c: Change, chosen: ReadonlyMap<string, boolean>) => chosen.get(c.id) ?? c.take;

/** Bar marks are removed only by an explicit choice (key `drop:<id>`). */
export const dropping = (c: Change, chosen: ReadonlyMap<string, boolean>) => !!c.dropsBars && chosen.get('drop:' + c.id) === true;

/** The rows a taken change writes: the person's own edit (Aanpassen), else the version with or without bar marks. */
export function written(c: Change, chosen: ReadonlyMap<string, boolean>, edited?: ReadonlyMap<string, string[]>): string[] {
  return edited?.get(c.id) ?? (c.withoutBars && dropping(c, chosen) ? c.withoutBars : c.after);
}

/** The base text with the taken changes; rows outside them stay byte-identical. */
export function applyProposal(p: Proposal, chosen: ReadonlyMap<string, boolean> = new Map(), edited?: ReadonlyMap<string, string[]>): string {
  const rows = p.base.split('\n');
  // Bottom up, so earlier rows keep their numbers; an added field (from === to) goes before a row edit at the same row.
  const order = [...p.changes].sort((a, b) => b.from - a.from || (a.from === a.to ? 1 : 0) - (b.from === b.to ? 1 : 0));
  for (const c of order) if (taken(c, chosen)) rows.splice(c.from, c.to - c.from, ...written(c, chosen, edited));
  return rows.join('\n');
}

/**
 * An edit typed in the review (Aanpassen) as rows for the text: the line ends
 * of the change it replaces are kept.
 */
export function editedRows(c: Change, typed: string): string[] {
  const cr = (c.after[0] ?? c.before[0] ?? '').endsWith('\r') ? '\r' : '';
  return typed.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map(l => l + cr);
}

/** The bars of a change Akkoord is unsure about: line in `after` → columns of their opening "|". */
export function unsure(c: Change): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  for (const b of c.bars ?? []) if (b.level === 'Nakijken') out.set(b.line, (out.get(b.line) ?? new Set()).add(b.col));
  return out;
}

/** The label of the revision: what was filled in and where ("Aangevuld: maatstrepen · Intro, Solo · Time: 4/4"). */
export function proposalLabel(p: Proposal, chosen: ReadonlyMap<string, boolean> = new Map()): string {
  const all = p.changes.filter(c => taken(c, chosen));
  const on = all.filter(c => !c.tool);
  // A tool's changes name the tool and the parts it worked on ("Gewist: akkoorden · Brug").
  const tools: string[] = [];
  for (const t of [...new Set(all.flatMap(c => (c.tool ? [c.tool] : [])))]) {
    const names = [...new Set(all.filter(c => c.tool === t).map(c => c.where || 'zonder naam'))];
    tools.push(`${t} · ${names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ')}`);
  }
  const parts: string[] = [];
  const bars = on.filter(c => c.kind === 'bars');
  if (bars.length) {
    const names = [...new Set(bars.map(c => c.where || 'zonder naam'))];
    parts.push('maatstrepen', names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', '));
  }
  const named = (kind: ChangeKind, word: string) => {
    const list = on.filter(c => c.kind === kind);
    if (!list.length) return;
    const names = [...new Set(list.filter(c => c.section >= 0).map(c => c.where || 'zonder naam'))];
    const fresh = list.filter(c => c.section < 0).map(c => c.where);
    const all = [...names, ...fresh.map(n => `${n} (nieuw)`)];
    parts.push(word, all.length > 3 ? `${all.slice(0, 3).join(', ')} +${all.length - 3}` : all.join(', '));
  };
  named('chords', 'akkoorden');
  named('lyrics', 'tekst');
  for (const c of on) if (c.kind === 'field') parts.push(c.after[0].replace(/\r$/, ''));
  const from = [...new Set(on.flatMap(c => (c.source ? [c.source] : [])))];
  if (from.length) parts.push('uit ' + from.join(', '));
  return [...(parts.length ? [`Aangevuld: ${parts.join(' · ')}`] : []), ...tools].join(' · ');
}

/**
 * The proposal with a tool's changes (Gereedschap): they replace the changes
 * they overlap, so one spot has one version. The tool's changes are computed
 * on the same base.
 */
export function withTool(p: Proposal, tool: readonly Change[]): Proposal {
  if (!tool.length) return p;
  const changes = [...p.changes.filter(c => !tool.some(t => overlaps(t, c) || (t.to > t.from && c.from === c.to && c.from > t.from && c.from < t.to))), ...tool];
  changes.sort((a, b) => a.from - b.from || (a.from === a.to ? 0 : 1) - (b.from === b.to ? 0 : 1));
  return { ...p, changes };
}

/** A proposal of a tool alone (used from the editor without an open proposal). */
export function toolProposal(base: string, tool: readonly Change[]): Proposal {
  return {
    base, changes: [...tool].sort((a, b) => a.from - b.from), kept: [], source: 'count',
    meter: { beats: 4, unit: 4, conf: 0, given: false } as BarResult['meter'], used: [], later: [], cards: [],
  };
}

/**
 * The row of the base text that a row of the shown text (the base with the
 * taken changes) came from. A row inside a change maps to that change's first
 * row.
 */
export function baseRow(p: Proposal, chosen: ReadonlyMap<string, boolean>, row: number, edited?: ReadonlyMap<string, string[]>): number {
  let shift = 0;
  const order = [...p.changes].sort((a, b) => a.from - b.from || (a.from === a.to ? 0 : 1) - (b.from === b.to ? 0 : 1));
  for (const c of order) {
    if (!taken(c, chosen)) continue;
    const start = c.from + shift, n = written(c, chosen, edited).length;
    if (row < start) break;
    if (row < start + n) return c.from;
    shift += n - (c.to - c.from);
  }
  return row - shift;
}

/** The order Volgende walks: changes not decided yet, Nakijken first, then top to bottom. */
export function reviewOrder(p: Proposal, chosen: ReadonlyMap<string, boolean>): Change[] {
  const open = p.changes.filter(c => !chosen.has(c.id));
  const rank = (c: Change) => (c.level === 'Nakijken' ? 0 : 1);
  return open.sort((a, b) => rank(a) - rank(b) || a.from - b.from);
}

/** Counts for the filter chips. */
export function counts(p: Proposal): { all: number; bars: number; field: number; chords: number; lyrics: number; check: number } {
  return {
    all: p.changes.length,
    bars: p.changes.filter(c => c.kind === 'bars').length,
    field: p.changes.filter(c => c.kind === 'field').length,
    chords: p.changes.filter(c => c.kind === 'chords').length,
    lyrics: p.changes.filter(c => c.kind === 'lyrics').length,
    check: p.changes.filter(c => c.level === 'Nakijken').length,
  };
}
