import { t as uiText } from './i18n.ts';
// The device keeps each full membership's text library (DESIGN §9d).
// Selection, pruning and badges are independent of storage and networking.
import { addMonths, monthGrid } from './quorum.ts';

export interface Head { id: number; rev: number; parent?: number; old?: boolean; ink?: string; timing?: number; remarks?: string }
export interface PEvent { id: number; day: string; kind: 'repetitie' | 'optreden' | 'studio'; state?: string; start?: string; setlist?: number }
export interface PSet { id: number; date?: string; items: { song?: number; version?: number; break?: boolean }[] }

/** One kept event, as remembered on the device (ids and days only: no names, no lyrics). */
export interface KeptEvent { id: number; day: string; kind: PEvent['kind']; set?: number }
export interface Keep { events: KeptEvent[]; sets: number[]; songs: number[]; months: string[] }

const order = (a: PEvent, b: PEvent) => a.day.localeCompare(b.day) || (a.start || '99:99').localeCompare(b.start || '99:99') || a.id - b.id;

export function nextEvents(events: PEvent[], today: string): PEvent[] {
  return events.filter(e => e.day >= today && e.state !== 'geschrapt').sort(order);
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

// A past gig's setlist stays usable. Old arrangements stay only when pinned.
export function selection(events: PEvent[], sets: PSet[], today: string, heads: Head[] = []): Keep {
  const evs = nextEvents(events, today).map(e => ({ id: e.id, day: e.day, kind: e.kind, set: setFor(e, sets) }));
  const songs = new Set(heads.filter(h => !h.parent).map(h => h.id));
  const months = new Set([-1, 0, 1, 2].map(n => addMonths(today.slice(0,7), n)));
  for (const e of evs) months.add(e.day.slice(0,7)); // distant gigs need their draaiboek too
  return { events: evs, sets: sets.map(s => s.id), songs: [...songs], months: [...months].sort() };
}

export function keptVersions(heads: Head[], sets: PSet[]) {
  const pins = new Set(sets.flatMap(songsOf));
  return heads.filter(h => h.parent && (!h.old || pins.has(h.id))).map(h => h.id);
}

/** The planner request for one month, exactly as the planner page makes it (its grid of whole weeks). */
export function plannerPath(month: string): string {
  const g = monthGrid(month);
  return `/api/planner?from=${g[0]}&to=${g[g.length - 1]}`;
}

/** The lists every kept page needs, and the member's own keys sounds (W80: what I dial for the band's word, on stage too). */
export const BASE = ['/api/practice','/api/songroles', '/api/songs', '/api/songs?all=1', '/api/songs?archived=1', '/api/setlists', '/api/sheets', '/api/members', '/api/myviews', '/api/mysounds', '/api/readings'];
/** Per song: the document, and the member's own view, ink and the version list. */
export const songPaths = (id: number) => [`/api/songs/${id}`, `/api/songs/${id}/myview`, `/api/songs/${id}/versions`, `/api/ink/${id}`];
/** The member's own kanttekeningen of a song (E85): kept with it, refreshed with its ink stamp, not needed to open it. */
export const ownPath = (id: number) => `/api/margin/${id}`;
/** The open remarks drawn on a song (G25 B5), as the member may see them: kept with it, refreshed by their stamp, not needed to open it. */
export const remarkPath = (id: number) => `/api/songs/${id}/comments`;

/** A member's PDF reading view of a song (M29): the attachment it reads. */
export interface PdfRead { song: number; file: number; rev: number }
export const pdfPath = (r: PdfRead) => `/api/songs/${r.song}/files/${r.file}`;
/** The reading-view PDFs of the kept songs: kept like the songs themselves. */
export function keptPdfs(k: Keep, reads: PdfRead[]): PdfRead[] {
  const songs = new Set(k.songs);
  return reads.filter(r => songs.has(r.song));
}

/** All paths to keep. extra: song ids of other live versions found while fetching (their documents only).
 *  pdfs: the member's reading-view PDFs of kept songs (M29). */
export function keepPaths(k: Keep, extra: number[] = [], pdfs: PdfRead[] = []): Set<string> {
  const out = new Set(BASE);
  for (const m of k.months) out.add(plannerPath(m));
  for (const id of k.sets) { out.add(`/api/setlists/${id}`); out.add(`/api/songroles?set=${id}`) }
  for (const e of k.events) out.add(`/api/songroles?event=${e.id}`);
  for (const e of k.events) if (e.kind === 'repetitie' || e.kind === 'studio') out.add(`/api/agenda/${e.id}`);
  for (const id of k.songs) { for (const p of songPaths(id)) out.add(p); out.add(ownPath(id)); out.add(remarkPath(id)) }
  for (const id of extra) out.add(`/api/songs/${id}`);
  for (const id of [...k.songs,...extra]) out.add(`/api/songs/${id}/alignments`);
  for (const r of pdfs) out.add(pdfPath(r));
  return out;
}

export function evictions(cached: string[], keep: Set<string>): string[] {
  return cached.filter(p => !keep.has(p));
}

/** What an item needs to open offline (the nice-to-haves left out). */
export function needsOfSet(id: number, set: PSet | undefined, pdfs: PdfRead[] = []): string[] {
  const pdf = new Map(pdfs.map(r => [r.song, pdfPath(r)]));
  return ['/api/songs', '/api/setlists', `/api/setlists/${id}`, ...(set ? [...new Set(set.items.flatMap(it => it.song ? [...songPaths(it.song), ...(it.version ? [`/api/songs/${it.version}`] : []), ...(pdf.has(it.song) ? [pdf.get(it.song)!] : [])] : []))] : [])];
}
export function needsOfEvent(e: KeptEvent, sets: PSet[], pdfs: PdfRead[] = []): string[] {
  return [plannerPath(e.day.slice(0, 7)), ...(e.kind === 'repetitie' || e.kind === 'studio' ? [`/api/agenda/${e.id}`] : []), ...(e.set ? needsOfSet(e.set, sets.find(s => s.id === e.set), pdfs) : [])];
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
  if (why === 'storage') return uiText('uiIk.geenRuimteOmTeBewaren');
  if (m.songs) return `${m.songs} ${uiText('setlist.song')}${m.songs === 1 ? '' : 's'} ${uiText('uiIk.nogNietBewaard')}${why === 'network' ? ` ${uiText('uiLiedjes.geenVerbinding')}` : ''}`;
  if (m.total) return why === 'network' ? uiText('uiIk.nogNietBewaardGeenVerbinding') : uiText('uiIk.nogNietHelemaalBewaard');
  return '';
}
