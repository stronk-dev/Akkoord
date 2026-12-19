// Repair the spacing of a pasted or opened chords-over-lyrics chart before it
// becomes Akkoord text (docs/ANCHORING.md §7). Charts arrive typed with tabs,
// copied out of a word processor in a proportional font, or with the chords
// just listed above the words. Each reading is tried on the whole song and the
// one that puts most chords on syllable starts wins; plain monospace charts
// are left exactly as they are unless another reading is clearly better.
// Pure, no DOM.

import { isChordLine, tokenize } from './chord.ts';
import { isTabLine, isHeaderLine } from './parse.ts';
import { layoutPair, type Mark } from './anchor.ts';
import { syllables, english, type Syl } from './syllable.ts';
import { downbeat } from './place.ts';
import { beatSyllable } from './stress.ts';

export type Reading = 'mono' | 'tabs8' | 'tabs4' | 'proportional' | 'spread';
export interface Respaced {
  body: string;
  reading: Reading;
  /** Lyric lines (as written in body) whose chords are a guess: check them in the preview. */
  doubt: string[];
}

/** Expand tabs to tab stops every `w` columns. */
export function untab(line: string, w: number): string {
  let out = '';
  for (const c of line) out += c === '\t' ? ' '.repeat(w - (out.length % w)) : c;
  return out;
}

// Average Arial-like advance widths (1/1000 em): a chart copied from a word
// processor was aligned by eye in a font like this.
const W: Record<string, number> = { ' ': 278, i: 222, j: 222, l: 222, f: 278, t: 278, r: 333, I: 278, m: 833, w: 722, M: 833, W: 944, ',': 278, '.': 278, "'": 191, '-': 333, '(': 333, ')': 333, '|': 260, '/': 278, ':': 278, ';': 278, '!': 278 };
const width = (c: string) => W[c] ?? (/[A-Z]/.test(c) ? 700 : /[cksvxyz]/.test(c) ? 500 : 556);
const xOf = (s: string) => { let x = 0; for (const c of s) x += width(c); return x };

interface Pair { row: number; chords: string; lyric: string }
const pairsOf = (lines: string[]): Pair[] => {
  const out: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const c = lines[i], l = lines[i + 1];
    if (!isChordLine(c) || !l.trim() || isChordLine(l) || isTabLine(l) || /^\s*\[[^\]]*\]\s*$/.test(l) || isHeaderLine(l) || /^\s*[>{]/.test(l) || /^[\p{L} ]{1,20}:\s/u.test(l)) continue;
    out.push({ row: i, chords: c, lyric: l });
    i++;
  }
  return out;
};

/** How implausible a placement is: chords inside a syllable, on spaces, or far past the words. */
function cost(lyric: string, cols: number[], syls: Syl[]): number {
  const end = lyric.replace(/\s+$/, '').length;
  let p = 0;
  cols.forEach((c, k) => {
    if (c >= end) { p += k === cols.length - 1 && c <= end + 3 ? 0 : 2; return }
    if (!syls.length) return;
    if (c < syls[0].col) { p += k ? 1 : 0.25; return }
    const s = syls.find(s => c < s.end)!;
    p += c === s.col ? 0 : c < s.col ? 0.5 : 1;
  });
  return p;
}

/** Columns for the chords of one pair under a reading (the lyric is already untabbed). */
function columns(chords: string, lyric: string, r: Reading): number[] {
  const toks = tokenize(chords);
  if (r !== 'proportional') return toks.map(t => t.col);
  // Lyric character starts in the same units; each chord goes to the character it was drawn over.
  const starts: number[] = [];
  let x = 0;
  for (const c of lyric) { starts.push(x); x += width(c) }
  return toks.map(t => {
    const cx = xOf(chords.slice(0, t.col));
    if (cx >= x) return lyric.length + Math.round((cx - x) / width(' '));
    let best = 0;
    for (let i = 0; i < starts.length; i++) if (Math.abs(starts[i] - cx) < Math.abs(starts[best] - cx)) best = i;
    return best;
  });
}

/** Chords listed with single spaces in front of a longer lyric: a list, not an alignment. */
const listed = (chords: string, lyric: string) => {
  const toks = tokenize(chords);
  return toks.length >= 2 && toks[0].col === 0 && toks.every((t, i) => !i || t.col === toks[i - 1].col + toks[i - 1].text.length + 1) &&
    chords.trimEnd().length * 2 <= lyric.trimEnd().length;
};

/** Spread n chords over a lyric by syllables, like an untimed import (place.ts). */
function spreadCols(lyric: string, n: number, en: boolean): number[] {
  const syls = syllables(lyric, en);
  if (!syls.length) return Array.from({ length: n }, (_, k) => k * 2);
  const d = downbeat(lyric, syls, en);
  return Array.from({ length: n }, (_, k) => syls[beatSyllable(lyric, syls, en, d, k / n, n >= 3 && k === n - 1)].col);
}

export function respace(src: string): Respaced {
  const raw = src.split('\n');
  const tabs = raw.some(l => l.includes('\t'));
  const en = english(raw);
  const readings: Reading[] = tabs ? ['tabs8', 'tabs4'] : ['mono'];
  // Score each reading over the whole song.
  const scored = readings.map(r => {
    const lines = r === 'mono' ? raw : raw.map(l => untab(l, r === 'tabs8' ? 8 : 4));
    const pairs = pairsOf(lines);
    const c = pairs.reduce((a, p) => a + cost(p.lyric, columns(p.chords, p.lyric, 'mono'), syllables(p.lyric, en)), 0);
    return { r, lines, pairs, c };
  });
  scored.sort((a, b) => a.c - b.c);
  const base = scored[0];
  const pairs = base.pairs;
  if (!pairs.length) return { body: tabs ? base.lines.join('\n') : src, reading: base.r, doubt: [] };
  const chordCount = pairs.reduce((a, p) => a + tokenize(p.chords).length, 0);
  // Proportional: clearly better than reading the columns as they are, which put many chords inside syllables.
  const prop = pairs.reduce((a, p) => a + cost(p.lyric, columns(p.chords, p.lyric, 'proportional'), syllables(p.lyric, en)), 0);
  let reading: Reading = base.r;
  if (prop < base.c * 0.6 && base.c > chordCount * 0.3) reading = 'proportional';
  // Listed chords: most multi-chord lines are lists.
  const multi = pairs.filter(p => tokenize(p.chords).length >= 2);
  const lists = multi.filter(p => listed(p.chords, p.lyric));
  const spread = reading !== 'proportional' && multi.length >= 2 && lists.length >= multi.length * 0.6;
  if (spread) reading = 'spread';
  if (reading === base.r) return { body: tabs ? base.lines.join('\n') : src, reading, doubt: [] };

  const lines = base.lines.slice(), doubt: string[] = [];
  for (const p of pairs) {
    const toks = tokenize(p.chords), syls = syllables(p.lyric, en);
    let cols: number[], unsure: boolean;
    if (reading === 'proportional') {
      // Font metrics differ: a chord within a character of a syllable start goes there.
      cols = columns(p.chords, p.lyric, 'proportional').map(c => {
        const near = syls.filter(s => Math.abs(s.col - c) <= 1).sort((a, b) => Math.abs(a.col - c) - Math.abs(b.col - c))[0];
        return near ? near.col : c;
      });
      unsure = cost(p.lyric, cols, syls) > 0;
    } else if (listed(p.chords, p.lyric) || (toks.length === 1 && toks[0].col === 0)) { // in a listed chart, a lone chord at the start is a list too
      cols = spreadCols(p.lyric, toks.length, en);
      unsure = true;
    } else continue;
    const ms: Mark[] = toks.map((t, k) => ({ at: cols[k], text: t.text }));
    for (let k = 1; k < ms.length; k++) if (ms[k].at < ms[k - 1].at) ms[k].at = ms[k - 1].at;
    const r = layoutPair(p.lyric, ms);
    lines[p.row] = r.chords; lines[p.row + 1] = r.lyric;
    if (unsure) doubt.push(r.lyric);
  }
  return { body: lines.join('\n'), reading, doubt };
}
