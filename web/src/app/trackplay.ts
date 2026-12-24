import { t as uiText, uiTable } from './i18n.ts';
// A song's tracks in use (Meespelen, docs/TRACKS.md): the original, an
// instrumental, a karaoke track, home takes and stems, uploaded through the
// recordings pipeline and linked to the song (tracks.ts holds the kinds, the
// upload form and Sporen). GET /api/songs/{id}/tracks answers lists per kind.
// Tracks of other artists stay inside the band, like lyrics: the server only
// lists what the viewer may hear.

import type { PracticeTake } from '../music/practicetake.ts';
import { api, app, full } from './core.ts';

export type TrackKind = 'home' | 'original' | 'backing' | 'karaoke' | 'stem';
export interface Track {
  id: number; name: string; kind: TrackKind; song: number | null;
  stem_group: string | null; stem_label: string | null; own_work: boolean;
  day?: string; duration?: number; parts_ready?: boolean; rev?: number;
}
export const KIND_NAME: Record<TrackKind, string> = uiTable(() => ({ original: 'Origineel', backing: 'Instrumentaal', karaoke: 'Karaoke', home: 'Thuisopname', stem: uiText('uiOpnames.stem') }));
const KINDS = Object.keys(KIND_NAME) as TrackKind[];

/** One track from the server's row (song may be an id or {id}). Null for session recordings and unknown kinds. */
export function toTrack(r: any): Track | null {
  if (!r || typeof r.id !== 'number' || !KINDS.includes(r.kind)) return null;
  const song = typeof r.song === 'number' ? r.song : typeof r.song?.id === 'number' ? r.song.id : typeof r.song_id === 'number' ? r.song_id : null;
  return {
    id: r.id, name: String(r.name ?? ''), kind: r.kind, song,
    stem_group: r.stem_group || null, stem_label: r.stem_label || null, own_work: !!r.own_work,
    day: r.day, rev: typeof r.rev === 'number' ? r.rev : undefined, parts_ready: full() && !!r.parts_ready, duration: typeof r.duration === 'number' ? r.duration : undefined,
  };
}
/** The response ({home: [...], original: [...], …}, each newest first), flattened. */
export function flatten(j: any): Track[] {
  const rows: any[] = j && typeof j === 'object' ? KINDS.flatMap(k => (Array.isArray(j[k]) ? j[k] : []).map((t: any) => ({ kind: k, ...t }))) : [];
  return rows.map(toTrack).filter((t): t is Track => !!t);
}

/** Always re-check the member's current access before opening a private
 * source. A connection error is not proof of withdrawal. */
export async function songTracks(song: number) {
  if (!app.me || !full() || !song) return null;
  const r = await api<{ tracks: unknown; takes: PracticeTake[] }>('GET', `/api/songs/${song}/tracks?practice=1`, undefined, true);
  if (!r.ok && ![401, 403, 404].includes(r.status)) return null;
  return { tracks: flatten(r.ok ? r.j.tracks ?? r.j : null), takes: r.ok ? r.j.takes ?? [] : [] };
}

/** A play-along source: a single track, or a stem group (several tracks played together). */
export type TrackSource = { id: string; label: string; kind: TrackKind | 'stems' | 'parts' | 'no-vocals'; tracks: Track[] };
/** The sources a song's tracks give, in the order the dock shows them: Origineel, Instrumentaal, Karaoke, stems, home takes. */
export function trackSources(ts: Track[]): TrackSource[] {
  const out: TrackSource[] = [];
  for (const k of ['original', 'backing', 'karaoke'] as TrackKind[]) {
    const of = ts.filter(t => t.kind === k);
    for (const t of of) {
      const label = KIND_NAME[k] + (of.length > 1 && t.name ? ': ' + t.name : '');
      out.push({ id: 't' + t.id, label, kind: k, tracks: [t] });
      if (k === 'original' && t.parts_ready && app.me && full()) {
        out.push({ id: `t${t.id}-parts`, label: label + ' · ' + uiText('music.stems').toLowerCase(), kind: 'parts', tracks: [t] });
        out.push({ id: `t${t.id}-no-vocals`, label: label + ` ${uiText('uiOpnames.zonderZang')}`, kind: 'no-vocals', tracks: [t] });
      }
    }
  }
  const groups = new Map<string, Track[]>();
  for (const t of ts) if (t.kind === 'stem') { const g = t.stem_group || 'stem-' + t.id; groups.set(g, [...(groups.get(g) ?? []), t]) }
  for (const [g, list] of groups) {
    // A stable mixer order: by label, so "Bas" is always in the same place.
    list.sort((a, b) => (a.stem_label || a.name).localeCompare(b.stem_label || b.name, 'nl'));
    out.push({ id: 'g' + g, label: `${uiText('music.stems')} (${list.length})` + (groups.size > 1 ? ': ' + g : ''), kind: 'stems', tracks: list });
  }
  const home = ts.filter(t => t.kind === 'home');
  for (const t of home) out.push({ id: 't' + t.id, label: KIND_NAME.home + (t.name ? ': ' + t.name : ''), kind: 'home', tracks: [t] });
  return out;
}
