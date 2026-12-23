import { t as uiText } from './i18n.ts';
// Played log ("Gespeeld") and band stats: pure functions over the log, no DOM.
// The log is a list of frozen snapshots (see internal/store/played.go), so
// titles here are what the song was called when it was played.

import { parseSong, parseClock } from '../song/parse.ts';

export type Kind = 'optreden' | 'repetitie' | 'studio';
export interface PerformanceDetail {
  note?: string;
  segue?: 'door' | 'stop';
}
export function performanceText(item: PlayedItem, next?: PlayedItem): string {
  const d = item.performance;
  if (!d) return '';
  const transition = next && d.segue ? (d.segue === 'door' ? `${uiText('uiAgenda.doorNaar')} ` : `${uiText('uiAgenda.stopVoor')} `) + next.title : '';
  return [transition, d.note].filter(Boolean).join(' · ');
}

// Match each actual play to one planned occurrence. Prefer a specific
// arrangement over the next available repeat of that song.
export function unplayed(plan: PlayedItem[], actual: PlayedItem[]) {
  const remaining = new Set(plan);
  for (const row of actual) {
    const choices = [...remaining].filter(p => p.song && p.song === row.song);
    const exact = choices.find(p => (!p.version || p.version === row.version)
      && (p.transpose ?? 0) === (row.transpose ?? 0) && (p.capo ?? null) === (row.capo ?? null));
    if (choices.length) remaining.delete(exact ?? choices[0]);
  }
  return [...remaining];
}

/** What Gespeeld proposes as played for a night with a set (S55): the set's
 *  songs without those skipped tonight on Podium (Overslaan). A song on the
 *  set twice and skipped is left out both times: the stage reports songs,
 *  not slots. The skipped stay in the plan, so they show as not played. */
export function playedProposal<T extends PlayedItem>(plan: T[], skipped: readonly number[]): T[] {
  const out = new Set(skipped);
  return plan.filter(p => !p.song || !out.has(p.song));
}

// The object identity of each occurrence distinguishes adjacent repeats.
// A transition is about two neighbours. Never move it onto a different pair.
export function changedTransitions<T extends PlayedItem>(before: T[], after: T[]): T[] {
  return before.filter((row,i) => {
    const j = after.indexOf(row);
    return !!row.performance?.segue && j >= 0 && after[j+1] !== before[i+1];
  });
}

/** song 0: not a band song ("los nummer"), logged by title. take: that night's take (derived on read). */
export interface PlayedItem { song: number; version?: number; revision?: number; title: string; artist?: string; key?: string; transpose?: number; capo?: number; take?: number; performance?: PerformanceDetail }
/** auto: the songs come from the night's recording; recorded: how many songs it holds (event entries). */
export interface Played { id: number; day: string; kind: Kind; place: string; note: string; setlist?: number; setlist_name?: string; event?: number; created_by?: string; rev: number; items: PlayedItem[]; auto?: boolean; recorded?: number }
export interface SongLite { id: number; title: string; status: string; key?: string }

/** Whole months between two YYYY-MM-DD days (b after a), by calendar date. */
export function monthsBetween(a: string, b: string): number {
  const [ya, ma, da] = a.split('-').map(Number), [yb, mb, db] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma) - (db < da ? 1 : 0);
}

/** "m:ss" (or "62s") -> seconds; 0 when unknown. */
export function durationOf(body: string): number {
  return Math.round(parseClock(parseSong(body).meta.duration || '') ?? 0);
}

export interface Occurrence { event?: number; id: number; day: string; kind: Kind; place: string; setlist_name: string; details: string[] }
export interface SongHistory { gigs: number; rehearsals: number; last: Occurrence | null; lastGig: Occurrence | null; occurrences: Occurrence[] }

/** One song's history; a song played twice in one entry counts once. */
export function songHistory(log: Played[], id: number): SongHistory {
  const occ: Occurrence[] = [];
  for (const p of log) {
    const its = p.items.filter(i => i.song === id);
    if (its.length) {
      const details = p.items.flatMap((it,i) => {
        if (it.song !== id) return [];
        const text = performanceText(it, p.items[i+1]);
        return text ? [`${i+1}. ${text}`] : [];
      });
      occ.push({ ...(p.event ? {event:p.event}:{}), id: p.id, day: p.day, kind: p.kind, place: p.place, setlist_name: p.setlist_name ?? '', details });
    }
  }
  occ.sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id);
  return {
    gigs: occ.filter(o => o.kind === 'optreden').length,
    rehearsals: occ.filter(o => o.kind === 'repetitie').length,
    last: occ[0] ?? null,
    lastGig: occ.find(o => o.kind === 'optreden') ?? null,
    occurrences: occ,
  };
}

// One beat per evening. A rehearsal and a gig on the same day share
// that beat, with the gig accent only for songs played at the gig.
export type RhythmBeat = { kind: 'note' | 'gig' } | { kind: 'rest'; count: number };
export function rhythms(log: readonly Played[], n = 8): Map<number, RhythmBeat[]> {
  const evenings = [...new Set(log.map(p => p.day))].sort().reverse().slice(0, Math.max(0, n)).reverse();
  const byDay = new Map(evenings.map(day => [day, new Map<number, boolean>()]));
  const songs = new Set([0]); // zero is the shared all-rest pattern for every other song
  for (const p of log) {
    const day = byDay.get(p.day);
    if (!day) continue;
    for (const i of p.items) if (i.song) {
      songs.add(i.song);
      day.set(i.song, p.kind === 'optreden' || !!day.get(i.song));
    }
  }
  const map = new Map<number, RhythmBeat[]>();
  for (const song of songs) {
    const beats: RhythmBeat[] = [];
    let rests = 0;
    const flush = () => {
      if (rests >= 3) beats.push({ kind: 'rest', count: rests });
      else for (let i = 0; i < rests; i++) beats.push({ kind: 'rest', count: 1 });
      rests = 0;
    };
    for (const day of byDay.values()) {
      if (!day.has(song)) { rests++; continue }
      flush();
      beats.push({ kind: day.get(song) ? 'gig' : 'note' });
    }
    flush();
    map.set(song, beats);
  }
  return map;
}

export function rhythm(log: readonly Played[], song: number, n = 8): RhythmBeat[] {
  const map = rhythms(log, n);
  return map.get(song) ?? map.get(0)!;
}

/** Song id -> last day played (any kind). */
export function lastPlayed(log: Played[]): Map<number, string> {
  const m = new Map<number, string>();
  for (const p of log) for (const it of p.items) if (it.song && (m.get(it.song) ?? '') < p.day) m.set(it.song, p.day);
  return m;
}

/** Song id -> on how many nights it was played and the last day: the quiet line under each Liedjes row. */
export function playSummary(log: Played[]): Map<number, { n: number; last: string }> {
  const m = new Map<number, { n: number; last: string }>();
  for (const p of log) for (const song of new Set(p.items.map(i => i.song).filter(Boolean))) {
    const x = m.get(song) ?? { n: 0, last: '' };
    m.set(song, { n: x.n + 1, last: x.last < p.day ? p.day : x.last });
  }
  return m;
}
/** Whether a song last played on `last` counts as "lang niet gespeeld" on `today`. */
export const longAgo = (last: string, today: string, months: number) => monthsBetween(last, today) >= months;

/**
 * "Lang niet gespeeld": songs last played `months` or more ago, plus Klaar
 * songs never played. Never-played first, then the longest ago.
 */
export function staleSongs<S extends SongLite>(songs: S[], log: Played[], today: string, months = 6): { song: S; last: string | null }[] {
  const last = lastPlayed(log);
  return songs.map(song => ({ song, last: last.get(song.id) ?? null }))
    .filter(x => x.last ? monthsBetween(x.last, today) >= months : x.song.status === 'klaar')
    .sort((a, b) => (a.last ?? '').localeCompare(b.last ?? '') || a.song.title.localeCompare(b.song.title, 'nl'));
}

/** What counts as "the same song": a band song by id, a los nummer by its title (case aside). */
export const songKey = (i: PlayedItem) => i.song ? `#${i.song}` : `t:${i.title.trim().toLowerCase()}`;

/** song 0: a los nummer, counted as a one-off by its title. */
export interface Count { song: number; title: string; n: number; nights: number; last: string }
/** Play counts per song, optionally only gigs or rehearsals; title is the latest snapshot.
 *  n counts every time it was played (a rehearsal entry filled from the recording lists each
 *  take: three run-throughs are three); nights counts the entries it was in. */
export function counts(log: Played[], kind?: Kind): Count[] {
  const m = new Map<string, Count>();
  for (const p of [...log].sort((a, b) => a.day.localeCompare(b.day))) {
    if (kind && p.kind !== kind) continue;
    for (const k of new Set(p.items.map(songKey))) {
      const its = p.items.filter(i => songKey(i) === k), it = its[0];
      const c = m.get(k) ?? { song: it.song, title: it.title, n: 0, nights: 0, last: '' };
      c.n += its.length; c.nights++; c.title = it.title; c.last = p.day;
      m.set(k, c);
    }
  }
  return [...m.values()];
}
export function mostPlayed(log: Played[], n = 10, kind?: Kind): Count[] {
  return counts(log, kind).sort((a, b) => b.n - a.n || b.nights - a.nights || b.last.localeCompare(a.last) || a.title.localeCompare(b.title, 'nl')).slice(0, n);
}
/** Current songs played the fewest times (at least once), live by default. */
export function leastPlayed(log: Played[], songs: SongLite[], n = 5, kind: Kind | undefined = 'optreden'): Count[] {
  const ids = new Set(songs.map(s => s.id));
  return counts(log, kind).filter(c => ids.has(c.song)).sort((a, b) => a.n - b.n || a.last.localeCompare(b.last)).slice(0, n);
}
/** Current songs never played at a gig; Klaar first. */
export function neverLive<S extends SongLite>(songs: S[], log: Played[]): S[] {
  const live = new Set(log.filter(p => p.kind === 'optreden').flatMap(p => p.items.map(i => i.song)));
  const rank: Record<string, number> = { klaar: 0, oefenen: 1, uitzoeken: 2, suggestie: 3, nietmeer: 4 };
  return songs.filter(s => !live.has(s.id)).sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || a.title.localeCompare(b.title, 'nl'));
}

/** Gigs per month for the `n` months up to and including today's. */
export function gigsPerMonth(log: Played[], today: string, n = 12): { month: string; n: number }[] {
  let [y, m] = today.split('-').map(Number);
  const out: { month: string; n: number }[] = [];
  for (let i = 0; i < n; i++) {
    out.unshift({ month: `${y}-${String(m).padStart(2, '0')}`, n: 0 });
    if (--m === 0) { m = 12; y-- }
  }
  for (const p of log) if (p.kind === 'optreden') { const o = out.find(x => x.month === p.day.slice(0, 7)); if (o) o.n++ }
  return out;
}

/** Average gig: songs per set and, where every song has a Duur:, minutes. */
export function averageSet(log: Played[], duration: (id: number) => number): { songs: number; minutes: number | null; gigs: number } {
  const gigs = log.filter(p => p.kind === 'optreden' && p.items.length);
  if (!gigs.length) return { songs: 0, minutes: null, gigs: 0 };
  const songs = gigs.reduce((a, p) => a + p.items.length, 0) / gigs.length;
  const timed = gigs.filter(p => p.items.every(i => duration(i.song) > 0));
  const minutes = timed.length ? timed.reduce((a, p) => a + p.items.reduce((s, i) => s + duration(i.song), 0), 0) / timed.length / 60 : null;
  return { songs, minutes, gigs: gigs.length };
}

export interface Tally { name: string; n: number }
const tally = (xs: string[]): Tally[] => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'nl'));
};
/** Keys and chords across the repertoire: each song counts once per key/chord. */
export function repertoire(bodies: string[]): { keys: Tally[]; chords: Tally[]; noKey: number } {
  const keys: string[] = [], chords: string[] = [];
  let noKey = 0;
  for (const b of bodies) {
    const s = parseSong(b), k = (s.meta.key || '').trim();
    if (k) keys.push(k); else noKey++;
    chords.push(...new Set(s.chords));
  }
  return { keys: tally(keys), chords: tally(chords), noKey };
}

export interface Year { year: number; gigs: number; rehearsals: number; songs: number; plays: number; places: number; top: Count | null; firstGig: string | null }
export function yearSummary(log: Played[], year: number): Year {
  const ys = log.filter(p => p.day.startsWith(year + '-'));
  const gigs = ys.filter(p => p.kind === 'optreden');
  const top = mostPlayed(ys, 1)[0] ?? null;
  return {
    year, gigs: gigs.length, rehearsals: ys.length - gigs.length,
    songs: new Set(ys.flatMap(p => p.items.map(songKey))).size,
    plays: ys.reduce((a, p) => a + p.items.length, 0),
    places: new Set(gigs.map(p => p.place.trim().toLowerCase()).filter(Boolean)).size,
    top, firstGig: gigs.map(p => p.day).sort()[0] ?? null,
  };
}

export interface Achievement { id: string; label: string; done: boolean; day?: string }
/** A few quiet milestones, no more. */
export function achievements(log: Played[], songCount: number): Achievement[] {
  const gigs = log.filter(p => p.kind === 'optreden').map(p => p.day).sort();
  return [
    { id: 'first', label: uiText('uiAgenda.eersteOptreden'), done: gigs.length > 0, day: gigs[0] },
    { id: 'ten', label: '10 optredens', done: gigs.length >= 10, day: gigs[9] },
    { id: 'fifty', label: uiText('uiAgenda.n50Liedjes'), done: songCount >= 50 },
  ];
}
