// Proberen (J11, docs/UX.md §4b3): a transformation of the band's song is
// tried on this device first and saved for the band only on Toepassen. This
// module holds the parts that need no page: how many places a trial changes,
// the trial as it waits on the device when Toepassen was tapped offline, and
// which state the bar shows.
import { diffGrips, diffSong } from './diff.ts';
import type { Grip } from './resolve.ts';

/** The revision kind a trial saves as (the server's kinds). */
export type TrialKind = 'text' | 'grips' | 'transpose' | 'restore';

/**
 * A trial kept on the device after Toepassen while offline (leader 23 Dec,
 * J11 question 2): it survives a reload and is asked again once online, never
 * applied by itself. base: the song revision it was tried on.
 */
export interface StoredTrial {
  v: 1;
  doc: number;
  base: number;
  kind: TrialKind;
  /** What the bar names (Akkoorden in de tekst, Greep Am in alle secties, …). */
  wat: string;
  /** The revision label, also the undo toast's words. */
  label: string;
  before: string;
  after: string;
  chordsBefore: Grip[];
  chordsAfter: Grip[];
  /** A transpose trial: my view's steps, set back to 0 once applied. */
  semis?: number;
  t: number;
}

/** Changed lines between two texts (a changed line counts once). */
export function textChanges(before: string, after: string): number {
  if (before === after) return 0;
  const d = diffSong(before, after);
  let n = 0;
  for (let i = 0; i < d.length; i++) {
    if (d[i].op === '=') continue;
    // A removed line straight followed by an added one is one change.
    if (d[i].op === '-' && d[i + 1]?.op === '+') i++;
    n++;
  }
  return n;
}

/** Changed grips (chord, section, instrument) between two grepensets. */
export const gripChanges = (before: Grip[], after: Grip[]) => diffGrips(before, after)?.length ?? 0;

/** Everything a trial changes: lines of text plus grips. */
export const trialChanges = (t: Pick<StoredTrial, 'before' | 'after' | 'chordsBefore' | 'chordsAfter'>) =>
  textChanges(t.before, t.after) + gripChanges(t.chordsBefore, t.chordsAfter);

/**
 * What the bar shows. try: the trial, Toepassen voor de band. offline: the same,
 * but Toepassen keeps it on the device (Toepassen zodra je online bent). queued:
 * kept on the device, waiting for the network. ask: kept and online again: Nu
 * toepassen voor de band? stale: someone saved the song meanwhile.
 */
export type BarState = 'try' | 'offline' | 'queued' | 'ask' | 'stale';
export function barState(o: { stored: boolean; offline: boolean; stale: boolean }): BarState {
  if (o.stale) return 'stale';
  if (o.stored) return o.offline ? 'queued' : 'ask';
  return o.offline ? 'offline' : 'try';
}

/** A stored trial read back from storage, or null when it is not one. */
export function readTrial(x: unknown): StoredTrial | null {
  const t = x as StoredTrial | null;
  if (!t || t.v !== 1 || typeof t.doc !== 'number' || typeof t.base !== 'number' || typeof t.after !== 'string' || typeof t.before !== 'string') return null;
  if (!['text', 'grips', 'transpose', 'restore'].includes(t.kind)) return null;
  return { ...t, chordsBefore: Array.isArray(t.chordsBefore) ? t.chordsBefore : [], chordsAfter: Array.isArray(t.chordsAfter) ? t.chordsAfter : [] };
}

/** Grips that differ between two sets of the same chord in any section: all sections of `sym` use the whole-song grip. */
export const oneGripEverywhere = (chords: Grip[], sym: string) => chords.filter(g => !(g.n === sym && g.s));
