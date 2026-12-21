import { state, type Thread } from './threads.ts';
import { accent, fermata, head, INK, restWhole, ring, STATUS_COLOUR } from './staff.ts';

export interface Chord {
  thread: Thread;
  waiting: boolean;
  status: 'open' | 'yes' | 'no';
  deadline: number;
  decided: number;
}

/** Use the same proposal state and audience as the inbox. An objection
 * period may expire while the server is still settling the decision. */
export function openChords(threads: Thread[], me: number, now: number) {
  const open: Chord[] = [], recent: Chord[] = [];
  for (const thread of threads) {
    const s = state(thread);
    if (!s || thread.decision?.muted) continue;
    const deadline = thread.decision?.deadline || 0;
    if (s === 'open') {
      const waiting = (!deadline || deadline > now) && !thread.votes?.some(v => v.member === me)
        && (!thread.waiting || thread.waiting.some(v => v.member === me));
      open.push({ thread, waiting, deadline, decided: 0, status: 'open' });
    } else {
      const decided = thread.decision?.decided_at || thread.closed_at || thread.last_at;
      if (decided && now - decided <= 14 * 86400000) {
        recent.push({ thread, waiting: false, deadline, decided, status: s === 'applied' || s === 'accepted' ? 'yes' : 'no' });
      }
    }
  }
  open.sort((a, b) => Number(b.waiting) - Number(a.waiting) ||
    (a.deadline || Infinity) - (b.deadline || Infinity) || b.thread.last_at - a.thread.last_at);
  recent.sort((a, b) => b.decided - a.decided);
  return { open, recent };
}

export function chordSign(c: Chord): string {
  if (c.status === 'no') return restWhole(24, 31, INK, 16);
  const pending = c.status === 'open', fill = pending ? INK : STATUS_COLOUR.klaar;
  const note = (x: number, y: number) => head(x, y, { fill, rx: 5, ry: 3.5, open: pending });
  return note(24, 40) + note(pending ? 33 : 24, pending ? 28 : 32) + note(24, 24) +
    (pending ? fermata(24, 11) : accent(24, 12, fill)) +
    (c.waiting ? ring(24, 32, 17, 'var(--accent-text)') : '');
}
