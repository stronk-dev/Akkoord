// A grip change that waits for the network (S35, AGENTS.md rule 4). It keeps
// the song's grips at its base and after the change, so it can be replayed
// on whatever the band has when the connection returns: chords nobody else
// touched move along, and a chord someone else changed in between is a clash
// the musician decides, never an overwrite.
import type { Grip } from './resolve.ts';

export interface GripQueue {
  /** The song's grips the change started from (the server's, at sheet). */
  before: Grip[];
  /** The song's grips with every queued pick applied. */
  after: Grip[];
  /** The grepenset the change was made on: id 0 creates one. */
  sheet: { id: number; rev: number };
  t: number;
}

/** The grips of one chord, in a stable order (whole song first, then sections). */
const of = (cs: Grip[], n: string) => JSON.stringify(cs.filter(g => g.n === n).map(g => JSON.stringify(g)).sort());

/** The chords whose grips differ between a and b. */
export function touched(a: Grip[], b: Grip[]): string[] {
  return [...new Set([...a, ...b].map(g => g.n))].filter(n => of(a, n) !== of(b, n));
}

/** One more pick on top of what already waits: the base stays the first one's. */
export function queueGrips(prev: GripQueue | null, before: Grip[], after: Grip[], sheet: { id: number; rev: number }, t = Date.now()): GripQueue {
  return prev ? { ...prev, after, t } : { before, after, sheet, t };
}

/**
 * The queued change replayed on the band's current grips. Chords the queue
 * did not touch keep the band's grips; touched chords get the queued grips.
 * clash: touched chords that someone else changed meanwhile to something
 * else (the chosen grips then still need a decision).
 */
export function rebaseGrips(theirs: Grip[], q: Pick<GripQueue, 'before' | 'after'>): { chords: Grip[]; clash: string[] } {
  const mine = new Set(touched(q.before, q.after));
  const clash = [...mine].filter(n => of(theirs, n) !== of(q.before, n) && of(theirs, n) !== of(q.after, n));
  return { chords: [...theirs.filter(g => !mine.has(g.n)), ...q.after.filter(g => mine.has(g.n))], clash };
}

/** The band's grips kept for these chords, the queued ones for the rest. */
export function keepTheirs(theirs: Grip[], q: Pick<GripQueue, 'before' | 'after'>, names: string[]): Grip[] {
  const keep = new Set(names);
  return [...rebaseGrips(theirs, q).chords.filter(g => !keep.has(g.n)), ...theirs.filter(g => keep.has(g.n))];
}

/** Nothing left to send: the band already has these grips. */
export const sameGrips = (a: Grip[], b: Grip[]) => touched(a, b).length === 0;
