import { makeLine, type Span } from './playline.ts';

/** Only the visible recording's own clock. A published take is independent of its original. */
export interface PracticeTake extends Span {
  kind: 'take' | 'session' | 'home'; recording: number; chapter: string; skips: Span[]; day: string;
  title: string; name: string; audio_rev: number; reference?: boolean;
  private?: boolean; helping?: boolean; good?: boolean; parts_ready?: boolean;
  /** the remarks this member may read on it (G25 B3) */
  comments?: number;
}
/** The same band's song on its sheet or in a set. No member or band can
 * inherit a private recording preference from a different identity. */
export const practiceKey = (member: string, song: number, local: string) => member + '.' + (song ? 'b' + song : local);
export const aliases = { ref: 'Referentie-take', newest: 'Nieuwste take', favourite: 'Mijn favoriet' };
export const specific = (t: PracticeTake) => 'take:' + t.recording + ':' + t.chapter;
export const isTakePick = (id: string) => Object.hasOwn(aliases, id) || id.startsWith('take:');

/** Server order is most recent day, recording, run. Personal choices are
 * resolved anew on each open, never from another member's stars or votes. */
export function takeFor(takes: PracticeTake[], pick: string) {
  return takes.find(t => {
    if (pick === 'ref') return !t.private && t.reference;
    if (pick === 'newest') return !t.private;
    if (pick === 'favourite') return !t.private && t.good;
    return pick === specific(t);
  });
}
/** Both kinds of set run start from the band's reference or newest
 * published take. A private or uncut round is never a fallback. A queue
 * rechecks its exact chapter on arrival, including withdrawals mid-set. */
export function runTake(takes: PracticeTake[], slot?: { id: number; chapter?: string }) {
  const available = takes.filter(t => !t.private);
  if (slot) return available.find(t => t.recording === slot.id && (!slot.chapter || t.chapter === slot.chapter));
  return takeFor(available, 'ref') ?? available.find(t => t.kind === 'take');
}

export function sameTake(a: PracticeTake, b?: PracticeTake) {
  return !!b && specific(a) === specific(b) && a.audio_rev === b.audio_rev && a.start === b.start &&
    a.end === b.end && a.skips.length === b.skips.length && a.skips.every((s, i) => s.start === b.skips[i].start && s.end === b.skips[i].end);
}
export const takeLine = (take: PracticeTake) =>
  makeLine({ duration: take.end, chapters: [], bound: take, skips: take.skips, skipping: true });
