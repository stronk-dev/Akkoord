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
const NOUNS: Record<Exclude<GoneKind, 'page'>, Noun> = {
  song:      { the: 'Dit liedje',     it: 'het', list: '/liedjes',    back: 'Naar Liedjes' },
  setlist:   { the: 'Deze setlijst',  it: 'hem', list: '/setlijsten', back: 'Naar Setlijsten' },
  event:     { the: 'Deze afspraak',  it: 'hem', list: '/planner',    back: 'Naar de planner' },
  rehearsal: { the: 'Deze repetitie', it: 'hem', list: '/planner',    back: 'Naar de planner' },
  session:   { the: 'Deze avond',     it: 'hem', list: '/agenda/geweest', back: 'Naar Geweest' },
  recording: { the: 'Deze opname',    it: 'hem', list: '/opnames',    back: 'Naar Opnames' },
  conv:      { the: 'Dit gesprek',    it: 'het', list: '/overleg',    back: 'Naar Overleg' },
  space:     { the: 'Deze ruimte',    it: 'hem', list: '/overleg',    back: 'Naar Overleg' },
};

export interface GoneCopy { title: string; line: string; back: string; backLabel: string }

/** The page's words: a title naming what was asked, why it cannot be shown, and the list it belongs to. */
export function goneCopy(kind: GoneKind): GoneCopy {
  if (kind === 'page') return {
    title: 'Deze pagina bestaat niet',
    line: 'Op dit adres staat niets in Akkoord. De link is misschien niet goed overgenomen, of hij is oud.',
    back: '/vandaag', backLabel: 'Naar Vandaag',
  };
  const n = NOUNS[kind];
  return {
    title: `${n.the} kun je niet openen`,
    line: goneLine(kind) + ' Welke van de drie het is, laat Akkoord niet zien: zo verraadt een link nooit wat een ander privé houdt.',
    back: n.list, backLabel: n.back,
  };
}

/** The same reason in one sentence, for a toast where the page would take away the work in hand. */
export function goneLine(kind: Exclude<GoneKind, 'page'>): string {
  const n = NOUNS[kind];
  return `${n.the} bestaat niet (meer), of je kunt ${n.it} niet zien.`;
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
