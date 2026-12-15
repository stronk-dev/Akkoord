// Instruments: how many strings, their standard tuning, and what the library
// offers. The instrument belongs to the player (a device setting), not to the
// song: everyone in the band reads the same song with grips for their own
// instrument. A grip records its instrument in `i` (absent = 6-string guitar,
// which is what every grip made before instruments existed is).

import { setTuning, BASE, TUN, STD_BASE, NOTES } from './theory.ts';

export type Kind = 'chords' | 'bass';
export interface Instrument { id: string; name: string; midi: number[]; kind: Kind }

/** Low string first, as MIDI notes. Ukulele is re-entrant: its G string sits above C. */
export const INSTRUMENTS: Instrument[] = [
  { id: 'guitar', name: 'Gitaar', midi: [40, 45, 50, 55, 59, 64], kind: 'chords' },
  { id: 'guitar7', name: '7-snarige gitaar', midi: [35, 40, 45, 50, 55, 59, 64], kind: 'chords' },
  { id: 'bass', name: 'Basgitaar', midi: [28, 33, 38, 43], kind: 'bass' },
  { id: 'bass5', name: '5-snarige bas', midi: [23, 28, 33, 38, 43], kind: 'bass' },
  { id: 'ukulele', name: 'Ukelele', midi: [67, 60, 64, 69], kind: 'chords' },
  { id: 'bariuke', name: 'Baritonukelele', midi: [50, 55, 59, 64], kind: 'chords' },
];
export const instById = (id?: string | null) => INSTRUMENTS.find(x => x.id === id) ?? INSTRUMENTS[0];
/** The instrument a grip is for. */
export const instOf = (g: { i?: string }) => instById(g.i).id;

let inst = INSTRUMENTS[0];
let guitarMidi = STD_BASE.slice();
const apply = () => setTuning(inst.id === 'guitar' ? guitarMidi : inst.midi);

/** The player's instrument (device setting). */
export const instrument = () => inst;
/** Switch instrument: the library, diagrams and editor follow. */
export function useInstrument(id: string) { inst = instById(id); apply() }
/** A song's guitar tuning (Drop D, DADGAD, …). Other instruments keep their standard tuning. */
export function setGuitarTuning(midi: number[]) { guitarMidi = midi.slice(); apply() }

/** Tag a grip with the current instrument (guitar grips stay untagged, as they always were). */
export function tag<T extends { i?: string }>(g: T): T {
  if (inst.id !== 'guitar') g.i = inst.id; else delete g.i;
  return g;
}

/** An empty grip for the current instrument: every string open. */
export function blankGrip(n = '') {
  const N = BASE.length;
  return tag({ n, b: 1, f: Array(N).fill(0), g: Array(N).fill(0) } as { n: string; b: number; f: number[]; g: number[]; i?: string });
}

/** Strings are not in pitch order (ukulele's high G). */
export const reentrant = (m: number[] = BASE) => m.some((x, i) => i > 0 && x <= m[i - 1]);

/**
 * The tuning to read a grip with: the live one when the grip is for the current
 * instrument, otherwise its own instrument's standard tuning.
 */
export function tuningOf(g: { i?: string; f: number[] }): { tun: number[]; base: number[] } {
  const x = instById(g.i);
  if (x.id === inst.id && g.f.length === BASE.length) return { tun: TUN, base: BASE };
  const m = x.midi.length === g.f.length ? x.midi : (INSTRUMENTS.find(y => y.midi.length === g.f.length)?.midi ?? STD_BASE);
  return { tun: m.map(v => v % 12), base: m };
}

/** Dutch string names, low string first ("lage E", "A", …, "hoge e" on guitar). */
export function stringNames(m: number[] = BASE): string[] {
  const n = m.map(v => NOTES[v % 12]);
  return n.map((x, s) => {
    const same = n.filter(y => y === x).length > 1;
    if (!same) return x;
    const lowest = m.every((v, t) => n[t] !== x || v >= m[s]);
    return lowest ? 'lage ' + x : 'hoge ' + x.toLowerCase();
  });
}
