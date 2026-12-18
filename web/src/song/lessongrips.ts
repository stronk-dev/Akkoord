// Grips in the lesson key for a Lesbrief (docs/DESIGN.md §13): the song's
// grepenset moved by the setlist's transpose, per instrument. The teacher's
// browser computes them with these music modules and sends them along; the
// server only checks their shape. A shape that can move up or down the neck
// moves; one with open strings (or off the neck) is replaced by the
// library's first grip for the new chord on that instrument.

import { transposeChord, transposeKey, prefersFlats } from './chord.ts';
import { moveGrip, libraryGrip, type Grip } from './resolve.ts';
import { instrument, useInstrument, instOf } from '../music/instrument.ts';

/** Spelling like the server's chart: the lesson key's usual side, else sharps. */
export function lessonFlats(key: string, semis: number): boolean {
  return key.trim() ? prefersFlats(transposeKey(key, semis)) === true : false;
}

export function lessonGrips(sheet: Grip[], key: string, semis: number): Grip[] {
  if (!(semis % 12)) return [];
  const flats = lessonFlats(key, semis), was = instrument().id, out: Grip[] = [];
  try {
    for (const g of sheet) {
      const n = transposeChord(g.n, semis, flats), id = instOf(g);
      let m: Grip | null = moveGrip(g, semis);
      if (!m) { useInstrument(id); m = libraryGrip(n) }
      if (!m) continue;
      const e: Grip = { n, b: m.b, f: m.f.slice(), g: m.g.slice() };
      if (g.s) e.s = g.s;
      if (id !== 'guitar') e.i = id;
      out.push(e);
    }
  } finally {
    if (instrument().id !== was) useInstrument(was);
  }
  return out;
}
