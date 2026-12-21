// Gereedschap: one fix at one spot of the sheet (docs/AANVULLEN.md §5.3, A5).
// Pure, no DOM. A tap names a spot (a section header, a sung line with its
// chord line, a chord row, a tab staff, or selected rows); a tool turns that
// spot into changes of the Aanvullen proposal (proposal.ts Change), which the
// person takes or leaves. Only the explicit words tool can replace lyrics.
//
// The first tools: Maatstrepen hier (bars from the text's times or counted,
// barlines.ts for grids and pairedBars.ts for chords above lyrics), Wissen (chord rows or bar lines),
// Transponeren hier (half steps for that part only) and Uitlijnen (opens the
// existing line view; it has no changes of its own).

import { headRow, lineKinds, parseSong, rowOf, type Song } from './parse.ts';
import { pairRows, tabOptions, transposeRows } from './edit.ts';
import { fmtSteps, isBarMark, prefersFlats, tokenize, transposeKey } from './chord.ts';
import { transposeTabLines } from './tabs.ts';
import { chordsIntoText, textIntoChords } from './fill.ts';
import { buildProposal, fromEdit, type Change, type Scope, type ChordSource, type TextSource } from './proposal.ts';

export type SourceTool = 'revoice' | 'words';
export type ToolId = SourceTool | 'bars' | 'erase' | 'transpose' | 'align';
/** Wissen takes away the chord rows (with their bar lines) or only the bar lines. */
export type EraseWhat = 'chords' | 'bars';

/** A spot on the sheet: the rows a tap names, the section they are in, and what they are. */
export interface Spot {
  rows: [number, number];
  section: number;
  where: string;
  kind: 'section' | 'sung' | 'chords' | 'tab' | 'lines';
  scope: Scope;
}

/** What a tool gives: changes for the proposal, or a reason why there are none. */
export interface ToolResult {
  changes: Change[]; note?: string;
  /** A staff that does not divide evenly into bars: the row to open the tab editor on (the hand-off to P32's editor). */
  tabEditor?: number;
}

export const TOOL_NAME: Record<ToolId, string> = {
  revoice: 'Akkoorden hier opnieuw', words: 'Tekst hier ophalen',
  bars: 'Maatstrepen hier', erase: 'Wissen', transpose: 'Transponeren hier', align: 'Uitlijnen',
};

/** Sections by their first row (a repeated section shares its header): [start, end) per section index. */
function spans(song: Song, total: number): { i: number; from: number; to: number }[] {
  const out: { i: number; from: number; to: number }[] = [];
  const seen = new Set<number>();
  song.sections.forEach((s, i) => {
    const first = headRow.get(s) ?? s.lines.map(l => rowOf.get(l)).find(r => r !== undefined);
    if (first === undefined || seen.has(first)) return;
    seen.add(first);
    out.push({ i, from: first, to: total });
  });
  out.sort((a, b) => a.from - b.from);
  for (let k = 0; k + 1 < out.length; k++) out[k].to = out[k + 1].from;
  return out;
}

/**
 * The spot a tap at `row` names, or the selected rows [row, end). A section
 * header takes its whole section; a chord line over a lyric and that lyric
 * are one sung line; a tab staff is all its strings. Null for a blank row, a
 * field or a note.
 */
export function spotAt(src: string, row: number, end?: number): Spot | null {
  const song = parseSong(src), kinds = lineKinds(src), total = kinds.length;
  if (row < 0 || row >= total) return null;
  const sp = spans(song, total);
  const inSec = (r: number) => sp.filter(s => s.from <= r).pop();
  const here = inSec(row);
  const name = (s?: { i: number }) => (s ? song.sections[s.i]?.name ?? '' : '');
  const section = here?.i ?? -1;
  if (end !== undefined && end > row + 1) {
    const to = Math.min(end, total);
    return { rows: [row, to], section, where: name(here), kind: 'lines', scope: { rows: [row, to] } };
  }
  const k = kinds[row]?.kind;
  if (k === 'header' && here && here.from === row) return { rows: [here.from, here.to], section, where: name(here), kind: 'section', scope: { sections: [here.i] } };
  const pairs = pairRows(src);
  const at = (rows: [number, number], kind: Spot['kind']): Spot => ({ rows, section, where: name(here), kind, scope: { rows } });
  if (pairs.has(row)) return at([row, row + 2], 'sung');
  if (pairs.has(row - 1)) return at([row - 1, row + 1], 'sung');
  if (k === 'chord') return at([row, row + 1], 'chords');
  if (k === 'tab') {
    let a = row, b = row + 1;
    while (a > 0 && kinds[a - 1]?.kind === 'tab') a--;
    while (b < total && kinds[b]?.kind === 'tab') b++;
    return at([a, b], 'tab');
  }
  if (k === 'text') return at([row, row + 1], 'sung');
  return null;
}

const tag = (tool: string, id: ToolId) => (c: Change): Change => ({ ...c, id: `tool:${id}:${c.from}${c.from === c.to ? '+' : ''}`, tool });

/** Maatstrepen hier: bar lines on the chord rows and tab staves of the spot (and Time: when it is missing). */
export function barsHere(src: string, spot: Spot): ToolResult {
  const p = buildProposal(src, spot.scope, { includePaired: true });
  const bars = p.changes.filter(c => c.kind === 'bars');
  if (!bars.length) {
    const kept = p.kept.find(k => k.row >= spot.rows[0] && k.row < spot.rows[1]);
    if (spot.kind === 'tab' && kept && /tab-editor/.test(kept.why)) return { changes: [], note: 'Deze tab deelt niet gelijk op in maten. Deel hem in de tab-editor in.', tabEditor: spot.rows[0] };
    return { changes: [], note: kept ? `Laten staan: ${kept.why}.` : p.pairedSkipped ? 'Geen ruimte voor maatstrepen zonder akkoorden te verschuiven.' : 'Hier zijn geen maatstrepen toe te voegen.' };
  }
  const field = p.changes.filter(c => c.kind === 'field' && c.id === 'field:time');
  return { changes: [...field, ...bars].map(tag('Maatstrepen hier', 'bars')) };
}

/** A chord row without its bar marks: on a chord line over words the columns stay; a chord-only row closes up. */
function withoutBars(line: string, paired: boolean): string {
  const cr = line.endsWith('\r') ? '\r' : '';
  const l = cr ? line.slice(0, -1) : line;
  if (paired) {
    let out = l;
    for (const t of tokenize(l)) {
      if (isBarMark(t.text)) out = out.slice(0, t.col) + ' '.repeat(t.text.length) + out.slice(t.col + t.text.length);
      else if (/^\||\|$/.test(t.text)) out = out.slice(0, t.col) + t.text.replace(/\|/g, ' ') + out.slice(t.col + t.text.length);
    }
    return out.replace(/\s+$/, '') + cr;
  }
  const lead = /^\s*/.exec(l)![0];
  const kept = tokenize(l).filter(t => !isBarMark(t.text) && t.text !== '%' && t.text !== '.').map(t => t.text.replace(/^\|+|\|+$/g, '')).filter(Boolean);
  return lead + kept.join(' ') + cr;
}

/** Wissen: the chord rows (with their bar lines) or only the bar lines of the spot. Words, tab staves and fields are never touched. */
export function eraseHere(src: string, spot: Spot, what: EraseWhat): ToolResult {
  const rows = src.split('\n'), kinds = lineKinds(src), pairs = pairRows(src);
  const label = what === 'chords' ? 'Gewist: akkoorden' : 'Gewist: maatstrepen';
  const changes: Change[] = [];
  for (let r = spot.rows[0]; r < spot.rows[1]; r++) {
    if (kinds[r]?.kind !== 'chord') continue;
    const line = rows[r], paired = pairs.has(r);
    const base = { section: spot.section, where: spot.where, from: r, to: r + 1, before: [line], level: 'Zeker' as const, take: true };
    if (what !== 'bars') {
      changes.push({ ...base, id: '', kind: 'chords', after: [], why: paired ? 'akkoordregel boven de tekst weg; de tekst blijft' : 'akkoordregel weg' });
      continue;
    }
    const after = withoutBars(line, paired);
    if (after !== line) changes.push({ ...base, id: '', kind: 'bars', after: [after], why: 'maatstrepen weg; de akkoorden blijven' });
  }
  if (!changes.length) return { changes: [], note: what === 'bars' ? 'Hier staan geen maatstrepen.' : 'Hier staan geen akkoorden.' };
  return { changes: changes.map(tag(label, 'erase')) };
}

/** Transponeren hier: the chords (and tab staves) of the spot, `semis` semitones; Key: stays. */
export function transposeHere(src: string, spot: Spot, semis: number): ToolResult {
  if (!semis) return { changes: [], note: 'Kies hoeveel halve tonen.' };
  const rows = src.split('\n'), out = rows.slice();
  const key = parseSong(src).meta.key;
  const flats = key ? prefersFlats(transposeKey(key, semis)) : null;
  const [a, b] = spot.rows;
  transposeRows(out, a, b, semis, flats, pairRows(src));
  // Tab staves inside the spot move with the chords.
  const kinds = lineKinds(src);
  for (let r = a; r < b;) {
    if (kinds[r]?.kind !== 'tab') { r++; continue }
    let e = r;
    while (e < b && kinds[e]?.kind === 'tab') e++;
    const t = transposeTabLines(out.slice(r, e), semis, tabOptions(src));
    out.splice(r, e - r, ...t.lines);
    r = e;
  }
  const label = `Getransponeerd ${fmtSteps(semis)}`;
  const changes: Change[] = [];
  for (let r = a; r < Math.min(b, rows.length);) {
    if (out[r] === rows[r]) { r++; continue }
    let e = r;
    while (e < b && out[e] !== rows[e]) e++;
    changes.push({ id: '', kind: 'chords', section: spot.section, where: spot.where, from: r, to: e, before: rows.slice(r, e), after: out.slice(r, e),
      level: 'Zeker', why: `${fmtSteps(semis)} toon, alleen dit deel`, take: true });
    r = e;
  }
  if (!changes.length) return { changes: [], note: 'Hier staan geen akkoorden om te transponeren.' };
  return { changes: changes.map(tag(label, 'transpose')) };
}

/** Uitlijnen: the chord row to open the line view on, or why not. */
export function alignRow(src: string, spot: Spot): { row: number } | { note: string } {
  const pairs = pairRows(src);
  for (let r = spot.rows[0]; r < spot.rows[1]; r++) if (pairs.has(r)) return { row: r };
  return { note: spot.kind === 'chords' || spot.kind === 'tab' ? 'Uitlijnen werkt op een regel met tekst en akkoorden erboven.' : 'Hier staat geen regel met akkoorden boven de tekst.' };
}

/**
 * A source tool works from the base, even in a pending proposal. Only the
 * named rows are replaceable. No new sections, global capo or key changes.
 */
export function sourceHere(src: string, spot: Spot, source: ChordSource | TextSource): ToolResult {
  const scope = spot.scope;
  const id = 'chart' in source ? 'revoice' : 'words';
  const result = 'chart' in source
    ? chordsIntoText(src, source.chart, { scope, redo: source.id === 'paste' ? 'paste' : 'chart' })
    : textIntoChords(src, source.lyrics, { scope, redo: true });
  const [a, b] = spot.rows;
  const changes = result.edits.filter(e => e.kind !== 'field' && e.section >= 0 && e.from >= a && e.to <= b &&
    e.before.join('\n') !== e.after.join('\n'))
    .map(e => fromEdit(e, source.label, false)).map(tag(TOOL_NAME[id], id));
  return changes.length ? { changes } : { changes, note: 'Geen verschil op deze plek. Probeer een andere bron of plak alleen de gewenste regels.' };
}

/** Run a tool that makes changes on a spot. */
export function runTool(src: string, spot: Spot, tool: Exclude<ToolId, 'align' | SourceTool>, o: { erase?: EraseWhat; semis?: number } = {}): ToolResult {
  if (tool === 'bars') return barsHere(src, spot);
  if (tool === 'erase') return eraseHere(src, spot, o.erase ?? 'chords');
  return transposeHere(src, spot, o.semis ?? 1);
}

/** The spot in words, for the card ("Solo", "regel 12", "regels 4–7 · Brug"). */
export function spotName(spot: Spot): string {
  const [a, b] = spot.rows;
  if (spot.kind === 'section') return spot.where || 'deze sectie';
  const lines = b - a > 1 && spot.kind === 'lines' ? `regels ${a + 1}–${b}` : `regel ${a + 1}`;
  return spot.where ? `${spot.where} · ${lines}` : lines;
}
