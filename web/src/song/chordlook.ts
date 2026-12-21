// For a reader who plays no grip instrument. Show the tones of the
// written symbol, including extensions omitted from a playable voicing.
import { qualityOf } from '../music/chordname.ts';
import { noteValue, parseChord } from './chord.ts';
import { showChord, type Notation, PLAIN } from './display.ts';

export function chordTones(symbol: string, notation: Notation = PLAIN): string[] {
  const chord = parseChord(symbol);
  if (!chord) return [];
  const quality = qualityOf(chord.quality);
  if (!quality) return [];
  const letters = 'CDEFGAB';
  const notes = chord.bassName ? [chord.bassName] : [];
  for (const tone of quality.tones) {
    const pitch = (chord.root + tone.iv) % 12;
    if (pitch === chord.bass) continue;
    // Spell by scale step so F# major has A#, while Bb major has Bb.
    const step = tone.role === 'root' ? 1 : Number(tone.lab.replace(/^[b#]+/, ''));
    if (!step) return [];
    const letter = letters[(letters.indexOf(chord.rootName[0]) + step - 1) % 7];
    const alteration = (pitch - noteValue(letter)! + 18) % 12 - 6;
    if (Math.abs(alteration) > 2) return [];
    notes.push(letter + (alteration < 0 ? 'b' : '#').repeat(Math.abs(alteration)));
  }
  return notes.map(n => showChord(n, notation));
}
