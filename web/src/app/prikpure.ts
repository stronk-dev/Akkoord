import type { Answer, Part } from './quorum.ts';
import { PARTS } from './quorum.ts';
// Datum prikken (G18, UX §4bb) without DOM: which dates the share form's
// filters leave, the round's title and the ranking. The deadline is
// optional and has no default (S43). The filters read only the planner's own answers; nothing
// drops out by itself (band leader's decision, 23 Dec 2026: a simple form
// to get the dates out of the app). No answer never counts: not as kan, not
// as kan niet, not in the ranking.

export interface PrikFilter {
  from: string; // YYYY-MM-DD
  to: string;
  parts: Part[];
  min: number;      // at least this many said kan (0: no filter)
  roles: string[];  // each of these roles has someone who said kan (none: no filter)
}
export interface PrikMember { id: number; roles: string[] }
export interface PrikDate { day: string; part: Part }

const addDays = (day: string, n: number) => {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export { addDays };

const norm = (r: string) => r.trim().toLocaleLowerCase('nl');

/** The day parts from..to that pass the filters, in order. taken: a day
 *  part that already has an appointment (it is not asked again). */
export function prikDates(f: PrikFilter, members: PrikMember[], answerOf: (member: number, day: string, part: Part) => Answer | undefined,
  taken: (day: string, part: Part) => boolean = () => false, today = f.from): PrikDate[] {
  const out: PrikDate[] = [];
  if (!f.from || !f.to || f.to < f.from) return out;
  const from = f.from < today ? today : f.from;
  for (let day = from, n = 0; day <= f.to && n < 400; day = addDays(day, 1), n++) {
    for (const part of PARTS) {
      if (!f.parts.includes(part) || taken(day, part)) continue;
      const can = members.filter(m => answerOf(m.id, day, part) === 'kan');
      if (f.min > 0 && can.length < f.min) continue;
      if (f.roles.some(r => !can.some(m => m.roles.some(x => norm(x) === norm(r))))) continue;
      out.push({ day, part });
    }
  }
  return out;
}

/** "Repetitie januari", "Repetitie dec – jan": the kind and the month(s). */
export function roundTitle(kindName: string, days: string[], loc: string) {
  if (!days.length) return kindName;
  const s = [...days].sort();
  const m = (d: string, o: Intl.DateTimeFormatOptions) => new Date(d + 'T12:00:00').toLocaleDateString(loc, o);
  const a = s[0].slice(0, 7), b = s[s.length - 1].slice(0, 7);
  return a === b ? `${kindName} ${m(s[0], { month: 'long' })}` : `${kindName} ${m(s[0], { month: 'short' }).replace('.', '')} – ${m(s[s.length - 1], { month: 'short' }).replace('.', '')}`;
}

export interface RankCell { member: number; option: number; answer: Answer }
export interface RankOption { id: number; day: string; part: Part; letter: string }
export interface Ranked extends RankOption { kan: number; misschien: number; niet: number }

/** The ranking from the answers given: most kan first, then fewest kan
 *  niet, then most misschien, then the earlier date. Silence counts nothing. */
export function ranking(options: RankOption[], cells: RankCell[]): Ranked[] {
  const rows = options.map((o, i) => ({ ...o, i, kan: 0, misschien: 0, niet: 0 }));
  for (const c of cells) { const r = rows.find(x => x.id === c.option); if (r) r[c.answer]++ }
  return rows.sort((x, y) => y.kan - x.kan || x.niet - y.niet || y.misschien - x.misschien || x.i - y.i).map(({ i: _i, ...r }) => r);
}

/** Rows with at least one answer: "4 van 6 ingevuld". */
export const answeredRows = (members: { id: number }[], cells: { member: number }[]) => members.filter(m => cells.some(c => c.member === m.id)).length;

/** Opnieuw delen (G19): who has no answer on any of the dates still shared
 *  (an empty row), for the re-paste. A weekly default counts as an answer,
 *  as in the card's count. */
export const stillMissing = <M extends { id: number }>(members: M[], cells: { member: number; option: number }[], options: number[]) =>
  members.filter(m => !cells.some(c => c.member === m.id && options.includes(c.option)));
