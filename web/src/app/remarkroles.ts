// The parts a remark can be for (G25 B8): a song's Bezetting, or the band's
// line-up when the song has none (GET /api/songroles/{song} already falls
// back to it), and which of them are mine (the same rule the sheet uses for
// "Jij: Bas", core.ts laneChoices). Read once per song and kept a minute, so
// the composer's part chip and the role lanes under a take or the original
// agree with the sheet. No new list: the band's own words.

import { api, app, laneChoices, owner } from './core.ts';
import { roleNames } from './lanes.ts';
import type { PartLite } from './instrumentfor.ts';

export interface RoleSet { names: string[]; mine: string[] }
type Part = PartLite;

const sets = new Map<string, { at: number; set: RoleSet | null; loading?: Promise<void> }>();
const changed: (() => void)[] = [];
const TTL = 60_000;

export const onRoles = (f: () => void) => { changed.push(f) };

/** The parts of a song as they stand: the chip's names and my own; null until read (and then a redraw). */
export function rolesOf(song: number): RoleSet | null {
  // Aanhang hear shared takes but never read a Bezetting (403): no parts, so no part lanes or chip.
  if (!song || !app.me || app.me.tier === 'aanhang') return null;
  const k = `${owner()}/${song}`, s = sets.get(k);
  if (s && (s.loading || Date.now() - s.at < TTL)) return s.set;
  const e = s ?? { at: 0, set: null };
  sets.set(k, e);
  e.loading = api<{ parts?: Part[] }>('GET', `/api/songroles/${song}`, undefined, true).then(r => {
    const parts = r.ok && Array.isArray(r.j?.parts) ? r.j.parts : [];
    e.set = roleSetOf(parts, app.me?.id ?? 0);
    e.at = Date.now();
  }).finally(() => { e.loading = undefined; for (const f of changed) f() });
  return e.set;
}

/** After a Bezetting change: read the song's parts again. */
export function forgetRoles(song?: number) {
  for (const k of [...sets.keys()]) if (!song || k.endsWith(`/${song}`)) sets.delete(k);
}

function roleSetOf(parts: Part[], me: number): RoleSet {
  const names = roleNames(parts);
  const mine = new Set(laneChoices(parts).mine);
  for (const p of parts) if (p.state === 'assigned' && p.players.some(a => a.id === me && !a.offer)) mine.add(p.label);
  return { names, mine: [...mine].filter(Boolean) };
}
