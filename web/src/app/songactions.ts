import { t as uiText, uiTable } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// What you can do with a song, grouped by the band's loop (docs/UX.md, "The
// band's way of working", and §4ah): the status is the loop position and
// comes first, then Spelen (Podium stays the primary action), then
// Voorbereiden and Oefenen in loop order, then Delen and Beheren. One model for the Liedjes row menu (⋯, right click, long
// press) and the song page's Liedacties menu, so both say the same thing in
// the same order. Pure: songs.ts gives each item its action, the tests in
// songactions.test.ts pin the groups, the order and the role rule.

import { t } from './i18n.ts';
import { roleKind } from './stagefill.ts';

export type GroupId = 'study' | 'status' | 'prepare' | 'practise' | 'play' | 'together' | 'versions' | 'share' | 'manage';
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
export const SONG_GROUPS: SongGroup[] = uiTable(() => ([
  { id: 'status', label: uiText('firstday.status'), acts: [
    { id: 'st:suggestie', label: uiText('songs.stSuggestie'), hint: uiText('uiLiedjes.eenIdeeZullenWeDit'), icon: 'bulb', where: ['row'] },
    { id: 'st:uitzoeken', label: uiText('songs.stUitzoeken'), hint: uiText('uiLiedjes.bladToonsoortEnWieWat'), icon: 'search', where: ['row'] },
    { id: 'st:oefenen', get label(){return musicText('songs.stOefenen')}, hint: uiText('uiLiedjes.deVormStaatNuOefenen'), icon: 'repeat', where: ['row'] },
    { id: 'st:klaar', label: uiText('songs.stKlaar'), hint: uiText('uiLiedjes.kanOpDeSetlijst'), icon: 'check', where: ['row'] },
    { id: 'st:nietmeer', label: uiText('songs.stNietmeer'), hint: uiText('uiLiedjes.weSpelenHetNietMeer'), icon: 'archive', where: ['row'] },
  ] },
  // Step 2 (Uitzoeken): the sheet, the sources, who plays what.
  { id: 'prepare', label: uiText('setlist.prepare'), acts: [
    { id: 'edit', label: uiText('firstchannel.edit'), icon: 'pencil', where: ['row'] },
    { id: 'sources', label: uiText('songs.sources'), hint: uiText('uiLiedjes.opnamesEnLinksOmNaar'), icon: 'wave', where: ['row', 'page'] },
    { id: 'fill', label: uiText('cover.fill'), hint: uiText('uiLiedjes.ontbrekendeAkkoordenOfTekstLaten'), icon: 'fill', where: ['row'] },
    { id: 'roles', label: uiText('firstday.standing'), hint: uiText('uiLiedjes.wieSpeeltEnZingtWat'), icon: 'users', where: ['row'] },
    // No Tekenen here: it is a button with its word in the song's action row (S72, one owner).
    { id: 'mynotes', label: uiText('ownNotes.myNotes'), hint: uiText('ownNotes.onlyYouSee'), icon: 'lock', where: ['page'] },
    { id: 'lyrics', label: uiText('copy.import'), icon: 'upload', where: ['page'] },
  ] },
  // Step 3 (Oefenen): at home, and someone else's leerlijst.
  { id: 'practise', label: uiText('rail.oefenen'), acts: [
    { id: 'along', label: uiText('uiOpnames.meespelen'), hint: uiText('uiLiedjes.metEenOpnameOfDe'), icon: 'metro', where: ['row'] },
    { id: 'practice', label: uiText('songs.workLabel'), hint: uiText('uiLiedjes.voorJezelfHierMoetJe'), icon: 'list', where: ['row', 'page'] },
    { id: 'learn', label: uiText('context.assign'), hint: uiText('uiLiedjes.voorEenNieuwLidOf'), icon: 'people', lid: true, where: ['row', 'page'] },
    { id: 'train', label: uiText('uiLiedjes.grepenOefenen'), hint: uiText('uiLiedjes.akkoordwisselsVanDitLiedjeTrainen'), icon: 'chords', needs: 'chords', where: ['row', 'page'] },
    { id: 'tune', get label(){return musicText('set.tune')}, hint: uiText('uiLiedjes.stemmingVanJeInstrument'), icon: 'note', needs: 'tuning', where: ['row', 'page'] },
  ] },
  // Step 5 (Spelen): a setlist, the stage, paper.
  { id: 'play', label: uiText('uiOpnames.spelen'), acts: [
    { id: 'stage', label: uiText('landing.fH'), hint: uiText('uiLiedjes.grootBladOmVanTe'), icon: 'play', where: ['row'] },
    { id: 'setlist', label: uiText('uiLiedjes.opSetlijst'), icon: 'plus', where: ['row', 'page'] },
    // Achter de hand (M44, A2 BC-9): the band's reserve list as a mark on the song, a toggle.
    { id: 'reserve', label: uiText('reserve.title'), icon: 'list', where: ['row', 'page'] },
    { id: 'print', label: uiText('songs.print'), icon: 'page', where: ['row', 'page'] },
    { id: 'played', label: uiText('setlist.played'), icon: 'calendar', where: ['page'] },
  ] },
  { id: 'together', label: uiText('setlist.together'), acts: [
    { id: 'talk', label: uiText('rail.overleg'), icon: 'chat', where: ['page'] },
  ] },
  { id: 'versions', label: uiText('uiLiedjes.versies'), acts: [
    { id: 'versions', label: uiText('copy.versions'), icon: 'layers', where: ['page'] },
  ] },
  { id: 'share', label: uiText('setlist.share'), acts: [
    { id: 'link', get label() { return t('terms.song') }, icon: 'link', where: ['row', 'page'] },
    // No Iets uitbrengen here: a release starts from a take, in Opnames, on Band and on Scene (leader, 23 Dec 2026).
    // One way to another band (S53): a copy for a band of yours, or showing the band's version
    // in a shared space, behind one entry. A song only on this device has Naar de band instead.
    { id: 'otherband', label: uiText('uiLiedjes.naarEenAndereBand'), hint: uiText('uiLiedjes.naarEenAndereBandHint'), icon: 'copy', where: ['row', 'page'] },
    { id: 'toband', label: uiText('invite.toBand'), icon: 'people', where: ['page'] },
    { id: 'scat', label: uiText('uiLiedjes.delenZonderTekst'), icon: 'link', where: ['page'] },
    { id: 'chordpro', label: 'ChordPro', icon: 'file', where: ['page'] },
  ] },
  { id: 'manage', label: uiText('firstday.manage'), acts: [
    { id: 'tags', label: uiText('songtags.menu'), hint: uiText('songtags.menuHint'), icon: 'tag', where: ['row', 'page'] },
    { id: 'merge', label: uiText('uiLiedjes.samenvoegenMet'), hint: uiText('uiLiedjes.tweeKeerHetzelfdeLiedjeIn'), icon: 'merge', where: ['row', 'page'] },
    { id: 'versions', label: uiText('uiLiedjes.versies'), icon: 'layers', where: ['row'] },
    { id: 'del', label: uiText('uiLiedjes.liedjeVerwijderen'), icon: 'x', danger: true, where: ['page'] },
  ] },
]));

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
/** Actions that change the band (S38): a read-only band's song offers none of
 *  them. Sources and versions stay: they open panels that also read. */
export const BAND_WRITE_ACTS: ReadonlySet<string> = new Set(['st:suggestie', 'st:uitzoeken', 'st:oefenen', 'st:klaar', 'st:nietmeer',
  'edit', 'fill', 'mynotes', 'lyrics', 'practice', 'learn', 'setlist', 'reserve', 'merge', 'otherband', 'scat', 'toband', 'tags', 'del']);
export function songGroups(where: Where, o: { lid: boolean; plays: Plays; status?: string; has?: (id: string) => boolean; readonly?: boolean }): Shown[] {
  const order: GroupId[] = where === 'page' ? ['play', 'prepare', 'practise', 'together', 'versions', 'share', 'manage'] : ['status', ...stepOrder(o.status), 'share', 'manage'];
  const out: Shown[] = [];
  for (const id of order) {
    const g = SONG_GROUPS.find(x => x.id === id)!;
    const all = g.acts.filter(a => a.where.includes(where) && (!a.lid || o.lid) && !(o.readonly && BAND_WRITE_ACTS.has(a.id)) && (o.has?.(a.id) ?? true));
    const acts = all.filter(a => !folded(a, o.plays)), more = all.filter(a => folded(a, o.plays));
    if (acts.length || more.length) out.push({ id: g.id, label: g.label, acts, more });
  }
  return out;
}

/** The song's study verbs, in the order of the row under the head (W30): Bronnen, Op mijn
 *  werklijst, Oefen grepen, Op leerlijst van… */
export const STUDY_ACTS: readonly string[] = ['sources', 'practice', 'train', 'learn'];
/** On a phone the study row is hidden and its verbs live in ⋯ (leader 24 Dec, integ-92): they head
 *  the sheet without a heading, as on the page, one glance away instead of under the fold in
 *  Voorbereiden and Oefenen (no new word: Instuderen is a status, Oefenen a group). Only verbs
 *  the sheet already offers move; one folded under Meer (Oefen grepen without a chord instrument)
 *  stays there. Groups left empty go. */
export function studyFirst(groups: Shown[]): Shown[] {
  const study = groups.flatMap(g => g.acts.filter(a => STUDY_ACTS.includes(a.id)))
    .sort((a, b) => STUDY_ACTS.indexOf(a.id) - STUDY_ACTS.indexOf(b.id));
  if (!study.length) return groups;
  const rest = groups.map(g => ({ ...g, acts: g.acts.filter(a => !STUDY_ACTS.includes(a.id)) })).filter(g => g.acts.length || g.more.length);
  return [{ id: 'study', label: '', acts: study, more: [] }, ...rest];
}
