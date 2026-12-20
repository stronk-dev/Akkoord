// Afronden: what is left to wrap a past night up. One definition, drawn in
// two places: the session page's list (sessionpage.ts, everything with what
// is done) and the Afronden box on Vandaag (sessies.ts, only what is open).
// The server decides what is open (store/nightindex.go Open): takes this
// member has not rated yet, Gespeeld, a recording still in progress, open
// agenda points and an open balance. Photos and videos never keep a night
// open: a gig invites them, a rehearsal only shows them when there are some.
// Pure, so it is unit-tested (wrapup.test.ts).

export type WrapTask = 'takes' | 'gespeeld' | 'opnames' | 'notities' | 'kosten' | 'media';
export interface WrapRow {
  kind?: string; played: number; photos: number; videos: number;
  costs: number; costs_open: boolean; open?: string[]; judge?: number; rated?: number;
}
/** part: the session section where it is done (?deel=…); optional items never count. */
export interface WrapItem { task: WrapTask; done: boolean; optional?: boolean; text: string; part?: string }

const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;

export function wrapItems(r: WrapRow): WrapItem[] {
  const open = new Set(r.open ?? []), items: WrapItem[] = [];
  if (r.judge) items.push({ task: 'takes', done: !open.has('takes'), text: `Takes beoordeeld · ${r.rated ?? 0} van ${r.judge}`, part: 'opnames' });
  items.push(open.has('gespeeld') ? { task: 'gespeeld', done: false, text: 'Gespeeld nog niet ingevuld', part: 'gespeeld' }
    : { task: 'gespeeld', done: true, text: r.played ? `Gespeeld · ${n(r.played, 'liedje', 'liedjes')}` : 'Gespeeld ingevuld' });
  if (open.has('opnames')) items.push({ task: 'opnames', done: false, text: 'Een opname is nog in bewerking', part: 'opnames' });
  if (open.has('notities')) items.push({ task: 'notities', done: false, text: 'Open agendapunten naar de volgende keer', part: 'notities' });
  items.push(!r.costs ? { task: 'kosten', done: true, text: 'Geen kosten ingevoerd' }
    : open.has('kosten') ? { task: 'kosten', done: false, text: 'Kosten · open saldo', part: 'kosten' }
    : { task: 'kosten', done: true, text: 'Kosten verrekend' });
  const media = r.photos + r.videos;
  if (media) items.push({ task: 'media', done: true, optional: true, text: `Foto’s en video’s · ${media}` });
  else if (r.kind === 'optreden') items.push({ task: 'media', done: false, optional: true, text: 'Foto’s of video’s van het optreden (hoeft niet)' });
  return items;
}

/** The items that keep a night open (what Vandaag lists). */
export const wrapOpen = (r: WrapRow) => wrapItems(r).filter(i => !i.done && !i.optional);
