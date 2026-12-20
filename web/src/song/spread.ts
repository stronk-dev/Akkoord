// Where the chords of a chord list go on the words, when only their order per
// line is known: chords typed with single spaces above a line, a chord chart
// from one site with the words from another (LRCLIB without word times, a
// pasted text), or Aanvullen's Akkoorden erbij on a sheet that has only words.
// Pure, no DOM. Measured on testdata/align (docs/ANCHORING.md §7.2).
//
// The whole song is placed at once, because a song keeps its shape:
// - The chords of a line change at a steady pace. Chord k of n goes near
//   k/n of the line, counted in syllables from the first chord to the end,
//   where the last syllable is held for three more (a line ends on a long
//   note), and then on the nearest stressed syllable (stress.ts).
// - Of three or more, the last chord goes on the line's last beat.
// - The first chord goes after a pickup ("and the", "ik"; place.ts
//   downbeat). Lines of one song share their pickup: when most lines that
//   start with a pickup word agree on its length, a line that starts with a
//   content word but is that much longer than they are (from the first chord
//   to its last stress) gets the same pickup, if the syllable after it is
//   stressed ("Dwelt a | MI-ner" next to "In a | CAV-ern").
// Every placement is a guess; `unsure` marks the chords most likely wrong,
// for a "?" in the preview: a first chord on an unstressed syllable, a last
// one not on the last syllable, a middle one with a close second choice
// (on testdata/align about one chord in four, of which about 60% is right,
// against about 90% of the rest).

import { tokenize } from './chord.ts';
import { syllables } from './syllable.ts';
import { stressed, beatSyllable } from './stress.ts';
import { downbeat, isPickup } from './place.ts';

export interface ListLine { text: string; n: number }
export interface Spread {
  /** Lyric column per chord; one past the words for a chord after them. */
  cols: number[];
  /** Per chord: the guess most likely to be wrong (a "?" in the preview). */
  unsure: boolean[];
}

// Set on testdata/align: syllables the last one is held for, cost of an
// unstressed syllable and of a chord after the words (in syllables), and the
// margin below which a middle chord counts as unsure.
const HOLD = 3, WEAK = 1.5, AFTER = 1.25, CLOSE = 0.75;

const firstWord = (t: string) => t.trim().split(/\s+/)[0] ?? '';

export function spreadSong(lines: ListLine[], en: boolean): Spread[] {
  const info = lines.map(l => {
    const s = syllables(l.text, en), st = stressed(l.text, s, en);
    const d = s.length ? downbeat(l.text, s, en) : 0;
    return { s, st, L: s.length, d, r: st.lastIndexOf(true), pick: d > 0 && isPickup(firstWord(l.text)) };
  });
  // The song's pickup: the length most lines with a pickup word agree on.
  const picks = info.filter(o => o.pick), votes = new Map<number, number>();
  for (const o of picks) votes.set(o.d, (votes.get(o.d) ?? 0) + 1);
  const [P, v] = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];
  const steady = P > 0 && v >= 3 && v >= 0.6 * picks.length;
  const spans = new Set(picks.filter(o => o.d === P).map(o => o.r - o.d));

  return lines.map((l, i) => {
    const { s, st, L } = info[i], n = Math.max(0, l.n);
    const tail = l.text.trimEnd().length + 1;
    if (!L) return { cols: Array.from({ length: n }, (_, k) => k * 2), unsure: Array(n).fill(true) };
    let d = info[i].d;
    const shifted = steady && d === 0 && P < L - 1 && st[P] && spans.has(info[i].r - P);
    if (shifted) d = P;
    const at: number[] = [], unsure: boolean[] = [];
    if (n) { at.push(d); unsure.push(!st[d]) }
    const end = L - 1 + HOLD;
    for (let k = 1; k < n; k++) {
      const prev = at[k - 1];
      if (n >= 3 && k === n - 1) {
        const x = Math.min(L, Math.max(beatSyllable(l.text, s, en, d, 1, true), prev + 1));
        at.push(x);
        unsure.push(x !== L - 1);
        continue;
      }
      const target = d + k * (end - d) / n;
      // Leave room for the chords still to come; past the words is the last place.
      const hi = Math.max(prev + 1, L - (n - 1 - k));
      let best = Math.min(L, prev + 1), bc = Infinity, second = Infinity;
      for (let c = prev + 1; c <= Math.min(L, hi); c++) {
        const cost = Math.abs(c - target) + (c < L ? (st[c] ? 0 : WEAK) : AFTER) - 0.01 * c;
        if (cost < bc) { second = bc; bc = cost; best = c } else if (cost < second) second = cost;
      }
      at.push(best);
      unsure.push(second - bc < CLOSE);
    }
    return { cols: at.map(x => x < L ? s[x].col : tail), unsure };
  });
}

/**
 * The "?" of an import draft: per chord line (its tokens in order), whether a
 * chord still sits where spreadSong put it and is unsure there. A chord the
 * member moved loses its "?". Pass every pair of the draft (the song's shape
 * counts); show the marks only on lines that were spread.
 */
export function unsureChords(pairs: { chords: string; lyric: string }[], en: boolean): boolean[][] {
  const toks = pairs.map(p => tokenize(p.chords));
  const sp = spreadSong(pairs.map((p, i) => ({ text: p.lyric, n: toks[i].filter(t => t.chord).length })), en);
  return toks.map((ts, i) => {
    let k = 0;
    return ts.map(t => { if (!t.chord) return false; const j = k++; return sp[i].unsure[j] && sp[i].cols[j] === t.col });
  });
}
