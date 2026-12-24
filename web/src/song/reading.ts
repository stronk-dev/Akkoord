// Personal sheet views leave the band's source symbols, concert pitch and
// audio settings alone. The capo on the source converts shapes to sound.
import { writtenSemis, type Inst } from '../music/instruments.ts';
import { hasRhythm, rhythmMark, parseChord, prefersFlats, transposeKey } from './chord.ts';
import type { Notation } from './display.ts';
import { inkIdentity } from './layout.ts';
import { vormContext, vormNote, vormSections } from './vorm.ts';
import { kantsOn, rowOf, sameHead, type Section, type Line } from './parse.ts';

export type ReadingMode = 'auto' | 'chords' | 'lyrics' | 'vorm' | 'roman' | 'nashville';
/** A catalogue key with its values, translated where it is shown; or text
 *  that reads the same in every language (an instrument's pitch, Nashville). */
export type ReadingNote = { key: string; vars?: Record<string, string> } | { text: string };
export interface Reading {
  key: string;
  note: ReadingNote;
  notation?: Partial<Notation>;
  lyrics?: boolean;
  /** Vorm (W78): the road map on the band's pages, song/vorm.ts. */
  vorm?: boolean;
}

/** t is the sounding change (my view or set entry, plus any stage step).
 *  A guitarist's personal capo only changes guitar shapes, never this view.
 *  time is the song's Time: line, for the count-in Vorm shows. */
export function sheetReading(mode: ReadingMode, inst: Inst | undefined, sourceKey: string, t: number, capo: number, time = ''): Reading | undefined {
  const shift = t + capo;
  const concert = shift ? transposeKey(sourceKey, shift) : sourceKey;
  // Drums and percussion read the road map; anyone may pick it, e.g. to read a song cold.
  if (mode === 'vorm' || mode === 'auto' && inst?.family === 'drums')
    return { key: concert, note: vormNote(time), vorm: true };
  if (mode === 'lyrics' || mode === 'auto' && inst?.family === 'vocals')
    return { key: concert, note: { key: 'set.readingLyrics' }, lyrics: true };
  if (mode === 'roman' || mode === 'nashville') {
    const key = parseChord(sourceKey.trim());
    if (key && key.bass === null && /^(m|mi|min|maj|M|-)?$/.test(key.quality)) {
      return { key: concert, note: mode === 'roman' ? { key: 'set.readingRoman' } : { text: 'Nashville' }, notation: { degrees: { key, system: mode } } };
    }
    return { key: concert, note: { key: 'chart.needKey' }, notation: { shift } };
  }
  if (mode !== 'auto' || !inst?.written) return;
  if (inst.written === 'ask') return { key: concert, note: { key: 'chart.pickSax' }, notation: { shift } };
  const semis = shift + writtenSemis(inst), key = transposeKey(sourceKey, semis);
  const label = inst.written.replace('b', '♭');
  return { key, note: concert ? { key: 'chart.written', vars: { label, key: concert } } : { text: label }, notation: { shift: semis, flats: prefersFlats(key) } };
}

/** Keep the form, timing, performance cues and lyric anchors. Project after
 *  cutting shared stage chunks so every player still turns at the same line. */
export function lyricsOnly(sections: Section[]): Section[] {
  return sections.map(s => {
    const lines: Line[] = [], id = inkIdentity.get(s), keys: string[] = [];
    s.lines.forEach((l, i) => {
      // A vocal rest is just as important as a sung line. Keep the
      // rhythm grid and lyric anchors, dropping the chord names.
      if ('chords' in l && hasRhythm(l.chords)) {
        const chords = l.chords.replace(/\S+/g, t => rhythmMark(t) || /^[|:.%]+$/.test(t)
          ? t : t.replace(/[^|]/g, ' '));
        const copy = {...l, chords};
        const row = rowOf.get(l), kant = kantsOn.get(l);
        if (row !== undefined) rowOf.set(copy, row);
        if (kant) kantsOn.set(copy, kant);
        if (id) keys.push(id.keys[i]);
        lines.push(copy);
        return;
      }
      if (l.kind === 'chords' || l.kind === 'tab') return;
      if (id) keys.push(id.keys[i]);
      if (l.kind !== 'pair') { lines.push(l); return }
      const lyric: Line = { kind: 'lyric', lyric: l.lyric, ...(l.voice ? { voice: l.voice } : {}) }, row = rowOf.get(l), kant = kantsOn.get(l);
      if (row !== undefined) rowOf.set(lyric, row + 1);
      if (kant) kantsOn.set(lyric, kant);
      lines.push(lyric);
    });
    const section = sameHead(s, { ...s, lines });
    if (id) inkIdentity.set(section, { ...id, keys });
    return section;
  });
}

/**
 * Samen on Podium: how a reading enters a chunked screen. Chunks and every device's
 * screens are cut from the band's sheet (`project`: only the reader's own parts differ),
 * so a leader reading Alleen tekst or Vorm turns on the same lines as the band (W78, W87).
 * A shortened reading only changes what a screen shows (`show`).
 * parts: the reader's visible parts (lanes), when the song has any.
 */
export function samenReading(r: Reading | undefined, whole: Section[], parts?: (sections: Section[]) => Section[]): { project?: (sections: Section[]) => Section[]; show?: (sections: Section[]) => Section[] } {
  if (r?.vorm) { const ctx = vormContext(parts ? parts(whole) : whole); return { project: parts, show: sections => vormSections(sections, ctx) } }
  return { project: parts, show: r?.lyrics ? lyricsOnly : undefined };
}
