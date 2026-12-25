// The regelaar's dates on Vandaag (W23, A1 2B): one line per date of the coming week that the viewer may
// manage and that still needs them (startregel.go). Pure: no DOM, no i18n.

/** One date as the start page sends it (startRegel). */
export interface Regel {
  slug: string; band?: string; event: number; day: string; part: string; kind: string; state: string; start?: string; rev: number;
  n: number; names?: string[]; kan: number; maybe: number; niet: number;
  /** Seats without an account or an answer (A2 M39): "+N nog niet binnen". */
  not_in?: number;
  remind?: boolean; reminded?: boolean; confirm?: boolean;
  /** The line-up is played while someone is still silent (M38): Bevestigen goes beside Herinner. */
  complete?: boolean;
  /** Whose standing answer for the date is older than six weeks (M22): asked again through the group link. */
  reask?: string[];
  /** The later dates of the same evening this line also stands for (foldEvenings). */
  also?: Regel[];
}

/** At most this many lines, so Straks keeps its first screen; the rest is one line to Komend. */
export const REGEL_MAX = 3;

/** What the line's button does: Herinner, the day's Herinner already went (a quiet word), Opnieuw vragen (old
 *  standing answers, the date's group link, M22), Bevestigen, or none. */
export function regelAction(r: Regel): 'remind' | 'reminded' | 'reask' | 'confirm' | '' {
  if (r.n > 0) return r.remind ? (r.reminded ? 'reminded' : 'remind') : '';
  if (r.reask?.length) return 'reask';
  return r.confirm ? 'confirm' : '';
}

export type RegelAct = 'confirm' | 'remind' | 'reminded' | 'share' | 'reask';
/** The line's buttons (M38, A2 BC-5): while answers are open, Herinner (once per dagdeel and day) and Delen,
 *  the date's group link that reaches the member who ignores the app (I21); Bevestigen first once the line-up is
 *  complete, on a line for one date. Old standing answers: Opnieuw vragen. Everyone answered a voorstel: Bevestigen. */
export function regelActions(r: Regel): RegelAct[] {
  if (r.n > 0) {
    const out: RegelAct[] = [];
    if (r.confirm && !r.also?.length) out.push('confirm');
    if (r.remind) out.push(r.reminded ? 'reminded' : 'remind');
    out.push('share');
    return out;
  }
  if (r.reask?.length) return ['reask'];
  return r.confirm ? ['confirm'] : [];
}

/** The lines to draw and how many more wait in Komend. Wie antwoordt nog (W55) names the next gig the viewer may
 *  manage; inside this week that gig is one of these lines (it keeps W55's id), so it is always among those shown. */
export function regelRows(rows: Regel[] | undefined, waiting?: { slug: string; event: number }) {
  const list = foldEvenings(rows ?? []);
  const at = waiting ? list.findIndex(r => r.slug === waiting.slug && (r.event === waiting.event || !!r.also?.some(a => a.event === waiting.event))) : -1;
  const shown = at >= REGEL_MAX ? [...list.slice(0, REGEL_MAX - 1), list[at]] : list.slice(0, REGEL_MAX);
  return { shown, more: list.length - shown.length, waitingIn: at >= 0 ? list[at] : undefined };
}

/** How a fully answered voorstel stands: everyone can, or how many of the answers can. */
export function regelStanding(r: Regel): { all: boolean; kan: number; total: number } {
  const total = r.kan + r.maybe + r.niet;
  return { all: total > 0 && r.kan === total, kan: r.kan, total };
}

/** S96 B5 (leader 23 Dec, Q2): availability is per dagdeel, so who still owes an answer owes one for the
 *  evening, and Herinner asks about the evening (the server sends one a day per day part). Dates of one
 *  band's dagdeel that wait for answers fold into the first one's line: one count (everyone either date
 *  still asks, once), one Herinner, and `also` names the later dates. A voorstel everyone answered keeps
 *  its own line: Bevestigen is per date. */
export function foldEvenings(rows: Regel[]): Regel[] {
  const out: Regel[] = [], first = new Map<string, Regel>();
  for (const r of rows) {
    const k = `${r.slug}|${r.day}|${r.part}`, f = first.get(k);
    if (r.n <= 0) { out.push(r); continue }
    if (!f) { const own = { ...r }; first.set(k, own); out.push(own); continue }
    const names = [...(f.names ?? [])];
    for (const n of r.names ?? []) if (!names.includes(n)) names.push(n);
    f.also = [...(f.also ?? []), r];
    f.names = names; f.n = Math.max(f.n, r.n, names.length);
    f.remind = f.remind || r.remind; f.reminded = f.reminded || r.reminded;
  }
  return out;
}
