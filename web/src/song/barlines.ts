// Bar lines from timing, written into the text (AANVULLEN.md §4). Pure, no
// DOM. The bar grid comes from music/downbeat.ts; this module maps the song's
// rows onto the clock, decides the bars of every chord-only row and typed tab
// staff, and writes them:
//
//   Am7 Dmaj7 Am7 E7sus4          ->  | Am7 | Dmaj7 | Am7 | E7sus4 |
//   E7 Am7 Dmaj7 (E7 a pickup)    ->  E7 | Am7 | Dmaj7 |
//   G held for two bars           ->  | G | % |
//   Am, F on beat 4               ->  | Am . . F |
//
// Band leader's decisions (18 Dec 2026): bar lines go only on chord-only rows
// and tab staves, never on a sung line or the chord line above it; sung lines
// and their times are evidence for the meter and the first beat only. Chord
// order and symbols never change. A row is one change (RowEdit): dropping a
// single bar line from a row would change what the other bars mean, so a row
// with a bar to check (Nakijken) is left out by default (`taken`) and the
// person ticks it. Confidence never goes into the text.
//
// Sources, best first: taps on first beats (Meetikken), tempo spans and chord
// changes from analysis of a take, line and word times plus Tempo: (§4.6.1),
// and counting from Tempo:, Time: and Duration: or section stamps (§4.6.2).

import { barLen, parseMeter, parseTempo, type Meter } from '../music/beat.ts';
import {
  chooseLevel, fitMeter, fitOrigin, meterOver, levelOf, nearestBeat, phaseScores, slowing, spanBeats, stepLevel, tapBars, tempoBeats,
  type Beat, type Evidence, type Grid, type Level, type Span,
} from '../music/downbeat.ts';
import type { Change } from '../music/estimate.ts';
import { tokenize } from './chord.ts';
import { gridLine, lineBarCount } from './gridline.ts';
import { savedVocals, vocalNames } from './import.ts';
import { arranged, parseSong, rowOf, type Line, type Section, type Song } from './parse.ts';
import { downbeat as firstStress, syllableTimes } from './place.ts';
import { staffGroups, type StaffGroup } from './staff.ts';
import { english, syllables } from './syllable.ts';
import { songLength, timeline } from './timeline.ts';

/** A sung line's time: in play order, or by section play (seq) and sung-line index in it. */
export interface TimedLine {
  seq?: number;
  line?: number;
  start: number;
  end?: number;
  /** The line as timed (spaces collapsed, as import.ts savedVocals) and its word marks. */
  text?: string;
  words?: { col: number; offset: number }[];
}

/** Everything bar lines can be worked out from (§4.1). Times: seconds on one clock. */
export interface BarInputs {
  /** Tempo spans from analysis (pulse.ts), with an optional consistency. */
  beats?: Span[];
  /** Taps on first beats (Meetikken). */
  taps?: number[];
  /** Chord changes from analysis of the same audio. */
  changes?: Change[];
  /** Onset strength per beat of the analysis grid. */
  accents?: number[];
  /** Section plays (index in play order) with known start times. */
  sections?: { seq: number; start: number; end?: number }[];
  /** Timed sung lines. */
  lines?: TimedLine[];
  meter?: Meter;
  bpm?: number;
  duration?: number;
}

/** Part of the song to write: sections by index in song.sections, and/or a source row range [from, to). */
export interface BarScope { sections?: number[]; rows?: [number, number] }

/** One bar (measure) of a written row. */
export interface Bar {
  /** Line within the edit's `after` and the column of the "|" that opens the bar. */
  line: number;
  col: number;
  /** Start time of the bar, when it was timed. */
  at?: number;
  conf: number;
  level: Level;
  /** Short reason for the card ("akkoordwissel op tel 1"). */
  why: string;
}

/** A rewritten row (or staff, with the chord row above it): one change for the proposal. */
export interface RowEdit {
  /** chords and staff: bar lines (this module); lyrics and field: Aanvullen A8/A9 (fill.ts). */
  kind: 'chords' | 'staff' | 'lyrics' | 'field';
  /** Index in song.sections. */
  section: number;
  /** Source rows [from, to) replaced by `after`. */
  from: number;
  to: number;
  before: string[];
  after: string[];
  bars: Bar[];
  /** The weakest bar's. */
  conf: number;
  level: Level;
  why: string;
  /** Taken by default: no bar is Nakijken. */
  taken: boolean;
}

/** A row that is left as it is, with the reason (shown in the proposal). */
export interface RowNote { section: number; row: number; level: Level; why: string }

export type BarSource = 'taps' | 'analysis' | 'tempo' | 'count';

export interface BarResult {
  /** The text with every edit applied (taken or not). */
  text: string;
  edits: RowEdit[];
  notes: RowNote[];
  source: BarSource;
  /** The meter used: beats per bar, its unit, and how sure (1 when Time: gave it). */
  meter: { beats: number; unit: number; conf: number; given: boolean };
}

// ---------- the text's own times (§4.6) ----------

/** Inputs from the text alone: Tempo:, Time:, Duration:, section stamps, Line times and Word times. */
export function textInputs(src: string): BarInputs {
  const song = parseSong(src), out: BarInputs = {};
  if (song.meta.time) out.meter = parseMeter(song.meta.time);
  const bpm = parseTempo(song.meta.tempo);
  if (bpm) out.bpm = bpm;
  const d = songLength(song);
  if (d) out.duration = d;
  const secs = arranged(song), seen = new Map<Section, number>();
  const stamps: { seq: number; start: number }[] = [];
  secs.forEach((s, seq) => {
    const occ = seen.get(s) ?? 0; seen.set(s, occ + 1);
    const t = occ ? s.reps?.[occ - 1] : s.at;
    if (t !== undefined) stamps.push({ seq, start: t });
  });
  if (stamps.length) out.sections = stamps;
  let cues: ReturnType<typeof savedVocals>['cues'] = [];
  try { cues = savedVocals(src).cues } catch { cues = [] }
  if (cues.length && cues.every(c => c.at !== undefined)) {
    const names = vocalNames(song), lines: TimedLine[] = [];
    let k = 0;
    secs.forEach((s, seq) => {
      if (!names.includes(s.name)) return;
      let line = 0;
      for (const l of s.lines) if (l.kind === 'pair' || l.kind === 'lyric') {
        const c = cues[k++];
        lines.push({ seq, line: line++, start: c.at!, ...(c.end !== undefined ? { end: c.end } : {}), text: c.text, ...(c.words?.length ? { words: c.words } : {}) });
      }
    });
    out.lines = lines;
  }
  return out;
}

// ---------- the song on the clock ----------

interface Item {
  kind: 'sung' | 'row' | 'staff';
  /** Index of the item's first line in the section. */
  at: number;
  /** Weight: bars it is likely to take. */
  w: number;
  line?: Line;
  group?: StaffGroup;
  cue?: TimedLine;
  /** Window on the clock. */
  a: number;
  b: number;
}

interface Occ {
  seq: number;
  sec: Section;
  index: number;
  occ: number;
  start: number;
  end: number;
  known: boolean;
  items: Item[];
}

/** Bars a chord row takes as written: its measures, or one per chord (× its repeat). */
const rowWeight = (chords: string) => {
  const rep = /\s(?:[x×](\d{1,2})|(\d{1,2})[x×])\s*$/i.exec(chords);
  return lineBarCount(chords) * (gridLine(chords) ? 1 : rep ? +(rep[1] ?? rep[2]) : 1);
};

function itemsOf(sec: Section): Item[] {
  const groups = staffGroups(sec.lines), out: Item[] = [];
  for (let i = 0; i < sec.lines.length; i++) {
    const g = groups.find(x => x.from === i);
    if (g) {
      const chord = g.chord !== undefined ? sec.lines[g.chord] as { kind: 'chords'; chords: string } : undefined;
      out.push({ kind: 'staff', at: i, w: chord ? rowWeight(chord.chords) : g.staff ? g.staff.cuts.length + 1 || 2 : 2, group: g, a: 0, b: 0 });
      i = g.to - 1;
      continue;
    }
    const l = sec.lines[i];
    if (l.kind === 'pair') out.push({ kind: 'sung', at: i, w: lineBarCount(l.chords), line: l, a: 0, b: 0 });
    else if (l.kind === 'lyric') out.push({ kind: 'sung', at: i, w: 1, line: l, a: 0, b: 0 });
    else if (l.kind === 'chords') out.push({ kind: 'row', at: i, w: rowWeight(l.chords), line: l, a: 0, b: 0 });
  }
  return out;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Spread items over [a, b) by weight. */
function spread(items: Item[], a: number, b: number) {
  const total = sum(items.map(x => x.w)) || 1;
  let t = a;
  for (const x of items) { x.a = t; t += ((b - a) * x.w) / total; x.b = t }
}

/** Every section play with its window and its items' windows. */
function layout(song: Song, inp: BarInputs, bar: number): Occ[] {
  const secs = arranged(song), seen = new Map<Section, number>();
  const occs: Occ[] = secs.map((sec, seq) => {
    const occ = seen.get(sec) ?? 0; seen.set(sec, occ + 1);
    return { seq, sec, index: song.sections.indexOf(sec), occ, start: 0, end: 0, known: false, items: itemsOf(sec) };
  });
  // Timed sung lines onto their items.
  const sungItems = occs.flatMap(o => o.items.filter(x => x.kind === 'sung').map((x, line) => ({ o, x, line })));
  (inp.lines ?? []).forEach((l, k) => {
    const hit = l.seq !== undefined ? sungItems.find(s => s.o.seq === l.seq && s.line === (l.line ?? 0)) : sungItems[k];
    if (hit) hit.x.cue = l;
  });
  // Section starts: given, else from a timed sung line in it.
  for (const o of occs) {
    const g = inp.sections?.find(s => s.seq === o.seq);
    if (g) { o.start = g.start; o.known = true; continue }
    const i = o.items.findIndex(x => x.cue);
    if (i >= 0) { o.start = o.items[i].cue!.start - sum(o.items.slice(0, i).map(x => x.w)) * bar; o.known = true }
  }
  const est = timeline(song, { bpm: inp.bpm ?? null, beats: inp.meter?.beats ?? 4 });
  const lastEnd = inp.duration ?? null;
  // Where a known play's music ends: after its last timed line and the items after it.
  const freeAfter = (o: Occ) => {
    const i = o.items.map(x => !!x.cue).lastIndexOf(true);
    if (i < 0) return o.start + sum(o.items.map(x => x.w)) * bar;
    const c = o.items[i].cue!;
    return (c.end ?? c.start + o.items[i].w * bar) + sum(o.items.slice(i + 1).map(x => x.w)) * bar;
  };
  if (!occs.some(o => o.known)) occs.forEach((o, i) => { o.start = est[i]?.start ?? 0 });
  else {
    for (let i = 0; i < occs.length;) {
      if (occs[i].known) { i++; continue }
      let j = i;
      while (j < occs.length && !occs[j].known) j++;
      const prev = occs[i - 1], next = occs[j];
      const from = prev ? Math.min(freeAfter(prev), next ? next.start : Infinity) : next ? Math.max(0, next.start - sum(occs.slice(i, j).flatMap(o => o.items.map(x => x.w))) * bar) : 0;
      const weights = occs.slice(i, j).map(o => Math.max(1, sum(o.items.map(x => x.w))));
      const to = next ? next.start : from + sum(weights) * bar;
      let t = from;
      for (let k = i; k < j; k++) { occs[k].start = t; t += ((to - from) * weights[k - i]) / sum(weights) }
      i = j;
    }
  }
  occs.forEach((o, i) => {
    const g = inp.sections?.find(s => s.seq === o.seq);
    o.end = g?.end ?? (occs[i + 1] ? occs[i + 1].start : Math.max(lastEnd ?? 0, o.known ? freeAfter(o) : o.start + sum(o.items.map(x => x.w)) * bar));
    if (o.end < o.start) o.end = o.start;
    // Items: timed lines are anchors, the others share the gaps by weight.
    let run: Item[] = [], from = o.start;
    const flush = (to: number) => { if (run.length) spread(run, from, Math.max(from, to)); run = [] };
    for (const x of o.items) {
      if (!x.cue) { run.push(x); continue }
      flush(x.cue.start);
      // A line with an end is fixed; without one it shares the time to the next anchor with what follows.
      if (x.cue.end !== undefined) { x.a = x.cue.start; x.b = x.cue.end; from = x.cue.end } else { run = [x]; from = x.cue.start }
    }
    flush(o.end);
  });
  return occs;
}

// ---------- evidence from the text ----------

/** A lyric as the timed cue saw it (spaces collapsed) and where each column went. */
function squash(lyric: string): { text: string; map: number[] } {
  const lead = lyric.length - lyric.trimStart().length, map: number[] = [];
  let text = '';
  for (let i = 0; i < lyric.length; i++) {
    map.push(Math.max(0, text.length - (lyric[i] === ' ' && text.endsWith(' ') ? 1 : 0)));
    if (i < lead) continue;
    if (lyric[i] === ' ' && (text.endsWith(' ') || !text)) continue;
    text += lyric[i];
  }
  return { text: text.trimEnd(), map };
}

/** Stressed line starts and, with word times, the times of chords anchored on syllables (§4.6.1). */
function textEvidence(occs: Occ[]): { stresses: { t: number; w: number }[]; changes: number[] } {
  const stresses: { t: number; w: number }[] = [], changes: number[] = [];
  for (const o of occs) for (const x of o.items) {
    const c = x.cue;
    if (!c || !x.line) continue;
    const lyric = x.line.kind === 'pair' ? x.line.lyric : x.line.kind === 'lyric' ? x.line.lyric : '';
    const text = c.text ?? squash(lyric).text, en = english([text]);
    const syls = syllables(text, en);
    const span = Math.max(0, (c.end ?? x.b) - c.start);
    const times = c.words?.length ? syllableTimes({ text, words: c.words }, syls, span) : null;
    if (times && syls.length) {
      stresses.push({ t: c.start + times[firstStress(text, syls, en)], w: 1 });
      if (x.line.kind === 'pair') {
        const { map } = squash(lyric);
        for (const tk of tokenize(x.line.chords)) {
          if (!tk.chord || tk.col >= lyric.length) continue;
          const col = map[tk.col];
          let s = -1;
          for (let i = 0; i < syls.length; i++) if (syls[i].col <= col) s = i;
          if (s >= 0) changes.push(c.start + times[s]);
        }
      }
    } else stresses.push({ t: c.start, w: 0.5 });
  }
  return { stresses, changes };
}

// ---------- bars on the clock ----------

interface ClockBar {
  t: number;
  end: number;
  /** Local beat length. */
  beat: number;
  conf: number;
  /** Factors below 1 and why. */
  flags: { f: number; why: string }[];
}

const mod = (a: number, m: number) => ((a % m) + m) % m;

/** The bars of every play, with the passage's downbeat confidence and flags (§4.3, §4.4). */
function clockBars(occs: Occ[], grid: Grid, ev: Evidence, m: number, p0: number, conf0: number, taps: boolean): ClockBar[][] {
  const beats = grid.beats, out: ClockBar[][] = [];
  const firstAt = (t: number) => { let k = 0; while (k < beats.length && beats[k].t < t) k++; return k };
  let p = p0;
  let prevBars: ClockBar[] | null = null;
  for (const o of occs) {
    const len0 = beats.length > 1 ? nearestBeat(beats, o.start).len : 0.5;
    const k0 = firstAt(o.start - len0 / 4), k1 = firstAt(o.end - len0 / 4);
    let conf = conf0;
    if (!taps && k1 > k0) {
      // A new tempo span within half a bar of the section start: the new grid starts here.
      const restart = grid.changes.some(c => Math.abs(c - o.start) <= (m * len0) / 2) && k0 > 0 && beats[k0].span !== beats[k0 - 1].span;
      const scores = phaseScores(beats, ev, m, k0, k1);
      const best = scores.reduce((a, s) => (s.score > a.score ? s : a));
      const second = (q: number) => Math.max(0, ...scores.filter(s => s.p !== q).map(s => s.score));
      if (restart) {
        // A new tempo: its own phase, from the evidence in it, else the section start.
        p = best.hard >= 2 && best.score > 0 ? best.p : mod(k0, m);
        conf = best.hard >= 2 && best.score > 0 ? Math.min(1, best.score) * (1 - second(p) / best.score) : Math.min(conf, 0.5);
      } else if (best.hard >= 2 && best.p !== p && best.score - scores[p].score >= 0.25) {
        // The section is on another phase: the bar before it is odd (§4.3, per passage).
        const last = prevBars?.at(-1);
        if (last) last.flags.push({ f: 0.4, why: 'hier lijkt een maat korter of langer' });
        p = best.p;
        conf = Math.min(1, best.score) * (1 - second(p) / best.score);
      } else if (best.hard >= 2 && best.p === p && best.score > 0) {
        conf = Math.max(conf, Math.min(1, best.score) * (1 - second(p) / best.score));
      }
    }
    const bars: ClockBar[] = [];
    for (let k = k0; k < k1; k++) {
      if (mod(k - p, m) !== 0) continue;
      const beat = k + 1 < beats.length ? beats[k + 1].t - beats[k].t : len0;
      const end = k + m < beats.length ? beats[k + m].t : beats[k].t + m * beat;
      const flags: ClockBar['flags'] = [];
      const spanSet = new Set(beats.slice(k, Math.min(beats.length, k + m)).map(b => b.span));
      if (spanSet.size > 1) flags.push({ f: 0.4, why: 'tempo wisselt hier' });
      bars.push({ t: beats[k].t, end, beat, conf, flags });
    }
    out.push(bars);
    if (bars.length) prevBars = bars;
  }
  return out;
}

// ---------- writing a chord row ----------

interface Placed { tok: string; t?: number; bar: number; beat: number }

/** Chord tokens of a row in order, and its repeat suffix ("x2"), when the row is only chords. */
function rowChords(chords: string): { toks: string[]; suffix: string; plays: number } | null {
  const toks = tokenize(chords), out: string[] = [];
  let suffix = '', plays = 1;
  for (const [i, t] of toks.entries()) {
    const rep = /^(?:[x×](\d{1,2})|(\d{1,2})[x×]|\([x×]?(\d{1,2})[x×]?\))$/i.exec(t.text);
    if (rep && i === toks.length - 1 && out.length) { suffix = t.text; plays = +(rep[1] ?? rep[2] ?? rep[3]); continue }
    if (!t.chord || /\|/.test(t.text)) return null;
    out.push(t.text);
  }
  return out.length ? { toks: out, suffix, plays: Math.max(1, plays) } : null;
}

/** One bar's tokens from the chords in it (beats from 0). Even splits plain, others with a dot per beat. */
function barTokens(chords: { tok: string; beat: number }[], m: number): string[] {
  if (!chords.length) return ['%'];
  const n = chords.length;
  const even = m % n === 0 && chords.every((c, i) => c.beat === (i * m) / n);
  if (even) return chords.map(c => c.tok);
  const cells: string[] = new Array(m).fill('.');
  for (const c of chords) cells[Math.min(m - 1, c.beat)] = c.tok;
  return cells;
}

/** Render a grid row and the columns of its bar marks. */
function render(indent: string, pickup: string[], bars: string[][], suffix: string): { text: string; cols: number[] } {
  let text = indent + (pickup.length ? pickup.join(' ') + ' ' : '');
  const cols: number[] = [];
  for (const b of bars) { cols.push(text.length); text += '| ' + b.join(' ') + ' ' }
  text += '|' + (suffix ? ' ' + suffix : '');
  return { text, cols };
}

/** Place a row's chords on its bars: from change times when they match, else spread evenly. */
function placeChords(toks: string[], bars: ClockBar[], m: number, changes: Change[] | null): { placed: Placed[]; even: boolean } {
  const n = toks.length, B = bars.length;
  if (changes && changes.length === n) {
    const placed = toks.map((tok, i): Placed => {
      const t = changes[i].at;
      let bar = -1;
      for (let j = 0; j < B; j++) if (bars[j].t - bars[j].beat / 4 <= t) bar = j;
      if (bar < 0) return { tok, t, bar: -1, beat: 0 };
      const beat = Math.max(0, Math.min(m - 1, Math.round((t - bars[bar].t) / bars[bar].beat)));
      return { tok, t, bar, beat };
    });
    // Two chords on one beat: the later one moves on a beat when there is room.
    for (let i = 1; i < placed.length; i++) {
      const a = placed[i - 1], b = placed[i];
      if (b.bar === a.bar && b.beat <= a.beat && a.bar >= 0) b.beat = Math.min(m - 1, a.beat + 1);
    }
    return { placed, even: false };
  }
  const placed: Placed[] = [];
  if (B >= n) for (let i = 0; i < n; i++) placed.push({ tok: toks[i], bar: Math.floor((i * B) / n), beat: 0 });
  else for (let i = 0; i < n; i++) { const g = Math.round((i * B * m) / n); placed.push({ tok: toks[i], bar: Math.floor(g / m), beat: g % m }) }
  return { placed, even: B !== n };
}

/** The changes of analysis inside a window, matched to a row's chords in order (same count, or by root). */
function matchChanges(all: Change[] | undefined, toks: string[], a: number, b: number): Change[] | null {
  if (!all?.length) return null;
  const inside = all.filter(c => c.at >= a && c.at < b).sort((x, y) => x.at - y.at);
  if (inside.length === toks.length) return inside;
  const root = (s: string) => /^[A-G][#b]?/.exec(s.replace(/^\(/, ''))?.[0] ?? s;
  const out: Change[] = [];
  let j = 0;
  for (const t of toks) {
    while (j < inside.length && root(inside[j].chord) !== root(t)) j++;
    if (j >= inside.length) return null;
    out.push(inside[j++]);
  }
  return out;
}

// ---------- the whole song ----------

interface Ctx {
  m: number;
  grid: Grid | null;
  source: BarSource;
  changes?: Change[];
  ev: Evidence;
  /** Counting: Duration: and Tempo: leave room for half the bars the chords would take. */
  half: boolean;
}

/** Confidence and reason of one bar (§4.7): grid · downbeat · place · agree, capped at 1. */
function judge(ctx: Ctx, cb: ClockBar | null, place: { f: number; why: string } | null): { conf: number; why: string } {
  if (!cb || ctx.source === 'count') return { conf: 0.3, why: 'zonder tijden geteld' };
  const flags = [...cb.flags, ...(place ? [place] : [])];
  let agree = 1, agreeWhy = '';
  const ch = ctx.ev.changes ?? [];
  if (ctx.source !== 'taps' && ch.length) {
    const on = ch.some(t => Math.abs(t - cb.t) <= cb.beat / 4);
    const mid = ch.some(t => Math.abs(t - (cb.t + cb.end) / 2) <= cb.beat / 4);
    if (on) { agree = 1.15; agreeWhy = 'akkoordwissel op tel 1' } else if (mid) { flags.push({ f: 0.85, why: 'wissel midden in de maat' }) }
  }
  let conf = (ctx.grid?.conf ?? 0.5) * cb.conf * agree;
  for (const f of flags) conf *= f.f;
  conf = Math.max(0, Math.min(1, conf));
  // The reason is the weakest factor; without one, what the bar rests on.
  const causes = [...flags];
  if (cb.conf < 0.8) causes.push({ f: cb.conf, why: 'weinig houvast voor tel 1' });
  if (ctx.grid?.tie) causes.push({ f: 0.8, why: 'tempo dubbel of half?' });
  if (ctx.source === 'tempo') causes.push({ f: 0.5, why: 'geteld uit Tempo en zangtijden' });
  const worst = causes.reduce<{ f: number; why: string } | null>((a, f) => (!a || f.f < a.f ? f : a), null);
  const base = ctx.source === 'taps' ? 'getikt' : 'uit de analyse';
  return { conf, why: worst && worst.f < 0.8 ? worst.why : agreeWhy || base };
}

/** Bars of a window [a, b): the clock bars that start in it. */
const barsIn = (bars: ClockBar[], a: number, b: number) => bars.filter(x => x.t >= a - x.beat / 4 && x.t < b - x.beat / 2);

/** Bars of a chord-only row, or a note when the row is left alone. */
function writeRow(ctx: Ctx, line: string, x: Item, bars: ClockBar[] | null): { after: string[]; bars: Bar[] } | { note: string; level: Level } {
  const exp = line.replace(/\t/g, '    ');
  const indent = /^\s*/.exec(exp)![0];
  const existing = gridLine(exp);
  if (existing) {
    if (!bars || ctx.source === 'count') return { note: 'heeft al maatstrepen', level: 'Zeker' };
    const want = barsIn(bars, x.a, x.b).length, have = existing.measures.length * existing.times;
    return want === have || !want ? { note: 'heeft al maatstrepen', level: 'Zeker' } : { note: 'bestaande maatstrepen wijken af van de tellen', level: 'Nakijken' };
  }
  const rc = rowChords(exp);
  if (!rc) return { note: 'opmerking op de regel: zelf indelen', level: 'Nakijken' };
  const n = rc.toks.length, m = ctx.m;
  let clock = bars ? barsIn(bars, x.a, x.b) : null;
  let B: number;
  if (!clock || ctx.source === 'count') {
    // Counted (§4.6.2): one chord per bar, two when the song's length says it is half as long.
    B = ctx.half && n >= 2 ? Math.ceil(n / 2) : n;
    clock = null;
  } else {
    if (!clock.length) return { note: 'te kort voor een maat', level: 'Nakijken' };
    B = Math.round(clock.length / rc.plays);
    if (B < 1 || B * rc.plays !== clock.length) return { note: 'herhaling past niet op de tellen', level: 'Nakijken' };
    clock = clock.slice(0, B);
  }
  let placed: Placed[], even: boolean;
  if (clock) {
    const first = clock[0], barLenS = first.end - first.t;
    // A pickup sounds less than a bar before the first bar, and after the item
    // before this row: a change sung on the line above is that line's chord.
    const ch = matchChanges(ctx.changes, rc.toks, Math.max(first.t - barLenS, x.a - barLenS / 2), clock[B - 1].end);
    ({ placed, even } = placeChords(rc.toks, clock, m, ch));
    // A pickup is less than a bar before the first bar start.
    for (const p of placed) if (p.bar < 0 && p.t !== undefined && p.t < first.t - barLenS) return { note: 'akkoord ver voor de eerste maat', level: 'Nakijken' };
  } else {
    const fake = Array.from({ length: B }, (_, i): ClockBar => ({ t: i, end: i + 1, beat: 1 / m, conf: 0, flags: [] }));
    ({ placed, even } = placeChords(rc.toks, fake, m, null));
    even = false;
  }
  const pickup = placed.filter(p => p.bar < 0).map(p => p.tok);
  const per: { tok: string; beat: number }[][] = Array.from({ length: B }, () => []);
  for (const p of placed) if (p.bar >= 0) per[p.bar].push({ tok: p.tok, beat: p.beat });
  const cells = per.map(c => barTokens(c, m));
  // A long row splits at a bar line into rows of four bars (never inside a bar, never a repeated row).
  const chunks: number[][] = [];
  const split = cells.length > 8 && !rc.suffix;
  for (let i = 0; i < cells.length; i += split ? 4 : cells.length) chunks.push(Array.from({ length: Math.min(split ? 4 : cells.length, cells.length - i) }, (_, k) => i + k));
  const after: string[] = [], out: Bar[] = [];
  chunks.forEach((idx, li) => {
    const r = render(indent, li === 0 ? pickup : [], idx.map(i => cells[i]), li === chunks.length - 1 ? rc.suffix : '');
    after.push(r.text);
    idx.forEach((i, k) => {
      const cb = clock?.[i] ?? null;
      const place = even ? { f: 0.7, why: 'akkoorden gelijk over de maten verdeeld' } : null;
      const { conf, why } = judge(ctx, cb, place);
      out.push({ line: li, col: r.cols[k], ...(cb ? { at: cb.t } : {}), conf, level: levelOf(conf), why });
    });
  });
  return { after, bars: out };
}

const FILL = /[-—–]/;

/** Bar lines into a staff (and the chord row above it) where its columns divide evenly, or a note when they do not. */
function writeStaff(ctx: Ctx, rows: string[], g: StaffGroup, x: Item, bars: ClockBar[] | null, chordRow: string | null): { after: string[]; bars: Bar[] } | { note: string; level: Level } {
  if (!g.staff) return { note: 'In de tab-editor indelen', level: 'Nakijken' };
  if (g.staff.cuts.length) return { note: 'heeft al maatstrepen', level: 'Zeker' };
  const off = chordRow !== null ? 1 : 0;
  const lines = rows.map(r => r.replace(/\t/g, '    '));
  const strings = g.staff.rows.map((r, i) => ({ r, i: i + off })).filter(s => !s.r.annot);
  // The body between the opening and the closing bar, the same on every string.
  const open = strings.map(s => (lines[s.i][s.r.start] === '|' ? s.r.start : s.r.start - 1));
  const close = strings.map(s => (lines[s.i].trimEnd().endsWith('|') ? lines[s.i].trimEnd().length - 1 : lines[s.i].trimEnd().length));
  if (new Set(open).size > 1 || new Set(close).size > 1) return { note: 'In de tab-editor indelen', level: 'Nakijken' };
  const o = open[0], c = close[0], W = c - o - 1;
  let clock = bars ? barsIn(bars, x.a, x.b) : null, B: number;
  if (ctx.source === 'count' || !clock) {
    const rc = chordRow ? rowChords(chordRow) : null;
    if (!rc) return { note: 'In de tab-editor indelen', level: 'Nakijken' };
    clock = null;
    B = rc.toks.length * rc.plays;
  } else B = clock.length;
  if (B < 2) return B === 1 ? { note: 'één maat: geen maatstreep nodig', level: 'Zeker' } : { note: 'te kort voor een maat', level: 'Nakijken' };
  if (W < 2 * B) return { note: 'In de tab-editor indelen', level: 'Nakijken' };
  const free = (col: number) => strings.every(s => FILL.test(lines[s.i][col] ?? ''));
  // In the chord row above, a bar must stand apart from the chords.
  const apart = (col: number) => chordRow !== null && [col - 1, col, col + 1].every(k => k < 0 || (lines[0][k] ?? ' ') === ' ');
  const cuts: number[] = [];
  for (let j = 1; j < B; j++) {
    const ideal = o + Math.round((j * (W + 1)) / B), cands = [ideal, ideal - 1, ideal + 1].filter(col => free(col) && col > (cuts.at(-1) ?? o) + 1);
    const pick = cands.find(apart) ?? cands[0];
    if (pick === undefined) return { note: 'In de tab-editor indelen', level: 'Nakijken' };
    cuts.push(pick);
  }
  const edges = [o, ...cuts, c], widths = edges.slice(1).map((e, i) => e - edges[i] - 1);
  if (Math.max(...widths) - Math.min(...widths) > 1) return { note: 'In de tab-editor indelen', level: 'Nakijken' };
  const put = (s: string, col: number) => s.padEnd(col + 1).slice(0, col) + '|' + s.padEnd(col + 1).slice(col + 1);
  const after = lines.slice();
  for (const s of strings) for (const col of cuts) after[s.i] = put(after[s.i], col);
  // The chord row above keeps its columns: a bar goes where it stands apart, else the row stays.
  if (chordRow !== null) {
    if (cuts.every(apart)) { let s = lines[0]; for (const col of cuts) s = put(s, col); after[0] = s.trimEnd() }
  }
  const out: Bar[] = [o, ...cuts].map((col, i) => {
    const cb = clock?.[i] ?? null;
    const { conf, why } = judge(ctx, cb, null);
    return { line: strings[0].i, col, ...(cb ? { at: cb.t } : {}), conf, level: levelOf(conf), why };
  });
  return { after, bars: out };
}

/** Rows [from, to) of an item in the source. */
function rowsOf(sec: Section, x: Item): [number, number] {
  if (x.kind !== 'staff') { const r = rowOf.get(x.line!)!; return [r, r + 1] }
  const g = x.group!, first = rowOf.get(sec.lines[g.from])!, last = rowOf.get(sec.lines[g.to - 1])!;
  return [first, last + 1];
}

/**
 * Bar lines for the chord-only rows and tab staves of a song (§4.5), from the
 * best inputs given. Only rows inside `scope` change; the rest of the text is
 * byte-identical.
 */
export function writeBars(src: string, inp: BarInputs = textInputs(src), scope: BarScope = {}): BarResult {
  const song = parseSong(src), lines = src.split('\n'), raw = lines.map(l => l.replace(/\r$/, ''));
  const given = !!inp.meter;
  const m0 = inp.meter?.beats ?? 4;
  const barGuess = inp.bpm ? barLen(inp.bpm, inp.meter ?? { beats: 4, unit: 4 }) : 2;
  const occs = layout(song, inp, barGuess);
  const te = textEvidence(occs);
  const ev: Evidence = {
    changes: inp.changes?.length ? inp.changes.map(c => c.at) : te.changes,
    sections: occs.filter(o => inp.sections?.some(s => s.seq === o.seq)).map(o => o.start),
    stresses: te.stresses,
    ...(inp.accents ? { accents: inp.accents } : {}),
  };
  const end = Math.max(inp.duration ?? 0, ...occs.map(o => o.end)) + barGuess;
  const timed = !!(inp.lines?.length || inp.sections?.length || inp.changes?.length);

  let source: BarSource, grid: Grid | null = null, m = m0, p = 0, conf = 0, mConf = given ? 1 : 0;
  let tapInfo: ReturnType<typeof tapBars> | null = null;
  if ((inp.taps?.length ?? 0) >= 2) {
    source = 'taps';
    tapInfo = tapBars(inp.taps!, m);
    grid = { beats: tapInfo.beats, conf: 1, changes: [] };
    conf = 1; mConf = given ? 1 : 0.5;
  } else if (inp.beats?.length) {
    source = 'analysis';
    const lv = chooseLevel(inp.beats, ev.changes ?? []);
    grid = spanBeats(lv.spans);
    if (lv.tie) { grid.conf *= 0.8; grid.tie = true }
  } else if (inp.bpm && timed) {
    source = 'tempo';
    const events = [...(ev.stresses ?? []), ...(ev.changes ?? []).map(t => ({ t, w: 1 })), ...(ev.sections ?? []).map(t => ({ t, w: 2 }))];
    const origin = fitOrigin(inp.bpm, events);
    grid = tempoBeats(inp.bpm, origin, Math.min(0, ...occs.map(o => o.start)) - barGuess, end);
  } else source = 'count';
  if (grid && source !== 'taps') {
    // The meter over the section plays (each may sit on its own phase), then the phase over the song.
    const at = (t: number) => { let k = 0; while (k < grid!.beats.length && grid!.beats[k].t < t) k++; return k };
    const mo = meterOver(grid.beats, ev, occs.map(o => [at(o.start - 0.1), at(o.end - 0.1)] as [number, number]).filter(([a, b]) => b > a), given ? m0 : undefined);
    const fit = fitMeter(grid.beats, ev, mo.m);
    m = fit.m; p = fit.p; conf = fit.conf;
    if (!given) mConf = mo.conf;
  }
  let half = false;
  if (source === 'count' && inp.bpm && inp.duration) {
    const room = inp.duration / barLen(inp.bpm, inp.meter ?? { beats: 4, unit: 4 });
    const written = sum(occs.flatMap(o => o.items.map(x => x.w)));
    half = room < written * 0.7;
  }
  const ctx: Ctx = { m, grid, source, ...(inp.changes ? { changes: inp.changes } : {}), ev, half };
  const clock = grid ? clockBars(occs, grid, ev, m, p, conf, source === 'taps') : null;
  if (tapInfo && clock) {
    // Filled-in taps are Waarschijnlijk at best.
    const filled = new Set(tapInfo.filled.map(i => tapInfo!.starts[i]));
    // Bars that stretch at the end of the song: the band slows down (§4.4).
    const slow = new Set(slowing(tapInfo.starts).map(i => tapInfo!.starts[i]));
    for (const bars of clock) for (const b of bars) {
      if (filled.has(b.t)) b.flags.push({ f: 0.75, why: 'tik ontbrak hier' });
      if (slow.has(b.t)) b.flags.push({ f: 0.75, why: 'tempo zakt aan het eind' });
    }
  }

  const inScope = (idx: number, from: number, to: number) =>
    (!scope.sections || scope.sections.includes(idx)) && (!scope.rows || (from >= scope.rows[0] && to <= scope.rows[1]));
  const edits: RowEdit[] = [], notes: RowNote[] = [];
  const done = new Set<Section>();
  occs.forEach((o, oi) => {
    if (done.has(o.sec)) return;
    done.add(o.sec);
    const later = occs.map((x, i) => ({ x, i })).filter(({ x }) => x.sec === o.sec && x !== o);
    o.items.forEach((x, xi) => {
      if (x.kind === 'sung') return;
      const [from, to] = rowsOf(o.sec, x);
      if (!inScope(o.index, from, to)) return;
      const bars = clock?.[oi] ?? null;
      let res: ReturnType<typeof writeRow>;
      let kind: RowEdit['kind'] = 'chords';
      if (x.kind === 'row') res = writeRow(ctx, raw[from], x, bars);
      else {
        kind = 'staff';
        const g = x.group!;
        res = writeStaff(ctx, raw.slice(from, to), g, x, bars, g.chord !== undefined ? raw[from] : null);
      }
      if ('note' in res) { notes.push({ section: o.index, row: from, level: res.level, why: res.note }); return }
      // A repeat of the section checks the bars of its first play (§4.4).
      // Bar starts agree when the plays have as many bars, a whole number of beats apart alike.
      if (clock && source !== 'count') {
        const mine = barsIn(clock[oi], x.a, x.b);
        const checks = later.flatMap(({ x: lo, i }) => {
          const y = lo.items[xi], theirs = barsIn(clock[i], y.a, y.b);
          if (!mine.length || !theirs.length) return [];
          return [mine.length === theirs.length && mine.every((b, k) => Math.abs((b.t - mine[0].t) / b.beat - (theirs[k].t - theirs[0].t) / theirs[k].beat) <= 0.25)];
        });
        if (checks.length) {
          const agree = checks.every(Boolean);
          for (const b of res.bars) {
            b.conf = stepLevel(b.conf, agree ? 1 : -1);
            b.level = levelOf(b.conf);
            if (!agree) b.why = 'herhaling wijkt af';
          }
        }
      }
      const weakest = res.bars.reduce((a, b) => (b.conf < a.conf ? b : a), res.bars[0]);
      const before = lines.slice(from, to);
      // Keep a carriage return where the source had one.
      const after = res.after.map(l => (before[0].endsWith('\r') ? l + '\r' : l));
      if (after.length === before.length && after.every((l, i) => l === before[i])) return;
      edits.push({
        kind, section: o.index, from, to, before, after, bars: res.bars,
        conf: weakest?.conf ?? 0, level: weakest?.level ?? 'Nakijken', why: weakest?.why ?? '', taken: !res.bars.some(b => b.level === 'Nakijken'),
      });
    });
  });
  edits.sort((a, b) => a.from - b.from);
  const unit = inp.meter?.unit ?? (m === 6 ? 8 : 4);
  return { text: applyEdits(src, edits), edits, notes, source, meter: { beats: m, unit, conf: mConf, given } };
}

/** The text with the chosen edits applied (by default every edit); rows outside them stay byte-identical. */
export function applyEdits(src: string, edits: RowEdit[], take: (e: RowEdit) => boolean = () => true): string {
  const raw = src.split('\n');
  for (const e of [...edits].sort((a, b) => b.from - a.from)) if (take(e)) raw.splice(e.from, e.to - e.from, ...e.after);
  return raw.join('\n');
}
