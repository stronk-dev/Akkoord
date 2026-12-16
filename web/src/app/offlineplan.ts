// Offline by default (DESIGN §9d): which band data a member's device keeps for
// what's next, and what it may drop again. Pure (no DOM, no fetch), so the
// selection and eviction rules are unit-tested (offlineplan.test.ts);
// offline.ts fetches, the service worker stores, this decides.
//
// What's next: the next NEXT gigs and the next NEXT rehearsals from today on
// (today included, cancelled ones left out). For each: its planner month, its
// setlist (the linked one, else the one setlist dated that day), the songs on
// it with their pinned and other live versions, and per song the member's own
// view (transpose/capo), their ink and the version list. A rehearsal also
// keeps its agenda. Everything is text; recordings and backing tracks never.

import { monthGrid } from './quorum.ts';

export const NEXT = 2;

export interface PEvent { id: number; day: string; kind: 'repetitie' | 'optreden'; state?: string; start?: string; setlist?: number }
export interface PSet { id: number; date?: string; items: { song?: number; version?: number; break?: boolean }[] }

/** One kept event, as remembered on the device (ids and days only: no names, no lyrics). */
export interface KeptEvent { id: number; day: string; kind: PEvent['kind']; set?: number }
export interface Keep { events: KeptEvent[]; sets: number[]; songs: number[]; months: string[] }

const order = (a: PEvent, b: PEvent) => a.day.localeCompare(b.day) || (a.start || '99:99').localeCompare(b.start || '99:99') || a.id - b.id;

/** The next n gigs and n rehearsals from today on, in time order. */
export function nextEvents(events: PEvent[], today: string, n = NEXT): PEvent[] {
  const ahead = events.filter(e => e.day >= today && e.state !== 'geschrapt').sort(order);
  const gigs = ahead.filter(e => e.kind === 'optreden').slice(0, n), reps = ahead.filter(e => e.kind === 'repetitie').slice(0, n);
  return [...gigs, ...reps].sort(order);
}

/** The setlist of an event: the linked one; without a link, the one setlist dated that day. */
export function setFor(ev: PEvent, sets: PSet[]): number | undefined {
  if (ev.setlist) return sets.some(s => s.id === ev.setlist) ? ev.setlist : undefined;
  const same = sets.filter(s => s.date === ev.day);
  return same.length === 1 ? same[0].id : undefined;
}

/** Song ids on a setlist: each song and a pinned version (a version is its own song row). */
export function songsOf(set: PSet): number[] {
  return [...new Set(set.items.flatMap(it => it.song ? (it.version ? [it.song, it.version] : [it.song]) : []))];
}

/** Everything the device should keep for what's next. */
export function selection(events: PEvent[], sets: PSet[], today: string, n = NEXT): Keep {
  const evs = nextEvents(events, today, n).map(e => ({ id: e.id, day: e.day, kind: e.kind, set: setFor(e, sets) }));
  const setIds = [...new Set(evs.flatMap(e => e.set ? [e.set] : []))];
  const songs = [...new Set(setIds.flatMap(id => songsOf(sets.find(s => s.id === id)!)))];
  const months = [...new Set([today.slice(0, 7), ...evs.map(e => e.day.slice(0, 7))])].sort();
  return { events: evs.map(e => e.set ? e : { id: e.id, day: e.day, kind: e.kind }), sets: setIds, songs, months };
}

/** The planner request for one month, exactly as the planner page makes it (its grid of whole weeks). */
export function plannerPath(month: string): string {
  const g = monthGrid(month);
  return `/api/planner?from=${g[0]}&to=${g[g.length - 1]}`;
}

/** The lists every kept page needs. */
export const BASE = ['/api/songs', '/api/setlists', '/api/sheets', '/api/members', '/api/myviews'];
/** Per song: the document, and (nice to have) the member's own view, ink and the version list. */
export const songPaths = (id: number) => [`/api/songs/${id}`, `/api/songs/${id}/myview`, `/api/songs/${id}/versions`, `/api/ink/${id}`];

/** All paths to keep. extra: song ids of other live versions found while fetching (their documents only). */
export function keepPaths(k: Keep, extra: number[] = []): Set<string> {
  const out = new Set(BASE);
  for (const m of k.months) out.add(plannerPath(m));
  for (const id of k.sets) out.add(`/api/setlists/${id}`);
  for (const e of k.events) if (e.kind === 'repetitie') out.add(`/api/agenda/${e.id}`);
  for (const id of k.songs) for (const p of songPaths(id)) out.add(p);
  for (const id of extra) out.add(`/api/songs/${id}`);
  return out;
}

/** Song library paths that "Ook alle liedjes offline" keeps regardless of what's next. */
const LIBRARY = /^\/api\/(?:songs(?:\/\d+(?:\/(?:myview|versions))?)?|setlists(?:\/\d+)?|sheets|members|myviews|ink\/\d+)$/;

/**
 * Cached paths to drop: whatever is not kept. With all songs on, the song
 * library stays and only past planner months and agendas go.
 */
export function evictions(cached: string[], keep: Set<string>, all: boolean): string[] {
  return cached.filter(p => !keep.has(p) && !(all && LIBRARY.test(p)));
}

/** What an item needs to open offline (the nice-to-haves left out). */
export function needsOfSet(id: number, set: PSet | undefined): string[] {
  return ['/api/songs', '/api/setlists', `/api/setlists/${id}`, ...(set ? songsOf(set).map(s => `/api/songs/${s}`) : [])];
}
export function needsOfEvent(e: KeptEvent, sets: PSet[]): string[] {
  return [plannerPath(e.day.slice(0, 7)), ...(e.set ? needsOfSet(e.set, sets.find(s => s.id === e.set)) : [])];
}

/** How many of the needed paths are missing, and how many of those are songs. */
export function missing(needs: string[], cached: Set<string>): { total: number; songs: number } {
  const gone = needs.filter(p => !cached.has(p));
  return { total: gone.length, songs: gone.filter(p => /^\/api\/songs\/\d+$/.test(p)).length };
}

/** A cache key (full URL) as a band-relative /api path with its query: /api/b/x/songs/3 → /api/songs/3. */
export function relPath(url: string): string {
  const u = new URL(url, 'http://x');
  return u.pathname.replace(/^\/api\/b\/[a-z0-9-]{1,64}\//, '/api/') + u.search;
}

/** Dutch reason for a partial result. */
export function reasonText(m: { total: number; songs: number }, why: '' | 'storage' | 'network'): string {
  if (why === 'storage') return 'Geen ruimte om te bewaren op dit apparaat';
  if (m.songs) return `${m.songs} liedje${m.songs === 1 ? '' : 's'} nog niet bewaard${why === 'network' ? ' (geen verbinding)' : ''}`;
  if (m.total) return why === 'network' ? 'Nog niet bewaard: geen verbinding' : 'Nog niet helemaal bewaard';
  return '';
}
