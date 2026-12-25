// Naar Spotify (DESIGN §7.0c): what a setlist or werklijst becomes as a
// playlist, and what an update changes. Pure; the server resolves the songs'
// track links itself and is the one that talks to Spotify.

/** reserve: the evening's Achter de hand after the set's songs (M44). */
export interface PlaylistSong { song: number; title: string; track: string; reserve?: boolean }
export interface PlaylistPlan { tracks: string[]; missing: PlaylistSong[] }
export interface PlaylistDiff { added: number; removed: number; moved: boolean }

/** Tracks in list order; songs without a Spotify track link apart (once each). */
export function playlistPlan(songs: PlaylistSong[]): PlaylistPlan {
  const tracks: string[] = [], missing: PlaylistSong[] = [], seen = new Set<number>();
  for (const s of songs) {
    if (s.track) tracks.push(s.track);
    else if (!seen.has(s.song)) { seen.add(s.song); missing.push(s) }
  }
  return { tracks, missing };
}

/** Counted as multisets, so a song played twice counts twice. moved: the
 *  tracks both lists keep are in another order. */
export function playlistDiff(before: string[], after: string[]): PlaylistDiff {
  const left = new Map<string, number>();
  for (const t of before) left.set(t, (left.get(t) ?? 0) + 1);
  let added = 0;
  const keptAfter: string[] = [];
  for (const t of after) {
    const n = left.get(t) ?? 0;
    if (n) { left.set(t, n - 1); keptAfter.push(t) } else added++;
  }
  const removed = [...left.values()].reduce((a, n) => a + n, 0);
  const right = new Map<string, number>();
  for (const t of keptAfter) right.set(t, (right.get(t) ?? 0) + 1);
  const keptBefore = before.filter(t => { const n = right.get(t) ?? 0; if (!n) return false; right.set(t, n - 1); return true });
  return { added, removed, moved: keptBefore.some((t, i) => t !== keptAfter[i]) };
}

/** "2 nieuw, 1 weg, volgorde aangepast"; "geen wijzigingen". */
export function diffText(d: PlaylistDiff): string {
  const parts = [d.added && `${d.added} nieuw`, d.removed && `${d.removed} weg`, d.moved && 'volgorde aangepast'].filter(Boolean);
  return parts.length ? parts.join(', ') : 'geen wijzigingen';
}
