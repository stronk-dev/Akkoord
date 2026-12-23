// Set lengths (E89, segment C20): the breaks of a setlist split the evening
// into sets; each set has its length (the songs' Duur:, a medley as the sum of
// its songs, E88) against its own target (45 min unless the band set another),
// and the evening has its music, its breaks and its total. A song without a
// length counts as GUESS seconds and every sum that uses one says how many
// were estimated, so an estimate is never shown as fact. Nothing has to be kept
// up: sets are derived from the breaks, targets are kept per set number and a
// missing one is the default. Pure: no DOM, no i18n.
import { places, type SlotItem } from './medley.ts';
import { GUESS, breakSeconds } from './settimes.ts';

export interface LenItem extends SlotItem { note?: string }

/** One set of the evening. */
export interface SetLen {
  /** 1-based set number. */
  n: number;
  /** Index of the set's first and one past its last item (songs only, breaks outside). */
  start: number;
  end: number;
  /** Song slots (a medley once) and songs. */
  slots: number;
  songs: number;
  /** Planned seconds, estimates included. */
  sec: number;
  /** Songs counted with the estimate. */
  guessed: number;
  /** Target in minutes. */
  target: number;
}
export interface Evening {
  sets: SetLen[];
  /** Music, breaks between the sets and the whole evening, in seconds. */
  music: number;
  breaks: number;
  total: number;
  songs: number;
  guessed: number;
}

export const TARGET = 45;
/** Within this many seconds of the target a set is on target. */
export const SLACK = 180;
export const MAX_SETS = 20;

/** The target of set n (1-based) in minutes. */
export const targetOf = (targets: number[] | undefined, n: number) => {
  const v = targets?.[n - 1];
  return v && v >= 5 && v <= 300 ? Math.round(v) : TARGET;
};

/** Targets with set n's changed; the default is stored as 0 and trailing defaults are dropped. */
export function withTarget(targets: number[] | undefined, n: number, minutes: number): number[] {
  const out = (targets ?? []).slice(0, MAX_SETS).map(v => (v >= 5 && v <= 300 ? Math.round(v) : 0));
  if (n < 1 || n > MAX_SETS) return tidyTargets(out);
  while (out.length < n) out.push(0);
  const m = Math.round(minutes);
  out[n - 1] = m >= 5 && m <= 300 && m !== TARGET ? m : 0;
  return tidyTargets(out);
}
export function tidyTargets(t: number[]): number[] {
  const out = t.slice();
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
}

/**
 * The evening: sets split by breaks (a leading, trailing or repeated break
 * makes no empty set), each with its length and target; secondsOf gives a
 * song's length (0: unknown, counted as GUESS).
 */
export function evening<T extends LenItem>(items: T[], secondsOf: (it: T, i: number) => number, targets?: number[]): Evening {
  const ps = places(items), sets: SetLen[] = [];
  let cur: SetLen | null = null, breaks = 0, pending = 0, lastSlot = -1;
  items.forEach((it, i) => {
    if (it.break || !it.song) {
      if (it.break && sets.length) pending += breakSeconds(it.note);
      if (it.break) cur = null;
      return;
    }
    if (!cur) {
      if (sets.length) breaks += pending;
      pending = 0;
      cur = { n: sets.length + 1, start: i, end: i + 1, slots: 0, songs: 0, sec: 0, guessed: 0, target: targetOf(targets, sets.length + 1) };
      sets.push(cur);
    }
    if (ps[i].slot !== lastSlot) { cur.slots++; lastSlot = ps[i].slot }
    const s = secondsOf(it, i);
    cur.songs++; cur.end = i + 1;
    if (s > 0) cur.sec += s; else { cur.sec += GUESS; cur.guessed++ }
  });
  const music = sets.reduce((a, s) => a + s.sec, 0);
  return { sets, music, breaks, total: music + breaks, songs: sets.reduce((a, s) => a + s.songs, 0), guessed: sets.reduce((a, s) => a + s.guessed, 0) };
}

/** A set against its target: on target within SLACK, else how many seconds too long or too short. */
export function verdict(s: SetLen): { state: 'ok' | 'long' | 'short'; diff: number } {
  const d = s.sec - s.target * 60;
  return Math.abs(d) <= SLACK ? { state: 'ok', diff: d } : { state: d > 0 ? 'long' : 'short', diff: Math.abs(d) };
}

/** Hours and minutes of a length, rounded to the minute. */
export const hm = (sec: number) => { const m = Math.round(sec / 60); return { h: Math.floor(m / 60), m: m % 60, total: m } };
