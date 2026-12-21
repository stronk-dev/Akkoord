// Aanvullen A8 and A9 (docs/AANVULLEN.md §2.1, §2.2, §3 J1, J2, J4, J6):
// chords into a sheet that has only words, and words into a sheet that has
// only chords. Pure, no DOM and no requests: the source (a catalogue chart, a
// pasted chart, an LRCLIB record the member fetched, pasted words) is handed
// in, and everything is worked out here, in the browser. Lyrics never leave
// it (AGENTS rule 1); a chart's own words, when it has them, only serve to
// find the syllable a chord sits on.
//
// Both directions return changes in the shape of song/barlines.ts RowEdit:
// rows [from, to) of the band's text replaced by `after`, with a confidence,
// a level (Zeker, Waarschijnlijk, Nakijken), a reason, and `bars` holding a
// mark per placed chord (or per unsure line) so the review can put a "?" on
// it. A row with a Nakijken mark is not taken by default (band leader's
// decision, 18 Dec 2026), unless its only doubt is a chord placed by guess
// (spread.ts): that row is taken with the "?" shown (20 Dec 2026). Both
// respect gaps.ts sheetGaps by default: only sections and
// rows that lack the piece are written, existing lines are never replaced
// (a sung line keeps its words; a chord row keeps its chords and their order),
// and a narrowed scope (sections, rows) leaves the rest byte-identical.
// A source tool explicitly requests replacement inside its one spot only.
//
// A8 (chords): the chart's parts are matched to the song's sections by name,
// then by kind and number (Couplet 2 ← verse_2, else the nearest lower verse),
// then in order; the chart's lines to the section's sung lines by count and
// syllables; every chord goes on a syllable. P29 (plausible.ts) decides the
// transposition: sounding chords go in the sheet, with the capo shapes and a
// Capo: field as a one-tap alternative; a chart that does not fit, or fits
// only in doubt, is proposed but never taken by default.
//
// A9 (words): the source's lines are split into stanzas (labels, blank lines,
// pauses) and matched to the song's sung sections in play order, by kind,
// line count and the words a section already has; a section whose chord rows
// match its stanza line for line gets one change per row (the words under the
// row, the chords moved onto syllables), a section that does not gets one
// change for the whole section, to check. Bar marks over a sung line go (the
// band leader's decision: sung lines carry no bars); such a change says so and
// keeps the version with bars beside it (`withBars`).

import { levelOf, type Level } from '../music/downbeat.ts';
import { layoutPair, type Mark } from './anchor.ts';
import { align, type Cue } from './alignment.ts';
import { applyEdits, type Bar, type RowEdit, type RowNote } from './barlines.ts';
import { isChordLine, parseChord, tokenize, transposeChord } from './chord.ts';
import type { Progression } from './discovery.ts';
import { sheetGaps, type GapScope, type SectionGaps } from './gaps.ts';
import { gridLine, isBeatDot, isHeld } from './gridline.ts';
import { readImport, type Imported } from './import.ts';
import { arranged, lineKinds, parseSong, rowOf, type Line, type Section, type Song } from './parse.ts';
import { spreadSong, type Spread } from './spread.ts';
import { plausibility, signed, songFlats, type Plausibility, type Verdict } from './plausible.ts';
import { PART_NAME, chartParts, creditOf, sectionKind, spread } from './progression.ts';
import { staffGroups } from './staff.ts';
import { english, syllables, type Syl } from './syllable.ts';

/** One change of A8 or A9, in the shape of a bar-line change (barlines.ts RowEdit). */
export interface FillEdit extends RowEdit {
  kind: 'chords' | 'lyrics' | 'field';
  /** The section's name ("" for a field or an unnamed section). */
  where: string;
  /** The words of this change went under a chord grid and its bar marks were dropped (the group "Maatstrepen boven zang weg"). */
  dropsBars?: boolean;
  /** `after` with the bar marks kept, for a person who leaves that group out. */
  withBars?: string[];
}

export interface FillResult {
  /** The text with every edit applied (taken or not), as barlines.ts writeBars. */
  text: string;
  edits: FillEdit[];
  /** Sections or rows left as they are, with the reason. */
  notes: RowNote[];
  /** The source as the proposal names it ("Chordonomicon · 1234 · CC BY-NC 4.0", "LRCLIB", "Geplakt"). */
  source: string;
  /** Parts or stanzas of the source no section took ("Brug"). */
  unused: string[];
  /** A8: P29's verdict on the chart, the shift applied (semitones, chart → sheet) and one Dutch line about it. */
  check?: { verdict: Verdict; shift: number; cause: string; text: string; plausibility: Plausibility };
  /**
   * A8: the alternative of a chart that sounds higher than its shapes (a
   * capo): the same placements in the chart's own shapes plus a Capo: field
   * (§3 J6, "Vormen in G met Capo: 2").
   */
  shapes?: { capo: number; label: string; edits: FillEdit[]; text: string };
}

// ---------- confidence ----------

const SURE = 0.9, LIKELY = 0.7, CHECK = 0.4;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const mark = (line: number, col: number, conf: number, why: string): Bar => ({ line, col, conf: clamp(conf), level: levelOf(clamp(conf)), why });

// A chord whose place on the words is a guess (spread.ts unsure): its mark is
// Nakijken and shows the "?", but on its own it does not keep the line from
// being taken (band leader's decision, 20 Dec 2026).
const GUESS = 'plek op de lettergreep onzeker';

/** The weakest mark decides the change (as barlines.ts); a guessed chord only shows its "?". */
function judged(bars: Bar[], fallback: { conf: number; why: string }): Pick<RowEdit, 'conf' | 'level' | 'why' | 'taken'> {
  const w = bars.reduce<Bar | null>((a, b) => (!a || b.conf < a.conf ? b : a), null);
  const conf = w ? w.conf : clamp(fallback.conf), why = w ? w.why : fallback.why;
  const level = levelOf(conf);
  const rest = bars.filter(b => b.why !== GUESS);
  const guessOnly = level === 'Nakijken' && bars.some(b => b.why === GUESS) && rest.every(b => b.level !== 'Nakijken') && levelOf(clamp(fallback.conf)) !== 'Nakijken';
  return { conf, level, why, taken: level !== 'Nakijken' || guessOnly };
}

const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cr = (row: string) => (row.endsWith('\r') ? '\r' : '');
const noCr = (row: string) => row.replace(/\r$/, '');

// ---------- the source chart (A8) ----------

/** A line of a source chart: its chord symbols and, when the chart has words, where each sits in them. */
export interface ChartLine { chords: string[]; cols?: number[]; lyric?: string }

/** A part of a source chart: a catalogue part (chords only) or a section of a pasted chart (lines). */
export interface ChartPart { kind: string; n: number; name: string; chords: string[]; lines: ChartLine[] }

export interface ChordChart {
  /** "Chordonomicon · 1234 · CC BY-NC 4.0", "Geplakt". */
  credit: string;
  parts: ChartPart[];
  /** The chart as P29 reads it (plausible.ts). */
  progression: Progression;
}

/** Chord symbols of a chord line, bar marks, held bars and beat dots left out. */
function lineChords(chords: string): { sym: string; col: number }[] {
  const out: { sym: string; col: number }[] = [];
  for (const t of tokenize(chords)) {
    const at = t.text.search(/[^|:]/), core = t.text.replace(/^[|:]+|[|:]+$/g, '');
    if (!core || isHeld(core) || isBeatDot(core) || !parseChord(core.replace(/\*+$/, ''))) continue;
    out.push({ sym: core, col: t.col + Math.max(0, at) });
  }
  return out;
}

/** A chart from the catalogue (Chordonomicon, ChoCo): chords per part, no lines. */
export function chartFromProgression(p: Progression): ChordChart {
  const parts = chartParts(p).map(x => ({ kind: x.kind === 'schema' ? '' : x.kind, n: x.n, name: PART_NAME[x.kind] + (x.n > 0 && x.kind !== 'schema' ? ' ' + x.n : ''), chords: x.chords.slice(), lines: [] }));
  return { credit: creditOf(p), parts, progression: p };
}

/**
 * A pasted chart (chords over words, chord rows, ChordPro). Its words, when it
 * has them, stay in this browser and only place the chords on syllables.
 */
export function chartFromPaste(text: string): ChordChart {
  const data = readImport(text);
  if (data.cues.length || !data.body) throw new Error('Geen akkoorden gevonden in de geplakte tekst.');
  const song = parseSong(data.body), seen: Record<string, number> = {};
  const parts: ChartPart[] = [];
  for (const s of song.sections) {
    const lines: ChartLine[] = [];
    for (const l of s.lines) {
      if (l.kind === 'pair') {
        const cs = lineChords(l.chords);
        if (cs.length) lines.push({ chords: cs.map(c => c.sym), cols: cs.map(c => c.col), lyric: l.lyric });
      } else if (l.kind === 'chords') {
        const cs = lineChords(l.chords);
        if (cs.length) lines.push({ chords: cs.map(c => c.sym) });
      }
    }
    if (!lines.length) continue;
    // One chord line without words ("Verse: G D Em C"): the section's progression, spread over its lines.
    if (lines.length === 1 && lines[0].lyric === undefined) lines.length = 0;
    const kind = sectionKind(s.name), num = /(\d+)\s*$/.exec(s.name);
    seen[kind] = (seen[kind] ?? 0) + 1;
    parts.push({ kind, n: num ? +num[1] : seen[kind], name: s.name, chords: s.lines.flatMap(l => l.kind === 'pair' || l.kind === 'chords' ? lineChords(l.chords).map(c => c.sym) : []), lines });
  }
  if (!parts.length) throw new Error('Geen akkoorden gevonden in de geplakte tekst.');
  const progression: Progression = {
    id: '', source: 'Geplakt', artist: '', title: '', license: '', chords: parts.flatMap(p => p.chords),
    parts: parts.filter(p => PART_NAME[p.kind]).map(p => ({ kind: p.kind, n: p.n, chords: p.chords })),
  };
  return { credit: 'Geplakt', parts, progression };
}

// ---------- placing chords on a sung line ----------

interface Placed { line: string; lyric: string; marks: Bar[] }

/** Syllable index → column, one past the words for a chord after them. */
function sylCol(lyric: string, syls: Syl[], i: number, past = 0): number {
  if (i < syls.length) return syls[Math.max(0, i)].col;
  return noCr(lyric).trimEnd().length + 1 + past;
}

/**
 * Chords over one sung line. With a source line that has words, each chord
 * keeps its syllable (the same index when the counts agree, else the same
 * share of the line); without, the chords go where spread.ts put them with
 * the rest of the song (its unsure ones to check). The words keep their letters; a space may widen at a
 * word boundary to make room for a long chord, as everywhere in the editor.
 */
function placeLine(lyric: string, chords: string[], src: ChartLine | null, en: boolean, base: { conf: number; why: string }, spread?: Spread): Placed {
  const text = noCr(lyric), syls = syllables(text, en), n = syls.length;
  const at: number[] = [], conf: number[] = [], why: string[] = [];
  if (src?.lyric !== undefined && src.cols) {
    const ss = syllables(src.lyric, en), m = ss.length;
    const same = norm(src.lyric) === norm(text);
    const tail = src.lyric.trimEnd().length;
    src.cols.forEach((c, k) => {
      let i: number, past = 0;
      if (c >= tail) { i = n; past = c - tail - 1 }
      else {
        let s = 0;
        for (let j = 0; j < m; j++) if (ss[j].col <= c) s = j;
        i = m === n ? s : Math.min(n - 1, Math.floor((s * n) / Math.max(1, m)));
      }
      at.push(sylCol(text, syls, i, Math.max(0, past)));
      if (same) { conf.push(SURE + 0.05); why.push('zelfde regel in de bron') }
      else if (m === n) { conf.push(SURE - 0.05); why.push('zelfde aantal lettergrepen') }
      else if (Math.abs(m - n) <= 2) { conf.push(LIKELY - 0.1); why.push('lettergrepen wijken iets af') }
      else { conf.push(CHECK); why.push('regel wijkt af van de bron') }
    });
  } else {
    const s = spread ?? spreadSong([{ text, n: chords.length }], en)[0];
    chords.forEach((_, k) => {
      at.push(n ? s.cols[k] : k * 6);
      const crowded = chords.length > n + 1;
      conf.push(crowded || s.unsure[k] ? CHECK : LIKELY - 0.05);
      why.push(crowded ? 'meer akkoorden dan lettergrepen' : s.unsure[k] ? GUESS : 'plek op de lettergreep geschat');
    });
  }
  const marks: Mark[] = chords.map((sym, k) => ({ at: at[k] ?? 0, text: sym }));
  const laid = layoutPair(text, marks);
  const bars = chords.map((_, k) => {
    const c = Math.min(conf[k] ?? base.conf, base.conf);
    return mark(0, laid.cols[k], c, c < (conf[k] ?? 1) && base.why ? base.why : why[k]);
  });
  return { line: laid.chords, lyric: laid.lyric, marks: bars };
}

/** Chord rows for an empty section: the chart's lines, else its chords four to a row. */
function chordRows(part: ChartPart): string[] {
  if (part.lines.length) return part.lines.map(l => l.chords.join('   '));
  const out: string[] = [];
  for (let i = 0; i < part.chords.length; i += 4) out.push(part.chords.slice(i, i + 4).join('   '));
  return out;
}

// ---------- matching ----------

interface PartPick { part: ChartPart; conf: number; why: string }

/** The chart part for a section: same name, else kind and number (nearest lower), else in order. */
function partFor(name: string, kind: string, n: number, parts: ChartPart[], named: boolean, order: number, concat: ChartPart | null): PartPick | null {
  const same = parts.find(p => norm(p.name) === norm(name) && norm(name));
  if (same) return { part: same, conf: 1, why: '' };
  if (kind) {
    const ofKind = parts.filter(p => p.kind === kind);
    const exact = ofKind.find(p => p.n === n);
    if (exact) return { part: exact, conf: 1, why: '' };
    const lower = ofKind.filter(p => p.n <= n).at(-1) ?? ofKind[0];
    if (lower) return { part: lower, conf: 0.95, why: `uit ${lower.name} van de bron` };
  }
  if (named) return null;
  if (concat) return { part: concat, conf: 0.8, why: 'bron zonder secties' };
  const p = parts.filter(x => x.kind !== 'intro')[order] ?? parts[order];
  return p ? { part: p, conf: 0.45, why: 'sectie op volgorde gekozen' } : null;
}

/**
 * Source line for every target line: equal counts pair in order; with words
 * on both sides the lines align by syllable count (Needleman-Wunsch), so an
 * extra or a missing line falls where the counts say. Unmatched target lines
 * borrow the nearest matched source line and are to check.
 */
function mapLines(target: string[], src: ChartLine[], en: boolean): { line: ChartLine | null; conf: number; why: string }[] {
  const T = target.length, S = src.length;
  if (!S) return target.map(() => ({ line: null, conf: 1, why: '' }));
  if (S === T) return src.map(line => ({ line, conf: 1, why: '' }));
  const count = (s: string) => syllables(s, en).length || 1;
  const tc = target.map(count);
  const words = src.every(l => l.lyric !== undefined);
  const sc = src.map(l => (l.lyric !== undefined ? count(l.lyric) : 0));
  const sim = (i: number, j: number) => {
    if (!words) return 0.5;
    if (norm(target[i]) === norm(src[j].lyric!)) return 1.5;
    return 1 - Math.abs(tc[i] - sc[j]) / Math.max(tc[i], sc[j]);
  };
  const GAP = -0.2;
  const dp = Array.from({ length: T + 1 }, () => new Array<number>(S + 1).fill(0));
  for (let i = 1; i <= T; i++) dp[i][0] = i * GAP;
  for (let j = 1; j <= S; j++) dp[0][j] = j * GAP;
  for (let i = 1; i <= T; i++) for (let j = 1; j <= S; j++)
    dp[i][j] = Math.max(dp[i - 1][j - 1] + sim(i - 1, j - 1), dp[i - 1][j] + GAP, dp[i][j - 1] + GAP);
  const match: (number | null)[] = new Array(T).fill(null);
  for (let i = T, j = S; i > 0 && j > 0;) {
    if (dp[i][j] === dp[i - 1][j - 1] + sim(i - 1, j - 1)) { match[i - 1] = j - 1; i--; j-- }
    else if (dp[i][j] === dp[i - 1][j] + GAP) i--;
    else j--;
  }
  const dropped = S > T;
  return match.map((j, i) => {
    if (j !== null) return { line: src[j], conf: words ? (dropped ? 0.75 : 0.9) : 0.6, why: dropped ? 'de bron heeft hier een regel meer' : words ? '' : `de bron heeft ${S} regels, je tekst ${T}` };
    // A line the source does not have: the chords of the line before it (else after).
    let k = i - 1;
    while (k >= 0 && match[k] === null) k--;
    const near = k >= 0 ? match[k]! : match.find(x => x !== null) ?? 0;
    return { line: { chords: src[near].chords }, conf: CHECK, why: 'regel staat niet in de bron' };
  });
}

// ---------- A8: chords into the words ----------

export interface ChordFillOptions {
  /** Gereedschap only. Rework existing rows in this spot without adding fields. */
  redo?: 'paste' | 'chart';
  scope?: GapScope;
  /** Semitones chart → sounding, instead of P29's (the person chose one). */
  shift?: number;
}

const sungLines = (s: Section) => s.lines.filter(l => l.kind === 'pair' || l.kind === 'lyric');

/** Where a field goes: after the last field above the first section (lineKinds), else on top. */
function fieldRow(src: string): number {
  const kinds = lineKinds(src);
  let last = -1;
  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i].kind;
    if (k === 'kv' || k === 'grip' || k === 'link') last = i;
    else if (k !== 'blank') break;
  }
  return last + 1;
}

/** The chords of a chart, moved by `semis`, spelled as the band spells. */
function moved(chart: ChordChart, semis: number, flats: boolean | null): ChartPart[] {
  if (!semis) return chart.parts;
  const t = (c: string) => transposeChord(c, semis, flats);
  return chart.parts.map(p => ({ ...p, chords: p.chords.map(t), lines: p.lines.map(l => ({ ...l, chords: l.chords.map(t) })) }));
}

/** P29's verdict as a cap on every change, and the reason it gives. */
function verdictCap(pl: Plausibility, shift: number, capo: number): { cap: number; why: string } {
  switch (pl.verdict) {
    case 'past': return { cap: 1, why: '' };
    case 'getransponeerd': return { cap: 1, why: `getransponeerd ${signed(shift)}${pl.cause ? ` (${pl.cause})` : ''}, klinkend gezet${capo ? `, in vormen voor Capo: ${capo}` : ''}` };
    case 'niet te controleren': return { cap: 0.79, why: 'toonsoort niet te controleren' };
    case 'twijfelachtig': return { cap: CHECK, why: shift ? `twijfel: misschien getransponeerd ${signed(shift)}` : 'twijfel: schema lijkt maar deels op dit liedje' };
    default: return { cap: 0.3, why: 'schema past niet bij dit liedje' };
  }
}

function chordEdits(src: string, song: Song, parts: ChartPart[], gaps: SectionGaps[], scope: GapScope, cap: { cap: number; why: string }, redo?: ChordFillOptions['redo']): { edits: FillEdit[]; notes: RowNote[]; unused: string[] } {
  const raw = src.split('\n');
  const en = english(song.sections.flatMap(s => sungLines(s).map(l => (l as { lyric: string }).lyric)));
  const all = song.sections.map((s, i) => ({ s, i, kind: sectionKind(s.name), name: s.name }));
  const seen: Record<string, number> = {};
  const nums = all.map(x => { seen[x.kind] = (seen[x.kind] ?? 0) + 1; const m = /(\d+)\s*$/.exec(x.name); return m ? +m[1] : seen[x.kind] });
  const named = all.some((x, k) => parts.some(p => (norm(p.name) && norm(p.name) === norm(x.name)) || (x.kind && p.kind === x.kind && nums[k] > 0)));
  // A sheet with one section, or a chart without sections, takes the chart as one run of lines.
  const plain = !named && (all.filter(x => sungLines(x.s).length).length <= 1 || parts.length === 1);
  const concat: ChartPart | null = plain ? { kind: '', n: 1, name: parts.length === 1 ? parts[0].name : '', chords: parts.flatMap(p => p.chords), lines: parts.every(p => p.lines.length) ? parts.flatMap(p => p.lines) : [] } : null;
  const inRows = (r: number) => !scope.rows || (r >= scope.rows[0] && r < scope.rows[1]);
  const edits: FillEdit[] = [], notes: RowNote[] = [], used = new Set<ChartPart>();
  // Lines placed without the chart's words are spread as one song once all are known (spread.ts).
  const jobs: { lyric: string; chords: string[]; src: ChartLine | null; base: { conf: number; why: string }; done: (p: Placed) => void }[] = [];
  let order = 0;
  for (const g of gaps) {
    const st = g.pieces.chords.state;
    const x = all[g.index];
    const ord = sungLines(x.s).length || g.sung ? order++ : order;
    if (!redo && st !== 'missing' && st !== 'partial') continue;
    const pick = partFor(x.name, x.kind, nums[g.index], parts, named, ord, concat);
    if (!pick) { notes.push({ section: g.index, row: g.row ?? g.from, level: 'Nakijken', why: 'geen deel in de bron voor deze sectie' }); continue }
    if (pick.part !== concat) used.add(pick.part); else parts.forEach(p => used.add(p));
    const base = { conf: Math.min(pick.conf, cap.cap), why: cap.cap < pick.conf ? cap.why : pick.why || cap.why };
    let lines = sungLines(x.s);
    if (redo) {
      // A pasted fragment with exactly as many lines as the selection belongs
      // there. For a full chart, match against the whole section first.
      const allLines = sourceRows(x.s);
      const local = allLines.filter(l => inRows(rowOf.get(l)!) && (l.kind !== 'pair' || inRows(rowOf.get(l)! + 1)));
      if (allLines.length && !local.length) continue;
      if (!allLines.length && x.s.lines.some(l => l.kind !== 'blank')) continue;
      lines = redo === 'paste' && parts.length === 1 && (!pick.part.lines.length || local.length === pick.part.lines.length) ? local : allLines;
    }
    if (!lines.length) {
      // An empty section: the chart's rows under its header.
      if (g.row === undefined || !inRows(g.row + 1)) continue;
      const rows = chordRows(pick.part), at = g.row + 1, conf = Math.min(LIKELY, base.conf);
      const bars = rows.map((r, k) => mark(k, r.search(/\S/), conf, base.conf < LIKELY ? base.why : 'akkoordregels uit de bron'));
      edits.push({ kind: 'chords', section: g.index, where: x.name, from: at, to: at, before: [], after: rows.map(r => r + cr(raw[g.row!])), bars, ...judged(bars, base) });
      continue;
    }
    const texts = lines.map(l => 'lyric' in l ? noCr(l.lyric) : '');
    const chartLines = pick.part.lines;
    const map = chartLines.length ? mapLines(texts, chartLines, en) : null;
    const spreadOver = chartLines.length ? null : spread(pick.part.chords, lines.length);
    const want = new Set(g.pieces.chords.rows ?? []);
    lines.forEach((l, k) => {
      const from = rowOf.get(l)!, row = from + (l.kind === 'pair' ? 1 : 0);
      if ((!redo && (l.kind !== 'lyric' || !want.has(row))) || !inRows(from) || !inRows(row)) return;
      const m = map?.[k];
      const chords = m ? m.line!.chords : spreadOver![k];
      if (!chords?.length) return;
      const lineBase = m && m.conf < 1 ? { conf: Math.min(base.conf, m.conf), why: base.conf <= m.conf ? base.why : m.why } : spreadOver && chords.length && pick.part.chords.length % lines.length ? { conf: Math.min(base.conf, 0.65), why: base.conf <= 0.65 ? base.why : 'akkoorden gelijk over de regels verdeeld' } : base;
      const end = cr(raw[row]);
      if (l.kind === 'chords') {
        const bars = [mark(0, 0, lineBase.conf, lineBase.why)];
        edits.push({ kind: 'chords', section: g.index, where: x.name, from, to: row + 1, before: [raw[row]], after: [chords.join('   ') + end], bars, ...judged(bars, lineBase) });
        return;
      }
      jobs.push({ lyric: raw[row], chords, src: m?.line?.cols ? m.line : null, base: lineBase, done: p =>
        edits.push({ kind: 'chords', section: g.index, where: x.name, from, to: row + 1, before: raw.slice(from, row + 1), after: [p.line + end, p.lyric + end], bars: p.marks, ...judged(p.marks, lineBase) }) });
    });
  }
  const loose = jobs.filter(j => !j.src);
  const spreads = new Map(spreadSong(loose.map(j => ({ text: noCr(j.lyric), n: j.chords.length })), en).map((s, k) => [loose[k], s]));
  for (const j of jobs) j.done(placeLine(j.lyric, j.chords, j.src, en, j.base, spreads.get(j)));
  // A part no section took, unless it repeats one that was taken (chorus 2 with the chords of chorus 1).
  const same = (a: ChartPart, b: ChartPart) => a.kind === b.kind && a.chords.join(' ') === b.chords.join(' ');
  return { edits, notes, unused: parts.filter(p => !used.has(p) && ![...used].some(u => same(u, p))).map(p => p.name) };
}

/**
 * A8: chords from a chart into the sections that lack them (sheetGaps), on the
 * syllables of the band's own words. Sounding chords by P29's shift; a chart
 * that fits only in doubt, or not at all, is proposed with every change to
 * check. Nothing is written outside the gaps and the scope.
 */
export function chordsIntoText(src: string, chart: ChordChart, opts: ChordFillOptions = {}): FillResult {
  const song = parseSong(src), scope = opts.scope ?? {};
  const gaps = sheetGaps(src, scope).sections;
  const pl = plausibility(chart.progression, src);
  const auto = pl.verdict === 'getransponeerd' || (pl.verdict === 'twijfelachtig' && pl.lean) ? pl.shift : 0;
  const shift = opts.shift ?? auto;
  // A sheet with Capo: holds shapes: a shift found against its sounding key moves the shapes less.
  const capo = Math.max(0, Math.min(11, parseInt(song.meta.capo ?? '', 10) || 0));
  const semis = shift - (pl.from === 'key' ? capo : 0);
  const flats = songFlats(src);
  const cap = verdictCap(pl, shift, pl.from === 'key' ? capo : 0);
  const { edits, notes, unused } = chordEdits(src, song, moved(chart, semis, flats), gaps, scope, cap, opts.redo);
  edits.sort((a, b) => a.from - b.from);
  const out: FillResult = {
    text: applyEdits(src, edits), edits, notes, source: chart.credit,
    unused,
    check: { verdict: pl.verdict, shift, cause: pl.cause, text: pl.text, plausibility: pl },
  };
  // Capo shapes one tap away: the chart as written plus Capo: (§3 J6). Only when the sheet has no capo yet.
  if (!opts.redo && shift > 0 && !capo && edits.length) {
    const alt = chordEdits(src, song, chart.parts, gaps, scope, { cap: cap.cap, why: cap.why.replace('klinkend gezet', `vormen met Capo: ${shift}`) }).edits;
    const row = fieldRow(src), end = cr(src.split('\n')[Math.max(0, row - 1)] ?? '');
    const field: FillEdit = {
      kind: 'field', section: -1, where: '', from: row, to: row, before: [], after: [`Capo: ${shift}${end}`],
      bars: [], conf: 1, level: 'Zeker', why: `de bron speelt in vormen met capo ${shift}`, taken: true,
    };
    const list = [field, ...alt].sort((a, b) => a.from - b.from);
    out.shapes = { capo: shift, label: `Vormen met Capo: ${shift}`, edits: list, text: applyEdits(src, list) };
  }
  return out;
}

// ---------- A9: words under the chords ----------

/** Lines of a lyrics source in stanzas. */
interface Stanza { lines: Cue[]; kind: string; name: string }

/** The lines of a source: an LRCLIB record or pasted words (readImport), or a pasted chart's words with its section names. */
function cuesOf(data: Imported): Cue[] {
  if (data.cues.length) return data.cues;
  const song = parseSong(data.body), out: Cue[] = [];
  for (const s of arranged(song)) {
    sungLines(s).forEach((l, k) => out.push({ text: noCr((l as { lyric: string }).lyric).trim().replace(/ +/g, ' '), ...(k === 0 ? { split: true, ...(s.name ? { label: s.name } : {}) } : {}) }));
  }
  if (!out.length) throw new Error('Geen zangregels gevonden.');
  return out;
}

function stanzas(cues: Cue[]): Stanza[] {
  const out: Stanza[] = [];
  cues.forEach((c, i) => {
    if (!i || c.split || c.label) out.push({ lines: [], kind: c.label ? sectionKind(c.label) : '', name: c.label ?? '' });
    out.at(-1)!.lines.push(c);
  });
  return out;
}

interface Play {
  seq: number;
  sec: Section;
  index: number;
  kind: string;
  /** Lines the section is likely to have: its words, else its chord rows. */
  expect: number;
  known: string[];
  /** Chord-only rows that can take words (not the chord row over a staff). */
  rows: Line[];
}

/** Editable song rows. A chord above a staff belongs to that staff, and
 * instrument lanes (including timing and labels) are never a lyric target. */
function sourceRows(sec: Section): Line[] {
  const staff = new Set(staffGroups(sec.lines).flatMap(x => x.chord === undefined ? [] : [x.chord]));
  const lanes = new Set(sec.lanes?.flatMap(l => l.lines));
  return sec.lines.filter((l, i) => !lanes.has(l) && !staff.has(i) && (l.kind === 'chords' || l.kind === 'pair' || l.kind === 'lyric'));
}

function playsOf(song: Song, gaps: SectionGaps[], redo = false): Play[] {
  const byIndex = new Map(gaps.map(g => [g.index, g]));
  return arranged(song).flatMap((sec, seq) => {
    const index = song.sections.indexOf(sec), g = byIndex.get(index);
    if (!g) return [];
    if (redo) {
      const rows = sourceRows(sec);
      if (!rows.length && (!g.sung || sec.lines.some(l => l.kind !== 'blank'))) return [];
      // Current wording can be precisely what the user wants to replace.
      return [{ seq, sec, index, kind: sectionKind(sec.name), expect: rows.length, known: [], rows }];
    }
    if (!g.sung) return [];
    const staffChords = new Set(staffGroups(sec.lines).flatMap(x => (x.chord !== undefined ? [x.chord] : [])));
    const rows = sec.lines.filter((l, i) => l.kind === 'chords' && !staffChords.has(i));
    const known = sungLines(sec).map(l => norm((l as { lyric: string }).lyric));
    return [{ seq, sec, index, kind: sectionKind(sec.name), expect: known.length || rows.length, known, rows }];
  });
}

/** Stanza for every play, in order (Needleman-Wunsch on kind, line count and the words a section has). */
function matchStanzas(plays: Play[], st: Stanza[]): (number | null)[] {
  const score = (p: Play, s: Stanza) => {
    let v = 0;
    const words = s.lines.map(c => norm(c.text));
    if (p.known.length) v += p.known[0] === words[0] ? 4 : -2;
    if (p.kind && s.kind) v += p.kind === s.kind ? 2 : -3;
    if (p.expect) { const d = Math.abs(p.expect - s.lines.length); v += d === 0 ? 1.5 : d === 1 ? 0.5 : -Math.min(2, d / 2) }
    return v;
  };
  const P = plays.length, S = st.length, GAP = -0.5;
  const dp = Array.from({ length: P + 1 }, (_, i) => Array.from({ length: S + 1 }, (_, j) => (i + j) * GAP));
  for (let i = 1; i <= P; i++) for (let j = 1; j <= S; j++)
    dp[i][j] = Math.max(dp[i - 1][j - 1] + score(plays[i - 1], st[j - 1]), dp[i - 1][j] + GAP, dp[i][j - 1] + GAP);
  const out: (number | null)[] = new Array(P).fill(null);
  for (let i = P, j = S; i > 0 && j > 0;) {
    const s = score(plays[i - 1], st[j - 1]);
    if (dp[i][j] === dp[i - 1][j - 1] + s) { if (s > 0) out[i - 1] = j - 1; i--; j-- }
    else if (dp[i][j] === dp[i - 1][j] + GAP) i--;
    else j--;
  }
  return out;
}

/** Without stanzas (a synced record with few pauses): the lines spread over the plays by their expected length. */
function splitFlat(plays: Play[], cues: Cue[]): Stanza[] {
  const total = plays.reduce((n, p) => n + Math.max(1, p.expect), 0), out: Stanza[] = [];
  const exact = total === cues.length;
  let at = 0;
  plays.forEach((p, k) => {
    const n = k === plays.length - 1 ? cues.length - at : exact ? Math.max(1, p.expect) : Math.max(1, Math.round((cues.length * Math.max(1, p.expect)) / total));
    out.push({ lines: cues.slice(at, at + n), kind: p.kind, name: '' });
    at += n;
  });
  return out;
}

/** A chord row as plain chords for a sung line: bar marks, held bars, beat dots and a chord held into the next bar out. */
function plainRow(row: string): string {
  const g = gridLine(row);
  if (!g) return row;
  const indent = /^\s*/.exec(row)![0];
  const toks = [...g.lead, ...g.measures.flatMap(m => m.tokens)].filter(t => !isHeld(t) && !isBeatDot(t));
  return indent + toks.filter((t, i) => t !== toks[i - 1]).join(' ');
}

/** The words of an empty sung section, or under its chord rows, as aligned rows (alignment.ts align). */
function laidOut(lines: string[], chunk: Cue[], end: number | undefined, en: boolean): string[] {
  return align(lines, chunk, end, en, null);
}

export interface TextFillOptions {
  /** Gereedschap only. Allow replacement of words in the chosen spot. */
  redo?: boolean;
  scope?: GapScope;
  /** How the proposal names the source ("LRCLIB", "Geplakt"); default from the import's format. */
  source?: string;
}

/**
 * A9: words from a lyrics source (an LRCLIB record the member fetched, or
 * pasted words or a pasted chart) under the chord rows of the sections that
 * lack them (sheetGaps). Sections that already have words anchor the match and
 * are never touched. Words stay inside the band (AGENTS rule 1): this only
 * reads what it is handed.
 */
export function textIntoChords(src: string, lyrics: Imported | string, opts: TextFillOptions = {}): FillResult {
  const data = typeof lyrics === 'string' ? readImport(lyrics) : lyrics;
  const cues = cuesOf(data);
  const source = opts.source ?? (data.format === 'LRCLIB' || data.format === 'LRC' ? 'LRCLIB' : 'Geplakt');
  const song = parseSong(src), scope = opts.scope ?? {};
  const all = sheetGaps(src).sections;
  const inScope = new Set(sheetGaps(src, scope).sections.map(g => g.index));
  const plays = playsOf(song, all, opts.redo);
  const raw = src.split('\n');
  const en = english(cues.map(c => c.text));
  const gapOf = new Map(all.map(g => [g.index, g]));
  if (!plays.length) return { text: src, edits: [], notes: [], source, unused: [] };

  let st = stanzas(cues);
  const labelled = st.some(s => s.name);
  const inRows = (a: number, b: number) => !scope.rows || (a >= scope.rows[0] && b <= scope.rows[1]);
  // One unlabelled fragment matching the selected lines goes exactly there.
  const targets = new Map<Line, Cue>();
  if (opts.redo && !labelled) {
    const local = [...new Set(plays.filter(p => inScope.has(p.index)).flatMap(p => p.rows))]
      .filter(l => inRows(rowOf.get(l)!, rowOf.get(l)! + (l.kind === 'pair' ? 2 : 1)))
      .sort((a, b) => rowOf.get(a)! - rowOf.get(b)!);
    if (local.length === cues.length) local.forEach((l, i) => targets.set(l, cues[i]));
  }
  if (!labelled && st.length < plays.length) st = splitFlat(plays, cues);
  const match = matchStanzas(plays, st);
  const taken = new Set(match.filter((j): j is number => j !== null));
  const edits: FillEdit[] = [], notes: RowNote[] = [];
  const done = new Set<Section>();
  // What a stanza says after its first line, as a check on a repeat.
  const words = (s: Stanza) => s.lines.map(c => norm(c.text)).join('\n');

  plays.forEach((p, k) => {
    if (done.has(p.sec)) return;
    done.add(p.sec);
    const g = gapOf.get(p.index)!;
    if ((!opts.redo && g.pieces.lyrics.state !== 'missing') || !inScope.has(p.index)) return;
    const j = match[k];
    const local = p.rows.filter(l => targets.has(l));
    if (targets.size && !local.length) return;
    if (j === null && !local.length) { notes.push({ section: p.index, row: g.row ?? g.from, level: 'Nakijken', why: 'geen tekst voor deze sectie in de bron' }); return }
    const chunk = local.length ? local.map(l => targets.get(l)!) : st[j!].lines;
    const nextAt = j === null || local.length ? undefined : st[j + 1]?.lines[0]?.at;
    // The section's other plays: their stanzas must say the same.
    const again = plays.map((q, i) => ({ q, j: match[i] })).filter(x => x.q.sec === p.sec && x.q !== p && x.j !== null);
    const agree = !local.length && j !== null && again.length ? again.every(x => words(st[x.j!]) === words(st[j])) : null;
    const anchored = !local.length && j !== null && !!(st[j].kind && st[j].kind === p.kind);
    let conf = anchored ? 0.8 : 0.7, why = anchored ? 'strofe hoort bij deze sectie' : 'strofe op volgorde gekozen';
    if (agree === true) { conf = Math.max(conf, 0.85); why = 'herhaling klopt' }
    if (agree === false) { conf = CHECK; why = 'de herhaling heeft andere tekst' }
    const rows = local.length ? local : p.rows;
    const end = g.row !== undefined ? cr(raw[g.row]) : '';
    if (!rows.length) {
      // An empty sung section: the words under its header, without chords.
      if (g.row === undefined || !inRows(g.row + 1, g.row + 1)) return;
      const after = chunk.map(c => c.text + end), c2 = Math.min(conf, LIKELY);
      const bars = after.map((_, i) => mark(i, 0, c2, c2 < conf ? why : 'tekst zonder akkoorden'));
      edits.push({ kind: 'lyrics', section: p.index, where: p.sec.name, from: g.row + 1, to: g.row + 1, before: [], after, bars, ...judged(bars, { conf: c2, why }) });
      return;
    }
    if (opts.redo || rows.length === chunk.length) {
      // Line for line: the words under each chord row, the chords on their syllables.
      rows.forEach((l, i) => {
        const row = rowOf.get(l)!;
        const to = row + (l.kind === 'pair' ? 2 : 1);
        if (!inRows(row, to) || !chunk[i]) return;
        const text = noCr(raw[row]), e = cr(raw[row]);
        const plain = plainRow(text);
        if (rows.length !== chunk.length) { conf = CHECK; why = 'de bron heeft een ander aantal regels' }
        if (l.kind === 'lyric') {
          const bars = [mark(0, 0, conf, why)];
          edits.push({ kind: 'lyrics', section: p.index, where: p.sec.name, from: row, to, before: [raw[row]], after: [chunk[i].text + e], bars, ...judged(bars, { conf, why }) });
          return;
        }
        const next = chunk[i + 1]?.at ?? nextAt;
        const after = laidOut([plain], [chunk[i]], next, en).map(x => x + e);
        const grid = plain !== text;
        const withBars = grid ? laidOut([text], [chunk[i]], next, en).map(x => x + e) : undefined;
        const lc = chunk[i].words?.length && anchored && agree !== false ? Math.max(conf, 0.85) : conf;
        const bars = tokenize(after[0]).filter(t => t.chord).map(t => mark(0, t.col, lc, why));
        edits.push({
          kind: 'lyrics', section: p.index, where: p.sec.name, from: row, to, before: raw.slice(row, to), after, bars,
          ...judged(bars, { conf: lc, why }), ...(grid ? { dropsBars: true, withBars } : {}),
        });
      });
      return;
    }
    // Rows and lines differ: one change for the section's body, to check.
    const body = p.sec.lines.map(l => rowOf.get(l)!).filter(r => r !== undefined);
    const content = body.filter(r => raw[r].trim());
    const from = content[0], to = content.at(-1)! + 1;
    if (from === undefined || !inRows(from, to)) return;
    const before = raw.slice(from, to), e = cr(before[0]);
    const lines = before.map(noCr);
    const plain = lines.map(l => (isChordLine(l) ? plainRow(l) : l));
    const after = laidOut(plain, chunk, nextAt, en).map(x => x + e);
    const grid = plain.some((l, i) => l !== lines[i]);
    const withBars = grid ? laidOut(lines, chunk, nextAt, en).map(x => x + e) : undefined;
    const reason = `${rows.length} akkoordregel${rows.length === 1 ? '' : 's'}, ${chunk.length} zangregel${chunk.length === 1 ? '' : 's'}: nakijken`;
    const bars = after.flatMap((l, i) => (isChordLine(noCr(l)) ? [mark(i, Math.max(0, l.search(/\S/)), CHECK, reason)] : []));
    edits.push({
      kind: 'lyrics', section: p.index, where: p.sec.name, from, to, before, after, bars,
      ...judged(bars, { conf: CHECK, why: reason }), ...(grid ? { dropsBars: true, withBars } : {}),
    });
  });

  // Stanzas no section took: a new section after the one before it, not ticked (§3 J2, "Nieuw").
  const unused: string[] = [];
  st.forEach((s, j) => {
    if (taken.has(j)) return;
    const name = s.name || (s.kind ? PART_NAME[s.kind] : '') || 'Zang';
    unused.push(name);
    if (scope.sections || scope.rows) return;
    // After the section of the nearest earlier matched play, else before the first section.
    let k = -1;
    for (let i = 0; i < match.length; i++) if (match[i] !== null && match[i]! < j) k = i;
    const prev = k >= 0 ? gapOf.get(plays[k].index)! : null;
    let at = prev ? prev.to : (all[0]?.row ?? raw.length);
    if (prev) while (at > prev.from + 1 && !raw[at - 1].trim()) at--;
    if (edits.some(e => e.from === at || (e.from < at && e.to > at))) return;
    const header = '[' + uniqueName(song, name) + ']';
    const after = prev ? ['', header, ...s.lines.map(c => c.text)] : [header, ...s.lines.map(c => c.text), ''];
    const bars = [mark(prev ? 1 : 0, 0, 0.3, 'nieuw: staat niet in je blad')];
    edits.push({ kind: 'lyrics', section: -1, where: name, from: at, to: at, before: [], after, bars, ...judged(bars, { conf: 0.3, why: '' }) });
  });
  edits.sort((a, b) => a.from - b.from || a.to - b.to);
  return { text: applyEdits(src, edits), edits, notes, source, unused };
}

function uniqueName(song: Song, name: string): string {
  const have = new Set(song.sections.map(s => s.name.toLowerCase()));
  if (!have.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!have.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}
