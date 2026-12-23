import { t as msg, tn } from './i18n.ts';
// Set times (pure): the gig's running order computed from the setlist (each
// song's Duur:, a break's minutes from its note) and the set clock on stage
// ("nog 12 min tot pauze", over or under against the plan).

/** One setlist entry: a song with its length in seconds (0: unknown), or a break.
 *  skip: skipped for tonight on stage (E90): it keeps its place in the order but takes no time. */
export type PlanIn = { song: true; title: string; seconds: number; skip?: boolean } | { song: false; note?: string };

export interface PlanItem {
  kind: 'song' | 'break';
  title: string;
  /** Planned start, seconds after the first set starts. */
  at: number;
  /** Planned length in seconds (a song without Duur: counts as `guess`). */
  dur: number;
  guessed: boolean;
  set: number; // 1-based set number (a break belongs to the set before it)
}
export interface SetBlock { n: number; at: number; dur: number; songs: number; guessed: number }
export interface Plan { items: PlanItem[]; sets: SetBlock[]; breaks: { at: number; dur: number }[]; total: number }

export const GUESS = 240; // a song without Duur: (4 min)
export const BREAK = 15 * 60; // a break without minutes in its note

/** Minutes in a break's note: "15 min", "20 minuten", "pauze 10'", "½ uur". */
export function breakSeconds(note = ''): number {
  const n = note.toLowerCase();
  if (/(?:half|½)\s*uur/.test(n)) return 1800;
  const u = /(\d+(?:[.,]\d+)?)\s*(?:uur|u)\b/.exec(n);
  if (u) return Math.round(parseFloat(u[1].replace(',', '.')) * 3600);
  const m = /(\d{1,3})\s*(?:min|minuten|m\b|'|′)/.exec(n) ?? /^\s*(\d{1,3})\s*$/.exec(n);
  return m ? +m[1] * 60 : BREAK;
}

/** The running order: songs back to back (plus `gap` s between songs), breaks split sets. */
export function plan(entries: PlanIn[], gap = 0): Plan {
  const items: PlanItem[] = [], sets: SetBlock[] = [], breaks: Plan['breaks'] = [];
  let t = 0, n = 1, cur: SetBlock = { n: 1, at: 0, dur: 0, songs: 0, guessed: 0 };
  for (const e of entries) {
    if (!e.song) {
      if (cur.songs) { cur.dur = t - cur.at; sets.push(cur) }
      const dur = breakSeconds(e.note);
      items.push({ kind: 'break', title: msg('context.pause'), at: t, dur, guessed: false, set: n });
      breaks.push({ at: t, dur });
      t += dur;
      if (cur.songs) n++;
      cur = { n, at: t, dur: 0, songs: 0, guessed: 0 };
      continue;
    }
    if (e.skip) { items.push({ kind: 'song', title: e.title, at: t, dur: 0, guessed: false, set: n }); continue }
    if (cur.songs && gap) t += gap;
    const guessed = !(e.seconds > 0), dur = guessed ? GUESS : e.seconds;
    items.push({ kind: 'song', title: e.title, at: t, dur, guessed, set: n });
    cur.songs++; if (guessed) cur.guessed++;
    t += dur;
  }
  if (cur.songs) { cur.dur = t - cur.at; sets.push(cur) }
  // A break at the very end is not a break between sets.
  while (items.length && items[items.length - 1].kind === 'break') { items.pop(); breaks.pop() }
  const last = items[items.length - 1];
  return { items, sets, breaks, total: last ? last.at + last.dur : 0 };
}

/** "HH:MM" + seconds → "HH:MM" (wraps past midnight). */
export function clockAt(start: string, seconds: number): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(start);
  if (!m) return '';
  const min = Math.round((+m[1] * 60 + +m[2]) + seconds / 60);
  const d = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(d / 60)).padStart(2, '0')}:${String(d % 60).padStart(2, '0')}`;
}

/** A wall-clock "HH:MM" of the gig in the reader's locale ("18:00", "6:00 pm"); '' when it is no clock time. */
export function localClock(hhmm: string, loc: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m || +m[1] > 23 || +m[2] > 59) return '';
  return new Date(2000, 0, 1, +m[1], +m[2]).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
}

/** Whole minutes, rounded: 2880 s → "48 min". */
export const mins = (s: number) => `${Math.round(s / 60)} min`;

export type Cue = 'A' | 'B' | 'C' | 'D' | 'E';
export interface DayLine { at: string; what: string; sub?: string; cue?: Cue }
/**
 * The day sheet's timeline: the draaiboek's fixed times, then each set and
 * break computed from the set start. Sorted by time of day from the load-in.
 */
/** other: on a shared evening (E80), the other band's set as a row of its own. */
export function dayLines(d: { load_in?: string; soundcheck?: string; doors?: string; set_start?: string; set_end?: string; curfew?: string }, p: Plan | null, other?: { name: string; set: string }): DayLine[] {
  const out: DayLine[] = [];

  if (d.load_in) out.push({ at: d.load_in, cue: 'A', what: msg('chart.loadIn') });
  if (d.soundcheck) out.push({ at: d.soundcheck, cue: 'B', what: msg('chart.soundcheck') });
  if (d.doors) out.push({ at: d.doors, cue: 'C', what: msg('chart.doors') });
  const start = d.set_start;
  if (start && p && p.sets.length) {
    for (const s of p.sets) {
      out.push({ at: clockAt(start, s.at), cue: s.n === 1 ? 'D' : undefined, what: p.sets.length > 1 ? `${msg('uiAgenda.set')} ${s.n}` : msg('uiAgenda.set'), sub: `${mins(s.dur)}, ${tn('setlist.songs', s.songs)}${s.guessed ? ` (${msg('chart.estimated', {n:s.guessed})})` : ''}` });
      const b = p.breaks.find(x => x.at === s.at + s.dur);
      if (b && s.n < p.sets.length) out.push({ at: clockAt(start, b.at), what: msg('context.pause'), sub: mins(b.dur) });
    }
    out.push({ at: clockAt(start, p.total), what: msg('chart.endShow') });
  } else if (start) out.push({ at: start, cue: 'D', what: msg('chart.begin') });
  if (d.set_end) out.push({ at: d.set_end, what: msg('chart.agreedEnd') });
  if (d.curfew) out.push({ at: d.curfew, cue: 'E', what: msg('chart.curfew') });
  const [oa, ob] = other?.set.split('–') ?? [];
  if (other && oa) out.push({ at: oa, what: other.name, sub: ob ? `${oa}–${ob}` : undefined });
  const base = toMin(out[0]?.at ?? '00:00');
  // Times after midnight sort after the evening ones.
  return out.map((l, i) => ({ l, i, k: (toMin(l.at) - base + 1440) % 1440 })).sort((a, b) => a.k - b.k || a.i - b.i).map(x => x.l);
}
const toMin = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); return m ? +m[1] * 60 + +m[2] : 0 };

/** Seconds the plan runs past the curfew (negative: room left), or null. */
export function overCurfew(start: string | undefined, curfew: string | undefined, p: Plan): number | null {
  if (!start || !curfew || !p.items.length) return null;
  let end = toMin(start) * 60 + p.total, cur = toMin(curfew) * 60;
  if (cur < toMin(start) * 60) cur += 86400;
  return end - cur;
}

export interface Clock {
  /** Planned music left before the next break (s), or null when no break follows. */
  toBreak: number | null;
  /** Planned time left until the end of the set list. */
  toEnd: number;
  /** In a break: seconds of it left. */
  breakLeft: number | null;
  /** Real minus planned (s): positive = running late (over), negative = ahead (under). */
  delta: number;
}

/**
 * The set clock at entry i, entered at `entered` (ms), now `now` (ms), the
 * set list having started at `anchor` (ms; the plan's 0).
 */
export function clock(p: Plan, i: number, entered: number, now: number, anchor: number): Clock {
  const it = p.items[Math.max(0, Math.min(p.items.length - 1, i))];
  if (!it) return { toBreak: null, toEnd: 0, breakLeft: null, delta: 0 };
  const inIt = Math.max(0, (now - entered) / 1000), done = it.at + Math.min(inIt, it.dur);
  const delta = (now - anchor) / 1000 - done;
  if (it.kind === 'break') return { toBreak: null, toEnd: Math.max(0, p.total - done), breakLeft: Math.max(0, it.dur - inIt), delta };
  const nb = p.items.find(x => x.kind === 'break' && x.at >= it.at + it.dur);
  return { toBreak: nb ? Math.max(0, nb.at - done) : null, toEnd: Math.max(0, p.total - done), breakLeft: null, delta };
}

/** The clock as one line: "nog 12 min tot pauze · 2 min uitloop". */
export function clockText(c: Clock): string {
  const m = (s: number) => Math.max(0, Math.ceil(s / 60 - 0.001));
  const left = c.breakLeft !== null ? msg('chart.breakLeft',{n:m(c.breakLeft)}) : c.toBreak !== null ? msg('chart.break',{n:m(c.toBreak)}) : msg('chart.end',{n:m(c.toEnd)});
  const d = Math.round(c.delta / 60);
  const pace = Math.abs(c.delta) < 60 ? msg('chart.onTime') : d > 0 ? msg('chart.late',{n:d}) : msg('chart.early',{n:-d});
  return `${left} · ${pace}`;
}
