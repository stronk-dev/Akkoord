// The comment lane under a take's waveform (G25 B2): where a member says
// something at a moment or over a stretch ("deze 2e stem hier"). A click is a
// moment; a drag along the lane is a stretch; the composer's Van/Tot make one
// with a thumb while it plays, and two grips adjust its ends. Times are
// seconds on the recording's clock, the unit of the message's `at` and `end`
// on the server. The pure helpers are tested in lanes.test.ts; bindLane only
// wires pointer events and never scrolls anything.

import { normWord } from '../music/instruments.ts';

/** The shortest stretch; anything shorter is a moment. */
export const MIN_RANGE = 0.5;
/** One tap on a ± beside an end moves it this far. */
export const STEP = 0.5;

export interface Range { at: number; end: number }

const tenth = (t: number) => Math.round(t * 10) / 10;
const clamp = (t: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, t));

/** A stretch from two times in any order, inside [0, dur], to a tenth of a second; null when it is a moment. */
export function rangeOf(a: number, b: number, dur: number): Range | null {
  const top = dur > 0 ? dur : Math.max(a, b);
  const at = tenth(clamp(Math.min(a, b), 0, top)), end = tenth(clamp(Math.max(a, b), 0, top));
  return end - at >= MIN_RANGE - 1e-9 ? { at, end } : null;
}

/** Van at `from`, Tot at `to`: the stretch between them, at least MIN_RANGE long (Tot tapped too soon still makes one). */
export function vanTot(from: number, to: number, dur: number): Range {
  const r = rangeOf(from, to, dur);
  if (r) return r;
  const top = dur > 0 ? dur : from + MIN_RANGE;
  const at = tenth(clamp(Math.min(from, to), 0, Math.max(0, top - MIN_RANGE)));
  return { at, end: tenth(Math.min(top, at + MIN_RANGE)) };
}

/** Move one end to t, keeping the order and the shortest length. */
export function setEdge(r: Range, edge: 'at' | 'end', t: number, dur: number): Range {
  const top = dur > 0 ? dur : Math.max(r.end, t);
  if (edge === 'at') return { at: tenth(clamp(t, 0, r.end - MIN_RANGE)), end: r.end };
  return { at: r.at, end: tenth(clamp(t, r.at + MIN_RANGE, top)) };
}

/** One ± step on an end. */
export const nudge = (r: Range, edge: 'at' | 'end', dir: 1 | -1, dur: number) => setEdge(r, edge, r[edge] + dir * STEP, dur);

/** Left and width in % of a window [a, b], clipped to it; null when the stretch is outside. */
export function spanPct(at: number, end: number, a: number, b: number): { left: number; width: number } | null {
  const w = b - a || 1;
  if (end < a || at > b) return null;
  const l = Math.max(at, a), r = Math.min(end, b);
  return { left: ((l - a) / w) * 100, width: Math.max(0, ((r - l) / w) * 100) };
}

// ---------- the reference lanes (G25 B7) ----------
// The song's YouTube or Spotify original in the play-along dock gets the same
// lane: a remark over part of the original ("over een deel van youtube") is
// stored at the original's own time with the link's provider and id (the S80
// `ref` anchor), never a URL and never fetched. Only a clock that is the
// original's counts: a YouTube video, or a Spotify track (an album or
// playlist plays many songs on one clock).

type RefMedia = { kind: 'youtube'; id: string } | { kind: 'spotify'; type: string; id: string };
const REF_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The `ref` anchor's link for a song link (`yt:<id>`, `sp:<id>`), or '' when it has no original clock. */
export function refKey(m: RefMedia): string {
  if (!REF_ID.test(m.id)) return '';
  if (m.kind === 'youtube') return 'yt:' + m.id;
  return m.type === 'track' ? 'sp:' + m.id : '';
}

interface RefItem { id: number; state?: string; deleted?: boolean; anchor?: { kind: string; link?: string; at?: number; end?: number } }
type RefAt = { anchor: { at: number; end?: number } };

/** The remarks a link's lane shows: said on that link, open (on the sheet or not), not deleted; in time order. */
export function refOn<T extends RefItem>(items: readonly T[], link: string): (T & RefAt)[] {
  if (!link) return [];
  return items.filter((r): r is T & RefAt => !!r.anchor && r.anchor.kind === 'ref' && r.anchor.link === link && typeof r.anchor.at === 'number'
    && !r.deleted && r.state !== 'done' && r.state !== 'talk')
    .sort((a, b) => a.anchor.at - b.anchor.at || a.id - b.id);
}

/** How long a moment's remark stays "under the playhead" after its time. */
export const MOMENT_HOLD = 3;

/** The remark the playhead is in: a stretch while it plays, a moment for a few seconds after it; the latest start wins. */
export function atPlayhead<T extends RefAt>(rs: readonly T[], t: number): T | undefined {
  let hit: T | undefined;
  for (const r of rs) {
    const { at, end } = r.anchor, to = end != null && end > at ? end : at + MOMENT_HOLD;
    if (t >= at && t <= to && (!hit || at >= hit.anchor.at)) hit = r;
  }
  return hit;
}

// ---------- role lanes (G25 B8) ----------
// A remark may be for one part ("deze 2e stem hier" for Zang 2): under the
// take or the original, Hele band keeps the lane everyone writes in, and each
// part that has remarks gets its own lane below it. At a desk every lane is
// open; on a phone only my own part's (and the one being written), the
// others fold to a thin strip that still shows how many there are.

/** One part's lane: its name as the band wrote it, its remarks, and whether it is open. */
export interface RoleLane<T> { role: string; items: T[]; open: boolean }

/** Hele band's remarks, the parts' lanes (mine first, then the Bezetting's order, then as they come) and how many are folded. */
export function roleLanes<T extends { role?: string }>(items: readonly T[], o: { mine: readonly string[]; names: readonly string[]; wide: boolean; open: boolean; draft?: string }) {
  const key = (r: string) => normWord(r.trim());
  const mine = new Set(o.mine.map(key)), byKey = new Map<string, RoleLane<T>>(), whole: T[] = [];
  const lane = (role: string) => { const k = key(role); let l = byKey.get(k); if (!l) byKey.set(k, l = { role: role.trim(), items: [], open: false }); return l };
  for (const it of items) if (it.role?.trim()) lane(it.role).items.push(it); else whole.push(it);
  if (o.draft?.trim()) lane(o.draft);
  const rank = (l: RoleLane<T>) => { const k = key(l.role), n = o.names.findIndex(x => key(x) === k); return mine.has(k) ? -1 : n < 0 ? o.names.length : n };
  const lanes = [...byKey.values()].map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map(x => x.l);
  const draft = o.draft?.trim() ? key(o.draft) : '';
  for (const l of lanes) l.open = o.wide || o.open || mine.has(key(l.role)) || key(l.role) === draft;
  return { whole, lanes, folded: lanes.filter(l => !l.open).length };
}

/** The parts a remark can be for: the song's Bezetting (or the band's line-up), each once, never a skipped part. */
export function roleNames(parts: readonly { label: string; state?: string }[]): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const p of parts) {
    const l = p.label?.trim(), k = l ? normWord(l) : '';
    if (!l || p.state === 'skip' || seen.has(k)) continue;
    seen.add(k); out.push(l);
  }
  return out;
}

interface LaneHooks {
  /** The time under x CSS px from the lane's left, for a lane w px wide. */
  time(x: number, w: number): number;
  /** False while a comment cannot be made (no recording, no duration, the band is moving). */
  enabled(): boolean;
  /** Pointer over an empty spot of the lane (desk): the ghost pin's time, or null to hide it. */
  hover(t: number | null, x: number): void;
  /** A drag is under way: the stretch so far, or null when it is still a click or was cancelled. */
  preview(r: Range | null): void;
  /** A drag ended: the stretch to comment on. */
  range(r: Range): void;
  /** A grip is dragged: that end to t. */
  grip(edge: 'at' | 'end', t: number): void;
  /** The recording's length. */
  duration(): number;
}

/**
 * Pointer gestures on the lane and the overlay above it (the draft, its grips
 * and the ghost pin). A press that moves more than a few pixels sideways is a
 * stretch, and the click after it is swallowed; a press that stays is left to
 * the lane's click (a moment). Vertical swipes on a phone stay a page scroll
 * (touch-action: pan-y in CSS).
 */
export function bindLane(lane: HTMLElement, over: HTMLElement, h: LaneHooks, grips = true) {
  let press: { id: number; x0: number; left: number; w: number; moved: boolean } | null = null;
  let grip: { id: number; edge: 'at' | 'end'; left: number; w: number } | null = null;
  let swallowUntil = 0;
  const onItem = (e: Event) => !!(e.target as HTMLElement).closest('[data-cm],[data-mm]');
  const x = (e: PointerEvent, left: number, w: number) => clamp(e.clientX - left, 0, w);
  lane.addEventListener('click', e => { if (performance.now() < swallowUntil) { swallowUntil = 0; e.stopImmediatePropagation(); e.preventDefault() } }, true);
  lane.addEventListener('pointerdown', e => {
    if (e.button !== 0 || onItem(e) || !h.enabled()) return;
    const box = lane.getBoundingClientRect();
    if (!box.width) return;
    press = { id: e.pointerId, x0: e.clientX - box.left, left: box.left, w: box.width, moved: false };
    swallowUntil = 0;
  });
  lane.addEventListener('pointermove', e => {
    if (press && e.pointerId === press.id) {
      const px = x(e, press.left, press.w);
      if (!press.moved && Math.abs(px - press.x0) > 6) {
        press.moved = true;
        try { lane.setPointerCapture(e.pointerId) } catch { /* the pointer already left */ }
        h.hover(null, 0);
      }
      if (press.moved) h.preview(rangeOf(h.time(press.x0, press.w), h.time(px, press.w), h.duration()));
      return;
    }
    if (e.pointerType !== 'mouse' || onItem(e) || !h.enabled()) { h.hover(null, 0); return }
    const box = lane.getBoundingClientRect();
    h.hover(h.time(x(e, box.left, box.width), box.width), x(e, box.left, box.width));
  });
  lane.addEventListener('pointerleave', () => { if (!press?.moved) h.hover(null, 0) });
  const end = (e: PointerEvent, cancelled: boolean) => {
    if (!press || e.pointerId !== press.id) return;
    const p = press; press = null;
    if (!p.moved) return;
    if (!cancelled) swallowUntil = performance.now() + 400; // the click that follows a drag is not a moment
    const r = cancelled ? null : rangeOf(h.time(p.x0, p.w), h.time(x(e, p.left, p.w), p.w), h.duration());
    h.preview(null);
    if (r) h.range(r);
  };
  lane.addEventListener('pointerup', e => end(e, false));
  lane.addEventListener('pointercancel', e => end(e, true));
  // The grips of the draft stretch (30 × 44 px targets at its ends), bound once per overlay.
  if (!grips) return;
  over.addEventListener('pointerdown', e => {
    const g = (e.target as HTMLElement).closest<HTMLElement>('[data-grip]');
    if (!g || e.button !== 0) return;
    const box = lane.getBoundingClientRect();
    grip = { id: e.pointerId, edge: g.dataset.grip === 'end' ? 'end' : 'at', left: box.left, w: box.width };
    try { g.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    e.preventDefault();
  });
  over.addEventListener('pointermove', e => { if (grip && e.pointerId === grip.id) h.grip(grip.edge, h.time(x(e, grip.left, grip.w), grip.w)) });
  const drop = (e: PointerEvent) => { if (grip && e.pointerId === grip.id) grip = null };
  over.addEventListener('pointerup', drop);
  over.addEventListener('pointercancel', drop);
}
