// Which explanation of Hoe werkt dit? belongs to an address (F17, I20
// design §7.3), without the DOM: help.ts finds the slot on the page, this
// module names the words (help.{id}.*) and the tour chapter Laat het zien
// starts. Pure, for the tests.

export interface HelpPlace {
  /** Where the card goes on the page (help.ts SLOTS). */
  slot: string;
  /** help.{id}.* in the catalogues; also the key the server remembers (help_seen). */
  id: string;
  /** The chapter of the tour (I20 design §3); none: no Laat het zien. */
  chapter?: number;
}

type Row = [RegExp, string, string?, number?];
// Address → slot, and for a slot of one place its words and chapter.
const ROUTES: Row[] = [
  [/^\/vandaag\/?$/, 'vandaag', 'vandaag', 1],
  [/^\/liedjes\/?$/, 'liedjes', 'liedjes', 2],
  [/^\/liedjes\/\d+\/?$/, 'liedje', 'liedje', 3],
  [/^\/oefenen\/?$/, 'oefenen', 'oefenen', 4],
  [/^\/grepen\/?$/, 'grepen', 'grepen', 4],
  [/^\/setlijsten(\/\d+)?\/?$/, 'setlijsten', 'setlijsten', 6],
  [/^\/(agenda(\/geweest)?|planner(\/\d{4}-\d{2})?)\/?$/, 'agenda', 'agenda', 8],
  [/^\/afspraak\/\d+\/?$/, 'afspraak'],
  [/^\/opnames\/?$/, 'opnames'],
  [/^\/overleg(\/.*)?$/, 'overleg', 'overleg', 12],
  [/^\/band\/statistiek\/?$/, 'bandStatistiek', 'bandStatistiek'],
  [/^\/band(\/(leden|bandpagina|pot|geld|podium|podiumplan|spullen|instellingen))?\/?$/, 'band'],
  [/^\/ik(\/(agenda|wiebetaaldwat|geld|muzikantkaart|invalwerk|instellingen))?\/?$/, 'ik'],
  [/^\/scene\/\d+\/?$/, 'avond', 'avond', 18],
  [/^\/scene(\/(spelen|prikbord|pleinen|muzikanten|bands))?\/?$/, 'scene'],
  [/^\/beheer\/?$/, 'beheer'],
];
// Places that share a slot: the sub-address decides the words.
const SUB: Record<string, Record<string, [string, number?]>> = {
  band: { '': ['bandOverzicht', 11], leden: ['bandLeden', 11], bandpagina: ['bandPagina', 13], pot: ['bandPot', 10], geld: ['bandPot', 10], podium: ['bandPodiumplan', 9], podiumplan: ['bandPodiumplan', 9], spullen: ['bandSpullen', 9], instellingen: ['bandInstellingen'] },
  ik: { '': ['ikOverzicht', 14], agenda: ['ikAgenda', 8], wiebetaaldwat: ['ikWbw', 10], geld: ['ikWbw', 10], muzikantkaart: ['ikKaart', 20], invalwerk: ['ikInvalwerk', 15], instellingen: ['ikInstellingen', 14] },
  scene: { '': ['sceneVoorJou', 20], spelen: ['sceneUitagenda', 18], prikbord: ['scenePrikbord', 20], pleinen: ['scenePleinen'], muzikanten: ['sceneGids', 20], bands: ['sceneGids', 20] },
  beheer: { overzicht: ['beheerOverzicht', 21], bewaken: ['beheerBackup', 21], toelaten: ['beheerToelaten', 21], moderatie: ['beheerModeratie', 21] },
};
/** Explanations shown inside another place's card, or inline (Zoeken, the bell). */
export const INLINE: Record<string, number | undefined> = { podium: 6, samen: 6, zoeken: 14, bel: 12 };

/** Every id this module can name: the catalogues have help.{id}.w, .wn, .z1… and .d for each. */
export function helpIds(): string[] {
  const ids = new Set<string>(Object.keys(INLINE));
  for (const [, , id] of ROUTES) if (id) ids.add(id);
  for (const t of Object.values(SUB)) for (const [id] of Object.values(t)) ids.add(id);
  for (const id of ['afspraak', 'optreden', 'opnames', 'opnamesAanhang']) ids.add(id);
  return [...ids];
}

/**
 * The place of an address. kind: the appointment's kind on /afspraak (the
 * page writes it as data-kind); tier: the person's tier in the open band.
 */
export function placeOf(path: string, search = '', kind = '', tier = 'lid'): HelpPlace | null {
  const row = ROUTES.find(([re]) => re.test(path));
  if (!row) return null;
  const [, slot, id, chapter] = row;
  if (id) return slot === 'agenda' && tier === 'aanhang' ? null : { slot, id, chapter }; // aanhang reads the gigs: the words about planning are not theirs
  if (slot === 'afspraak') return kind === 'repetitie' ? { slot, id: 'afspraak', chapter: 8 } : kind === 'optreden' ? { slot, id: 'optreden', chapter: 9 } : null;
  if (slot === 'opnames') return tier === 'aanhang' ? { slot, id: 'opnamesAanhang', chapter: 17 } : { slot, id: 'opnames', chapter: 7 };
  let key = path.split('/')[2] ?? '';
  if (slot === 'beheer') {
    const s = new URLSearchParams(search), view = s.get('view') || '';
    key = s.get('tab') || 'overzicht';
    if (key === 'bewaken' && view && view !== 'status') return null; // the back-up lives on Status en back-ups
  }
  const sub = SUB[slot]?.[key];
  return sub ? { slot, id: sub[0], chapter: sub[1] } : null;
}

/** The tour chapter of an explanation (Laat het zien on Hulp, F18); undefined: none. */
export function chapterOfHelp(id: string): number | undefined {
  if (id in INLINE) return INLINE[id];
  for (const [, , rid, ch] of ROUTES) if (rid === id) return ch;
  for (const t of Object.values(SUB)) for (const [sid, ch] of Object.values(t)) if (sid === id) return ch;
  return ({ afspraak: 8, optreden: 9, opnames: 7, opnamesAanhang: 17 } as Record<string, number>)[id];
}
