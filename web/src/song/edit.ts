// Edits on song source text. The text stays the source of truth: these
// functions rewrite it, they never edit parsed structures.

import { isChordLine, prefersFlats, transposeKey, transposeLine } from './chord.ts';
import { transposeTabLines, type TabOptions } from './tabs.ts';
import { parseTuning } from '../music/tuning.ts';
import { isTabLine } from './parse.ts';

const HEADER = /^\s*\[[^\]]{1,60}\]\s*$/;
const KEY = /^(\s*key\s*:\s*)(\S+)(.*)$/i;
const TUNING = /^\s*(?:tuning|stemming)\s*:\s*(.*?)\s*$/i;

/** Tab options for a song text: its Tuning:/Stemming: line (metadata only). */
export function tabOptions(src: string): TabOptions {
  for (const l of src.split(/\r?\n/)) {
    if (HEADER.test(l)) break;
    const m = TUNING.exec(l);
    if (m) return { tuning: parseTuning(m[1]) };
  }
  return {};
}

/**
 * Transpose every chord line, the Key: line and the tab staves, keeping
 * chord/lyric alignment. Tab warnings (a bar shifted an octave) go to warnings.
 */
export function transposeSource(src: string, semis: number, warnings: string[] = []): string {
  const nl = src.includes('\r\n') ? '\r\n' : '\n';
  const lines = src.split(/\r?\n/);
  let flats: boolean | null = null;
  const firstHeader = lines.findIndex(l => HEADER.test(l));
  // Key first, so chord spelling can follow the new key.
  for (let i = 0; i < (firstHeader < 0 ? lines.length : firstHeader); i++) {
    const m = KEY.exec(lines[i]);
    if (m) {
      const nk = transposeKey(m[2], semis);
      lines[i] = m[1] + nk + m[3];
      flats = prefersFlats(nk);
      break;
    }
  }
  const start = firstHeader < 0 ? 0 : firstHeader;
  for (let i = start; i < lines.length; i++)
    if (!HEADER.test(lines[i]) && !isTabLine(lines[i]) && isChordLine(lines[i])) lines[i] = transposeLine(lines[i], semis, flats).replace(/\s+$/, '');
  const body = transposeTabLines(lines.slice(start), semis, tabOptions(src));
  warnings.push(...body.warnings);
  return [...lines.slice(0, start), ...body.lines].join(nl);
}

export const NEW_SONG = `Title: Nieuw liedje
Artist:
Key: C
Capo: 0
Tempo:

[Couplet 1]
C              G
Hier komt de tekst
Am             F
met de akkoorden erboven

[Refrein]
F       G        C
Zo werkt het, zo werkt het
`;
