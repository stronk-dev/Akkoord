// Rehearsal agenda logic without DOM: agenda edits as pure operations (so a
// 409 can re-apply them on top of someone else's save), carrying open items to
// the next rehearsal, the summary and promoting a note into song text.
// Unit-tested in agenda.test.ts.

import { headerName, headerLine, isHeaderLine } from '../song/parse.ts';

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
/** Capture the neighbour, not an absolute position. Replaying a move after a
 * concurrent insertion or removal must never move some other occurrence. */
export function moveBeside(id:string, anchor:string, after:boolean):Op {
  return a=>{
    const i=at(a,id), j=at(a,anchor);
    if(i<0||j<0||i===j)return null;
    const to=j+(after?1:0)-(i<j?1:0);
    return i===to?null:moveItem(id,to)(a);
  };
}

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

export interface Suggestion {song:number;section?:string;gig?:number;practice?:boolean;present?:boolean}
type Goal = {song:number;section?:string;done?:number};

/** The next set is an ordered list of occurrences. Private practice goals
 * collapse to the song/section that can be shared. No work-item references. */
export function suggestions(items:Item[],gig:number[],work:Goal[]):Suggestion[] {
  const rows:Suggestion[]=gig.map((song,i)=>({song,gig:i+1}));
  for(const w of work) {
    if(!w.song||w.done)continue;
    const existing=rows.find(r=>r.song===w.song&&(r.section||'')===(w.section||''));
    if(existing)existing.practice=true;
    else rows.push({song:w.song,section:w.section,practice:true});
  }
  for(const it of items) {
    if(it.moved)continue;
    const found=rows.find(r=>!r.present&&r.song===it.song&&(r.section||'')===(it.section||''));
    if(found)found.present=true;
  }
  return rows;
}

/** Preserve selected repeats while treating a simultaneous identical addition
 * as one of them. A replay uses the same fresh IDs, even on a new revision. */
export function insertSuggestions(before:Item[],selected:Suggestion[],ids=newId):Op {
  const add=selected.filter(s=>!s.present).map(s=>({
    id:ids(),song:s.song,...(s.section?{section:s.section}:{}),
  }));
  const old=new Set(before.map(it=>it.id));
  const created=new Set(add.map(it=>it.id));
  return a=>{
    const concurrent=a.items.filter(it=>!old.has(it.id)&&!created.has(it.id)&&!it.moved);
    const missing=add.filter(it=>{
      if(at(a,it.id)>=0)return false;
      const i=concurrent.findIndex(x=>sameThing(x,it));
      if(i<0)return true;
      concurrent.splice(i,1);
      return false;
    });
    return missing.length ? withItems(a,[...a.items,...missing]) : null;
  };
}

/** "Naar volgende repetitie": the open items of `from` appended to `to` (not
 *  twice), and marked as moved in `from`. Returns both edits. */
export function carryOver(fromEvent: number, toEvent: number, ids: () => string = newId): { from: (a: AgendaDoc, sent?: Item[]) => AgendaDoc | null; to: (open: Item[]) => Op } {
  return {
    from: (a, sent?:Item[]) => {
      const copied=(i:Item)=>isOpen(i)&&(!sent||sent.some(x=>x.id===i.id&&sameThing(i,x)&&i.minutes===x.minutes));
      if (!a.items.some(copied)) return null;
      const b = withItems(a, a.items.map(i => copied(i) ? { ...i, moved: toEvent } : i));
      return b.items.find(i => i.id === b.current)?.moved ? { ...b, current: '', started: 0 } : b;
    },
    to: open => a => {
      const available=a.items.filter(isOpen);
      const add=open.filter(o=>{
        const i=available.findIndex(x=>sameThing(x,o));
        if(i<0)return true;
        available.splice(i,1);
        return false;
      });
      if (!add.length) return null;
      return withItems(a, [...a.items, ...add.map(o => {
        const it: Item = { ...o, id: ids(), from: fromEvent };
        delete it.done; delete it.moved;
        return it;
      })]);
    },
  };
}

/** Items carried to a rehearsal that was cancelled or removed since (the
 *  server lists those as `returned`) are open here again, so they can move on. */
export function revive<T extends AgendaDoc>(a: T, returned: number[] | undefined): { doc: T; ids: string[] } {
  const gone = new Set(returned ?? []);
  const ids = a.items.filter(i => !i.done && i.moved && gone.has(i.moved)).map(i => i.id);
  if (!ids.length) return { doc: a, ids };
  return { doc: { ...a, items: a.items.map(i => ids.includes(i.id) ? (({ moved: _, ...rest }) => rest)(i) : i) }, ids };
}

/** The day to offer for planning the next rehearsal: a week after `day`, and
 *  then week by week until it is not before `today` (both YYYY-MM-DD). */
export function nextWeekDay(day: string, today: string): string {
  const d = new Date(day + 'T12:00:00Z');
  do d.setUTCDate(d.getUTCDate() + 7); while (d.toISOString().slice(0, 10) < today);
  return d.toISOString().slice(0, 10);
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
const HEADER = { test: isHeaderLine, exec: (l: string) => { const h = headerLine(l); return h ? [l, h.raw] as const : null } };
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
