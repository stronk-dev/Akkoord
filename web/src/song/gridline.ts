// Measures of a chord line with bar marks, pure. A chord line may divide its
// chords into measures with "|" (DESIGN §4): "| Am7 | Dmaj7 |". Inside a
// measure two more tokens are music, not remarks:
//
//   %   the measure repeats the one before (a held chord): "| G | % |"
//   .   one beat without a change, one dot per beat: "| Am . . F |"
//       (4/4, F on beat 4)
//
// A chord token before the first "|" of a line that ends in a bar mark is a
// pickup ("E7 | Am7 | Dmaj7 |"): less than a bar, not counted as one.
// "|:", ":|" and "||" are bar marks too; "x2" after the last mark repeats the
// line. Used by timeline.ts (section length in bars), linetime.ts (a line's
// share of its section) and alignment.ts (reading a grid onto words), and
// mirrored by internal/scat (which classifies these lines as chord lines).

import { isBarMark, tokenize } from './chord.ts';

/** A measure that repeats the one before it. */
export const isHeld = (tok: string) => tok === '%';
/** A beat without a chord change inside a measure. */
export const isBeatDot = (tok: string) => /^\.{1,3}$/.test(tok);

export interface Measure {
  /** Tokens as written: chords, "%" or beat dots. */
  tokens: string[];
  /** The measure is "%": the chord of the measure before is held. */
  held: boolean;
}

export interface GridLine {
  /** Chord tokens before the first bar mark. */
  lead: string[];
  /** The lead is a pickup (the line opens without a bar mark and closes with one). */
  pickup: boolean;
  measures: Measure[];
  /** Plays of the line: "x2" after the last bar mark, else 1. */
  times: number;
}

const REPEAT = /^(?:[x×](\d{1,2})|(\d{1,2})[x×]|\([x×]?(\d{1,2})[x×]?\))$/i;

/**
 * The measures of a chord line, or null when the line has no bar marks (its
 * chords are not divided into measures). Tokens glued to a bar mark ("|Am|")
 * count as written apart.
 */
export function gridLine(line: string): GridLine | null {
  // Split glued bar marks off so "|Am" and "Am|" read as "|", "Am".
  const toks: string[] = [];
  for (const t of tokenize(line))
    for (const part of t.text.split(/(:?\|+:?)/)) if (part) toks.push(isBarMark(part) || /^:?\|+:?$/.test(part) ? '|' : part);
  if (!toks.includes('|')) return null;
  let times = 1, end = toks.length;
  const rep = REPEAT.exec(toks[end - 1] ?? '');
  if (rep && toks[end - 2] === '|') { times = +(rep[1] ?? rep[2] ?? rep[3]); end-- }
  const segs: string[][] = [[]];
  for (const t of toks.slice(0, end)) {
    if (t === '|') segs.push([]);
    else segs[segs.length - 1].push(t);
  }
  const opens = toks[0] === '|', closes = toks[end - 1] === '|';
  const lead = opens ? [] : segs[0];
  const body = segs.slice(1).filter(s => s.length);
  const pickup = !opens && closes && lead.length > 0 && body.length > 0;
  const measures = (pickup || opens ? body : [lead, ...body].filter(s => s.length))
    .map(tokens => ({ tokens, held: tokens.length === 1 && isHeld(tokens[0]) }));
  return { lead: pickup ? lead : [], pickup, measures, times: Math.max(1, Math.min(16, times)) };
}

/**
 * Bars a chord line takes: its measures (times its repeat) when it has bar
 * marks, else one per chord or "%" token. Never less than one.
 */
export function lineBarCount(chords: string): number {
  const g = gridLine(chords);
  if (g) return Math.max(1, g.measures.length * g.times);
  return Math.max(1, tokenize(chords).filter(t => t.chord || isHeld(t.text)).length);
}
