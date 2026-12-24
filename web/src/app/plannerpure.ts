// The planner's month and list (G24, UX §4bc) without DOM: the person's own
// filter, why a day part falls away, the order of the faces, the list's
// sections and the folded past. Only the past falls away by itself; the rest
// is the filter, which reuses Datum prikken's prikDates (G18), so "at least X
// can" and "these roles covered" mean the same in the planner and in Delen.
// A kan niet is a signal, never a drop; silence never counts.
import type { Answer, Part } from './quorum.ts';
import { PARTS } from './quorum.ts';
import { prikDates } from './prikpure.ts';

/** One person's way of looking at the planner of one band (account settings, per band). */
export interface PlanFilter { min: number; roles: string[]; parts: Part[] }
export const NO_FILTER: Readonly<PlanFilter> = Object.freeze({ min: 0, roles: [], parts: [...PARTS] }) as PlanFilter;
export interface FMember { id: number; roles: string[] }

const norm = (r: string) => r.trim().toLocaleLowerCase('nl');

export const filterActive = (f: PlanFilter) => f.min > 0 || f.roles.length > 0 || f.parts.length < PARTS.length;
/** The count on the Filter button: each criterion that is set counts once. */
export const filterCount = (f: PlanFilter) => (f.min > 0 ? 1 : 0) + (f.roles.length ? 1 : 0) + (f.parts.length < PARTS.length ? 1 : 0);

/** The role chips: every role a member plays now, once (the first spelling), sorted. */
export function filterRoles(members: FMember[]): string[] {
  const seen = new Map<string, string>();
  for (const m of members) for (const r of m.roles) { const k = norm(r); if (k && !seen.has(k)) seen.set(k, r.trim()) }
  return [...seen.values()].sort((a, b) => norm(a).localeCompare(norm(b), 'nl'));
}

/** A stored filter made safe: a role nobody plays any more is dropped (rule 7), the
 *  minimum stays within the band, day parts are known ones (none left: both). */
export function cleanFilter(raw: unknown, roles: string[], members: number): PlanFilter {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const min = Math.max(0, Math.min(members, Math.floor(Number(o.min) || 0)));
  const known = new Map(roles.map(r => [norm(r), r]));
  const picked = new Set<string>();
  for (const r of Array.isArray(o.roles) ? o.roles : []) if (typeof r === 'string' && known.has(norm(r))) picked.add(norm(r));
  const parts = PARTS.filter(p => Array.isArray(o.parts) && o.parts.includes(p));
  return { min, roles: [...picked].map(k => known.get(k)!), parts: parts.length ? parts : [...PARTS] };
}

/** For roles, `niet` lists who plays a missing role and said kan niet, and
 *  `players` how many play one at all: with one player who cannot, the cell
 *  names that person ("Finn kan niet") instead of the role (S61). */
export type FadeWhy = { kind: 'part' } | { kind: 'min'; can: number; min: number } | { kind: 'roles'; missing: string[]; niet: number[]; players: number };

/** Why this day part does not pass the filter, or null when it passes. answerOf
 *  gives the effective answer (a stale kan already counts as misschien). */
export function fadeWhy(f: PlanFilter, members: FMember[], answerOf: (member: number, day: string, part: Part) => Answer | undefined, day: string, part: Part): FadeWhy | null {
  if (!filterActive(f)) return null;
  if (prikDates({ from: day, to: day, parts: f.parts.filter(p => p === part), min: f.min, roles: f.roles }, members, answerOf).length) return null;
  if (!f.parts.includes(part)) return { kind: 'part' };
  const can = members.filter(m => answerOf(m.id, day, part) === 'kan');
  if (f.min > 0 && can.length < f.min) return { kind: 'min', can: can.length, min: f.min };
  const missing = f.roles.filter(r => !can.some(m => m.roles.some(x => norm(x) === norm(r))));
  const plays = members.filter(m => m.roles.some(x => missing.some(r => norm(x) === norm(r))));
  return { kind: 'roles', missing, niet: plays.filter(m => answerOf(m.id, day, part) === 'niet').map(m => m.id), players: plays.length };
}

type Said = readonly [key: string, vars?: Record<string, string | number>];
/** The reason in words (S61), as i18n keys: `short` fits one line of a desk
 *  cell ("Finn kan niet", "2 van 3", "geen drums"), `full` is the sentence
 *  for the list row and the tooltip. `names` joins member names ("Finn en Jules"). */
export function whySaid(w: FadeWhy, nameOf: (id: number) => string, names: (xs: string[]) => string): { short: Said; full: Said } {
  if (w.kind === 'part') return { short: ['plf.whyPart'], full: ['plf.whyPartFull'] };
  if (w.kind === 'min') return { short: ['plf.whyMin', { can: w.can, min: w.min }], full: ['plf.whyMinFull', { can: w.can, min: w.min }] };
  const roles = names(w.missing), who = names(w.niet.map(nameOf));
  const short: Said = w.niet.length === 1 && w.players === 1 ? ['plf.whyOneNo', { name: who }] : ['plf.whyRoles', { roles }];
  const full: Said = !w.niet.length ? ['plf.whyRolesFull', { roles }] : w.niet.length === 1 ? ['plf.whyRolesNo1', { roles, names: who }] : ['plf.whyRolesNoN', { roles, names: who }];
  return { short, full };
}

export type PartState = 'past' | 'event' | 'fade' | 'answered' | 'none';
/** The relevance rule (design §3), in its order: the past, an appointment, the filter, answers, silence. */
export function partState(x: { day: string; today: string; event: boolean; why: FadeWhy | null; answered: boolean }): PartState {
  if (x.day < x.today) return 'past';
  if (x.event) return 'event';
  if (x.why) return 'fade';
  return x.answered ? 'answered' : 'none';
}

export type FaceAnswer = Answer | 'geen';
const ORDER: Record<FaceAnswer, number> = { kan: 0, misschien: 1, niet: 2, geen: 3 };
/** Every member's face for a day part: kan, misschien, kan niet, then who has not answered. */
export function facesOf<T extends { id: number }>(members: T[], answerOf: (id: number) => Answer | undefined): { member: T; answer: FaceAnswer }[] {
  return members.map((member, i) => ({ member, answer: (answerOf(member.id) ?? 'geen') as FaceAnswer, i }))
    .sort((a, b) => ORDER[a.answer] - ORDER[b.answer] || a.i - b.i).map(({ member, answer }) => ({ member, answer }));
}

/** "4/5" under a day on a phone: the most who can on a part that passes. */
export const bestCan = (parts: { can: number; passes: boolean }[]) => Math.max(0, ...parts.filter(p => p.passes).map(p => p.can));

export interface ListPart { day: string; part: Part; state: PartState }
/** The list beside the month: appointments, the answered parts that pass, and the two folds. */
export function listOf<T extends ListPart>(parts: T[]) {
  const by = (s: PartState) => parts.filter(p => p.state === s).sort((a, b) => a.day.localeCompare(b.day) || PARTS.indexOf(a.part) - PARTS.indexOf(b.part));
  return { events: by('event'), rows: by('answered'), none: by('none'), faded: by('fade') };
}

/** The head of the fold *Valt af door je filter* (S70) counts what the fold
 *  lists: a day part off as a whole by name (one line), then the dates that
 *  drop out for a reason of their own, named by their part when they share
 *  one ("29 avonden"), else as dagdelen. */
export function fadedHead(faded: { part: Part; why: FadeWhy | null }[]): { off: Part[]; n: number; part: Part | null } {
  const off = PARTS.filter(p => faded.some(x => x.part === p && x.why?.kind === 'part'));
  const own = faded.filter(x => x.why?.kind !== 'part');
  const parts = new Set(own.map(x => x.part));
  return { off, n: own.length, part: parts.size === 1 ? [...parts][0] : null };
}

/** S96 B5 (leader 23 Dec, Q2): availability is per dagdeel, so one answer covers
 *  every live afspraak of its dagdeel. The dates it covers, in clock order (no
 *  start keeps the given order), or none when there is only one: then there is
 *  nothing to say. A cancelled date asks nothing and is left out. */
export function coveredBy<T extends { state?: string; start?: string }>(evs: T[]): T[] {
  const live = evs.filter(e => e.state !== 'geschrapt');
  return live.length < 2 ? [] : live.map((e, i) => ({ e, i })).sort((a, b) => (a.e.start ?? '').localeCompare(b.e.start ?? '') || a.i - b.i).map(x => x.e);
}
/** The line under the answer: *Geldt voor beide: repetitie 19:00 · try-out 21:30*,
 *  or *Geldt voor alle 3: …*; null for a dagdeel with one date. label names a date. */
export function coversSaid<T extends { state?: string; start?: string }>(evs: T[], label: (e: T) => string): Said | null {
  const c = coveredBy(evs);
  if (!c.length) return null;
  const list = c.map(label).join(' · ');
  return c.length === 2 ? ['firstday.coversBoth', { list }] : ['firstday.coversAll', { n: c.length, list }];
}
