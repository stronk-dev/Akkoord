// Inzet (M46; leader 25 Dec, A2 R2-12 "Inzet schrijft aanwijzing"): when a
// part comes in is written once, in the song text, as a note at the start of
// that section ("> Bas: valt in"). The Bezetting's Inzet is a picker over the
// song's sections that writes and reads that line, so the sheet, Podium,
// paper and the brief all show it (one source, hard rule 3). Pure.
import { headerLine } from './parse.ts';
import { ENTRY_WORDS } from './cues.ts';

export interface Head { row: number; name: string; n: number }

/** The song's section headers in text order; n counts repeats of the same name (1, 2, …). */
export function sectionHeads(body: string): Head[] {
  const seen = new Map<string, number>();
  const out: Head[] = [];
  body.split('\n').forEach((l, row) => {
    const h = headerLine(l);
    if (!h) return;
    const name = h.raw.replace(/\s*@.*$/, '').trim(), key = name.toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    out.push({ row, name, n });
  });
  return out;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** Is this line the entry note of `label`? */
const isEntry = (line: string, label: string) => {
  const m = /^\s*>(?!>)\s?([^:]+):\s*(.*?)\s*$/.exec(line);
  return !!m && norm(m[1]) === norm(label) && norm(m[2]) === ENTRY_WORDS;
};

/** The index (in sectionHeads) of the section where `label` comes in, or -1. */
export function entryOf(body: string, label: string): number {
  const lines = body.split('\n'), heads = sectionHeads(body);
  const row = lines.findIndex(l => isEntry(l, label));
  if (row < 0) return -1;
  let at = -1;
  heads.forEach((h, i) => { if (h.row < row) at = i });
  return at;
}

/** The text with `label`'s entry note at the start of section `index` (-1: none); unchanged when it already is. */
export function setEntry(body: string, label: string, index: number): string {
  if (entryOf(body, label) === index && (index < 0 || body.split('\n').filter(l => isEntry(l, label)).length === 1)) return body;
  const lines = body.split('\n').filter(l => !isEntry(l, label));
  const kept = lines.join('\n');
  if (index < 0) return kept;
  const head = sectionHeads(kept)[index];
  if (!head) return kept;
  lines.splice(head.row + 1, 0, `> ${label.trim()}: ${ENTRY_WORDS}`);
  return lines.join('\n');
}
