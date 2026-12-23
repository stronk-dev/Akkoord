// Songs skipped tonight on Podium reach the band (S55). Overslaan (E90, S43)
// skips a song for one night and leaves the set as it is; the stage that
// leads the set reports each skip and its undo, so Gespeeld afterwards does
// not propose a skipped song as played and the gig does not make it Klaar.
// Offline (a café without signal) the reports wait on this device, in order,
// and go out when the network returns.
import { api, app, load, on, owner, removeStored, store } from './core.ts';
import { sessionDay } from './mediapure.ts';

interface SkipOp { set: number; day: string; skip?: number[]; unskip?: number[] }
const key = () => `akkoord.set.skips.${owner()}`;

/** Report that songs of set `set` were skipped (or, with `undo`, put back) tonight. */
export function reportSkips(set: number, songs: number[], undo = false) {
  if (!app.me || !set || !songs.length) return;
  const op: SkipOp = { set, day: sessionDay(new Date()), ...(undo ? { unskip: songs } : { skip: songs }) };
  store(key(), [...load<SkipOp[]>(key(), []), op]);
  void flushSkips();
}

let flushing: Promise<void> | null = null;
/** Send what waits on this device; stops at the first report the network did not take. */
export function flushSkips() {
  flushing ??= flushNow().finally(() => { flushing = null });
  return flushing;
}
async function flushNow() {
  if (!app.me) return;
  const k = key();
  for (;;) {
    const ops = load<SkipOp[]>(k, []);
    const op = ops[0];
    if (!op) { removeStored(k); return }
    const r = await api('POST', `/api/setlists/${op.set}/skips`, { day: op.day, skip: op.skip ?? [], unskip: op.unskip ?? [] }, true);
    // Offline or a server hiccup: keep it for later. Anything else (done, or a
    // set that is gone or no longer holds the song) leaves the queue.
    if (!r.ok && (r.status === 0 || r.status >= 500 || r.status === 401)) return;
    const now = load<SkipOp[]>(k, []);
    const rest = now.slice(now.length && JSON.stringify(now[0]) === JSON.stringify(op) ? 1 : 0);
    if (rest.length) store(k, rest); else { removeStored(k); return }
  }
}

addEventListener('online', () => { void flushSkips() });
on('me', () => { if (app.me) void flushSkips() });
