// Which evening the kladblok belongs to (docs/UX.md §4kb, DESIGN §10.17).
// Pure: no DOM, no fetch; tested in padnight.test.ts.
//
// An evening runs from an hour before its start until three hours after it.
// Without a start time the day part stands in (middag 13:00, avond 20:00).
// After midnight the evening before still counts (sessionDay, until 04:00).
// Several appointments today: the one running now, the latest that started;
// the device may pick another with the chip. None running: a loose evening
// of today in the open band (the Losse opname row of Geweest).
import { nightKey, sessionDay } from './mediapure.ts';

export interface PadEvent {
  key: string; day: string; part?: string; event?: number;
  kind?: string; place?: string; start?: string; state?: string;
}

const PART_START: Record<string, number> = { middag: 13 * 60, avond: 20 * 60 };
export const BEFORE = 60, AFTER = 180;

/** Minutes after midnight the evening starts. */
export function startMinutes(e: Pick<PadEvent, 'start' | 'part'>): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(e.start ?? '');
  if (m && +m[1] < 24 && +m[2] < 60) return +m[1] * 60 + +m[2];
  return PART_START[e.part ?? ''] ?? PART_START.avond;
}

/** Minutes since the session day's midnight (past 24 h after midnight). */
export function minutesInto(day: string, now: Date): number {
  const [y, mo, d] = day.split('-').map(Number);
  const midnight = new Date(y, mo - 1, d, 0, 0, 0, 0);
  return Math.floor((now.getTime() - midnight.getTime()) / 60000);
}

export function isRunning(e: PadEvent, now: Date): boolean {
  if (e.state === 'geschrapt' || e.day !== sessionDay(now)) return false;
  const at = minutesInto(e.day, now), start = startMinutes(e);
  return at >= start - BEFORE && at <= start + AFTER;
}

/** The loose evening of today (no appointment, the whole day). */
export const looseKey = (now: Date) => nightKey(sessionDay(now), '', 0);
export const looseNight = (now: Date): PadEvent => ({ key: looseKey(now), day: sessionDay(now) });

export interface NightPick { night: PadEvent; running: boolean; choices: PadEvent[] }

/** The evening of the kladblok now: the chosen one when it is still one of
 *  today's, else the running one (the latest start), else a loose evening. */
export function pickNight(events: readonly PadEvent[], now: Date, chosen = ''): NightPick {
  const day = sessionDay(now);
  const today = events.filter(e => e.day === day && e.state !== 'geschrapt')
    .slice().sort((a, b) => startMinutes(a) - startMinutes(b));
  const loose = looseNight(now);
  const choices = today.length ? [...today, loose] : [];
  const runningNow = today.filter(e => isRunning(e, now));
  const running = runningNow.length > 0;
  const pick = choices.find(e => e.key === chosen)
    ?? (chosen === loose.key ? loose : undefined)
    ?? runningNow.filter(e => startMinutes(e) <= minutesInto(day, now)).at(-1)
    ?? runningNow[0]
    ?? loose;
  return { night: pick, running, choices };
}

/** The Kladblok button in the header: during an evening, while Samen or
 *  Podium is on, or once the kladblok was opened today on this device. */
export function headerShows(o: { running: boolean; samen: boolean; podium: boolean; openedToday: boolean }): boolean {
  return o.running || o.samen || o.podium || o.openedToday;
}

/** A line's client id: random, only [a-z0-9-] (the server's check). */
export function clientId(rand: () => number = Math.random): string {
  let s = '';
  while (s.length < 16) s += Math.floor(rand() * 36).toString(36);
  return 'p-' + s.slice(0, 16);
}
