// The regelaar's dates on Vandaag (W23, A1 2B): one line per date of the coming week that the viewer may
// manage and that still needs them (startregel.go). Pure: no DOM, no i18n.

/** One date as the start page sends it (startRegel). */
export interface Regel {
  slug: string; band?: string; event: number; day: string; part: string; kind: string; state: string; start?: string; rev: number;
  n: number; names?: string[]; kan: number; maybe: number; niet: number;
  remind?: boolean; reminded?: boolean; confirm?: boolean;
}

/** At most this many lines, so Straks keeps its first screen; the rest is one line to Komend. */
export const REGEL_MAX = 3;

/** What the line's button does: Herinner, the day's Herinner already went (a quiet word), Bevestigen, or none. */
export function regelAction(r: Regel): 'remind' | 'reminded' | 'confirm' | '' {
  if (r.n > 0) return r.remind ? (r.reminded ? 'reminded' : 'remind') : '';
  return r.confirm ? 'confirm' : '';
}

/** The lines to draw and how many more wait in Komend. Wie antwoordt nog (W55) names the next gig the viewer may
 *  manage; inside this week that gig is one of these lines (it keeps W55's id), so it is always among those shown. */
export function regelRows(rows: Regel[] | undefined, waiting?: { slug: string; event: number }) {
  const list = rows ?? [];
  const at = waiting ? list.findIndex(r => r.slug === waiting.slug && r.event === waiting.event) : -1;
  const shown = at >= REGEL_MAX ? [...list.slice(0, REGEL_MAX - 1), list[at]] : list.slice(0, REGEL_MAX);
  return { shown, more: list.length - shown.length, waitingIn: at >= 0 ? list[at] : undefined };
}

/** How a fully answered voorstel stands: everyone can, or how many of the answers can. */
export function regelStanding(r: Regel): { all: boolean; kan: number; total: number } {
  const total = r.kan + r.maybe + r.niet;
  return { all: total > 0 && r.kan === total, kan: r.kan, total };
}
