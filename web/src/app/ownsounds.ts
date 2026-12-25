// A player's own sound per band cue (W80, M68; DESIGN §4 "Part cues"): the
// band writes "> Toetsen: orgel" or "> Gitaar: clean" in the song; what the
// player dials on their own instrument ("A12", "preset 3") is theirs alone,
// kept on the server per member, never in the song. Once per word for all
// their songs (song 0 from /api/mysounds), and a song's own value overrides
// it there. Loaded once per membership, when a player first opens a sheet.
import { api, app } from './core.ts';

let cache: Map<number, Record<string, string>> | null = null, of = 0, loading: Promise<void> | null = null;
const listeners: (() => void)[] = [];

/** Redraw when the sounds arrive or change. */
export const onOwnSounds = (f: () => void) => { listeners.push(f) };

async function fetchAll(member: number) {
  const r = await api<{ song: number; cue: string; patch: string }[]>('GET', '/api/mysounds', undefined, true);
  if (app.me?.id !== member) return;
  const next = new Map<number, Record<string, string>>();
  if (r.ok) for (const o of r.j ?? []) (next.get(o.song) ?? next.set(o.song, {}).get(o.song)!)[o.cue] = o.patch;
  cache = next; of = member;
  for (const f of listeners) f();
}

function loaded(): Map<number, Record<string, string>> | null {
  const me = app.me?.id ?? 0;
  if (!me) return null;
  if (!cache || of !== me) {
    loading ??= fetchAll(me).finally(() => { loading = null });
    return null;
  }
  return cache;
}

/** My sounds for a band song (cue → patch): the word's for all songs, this song's own over it; empty until loaded, then a redraw follows. */
export function ownSounds(song: number | undefined): Record<string, string> {
  const c = song ? loaded() : null;
  return c ? { ...c.get(0), ...c.get(song!) } : {};
}

/** Where my sound for a cue in this song comes from: this song only, the word for all songs, or nowhere yet. */
export function ownSoundScope(song: number, cue: string): 'song' | 'word' | '' {
  const c = loaded();
  return c?.get(song)?.[cue] ? 'song' : c?.get(0)?.[cue] ? 'word' : '';
}

/** Keep (or with an empty patch, remove) my sound for a cue: for the word in all my songs, or for this song only. */
export async function setOwnSound(song: number, cue: string, patch: string, all = false): Promise<boolean> {
  const r = await api<{ cue: string; patch: string }>('PUT', `/api/songs/${song}/mysound`, { cue, patch, ...(all ? { all: true } : {}) });
  if (!r.ok || !cache) return r.ok;
  const at = all ? 0 : song, own = cache.get(at) ?? {};
  if (r.j.patch) own[r.j.cue] = r.j.patch; else delete own[r.j.cue];
  cache.set(at, own);
  // For all songs: this song's own value went on the server too.
  if (all) delete cache.get(song)?.[r.j.cue];
  for (const f of listeners) f();
  return true;
}
