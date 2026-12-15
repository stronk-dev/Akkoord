/**
 * How a chapter (a song segment of a session) or a published take is named
 * (DESIGN §9, UX §4d). A segment has an optional link to a band song and a
 * free title, and the two mean different things:
 *
 * - Linked to a band song: the name is the song's title, live (a rename
 *   follows), and the segment's own title is a subtitle: "eerste poging",
 *   "warming-up", "na de pauze". A title equal to the song's title (older
 *   data, or a link made before this rule) is no subtitle, and a title that
 *   starts with the song's title plus a separator ("Mr Magic: warmup",
 *   "Mr Magic (warmup)") gives what follows.
 * - Not linked (a cover played off the list, a jam): the title is the name
 *   ("Superstition"); without one, a fallback ("Zonder titel · 12:34").
 *
 * Pure: no DOM. The server mirrors it in Go (store.TakeName); keep the two
 * in step (testdata-free, both have unit tests over the same cases).
 */

export interface Named { title?: string; song?: number }
export interface TakeName { title: string; subtitle: string }

const SEP = /^[\s:·\-–—,/|(]+/;

/** The subtitle a free title gives next to the song's title ('' when it only repeats it). */
export function subtitleOf(title: string, songTitle: string): string {
  const t = (title ?? '').trim(), s = (songTitle ?? '').trim();
  if (!t) return '';
  if (!s) return t;
  const lt = t.toLocaleLowerCase('nl'), ls = s.toLocaleLowerCase('nl');
  if (lt === ls) return '';
  if (lt.startsWith(ls)) {
    const rest = t.slice(s.length), m = rest.match(SEP);
    if (m) {
      let sub = rest.slice(m[0].length).trim();
      if (m[0].includes('(')) sub = sub.replace(/\)\s*$/, '').trim();
      return sub;
    }
  }
  return t;
}

/**
 * The name of chapter (or take chapter) c: { title, subtitle }.
 * songTitle(id) gives a band song's current title ('' when unknown: then the
 * segment counts as not linked for naming). fallback names an untitled,
 * unlinked one ("Zonder titel" by default; callers add a time).
 */
export function takeName(c: Named, songTitle: (id: number) => string | undefined, fallback = 'Zonder titel'): TakeName {
  const own = (c.title ?? '').trim();
  const st = c.song ? (songTitle(c.song) ?? '').trim() : '';
  if (st) return { title: st, subtitle: subtitleOf(own, st) };
  return { title: own || fallback, subtitle: '' };
}

/** One line: "Mr Magic · warmup" (for places with room for one string only). */
export const takeLine = (n: TakeName) => n.subtitle ? `${n.title} · ${n.subtitle}` : n.title;
