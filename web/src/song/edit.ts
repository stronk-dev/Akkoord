// Edits on song source text. The text stays the source of truth: these
// functions rewrite it, they never edit parsed structures.

import { isChordLine, prefersFlats, transposeKey, transposeLine } from './chord.ts';
import { transposeTabLines, type TabOptions } from './tabs.ts';
import { parseTuning } from '../music/tuning.ts';
import { isTabLine, isHeaderLine, parseSong, rowOf } from './parse.ts';
import { transposePair } from './anchor.ts';

// Stable Status: values for song source and revisions. The interface names
// are independent, including the newer Dutch display label for 'oefenen'.
export const STATUSES = [
  ['suggestie', 'Suggestie'], ['uitzoeken', 'Uitzoeken'], ['oefenen', 'Oefenen'],
  ['klaar', 'Klaar'], ['nietmeer', 'Niet meer'],
] as const;
export const statusLabel = (s: string) => STATUSES.find(x => x[0] === s)?.[1] ?? s;
/** A Status: value from the text, as a funnel status (Dutch or English). */
export function statusFromText(v = ''): string | null {
  const t = v.trim().toLowerCase();
  if (!t) return null;
  if (/^(suggestie|voorstel|suggestion|idee|idea|nieuw|new|proberen|try)/.test(t)) return 'suggestie';
  if (/^(uitzoeken|todo|to do|draft|concept|wip)/.test(t)) return 'uitzoeken';
  if (/^(oefenen|instuderen|repeteren|practi[cs]e|rehears)/.test(t)) return 'oefenen';
  if (/^(klaar|af|speelklaar|done|ready|gig ?ready)/.test(t)) return 'klaar';
  if (/^(niet ?meer|retired|archie[fv]|archived|gestopt|dropped)/.test(t)) return 'nietmeer';
  return null;
}

const HEADER = { test: isHeaderLine };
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

/** Source rows of chord lines that sit over a lyric line (pairs), as the parser pairs them. */
export function pairRows(src: string): Set<number> {
  const out = new Set<number>();
  for (const s of parseSong(src).sections)
    for (const l of s.lines) if (l.kind === 'pair') { const r = rowOf.get(l); if (r !== undefined) out.add(r) }
  return out;
}

/**
 * Transpose the chord lines among lines[from..to) in place. A chord line over a
 * lyric keeps every chord on its syllable (the lyric widens at a word boundary
 * when a name grows, see anchor.ts); its lyric row may be lines[to]. Chord-only
 * lines keep their columns as before. fill: view-only padding (never saved).
 */
export function transposeRows(lines: string[], from: number, to: number, semis: number, flats: boolean | null, pairs: Set<number>, fill?: string) {
  for (let i = from; i < to; i++) {
    const l = lines[i];
    if (HEADER.test(l) || isTabLine(l) || !isChordLine(l)) continue;
    if (pairs.has(i) && i + 1 < lines.length) {
      const x = (s: string) => s.replace(/\t/g, '    ');
      [lines[i], lines[i + 1]] = transposePair(x(l), x(lines[i + 1]), semis, flats, fill);
      i++;
    } else lines[i] = transposeLine(l, semis, flats).replace(/\s+$/, '');
  }
}

/**
 * Transpose every chord line, the Key: line and the tab staves, keeping
 * chord/lyric alignment. Tab warnings (a bar shifted an octave) go to warnings.
 * opts.fill: for derived views only, pad lyrics with this character (also
 * inside words) so no chord ever leaves its syllable.
 */
export function transposeSource(src: string, semis: number, warnings: string[] = [], opts: { fill?: string } = {}): string {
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
  transposeRows(lines, start, lines.length, semis, flats, pairRows(lines.join('\n')), opts.fill);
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
