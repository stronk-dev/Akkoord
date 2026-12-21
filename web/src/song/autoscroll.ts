// Hands-free reading on stage (Bladeren), pure: where in the song should the
// sheet be at song time t, and how a pedal press corrects the clock.
//
// The plan gives every section in play order a start and an end. What it
// trusts, strongest first:
//   1. a start time in the header ("[Refrein @1:02]", one per play),
//   2. bars x tempo: a section whose length can be read from the sheet (bar
//      marks, chords on chord lines, tab staff bars) when the song has a tempo,
//   3. the song's Duur, shared by the sections whose length is unknown,
//   4. without any of these, a fixed length (3:30) spread over the sections.
// Stamps always win: when bars x tempo does not fit between two stamps, the
// sections between them are scaled to fit.
//
// The clock is a separate value (`Clock`) driven by any time source: the
// stage passes performance.now(), a future audio-less leader cue (or a
// count-in) can pass its own. Nothing here touches the DOM.

import { lineBarCount } from './gridline.ts';
import { arranged, type Section, type Song, parseClock } from './parse.ts';

/** Where a section's length comes from. */
export type Basis = 'stamp' | 'bars' | 'length' | 'guess';

export interface Cue {
  seq: number; // index in play order (data-seq on the sheet and the stage)
  name: string;
  occ: number; // 0 = first play of this section, 1 = second ...
  start: number; // seconds of song time
  end: number;
  basis: Basis; // what decided this section's length
  stamped: boolean; // its start comes from an @ time
}

export interface Plan {
  cues: Cue[];
  total: number; // song time at which the song is over
  basis: 'stamps' | 'bars' | 'length' | 'guess' | 'mixed';
  bpm: number | null;
}

export interface PlanIn {
  bpm?: number | null; // the song's (or the set's) tempo
  beats?: number; // beats per bar (Time:)
  length?: number | null; // seconds, overrides the song's Duur
  fallback?: number; // seconds when nothing is known (default 210)
}

/** Seconds a song without Duur, tempo or stamps takes (3:30, as before). */
export const FALLBACK = 210;
/** Seconds between two songs of a set before the next one starts by itself. */
export const BETWEEN = 8;
/** A sung line without chords counts as this many bars when its length must be guessed. */
const LINE_BARS = 2;

const content = (s: Section) => s.lines.some(l => l.kind !== 'blank' && l.kind !== 'note');

/** Bars of a run of tab staff lines: the measures of its first line (and of every repeat of that string name). */
function tabBars(lines: string[]): number {
  if (!lines.length) return 0;
  const name = (l: string) => /^\s*([A-Ga-g][#b]?)?\s*\|/.exec(l)?.[1] ?? '';
  const first = name(lines[0]);
  let n = 0;
  lines.forEach((l, i) => {
    if (i > 0 && name(l) !== first) return;
    n += l.split('|').filter(seg => /[-–—0-9]/.test(seg) && seg.replace(/[^-–—0-9a-z~/\\()^.]/gi, '').length > 1).length;
  });
  return n;
}

/** "x2", "2x", "×3" in a header comment: the section is played that many times in a row. */
export function timesOf(s: Section): number {
  const m = /(?:^|\s)(?:[x×]\s*(\d)|(\d)\s*[x×])(?:\s|$)/i.exec(s.remark ?? '');
  const n = m ? +(m[1] ?? m[2]) : 1;
  return n >= 1 && n <= 8 ? n : 1;
}

/**
 * Bars of a section that can be read from the sheet, or null when they cannot
 * (only lyrics, or nothing). Chord lines with bar marks count their measures
 * (gridline.ts), other chord lines one bar per chord, tab staves their bars,
 * and a sung line without chords in a section that has chords one bar.
 */
export function knownBars(s: Section): number | null {
  let bars = 0, chords = false;
  let tab: string[] = [];
  const flush = () => { if (tab.length) { bars += tabBars(tab); chords = true; tab = [] } };
  for (const l of s.lines) {
    if (l.kind === 'tab') { tab.push(l.text); continue }
    flush();
    if ((l.kind === 'pair' || l.kind === 'chords') && l.chords.trim()) { bars += lineBarCount(l.chords); chords = true }
    else if (l.kind === 'lyric') bars += 1;
  }
  flush();
  return chords && bars > 0 ? bars * timesOf(s) : null;
}

/** Weight of a section whose length is unknown, in bar-sized units: two per sung line. */
function guessBars(s: Section): number {
  const lines = s.lines.filter(l => l.kind === 'lyric' || l.kind === 'pair' || l.kind === 'label').length;
  return Math.max(1, lines) * LINE_BARS * timesOf(s);
}

/** The section plan of a song. */
export function sectionPlan(song: Song, o: PlanIn = {}): Plan {
  const secs = arranged(song), beats = o.beats && o.beats > 0 ? o.beats : 4, bpm = o.bpm && o.bpm > 0 ? o.bpm : null;
  if (!secs.length) return { cues: [], total: 0, basis: 'guess', bpm };
  const durText = parseClock(song.meta.duration || '');
  const length = o.length && o.length > 0 ? o.length : durText && durText > 0 ? durText : null;
  const barLen = bpm ? (beats * 60) / bpm : null;
  // An empty header repeats the section of that name above it ("[Refrein]" again): same length.
  const firstByName = new Map<string, Section>();
  const seen = new Map<Section, number>();
  const rows = secs.map(s => {
    const occ = seen.get(s) ?? 0; seen.set(s, occ + 1);
    const key = s.name.toLowerCase();
    const src = !content(s) && firstByName.get(key) ? firstByName.get(key)! : s;
    if (content(s) && !firstByName.has(key)) firstByName.set(key, s);
    const kb = knownBars(src);
    const at = occ === 0 ? s.at : s.reps?.[occ - 1];
    return { s, occ, at, fixed: kb !== null && barLen !== null ? kb * barLen : null, weight: kb ?? guessBars(src), known: kb !== null };
  });
  const n = rows.length, start = new Array<number>(n), dur = new Array<number>(n), basis = new Array<Basis>(n);
  // A flexible section in an open stretch (nothing after it to fit into): tempo when known, else the fallback spread.
  const totalWeight = rows.reduce((a, r) => a + r.weight, 0);
  const openUnit = barLen ?? (length ?? o.fallback ?? FALLBACK) / totalWeight;
  const openBasis: Basis = barLen ? 'bars' : length ? 'length' : 'guess';
  // Stretches between stamps: [a, b) starts at ta and, when tb is given, must end there.
  const stretch = (a: number, b: number, ta: number, tb: number | null, closedByLength: boolean) => {
    const idx = Array.from({ length: b - a }, (_, k) => a + k);
    const flex = idx.filter(i => rows[i].fixed === null);
    const fixedSum = idx.reduce((x, i) => x + (rows[i].fixed ?? 0), 0);
    for (const i of idx) { dur[i] = rows[i].fixed ?? rows[i].weight * openUnit; basis[i] = rows[i].fixed !== null ? 'bars' : openBasis }
    if (tb !== null && !(closedByLength && !flex.length)) {
      const gap = tb - ta, flexW = flex.reduce((x, i) => x + rows[i].weight, 0);
      if (flex.length && gap - fixedSum > flex.length) { // the unknown sections share what the known ones leave
        for (const i of flex) { dur[i] = ((gap - fixedSum) * rows[i].weight) / flexW; basis[i] = closedByLength ? 'length' : 'stamp' }
      } else if (gap > 0) { // does not fit: scale the whole stretch to the stamps (or to the Duur)
        const sum = idx.reduce((x, i) => x + dur[i], 0) || 1;
        for (const i of idx) { dur[i] = (dur[i] * gap) / sum; if (!closedByLength) basis[i] = 'stamp'; else if (rows[i].fixed === null) basis[i] = 'length' }
      }
    }
    let t = ta;
    for (const i of idx) { start[i] = t; t += dur[i] }
  };
  const anchors = rows.flatMap((r, i) => (r.at !== undefined ? [i] : []));
  const cuts = [0, ...anchors.filter(i => i > 0), n];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k], b = cuts[k + 1], ta = rows[a].at ?? (a === 0 ? 0 : start[a - 1] + dur[a - 1]);
    const last = b === n, tb = last ? (length && length > ta ? length : null) : rows[b].at!;
    stretch(a, b, ta, tb, last);
  }
  const cues: Cue[] = rows.map((r, i) => ({
    seq: i, name: r.s.name, occ: r.occ, start: start[i], end: i + 1 < n ? Math.max(start[i], start[i + 1]) : start[i] + dur[i],
    basis: basis[i], stamped: r.at !== undefined,
  }));
  const total = cues[n - 1].end;
  const stamped = anchors.length > 0, bars = cues.some(c => c.basis === 'bars'), len = cues.some(c => c.basis === 'length');
  const summary: Plan['basis'] = stamped ? (bars ? 'mixed' : 'stamps') : bars ? (len ? 'mixed' : 'bars') : len ? 'length' : 'guess';
  return { cues, total, basis: summary, bpm };
}

/** Index of the cue playing at song time t: the last one that started (0 before the first, the last after the end). */
export function cueAt(plan: Plan, t: number): number {
  let i = 0;
  for (let k = 0; k < plan.cues.length; k++) if (plan.cues[k].start <= t + 1e-6) i = k;
  return i;
}

/** Cue index and how far into it (0..1) song time t is. */
export function placeAt(plan: Plan, t: number): { i: number; p: number } {
  if (!plan.cues.length) return { i: -1, p: 0 };
  const i = cueAt(plan, t), c = plan.cues[i], len = c.end - c.start;
  return { i, p: len > 0 ? Math.max(0, Math.min(1, (t - c.start) / len)) : 1 };
}

// ---------- the clock ----------

/** Song time runs at `rate` from `at` (song seconds) since `origin` (a reading of any clock, in seconds). */
export interface Clock { at: number; origin: number; rate: number }

export const startClock = (now: number, at = 0, rate = 1): Clock => ({ at, origin: now, rate });
export const songTime = (c: Clock, now: number) => c.at + Math.max(0, now - c.origin) * c.rate;
/** Change the speed from now on without moving the position. */
export const withRate = (c: Clock, now: number, rate: number): Clock => ({ at: songTime(c, now), origin: now, rate });

export const MIN_RATE = 0.5, MAX_RATE = 2;

/**
 * A correction (pedal, key or tap): the player is at the start of cue `to`
 * now. The clock jumps there. When the player says "next" while the clock
 * is still inside the cue before, the clock was slow (or fast, when it had
 * already passed it): the rate moves halfway to what the player showed, so
 * the next sections land better. Stamped stretches teach nothing (the stamps
 * are the truth there), and a wild jump (a skipped section, a long pause) is
 * taken as a jump only.
 */
export function correct(plan: Plan, c: Clock, now: number, to: number): Clock {
  if (!plan.cues.length) return c;
  to = Math.max(0, Math.min(plan.cues.length - 1, to));
  const t = songTime(c, now), from = cueAt(plan, t), target = plan.cues[to];
  let rate = c.rate;
  const prev = plan.cues[to - 1];
  if (prev && (to === from + 1 || to === from) && !target.stamped && !prev.stamped) {
    const covered = (t - prev.start) / (prev.end - prev.start || 1); // how much of the section the clock had played
    if (covered > 0.4 && covered < 1.8) rate = Math.max(MIN_RATE, Math.min(MAX_RATE, c.rate * (1 + (1 / covered - 1) / 2)));
  }
  return { at: target.start, origin: now, rate };
}

interface BasisLabels {
  estimate: string;
  sections: string;
  bars: (bpm:number) => string;
  length: string;
  follow: (parts:string[]) => string;
}
const defaultLabels: BasisLabels = {
  estimate: 'geschat: zet Duur, Tempo of sectietijden in het liedje',
  sections: 'de sectietijden', length: 'de duur van het liedje',
  bars: bpm => `maten × tempo (${bpm} bpm)`,
  follow: parts => 'volgt ' + parts.join(' en '),
};

/** What the plan is based on. The stage supplies its own display language. */
export function basisText(plan: Plan, labels: BasisLabels = defaultLabels): string {
  if (plan.basis === 'guess') return labels.estimate;
  const parts: string[] = [];
  if (plan.cues.some(c => c.stamped)) parts.push(labels.sections);
  if (plan.cues.some(c => c.basis === 'bars')) parts.push(labels.bars(Math.round(plan.bpm ?? 0)));
  if (plan.cues.some(c => c.basis === 'length')) parts.push(labels.length);
  return labels.follow(parts.length ? parts : [labels.length]);
}
