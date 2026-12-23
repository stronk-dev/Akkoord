// What the band chapters (8 Plannen, 9 Het optreden, 10 Geld, 11 De band
// erin) point at, looked up once when such a chapter begins: the next
// rehearsal and the next gig, real or (in an empty band) the example ones
// the example layer serves. A real date always wins over an example
// (design §6.5); the routes and the anchors of the steps follow from it.
import { api, may } from '../core.ts';
import { isoLocal } from '../quorum.ts';
import { hooks, type Chapter } from '../tourbook.ts';
import { isExampleId } from '../tourmockdata.ts';

export interface Date0 { id: number; day: string; part: string; kind: string; state: string; start?: string }
export const look: { rehearsal: Date0 | null; gig: Date0 | null; at: string } = { rehearsal: null, gig: null, at: '' };
/** Is this date one of the tour's examples (browser only), not the band's own? */
export const example = (e: Date0 | null) => !!e && isExampleId(e.id);
export const phone = () => matchMedia('(max-width:700px)').matches;
export const today = () => isoLocal(new Date());
export const month = (day: string) => day.slice(0, 7);
/** Visible elements only (the engine filters again). */
export const shown = (els: Iterable<Element | null | undefined>) => [...els].filter((e): e is HTMLElement => !!e && (e as HTMLElement).getClientRects().length > 0);
export const first = (...sel: string[]) => { for (const s of sel) { const e = shown(document.querySelectorAll(s)); if (e.length) return [e[0]] } return [] };
/** A lid manages the band (plan, invite, the pot); the server's own table says so (core.ts may). */
export const lid = () => may('beheer');

const BAND = new Set(['plannen', 'optreden', 'geld', 'band']);

/** The next rehearsal and gig from today, as the Agenda shows them (with examples where the band has none). */
async function lookAhead() {
  const from = today(), end = new Date();
  end.setDate(end.getDate() + 120);
  look.rehearsal = look.gig = null;
  look.at = from;
  const r = await api<{ events?: Date0[] }>('GET', `/api/planner?from=${from}&to=${isoLocal(end)}&upcoming=1`, undefined, true);
  if (!r.ok) return;
  const next = (r.j.events ?? []).filter(e => e.state !== 'geschrapt' && e.day >= from)
    .sort((a, b) => a.day.localeCompare(b.day) || (a.part === 'middag' ? -1 : 1) - (b.part === 'middag' ? -1 : 1));
  look.rehearsal = next.find(e => e.kind === 'repetitie') ?? null;
  look.gig = next.find(e => e.kind === 'optreden') ?? null;
}

// After the example layer has started (it puts itself first in hooks.begin).
hooks.begin.push(async (c: Chapter) => { if (BAND.has(c.id)) await lookAhead() });
