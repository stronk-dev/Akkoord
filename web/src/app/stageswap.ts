// Quick swaps on stage (E90, segment C20): while a set runs on Podium, the
// person controlling the stage replaces the next song or pushes it one slot
// later (Overslaan skips it for tonight only and lives in the stage state,
// songs.ts, S43). Pure: the change to the set's items and the suggestions
// near the next song's key and tempo. Nothing has to be kept up: suggestions
// are derived each time from the band's songs. No DOM, no i18n.
import * as M from './medley.ts';
import { keySignature } from '../music/keysig.ts';

/** insert (W74): a song from Achter de hand goes in before index `at` (at = the end: after the last song). */
export type StageOp = { kind: 'swap'; song: number } | { kind: 'later' } | { kind: 'insert'; song: number };
export interface SwapItem extends M.SlotItem { version?: number; transpose?: number; capo?: number; bpm?: number; note?: string }

/**
 * The set's items after op on the song at index `at`. A swap puts the new song
 * in its place (in a medley it takes that place; the old song's gig key, capo,
 * tempo, version and note go with it). Later moves the next slot one slot on
 * (inside a medley the song moves one place within it). Null when the op
 * does not apply (not a song, already last).
 */
export function applyOp<T extends SwapItem>(items: T[], at: number, op: StageOp): T[] | null {
  if (op.kind === 'insert') {
    // Never inside a medley: past the songs that run on from the one before.
    let i = Math.max(0, Math.min(at, items.length));
    while (i < items.length && items[i].join && i > 0) i++;
    const out = items.map(x => ({ ...x }));
    out.splice(i, 0, { song: op.song } as T);
    return M.tidy(out);
  }
  const it = items[at];
  if (!it?.song || it.break) return null;
  const p = M.places(items)[at];
  if (op.kind === 'swap') {
    if (op.song === it.song) return null;
    const out = items.map(x => ({ ...x }));
    const repl = { song: op.song } as T;
    if (it.join) repl.join = true;
    if (it.medley !== undefined) repl.medley = it.medley;
    out[at] = repl;
    return M.tidy(out);
  }
  const r = M.step(items, at, 1, p.pos === 0);
  return r ? r.items : null;
}

export interface Cand { id: number; title: string; key?: string; tempo?: number; status?: string }

/** Steps apart on the circle of fifths (a minor key sits with its relative major); null when either is no key. */
export function keySteps(a?: string, b?: string): number | null {
  const x = a ? keySignature(a) : null, y = b ? keySignature(b) : null;
  if (!x || !y) return null;
  const d = (((x.count - y.count) % 12) + 12) % 12;
  return Math.min(d, 12 - d);
}

/**
 * At most n songs to swap in for the next song: the band's ready songs (then
 * the ones being practised) not already in the set, the nearest key first (the
 * same key, then a fifth or the relative key) and the nearest tempo; a song
 * without a key or tempo comes after the ones that match. Songs the band keeps
 * Achter de hand tonight (W74, `prefer`) come first.
 */
export function suggestions(all: Cand[], next: { key?: string; tempo?: number }, onSet: Set<number>, n = 4, prefer: Set<number> = new Set()): Cand[] {
  const score = (c: Cand) => {
    const k = keySteps(c.key, next.key), t = c.tempo && next.tempo ? Math.abs(c.tempo - next.tempo) : null;
    return (k === null ? 40 : k * 10) + (t === null ? 15 : Math.min(t, 80) / 4) + (c.status === 'klaar' ? 0 : 25) - (prefer.has(c.id) ? 1000 : 0);
  };
  return all
    .filter(c => !onSet.has(c.id) && (c.status === 'klaar' || c.status === 'oefenen'))
    .map(c => ({ c, s: score(c) }))
    .sort((a, b) => a.s - b.s || a.c.title.localeCompare(b.c.title))
    .slice(0, n).map(x => x.c);
}

/** Title search for the rare case: every word in the title or artist, not already in the set. */
export function findSongs<T extends Cand & { artist?: string }>(all: T[], q: string, onSet: Set<number>, n = 6): T[] {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return all.filter(c => !onSet.has(c.id) && c.status !== 'nietmeer' && words.every(w => fold(`${c.title} ${c.artist ?? ''}`).includes(w))).slice(0, n);
}
