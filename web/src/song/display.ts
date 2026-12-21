// How chord symbols are shown. Display only: the song text keeps what was typed,
// and grips stay keyed by the symbol as written.

import { parseChord, transposeChord, type Chord } from './chord.ts';

export interface Notation {
  accidentals: 'auto' | 'sharp' | 'flat'; // auto = as written
  shift?: number; // from the source shapes to a wind player's written pitch
  flats?: boolean | null;
  degrees?: { key: Chord; system: 'nashville' | 'roman' };
  h: boolean; // Dutch/German: B -> H, Bb -> B
}
export const PLAIN: Notation = { accidentals: 'auto', h: false };

const toH = (s: string) => s.replace(/(^|\/|\()B(?![b♭])/g, '$1H').replace(/(^|\/|\()B[b♭]/g, '$1B');

export function showChord(sym: string, n: Notation = PLAIN): string {
  if (n.degrees) return asDegrees(sym, n.degrees);
  let s = n.shift === undefined ? sym : transposeChord(sym, n.shift, n.flats);
  if (n.accidentals !== 'auto') s = transposeChord(s, 0, n.accidentals === 'flat');
  if (n.h) s = toH(s);
  return s;
}

const minor = /^(min|mi|m(?!a)|-)/;
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const majorScale = [0, 2, 4, 5, 7, 9, 11], minorScale = [0, 2, 3, 5, 7, 8, 10];

/** Tonic = 1, including minor keys. A slash bass is a degree too. Keep
 *  extensions, alterations and optional parentheses from the source. */
function asDegrees(sym: string, { key, system }: NonNullable<Notation['degrees']>): string {
  const c = parseChord(sym);
  if (!c) return sym;
  const scale = minor.test(key.quality) ? minorScale : majorScale;
  function degree(pc: number, name: string, lower = false) {
    const interval = (pc - key.root + 12) % 12;
    let index = scale.indexOf(interval), prefix = '';
    if (index < 0) {
      // Prefer the source letter for a raised vs flattened scale step.
      const letters = 'CDEFGAB';
      const letter = (letters.indexOf(name[0]) - letters.indexOf(key.rootName[0]) + 7) % 7;
      const raised = scale[letter] === interval - 1;
      index = scale.indexOf(interval + (raised ? -1 : 1));
      if (index < 0) index = 0;
      prefix = raised ? '♯' : '♭';
    }
    return prefix + (system === 'nashville' ? String(index + 1) : lower ? roman[index].toLowerCase() : roman[index]);
  }
  const q = c.quality, lower = minor.test(q) || /^(dim|°|ø|o)/.test(q);
  const suffix = system === 'roman' ? q.replace(minor, '').replace(/^(dim|o)/, '°') : q.replace(/^\d+/, digits => [...digits].map(d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d]).join(''));
  let out = degree(c.root, c.rootName, lower) + suffix;
  if (c.bass !== null) out += '/' + degree(c.bass, c.bassName!);
  return sym.startsWith('(') ? `(${out})` : out;
}
