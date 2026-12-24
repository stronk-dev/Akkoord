// S96 B5 (leader 23 Dec, Q2): availability is per dagdeel, so Kan or Kan niet answers for every
// live date in it. Where an answer is given in place (Vandaag's Kom je?, Begin hier's Zeg of je
// komt), the line under the buttons names the dates it covers: *Geldt voor beide: repetitie
// 19:00 · optreden 21:30*. Nothing for a dagdeel with one date. Pure, so it is unit-tested.
import { icon } from './icons.ts';
import { t, locale } from './i18n.ts';
import { eventName } from './firstday.ts';
import { coversSaid } from './plannerpure.ts';

/** One date an answer for the day part covers (the server's store.Covered). */
export interface Covered { id: number; kind: string; start?: string; state?: string }

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** The line, with class cls (tkcov on Vandaag, bgcov on Begin hier); '' when it says nothing. */
export function coversLine(covers: Covered[] | undefined, cls: string): string {
  const said = coversSaid(covers ?? [], e => [eventName(e.kind).toLocaleLowerCase(locale()), e.start].filter(Boolean).join(' '));
  return said ? `<p class="${cls} small">${icon('layers')} <span>${esc(t(said[0], said[1]))}</span></p>` : '';
}
