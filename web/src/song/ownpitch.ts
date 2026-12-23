// Writing your own lane as you read it (S92; band leader's decision, 23 Dec
// 2026: "Invoeren zoals ze leest"). A player of a transposing instrument reads
// her sheet in written pitch (J85, Blad lezen: Automatisch), a player with a
// personal transposition in that key. The tab editor shows her lane the way the
// sheet shows it and converts what she types back to the band's text, which
// stays in concert pitch (hard rule 3). Pure, no DOM.
//
// The shift is exactly the one the sheet applies, so what she typed is what she
// sees: in a reading view the note names and chord names move by the reading's
// notation shift (written interval + personal view + capo) and tab frets stay
// (a tab is the player's own instrument); in a transposed view (personal
// transposition, klinkend capo view) the whole text moves, frets included.
// Note grids name pitch classes, so an octave instrument (tenor and baritone
// sax, guitar, bass) converts like its family's interval and never by octave.
import { isChordLine, parseChord, prefersFlats, transposeChord, transposeKey } from './chord.ts';
import type { Notation } from './display.ts';
import { transposeRows } from './edit.ts';
import { isTabLine } from './parse.ts';
import { transposeTabLines, type TabOptions } from './tabs.ts';

export interface LaneView {
  /** Semitones from the band's text to the sheet for note names and chord names. */
  notes: number;
  /** Semitones from the band's text to the sheet for tab frets. */
  tabs: number;
  /** Spelling on her sheet and in the band's text (null: common spelling). */
  viewFlats: boolean | null;
  bandFlats: boolean | null;
}

/** The sheet's own shift: a reading view's notation, else the transposed view's semitones. */
/** A key's spelling; C major and A minor have no sharps or flats of their own, so null (common spelling). */
const spelling = (key: string) => /^\s*(C|Am|Ami|Amin|A-)\s*$/.test(key) ? null : prefersFlats(key);
export function laneView(key: string, view: { reading?: Partial<Notation>; semis?: number }): LaneView {
  const bandFlats = spelling(key);
  if (view.reading) {
    const notes = view.reading.degrees ? 0 : view.reading.shift ?? 0;
    return { notes, tabs: 0, viewFlats: view.reading.flats ?? (notes && key ? spelling(transposeKey(key, notes)) : bandFlats), bandFlats };
  }
  const semis = view.semis ?? 0;
  return { notes: semis, tabs: semis, viewFlats: semis && key ? spelling(transposeKey(key, semis)) : bandFlats, bandFlats };
}

const norm = (n: number) => ((n % 12) + 12) % 12;
/** One name: in the key's spelling, else the tab editor's own (C♯, E♭, F♯, A♭, B♭). */
function name(tok: string, semis: number, flats: boolean | null): string {
  const c = parseChord(tok);
  if (!c) return tok;
  return transposeChord(tok, semis, flats ?? ![1, 6].includes(norm(c.root + semis)));
}
function shift(lines: string[], notes: number, tabs: number, flats: boolean | null, opts: TabOptions): string[] {
  if (!norm(notes) && !tabs) return lines;
  const out = [...lines];
  if (norm(notes)) for (let i = 0; i < out.length; i++) {
    const l = out[i];
    if (isTabLine(l) || !isChordLine(l)) continue;
    if (/^\s*\|/.test(l)) {
      // A note grid ("| F G . A |"): every name moves, bars and dots stay, one space apart as the tab editor writes it.
      out[i] = l.replace(/[^\s|]+/g, t => name(t, notes, flats));
    } else {
      // The chord line over a staff keeps each chord over its column.
      const one = [l];
      transposeRows(one, 0, 1, notes, flats, new Set());
      out[i] = one[0];
    }
  }
  return tabs && out.some(isTabLine) ? transposeTabLines(out, tabs, opts).lines : out;
}

/** The band's lane lines (concert pitch) as she reads them on her sheet. */
export const laneToView = (lines: string[], v: LaneView, opts: TabOptions = {}) => shift(lines, v.notes, v.tabs, v.viewFlats, opts);
/** What she typed as she reads it, back in the band's concert pitch. */
export const laneToBand = (lines: string[], v: LaneView, opts: TabOptions = {}) => shift(lines, -v.notes, -v.tabs, v.bandFlats, opts);

/** The lines to save: unchanged output keeps the band's own lines exactly
 *  (a tab moved there and back may sit on another string); else converted. */
export function savedLines(out: string[], shown: string[], band: string[], v: LaneView, opts: TabOptions = {}): string[] {
  if (out.length === shown.length && out.every((l, i) => l === shown[i])) return band;
  return laneToBand(out, v, opts);
}
