// Guitar tunings. Grip shapes follow the strings' pitches; down-tuned
// "standard" tunings keep standard shapes (charts name the shapes) and only
// note the shift.

import { setTuning } from './theory.ts';

export interface Tuning { id: string; name: string; midi: number[]; shift: number }
const STD = [40, 45, 50, 55, 59, 64];
export const TUNINGS: Tuning[] = [
  { id: 'std', name: 'Standaard (E A D G B E)', midi: STD, shift: 0 },
  { id: 'half', name: 'Halve toon omlaag (E♭)', midi: STD, shift: -1 },
  { id: 'whole', name: 'Hele toon omlaag (D)', midi: STD, shift: -2 },
  { id: 'dropd', name: 'Drop D (D A D G B E)', midi: [38, 45, 50, 55, 59, 64], shift: 0 },
  { id: 'dadgad', name: 'DADGAD', midi: [38, 45, 50, 55, 57, 62], shift: 0 },
  { id: 'openg', name: 'Open G (D G D G B D)', midi: [38, 43, 50, 55, 59, 62], shift: 0 },
  { id: 'opend', name: 'Open D (D A D F# A D)', midi: [38, 45, 50, 54, 57, 62], shift: 0 },
  { id: 'opene', name: 'Open E (E B E G# B E)', midi: [40, 47, 52, 56, 59, 64], shift: 0 },
];
export const byId = (id: string) => TUNINGS.find(t => t.id === id) ?? TUNINGS[0];

const PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** Read a song's "Tuning:" value; unknown values fall back to standard. */
export function parseTuning(raw = ''): Tuning {
  const s = raw.toLowerCase().replace(/♭/g, 'b').replace(/♯/g, '#').trim();
  if (!s || /^(e\s*)?standa?a?rd$|^eadgbe$/.test(s.replace(/\s+/g, ''))) return TUNINGS[0];
  if (/drop\s*d/.test(s)) return byId('dropd');
  if (/dadgad/.test(s.replace(/\s+/g, ''))) return byId('dadgad');
  if (/open\s*g/.test(s)) return byId('openg');
  if (/open\s*d/.test(s)) return byId('opend');
  if (/open\s*e/.test(s)) return byId('opene');
  if (/(half|halve|½|1\/2).*(down|omlaag|lager)|^eb(\s|$)|eb\s*standa/.test(s)) return byId('half');
  if (/(whole|full|hele).*(down|omlaag|lager)|^d\s*standa/.test(s)) return byId('whole');
  // Six note names, low to high: "D A D G B E", "DADGBE", "Eb Ab Db Gb Bb Eb".
  // Compact form needs capitals: in "DADGBE" a lower-case b is a flat.
  const tokens = raw.trim().split(/\s+/);
  const notes = (tokens.length === 6 ? tokens : raw.replace(/\s+/g, '').match(/[A-G][#b♭♯]?/g) ?? [])
    .map(n => n.toLowerCase().replace('♭', 'b').replace('♯', '#'));
  if (notes.length === 6 && notes.every(n => /^[a-g][#b]?$/.test(n)) &&
      (tokens.length === 6 || notes.join('') === raw.replace(/\s+/g, '').toLowerCase().replace(/♭/g, 'b').replace(/♯/g, '#'))) {
    const pcs = notes.map(n => (PC[n[0]] + (n[1] === '#' ? 1 : n[1] === 'b' ? -1 : 0) + 12) % 12);
    // Each string as close to standard as possible.
    const midi = pcs.map((p, i) => { let m = STD[i] - ((STD[i] - p) % 12 + 12) % 12; if (STD[i] - m > 6) m += 12; return m });
    const shift = midi[0] - STD[0];
    if (midi.every((m, i) => m - STD[i] === shift) && shift < 0 && shift >= -3) {
      const t = TUNINGS.find(x => x.shift === shift);
      return t ?? { id: 'down' + -shift, name: 'Anderhalve toon omlaag', midi: STD, shift };
    }
    const known = TUNINGS.find(t => t.midi.join() === midi.join() && !t.shift);
    return known ?? { id: 'custom', name: notes.map(n => n[0].toUpperCase() + (n[1] ?? '')).join(' '), midi, shift: 0 };
  }
  return TUNINGS[0];
}

let current = 'std';
/** Make the grip library and diagrams follow a tuning. */
export function useTuning(t: Tuning) {
  const k = t.midi.join();
  if (k === current) return;
  current = k; setTuning(t.midi);
}
