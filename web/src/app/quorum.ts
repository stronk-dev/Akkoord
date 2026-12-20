// Planner logic without DOM: answer cycling, day-part coverage (quorum) and
// month grids. Pure, so it is unit-tested (quorum.test.ts).

export type Answer = 'kan' | 'misschien' | 'niet';
export type Part = 'middag' | 'avond';
export const PARTS: Part[] = ['middag', 'avond'];
export const ANSWERS: Answer[] = ['kan', 'misschien', 'niet'];
export const SUGGESTED_ROLES = ['zang', 'gitaar', 'bas', 'drums', 'toetsen'];

export interface QMember { id: number; name: string; roles: string[] }

/** Tapping a cell: no answer → kan → misschien → kan niet → no answer. */
export function nextAnswer(a: Answer | undefined): Answer | undefined {
  return a === undefined ? 'kan' : a === 'kan' ? 'misschien' : a === 'misschien' ? 'niet' : undefined;
}
/** Right-clicking a cell goes the other way round. */
export function prevAnswer(a: Answer | undefined): Answer | undefined {
  return a === undefined ? 'niet' : a === 'niet' ? 'misschien' : a === 'misschien' ? 'kan' : undefined;
}

export interface Coverage {
  total: number;
  can: number;
  maybe: number;
  no: number;
  open: number; // no answer yet
  /** Quorum: every required role is covered by someone who can (or, with no
   *  required roles, every member can). */
  green: boolean;
  /** 0..1 for shading: "misschien" counts as half. */
  level: number;
  covered: string[];
  missing: string[];
  /** Missing roles that someone who answered "misschien" plays. */
  maybeCovers: string[];
  by: { kan: QMember[]; misschien: QMember[]; niet: QMember[]; geen: QMember[] };
}

const norm = (r: string) => r.trim().toLowerCase();

export function coverage(members: QMember[], answerOf: (id: number) => Answer | undefined, required: string[]): Coverage {
  const by: Coverage['by'] = { kan: [], misschien: [], niet: [], geen: [] };
  for (const m of members) by[answerOf(m.id) ?? 'geen'].push(m);
  const plays = (ms: QMember[], role: string) => ms.some(m => m.roles.some(r => norm(r) === role));
  const req = [...new Set(required.map(norm).filter(Boolean))];
  const covered = req.filter(r => plays(by.kan, r)), missing = req.filter(r => !plays(by.kan, r));
  const total = members.length, can = by.kan.length, maybe = by.misschien.length;
  return {
    total, can, maybe, no: by.niet.length, open: by.geen.length,
    green: total > 0 && (req.length ? missing.length === 0 : can === total),
    level: total ? Math.min(1, (can + maybe / 2) / total) : 0,
    covered, missing, maybeCovers: missing.filter(r => plays(by.misschien, r)), by,
  };
}

/** "3/5", "3/5 + 1?" */
export const countLabel = (c: Coverage) => `${c.can}/${c.total}${c.maybe ? ` + ${c.maybe}?` : ''}`;

// ---------- dates (ISO YYYY-MM-DD, computed in UTC so time zones never shift a day) ----------
const pad = (n: number) => String(n).padStart(2, '0');
export const isoUTC = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const isoLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthKey = (y: number, m0: number) => `${y}-${pad(m0 + 1)}`;
export function addMonths(key: string, n: number) {
  const [y, m] = key.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1));
  return monthKey(d.getUTCFullYear(), d.getUTCMonth());
}
export function parseMonth(s: string | undefined | null): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(s ?? '');
  return m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 2000 && +m[1] <= 2100 ? s! : null;
}

/** Whole weeks (Monday first) covering a month "YYYY-MM": 28–42 ISO days. */
export function monthGrid(key: string): string[] {
  const [y, m] = key.split('-').map(Number);
  const first = Date.UTC(y, m - 1, 1), last = Date.UTC(y, m, 0);
  const start = first - ((new Date(first).getUTCDay() + 6) % 7) * 864e5;
  const end = last + (6 - (new Date(last).getUTCDay() + 6) % 7) * 864e5;
  const out: string[] = [];
  for (let t = start; t <= end; t += 864e5) out.push(isoUTC(new Date(t)));
  return out;
}

// ---------- staleness ----------
/** An answer for today or later that nobody re-confirmed within staleDays. */
export const isStale = (day: string, confirmedAt: number, today: string, nowSec: number, staleDays: number) =>
  day >= today && nowSec - confirmedAt > staleDays * 86400;
/** For the quorum a stale "kan" only counts as "misschien". */
export const effective = (a: Answer | undefined, stale: boolean): Answer | undefined => stale && a === 'kan' ? 'misschien' : a;

/** "3 dagen", "7 weken", "2 maanden" */
export function ageLabel(sec: number) {
  const d = Math.max(0, Math.floor(sec / 86400));
  if (d < 14) return d === 1 ? '1 dag' : `${d} dagen`;
  if (d < 63) return `${Math.floor(d / 7)} weken`;
  const m = Math.floor(d / 30);
  return m === 1 ? '1 maand' : `${m} maanden`;
}
/** "net", "5 min geleden", "3 uur geleden", "gisteren", "4 dagen geleden" */
export function ago(ms: number) {
  const s = Math.max(0, ms / 1000);
  if (s < 60) return 'net';
  if (s < 3600) return `${Math.floor(s / 60)} min geleden`;
  if (s < 86400) return `${Math.floor(s / 3600)} uur geleden`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'gisteren' : `${d} dagen geleden`;
}
