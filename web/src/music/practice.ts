// Practice helpers, pure: the personal work list ("werklijst") and the next
// gig cue. There is no scheduling: members decide what needs work and tick it
// off. Times are unix seconds; days are the device's local days.

export interface WorkItem {
  id:number; song:number; section:string; note:string; pos:number; created:number; done?:number;
  sheet?:number; collection?:string; change?:string; shapes?:string;
  part?:string; part_label?:string; instrument?:string;
  /** The Leerlijst this item came from (the band's group in the one list); absent: the member's own. */
  learn?:number;
}
/** A drill (no score: what was drilled, from which bron, at which tempo). shapes: vorm keys (music/vorm.ts), '' on rows from before vormen. */
export interface Drill { id?: number; song: number; sheet?: number; section: string; kind?: 'drill' | 'reeks' | 'mix'; change: string; shapes: string; bpm?: number; count?: number; seconds: number; at: number }
export interface PGig { day: string; songs: number[]; setlist_name?: string; place?: string; start?: string }

const pad = (n: number) => String(n).padStart(2, '0');
/** Local calendar day of a unix time: "YYYY-MM-DD". */
export function dayKey(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** Whole days from day a to day b ("YYYY-MM-DD"), DST-proof. */
export function daysBetween(a: string, b: string): number {
  const u = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) };
  return Math.round((u(b) - u(a)) / 864e5);
}

export function gigLabel(days: number): string {
  return days <= 0 ? 'optreden vandaag' : days === 1 ? 'optreden morgen' : `optreden over ${days} dagen`;
}

/** The cue for a song on the list: "optreden over N dagen" when the next gig's setlist has it, else ''. A label only: it never reorders. */
export function gigCue(song: number, gig: PGig | null, now: number): string {
  if (!gig || !gig.songs.includes(song)) return '';
  const d = daysBetween(dayKey(now), gig.day);
  return d < 0 ? '' : gigLabel(d);
}

/** Open items in the member's order, and done ones, latest first. */
export function splitWork(items: WorkItem[]): { open: WorkItem[]; done: WorkItem[] } {
  const open = items.filter(i => !i.done).sort((a, b) => a.pos - b.pos || a.id - b.id);
  const done = items.filter(i => i.done).sort((a, b) => b.done! - a.done! || b.id - a.id);
  return { open, done };
}

/** The open ids after moving one up (-1) or down (+1); unchanged at the ends. */
export function moveId(ids: number[], id: number, dir: -1 | 1): number[] {
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const out = [...ids];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** The note for a change put on the list from the Wisseltrainer. */
export const changeNote = (change: string) => `wissel ${change.replace('>', ' → ')}`;

/** How far one song is for a gig, from the member's own ticks only (never
 *  compared with anyone), all read from the one list (UX §4ak): klaar (its
 *  Leerlijst item ticked, or every item of the song done), leren (on the
 *  Leerlijst, not ticked), werk (open on the own werklijst) or open (not on
 *  the list yet). */
export type Ready = 'klaar' | 'leren' | 'werk' | 'open';
export function readiness(songs: number[], work: WorkItem[]): { song: number; state: Ready }[] {
  const out: { song: number; state: Ready }[] = [];
  for (const song of new Set(songs)) {
    const l = work.find(x => x.learn && x.song === song);
    if (l) { out.push({ song, state: l.done ? 'klaar' : 'leren' }); continue }
    const mine = work.filter(w => w.song === song);
    out.push({ song, state: mine.some(w => !w.done) ? 'werk' : mine.length ? 'klaar' : 'open' });
  }
  return out;
}
