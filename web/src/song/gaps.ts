// What a sheet has and what it lacks, per section: the start of Aanvullen
// (docs/AANVULLEN.md §2 and §7 A1). Pure, no DOM; reads only the text.
//
// Pieces per section: lyrics, chords, chord positions (chords on syllables),
// beat-grid bars (independent rows and staves, with optional bar marks
// above lyrics handled separately by pairedBars.ts), line and word times, tab. Pieces of the song: sections and order,
// key, tempo and meter, line and word times. Each piece is
//   have     present
//   partial  present in part (the rows that lack it are listed)
//   missing  absent where it belongs
//   none     does not apply here (for example, no words in an intro)
// The proposal (A2) turns missing and partial pieces into groups.

import { sung } from './alignment.ts';
import { gridLine } from './gridline.ts';
import { lineTimes, vocalNames } from './import.ts';
import { arranged, headRow, parseSong, rowOf, type Line, type Section, type Song } from './parse.ts';
import { staffGroups, type StaffGroup } from './staff.ts';

export type State = 'have' | 'partial' | 'missing' | 'none';
export type SectionPiece = 'lyrics' | 'chords' | 'positions' | 'bars' | 'lineTimes' | 'wordTimes' | 'tab';
export type SongPiece = 'sections' | 'key' | 'tempo' | 'lineTimes' | 'wordTimes';

export interface Gap {
  state: State;
  /** Source rows (0-based) that lack the piece, for partial and missing pieces that live on rows. */
  rows?: number[];
  /** Fields that are missing, for a song piece made of fields ("Tempo", "Time"). */
  fields?: string[];
}

export interface SectionGaps {
  /** Index in song.sections (text order). */
  index: number;
  name: string;
  /** Row of the header, when the section has one. */
  row?: number;
  /** Source rows [from, to) of the section's lines (header included). */
  from: number;
  to: number;
  /** The section is sung: it has words or its name says so (Couplet, Refrein, …). */
  sung: boolean;
  pieces: Record<SectionPiece, Gap>;
}

export interface SheetGaps {
  sections: SectionGaps[];
  song: Record<SongPiece, Gap>;
  /** Every piece that is missing or partial somewhere in scope, in a fixed order. */
  open: (SectionPiece | SongPiece)[];
}

/** Part of the song to look at: sections by index, and/or a source row range [from, to). */
export interface GapScope { sections?: number[]; rows?: [number, number] }

const INSTRUMENTAL = /\b(?:intro|outro|solo|instrumentaal|instrumental|interlude|tussenspel|break|riff|lick|coda|fill|tag|ending|schema|spel)\b/i;
const RIFF = /\b(?:riff|lick|tab)\b/i;

const has = (state: State, rows?: number[]): Gap => (rows?.length ? { state, rows } : { state });
const status = (lack: number, total: number): State => (!total ? 'none' : !lack ? 'have' : lack === total ? 'missing' : 'partial');

/** Rows of a section from its header (or first line) to the next section's header. */
function spanOf(song: Song, s: Section, i: number, total: number): [number, number] {
  const first = headRow.get(s) ?? (s.lines.map(l => rowOf.get(l)).find(r => r !== undefined) ?? 0);
  const next = song.sections.slice(i + 1).map(x => headRow.get(x)).find(r => r !== undefined);
  return [first, next ?? total];
}

/** Sung-line indices of every section (first play), in the order of the saved vocals (import.ts savedVocals). */
function vocalSlots(song: Song): { count: number; at: Map<Section, [number, number]> } {
  const names = vocalNames(song), at = new Map<Section, [number, number]>();
  let n = 0;
  for (const s of arranged(song)) {
    if (!names.includes(s.name)) continue;
    const k = s.lines.filter(l => l.kind === 'pair' || l.kind === 'lyric').length;
    if (!at.has(s)) at.set(s, [n, n + k]);
    n += k;
  }
  return { count: n, at };
}

/** What every section in scope has and lacks, and the song's own pieces. */
export function sheetGaps(src: string, scope: GapScope = {}): SheetGaps {
  const song = parseSong(src), total = src.split('\n').length;
  const meta = song.meta;
  const { count, at } = vocalSlots(song);
  const times = lineTimes(song, count);
  const timesStale = !!meta['line times'] && !times;
  const words = meta['word times']?.trim().split(/\s+/);
  const wordsOk = !!words && words.length === count;

  const sections: SectionGaps[] = [];
  song.sections.forEach((s, index) => {
    const [from, to] = spanOf(song, s, index, total);
    if (scope.sections && !scope.sections.includes(index)) return;
    if (scope.rows && (to <= scope.rows[0] || from >= scope.rows[1])) return;
    const row = (l: Line) => rowOf.get(l)!;
    const pairs = s.lines.filter(l => l.kind === 'pair');
    const bare = s.lines.filter(l => l.kind === 'lyric');
    const rowsOnly = s.lines.filter(l => l.kind === 'chords');
    const groups = staffGroups(s.lines);
    const labels = s.lines.filter(l => l.kind === 'label').map(l => (l as { text: string }).text);
    const lines = pairs.length + bare.length;
    const isSung = lines > 0 || (sung(s.name) && !INSTRUMENTAL.test(s.name));

    // Lyrics: words where the section is sung.
    const lyrics: Gap = lines ? has('have') : isSung ? has('missing') : has('none');

    // Chords: on the sung lines or as rows; an instrumental part needs chords or a staff.
    let chords: Gap;
    if (lines) {
      if (!pairs.length && !rowsOnly.length) chords = has('missing', bare.map(row));
      else if (!rowsOnly.length && bare.length > pairs.length) chords = has('partial', bare.map(row));
      else chords = has('have');
    } else if (isSung) chords = rowsOnly.length ? has('have') : has('missing');
    else chords = rowsOnly.length || groups.length ? has('have') : s.lines.length || INSTRUMENTAL.test(s.name) ? has('missing') : has('none');

    // Positions: chords that sit over the syllables they change on.
    let positions: Gap;
    if (!lines || (!pairs.length && !rowsOnly.length)) positions = has('none');
    else if (!pairs.length) positions = has('missing', bare.map(row));
    else if (rowsOnly.length && bare.length) positions = has('partial', bare.map(row));
    else positions = has('have');

    // Bar lines: chord-only rows and tab staves only.
    const barRows = rowsOnly.filter(l => !gridLine((l as { chords: string }).chords)).map(row);
    const staffRow = (g: StaffGroup) => row(s.lines[g.chord !== undefined ? g.chord + 1 : g.from]);
    const staffLack = groups.filter(g => !g.staff || !g.staff.cuts.length).map(staffRow);
    const units = rowsOnly.length + groups.length, lacking = barRows.length + staffLack.length;
    const bars = has(status(lacking, units), [...barRows, ...staffLack].sort((a, b) => a - b));

    // Line and word times: only for the sung lines of the vocal sections.
    const slot = at.get(s);
    let lineT: Gap = has('none'), wordT: Gap = has('none');
    if (slot && slot[1] > slot[0]) {
      lineT = has(times ? 'have' : timesStale ? 'partial' : 'missing');
      if (!meta['word times']) wordT = has('missing');
      else if (!wordsOk) wordT = has('partial');
      else {
        const mine = words!.slice(slot[0], slot[1]), timed = mine.filter(g => g !== '-').length;
        wordT = has(status(mine.length - timed, mine.length));
      }
    }

    // Tab: a staff that reads, or a riff that has none.
    const tab: Gap = groups.length
      ? has(groups.every(g => g.staff) ? 'have' : 'partial', groups.filter(g => !g.staff).map(staffRow))
      : RIFF.test(s.name) || labels.some(t => RIFF.test(t)) ? has('missing') : has('none');

    sections.push({
      index, name: s.name, ...(headRow.has(s) ? { row: headRow.get(s)! } : {}), from, to, sung: isSung,
      pieces: { lyrics, chords, positions, bars, lineTimes: lineT, wordTimes: wordT, tab },
    });
  });

  // The song's own pieces.
  const named = song.sections.filter(s => s.name).length;
  const loose = song.sections.some(s => !s.name && s.lines.length);
  const orderBad = song.warnings.some(w => w.startsWith('Order:') || w.startsWith('Niet in Order'));
  const secState: State = !named ? 'missing' : loose || orderBad ? 'partial' : 'have';
  const tf = [meta.tempo ? '' : 'Tempo', meta.time ? '' : 'Time'].filter(Boolean);
  const songGaps: Record<SongPiece, Gap> = {
    sections: has(secState),
    key: has(meta.key ? 'have' : 'missing'),
    tempo: tf.length ? { state: tf.length === 2 ? 'missing' : 'partial', fields: tf } : has('have'),
    lineTimes: has(!count ? 'none' : times ? 'have' : timesStale ? 'partial' : 'missing'),
    wordTimes: has(!count ? 'none' : !wordsOk ? (meta['word times'] ? 'partial' : 'missing') : status(words!.filter(g => g === '-').length, count)),
  };

  const order: (SectionPiece | SongPiece)[] = ['sections', 'lyrics', 'chords', 'positions', 'bars', 'key', 'tempo', 'lineTimes', 'wordTimes', 'tab'];
  const open = new Set<SectionPiece | SongPiece>();
  for (const s of sections) for (const [k, g] of Object.entries(s.pieces)) if (g.state === 'missing' || g.state === 'partial') open.add(k as SectionPiece);
  // Line and word times are listed from the sections, so a narrowed scope
  // does not report the times of sections outside it.
  for (const k of ['sections', 'key', 'tempo'] as const) if (songGaps[k].state === 'missing' || songGaps[k].state === 'partial') open.add(k);
  return { sections, song: songGaps, open: order.filter(k => open.has(k)) };
}
