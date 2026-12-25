// The tour's arithmetic, without the DOM (tour.ts draws it): which steps
// count, where the card stands, which buttons it shows, and Voor jou.

/** Steps that are there (present[i]): the position of step i and the total.
 *  A step without its anchor is not counted (round 1 counted it). */
export function counter(present: readonly boolean[], i: number) {
  const total = present.filter(Boolean).length;
  const n = present.slice(0, i + 1).filter(Boolean).length;
  return { n, total };
}

/** The next present step from i in direction d, or -1 past either end. */
export function nextPresent(present: readonly boolean[], i: number, d: 1 | -1) {
  for (let j = i + d; j >= 0 && j < present.length; j += d) if (present[j]) return j;
  return -1;
}

/** M71: when the plan may call a step's control absent. Not after a fixed time alone: a slow phone
 *  draws a page well after 2.5 s. Absent once the step's own wait has passed and the page holds still
 *  (no read of the app in flight, no change to the page for quietMs), or at the latest after capMs. */
export const ANCHOR_QUIET_MS = 500, ANCHOR_CAP_MS = 12000;
export function anchorGone(o: { elapsed: number; wait: number; reads: number; quietFor: number; quietMs?: number; capMs?: number }) {
  if (o.elapsed < o.wait) return false;
  if (o.elapsed >= Math.max(o.wait, o.capMs ?? ANCHOR_CAP_MS)) return true;
  return o.reads === 0 && o.quietFor >= (o.quietMs ?? ANCHOR_QUIET_MS);
}

/** Where to resume: the stored step if it is there, else the next one, else the last one there. */
export function resumeAt(present: readonly boolean[], step: number) {
  const s = Math.max(0, Math.min(step, present.length - 1));
  if (present[s]) return s;
  const after = nextPresent(present, s, 1);
  return after >= 0 ? after : nextPresent(present, s, -1);
}

export interface Box { left: number; top: number; width: number; height: number }

/** The card's place (§2.2). Phone: across the width, at the bottom above the
 *  bar, or at the top when the ring is in the lower half; never over the
 *  ring. Desk: 360 px beside the ring, right if there is room, else left,
 *  else under or above, with the side the arrow points from. */
export function placeCard(view: { w: number; h: number; top: number; bottom: number; left?: number; right?: number }, ring: Box | null, card: { w: number; h: number }, phone: boolean) {
  const m = 8, L = (view.left ?? 0) + m, R = (view.right ?? view.w) - m;
  if (phone) {
    const w = R - L, h = Math.min(card.h, Math.round(view.h * 0.45));
    const low = view.bottom - h - m, high = view.top + m;
    let top = low;
    if (ring) {
      const at = (t: number) => ({ left: L, top: t, width: w, height: h });
      top = ring.top + ring.height / 2 > view.h / 2 ? high : low;
      const other = top === low ? high : low;
      if (overlaps(at(top), ring) && !overlaps(at(other), ring)) top = other;
    }
    return { left: L, top, width: w, height: h, side: 'none' as const };
  }
  const w = Math.min(360, R - L), h = Math.min(card.h, view.bottom - view.top - 2 * m);
  if (!ring) return { left: Math.round(L + (R - L - w) / 2), top: Math.round(view.top + (view.bottom - view.top - h) / 2), width: w, height: h, side: 'none' as const };
  const gap = 16;
  const clampY = (y: number) => Math.max(view.top + m, Math.min(view.bottom - h - m, y));
  const clampX = (x: number) => Math.max(L, Math.min(R - w, x));
  const y = clampY(ring.top + ring.height / 2 - h / 2);
  if (ring.left + ring.width + gap + w <= R) return { left: ring.left + ring.width + gap, top: y, width: w, height: h, side: 'left' as const };
  if (ring.left - gap - w >= L) return { left: ring.left - gap - w, top: y, width: w, height: h, side: 'right' as const };
  const x = clampX(ring.left + ring.width / 2 - w / 2);
  if (ring.top + ring.height + gap + h <= view.bottom - m) return { left: x, top: ring.top + ring.height + gap, width: w, height: h, side: 'top' as const };
  return { left: x, top: clampY(ring.top - gap - h), width: w, height: h, side: 'bottom' as const };
}

export const overlaps = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

/** The forward button (§2.2): a probeer step offers Sla over until it is
 *  tried, then Volgende; the last step says Klaar. */
export function forward(kind: 'kijk' | 'probeer', tried: boolean, last: boolean): 'skip' | 'next' | 'done' {
  if (kind === 'probeer' && !tried) return 'skip';
  return last ? 'done' : 'next';
}

/** Voor jou: the server's order (design §4.11) of the chapters this client
 *  has; the next chapter after `after` that is not done yet. */
export function forYou(order: readonly string[], have: ReadonlySet<string>) {
  return order.filter(id => have.has(id));
}
export function nextChapter(order: readonly string[], have: ReadonlySet<string>, done: ReadonlySet<string>, after: string) {
  const list = forYou(order, have);
  const from = list.indexOf(after);
  return list.slice(from + 1).concat(from < 0 ? [] : list.slice(0, from)).find(id => id !== after && !done.has(id)) ?? '';
}

/** One union box around several rects (the status chips of three songs). */
export function union(rects: readonly Box[]): Box | null {
  if (!rects.length) return null;
  const l = Math.min(...rects.map(r => r.left)), t = Math.min(...rects.map(r => r.top));
  const r = Math.max(...rects.map(x => x.left + x.width)), b = Math.max(...rects.map(x => x.top + x.height));
  return { left: l, top: t, width: r - l, height: b - t };
}

/** The shade with holes (one per ring) as an even-odd SVG path. */
export function shadePath(w: number, h: number, holes: readonly Box[], pad = 6) {
  // Padded holes that touch become one: under even-odd an overlap would be shaded again.
  let open = holes.map(b => ({ left: b.left - pad, top: b.top - pad, width: b.width + 2 * pad, height: b.height + 2 * pad }));
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < open.length && !merged; i++) for (let j = i + 1; j < open.length && !merged; j++) {
      if (!overlaps(open[i], open[j])) continue;
      open = [...open.filter((_, k) => k !== i && k !== j), union([open[i], open[j]])!];
      merged = true;
    }
  }
  let d = `M0 0H${w}V${h}H0Z`;
  for (const b of open) {
    const x = Math.round(b.left), y = Math.round(b.top), bw = Math.round(b.width), bh = Math.round(b.height);
    d += ` M${x} ${y}h${bw}v${bh}h${-bw}Z`;
  }
  return d;
}
