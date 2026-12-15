// Vormen (docs/PRACTICE.md §3): a grip's identity is its instrument and its
// frets, not its chord name (an Am7 and a C6 shape are the same hand). Pure.
// The keys are what drills are stored under, so a tempo found for Em <-> F in
// one song is there for the same two shapes in any other song.
// Format: "<instrument>:<fret>.<fret>…", a muted string is "x". Fingers are
// left out: a refingered grip keeps its history. A pair is two keys sorted
// and joined by "|"; a loop is keys in order joined by ">". The server checks
// only the character set (internal/server/practice.go shapesOK).

import { instOf } from './instrument.ts';

export interface Shape { f: number[]; i?: string }

/** The vorm key of a grip; '' when there is none. */
export function vormKey(g: Shape | null | undefined): string {
  if (!g || !g.f?.length) return '';
  return `${instOf(g)}:${g.f.map(x => (x < 0 ? 'x' : String(x))).join('.')}`;
}

/** An unordered pair of vormen: the wissel A <-> B is the wissel B <-> A. */
export const pairKey = (a: string, b: string) => (a <= b ? `${a}|${b}` : `${b}|${a}`);

/** A loop of vormen in play order (a reeks). */
export const loopKey = (keys: string[]) => keys.join('>');
