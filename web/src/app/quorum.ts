import { t as uiText } from './i18n.ts';
// Planner logic without DOM: answer cycling, day-part coverage (quorum) and
// month grids. Pure, so it is unit-tested (quorum.test.ts).

export type Answer = 'kan' | 'misschien' | 'niet';
export type Part = 'middag' | 'avond';
export const PARTS: Part[] = ['middag', 'avond'];
export const ANSWERS: Answer[] = ['kan', 'misschien', 'niet'];
import { wordOf, wordsFor } from '../music/instruments.ts';

export const SUGGESTED_ROLES = ['zang', 'gitaar', 'bas', 'drums', 'toetsen'];

/** tier: 'invaller' marks a stand-in; anything else (or none) is a lid. */
/** seat: nobody signs in as this member yet (A2 M39): without an answer it is "nog niet binnen", not counted. */
export interface QMember { id: number; name: string; roles: string[]; tier?: string; seat?: boolean }

/** What a free-text instrument (a card, a planner role, a jam) means in the
 *  invallerlijst (the one list, music/instruments.ts): its own word when the
 *  list has it ("Bassist" → basgitaar), else what the part asks for
 *  ("blazers": every wind instrument). */
export function listOf(word: string, list: string[]): string[] {
  const w = wordOf(word);
  if (list.includes(w)) return [w];
  return wordsFor(word).filter(x => list.includes(x));
}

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
  /** Seats without an account and without an answer (A2 M39): "+N nog niet binnen", outside every count. */
  notIn: number;
  /** Those seats, so a lid can fill in for them (E12). */
  notInList: QMember[];
  /** Compleet. With required roles: each is covered by someone who can (or
   *  a substitute found for it). Without: every lid can or is replaced, one
   *  for one, by an invaller who can or a found substitute who plays what
   *  they play, and no invaller asked for the date still owes an answer.
   *  An invaller nobody asked is never waited for (asked.go). */
  green: boolean;
  /** 0..1 for shading: "misschien" counts as half. */
  level: number;
  covered: string[];
  missing: string[];
  /** Missing roles that someone who answered "misschien" plays. */
  maybeCovers: string[];
  /** Without required roles: the leden not covered, and asked invallers without an answer. */
  absent: QMember[];
  /** Without required roles: leden who cannot (yet), replaced by a stand-in who can. */
  replaced: QMember[];
  /** Everyone counted: leden, asked invallers, and invallers who answered. */
  by: { kan: QMember[]; misschien: QMember[]; niet: QMember[]; geen: QMember[] };
}
/** For one date: the invallers asked for it and the instruments of substitutes found. */
export interface Asks { asked?: Iterable<number>; subs?: string[] }

const norm = (r: string) => r.trim().toLowerCase();
const meets = (role: string, inst: string) => role === inst || listOf(role, [inst]).length > 0 || listOf(inst, [role]).length > 0;

/** A band of one (E95): the id of the band's only lid, else 0. Anyone
 *  without the invaller tier is a lid, as in coverage(). */
export function soleLid(members: { id: number; tier?: string }[]): number {
  const lids = members.filter(m => m.tier !== 'invaller');
  return lids.length === 1 ? lids[0].id : 0;
}
/** The only lid is the band: her date counts as covered (kan) until she
 *  answers otherwise herself. Nobody asks her (store askOpen); a hired
 *  invaller asked for the date is still waited for. */
export function withSoleLid(members: { id: number; tier?: string }[], answerOf: (id: number) => Answer | undefined): (id: number) => Answer | undefined {
  const one = soleLid(members);
  return one ? id => answerOf(id) ?? (id === one ? 'kan' : undefined) : answerOf;
}
/** The date asks this member (store askedRule, G26 Q4): a lid always; an
 *  invaller only when the server lists them among the date's asked (its
 *  line-up, up to their end date, a leerlijst for it, ...). A coach is never
 *  a planner member, so never asked. Anyone may still answer themselves. */
export function asksMember(m: { id: number; tier?: string } | undefined, asked: Iterable<number> = []): boolean {
  if (!m) return false;
  if (m.tier !== 'invaller') return true;
  for (const id of asked) if (id === m.id) return true;
  return false;
}
/** The count rule a band decides by, from its active lids (E95): one lid
 *  decides alone, two need both, more need a majority. The words follow it. */
export type LidRule = 'alone' | 'both' | 'majority';
export const lidRule = (lids: number): LidRule => lids === 1 ? 'alone' : lids === 2 ? 'both' : 'majority';

export function coverage(members: QMember[], answerOf0: (id: number) => Answer | undefined, required: string[], asks: Asks = {}): Coverage {
  const answerOf = withSoleLid(members, answerOf0);
  const asked = new Set(asks.asked ?? []), subs = (asks.subs ?? []).map(norm).filter(Boolean);
  const expected = (m: QMember) => m.tier !== 'invaller' || asked.has(m.id);
  const by: Coverage['by'] = { kan: [], misschien: [], niet: [], geen: [] };
  const notInList: QMember[] = [];
  for (const m of members) {
    const a = answerOf(m.id);
    if (!a && m.seat) { if (expected(m)) notInList.push(m); continue } // counts once someone answers for the seat
    if (a || expected(m)) by[a ?? 'geen'].push(m);
  }
  const plays = (ms: QMember[], role: string) => ms.some(m => m.roles.some(r => norm(r) === role));
  const covers = (role: string) => plays(by.kan, role) || subs.some(i => meets(role, i));
  const req = [...new Set(required.map(norm).filter(Boolean))];
  const covered = req.filter(covers), missing = req.filter(r => !covers(r));
  // One stand-in (an invaller who can, or a found substitute) replaces one lid.
  const pool: string[][] = [...by.kan.filter(m => m.tier === 'invaller').map(m => m.roles.map(norm)), ...subs.map(i => [i])];
  const absent: QMember[] = [], replaced: QMember[] = [];
  if (!req.length) {
    for (const m of members) {
      if (m.seat && !answerOf(m.id)) continue; // nog niet binnen: not waited for
      if (m.tier === 'invaller') { if (asked.has(m.id) && !answerOf(m.id)) absent.push(m); continue }
      if (answerOf(m.id) === 'kan') continue;
      const i = pool.findIndex(rs => m.roles.some(r => rs.some(x => meets(norm(r), x))));
      if (i < 0) absent.push(m);
      else { pool.splice(i, 1); replaced.push(m) }
    }
  }
  const total = by.kan.length + by.misschien.length + by.niet.length + by.geen.length, can = by.kan.length, maybe = by.misschien.length;
  return {
    total, can, maybe, no: by.niet.length, open: by.geen.length, notIn: notInList.length, notInList,
    green: total > 0 && (req.length ? missing.length === 0 : members.some(m => m.tier !== 'invaller') && absent.length === 0),
    level: total ? Math.min(1, (can + maybe / 2) / total) : 0,
    covered, missing, maybeCovers: missing.filter(r => plays(by.misschien, r)), absent, replaced, by,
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
/** A standing answer (the weekly default a rehearsal took over) for today or later that nobody
 *  re-confirmed within staleDays. An answer given for the date itself never ages (M22, leader
 *  25 Dec 2026: "Alleen vaste verouderen"); neither does an automatic one from another band. */
export const isStale = (a: { day: string; confirmed_at: number; weekly?: boolean; auto?: boolean }, today: string, nowSec: number, staleDays: number) =>
  !!a.weekly && !a.auto && a.day >= today && nowSec - a.confirmed_at > staleDays * 86400;
/** For the quorum a stale "kan" only counts as "misschien". */
export const effective = (a: Answer | undefined, stale: boolean): Answer | undefined => stale && a === 'kan' ? 'misschien' : a;

/** "3 dagen", "7 weken", "2 maanden" */
export function ageLabel(sec: number) {
  const d = Math.max(0, Math.floor(sec / 86400));
  if (d < 14) return d === 1 ? '1 dag' : `${d} dagen`;
  if (d < 63) return `${Math.floor(d / 7)} weken`;
  const m = Math.floor(d / 30);
  return m === 1 ? uiText('uiLiedjes.n1Maand') : `${m} maanden`;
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
