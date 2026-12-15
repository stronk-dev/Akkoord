// How chord symbols are shown. Display only: the song text keeps what was typed,
// and grips stay keyed by the symbol as written.

import { transposeChord } from './chord.ts';

export interface Notation {
  accidentals: 'auto' | 'sharp' | 'flat'; // auto = as written
  h: boolean; // Dutch/German: B -> H, Bb -> B
}
export const PLAIN: Notation = { accidentals: 'auto', h: false };

const toH = (s: string) => s.replace(/(^|\/|\()B(?![b♭])/g, '$1H').replace(/(^|\/|\()B[b♭]/g, '$1B');

export function showChord(sym: string, n: Notation = PLAIN): string {
  let s = sym;
  if (n.accidentals !== 'auto') s = transposeChord(s, 0, n.accidentals === 'flat');
  if (n.h) s = toH(s);
  return s;
}
