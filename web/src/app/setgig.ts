// A set and the appointment it belongs to, and what changed in it since the
// last look (S52, docs/UX.md "The set and its appointment"). Pure: no DOM, no i18n.
//
// The appointment is the one home of a gig's day, time and place: the set
// links to it (events.setlist_id) instead of keeping its own. A set saved
// before S52 may still carry its own date and place; they stay readable and
// keep working where no appointment is linked.
import { places, type SlotItem } from './medley.ts';

export interface SetGig { id: number; day: string; part: string; kind: string; start?: string; place?: string; state?: string }

/** The appointment to show: the one the page was opened from, else the next to come (today counts), else the last one. */
export function gigOfSet(events: SetGig[] | undefined, today: string, fromEvent = 0): SetGig | null {
  if (!events?.length) return null;
  const sorted = [...events].sort((a, b) => a.day.localeCompare(b.day) || +(a.part === 'avond') - +(b.part === 'avond') || (a.start ?? '').localeCompare(b.start ?? ''));
  return sorted.find(e => e.id === fromEvent) ?? sorted.find(e => e.day >= today) ?? sorted[sorted.length - 1];
}

/** The day and place a set is for: its appointment's, else the set's own (older sets). */
export function whenOfSet(s: { date?: string; place?: string; events?: SetGig[] }, today: string, fromEvent = 0) {
  const g = gigOfSet(s.events, today, fromEvent);
  return g ? { day: g.day, place: g.place ?? '', gig: true } : { day: s.date ?? '', place: s.place ?? '', gig: false };
}

/** What a reader remembers of a set: each song in order, its slot number, version and key step. */
export interface SeenItem { s: number; n: number; v?: number; t?: number }
export type SetChange = { kind: 'new' | 'key' | 'version'; n: number; song: number } | { kind: 'gone'; song: number } | { kind: 'order' };

export function seenItems(items: (SlotItem & { version?: number; transpose?: number; note?: string })[]): SeenItem[] {
  const ps = places(items);
  return items.flatMap((it, i) => it.song && !it.break ? [{ s: it.song, n: ps[i].n, ...(it.version ? { v: it.version } : {}), ...(it.transpose ? { t: it.transpose } : {}) }] : []);
}

/** The k-th time a song appears is one key: a reprise is its own entry. */
function keyed(xs: SeenItem[]) {
  const count = new Map<number, number>();
  return xs.map(x => { const k = (count.get(x.s) ?? 0) + 1; count.set(x.s, k); return { key: `${x.s}#${k}`, x } });
}

/**
 * The changes a reader notices: songs that are new (with their number now),
 * another key, another version, the order of the songs that stayed, songs taken out.
 * Breaks, notes, tempo and medley marks are not reported.
 */
export function setChanges(before: SeenItem[], after: SeenItem[]): SetChange[] {
  const a = keyed(before), b = keyed(after);
  const was = new Map(a.map(e => [e.key, e.x])), now = new Set(b.map(e => e.key));
  const out: SetChange[] = [];
  for (const { key, x } of b) if (!was.has(key)) out.push({ kind: 'new', n: x.n, song: x.s });
  for (const { key, x } of b) {
    const old = was.get(key);
    if (old && (old.t ?? 0) !== (x.t ?? 0)) out.push({ kind: 'key', n: x.n, song: x.s });
    if (old && (old.v ?? 0) !== (x.v ?? 0)) out.push({ kind: 'version', n: x.n, song: x.s });
  }
  const keptBefore = a.filter(e => now.has(e.key)).map(e => e.key), keptAfter = b.filter(e => was.has(e.key)).map(e => e.key);
  if (keptBefore.join() !== keptAfter.join()) out.push({ kind: 'order' });
  for (const { key, x } of a) if (!now.has(key)) out.push({ kind: 'gone', song: x.s });
  return out;
}
