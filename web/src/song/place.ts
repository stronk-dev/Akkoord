// Where an imported chord goes on a lyric line when only its share of the
// line is known (a chord chart plus a timed lyric). Pure; used by
// alignment.ts. Measured on testdata/align (docs/ANCHORING.md §7).
//
// Rules, each worth a few percent on the evaluation set:
// - Chords change on syllables, not words: a long word gets more of the line.
// - A line often starts with an unstressed pickup ("and the", "in een", a
//   subject pronoun, the "re-" of "remember"): the first chord goes
//   on the first stressed syllable after it.
// - Without word times, chord k of n goes on the stressed syllable at k/n of
//   the line's beats; of three or more, the last goes on the last beat
//   (stress.ts).
// - With word times, the song has one tempo: barLength finds the bar length
//   at which the chord changes of all lines (one bar per chord) fall on
//   stressed syllables, and each chord goes on the syllable sung a whole
//   number of bars after the first; a last chord past the words goes after
//   them. Without a clear fit, the chord goes on the syllable being sung at
//   its share of the line.

import { syllables, english, type Syl } from './syllable.ts';
import { beatSyllable, stressed } from './stress.ts';

interface Timed { text: string; words?: { offset: number; col: number }[] }

// Unstressed words that start a line as a pickup, subject pronouns included
// ("I", "we", "ik", "ze"): the first chord goes on the word after them.
const PICKUP = new Set('a an the and but so or in on of to at for my your his her its our their oh i you we she he they ik je jij wij ze zij hij de het een en in op van te aan met \'t \'n en dan want'.split(' '));
const bare = (w: string) => w.toLowerCase().replace(/^[^\p{L}']+|[^\p{L}']+$/gu, '');
/** Is this word (as written, punctuation allowed) an unstressed pickup word? */
export const isPickup = (w: string) => PICKUP.has(bare(w));

/** Index of the first stressed syllable: after at most two pickup words (3 syllables), if a word follows. */
export function downbeat(text: string, syls: Syl[], en = english([text])): number {
  const words = [...text.matchAll(/\S+/g)].map(m => bare(m[0]));
  let w = 0, n = 0;
  while (w < 2 && w < words.length - 1 && PICKUP.has(words[w])) { n += syls.filter(s => s.word === w).length; w++ }
  if (!w || n > 3) {
    // An unstressed prefix is a pickup too: re-MEM-ber, with-OUT, be-GIN.
    const st = stressed(text, syls, en);
    return syls.length > 1 && syls[1].word === 0 && !st[0] && st[1] ? 1 : 0;
  }
  const i = syls.findIndex(s => s.word === w);
  return i < 0 ? 0 : i;
}

/** Time (seconds from the line start) of every syllable, from word marks; null without at least two marks. */
export function syllableTimes(c: Timed, syls: Syl[], span: number): number[] | null {
  const marks = (c.words ?? []).filter(w => w.col < c.text.length && w.offset >= 0 && (!span || w.offset <= span)).sort((a, b) => a.col - b.col);
  if (marks.length < 2) return null;
  // The mark of each word: the one at or after its start and before the next word.
  const starts = [...new Set(syls.map(s => s.word))].map(w => syls.find(s => s.word === w)!.col);
  const wordTime: (number | undefined)[] = starts.map((s, i) => marks.find(m => m.col >= s && (i + 1 >= starts.length || m.col < starts[i + 1]))?.offset);
  // Fill words without a mark between their neighbours.
  const known = wordTime.flatMap((t, i) => t === undefined ? [] : [i]);
  const per = (wordTime[known[known.length - 1]]! - wordTime[known[0]]!) / Math.max(1, syls.filter(s => s.word >= known[0] && s.word < known[known.length - 1]).length);
  for (let i = 0; i < wordTime.length; i++) if (wordTime[i] === undefined) {
    const a = known.filter(k => k < i).pop(), b = known.find(k => k > i);
    wordTime[i] = a !== undefined && b !== undefined ? wordTime[a]! + (wordTime[b]! - wordTime[a]!) * (i - a) / (b - a)
      : a !== undefined ? wordTime[a]! + per * syls.filter(s => s.word >= a && s.word < i).length : Math.max(0, wordTime[b!]! - per * syls.filter(s => s.word >= i && s.word < b!).length);
  }
  const end = span > 0 ? span : wordTime[wordTime.length - 1]! + per * syls.filter(s => s.word === wordTime.length - 1).length;
  return syls.map(s => {
    const t0 = wordTime[s.word]!, t1 = s.word + 1 < wordTime.length ? wordTime[s.word + 1]! : Math.max(t0, Math.min(end, t0 + per * syls.filter(x => x.word === s.word).length));
    const n = syls.filter(x => x.word === s.word).length;
    return t0 + (t1 - t0) * s.idx / n;
  });
}

/** How to place one line's chords: its share of the line, and what is known about the song around it. */
export interface PlaceOpts {
  /** The last of three or more chords: it goes on the line's last beat. */
  last?: boolean;
  en?: boolean;
  /** The section's bar length in seconds (barLength) and how many bars this line's chords fill. */
  bar?: number; bars?: number;
}

/**
 * Column for a chord at `fraction` (0..1) of a sung line lasting `span`
 * seconds (0 = unknown).
 */
export function placeColumn(c: Timed, fraction: number, span: number, o: PlaceOpts = {}): number {
  const en = o.en ?? english([c.text]);
  const syls = syllables(c.text, en);
  if (!syls.length) return 0;
  const times = syllableTimes(c, syls, span);
  if (times && o.bar && o.bars) {
    // A steady tempo: the chords change every bar from the first one on.
    const { d } = fitLine(times, stressed(c.text, syls, en), o.bars, o.bar, span);
    const t = times[d] + fraction * o.bars * o.bar;
    // Half a bar after the last word: a chord between the lines, after the words.
    if (fraction > 0 && t > times[times.length - 1] + o.bar / 2) return c.text.replace(/\s+$/, '').length + 1;
    return syls[nearest(times, t, d)].col;
  }
  let d = downbeat(c.text, syls, en);
  // With times, a pickup must also sound like one: quicker than the syllables after it.
  if (times && d && !(syls.length - d >= 3 && (times[d] - times[0]) / d < 0.75 * (times[syls.length - 1] - times[d]) / (syls.length - 1 - d))) d = 0;
  let i: number;
  if (times) {
    const last = times[times.length - 1], per = (last - times[d]) / Math.max(1, syls.length - 1 - d);
    const end = span > 0 ? span : last + per;
    const target = times[d] + fraction * Math.max(0, end - times[d]);
    // The line's time includes the rest before the next line, so the share
    // runs late: take the syllable being sung at that moment, not the next.
    i = d;
    for (let k = d; k < syls.length; k++) if (times[k] <= target + 1e-9) i = k;
  } else i = beatSyllable(c.text, syls, en, d, fraction, o.last);
  return syls[i].col;
}

/** The syllable (from `from` on) sung closest to time t. */
function nearest(times: number[], t: number, from = 0): number {
  let best = from;
  for (let i = from; i < times.length; i++) if (Math.abs(times[i] - t) < Math.abs(times[best] - t) - 1e-9) best = i;
  return best;
}

// Costs in bars, set on testdata/align: a
// chord on an unstressed syllable, a pickup before the first chord, a last
// chord after the words.
const WEAKBEAT = 0.5, PICK = 0.6, TRAIL = 0.3;

/**
 * The best first-chord syllable for a line of `n` one-bar chords at bar
 * length `bar`, and how badly it fits (in bars, summed over the chords): the
 * pickup before it is shorter than a bar, the words after it fit in n bars,
 * and every later chord change falls on a syllable.
 */
function fitLine(times: number[], st: boolean[], n: number, bar: number, span = 0): { d: number; err: number } {
  let best = { d: 0, err: Infinity };
  const last = times[times.length - 1];
  for (let d = 0; d < times.length; d++) {
    if (times[d] - times[0] >= bar) break;
    // Words left over after the last bar, a weak first beat, a long pickup.
    let err = Math.max(0, (last - times[d]) / bar - n) + (st[d] ? 0 : WEAKBEAT) + PICK * (times[d] - times[0]) / bar;
    // The bars end by the next line's first chord (after its pickup, at most half a bar).
    if (span > 0 && span < 8) err += 4 * Math.max(0, (times[d] + n * bar - span) / bar - 0.5);
    for (let k = 1; k < n; k++) {
      const t = times[d] + k * bar;
      // The last change may come after the words (half a bar past the last
      // one), before the next line: a chord between lines.
      if (k === n - 1 && t > last + bar / 2 && (!span || t < span)) { err += TRAIL; continue }
      const j = nearest(times, t, d);
      err += Math.min(1, (Math.abs(times[j] - t) / (0.1 * bar)) ** 2) + (st[j] ? 0 : WEAKBEAT);
    }
    if (err < best.err - 1e-9) best = { d, err };
  }
  return best;
}

/**
 * The bar length (seconds) of a song from word times: the steady tempo at
 * which most chord changes of its lines (n one-bar chords each) fall on a
 * stressed sung syllable. Null without enough evidence or when nothing fits well,
 * as in a song whose chords do not change on the bar.
 */
export function barLength(lines: { c: Timed; n: number; span: number }[], en?: boolean): number | null {
  const timed = lines.flatMap(l => {
    const syls = syllables(l.c.text, en ?? english([l.c.text]));
    const t = syls.length && l.n >= 2 ? syllableTimes(l.c, syls, l.span) : null;
    return t ? [{ t, st: stressed(l.c.text, syls, en ?? english([l.c.text])), n: l.n, span: l.span }] : [];
  });
  const changes = timed.reduce((a, l) => a + l.n - 1, 0);
  if (changes < 3) return null;
  const fits: { bar: number; err: number }[] = [];
  for (let bar = 0.5; bar <= 8; bar *= 1.01) fits.push({ bar, err: timed.reduce((a, l) => a + fitLine(l.t, l.st, l.n, bar, l.span).err, 0) });
  const best = fits.reduce((a, f) => f.err < a.err ? f : a);
  // A clear fit, or no grid (then the share of the line decides, as without word times).
  return best.err / changes <= 0.3 ? best.bar : null;
}
