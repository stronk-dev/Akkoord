import { state, type Thread } from './threads.ts';
import { accent, fermata, head, INK, lines, stem, restWhole, ring, STATUS_COLOUR } from './staff.ts';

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
    // Silence counts nothing (23 Dec 2026): a song proposal takes votes until
    // someone carries it out or closes it, whatever its standing.
    if (s === 'open' || (!thread.decision && !thread.closed_at)) {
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
  const staff = lines(0, 48, 14, 7, 5, INK, .35);
  if (c.status === 'no') return staff + restWhole(24, 21, INK, 16);
  const pending = c.status === 'open';
  const fill = c.waiting ? 'var(--accent-text)' : pending ? INK : STATUS_COLOUR.klaar;
  const note = (x: number, y: number) => head(x, y, { fill, rx: 5.4, ry: 4 });
  // The fourth shares the stem with the adjacent fifth, on its left.
  return staff + note(24, 42) + (pending ? note(15, 31.5) : note(24, 35)) + note(24, 28) +
    stem(29, 42, 40, fill) + (pending ? fermata(24, 7, 'var(--mut)') : accent(24, 8, fill)) +
    (c.waiting ? ring(21, 35, 17, fill) : '');
}
