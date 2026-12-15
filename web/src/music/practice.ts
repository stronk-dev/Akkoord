// Practice queue ("Oefenrij"), pure: which songs and sections to practise
// today, and why. Input is the member's own schedule (server: SM-2 style,
// internal/store/practice.go), their practice log, the band's songs and the
// next gig. Times are unix seconds; days are the device's local days.

import { drillTarget } from './changes.ts';

export const DAY = 86400;

export interface PSong { id: number; title: string; status: string }
export interface PItem { song: number; section: string; due: number; interval: number; ease: number; reps: number; lapses: number; last_at: number; last_rating: number }
export interface PEntry { id?: number; song: number; section: string; kind: 'rating' | 'drill'; rating?: number; change?: string; bpm?: number; count?: number; seconds?: number; at: number }
export interface PGig { day: string; songs: number[]; setlist_name?: string; place?: string }

export interface QueueOpts {
  now: number; // unix seconds
  minutes?: number; // time available; 0/undefined = no cap
  newPerDay?: number; // never-practised songs introduced per day (default 2)
  songMinutes?: number; // estimated time for a whole song (default 6)
  sectionMinutes?: number; // for one section (default 3)
}

export type Why = 'gig' | 'due' | 'overdue' | 'poor' | 'new' | 'oefenen' | 'drill';
export interface QEntry {
  song: number;
  section: string; // '' = whole song
  title: string;
  score: number;
  minutes: number;
  reasons: string[]; // Dutch, for the list
  why: Why[];
}
export interface Queue { items: QEntry[]; more: number; minutes: number }

export const RATINGS: [number, string][] = [[1, 'Opnieuw'], [2, 'Moeilijk'], [3, 'Goed'], [4, 'Makkelijk']];

const pad = (n: number) => String(n).padStart(2, '0');
/** Local calendar day of a unix time: "YYYY-MM-DD". */
export function dayKey(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** Local midnight that starts the day of t. */
export function startOfDay(t: number): number {
  const d = new Date(t * 1000); d.setHours(0, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}
/** Whole days from day a to day b ("YYYY-MM-DD"), DST-proof. */
export function daysBetween(a: string, b: string): number {
  const u = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) };
  return Math.round((u(b) - u(a)) / 864e5);
}
/** The day key n days after a day key. */
export function addDays(k: string, n: number): string {
  const [y, m, d] = k.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function gigLabel(days: number): string {
  return days <= 0 ? 'optreden vandaag' : days === 1 ? 'optreden morgen' : `optreden over ${days} dagen`;
}
/** "morgen", "over 5 dagen", "over 3 weken" for a due time. */
export function dueLabel(due: number, now: number): string {
  const d = daysBetween(dayKey(now), dayKey(due));
  if (d <= 0) return 'vandaag';
  if (d === 1) return 'morgen';
  if (d < 14) return `over ${d} dagen`;
  if (d < 60) return `over ${Math.round(d / 7)} weken`;
  return `over ${Math.round(d / 30)} maanden`;
}
const ago = (days: number) => days < 1 ? 'vandaag' : days < 2 ? 'gisteren' : days < 14 ? `${Math.floor(days)} dagen geleden` : `${Math.round(days / 7)} weken geleden`;

/** How much a coming gig pulls its songs forward: more the closer it is. */
export function gigBoost(days: number): number {
  if (days < 0 || days > 30) return 0;
  return Math.round(40 * (1 - days / 30) + (days <= 7 ? 30 : 0));
}

/** Changes whose latest drill (last 3 weeks) stayed well under target, per song and section. */
export function weakChanges(log: PEntry[], now: number): Map<string, string[]> {
  const last = new Map<string, PEntry>();
  for (const e of log) if (e.kind === 'drill' && e.change && now - e.at < 21 * DAY) {
    const k = `${e.song}|${e.section}|${e.change}`, p = last.get(k);
    if (!p || p.at <= e.at) last.set(k, e);
  }
  const out = new Map<string, string[]>();
  for (const e of last.values()) {
    if ((e.count ?? 0) >= 0.7 * drillTarget(e.bpm ?? 0) * ((e.seconds || 60) / 60)) continue;
    const k = `${e.song}|${e.section}`;
    out.set(k, [...(out.get(k) ?? []), e.change!]);
  }
  return out;
}
const showChange = (c: string) => c.replace('>', ' → ');

/**
 * Today's queue. Due items first (more overdue = higher), boosted when the
 * song is on the next gig's setlist (more the closer the gig), when the band
 * marked it "oefenen", when the last rating was poor, or when a chord change
 * from the song stayed hard in the drill. Never-practised songs come in a few
 * a day. With `minutes`, the queue is cut to what fits.
 */
export function buildQueue(songs: PSong[], items: PItem[], log: PEntry[], gig: PGig | null, o: QueueOpts): Queue {
  const now = o.now, today = dayKey(now), sod = startOfDay(now), eod = startOfDay(sod + DAY + 3600);
  const songMin = o.songMinutes ?? 6, secMin = o.sectionMinutes ?? 3, newPerDay = o.newPerDay ?? 2;
  const gigDays = gig ? daysBetween(today, gig.day) : -1;
  const onGig = new Set(gig && gigDays >= 0 ? gig.songs : []);
  const doneToday = new Set(log.filter(e => e.kind === 'rating' && e.at >= sod).map(e => `${e.song}|${e.section}`));
  const firstSeen = new Map<number, number>();
  for (const e of log) if (!firstSeen.has(e.song) || firstSeen.get(e.song)! > e.at) firstSeen.set(e.song, e.at);
  for (const it of items) if (!firstSeen.has(it.song)) firstSeen.set(it.song, it.last_at);
  const introducedToday = [...firstSeen.values()].filter(t => t >= sod).length;
  const weak = weakChanges(log, now);
  const bySong = new Map<number, PItem[]>();
  for (const it of items) bySong.set(it.song, [...(bySong.get(it.song) ?? []), it]);

  const out: QEntry[] = [], fresh: QEntry[] = [];
  const poorLabel = (r: number) => r === 1 ? 'vorige keer: opnieuw' : 'vorige keer moeilijk';
  for (const s of songs) {
    const its = bySong.get(s.id) ?? [];
    const gigS = onGig.has(s.id), boost = gigS ? gigBoost(gigDays) : 0;
    if (!its.length && !gigS && s.status !== 'oefenen' && s.status !== 'klaar') continue;
    const last = its.reduce((m, i) => Math.max(m, i.last_at), 0);
    const sinceDays = last ? (now - last) / DAY : Infinity;

    // The whole song.
    if (!doneToday.has(`${s.id}|`)) {
      const it = its.find(i => i.section === '');
      const e: QEntry = { song: s.id, section: '', title: s.title, score: 0, minutes: songMin, reasons: [], why: [] };
      let take = false;
      const add = (w: Why, r: string, pts: number) => { e.why.push(w); e.reasons.push(r); e.score += pts };
      if (gigS && boost > 0) {
        add('gig', gigLabel(gigDays), boost);
        // Keep gig songs warm: every few days, daily in the last week.
        if (sinceDays >= Math.max(1, Math.min(4, gigDays / 4))) take = true;
      }
      if (it) {
        if (it.due <= eod) {
          const over = Math.max(0, (now - it.due) / DAY);
          take = true;
          if (over > Math.max(7, it.interval)) add('overdue', `lang niet geoefend (${ago(sinceDays)})`, 50 + Math.min(30, 20 * over / Math.max(1, it.interval)));
          else add('due', 'weer aan de beurt', 50 + Math.min(30, 20 * over / Math.max(1, it.interval)));
          if (it.last_rating <= 2) add('poor', poorLabel(it.last_rating), 12);
        }
      }
      if (s.status === 'oefenen') {
        add('oefenen', 'status: oefenen', 15);
        if (it && sinceDays >= 3) take = true;
      }
      const w = weak.get(`${s.id}|`);
      if (w?.length) { add('drill', `wissel ${showChange(w[0])} nog lastig`, 10); if (sinceDays >= 2) take = true }
      if (!it && !its.length) { add('new', 'nieuw', 30); (gigS && gigDays <= 7 ? out : fresh).push(e) }
      else if (take) out.push(e);
    }

    // Sections with their own ratings or weak changes.
    const secs = new Set([...its.filter(i => i.section).map(i => i.section),
      ...[...weak.keys()].filter(k => k.startsWith(`${s.id}|`) && k !== `${s.id}|`).map(k => k.slice(String(s.id).length + 1))]);
    for (const sec of secs) {
      if (doneToday.has(`${s.id}|${sec}`)) continue;
      const it = its.find(i => i.section === sec);
      const e: QEntry = { song: s.id, section: sec, title: s.title, score: Math.round(boost / 2), minutes: secMin, reasons: [], why: [] };
      let take = false;
      if (it && it.due <= eod) {
        const over = Math.max(0, (now - it.due) / DAY);
        take = true; e.why.push('due'); e.reasons.push('weer aan de beurt');
        e.score += 45 + Math.min(30, 20 * over / Math.max(1, it.interval));
        if (it.last_rating <= 2) { e.why.push('poor'); e.reasons.push(poorLabel(it.last_rating)); e.score += 20 }
      }
      const w = weak.get(`${s.id}|${sec}`);
      if (w?.length && (!it || (now - it.last_at) >= DAY)) { take = true; e.why.push('drill'); e.reasons.push(`wissel ${showChange(w[0])} nog lastig`); e.score += 25 }
      if (take && boost > 0) { e.why.unshift('gig'); e.reasons.unshift(gigLabel(gigDays)) }
      if (take) out.push(e);
    }
  }
  const byScore = (a: QEntry, b: QEntry) => b.score - a.score || a.title.localeCompare(b.title) || a.section.localeCompare(b.section);
  fresh.sort(byScore);
  out.push(...fresh.slice(0, Math.max(0, newPerDay - introducedToday)));
  out.sort(byScore);
  for (const e of out) e.score = Math.round(e.score);
  if (!o.minutes) return { items: out, more: 0, minutes: out.reduce((n, e) => n + e.minutes, 0) };
  const kept: QEntry[] = [];
  let t = 0;
  for (const e of out) if (!kept.length || t + e.minutes <= o.minutes) { kept.push(e); t += e.minutes }
  return { items: kept, more: out.length - kept.length, minutes: t };
}

// ---------- log: calendar and streak (light, no guilt) ----------

export interface LogDay { day: string; ratings: number; drills: number; minutes: number }

/** Per local day: how many ratings and drills, and minutes (drill time + rating time). */
export function logDays(log: PEntry[]): Map<string, LogDay> {
  const m = new Map<string, LogDay>();
  for (const e of log) {
    const k = dayKey(e.at), d = m.get(k) ?? { day: k, ratings: 0, drills: 0, minutes: 0 };
    if (e.kind === 'rating') d.ratings++; else d.drills++;
    d.minutes += (e.seconds ?? 0) / 60;
    m.set(k, d);
  }
  return m;
}

/** Days in a row with any practice, up to today (or yesterday, if today is still open). */
export function streak(log: PEntry[], now: number): number {
  const days = logDays(log);
  let k = dayKey(now);
  if (!days.has(k)) k = addDays(k, -1);
  let n = 0;
  while (days.has(k)) { n++; k = addDays(k, -1) }
  return n;
}

/** Weeks of days (Monday first) ending with the week of now, oldest first. */
export function calendar(log: PEntry[], now: number, weeks = 12): (LogDay & { future: boolean })[][] {
  const days = logDays(log), today = dayKey(now);
  const dow = (new Date(now * 1000).getDay() + 6) % 7; // 0 = Monday
  let k = addDays(today, -dow - 7 * (weeks - 1));
  const out: (LogDay & { future: boolean })[][] = [];
  for (let w = 0; w < weeks; w++) {
    const row: (LogDay & { future: boolean })[] = [];
    for (let d = 0; d < 7; d++, k = addDays(k, 1)) row.push({ ...(days.get(k) ?? { day: k, ratings: 0, drills: 0, minutes: 0 }), future: k > today });
    out.push(row);
  }
  return out;
}
