import { isoUTC, PARTS, type Answer, type Part } from './quorum.ts';

export type RangePart = Part | 'dag';
export interface DateAnswer {
  day: string; part: Part; answer: Answer; member: number; weekly?: boolean; updated_at: number; confirmed_at: number;
  busy?: unknown[]; auto?: boolean; override?: boolean;
}

export function sixWeeks(from: string) {
  const d = new Date(from);
  d.setUTCDate(d.getUTCDate() + 41);
  return isoUTC(d);
}

// Inclusive civil dates. No weekday filter means every day, including
// weekends. Keep the planner API's limit and reject partial dates.
export function rangeDays(from: string, to: string, weekdays: Set<number>): string[] {
  const day = new Date(from), last = new Date(to);
  if (!Number.isFinite(+day) || !Number.isFinite(+last) || isoUTC(day) !== from || isoUTC(last) !== to ||
    from < '2000-01-01' || to > '2100-12-31' || +last - +day >= 400 * 86400000) return [];
  const days = [];
  for (; day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    if (!weekdays.size || weekdays.has(day.getUTCDay())) days.push(isoUTC(day));
  }
  return days;
}

export function rangePreview(days: string[], part: RangePart, answer: Answer, member: number, rows: DateAnswer[], replace: boolean) {
  const mine = new Map(rows.filter(r => r.member === member).map(r => [r.day + r.part, r]));
  return days.flatMap(day => (part === 'dag' ? PARTS : [part]).map(part => {
    const row = mine.get(day + part);
    // A personal afwezig (M27) is named as such; other automatic answers come from a band.
    const skip = (row?.busy as { state?: string }[] | undefined)?.some(b => b.state === 'afwezig') ? 'away' :
      row?.auto || row?.override || row?.busy?.length ? 'busy' :
      row?.answer === answer ? 'same' : row && !replace ? 'keep' : '';
    const base = { day, part, answer: row?.answer || '', updated_at: row?.updated_at || 0,
      confirmed_at: row?.confirmed_at || 0, weekly: !!row?.weekly };
    return { base, skip, previous: row?.answer };
  }));
}
