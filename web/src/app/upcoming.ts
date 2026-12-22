// Match the calendar's Monday-first weeks, independent of DST or year boundaries.
import { expectedIds, lineupCoverage, type Slot, type LMember } from './lineuppure.ts';
import { effective, isStale, type Answer } from './quorum.ts';

export function periodFor(day: string, today: string) {
  const d = new Date(today + 'T00:00Z');
  const index = (d.getUTCDay() + 6) % 7 + (Date.parse(day) - d.getTime()) / 86400000;
  return index < 7 ? 'this' : index < 14 ? 'next' : day.slice(0, 7);
}

interface Availability { member: number; day: string; part: string; answer: Answer; confirmed_at: number; auto?: boolean; override?: boolean; exception?: boolean; by?: number; by_name?: string }
export interface UpcomingPlan {
  members: LMember[];
  availability: Availability[];
  lineup: Slot[];
  now: number;
  stale_days: number;
}
export interface UpcomingDate { weekly_series?: number; lineup_own?: boolean; day: string; part: string; lineup?: Slot[]; subs?: string[]; asked?: number[] }

/** Build the availability index once. Use the same stale answers, stand-ins
 * and per-date parts as the day sheet. */
export function upcomingCoverage(plan: UpcomingPlan, today: string, me: number) {
  const answers = new Map<string, Answer>();
  const exceptions = new Set<string>();
  for (const a of plan.availability) {
    if (a.exception || a.auto || a.override) exceptions.add(`${a.day} ${a.part}`);
    const stale = isStale(a.day, a.confirmed_at, today, plan.now / 1000, plan.stale_days);
    answers.set(`${a.day} ${a.part} ${a.member}`, effective(a.answer, stale)!);
  }
  return (e: UpcomingDate) => {
    const parts = e.lineup ?? plan.lineup;
    const answer = (id: number) => answers.get(`${e.day} ${e.part} ${id}`);
    const coverage = lineupCoverage(plan.members, answer, parts, e.subs, e.asked);
    return { coverage, exception: exceptions.has(`${e.day} ${e.part}`), expected: expectedIds(plan.members, parts, e.asked).has(me) };
  };
}

/** Only fold an uninterrupted run of ordinary rehearsals. An edit, a missing
 * week, a stand-in or a specific answer always leaves that date visible. */
export function rehearsalRuns<T extends UpcomingDate & { kind?: string; state: string; rev?: number }>(
  dates: T[], ordinary: (e: T) => boolean,
): T[][] {
  const groups: T[][] = [];
  let previous: T | undefined;
  for (const e of dates) {
    const regular = e.weekly_series && e.kind === 'repetitie' && e.state === 'bevestigd' && e.rev === 1 &&
      !e.lineup_own && !e.asked?.length && !e.subs?.length && ordinary(e);
    if (regular && previous && previous.weekly_series === e.weekly_series &&
        Date.parse(e.day) - Date.parse(previous.day) === 7 * 86400000) {
      groups[groups.length - 1].push(e);
    } else groups.push([e]);
    previous = regular ? e : undefined;
  }
  return groups;
}
