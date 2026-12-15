// Edits on song source text. The text stays the source of truth: these
// functions rewrite it, they never edit parsed structures.

import { isChordLine, prefersFlats, transposeKey, transposeLine } from './chord.ts';

const HEADER = /^\s*\[[^\]]{1,60}\]\s*$/;
const KEY = /^(\s*key\s*:\s*)(\S+)(.*)$/i;

/** Transpose every chord line and the Key: line, keeping chord/lyric alignment. */
export function transposeSource(src: string, semis: number): string {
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
    if (!HEADER.test(lines[i]) && isChordLine(lines[i])) lines[i] = transposeLine(lines[i], semis, flats).replace(/\s+$/, '');
  return lines.join(nl);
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
