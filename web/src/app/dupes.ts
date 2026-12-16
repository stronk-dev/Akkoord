// Likely duplicate songs (Samenvoegen als versies, DESIGN §4b): the same
// title, case, accents, punctuation and spacing aside, ideally by the same
// artist. Pure; the Liedjes list and the song page suggest a merge from it.

export interface DupeSong { id: number; title: string; artist: string }
export interface DupeGroup { ids: number[]; title: string; how: 'title+artist' | 'title' }

/** Lower case, accents off, punctuation out, one space between words. */
export function norm(s: string): string {
  return (s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' en ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Groups of two or more songs with the same normalised title. how: their
 *  normalised artists are all the same (or unknown), or only the title is. */
export function dupeGroups(songs: DupeSong[]): DupeGroup[] {
  const by = new Map<string, DupeSong[]>();
  for (const s of songs) {
    const k = norm(s.title);
    if (!k) continue;
    by.set(k, [...(by.get(k) ?? []), s]);
  }
  const out: DupeGroup[] = [];
  for (const g of by.values()) {
    if (g.length < 2) continue;
    const artists = new Set(g.map(s => norm(s.artist)).filter(Boolean));
    out.push({ ids: g.map(s => s.id).sort((a, b) => a - b), title: g[0].title, how: artists.size <= 1 ? 'title+artist' : 'title' });
  }
  return out.sort((a, b) => (a.how === b.how ? a.title.localeCompare(b.title, 'nl') : a.how === 'title+artist' ? -1 : 1));
}

/** The key a dismissed suggestion is remembered by. */
export const dupeKey = (ids: number[]) => [...ids].sort((a, b) => a - b).join('-');
