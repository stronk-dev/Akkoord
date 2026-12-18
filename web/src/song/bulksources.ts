// Bulk aanvullen (docs/UX.md, Bronnen): fill the source slots of many songs
// in one run that a member starts. Pure logic only: which songs to look up,
// the serial run (one request at a time, paced per music service, stoppable)
// and the one text change per song. A song's own ids are asked first (a match
// through them is zeker); a missing service is then searched once by artist
// and title, and only an exact artist and title match is offered, as
// waarschijnlijk. YouTube is never searched in bulk. Songs marked
// "Bronnen: geen" are skipped. Nothing is saved without the member's review.
import { type Song } from './parse.ts';
import { deezerURL, isrcOf, match, mbidOf, noLookup, trackURL, type Hit } from './discovery.ts';
import { applySource, cascadeIDs, slotsOf, sourceLabel, suggestionsOf, type Change, type Suggestion } from './slots.ts';

/** The services a bulk run may search, in the order it asks them. */
export type BulkService = 'musicbrainz' | 'deezer' | 'spotify';
export const BULK_SERVICES: BulkService[] = ['musicbrainz', 'deezer', 'spotify'];
/** The columns of the review: YouTube is shown, never searched in bulk. */
export const BULK_COLUMNS = ['youtube', 'spotify', 'deezer', 'musicbrainz'] as const;
export type BulkColumn = typeof BULK_COLUMNS[number];

/** Why a song is not looked up: its own "Bronnen: geen", no title, or nothing missing. */
export type Skip = 'geen' | 'titel' | 'compleet' | '';
export function skipOf(song: Song, services: BulkService[]): Skip {
  if (noLookup(song)) return 'geen';
  if (!song.title.trim()) return 'titel';
  return openSlots(song, services).length ? '' : 'compleet';
}
/** The services among these whose slot this song has not linked. */
export function openSlots(song: Song, services: BulkService[]): BulkService[] {
  const v = slotsOf(song);
  return services.filter(s => v.find(x => x.id === s)?.state !== 'linked');
}
/** The repertoire filter "Zonder bronnen": no service linked at all, and lookups allowed. */
export function withoutSources(song: Song) {
  return !noLookup(song) && slotsOf(song).every(v => !BULK_COLUMNS.includes(v.id as BulkColumn) || v.state !== 'linked');
}

const valueOf = (slot: BulkService, h: Hit) =>
  slot === 'spotify' ? trackURL(h.spotify || '') : slot === 'deezer' ? deezerURL(h.deezer || 0) : mbidOf(h.mbid);
/**
 * The suggestion a one-service title search gives a song: the first result
 * with the same artist and title. Its ISRC equal to one the song already
 * has, or to a zeker suggestion's, makes it zeker; otherwise waarschijnlijk.
 * A song without an artist gets nothing from a title search.
 */
export function titleSuggestion(slot: BulkService, results: Hit[], song: Song, knownISRC = ''): Suggestion | null {
  if (!song.artist.trim()) return null;
  for (const h of results) {
    const value = valueOf(slot, h);
    if (!value || !match(h.title, song.title) || !match(h.artist, song.artist)) continue;
    const isrc = isrcOf(h.isrc) || undefined, sure = !!knownISRC && isrc === knownISRC;
    return { slot, value, isrc, match: sure ? 'zeker' : 'waarschijnlijk', via: sure ? 'isrc' : 'zoeken', hit: h };
  }
  return null;
}

export interface Answer { ok: boolean; status: number; results: Hit[]; warnings?: string[] }
export type Ask = (q: object) => Promise<Answer>;
export interface Pacing {
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** Stops the run before its next request. */
  stopped: () => boolean;
  /** "Deezer" etc. while a request runs; '' between songs. */
  progress?: (service: string) => void;
}
/**
 * The least time between two requests that reach the same music service.
 * MusicBrainz asks for one per second; an id lookup can reach it too.
 */
export const GAP: Record<string, number> = { musicbrainz: 1100, ids: 1100, deezer: 300, spotify: 300 };
/** A busy or rate-limited answer (429) waits this long, at most this often. */
export const RETRY_MS = 3500, RETRIES = 4;

/** One request at a time; each service waits its gap; 429 waits and tries again. */
export function pacer(ask: Ask, p: Pacing) {
  const last: Record<string, number> = {};
  return async (service: string, q: object): Promise<Answer | null> => {
    // An id lookup asks MusicBrainz too: both share its clock.
    const host = service === 'ids' ? 'musicbrainz' : service;
    for (let i = 0; i <= RETRIES; i++) {
      if (p.stopped()) return null;
      const wait = (last[host] ?? -Infinity) + (GAP[service] ?? 0) - p.now();
      if (wait > 0) await p.sleep(wait);
      if (p.stopped()) return null;
      p.progress?.(service);
      last[host] = p.now();
      const r = await ask(q);
      if (r.status !== 429) return r;
      await p.sleep(RETRY_MS);
    }
    return { ok: false, status: 429, results: [], warnings: ['Te veel zoekvragen tegelijk; probeer het later nog eens.'] };
  };
}

export interface Found { suggestions: Suggestion[]; warnings: string[]; searched: BulkService[]; stopped: boolean }
/**
 * Look one song up: its own ids first, then one title search per enabled
 * service it still misses. Only the bulk services' slots are kept.
 */
export async function lookUp(song: Song, services: BulkService[], ask: (service: string, q: object) => Promise<Answer | null>): Promise<Found> {
  const out: Found = { suggestions: [], warnings: [], searched: [], stopped: false };
  const open = openSlots(song, services);
  const keep = (s: Suggestion) => (open as string[]).includes(s.slot) && !out.suggestions.some(o => o.slot === s.slot);
  const ids = cascadeIDs(song);
  if (ids) {
    const r = await ask('ids', { ids });
    if (!r) { out.stopped = true; return out }
    for (const s of suggestionsOf(r.ok ? r.results : [])) if (keep(s)) out.suggestions.push(s);
    out.warnings.push(...(r.ok ? r.warnings || [] : ['Opzoeken op code lukte niet.']));
  }
  for (const service of open) {
    if (out.suggestions.some(s => s.slot === service)) continue;
    if (!song.artist.trim()) continue;
    const r = await ask(service, { service, artist: song.artist, title: song.title });
    if (!r) { out.stopped = true; return out }
    out.searched.push(service);
    out.warnings.push(...(r.ok ? r.warnings || [] : [NAME[service] + ' gaf geen antwoord.']));
    const known = isrcOf(song.meta.isrc) || out.suggestions.find(s => s.match === 'zeker' && s.isrc)?.isrc || '';
    const s = r.ok ? titleSuggestion(service, r.results, song, known) : null;
    if (s && keep(s)) out.suggestions.push(s);
  }
  return out;
}
const NAME: Record<BulkService, string> = { musicbrainz: 'MusicBrainz', deezer: 'Deezer', spotify: 'Spotify' };

/** The text changes for the suggestions a member took for one song. */
export function changesOf(taken: Suggestion[], song: Song): Change[] {
  const out: Change[] = [];
  let isrc = isrcOf(song.meta.isrc);
  for (const s of taken) {
    if (s.slot === 'musicbrainz') { out.push({ slot: 'musicbrainz', mbid: s.value, isrc: isrc ? undefined : s.isrc }); isrc ||= s.isrc || '' }
    else if (s.slot === 'spotify' || s.slot === 'deezer') out.push({ slot: s.slot, url: s.value });
  }
  const fromTrack = !isrc && taken.find(s => s.slot !== 'musicbrainz' && s.isrc)?.isrc;
  if (fromTrack) out.push({ slot: 'musicbrainz', isrc: fromTrack });
  return out;
}
/** The new text and its revision label; null when nothing changes. */
export function bulkEdit(body: string, song: Song, taken: Suggestion[]): { body: string; label: string } | null {
  // Column order, so every song reads the same: Spotify, Deezer, MusicBrainz.
  taken = [...taken].sort((a, b) => BULK_COLUMNS.indexOf(a.slot as BulkColumn) - BULK_COLUMNS.indexOf(b.slot as BulkColumn));
  const next = changesOf(taken, song).reduce(applySource, body);
  if (next === body) return null;
  const vias = new Set(taken.map(s => s.via));
  return { body: next, label: sourceLabel(taken.map(s => s.slot), 'gekoppeld', vias.size === 1 ? [...vias][0] : undefined) };
}

/** A rough duration in seconds for a run: one request per open service, plus an id lookup. */
export function estimate(songs: Song[], services: BulkService[]) {
  let s = 0;
  for (const song of songs) {
    if (skipOf(song, services)) continue;
    const n = openSlots(song, services).length + (cascadeIDs(song) ? 1 : 0);
    s += n * 1.2;
  }
  return Math.ceil(s);
}
export function estimateText(seconds: number) {
  return seconds < 60 ? 'minder dan een minuut' : 'ca. ' + Math.round(seconds / 60) + ' min';
}
