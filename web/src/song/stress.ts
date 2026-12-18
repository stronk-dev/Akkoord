// Which syllables of a lyric line carry a beat, for spreading imported chords
// when only their order is known (a chord list, or a chart plus an LRC with
// line times). Chords change on stressed syllables, and a sung line keeps a
// steady count of them, so chord k of n goes on the stressed syllable at k/n
// of the line's beats. A rough Dutch + English heuristic from word shapes and
// a list of weak words; the last word of a line always counts (the rhyme).
// Pure, no DOM.
// Measured on testdata/align (docs/ANCHORING.md §7).

import { type Syl } from './syllable.ts';

// Short words sung without stress: articles, conjunctions, prepositions,
// auxiliaries and pronouns (where a line's first chord goes is place.ts's
// downbeat, not this list).
const WEAK = new Set((
  'a an the and but so or nor if as than that of on in at to for from by with into onto upon off up out ' +
  'is am are was were be been has have had do does did can could will would shall should may might must ' +
  'me him her us them it its my your his our their thy thee you we they she he i ' +
  'oh ah o yeah there then when where while what who whom which ' +
  'de het een en of maar dan want dat die dit deze als zo in op van te aan met om bij uit tot voor naar door over ' +
  'is ben bent zijn was waren heb hebt heeft had hadden wordt word kan kun zal zou wil ' +
  'me mij je jou u hem haar ons hun ze we wij jij ik zij hij er \'t \'n m\'n z\'n d\'r '
).trim().split(/\s+/));
// Unstressed prefixes: the stress falls on the syllable after them.
const PRE_EN = /^(?:a|be|un|re|de|to)$/, WORD_EN = /^(?:with|forg[eio]|forev|forb)/, NOT_EN = /^(?:any|able|every|even|area)/;
const PRE_NL = /^(?:be|ge|ver|ont|her|er)$/;
const bare = (w: string) => w.toLowerCase().replace(/^[^\p{L}']+|[^\p{L}']+$/gu, '');

/** Per syllable: does it carry a beat? */
export function stressed(text: string, syls: Syl[], en: boolean): boolean[] {
  const out = syls.map(() => false);
  const words = [...text.matchAll(/\S+/g)].map(m => bare(m[0]));
  const last = syls.length ? syls[syls.length - 1].word : -1;
  for (let w = 0; w < words.length; w++) {
    const ix = syls.flatMap((s, i) => s.word === w ? [i] : []);
    if (!ix.length) continue;
    // The last word of a line carries a beat (the rhyme), even "door" or "you".
    if (ix.length === 1) { out[ix[0]] = w === last || !WEAK.has(words[w]); continue }
    if (WEAK.has(words[w]) && ix.length === 2 && w !== last) continue; // "into", "over": still weak
    const first = text.slice(syls[ix[0]].col, syls[ix[0]].end).toLowerCase().replace(/[^\p{L}]/gu, '');
    const main = (en ? (PRE_EN.test(first) && !NOT_EN.test(words[w])) || WORD_EN.test(words[w]) : PRE_NL.test(first)) ? 1 : 0;
    out[ix[main]] = true;
    // Long words keep a second beat two syllables later (ki-lo-ME-ter, EX-ca-VA-ting).
    if (ix.length >= 4 && main + 2 < ix.length) out[ix[main + 2]] = true;
  }
  return out;
}

/**
 * Syllable index for a chord at `fraction` (0..1) of a line whose first chord
 * goes on syllable `from` (after a pickup): the beats from there on are spread
 * evenly, the chord takes the nearest one.
 */
export function beatSyllable(text: string, syls: Syl[], en: boolean, from: number, fraction: number, last = false): number {
  const st = stressed(text, syls, en);
  const beats = [from, ...syls.flatMap((_, i) => i > from && st[i] ? [i] : [])];
  if (last) return beats[beats.length - 1];
  return beats[Math.min(beats.length - 1, Math.round(fraction * beats.length))];
}
