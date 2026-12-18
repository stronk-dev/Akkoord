// Kanttekeningen (margin notes) in the song text: a ">> text" line right
// under what it belongs to. Under a section header it is the section's note;
// under any other line it is that line's (under the lyric of a chord/lyric
// pair, under the last string of a tab staff). Pure text edits, one line each.

import { parseSong, rowOf, headRow, KANT } from './parse.ts';

/** The last source row of the header or line that starts at `row` (where its kanttekening goes under), or null. */
export function kantEnd(src: string, row: number): number | null {
  const song = parseSong(src);
  for (const s of song.sections) {
    if (headRow.get(s) === row) return row;
    for (let i = 0; i < s.lines.length; i++) {
      const l = s.lines[i];
      if (l.kind === 'blank' || rowOf.get(l) !== row) continue;
      if (l.kind === 'pair') return row + 1;
      if (l.kind === 'tab') { let j = i; while (s.lines[j + 1]?.kind === 'tab') j++; return rowOf.get(s.lines[j]) ?? row }
      return row;
    }
  }
  return null;
}

/** Whether the row is a section header (its kanttekening is the section's). */
export function isHeadRow(src: string, row: number): boolean {
  return parseSong(src).sections.some(s => headRow.get(s) === row);
}

/** The kanttekening of the header or line at `row` ('' when it has none). */
export function kantAt(src: string, row: number): string {
  const end = kantEnd(src, row);
  if (end === null) return '';
  const lines = src.split('\n'), out: string[] = [];
  for (let i = end + 1; i < lines.length; i++) {
    const m = KANT.exec(lines[i]);
    if (!m) break;
    const t = (m[1] ?? m[2] ?? '').trim();
    if (t) out.push(t);
  }
  return out.join(' · ');
}

/**
 * Set (or with an empty text remove) the kanttekening of the header or line at
 * `row`: one ">> text" line under it, replacing what was there. The text is one
 * line. Returns the text unchanged when the row holds nothing to note.
 */
export function setKant(src: string, row: number, text: string): string {
  const end = kantEnd(src, row);
  if (end === null) return src;
  const t = text.replace(/\s+/g, ' ').trim();
  const lines = src.split('\n');
  let n = 0;
  while (end + 1 + n < lines.length && KANT.test(lines[end + 1 + n])) n++;
  lines.splice(end + 1, n, ...(t ? ['>> ' + t] : []));
  return lines.join('\n');
}
