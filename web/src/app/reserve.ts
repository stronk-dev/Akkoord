// Achter de hand (W74, I15; DESIGN §4 "Achter de hand"): the band's one
// reserve list, shown under every set. The band list is band data (who put a
// song there and when, no silent vote); a set adjusts it for its own evening
// (add a song for tonight, leave a band song out tonight), saved with the set
// as a revision. Pure: the evening's list, the edits of a set's adjustment and
// Akkoord's suggestions. Akkoord suggests, and never moves a song by itself.
// No DOM, no i18n.

/** A song on the band's list: who put it there ("" when they left) and when (unix ms). */
export interface ReserveMark { song: number; by?: string; at: number }
/** One set's own changes for its evening: songs added for tonight, band songs left out tonight. */
export interface SetReserve { add?: number[]; skip?: number[] }
/** What the list needs to know of a band song. */
export interface ReserveSong { id: number; title: string; status?: string; archived_at?: number }
/** One line of the evening's list. only: added for this evening, not on the band's list. */
export interface ReserveRow { song: number; only: boolean; by?: string; at?: number }

const live = (s?: ReserveSong) => !!s && s.status !== 'nietmeer' && !s.archived_at;

/**
 * The evening's list under a set: the band's list and this set's adds, minus
 * the songs left out tonight and the songs already on the set (a song on the
 * set is a set song that night). Songs that are gone, archived or on Niet meer
 * are left out. Sorted by title, so a request is found at a glance.
 */
export function evening(band: ReserveMark[], set: { items: { song?: number }[]; reserve?: SetReserve }, song: (id: number) => ReserveSong | undefined, collator: (a: string, b: string) => number = (a, b) => a.localeCompare(b)): ReserveRow[] {
  const onSet = new Set(set.items.flatMap(it => it.song ? [it.song] : []));
  const skip = new Set(set.reserve?.skip ?? []);
  const out = new Map<number, ReserveRow>();
  for (const m of band) if (!skip.has(m.song) && !onSet.has(m.song) && live(song(m.song))) out.set(m.song, { song: m.song, only: false, by: m.by, at: m.at });
  for (const id of set.reserve?.add ?? []) if (!out.has(id) && !onSet.has(id) && live(song(id))) out.set(id, { song: id, only: true });
  return [...out.values()].sort((a, b) => collator(song(a.song)!.title, song(b.song)!.title) || a.song - b.song);
}

/** Band songs left out of this evening (shown with a way back), in the band list's order. */
export function leftOut(band: ReserveMark[], set: { reserve?: SetReserve }, song: (id: number) => ReserveSong | undefined): number[] {
  const skip = new Set(set.reserve?.skip ?? []);
  return band.filter(m => skip.has(m.song) && live(song(m.song))).map(m => m.song);
}

const tidy = (r: SetReserve): SetReserve => {
  const add = [...new Set(r.add ?? [])], skip = [...new Set(r.skip ?? [])].filter(id => !add.includes(id));
  return { ...(add.length ? { add } : {}), ...(skip.length ? { skip } : {}) };
};

/** Niet vanavond: a song added for tonight goes; a band song is left out tonight. The band's list is unchanged. */
export function notTonight(r: SetReserve | undefined, id: number): SetReserve {
  const add = r?.add ?? [];
  if (add.includes(id)) return tidy({ add: add.filter(x => x !== id), skip: r?.skip });
  return tidy({ add, skip: [...(r?.skip ?? []), id] });
}

/** Terug: a band song left out tonight is back under the set. */
export function backTonight(r: SetReserve | undefined, id: number): SetReserve {
  return tidy({ add: r?.add, skip: (r?.skip ?? []).filter(x => x !== id) });
}

/** Alleen vanavond: a song is under this set's evening only (also when it was left out tonight). */
export function addTonight(r: SetReserve | undefined, id: number, onBand: boolean): SetReserve {
  const back = backTonight(r, id);
  return onBand ? back : tidy({ add: [...(back.add ?? []), id], skip: back.skip });
}

const MONTH_MS = 30.44 * 864e5;
/**
 * Akkoord's suggestion for the band's list (it never adds one itself): Klaar
 * songs that are not on the set or the list and were not played for `months`
 * (or never), the longest ago first, at most n. last: song -> last day played.
 */
export function suggest<S extends ReserveSong>(songs: S[], onList: Set<number>, onSet: Set<number>, last: Map<number, string>, today: string, months = 3, n = 3): (S & { last: string | null })[] {
  const now = Date.parse(today + 'T12:00:00Z');
  return songs
    .filter(s => s.status === 'klaar' && !s.archived_at && !onList.has(s.id) && !onSet.has(s.id))
    .map(s => ({ ...s, last: last.get(s.id) ?? null }))
    .filter(s => !s.last || now - Date.parse(s.last + 'T12:00:00Z') >= months * MONTH_MS)
    .sort((a, b) => (a.last ?? '').localeCompare(b.last ?? '') || a.title.localeCompare(b.title) || a.id - b.id)
    .slice(0, n);
}

/** An invaller on tonight's line-up with the songs of their werklijst (GET /api/setlists/{id}/reserve-subs). */
export interface SubList { name: string; songs: number[] }
/**
 * On a sub night (M44, A2 BC-9; I15 risk 5): per reserve song, the invallers
 * who do not have it on their werklijst. A song every invaller prepared, or a
 * night without one, has no entry: nothing is marked by guess.
 */
export function unprepared(songs: number[], subs: SubList[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const id of songs) {
    const who = subs.filter(s => !s.songs.includes(id)).map(s => s.name);
    if (who.length) out.set(id, who);
  }
  return out;
}
