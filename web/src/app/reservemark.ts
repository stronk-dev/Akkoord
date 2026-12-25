// Achter de hand on the song (M44, A2 BC-9): the band's reserve list (W74)
// read as a mark on each song, for the Liedjes row, its filter and the
// song's menus. One cached copy of GET /api/setlists/reserve per band,
// refreshed by the "setlists" live topic; a toggle goes to the band at once
// (no revision: the mark is band data beside the song). Lid and invaller
// only (aanhang reaches no setlist route: full()).

import { api, app, full, on, toast, undoToast } from './core.ts';
import { t } from './i18n.ts';
import { onLive } from './live.ts';
import type { ReserveMark } from './reserve.ts';

let marks: ReserveMark[] | null = null, asking: Promise<void> | null = null;
const subs: Array<() => void> = [];
const tell = () => { for (const f of subs) f() };

/** Redraw when the list arrives or changes. */
export const onReserve = (f: () => void) => { subs.push(f) };

/** The band's list, or null until it is loaded (it loads on first use). */
export function reserveMarks(): ReserveMark[] | null {
  if (!marks && !asking && app.me && full()) {
    asking = api<{ songs: ReserveMark[] }>('GET', '/api/setlists/reserve', undefined, true).then(r => {
      asking = null;
      if (r.ok) { marks = r.j.songs ?? []; tell() }
    });
  }
  return marks;
}
export const isReserve = (id: number) => !!reserveMarks()?.some(m => m.song === id);

/** Put a song on the band's list or take it off, with an undo. */
export async function toggleReserve(id: number, title: string, want = !isReserve(id), undo = true) {
  const before = marks;
  marks = want ? [...(marks ?? []).filter(m => m.song !== id), { song: id, by: app.me?.name, at: Date.now() }] : (marks ?? []).filter(m => m.song !== id);
  tell();
  const r = await api(want ? 'PUT' : 'DELETE', `/api/setlists/reserve/${id}`);
  if (!r.ok) { marks = before; tell(); toast(t('reserve.fail')); return }
  const text = t(want ? 'reserve.added' : 'reserve.removed', { title });
  if (undo) undoToast(text, () => void toggleReserve(id, title, !want, false)); else toast(text, 2500);
}

function init() {
  on('me', () => { marks = null; asking = null; tell() });
  onLive(e => { if (e.type === 'changed' && e.topic === 'setlists' && marks) { marks = null; reserveMarks() } });
}
init();
