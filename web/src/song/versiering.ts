// Versieringen in a song (DESIGN §4): an extra note (hammer-on or pull-off)
// suggested on top of a chord's grip, written in the grip table of the text:
//   Am  x02210  + B3     a grip and a suggestion
//   Am  + B3 G0          suggestions on whatever grip the song uses for Am
// A suggestion is never a grip of its own: the diagrams draw it as a blue ring,
// and only while it still fits the grip shown (embell() offers it).

import { embell } from '../music/embellish.ts';
import { instOf } from '../music/instrument.ts';
import { GRIP, ORN_LINE, ORN_MAX, metaEnd, ornNotes, ornToken, type OrnNote, type Song } from './parse.ts';
import { parseChord } from './chord.ts';
import type { Grip } from './resolve.ts';

/** An embellishment as embell() returns it (string, fret, finger, label, ...). */
export interface Orn { s: number; f: number; g: number; d: number; iv: string; lab: string; txt: string; how: string }

export const ornKey = (n: { s: number; f: number }) => `${n.s}/${n.f}`;

/** Only a guitar grip has versieringen in the text (the grip table is guitar). */
export const ornGrip = (g: Grip | null | undefined): g is Grip => !!g && instOf(g) === 'guitar' && g.f.length === 6;

/** The song's suggested notes for a chord name. */
export const ornOf = (song: Song, sym: string): OrnNote[] => song.orn?.[sym] ?? [];

/**
 * The suggested versieringen of `sym` that fit `grip`, as embellishments
 * (for dia()'s ghost option); `stale` are the written ones that do not fit
 * the grip shown (another shape was picked after the suggestion).
 */
export function songOrn(song: Song, sym: string, grip: Grip | null | undefined): { fit: Orn[]; stale: OrnNote[] } {
  const want = ornOf(song, sym);
  if (!want.length || !ornGrip(grip)) return { fit: [], stale: ornGrip(grip) ? [] : want };
  const all = embell(grip) as Orn[];
  const fit = want.map(n => all.find(e => e.s === n.s && e.f === n.f)).filter((e): e is Orn => !!e);
  return { fit, stale: want.filter(n => !fit.some(e => e.s === n.s && e.f === n.f)) };
}

const notesText = (ns: OrnNote[]) => '+ ' + ns.map(ornToken).join(' ');

/**
 * The text with `sym`'s suggested notes set to `notes` (empty: none). Edits
 * the chord's grip line or its "+" line in the grip table; a new line goes at
 * the end of the metadata, just before the first section.
 */
export function setOrn(src: string, sym: string, notes: OrnNote[]): string {
  const lines = src.split('\n'), end = metaEnd(lines);
  let done = false;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (i < end) {
      const g = GRIP.exec(l);
      if (g && g[1] === sym && parseChord(g[1])) {
        const base = g[3] ? l.slice(0, l.lastIndexOf(g[3])).replace(/\s+$/, '') : l.replace(/\s+$/, '');
        out.push(done || !notes.length ? base : `${base}  ${notesText(notes)}`);
        done = true; continue;
      }
      const o = ORN_LINE.exec(l);
      if (o && o[1] === sym && parseChord(o[1])) {
        if (!done && notes.length) out.push(`${sym}  ${notesText(notes)}`);
        done = true; continue;
      }
    }
    out.push(l);
  }
  if (done || !notes.length) return out.join('\n');
  // A new "+" line after the last non-blank metadata line.
  let at = end;
  while (at > 0 && !out[at - 1].trim()) at--;
  out.splice(at, 0, `${sym}  ${notesText(notes)}`);
  return out.join('\n');
}

/**
 * Toggle one suggested note of `sym` in the text. Turning on a third one
 * changes nothing: a chord carries at most ORN_MAX (the caller says why).
 */
export function toggleOrn(src: string, song: Song, sym: string, n: OrnNote): string {
  const have = ornOf(song, sym), on = have.some(o => o.s === n.s && o.f === n.f);
  if (!on && have.length >= ORN_MAX) return src;
  return setOrn(src, sym, on ? have.filter(o => !(o.s === n.s && o.f === n.f)) : [...have, n]);
}

/** How a versiering is played from the chord: h (hammer-on, up the neck) or p (pull-off, down). */
export const ornHow = (e: { d: number }): 'h' | 'p' => (e.d < 0 ? 'p' : 'h');

const SNAAR = ['lage E', 'A', 'D', 'G', 'B', 'hoge e'];
/** A row title that keeps the chord: "h · B-snaar, fret 2" (never a chord name). */
export const ornTitle = (e: { s: number; f: number; d: number }) =>
  `${ornHow(e)} · ${SNAAR[e.s]}-snaar, ${e.f === 0 ? 'los' : `fret ${e.f}`}`;

export { ornNotes, ornToken, ORN_MAX };
