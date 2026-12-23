import { t as uiText, uiTable } from './i18n.ts';
// "Bestaat niet / niet meer / niet voor jou" (UX §4an): what the one page
// says for each kind of object, and which object an old link without a band
// names. Pure, so it is unit tested; gone.ts draws it.
//
// One wording for gone, never existed and not visible to you: the server
// answers 404 for all three (another band's object, a private recording), and
// the page must not tell them apart either, or it would reveal that a private
// object exists.

export type GoneKind = 'page' | 'song' | 'setlist' | 'event' | 'rehearsal' | 'session' | 'recording' | 'conv' | 'space';

interface Noun { the: string; it: string; list: string; back: string }
const NOUNS: Record<Exclude<GoneKind, 'page'>, Noun> = uiTable(() => ({
  song:      { the: uiText('chart.this'),     it: 'het', list: '/liedjes',    back: uiText('uiLanding.naarLiedjes') },
  setlist:   { the: uiText('setlist.this'),  it: 'hem', list: '/setlijsten', back: uiText('uiLanding.naarSetlijsten') },
  event:     { the: uiText('uiLanding.dezeAfspraak'),  it: 'hem', list: '/planner',    back: uiText('uiLanding.naarDeAgenda') },
  rehearsal: { the: uiText('uiLanding.dezeRepetitie'), it: 'hem', list: '/planner',    back: uiText('uiLanding.naarDeAgenda') },
  session:   { the: uiText('uiLanding.dezeAvond'),     it: 'hem', list: '/agenda/geweest', back: uiText('uiLanding.naarGeweest') },
  recording: { the: uiText('uiLanding.dezeOpname'),    it: 'hem', list: '/opnames',    back: uiText('uiBeheer.naarOpnames') },
  conv:      { the: uiText('uiLanding.ditGesprek'),    it: 'het', list: '/overleg',    back: uiText('uiLanding.naarOverleg') },
  space:     { the: uiText('uiLanding.dezeRuimte'),    it: 'hem', list: '/overleg',    back: uiText('uiLanding.naarOverleg') },
}));

export interface GoneCopy { title: string; line: string; back: string; backLabel: string }

/** The page's words: a title naming what was asked, why it cannot be shown, and the list it belongs to. */
export function goneCopy(kind: GoneKind): GoneCopy {
  if (kind === 'page') return {
    title: uiText('uiLanding.dezePaginaBestaatNiet'),
    line: uiText('uiLanding.opDitAdresStaatNiets'),
    back: '/vandaag', backLabel: uiText('context.today'),
  };
  const n = NOUNS[kind];
  return {
    title: `${n.the} ${uiText('uiLanding.kunJeNietOpenen')}`,
    line: goneLine(kind) + ` ${uiText('uiLanding.welkeVanDeDrieHet')}`,
    back: n.list, backLabel: n.back,
  };
}

/** The same reason in one sentence, for a toast where the page would take away the work in hand. */
export function goneLine(kind: Exclude<GoneKind, 'page'>): string {
  const n = NOUNS[kind];
  return `${n.the} ${uiText('uiLanding.bestaatNietMeerOfJe')} ${n.it} ${uiText('uiLanding.nietZien')}`;
}

/** Does this answer mean "gone or not for you"? Offline (0) and server errors are not. */
export const isGone = (status: number) => status === 404 || status === 403 || status === 410;

/** The kinds the server can map to one of your bands (GET /api/bands/resolve). */
export type ResolveKind = 'song' | 'setlist' | 'event' | 'recording' | 'batch' | 'conv' | 'space';

const BARE: [RegExp, ResolveKind][] = [
  [/^\/(?:liedjes|songs)\/(\d+)(?:\/|$)/, 'song'],
  [/^\/setlijsten\/(\d+)(?:\/|$)/, 'setlist'],
  [/^\/repetitie\/(\d+)(?:\/|$)/, 'event'],
  [/^\/afspraak\/(\d+)(?:\/|$)/, 'event'],
  [/^\/opnames\/liedje\/(\d+)(?:\/|$)/, 'song'],
  [/^\/opnames\/sessie\/(\d+)(?:\/|$)/, 'batch'],
  // A night's key ends in its planner event (store.NightKey); 0 is a session without one.
  [/^\/opnames\/(?:sessie|album)\/n\d{4}-\d{2}-\d{2}_[a-z]*_([1-9]\d*)(?:\/|$)/, 'event'],
  [/^\/opnames\/(\d+)(?:\/|$)/, 'recording'],
  [/^\/overleg\/ruimte\/(\d+)(?:\/|$)/, 'space'],
  [/^\/overleg\/(\d+)(?:\/|$)/, 'conv'],
];

/** The object an old link without /b/{band} names, so it opens in the band that has it. */
export function bareObject(path: string, search = ''): { kind: ResolveKind; id: number } | null {
  for (const [re, kind] of BARE) {
    const m = re.exec(path);
    if (m) return { kind, id: +m[1] };
  }
  const q = new URLSearchParams(search);
  const ev = /^\/planner(?:\/|$)/.test(path) && /^\d+$/.exec(q.get('event') ?? '');
  if (ev) return { kind: 'event', id: +ev[0] };
  const topic = /^\/overleg\/onderwerpen\/?$/.test(path) && /^\d+$/.exec(q.get('onderwerp') ?? '');
  if (topic) return { kind: 'conv', id: +topic[0] };
  return null;
}
