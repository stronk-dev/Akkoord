// The places of Hulp → Hoe werkt … (I20 F18, design §5.2): every explanation
// of Hoe werkt dit? (helppure.ts, help.{id}.* in the catalogues) with the
// name the app shows for its place, where Ga erheen goes, who may go there
// and the words Zoeken also finds it by (hulp.w.{id}: "pot" finds Band → Geld).
// Pure, for the tests; names are catalogue keys joined by " → ".
import { helpIds } from './helppure.ts';

export type Group = 'begin' | 'muziek' | 'band' | 'praten' | 'ik' | 'beheer';
/** Who may go there: everyone, a lid or invaller of the band, aanhang, a server admin. */
export type Who = 'all' | 'band' | 'aanhang' | 'admin';
/** name: catalogue keys joined by " → "; the words Zoeken finds it by are hulp.w.{id} (with the Dutch ones too). */
export interface HulpPlace { id: string; group: Group; name: string[]; href?: string; who: Who }

export const GROUPS: Group[] = ['begin', 'muziek', 'band', 'praten', 'ik', 'beheer'];

const B = 'rail.band', I = 'rail.ik', S = 'rail.scene', A = 'firstday.admin';
export const HULP_PLACES: HulpPlace[] = [
  { id: 'vandaag', group: 'begin', name: ['rail.vandaag'], href: '/vandaag', who: 'all' },
  { id: 'zoeken', group: 'begin', name: ['search.label'], who: 'all' },
  { id: 'bel', group: 'begin', name: ['shell.noticesLabel'], who: 'all' },
  { id: 'liedjes', group: 'muziek', name: ['rail.liedjes'], href: '/liedjes', who: 'band' },
  { id: 'liedje', group: 'muziek', name: ['learn.sheet'], href: '/liedjes', who: 'band' },
  { id: 'oefenen', group: 'muziek', name: ['rail.oefenen'], href: '/oefenen', who: 'band' },
  { id: 'grepen', group: 'muziek', name: ['rail.grepen'], href: '/grepen', who: 'band' },
  { id: 'setlijsten', group: 'muziek', name: ['rail.setlijsten'], href: '/setlijsten', who: 'band' },
  { id: 'podium', group: 'muziek', name: ['songs.stage'], href: '/setlijsten', who: 'band' },
  { id: 'samen', group: 'muziek', name: ['landing.bs7H'], href: '/setlijsten', who: 'band' },
  { id: 'opnames', group: 'muziek', name: ['rail.opnames'], href: '/opnames', who: 'band' },
  { id: 'opnamesAanhang', group: 'muziek', name: ['rail.opnames'], href: '/opnames', who: 'aanhang' },
  { id: 'agenda', group: 'band', name: ['rail.planner'], href: '/planner', who: 'band' },
  { id: 'afspraak', group: 'band', name: ['hulp.pRepetitie'], href: '/agenda', who: 'band' },
  { id: 'optreden', group: 'band', name: ['hulp.pOptreden'], href: '/agenda', who: 'band' },
  { id: 'bandOverzicht', group: 'band', name: [B], href: '/band', who: 'band' },
  { id: 'bandLeden', group: 'band', name: [B, 'bandtab.leden'], href: '/band/leden', who: 'band' },
  { id: 'bandPagina', group: 'band', name: [B, 'bandtab.bandpagina'], href: '/band/bandpagina', who: 'band' },
  { id: 'bandPot', group: 'band', name: [B, 'bandtab.pot'], href: '/band/geld', who: 'band' },
  { id: 'bandPodiumplan', group: 'band', name: [B, 'bandtab.podium'], href: '/band/podiumplan', who: 'band' },
  { id: 'bandSpullen', group: 'band', name: [B, 'bandtab.spullen'], href: '/band/spullen', who: 'band' },
  { id: 'bandStatistiek', group: 'band', name: [B, 'bandset.stats'], href: '/band/statistiek', who: 'band' },
  { id: 'bandInstellingen', group: 'band', name: [B, 'bandtab.instellingen'], href: '/band/instellingen', who: 'band' },
  { id: 'overleg', group: 'praten', name: ['rail.overleg'], href: '/overleg', who: 'all' },
  { id: 'sceneVoorJou', group: 'praten', name: [S, 'tour.bookForYou'], href: '/scene', who: 'all' },
  { id: 'sceneUitagenda', group: 'praten', name: [S, 'landing.ss1H'], href: '/scene/spelen', who: 'all' },
  { id: 'scenePrikbord', group: 'praten', name: [S, 'landing.ss2H'], href: '/scene/prikbord', who: 'all' },
  { id: 'scenePleinen', group: 'praten', name: [S, 'talk.pleinen'], href: '/scene/pleinen', who: 'all' },
  { id: 'sceneGids', group: 'praten', name: [S, 'venue.people'], href: '/scene/muzikanten', who: 'all' },
  { id: 'avond', group: 'praten', name: ['hulp.pAvond'], href: '/scene/spelen', who: 'all' },
  { id: 'ikOverzicht', group: 'ik', name: [I, 'ik.tabOverzicht'], href: '/ik', who: 'all' },
  { id: 'ikAgenda', group: 'ik', name: [I, 'agenda.mine'], href: '/ik/agenda', who: 'all' },
  { id: 'ikWbw', group: 'ik', name: [I, 'ik.tabMoney'], href: '/ik/geld', who: 'all' },
  { id: 'ikInvalwerk', group: 'ik', name: [I, 'dep.title'], href: '/ik/invalwerk', who: 'all' },
  { id: 'ikKaart', group: 'ik', name: [I, 'ik.tabCard'], href: '/ik/muzikantkaart', who: 'all' },
  { id: 'ikInstellingen', group: 'ik', name: [I, 'menu.settings'], href: '/ik/instellingen', who: 'all' },
  { id: 'beheerOverzicht', group: 'beheer', name: [A, 'ik.tabOverzicht'], href: '/beheer', who: 'admin' },
  { id: 'beheerBackup', group: 'beheer', name: [A, 'journeyAdmin.watch'], href: '/beheer?tab=bewaken', who: 'admin' },
  { id: 'beheerToelaten', group: 'beheer', name: [A, 'copy.admit'], href: '/beheer?tab=toelaten', who: 'admin' },
  { id: 'beheerModeratie', group: 'beheer', name: [A, 'journeyAdmin.moderate'], href: '/beheer?tab=moderatie', who: 'admin' },
];

/** Every explanation has its place on Hulp (the tests hold this against helpIds). */
export const missingPlaces = () => helpIds().filter(id => !HULP_PLACES.some(p => p.id === id));

/** The places this person may go to: tier in the open band (lid | invaller | aanhang | …), admin. */
export function placesFor(tier: string, admin: boolean): HulpPlace[] {
  const band = tier === 'lid' || tier === 'invaller';
  const may: Record<Who, boolean> = { all: true, band, aanhang: tier === 'aanhang', admin };
  return HULP_PLACES.filter(p => may[p.who]);
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ');
/** The search field of Hoe werkt …: every word in the name, the words or the explanation's text. */
export function matches(q: string, haystack: string): boolean {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const all = norm(haystack);
  return words.every(w => all.includes(w));
}
