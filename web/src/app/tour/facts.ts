// What the role chapters (F15) read before they plan their steps: the
// person's start page (their next date, its set, their leerlijst, the band's
// gigs) and their own evening as a host. Read once when such a chapter
// starts, so a step's route can point at the real thing (real wins, design
// §6.5) and fall back to an example only where there is nothing real.
// Nothing here is written or kept beyond the chapter.
import { api } from '../core.ts';
import { hooks } from '../tourbook.ts';
import type { Start } from '../today.ts';
import type { Commitment } from '../destinations.ts';

export interface Facts { start: Start | null; hostEvent: number }
export const facts: Facts = { start: null, hostEvent: 0 };

const ROLE_CHAPTERS = new Set(['invallen', 'hoognodige', 'aanhang', 'avond', 'zonder-band']);

hooks.begin.push(async c => {
  if (!ROLE_CHAPTERS.has(c.id)) return;
  facts.start = null; facts.hostEvent = 0;
  const [s, t] = await Promise.all([
    api<Start>('GET', '/api/me/start', undefined, true),
    api<{ host_event?: number }>('GET', '/api/me/tour', undefined, true),
  ]);
  if (s.ok) facts.start = s.j;
  if (t.ok) facts.hostEvent = t.j.host_event ?? 0;
});

/** The next date of the tab's band itself (not a scene night or a stand-in request). */
export function nextBandDate(slug = ''): Commitment | undefined {
  return (facts.start?.next ?? []).find(e => (!e.source || e.source === 'band') && (!slug || e.slug === slug) && e.tier !== 'aanhang');
}

/** The visible elements of these selectors, in order. */
export const els = (...sel: string[]) => sel.flatMap(s => [...document.querySelectorAll<HTMLElement>(s)]).filter(e => e.getClientRects().length > 0);

/** A tap on a control counts as tried (the engine polls until()). */
const tapped = new Set<string>();
export const wasTapped = (k: string) => tapped.has(k);
export function onTap(k: string, sel: string) {
  document.addEventListener('click', e => { if ((e.target as Element).closest?.(sel)) tapped.add(k) }, true);
  hooks.begin.push(() => { tapped.delete(k) });
}
