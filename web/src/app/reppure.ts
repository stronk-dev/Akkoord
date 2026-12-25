// Pure helpers for repertoire answers (repertoire.ts, DESIGN §10.12):
// reading a pasted list of songs, and the words of a fraction. No DOM.
import { t as uiText } from './i18n.ts';

export interface TuneIn { title: string; artist: string }

/** One song per line, "Titel - Artiest" (also –, —, a tab, ";" or " door "/" by ").
 *  Numbering ("1.", "01)") and bullets go. Lines without an artist come back
 *  in bad, so the person sees what was skipped. */
export function parseTunes(text: string): { songs: TuneIn[]; bad: string[] } {
  const songs: TuneIn[] = [], bad: string[] = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/^\s*(?:[-*•·]|\d{1,3}[.)]|\d{1,3}\s+-)\s*/, '').trim();
    if (!line) continue;
    const m = /^(.+?)\s*(?:\t|\s[-–—]\s|;|\s(?:door|by)\s)\s*(.+)$/i.exec(line);
    if (!m || !m[1].trim() || !m[2].trim()) { bad.push(line); continue }
    songs.push({ title: m[1].trim(), artist: m[2].trim() });
  }
  return { songs, bad };
}

/** "kent 9 van de 14" (a setlist) or "kent 9 van jullie 14" (the band's songs). */
export function knowsText(k: { known: number; of: number }, jullie = false) {
  return uiText(jullie ? 'uiAgenda.kentVanJullie' : 'uiAgenda.kentVanDe', { known: k.known, of: k.of });
}
