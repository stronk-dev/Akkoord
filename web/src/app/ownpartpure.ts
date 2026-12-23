// Jouw partij (G25 B9): what the song head chip says a member plays, which
// lanes of the song are theirs, and how joining the Bezetting is prefilled.
// Pure: unit-tested in ownpartpure.test.ts; ownpart.ts draws the sheet.
import { exact, meets, normWord, partWord } from '../music/instruments.ts';
import { capital } from '../song/lanes.ts';

/** A part of the song's Bezetting as /api/songroles sends it. */
export interface PartRow { key: string; label: string; instrument: string; state: string; players: { id: number; offer?: boolean }[] }

/** My confirmed parts in this song (an offer is not a part yet). */
export const myRows = (parts: readonly PartRow[] | null | undefined, me: number) =>
  (parts ?? []).filter(p => p.state === 'assigned' && p.players.some(a => a.id === me && !a.offer));

/** What the chip names: my parts in the Bezetting, else the role the band
 *  knows for me (my roles or my choice for this band), else nothing ("kies je partij"). */
export function chipParts(rows: readonly PartRow[], known?: string): string[] {
  if (rows.length) return rows.map(p => capital(p.label || p.instrument));
  return known ? [capital(known)] : [];
}

/** The word a lane of mine carries in the song text: the Bezetting's label
 *  when I play that instrument there ("Altsax"), else the instrument's part word. */
export function laneName(word: string, rows: readonly PartRow[]): string {
  const mine = rows.find(p => (p.instrument && meets(p.instrument, word) && meets(word, p.instrument)) || normWord(p.label) === normWord(word));
  if (mine) return capital(mine.label || mine.instrument);
  return capital(partWord(word));
}

/** Is a written lane mine (its label is my part, or the same instrument)? */
export function isMine(lanePart: string, name: string, word: string): boolean {
  const a = normWord(lanePart);
  if (a === normWord(name)) return true;
  const hit = exact(lanePart)?.inst, own = exact(word)?.inst ?? exact(name)?.inst;
  return !!hit && !!own && hit.id === own.id;
}

interface SectionLite { name: string; lanes?: { row: number; end: number; part: string }[] }
/** My lanes, per section in song order: where to open them. */
export function ownLanes(sections: readonly SectionLite[], name: string, word: string) {
  return sections.flatMap(s => (s.lanes ?? []).filter(l => isMine(l.part, name, word))
    .map(l => ({ section: s.name, row: l.row, end: l.end })));
}

/** Is a Bezetting part already mine for this instrument? */
export const inBezetting = (rows: readonly PartRow[], word: string) =>
  rows.some(p => (p.instrument && p.instrument === word) || (!!p.instrument && meets(p.instrument, word) && meets(word, p.instrument)) || normWord(p.label) === normWord(word));

/** The Bezetting edit that adds me for this instrument: an open part of that
 *  instrument when the song has one (I take it), else a new part with me on it. */
export function joinEdit(parts: readonly PartRow[], word: string, label: string, me: number): { key: string; part: PartRow & { cue?: string } } {
  const open = parts.find(p => p.state === 'open' && !p.players.some(a => !a.offer) &&
    ((p.instrument && meets(p.instrument, word) && meets(word, p.instrument)) || normWord(p.label) === normWord(label)));
  if (open) return { key: open.key, part: { ...open, players: [...open.players.filter(a => a.id !== me), { id: me }], state: 'assigned' } };
  return { key: '', part: { key: '', label, instrument: word, state: 'assigned', players: [{ id: me }] } };
}
