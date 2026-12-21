// What you can do with a song, grouped by the band's loop (docs/UX.md, "The
// band's way of working", and §4ah): the status is the loop position and
// comes first, then Spelen (Podium stays the primary action), then
// Voorbereiden and Oefenen in loop order, then Delen and Beheren. One model for the Liedjes row menu (⋯, right click, long
// press) and the song page's Liedacties menu, so both say the same thing in
// the same order. Pure: songs.ts gives each item its action, the tests in
// songactions.test.ts pin the groups, the order and the role rule.

import { roleKind } from './stagefill.ts';

export type GroupId = 'status' | 'prepare' | 'practise' | 'play' | 'together' | 'versions' | 'share' | 'manage';
/** Where an item shows: the row menu in Liedjes, or Liedacties on the song page. */
export type Where = 'row' | 'page';
export interface SongAct {
  /** hint: one short line, only where the label is band or app jargon (Stemmen, Bronnen, Bezetting…). */
  id: string; label: string; hint?: string; icon: string;
  /** Only useful with a chord instrument (grips), or an instrument you tune. */
  needs?: 'chords' | 'tuning';
  /** Shown only to a lid (Op leerlijst van…). */
  lid?: boolean;
  danger?: boolean;
  where: Where[];
}
export interface SongGroup { id: GroupId; label: string; acts: SongAct[] }

/** The groups. On the song page the status chip owns the status, and Podium,
 *  Luisteren, Bewerken and Bezetting have their own buttons there, so
 *  those are row-only (one owner, UX §4ad). */
export const SONG_GROUPS: SongGroup[] = [
  { id: 'status', label: 'Status', acts: [
    { id: 'st:suggestie', label: 'Suggestie', hint: 'Een idee: zullen we dit doen?', icon: 'bulb', where: ['row'] },
    { id: 'st:uitzoeken', label: 'Uitzoeken', hint: 'Blad, toonsoort en wie wat speelt', icon: 'search', where: ['row'] },
    { id: 'st:oefenen', label: 'Oefenen', hint: 'De vorm staat, nu oefenen tot het zit', icon: 'repeat', where: ['row'] },
    { id: 'st:klaar', label: 'Klaar', hint: 'Kan op de setlijst', icon: 'check', where: ['row'] },
    { id: 'st:nietmeer', label: 'Niet meer', hint: 'We spelen het niet meer; blijft in Liedjes', icon: 'archive', where: ['row'] },
  ] },
  // Step 2 (Uitzoeken): the sheet, the sources, who plays what.
  { id: 'prepare', label: 'Voorbereiden', acts: [
    { id: 'edit', label: 'Bewerken', icon: 'pencil', where: ['row'] },
    { id: 'sources', label: 'Bronnen', hint: 'Opnames en links om naar te luisteren', icon: 'wave', where: ['row', 'page'] },
    { id: 'fill', label: 'Aanvullen', hint: 'Ontbrekende akkoorden of tekst laten voorstellen', icon: 'fill', where: ['row', 'page'] },
    { id: 'roles', label: 'Bezetting', hint: 'Wie speelt en zingt wat', icon: 'users', where: ['row'] },
    { id: 'kant', label: 'Kanttekening…', hint: 'Een notitie in de kantlijn naast een sectie of een paar regels', icon: 'pencil', where: ['page'] },
    { id: 'ink', label: 'Tekenen op het blad', icon: 'pencil', where: ['page'] },
    { id: 'lyrics', label: 'Tekst importeren', icon: 'upload', where: ['page'] },
  ] },
  // Step 3 (Oefenen): at home, and someone else's leerlijst.
  { id: 'practise', label: 'Oefenen', acts: [
    { id: 'along', label: 'Meespelen', hint: 'Met een opname of de metronoom', icon: 'metro', where: ['row'] },
    { id: 'practice', label: 'Op mijn werklijst', hint: 'Voor jezelf: hier moet je nog aan werken', icon: 'list', where: ['row', 'page'] },
    { id: 'learn', label: 'Op leerlijst van…', hint: 'Voor een nieuw lid of een invaller', icon: 'people', lid: true, where: ['row', 'page'] },
    { id: 'train', label: 'Grepen oefenen', hint: 'Akkoordwissels van dit liedje trainen', icon: 'chords', needs: 'chords', where: ['row', 'page'] },
    { id: 'tune', label: 'Stemmen', hint: 'Stemming van je instrument', icon: 'note', needs: 'tuning', where: ['row', 'page'] },
  ] },
  // Step 5 (Spelen): a setlist, the stage, paper.
  { id: 'play', label: 'Spelen', acts: [
    { id: 'stage', label: 'Op het podium', hint: 'Groot blad om van te spelen', icon: 'play', where: ['row'] },
    { id: 'setlist', label: 'Op setlijst…', icon: 'plus', where: ['row', 'page'] },
    { id: 'print', label: 'Afdrukken', icon: 'page', where: ['row', 'page'] },
    { id: 'played', label: 'Gespeeld', icon: 'calendar', where: ['page'] },
  ] },
  { id: 'together', label: 'Samen', acts: [
    { id: 'talk', label: 'Overleg', icon: 'chat', where: ['page'] },
    { id: 'merge', label: 'Samenvoegen met…', hint: 'Twee keer hetzelfde liedje in de lijst', icon: 'merge', where: ['page'] },
  ] },
  { id: 'versions', label: 'Versies', acts: [
    { id: 'versions', label: 'Versies en geschiedenis…', icon: 'layers', where: ['page'] },
  ] },
  { id: 'share', label: 'Delen', acts: [
    { id: 'link', label: 'Link kopiëren', icon: 'link', where: ['row', 'page'] },
    { id: 'copyto', label: 'Kopie naar…', icon: 'copy', where: ['page'] },
    { id: 'scat', label: 'Delen zonder tekst…', icon: 'link', where: ['page'] },
    { id: 'space', label: 'Bandversie met andere band delen…', icon: 'space', where: ['page'] },
    { id: 'toband', label: 'Naar de band', icon: 'people', where: ['page'] },
    { id: 'chordpro', label: 'ChordPro', icon: 'file', where: ['page'] },
  ] },
  { id: 'manage', label: 'Beheren', acts: [
    { id: 'merge', label: 'Samenvoegen met…', hint: 'Twee keer hetzelfde liedje in de lijst', icon: 'merge', where: ['row'] },
    { id: 'versions', label: 'Versies', icon: 'layers', where: ['row'] },
    { id: 'del', label: 'Liedje verwijderen', icon: 'x', danger: true, where: ['page'] },
  ] },
];

/** The step groups after Status. Spelen always comes first: Podium is the
 *  primary action on a song whatever its status (band leader, 19 Dec). The
 *  other two follow the loop from where the song is: a Suggestie or
 *  Uitzoeken song shows Voorbereiden before Oefenen, an Oefenen or Klaar
 *  song Oefenen before Voorbereiden. */
export function stepOrder(status = ''): GroupId[] {
  return status === 'oefenen' || status === 'klaar' ? ['play', 'practise', 'prepare'] : ['play', 'prepare', 'practise'];
}

/** What the member plays, from their roles in Ik → Profiel. known is false
 *  when there are no roles or one we cannot place (then nothing is folded). */
export interface Plays { known: boolean; chords: boolean; tuning: boolean }
/** An explicit part on this song overrides the profile. A drummer can
 * start a practice click even on a chart with no tempo marking. */
export function sheetTempo(bpm: number | undefined, parts: readonly string[], profile: readonly string[]): number {
  return bpm || ((parts.length ? parts : profile).some(role => roleKind(role) === 'drums') ? 100 : 0);
}

export function playsFrom(roles: readonly string[] = []): Plays {
  const kinds = roles.map(r => roleKind(r));
  const known = kinds.length > 0 && !kinds.includes('overig');
  return { known, chords: kinds.includes('gitaar'), tuning: kinds.some(k => k === 'gitaar' || k === 'bas') };
}
/** Folded under Meer for this member: grips without a chord instrument, the
 *  tuner without an instrument to tune. Never hidden, only one tap further. */
export function folded(a: Pick<SongAct, 'needs'>, p: Plays): boolean {
  if (!p.known || !a.needs) return false;
  return a.needs === 'chords' ? !p.chords : !p.tuning;
}

export interface Shown { id: GroupId; label: string; acts: SongAct[]; more: SongAct[] }
/** The groups for one place, member and song: status first, the steps
 *  (stepOrder), then Delen and Beheren. Per group the
 *  acts shown and the ones under Meer. has(id) says whether an action applies
 *  to this song now (no Grepen oefenen without chords); empty groups go. */
export function songGroups(where: Where, o: { lid: boolean; plays: Plays; status?: string; has?: (id: string) => boolean }): Shown[] {
  const order: GroupId[] = where === 'page' ? ['play', 'prepare', 'practise', 'together', 'versions', 'share', 'manage'] : ['status', ...stepOrder(o.status), 'share', 'manage'];
  const out: Shown[] = [];
  for (const id of order) {
    const g = SONG_GROUPS.find(x => x.id === id)!;
    const all = g.acts.filter(a => a.where.includes(where) && (!a.lid || o.lid) && (o.has?.(a.id) ?? true));
    const acts = all.filter(a => !folded(a, o.plays)), more = all.filter(a => folded(a, o.plays));
    if (acts.length || more.length) out.push({ id: g.id, label: g.label, acts, more });
  }
  return out;
}
