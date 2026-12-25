// Setlijst kiezen of maken for one appointment (W22, L6), shared by the afspraak page's set block and Komend's
// *Nog geen setlijst* (W23): the band's sets, newest first, or *Nieuwe setlijst*, a set named after the date that
// is linked and opened to add the songs. Linking saves the appointment as it stands with the set at its rev
// (the planner form's setlist field); a stale rev is refused (409) and the caller reloads.
// One set per gig (A2 R1-1, M18): a set another date holds says which date, and picking it links a copy.
// Begin met de vorige set (M19): the first row starts from the set of the latest earlier date (its copy opens).
import { api, nav, toast } from './core.ts';
import { t as tr, locale } from './i18n.ts';
import { choose } from './choose.ts';
import { eventName } from './firstday.ts';
import { heldBy, previousSet, gigOfSet, type ListedSet, type SetGig } from './setgig.ts';

export interface SetPickEvent { id: number; day: string; part: string; kind?: string; start?: string; place?: string; note?: string; setlist?: number; rev?: number }

const thisYear = () => new Date().getFullYear().toString();
/** "Optreden za 12 jul · De Kelder": the date a set belongs to, as the picker and the copy line name it. */
export function gigText(g: SetGig) {
  const day = new Date(g.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', ...(g.day.slice(0, 4) !== thisYear() ? { year: 'numeric' as const } : {}) });
  return [`${eventName(g.kind) ?? g.kind} ${day}`, g.place].filter(Boolean).join(' · ');
}

/** The one line after a save that linked a copy: which set, and which date keeps the original. */
export function copiedLine(name: string, held: SetGig | null) {
  return held ? tr('setlist.copiedFor', { name: name || tr('firstday.untitled'), gig: gigText(held) }) : tr('setlist.copied', { name: name || tr('firstday.untitled') });
}

async function linkSet(e: SetPickEvent, setlist: number, stale: () => void): Promise<{ setlist?: number; set_copied?: number } | null> {
  const r = await api<{ setlist?: number; set_copied?: number }>('PUT', `/api/planner/events/${e.id}`, { day: e.day, part: e.part, kind: e.kind, start: e.start ?? '', place: e.place ?? '', note: e.note ?? '', setlist, rev: e.rev }, true);
  if (r.status === 409) { toast(tr('firstday.lost'), 6000, 'shake'); stale(); return null }
  if (!r.ok) { toast(tr('setlist.linkGigFail'), 5000, 'shake'); return null }
  return r.j;
}

/** Ask which set belongs to e and link it. still(): the caller still shows e (a pick after leaving does nothing);
 *  done(): redraw after a pick; stale(): reload after a 409. A new set opens in its editor (its back returns). */
export async function pickSetFor(e: SetPickEvent, dayLabel: string, o: { still: () => boolean; done: () => void; stale: () => void }) {
  const r = await api<(ListedSet & { updated?: number })[]>('GET', '/api/setlists', undefined, true);
  if (!r.ok) { toast(tr('setlist.linkGigFail'), 5000, 'shake'); return }
  const sets = r.j.filter(x => x.id !== e.setlist);
  const rows: { id: number; name: string; detail?: string; icon?: string }[] = sets.map(x => {
    const held = heldBy(x, e.id);
    return { id: x.id, name: x.name || tr('firstday.untitled'), detail: held ? tr('setlist.heldBy', { gig: gigText(held) }) : x.date || undefined };
  });
  // R1 at home before the next gig: "begint met de vorige set en wisselt er een paar" (I15 moment 13).
  const prev = previousSet(sets, e), prevGig = prev && gigOfSet(prev.events?.filter(g => g.day < e.day), e.day);
  if (prev && prevGig) rows.unshift({ id: prev.id, name: tr('setlist.startPrevious'), detail: `${prev.name || tr('firstday.untitled')} · ${gigText(prevGig)}`, icon: 'repeat' });
  const name = [e.place, dayLabel].filter(Boolean).join(' · ');
  const pick = await choose(tr('firstday.pickSetTitle'), rows, tr('firstday.newSet'), name);
  if (!pick || !o.still()) return;
  if (!pick.id) {
    const made = await api<{ id: number }>('POST', '/api/setlists', { name: pick.name, items: [] });
    if (!made.ok) { toast(tr('setlist.createFail'), 5000, 'shake'); return }
    if (await linkSet(e, made.j.id, o.stale)) nav(`/setlijsten/${made.j.id}?event=${e.id}`);
    return;
  }
  const linked = await linkSet(e, pick.id, o.stale);
  if (!linked) return;
  if (pick.icon && linked.setlist) {
    // Begun from the previous set: its copy opens, to swap a few songs.
    toast(tr('setlist.startedPrevious', { name: sets.find(x => x.id === pick.id)?.name || tr('firstday.untitled') }), 6000, 'nod');
    nav(`/setlijsten/${linked.setlist}?event=${e.id}`);
    return;
  }
  if (linked.set_copied) toast(copiedLine(pick.name, heldBy(sets.find(x => x.id === pick.id) ?? {}, e.id)), 6000, 'nod');
  else toast(tr('setlist.linkGigDone', { what: pick.name }), 4000, 'nod');
  o.done();
}
