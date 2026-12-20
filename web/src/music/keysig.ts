// Key signatures (pure): a key name mapped to the sharps or flats written at
// the start of every staff line, and where each one sits on a treble staff.
//
// The order is fixed in notation: sharps F C G D A E B, flats B E A D G C F.
// A minor key has the signature of its relative major (a minor third up).
// A key spelled outside the circle of fifths (G♯ major, eight sharps) takes
// its enharmonic twin with fewer accidentals (A♭ major, four flats).

export interface KeySig {
  /** The key as written, normalised: "F#m", "Bb", "C". */
  key: string;
  minor: boolean;
  /** Signed count: +2 is two sharps, −3 three flats, 0 none. */
  count: number;
  /** The accidentals in written order, e.g. ["F♯", "C♯"]. */
  accidentals: string[];
  /** Treble-staff positions, in diatonic steps below the top line (F5 = 0, E5 = 1, …). */
  steps: number[];
  /** In words, Dutch: "2 kruisen", "1 mol", "geen voortekens". */
  words: string;
}

const SHARPS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLATS = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
// F5 C5 G5 D5 A4 E5 B4 and B4 E5 A4 D5 G4 C5 F4, counted down from the top line (F5).
const SHARP_STEPS = [0, 3, -1, 2, 5, 1, 4];
const FLAT_STEPS = [4, 1, 5, 2, 6, 3, 7];

const MAJOR: Record<string, number> = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
const MINOR: Record<string, number> = { A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6, Ab: -7 };
// By pitch class of the tonic, for spellings off the circle: the twin with fewer accidentals.
const MAJOR_PC = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
const MINOR_PC = [-3, 4, -1, 6, 1, -4, 3, -2, 5, 0, -5, 2];
const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Parse "Am", "F♯m", "Bb", "a mineur", "C major", "Ebmaj". Null when it is not a key. */
export function parseKey(raw: string): { root: string; minor: boolean } | null {
  const m = /^\s*([A-Ga-g])\s*([#♯b♭]?)\s*(.*)$/.exec(raw ?? '');
  if (!m) return null;
  const rest = m[3].trim().toLowerCase();
  const minor = /^(m(?!aj)|min|mineur|minor|moll|-)/.test(rest);
  if (!minor && rest && !/^(maj|major|majeur|dur|groot)/.test(rest)) return null;
  const acc = m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2];
  return { root: m[1].toUpperCase() + acc, minor };
}

/** The key signature of a key name, or null when the name is not a key. */
export function keySignature(raw: string): KeySig | null {
  const k = parseKey(raw);
  if (!k) return null;
  const table = k.minor ? MINOR : MAJOR;
  let count = table[k.root];
  if (count === undefined) {
    const base = PC[k.root[0]], shift = k.root[1] === '#' ? 1 : k.root[1] === 'b' ? -1 : 0;
    const pc = (base + shift + 12) % 12;
    count = (k.minor ? MINOR_PC : MAJOR_PC)[pc];
    // F♯/G♭ major and D♯/E♭ minor have six either way: keep the spelling's side.
    if (Math.abs(count) === 6 && (shift < 0) !== (count < 0)) count = -count;
  }
  const n = Math.abs(count), sharp = count > 0;
  const accidentals = (sharp ? SHARPS : FLATS).slice(0, n).map(l => l + (sharp ? '♯' : '♭'));
  const steps = (sharp ? SHARP_STEPS : FLAT_STEPS).slice(0, n);
  const words = n === 0 ? 'geen voortekens' : `${n} ${sharp ? (n === 1 ? 'kruis' : 'kruisen') : (n === 1 ? 'mol' : 'mollen')}`;
  return { key: k.root + (k.minor ? 'm' : ''), minor: k.minor, count, accidentals, steps, words };
}

/** A key name for display: "F♯m", "B♭". */
export const keyLabel = (key: string) => key.replace(/^([A-G])#/, '$1♯').replace(/^([A-G])b/, '$1♭');
