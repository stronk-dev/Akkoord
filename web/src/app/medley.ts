// A medley is one slot of a set (E88): consecutive songs played without a stop.
// The set stays a flat list of songs and breaks; a song that runs on from the
// song before it carries `join`, and the first song of a medley may carry its
// name in `medley`. Everything else is derived from the order, so nothing has
// to be kept up: a mark after a break or at the top is ignored, removing the
// first song passes the medley on, and readers that do not know medleys (older
// clients, the Spotify playlist, the Lesbrief, Gespeeld) see consecutive songs.
// Pure: no DOM, no i18n.

export interface SlotItem { song?: number; break?: boolean; join?: boolean; medley?: string }

/** Where an item sits: its slot's number (songs only, breaks 0), the slot's range, and its place in a medley. */
export interface Place {
  /** The slot's number among the set's song slots (1-based); 0 for a break. */
  n: number;
  /** The slot's index among all slots, breaks included (0-based). */
  slot: number;
  start: number;
  end: number;
  /** Position inside the slot (0-based) and the slot's size; size > 1 is a medley. */
  pos: number;
  size: number;
}

/** The song runs on from the song directly before it (a mark after a break or at the top is ignored). */
export const runsOn = (items: SlotItem[], i: number) =>
  i > 0 && !!items[i]?.join && !!items[i].song && !items[i].break && !!items[i - 1]?.song && !items[i - 1].break;

/** Can this song be marked as running on from the item before it? */
export const canJoin = (items: SlotItem[], i: number) =>
  i > 0 && !!items[i]?.song && !items[i].break && !!items[i - 1]?.song && !items[i - 1].break;

/** The slots as [start, end) ranges, breaks included as their own slots. */
export function ranges(items: SlotItem[]): [number, number][] {
  const out: [number, number][] = [];
  items.forEach((_, i) => {
    if (runsOn(items, i) && out.length) out[out.length - 1][1] = i + 1;
    else out.push([i, i + 1]);
  });
  return out;
}

/** Every item's place. */
export function places(items: SlotItem[]): Place[] {
  const out: Place[] = [];
  let n = 0;
  ranges(items).forEach(([start, end], slot) => {
    const song = !items[start].break && !!items[start].song;
    if (song) n++;
    for (let i = start; i < end; i++) out[i] = { n: song ? n : 0, slot, start, end, pos: i - start, size: end - start };
  });
  return out;
}

/** The medley's name (on its first song), when the slot is a medley. */
export const nameOf = (items: SlotItem[], p: Place) => p.size > 1 ? (items[p.start].medley ?? '').trim() : '';

/** The set as saved: marks that do not apply dropped, a name only on a medley's first song. */
export function tidy<T extends SlotItem>(items: T[]): T[] {
  const out = items.map(it => ({ ...it }));
  out.forEach((it, i) => {
    if (it.join && !runsOn(out, i)) delete it.join;
  });
  out.forEach((it, i) => {
    if (it.medley !== undefined && (!it.medley.trim() || runsOn(out, i) || !runsOn(out, i + 1))) delete it.medley;
  });
  return out;
}

/** Mark song i as running on from the song before it (or take it out: the medley splits there). */
export function setJoin<T extends SlotItem>(items: T[], i: number, on: boolean): T[] {
  const out = items.map(it => ({ ...it }));
  if (!out[i]) return out;
  if (on) {
    if (!canJoin(out, i)) return out;
    const name = out[i].medley;
    out[i].join = true;
    delete out[i].medley;
    // Two medleys joined: the first keeps its name, else it takes the second's.
    const head = places(out)[i].start;
    if (name && !out[head].medley) out[head].medley = name;
  } else {
    delete out[i].join;
  }
  return tidy(out);
}

/** Dissolve the medley that item i is in: its songs become separate slots. */
export function dissolve<T extends SlotItem>(items: T[], i: number): T[] {
  const p = places(items)[i];
  const out = items.map(it => ({ ...it }));
  if (!p) return out;
  for (let k = p.start; k < p.end; k++) { delete out[k].join; delete out[k].medley }
  return out;
}

/** Name a medley (empty: no name). */
export function rename<T extends SlotItem>(items: T[], i: number, name: string): T[] {
  const p = places(items)[i], out = items.map(it => ({ ...it }));
  if (!p || p.size < 2) return out;
  const v = name.trim().slice(0, 60);
  if (v) out[p.start].medley = v; else delete out[p.start].medley;
  return out;
}

/** Remove item i; the medley (and its name) passes on to the next song when it was the first. */
export function remove<T extends SlotItem>(items: T[], i: number): T[] {
  const out = items.map(it => ({ ...it }));
  const [gone] = out.splice(i, 1);
  if (gone && !gone.join && out[i]?.join) {
    delete out[i].join;
    if (gone.medley && runsOn(out, i + 1)) out[i].medley = gone.medley;
  }
  return tidy(out);
}

/** Insert an item after the slot that item i is in (Dubbel, Pauze hierna), never inside a medley. Returns its index. */
export function insertAfterSlot<T extends SlotItem>(items: T[], i: number, item: T): { items: T[]; at: number } {
  const p = places(items)[i], out = items.map(it => ({ ...it }));
  const at = p ? p.end : out.length;
  const copy = { ...item };
  delete copy.join; delete copy.medley;
  out.splice(at, 0, copy);
  return { items: tidy(out), at };
}

// The songs' own fields move; the medley's marks stay with the positions, so
// reordering inside a medley never changes its shape.
const content = <T extends SlotItem>(it: T): T => { const c = { ...it }; delete c.join; delete c.medley; return c };
const marks = (it: SlotItem) => ({ join: it.join, medley: it.medley });
function withMarks<T extends SlotItem>(it: T, m: { join?: boolean; medley?: string }): T {
  const c = content(it);
  if (m.join) c.join = true;
  if (m.medley !== undefined) c.medley = m.medley;
  return c;
}

/**
 * One step up (-1) or down (+1) for item i (the arrow buttons and keys).
 * A song inside a medley swaps with its neighbour in the medley (null at the
 * medley's edge); `whole` (the medley's own line), a song or a break moves its
 * whole slot past the next slot. Returns the new items and where item i's
 * content went, or null when it cannot move that way.
 */
export function step<T extends SlotItem>(items: T[], i: number, dir: -1 | 1, whole = false): { items: T[]; at: number } | null {
  const ps = places(items), p = ps[i];
  if (!p) return null;
  const j = i + dir;
  if (p.size > 1 && !whole) {
    if (j < p.start || j >= p.end) return null;
    // Inside the medley: swap the songs, keep the marks where they are.
    const out = items.map(it => ({ ...it }));
    out[i] = withMarks(items[j], marks(items[i]));
    out[j] = withMarks(items[i], marks(items[j]));
    return { items: out, at: j };
  }
  const rs = ranges(items), k = p.slot + dir;
  if (k < 0 || k >= rs.length) return null;
  const [s, e] = rs[p.slot], [os, oe] = rs[k];
  const block = items.slice(s, e), other = items.slice(os, oe);
  const out = dir < 0 ? [...items.slice(0, os), ...block, ...other, ...items.slice(e)] : [...items.slice(0, s), ...other, ...block, ...items.slice(oe)];
  const at = dir < 0 ? os + (i - s) : s + other.length + (i - s);
  return { items: tidy(out.map(it => ({ ...it }))), at };
}

/**
 * Drag item `from` onto the place of item `to`. Inside one medley the song
 * moves within it (the marks stay with the positions); otherwise the whole
 * slot of `from` moves to where the slot of `to` is.
 */
export function drop<T extends SlotItem>(items: T[], from: number, to: number): T[] {
  const ps = places(items), a = ps[from], b = ps[to];
  if (!a || !b || from === to) return items.map(it => ({ ...it }));
  if (a.slot === b.slot) {
    const songs = items.slice(a.start, a.end).map(content);
    const [x] = songs.splice(from - a.start, 1);
    songs.splice(to - a.start, 0, x);
    const out = items.map(it => ({ ...it }));
    songs.forEach((c, k) => { out[a.start + k] = withMarks(c, marks(items[a.start + k])) });
    return out;
  }
  const block = items.slice(a.start, a.end);
  const rest = [...items.slice(0, a.start), ...items.slice(a.end)];
  // Before the target slot when moving up, after it when moving down.
  const at = from > to ? b.start : b.end - block.length;
  rest.splice(at, 0, ...block);
  return tidy(rest.map(it => ({ ...it })));
}

/** Move the slot of item i to the top (0) or the bottom (-1) of the set. */
export function toEnd<T extends SlotItem>(items: T[], i: number, top: boolean): T[] {
  const p = places(items)[i];
  if (!p) return items.map(it => ({ ...it }));
  const block = items.slice(p.start, p.end), rest = [...items.slice(0, p.start), ...items.slice(p.end)];
  return tidy((top ? [...block, ...rest] : [...rest, ...block]).map(it => ({ ...it })));
}

/** The slot's length: the sum of its songs' seconds, and how many of them are known. */
export function slotSeconds(items: SlotItem[], p: Place, seconds: (it: SlotItem) => number) {
  let sec = 0, known = 0, songs = 0;
  for (let i = p.start; i < p.end; i++) {
    if (!items[i].song) continue;
    songs++;
    const s = seconds(items[i]);
    if (s > 0) { sec += s; known++ }
  }
  return { sec, known, songs };
}

/** The set without medley marks: what an older reader (or export) sees: the same songs, one after another. */
export const plain = <T extends SlotItem>(items: T[]): T[] => items.map(content);
