// Evaluation of automatic chord placement on import (docs/ANCHORING.md §7).
// Takes a "truth" chart (chords over lyrics, placed by hand), derives the
// inputs the importer really gets (a chord chart plus LRC, ChordPro, charts
// typed with tabs or in a proportional font, chord lists that are not
// aligned) and scores how many chords land on the right syllable. Pure; the
// set lives in testdata/align (original or public-domain songs only).

import { parseSong, arranged } from './parse.ts';
import { tokenize, bareToken } from './chord.ts';
import { anchors } from './anchor.ts';
import { syllables, sylAt, english } from './syllable.ts';
import { toChordPro } from './chordpro.ts';
import { readImport, planImport } from './import.ts';
import { chartFromPaste, chordsIntoText } from './fill.ts';

/** A chord's slot: which syllable it is on, or before (gap), or past the end. */
export function slotOf(lyric: string, col: number, en: boolean): string {
  const syls = syllables(lyric, en);
  if (!syls.length) return 'T';
  if (col < syls[0].col) return 'L';
  const i = sylAt(syls, col);
  if (i < 0) return 'T';
  return col < syls[i].col ? 'g' + i : String(i);
}

export interface Placed { lyric: string; chords: { name: string; slot: string }[] }
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Every sung line of a chart in play order, with its chords and their slots. */
export function placedLines(body: string, en?: boolean): Placed[] {
  const song = parseSong(body), out: Placed[] = [];
  const lang = en ?? english(body.split('\n'));
  for (const s of arranged(song)) for (const l of s.lines) {
    if (l.kind === 'lyric') out.push({ lyric: l.lyric, chords: [] });
    if (l.kind === 'pair') out.push({ lyric: l.lyric, chords: anchors(l.chords, l.lyric).filter(a => a.chord).map(a => ({ name: bareToken(a.text), slot: slotOf(l.lyric, a.col, lang) })) });
  }
  return out;
}

export interface Score { chords: number; right: number; lines: number; missing: number; wrong: { lyric: string; want: string; got: string }[] }
/** Compare an import result with the truth: chord k of a sung line must be the same chord on the same syllable. */
export function score(truth: string, got: string): Score {
  const en = english(truth.split('\n'));
  const want = placedLines(truth, en), have = placedLines(got, en);
  const s: Score = { chords: 0, right: 0, lines: 0, missing: 0, wrong: [] };
  let j = 0;
  for (const w of want) {
    if (!w.chords.length) continue;
    s.lines++; s.chords += w.chords.length;
    let k = j;
    while (k < have.length && norm(have[k].lyric) !== norm(w.lyric)) k++;
    if (k >= have.length) { s.missing += w.chords.length; continue }
    j = k + 1;
    const h = have[k];
    let ok = 0;
    w.chords.forEach((c, i) => { if (h.chords[i] && h.chords[i].name === c.name && h.chords[i].slot === c.slot) ok++ });
    s.right += ok;
    if (ok < w.chords.length) s.wrong.push({ lyric: w.lyric, want: w.chords.map(c => c.name + '@' + c.slot).join(' '), got: h.chords.map(c => c.name + '@' + c.slot).join(' ') });
  }
  return s;
}

// ---------- input generators ----------

/** Glyph widths in 1/1000 em, roughly Arial and Times: enough to simulate a chart typed in a proportional font. */
export const FONTS: Record<string, Record<string, number>> = {
  arial: widths(278, 'a556 b556 c500 d556 e556 f278 g556 h556 i222 j222 k500 l222 m833 n556 o556 p556 q556 r333 s500 t278 u556 v500 w722 x500 y500 z500 A667 B667 C722 D722 E667 F611 G778 H722 I278 J500 K667 L556 M833 N722 O778 P667 Q778 R722 S667 T611 U722 V667 W944 X667 Y667 Z611 ,278 .278 \'191 -333 (333 )333 #556 /278 |260 !278 ?556 :278 ;278'),
  times: widths(250, 'a444 b500 c444 d500 e444 f333 g500 h500 i278 j278 k500 l278 m778 n500 o500 p500 q500 r333 s389 t278 u500 v500 w722 x500 y500 z444 A722 B667 C667 D722 E611 F556 G722 H722 I333 J389 K722 L611 M889 N722 O722 P556 Q722 R667 S556 T611 U722 V722 W944 X722 Y722 Z611 ,250 .250 \'180 -333 (333 )333 #500 /278 |200 !333 ?444 :278 ;278'),
};
function widths(space: number, spec: string): Record<string, number> {
  const w: Record<string, number> = { ' ': space };
  for (const p of spec.split(' ')) w[p[0]] = +p.slice(1);
  return w;
}
export const glyph = (font: Record<string, number>, c: string) => font[c] ?? font[c.normalize('NFD')[0]] ?? (/\d/.test(c) ? 556 : 556);

/** Rewrite every chord line of a chart; f gets the chord line and its lyric (or null). */
function chordLines(body: string, f: (chords: string, lyric: string | null) => string): string {
  const song = parseSong(body), lines = body.split('\n');
  const pairs = new Map<number, string>();
  for (const s of song.sections) for (const l of s.lines) if (l.kind === 'pair') pairs.set(rowOfPair(lines, l.chords, l.lyric, pairs), l.lyric);
  return lines.map((l, i) => pairs.has(i) ? f(l, pairs.get(i)!) : l).join('\n');
}
function rowOfPair(lines: string[], chords: string, lyric: string, seen: Map<number, string>): number {
  for (let i = 0; i + 1 < lines.length; i++) if (!seen.has(i) && lines[i].replace(/\s+$/, '') === chords && lines[i + 1].replace(/\s+$/, '') === lyric) return i;
  return -1;
}

/** As typed in a proportional font: spaces chosen so each chord looks right on screen. */
export function proportional(body: string, font = FONTS.arial): string {
  return chordLines(body, (chords, lyric) => {
    const x = (s: string) => [...s].reduce((a, c) => a + glyph(font, c), 0);
    let out = '';
    for (const t of tokenize(chords)) {
      const target = x(lyric!.slice(0, t.col).padEnd(t.col, ' '));
      const n = Math.max(out ? 1 : 0, Math.round((target - x(out)) / font[' ']));
      out += ' '.repeat(n) + t.text;
    }
    return out;
  });
}
/** Runs of spaces in chord lines saved as tabs, with tab stops every `width` columns. */
export function tabbed(body: string, width: number): string {
  return chordLines(body, chords => {
    let out = '', col = 0;
    for (const t of tokenize(chords)) {
      while (col < t.col) {
        const stop = (Math.floor(col / width) + 1) * width;
        if (stop <= t.col && stop - col > 1) { out += '\t'; col = stop } else { out += ' '; col++ }
      }
      out += t.text; col += t.text.length;
    }
    return out;
  });
}
/** Chords listed with single spaces above the lyric, not aligned. */
export const compact = (body: string) => chordLines(body, chords => tokenize(chords).map(t => t.text).join(' '));
/** The same chart as ChordPro with inline chords. */
export const inline = (body: string) => toChordPro(body);

/**
 * A chord chart without lyrics plus a timed lyric (LRC) for it. Timing model:
 * every chord on a line lasts one bar of `bar` seconds; the syllables between
 * two chords are sung evenly in that bar; syllables before the first chord
 * are a pickup; a few bars between sections. words: enhanced LRC with a
 * time per word.
 */
export function chartAndLrc(body: string, words: boolean, bar = 1.6): { chart: string; lrc: string } {
  const song = parseSong(body), en = english(body.split('\n'));
  const chart: string[] = ['Title: ' + song.title, ''], lrc: string[] = [];
  let t = 4;
  const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;
  for (const s of song.sections) {
    chart.push('[' + s.name + ']');
    for (const l of s.lines) {
      if (l.kind !== 'pair' && l.kind !== 'lyric') continue;
      const syls = syllables(l.lyric, en);
      const cs = l.kind === 'pair' ? anchors(l.chords, l.lyric).filter(a => a.chord) : [];
      if (cs.length) chart.push(cs.map(a => bareToken(a.text)).join(' '));
      // Syllable index where each chord falls (a gap counts as the next syllable, the end as past the last).
      const at = cs.map(a => { const i = sylAt(syls, a.col); return a.col < (syls[0]?.col ?? 0) ? 0 : i < 0 ? syls.length : i });
      const times: number[] = new Array(syls.length).fill(0);
      const pick = at.length ? at[0] : syls.length;
      for (let i = 0; i < pick; i++) times[i] = t + bar * 0.125 * (i - pick); // pickup before the first bar
      for (let k = 0; k < Math.max(1, at.length); k++) {
        const a = at.length ? at[k] : 0, b = k + 1 < at.length ? at[k + 1] : syls.length;
        for (let i = a; i < b; i++) times[i] = t + bar * k + bar * (i - a) / Math.max(1, b - a);
      }
      const start = syls.length ? times[0] : t;
      let text = l.lyric.trim().replace(/ +/g, ' ');
      if (words) {
        const lead = l.lyric.length - l.lyric.trimStart().length;
        let w = '', last = -1;
        syls.forEach((s, i) => {
          if (s.idx) return;
          w += l.lyric.slice(last < 0 ? s.col : last, s.col).replace(/ +/g, ' ') + `<${clock(times[i])}>`;
          last = s.col;
        });
        text = (w + l.lyric.slice(last < 0 ? lead : last)).trim().replace(/ {2,}/g, ' ');
      }
      lrc.push(`[${clock(Math.max(0, start))}]${text}`);
      t += bar * Math.max(1, at.length) + bar * 0.5;
    }
    chart.push('');
    t += 4 * bar; // a few bars between sections
  }
  return { chart: chart.join('\n'), lrc: lrc.join('\n') };
}

/** The words of a chart without its chords (sections kept): what LRCLIB's plain lyrics or a pasted text gives. */
export function wordsOnly(body: string, headers: boolean): string {
  const song = parseSong(body), out: string[] = headers ? ['Title: ' + song.title, ''] : [];
  for (const s of song.sections) {
    if (headers) out.push('[' + s.name + ']');
    for (const l of s.lines) if (l.kind === 'pair' || l.kind === 'lyric') out.push(l.lyric.trimEnd());
    out.push('');
  }
  return out.join('\n').trimEnd();
}

export type Style = 'mono' | 'inline' | 'tabs4' | 'tabs8' | 'arial' | 'times' | 'compact' | 'lrc' | 'lrc-words' | 'plain' | 'fill';
export const STYLES: Style[] = ['mono', 'inline', 'tabs4', 'tabs8', 'arial', 'times', 'compact', 'lrc', 'lrc-words', 'plain', 'fill'];

/** Run one style through the real import path and return the body the preview would show. */
export function importAs(truth: string, style: Style): string {
  switch (style) {
    case 'mono': return readImport(truth).body;
    case 'inline': return readImport(inline(truth), 'x.cho').body;
    case 'tabs4': return readImport(tabbed(truth, 4)).body;
    case 'tabs8': return readImport(tabbed(truth, 8)).body;
    case 'arial': return readImport(proportional(truth, FONTS.arial)).body;
    case 'times': return readImport(proportional(truth, FONTS.times)).body;
    case 'compact': return readImport(compact(truth)).body;
    case 'lrc': case 'lrc-words': {
      const { chart, lrc } = chartAndLrc(truth, style === 'lrc-words');
      return planImport(chart, readImport(lrc, 'x.lrc')).body;
    }
    // A chord chart from one site plus plain lyrics (no timing), as a new song.
    case 'plain': return planImport(chartAndLrc(truth, false).chart, readImport(wordsOnly(truth, false))).body;
    // Aanvullen, Akkoorden erbij: the sheet has only words, the member pastes a chart without words.
    case 'fill': return chordsIntoText(wordsOnly(truth, true), chartFromPaste(chartAndLrc(truth, false).chart)).text;
  }
}
