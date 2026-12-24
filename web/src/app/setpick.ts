// Setlijst kiezen of maken for one appointment (W22, L6), shared by the afspraak page's set block and Komend's
// *Nog geen setlijst* (W23): the band's sets, newest first, or *Nieuwe setlijst*, a set named after the date that
// is linked and opened to add the songs. Linking saves the appointment as it stands with the set at its rev
// (the planner form's setlist field); a stale rev is refused (409) and the caller reloads.
import { api, nav, toast } from './core.ts';
import { t as tr } from './i18n.ts';
import { choose } from './choose.ts';

export interface SetPickEvent { id: number; day: string; part: string; kind?: string; start?: string; place?: string; note?: string; setlist?: number; rev?: number }

async function linkSet(e: SetPickEvent, setlist: number, stale: () => void) {
  const r = await api('PUT', `/api/planner/events/${e.id}`, { day: e.day, part: e.part, kind: e.kind, start: e.start ?? '', place: e.place ?? '', note: e.note ?? '', setlist, rev: e.rev }, true);
  if (r.status === 409) { toast(tr('firstday.lost'), 6000, 'shake'); stale(); return false }
  if (!r.ok) { toast(tr('setlist.linkGigFail'), 5000, 'shake'); return false }
  return true;
}

/** Ask which set belongs to e and link it. still(): the caller still shows e (a pick after leaving does nothing);
 *  done(): redraw after a pick; stale(): reload after a 409. A new set opens in its editor (its back returns). */
export async function pickSetFor(e: SetPickEvent, dayLabel: string, o: { still: () => boolean; done: () => void; stale: () => void }) {
  const r = await api<{ id: number; name: string; date?: string; updated?: number }[]>('GET', '/api/setlists', undefined, true);
  if (!r.ok) { toast(tr('setlist.linkGigFail'), 5000, 'shake'); return }
  const rows = r.j.filter(x => x.id !== e.setlist).map(x => ({ id: x.id, name: x.name || tr('firstday.untitled'), detail: x.date || undefined }));
  const name = [e.place, dayLabel].filter(Boolean).join(' · ');
  const pick = await choose(tr('firstday.pickSetTitle'), rows, tr('firstday.newSet'), name);
  if (!pick || !o.still()) return;
  if (!pick.id) {
    const made = await api<{ id: number }>('POST', '/api/setlists', { name: pick.name, items: [] });
    if (!made.ok) { toast(tr('setlist.createFail'), 5000, 'shake'); return }
    if (await linkSet(e, made.j.id, o.stale)) nav(`/setlijsten/${made.j.id}?event=${e.id}`);
    return;
  }
  if (!await linkSet(e, pick.id, o.stale)) return;
  toast(tr('setlist.linkGigDone', { what: pick.name }), 4000, 'nod');
  o.done();
}
