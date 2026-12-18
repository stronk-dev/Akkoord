// Where an imported chord goes on a lyric line when only its share of the
// line is known (a chord chart plus a timed lyric). Pure; used by
// alignment.ts. Measured on testdata/align (docs/ANCHORING.md §7).
//
// Rules, each worth a few percent on the evaluation set:
// - Chords change on syllables, not words: a long word gets more of the line.
// - A line often starts with an unstressed pickup ("and the", "in een"): the
//   first chord goes on the first stressed word after it.
// - With word times, each syllable gets a time (spread evenly inside its
//   word) and the chord goes on the syllable sung closest to its share of
//   the line, counted from that first stressed word.

import { syllables, english, type Syl } from './syllable.ts';

interface Timed { text: string; words?: { offset: number; col: number }[] }

// Unstressed words that start a line as a pickup. Pronouns are left out: as
// often as not the band puts the first chord on "I" or "ik".
const PICKUP = new Set('a an the and but so or in on of to at for my your his her its our their oh de het een en in op van te aan met \'t \'n en dan want'.split(' '));
const bare = (w: string) => w.toLowerCase().replace(/^[^\p{L}']+|[^\p{L}']+$/gu, '');

/** Index of the first stressed syllable: after at most two pickup words (3 syllables), if a word follows. */
export function downbeat(text: string, syls: Syl[]): number {
  const words = [...text.matchAll(/\S+/g)].map(m => bare(m[0]));
  let w = 0, n = 0;
  while (w < 2 && w < words.length - 1 && PICKUP.has(words[w])) { n += syls.filter(s => s.word === w).length; w++ }
  if (!w || n > 3) return 0;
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

// A held last note, in syllable beats. Set on testdata/align; 2-4 all beat the old word split.
const HOLD = 3;
/**
 * Column for a chord at `fraction` (0..1) of a sung line lasting `span`
 * seconds (0 = unknown).
 */
export function placeColumn(c: Timed, fraction: number, span: number): number {
  const syls = syllables(c.text, english([c.text]));
  if (!syls.length) return 0;
  const times = syllableTimes(c, syls, span);
  let d = downbeat(c.text, syls);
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
  } else {
    // Without times: syllables one beat each, the last one held (HOLD beats).
    const target = fraction * (syls.length - d + HOLD);
    i = Math.min(syls.length - 1, d + Math.floor(target + 1e-9));
  }
  return syls[i].col;
}
