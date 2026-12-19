// The Aanvullen proposal (docs/AANVULLEN.md §5.2, §7 A2 and A4). Pure, no
// DOM. One proposal for the whole song (or a narrowed part): a list of
// changes, each a rewritten row or an added field, with a confidence and a
// reason. The person takes or leaves each change; the text with the taken
// changes is saved as one revision. The text stays the source of truth: the
// proposal and its confidence never go into it.
//
// Fed today by the text alone (A4, §4.6): bar lines on chord-only rows and
// tab staves from Tempo: plus the line and word times, or counted from Tempo:,
// Time: and Duration: (song/barlines.ts writeBars), and Time: when it is
// missing. Later sources (a take, taps, the catalogue, LRCLIB) add changes of
// their own kinds to the same list.
//
// Band leader's decisions (18 Dec 2026): sung lines never get bar lines; a
// change that is unsure (Nakijken) carries a "?" and is not taken unless the
// person ticks it; everything taken is one revision.

import { levelOf, type Level } from '../music/downbeat.ts';
import { sheetGaps, type GapScope } from './gaps.ts';
import { lineKinds, parseSong } from './parse.ts';
import { textInputs, writeBars, type Bar, type BarResult, type BarScope, type BarSource } from './barlines.ts';

export type ChangeKind = 'bars' | 'field';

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
  /** The bars of a bar-line change, for the inline marks. */
  bars?: Bar[];
}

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

/** One proposal for the song or the part in `scope`, from the text alone. */
export function buildProposal(src: string, scope: Scope = {}): Proposal {
  const song = parseSong(src);
  const name = (i: number) => song.sections[i]?.name ?? '';
  const inputs = textInputs(src);
  const bars = writeBars(src, inputs, scope);
  const changes: Change[] = bars.edits.map(e => ({
    id: `bars:${e.from}`, kind: 'bars', section: e.section, where: name(e.section),
    from: e.from, to: e.to, before: e.before, after: e.after, level: e.level, why: e.why, take: e.taken, bars: e.bars,
  }));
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
  const kept: Kept[] = bars.notes.map(n => ({ section: n.section, where: name(n.section), row: n.row, level: n.level, why: n.why }));
  const used = bars.source === 'tempo' ? ['Tempo', inputs.lines?.length ? 'regeltijden' : 'sectietijden']
    : bars.source === 'count' ? ['geteld uit ' + [inputs.bpm ? 'Tempo' : '', inputs.meter ? 'Maat' : '', inputs.duration ? 'Duur' : ''].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' en $1') || 'de akkoorden']
    : [bars.source === 'taps' ? 'getikte tellen' : 'analyse'];
  const gaps = sheetGaps(src, scope);
  const later = gaps.open.filter(k => k !== 'bars' && !(k === 'tempo' && gaps.song.tempo.fields?.every(f => f === 'Time'))).map(k => PIECE_NL[k] ?? k);
  return { base: src, changes, kept, source: bars.source, meter: bars.meter, used, later };
}

/** Whether a change is taken: the person's choice, else its default. */
export const taken = (c: Change, chosen: ReadonlyMap<string, boolean>) => chosen.get(c.id) ?? c.take;

/** The base text with the taken changes; rows outside them stay byte-identical. */
export function applyProposal(p: Proposal, chosen: ReadonlyMap<string, boolean> = new Map()): string {
  const rows = p.base.split('\n');
  // Bottom up, so earlier rows keep their numbers; an added field (from === to) goes before a row edit at the same row.
  const order = [...p.changes].sort((a, b) => b.from - a.from || (a.from === a.to ? 1 : 0) - (b.from === b.to ? 1 : 0));
  for (const c of order) if (taken(c, chosen)) rows.splice(c.from, c.to - c.from, ...c.after);
  return rows.join('\n');
}

/** The bars of a change Akkoord is unsure about: line in `after` → columns of their opening "|". */
export function unsure(c: Change): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  for (const b of c.bars ?? []) if (b.level === 'Nakijken') out.set(b.line, (out.get(b.line) ?? new Set()).add(b.col));
  return out;
}

/** The label of the revision: what was filled in and where ("Aangevuld: maatstrepen · Intro, Solo · Time: 4/4"). */
export function proposalLabel(p: Proposal, chosen: ReadonlyMap<string, boolean> = new Map()): string {
  const on = p.changes.filter(c => taken(c, chosen));
  const parts: string[] = [];
  const bars = on.filter(c => c.kind === 'bars');
  if (bars.length) {
    const names = [...new Set(bars.map(c => c.where || 'zonder naam'))];
    parts.push('maatstrepen', names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', '));
  }
  for (const c of on) if (c.kind === 'field') parts.push(c.after[0].replace(/\r$/, ''));
  return parts.length ? `Aangevuld: ${parts.join(' · ')}` : '';
}

/** The order Volgende walks: changes not decided yet, Nakijken first, then top to bottom. */
export function reviewOrder(p: Proposal, chosen: ReadonlyMap<string, boolean>): Change[] {
  const open = p.changes.filter(c => !chosen.has(c.id));
  const rank = (c: Change) => (c.level === 'Nakijken' ? 0 : 1);
  return open.sort((a, b) => rank(a) - rank(b) || a.from - b.from);
}

/** Counts for the filter chips. */
export function counts(p: Proposal): { all: number; bars: number; field: number; check: number } {
  return {
    all: p.changes.length,
    bars: p.changes.filter(c => c.kind === 'bars').length,
    field: p.changes.filter(c => c.kind === 'field').length,
    check: p.changes.filter(c => c.level === 'Nakijken').length,
  };
}
