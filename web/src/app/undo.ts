// Delete with a moment to take it back (W37, A1 4C, F16): one rule for every
// composer's own words (take comments, rehearsal notes, a channel reply, a
// release response, a plein or chat message, a prikbord reaction). The item
// leaves the screen at once and a toast offers Ongedaan maken; only when the
// toast's time is up does the request go to the server. Nothing is deleted
// on the server before then, so taking it back restores nothing there: it was
// never gone. Leaving the page (a reload, a band switch, a closed tab) sends
// what is still waiting, so a delete is never silently dropped.

import { actToast, owner, toast, api } from './core.ts';
import { t } from './i18n.ts';

/** How long the toast offers Ongedaan maken, and the delete waits (ms). */
export const UNDO_MS = 7000;

interface Wait { method: string; path: string; body?: unknown; timer: number; send(): Promise<void> }
const waiting = new Map<string, Wait>();
let hooked = false;

/** True while a delete of this path waits for its toast: lists drawn again from the
 *  server (a live change, a refresh) leave the item out until it is final or taken back. */
export const deleting = (path: string) => waiting.has(path);

export interface Later {
  /** The request that deletes it (DELETE by default). */
  path: string; method?: string; body?: unknown;
  /** The toast's line; by default "Verwijderd". */
  label?: string;
  /** Take it off the screen (it is already marked as deleting). */
  hide(): void;
  /** Put it back (it is no longer marked). */
  restore(): void;
  /** After the server answered: ok, or 404 (already gone) counts as done. */
  done?(ok: boolean, status: number): void;
}

export function deleteLater(o: Later) {
  const method = o.method ?? 'DELETE';
  const prev = waiting.get(o.path);
  if (prev) return; // a second tap while it waits changes nothing
  hook();
  const w: Wait = {
    method, path: o.path, body: o.body, timer: 0,
    async send() {
      if (waiting.get(o.path) !== w) return;
      waiting.delete(o.path);
      const r = await api(method, o.path, o.body);
      const ok = r.ok || r.status === 404;
      if (!ok) { o.restore(); toast(t('undo.failed'), 5000, 'shake') }
      o.done?.(ok, r.status);
    },
  };
  waiting.set(o.path, w);
  w.timer = window.setTimeout(() => void w.send(), UNDO_MS);
  o.hide();
  actToast(o.label ?? t('undo.deleted'), [{
    label: t('firstday.undo'), icon: 'undo',
    run: () => {
      if (waiting.get(o.path) !== w) return;
      clearTimeout(w.timer); waiting.delete(o.path);
      o.restore();
    },
  }], UNDO_MS, undefined, true);
}

/** Leaving the page sends what still waits, as the person meant it (keepalive outlives the page). */
function hook() {
  if (hooked) return;
  hooked = true;
  addEventListener('pagehide', () => {
    for (const w of waiting.values()) {
      clearTimeout(w.timer);
      try {
        void fetch(w.path, {
          method: w.method, credentials: 'same-origin', keepalive: true,
          headers: { 'X-Akkoord': '1', ...(w.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(owner() ? { 'X-Akkoord-Owner': owner() } : {}) },
          body: w.body !== undefined ? JSON.stringify(w.body) : undefined,
        });
      } catch { /* the page is going */ }
    }
    waiting.clear();
  });
}
