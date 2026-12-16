// A song's tracks (Sporen, docs/TRACKS.md): the original, an instrumental, a
// karaoke track, home takes and stems, uploaded through the recordings
// pipeline and linked to the song. Server side (kind, song, stem_group,
// GET /api/songs/{id}/tracks) is agent L's; this reads that contract and is
// lenient about its exact shape (a list, {tracks: [...]}, or lists per kind).
// Tracks of other artists stay inside the band, like lyrics: the server only
// lists what the viewer may hear.

import { api, app } from './core.ts';

export type TrackKind = 'home' | 'original' | 'backing' | 'karaoke' | 'stem';
export interface Track {
  id: number; name: string; kind: TrackKind; song: number | null;
  stem_group: string | null; stem_label: string | null; own_work: boolean;
  day?: string; duration?: number;
}
export const KIND_NAME: Record<TrackKind, string> = { original: 'Origineel', backing: 'Instrumentaal', karaoke: 'Karaoke', home: 'Thuisopname', stem: 'Stem' };
const KINDS = Object.keys(KIND_NAME) as TrackKind[];

/** One track from the server's row (song may be an id or {id}). Null for session recordings and unknown kinds. */
export function toTrack(r: any): Track | null {
  if (!r || typeof r.id !== 'number' || !KINDS.includes(r.kind)) return null;
  const song = typeof r.song === 'number' ? r.song : typeof r.song?.id === 'number' ? r.song.id : typeof r.song_id === 'number' ? r.song_id : null;
  return {
    id: r.id, name: String(r.name ?? ''), kind: r.kind, song,
    stem_group: r.stem_group || null, stem_label: r.stem_label || null, own_work: !!r.own_work,
    day: r.day, duration: typeof r.duration === 'number' ? r.duration : undefined,
  };
}
/** The response, flattened: a list, {tracks}, or {kind: [...]} / {groups: [{kind, tracks}]}. Newest first is kept. */
export function flatten(j: any): Track[] {
  const rows: any[] = Array.isArray(j) ? j : Array.isArray(j?.tracks) ? j.tracks
    : Array.isArray(j?.groups) ? j.groups.flatMap((g: any) => (g?.tracks ?? []).map((t: any) => ({ kind: g.kind, ...t })))
      : j && typeof j === 'object' ? KINDS.flatMap(k => (Array.isArray(j[k]) ? j[k] : []).map((t: any) => ({ kind: k, ...t }))) : [];
  return rows.map(toTrack).filter((t): t is Track => !!t);
}

const cache = new Map<number, { at: number; p: Promise<Track[]> }>();
/** The song's tracks this member may hear ([] signed out, or before the server knows tracks). */
export function songTracks(song: number, fresh = false): Promise<Track[]> {
  if (!app.me || !song) return Promise.resolve([]);
  const c = cache.get(song);
  if (c && !fresh && Date.now() - c.at < 30000) return c.p;
  const p = api('GET', `/api/songs/${song}/tracks`, undefined, true).then(r => (r.ok ? flatten(r.j) : [])).catch(() => []);
  cache.set(song, { at: Date.now(), p });
  return p;
}

/** A play-along source: a single track, or a stem group (several tracks played together). */
export type TrackSource = { id: string; label: string; kind: TrackKind | 'stems'; tracks: Track[] };
/** The sources a song's tracks give, in the order the dock shows them: Origineel, Instrumentaal, Karaoke, stems, home takes. */
export function trackSources(ts: Track[]): TrackSource[] {
  const out: TrackSource[] = [];
  for (const k of ['original', 'backing', 'karaoke'] as TrackKind[]) {
    const of = ts.filter(t => t.kind === k);
    for (const t of of) out.push({ id: 't' + t.id, label: KIND_NAME[k] + (of.length > 1 && t.name ? ': ' + t.name : ''), kind: k, tracks: [t] });
  }
  const groups = new Map<string, Track[]>();
  for (const t of ts) if (t.kind === 'stem') { const g = t.stem_group || 'stem-' + t.id; groups.set(g, [...(groups.get(g) ?? []), t]) }
  for (const [g, list] of groups) {
    // A stable mixer order: by label, so "Bas" is always in the same place.
    list.sort((a, b) => (a.stem_label || a.name).localeCompare(b.stem_label || b.name, 'nl'));
    out.push({ id: 'g' + g, label: `Stems (${list.length})` + (groups.size > 1 ? ': ' + g : ''), kind: 'stems', tracks: list });
  }
  const home = ts.filter(t => t.kind === 'home');
  for (const t of home) out.push({ id: 't' + t.id, label: KIND_NAME.home + (t.name ? ': ' + t.name : ''), kind: 'home', tracks: [t] });
  return out;
}
