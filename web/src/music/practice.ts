// Practice helpers, pure: the personal work list ("werklijst") and the next
// gig cue. There is no scheduling: members decide what needs work and tick it
// off. Times are unix seconds; days are the device's local days.

export interface WorkItem {
  id:number; song:number; section:string; note:string; pos:number; created:number; done?:number;
  sheet?:number; collection?:string; change?:string; shapes?:string;
  part?:string; part_label?:string; instrument?:string;
  /** The Leerlijst this item came from (the band's group in the one list); absent: the member's own. */
  learn?:number;
  /** The take moment it came from (M45): the recording and a span on its own timeline, seconds. */
  take?:number; start?:number; end?:number;
}
/** A take moment to practise: a span of the take and the section it falls in ('' when unknown). */
export interface Moment { take:number; start:number; end:number; section:string }
const tenth = (v:number) => Math.round(v*10)/10;
const clockOf = (t:number) => { const s = Math.max(0, Math.round(t)); return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}` };
/** A moment as people say it: whole seconds, "1:37–1:57". */
export const momentSpan = (start:number, end:number) => `${clockOf(Math.floor(start))}–${clockOf(Math.ceil(end))}`;
/**
 * The moment of a take that goes on the werklijst (M45, A2 BC-8: "de brug op
 * 1:42 ging mis"): the loop when one is set; else the section the playhead is
 * in, when the take's timing knows it and it is at most two minutes; else 5 s
 * before to 15 s after the playhead. Null before anything was played: then
 * the song goes on the list as before.
 */
export function takeMoment(take:number, at:number, duration:number, loop:{start:number;end:number}|null,
  spans:readonly {start:number;end:number;name:string}[]): Moment|null {
  const dur = duration > 0 ? duration : Infinity, inSpan = (t:number) => spans.find(s => t >= s.start && t < s.end);
  const cap = (start:number, end:number, section:string): Moment => ({ take, start:tenth(Math.max(0, start)), end:tenth(Math.min(dur, end, start + 600)), section:section.slice(0, 60) });
  if (loop && loop.end - loop.start >= 1) return cap(loop.start, loop.end, inSpan(loop.start + 0.05)?.name ?? '');
  if (!(at > 0.5)) return null;
  const s = inSpan(at);
  if (s && s.end - s.start <= 120) return cap(s.start, s.end, s.name);
  return cap(at - 5, at + 15, s?.name ?? '');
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
 *  compared with anyone), all read from the one list (UX §4ap): klaar (its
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
