// A keys player's own sound per band cue (W80, DESIGN §4 "Part cues"): the
// band writes "> Toetsen: orgel" in the song; what the player dials on their
// own keyboard ("A12") is theirs alone, kept on the server per member
// (own_sounds), never in the song. Loaded once per membership, when a keys
// player first opens a sheet.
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

/** My sounds for a band song (cue → patch); empty until loaded, then a redraw follows. */
export function ownSounds(song: number | undefined): Record<string, string> {
  const me = app.me?.id ?? 0;
  if (!me || !song) return {};
  if (!cache || of !== me) {
    loading ??= fetchAll(me).finally(() => { loading = null });
    return {};
  }
  return cache.get(song) ?? {};
}

/** Keep (or with an empty patch, remove) my sound for a cue of a band song. */
export async function setOwnSound(song: number, cue: string, patch: string): Promise<boolean> {
  const r = await api<{ cue: string; patch: string }>('PUT', `/api/songs/${song}/mysound`, { cue, patch });
  if (!r.ok || !cache) return r.ok;
  const own = cache.get(song) ?? {};
  if (r.j.patch) own[r.j.cue] = r.j.patch; else delete own[r.j.cue];
  cache.set(song, own);
  for (const f of listeners) f();
  return true;
}
