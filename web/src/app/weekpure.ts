// Pure, Monday-first date helpers (G23): the date rounds and old /planner/week links (G24 opens Maand on that week).
import { isoUTC } from './quorum.ts';

const valid = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && isoUTC(new Date(day + 'T00:00Z')) === day;

/** The day `n` days after `day` (both YYYY-MM-DD). */
export function addDays(day: string, n: number): string {
  const d = new Date(day + 'T00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return isoUTC(d);
}

/** The Monday of the week that holds `day`. */
export const mondayOf = (day: string) => addDays(day, -((new Date(day + 'T00:00Z').getUTCDay() + 6) % 7));

/** The seven days of the week that starts on `monday`. */
export const weekDays = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

/** A week from a route: any real date gives its Monday; anything else null. */
export const parseWeek = (s: string | null | undefined) => s && valid(s) ? mondayOf(s) : null;
