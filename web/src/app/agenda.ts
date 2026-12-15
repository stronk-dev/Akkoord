// Rehearsal agenda and poll logic without DOM: agenda edits as pure operations
// (so a 409 can re-apply them on top of someone else's save), carrying open
// items to the next rehearsal, the summary, promoting a note into song text,
// and poll tallies. Unit-tested in agenda.test.ts.

import { headerName } from '../song/parse.ts';

export interface Item {
  id: string;
  song?: number; section?: string; // a song (optionally one section) ...
  topic?: string;                  // ... or a free topic
  minutes?: number;                // time box
  done?: boolean;
  from?: number;  // carried over from this rehearsal (event id)
  moved?: number; // carried over to this rehearsal (event id)
}
export interface AgendaDoc { rev: number; current: string; started: number; items: Item[] }

/** An edit: returns the new agenda, or null when there is nothing to change. */
export type Op = (a: AgendaDoc) => AgendaDoc | null;

export const newId = () => Math.random().toString(36).slice(2, 10);
const at = (a: AgendaDoc, id: string) => a.items.findIndex(i => i.id === id);
const withItems = (a: AgendaDoc, items: Item[]): AgendaDoc => {
  const keep = items.some(i => i.id === a.current);
  return { ...a, items, current: keep ? a.current : '', started: keep ? a.started : 0 };
};

export const addItem = (it: Item): Op => a => at(a, it.id) >= 0 ? null : withItems(a, [...a.items, it]);
export const removeItem = (id: string): Op => a => at(a, id) < 0 ? null : withItems(a, a.items.filter(i => i.id !== id));
export const patchItem = (id: string, p: Partial<Omit<Item, 'id'>>): Op => a => {
  const i = at(a, id);
  if (i < 0) return null;
  const items = a.items.slice();
  items[i] = { ...items[i], ...p };
  for (const k of Object.keys(p) as (keyof Item)[]) if (items[i][k] === undefined || items[i][k] === '' || items[i][k] === false) delete items[i][k];
  return withItems(a, items);
};
/** Move an item to position `to` (clamped). */
export const moveItem = (id: string, to: number): Op => a => {
  const i = at(a, id);
  if (i < 0) return null;
  const items = a.items.slice(), [it] = items.splice(i, 1);
  items.splice(Math.max(0, Math.min(items.length, to)), 0, it);
  return withItems(a, items);
};
/** "Nu bezig": mark an item as the current one (id '' stops). */
export const setCurrent = (id: string, now: number): Op => a => {
  if (id && at(a, id) < 0) return null;
  if (a.current === id) return null;
  return { ...a, current: id, started: id ? now : 0 };
};
/** Check an item off; checking the current one moves "Nu bezig" to the next open item. */
export const setDone = (id: string, done: boolean, now: number): Op => a => {
  const b = patchItem(id, { done })(a);
  if (!b || !done || b.current !== id) return b;
  const next = nextOpen(b, id);
  return { ...b, current: next, started: next ? now : 0 };
};

export const isOpen = (i: Item) => !i.done && !i.moved;
/** The first open item after `after` (wrapping to the start), or ''. */
export function nextOpen(a: AgendaDoc, after: string): string {
  const i = at(a, after), n = a.items.length;
  for (let k = 1; k <= n; k++) {
    const it = a.items[(i + k + n) % n];
    if (it && isOpen(it) && it.id !== after) return it.id;
  }
  return '';
}

export const sameThing = (x: Item, y: Item) =>
  (x.song ?? 0) === (y.song ?? 0) && (x.section ?? '') === (y.section ?? '') && (x.topic ?? '').trim().toLowerCase() === (y.topic ?? '').trim().toLowerCase();

/** "Naar volgende repetitie": the open items of `from` appended to `to` (not
 *  twice), and marked as moved in `from`. Returns both edits. */
export function carryOver(fromEvent: number, toEvent: number, ids: () => string = newId): { from: Op; to: (open: Item[]) => Op } {
  return {
    from: a => {
      if (!a.items.some(isOpen)) return null;
      const b = withItems(a, a.items.map(i => isOpen(i) ? { ...i, moved: toEvent } : i));
      return b.items.find(i => i.id === b.current)?.moved ? { ...b, current: '', started: 0 } : b;
    },
    to: open => a => {
      const add = open.filter(o => !a.items.some(i => !i.done && sameThing(i, o)));
      if (!add.length) return null;
      return withItems(a, [...a.items, ...add.map(o => {
        const it: Item = { ...o, id: ids(), from: fromEvent };
        delete it.done; delete it.moved;
        return it;
      })]);
    },
  };
}

export interface Summary { done: Item[]; open: Item[]; moved: Item[]; planned: number; doneMinutes: number }
export function summary(a: AgendaDoc): Summary {
  const sum = (xs: Item[]) => xs.reduce((t, i) => t + (i.minutes ?? 0), 0);
  const done = a.items.filter(i => i.done), moved = a.items.filter(i => !i.done && i.moved), open = a.items.filter(isOpen);
  return { done, open, moved, planned: sum(a.items), doneMinutes: sum(done) };
}

/** Seconds left in the current item's time box (negative: over time), or null. */
export function timeLeft(a: AgendaDoc, now: number): number | null {
  const it = a.items.find(i => i.id === a.current);
  if (!it?.minutes || !a.started) return null;
  return Math.round(it.minutes * 60 - (now - a.started) / 1000);
}
/** 125 -> "2:05", -30 -> "-0:30" */
export function clock(s: number) {
  const n = Math.abs(s);
  return `${s < 0 ? '-' : ''}${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

// ---------- promoting a note into the song text ----------
const HEADER = /^\s*\[([^\]]{1,60})\]\s*$/;
const NOTE = /^\s*>/;

/** Section names in order of appearance (repeats once). */
export function sectionNames(src: string): string[] {
  const out: string[] = [];
  for (const l of src.split('\n')) {
    const h = HEADER.exec(l);
    if (h) { const n = headerName(h[1]).name; if (n && !out.includes(n)) out.push(n) }
  }
  return out;
}

/** Insert "> note" right after the header of `section` (after notes already
 *  there), else after the first section header, else at the end. One line:
 *  newlines in the note become spaces. */
export function insertNote(src: string, section: string, note: string): string {
  const text = note.replace(/\s+/g, ' ').trim();
  if (!text) return src;
  const lines = src.split('\n'), want = section.trim().toLowerCase();
  const headers = lines.flatMap((l, i) => { const h = HEADER.exec(l); return h ? [{ i, name: headerName(h[1]).name.toLowerCase() }] : [] });
  const h = (want && headers.find(x => x.name === want)) || headers[0];
  if (!h) return src.replace(/\n*$/, '') + (src.trim() ? '\n\n' : '') + '> ' + text + '\n';
  let i = h.i + 1;
  while (i < lines.length && NOTE.test(lines[i])) i++;
  lines.splice(i, 0, '> ' + text);
  return lines.join('\n');
}

// ---------- polls ----------
export interface PollOption { label: string; status?: string }
export interface Poll {
  id: number; song?: number; song_title?: string; question: string; options: PollOption[];
  quorum: 'meerderheid' | 'iedereen'; deadline?: number; created_by: number; creator: string; created_at: number;
  closed_at?: number; closed_by?: 'quorum' | 'deadline' | 'hand'; result: number | null; applied_at?: number;
  votes: { member: number; name: string; choice: number }[]; members: number;
}

export function tally(p: Poll): number[] {
  const c = p.options.map(() => 0);
  for (const v of p.votes) if (v.choice >= 0 && v.choice < c.length) c[v.choice]++;
  return c;
}
/** How many more votes the quorum needs at least (0 when reached). */
export function votesNeeded(p: Poll): number {
  const c = tally(p), voted = p.votes.length;
  const all = Math.max(0, p.members - voted);
  if (p.quorum === 'iedereen') return all;
  const majority = Math.floor(p.members / 2) + 1;
  // Votes still free (members who did not vote) can make the leader reach a majority.
  return Math.min(all, Math.max(0, majority - Math.max(0, ...c)));
}
export const quorumLabel = (p: Poll) => p.quorum === 'iedereen' ? 'iedereen stemt' : `meerderheid (${Math.floor(p.members / 2) + 1} van ${p.members})`;

/** The status a closed poll moves its song to, if any. */
export function statusResult(p: Poll): string | null {
  if (!p.closed_at || p.result == null || !p.song) return null;
  return p.options[p.result]?.status ?? null;
}

/** Ready-made polls for a song. `next` is the status after the current one. */
export function statusPoll(current: string, statuses: [string, string][]): { question: string; options: PollOption[] } | null {
  const i = statuses.findIndex(s => s[0] === current), next = statuses[i + 1];
  if (!next) return null;
  return { question: `Dit nummer naar ${next[1]}?`, options: [{ label: `Ja, naar ${next[1]}`, status: next[0] }, { label: 'Nee, nog niet' }] };
}

/** Free options from text: one per line, at most 8, no duplicates. */
export function optionsFrom(text: string): PollOption[] {
  const seen = new Set<string>();
  return text.split('\n').map(s => s.trim()).filter(s => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase())).slice(0, 8).map(label => ({ label }));
}
