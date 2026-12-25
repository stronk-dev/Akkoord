import { t as uiText } from './i18n.ts';
// The line-up (K47 step 2, UX §4as): the one answer to "who plays?". Pure
// rules, shared by the planner's Compleet, its role slots and Kom je?, and
// the afspraak page. The same rule runs on the server for Klaar voor
// (internal/store/eventlineup.go ResolveLineup); keep them in step.
//
// A line-up is a list of parts (zang, bas, …), each with who normally plays
// it (or nobody yet). The band has a standing line-up; a date follows it
// until someone gives that date its own copy. Answers are read, never
// stored: a part whose player said "kan niet" is open, unless someone else
// of the band who plays it said "kan" (they take it over) or a substitute
// was found for it (Invaller zoeken). Compleet: every part is played.
import { effective, isStale, withSoleLid, type Answer, type Coverage, type QMember } from './quorum.ts';
import { meets as instMeets, partWord, familyOf } from '../music/instruments.ts';

export interface Slot { role: string; member?: number; lead?: boolean; own_part?: boolean }
export const vocal = (role: string) => familyOf(role) === 'vocals';
export function voiceKind(own?: boolean) {
  const choice=(value:string,label:string,checked:boolean) => `<label class="row"><input type="radio" name="voiceKind" value="${value}"${checked?' checked':''} required> ${label}</label>`;
  return `<div class="row" role="group" aria-label="${uiText('family.vocals')}">${choice('own',uiText('uiAgenda.zangEigenPartij'),own===true)}${choice('backing',uiText('uiAgenda.backingZingtMee'),own===false)}</div>`;
}
export const optionalVoice = (s:Slot) => vocal(s.role) && s.own_part === false;
export const slotLabel = (s:Slot) => optionalVoice(s) ? 'backing' : s.role || uiText('copy.plays');

/** A player owns one row, main part first. Separate open parts follow. */
export function groupByMember<T extends Slot>(slots: readonly T[]): {member:number; slots:T[]}[] {
  const people = new Map<number,T[]>(), open:{member:number; slots:T[]}[] = [];
  for (const s of slots) {
    if (!s.member) { open.push({member:0,slots:[s]}); continue }
    const parts = people.get(s.member) ?? [];
    if (s.lead) parts.unshift(s); else parts.push(s);
    people.set(s.member,parts);
  }
  return [...Array.from(people, ([member,slots]) => ({member,slots})),...open];
}
export type SlotStateName = 'speelt' | 'over' | 'invaller' | 'misschien' | 'wacht' | 'open' | 'optioneel';
/** sub: the instrument of the substitute who fills it; subAt: its index in the subs given (the name in sub_names). */
export interface SlotState extends Slot { state: SlotStateName; by?: number; sub?: string; subAt?: number }
/** A possible player: usual roles, and tier 'invaller' for a stand-in. */
export type LMember = QMember & { tier?: string };

/** The states that count as played. */
export const PLAYED: ReadonlySet<SlotStateName> = new Set(['speelt', 'over', 'invaller']);

const norm = (s: string) => s.trim().toLowerCase();
/** Does a player's or substitute's instrument play this part? The one list
 *  decides (music/instruments.ts meets: contrabas plays bas, piano plays
 *  toetsen, "blazers" is every wind instrument); the server's RoleMeets is the same. */
export function meets(role: string, inst: string): boolean {
  if (!norm(role) || !norm(inst)) return false;
  return instMeets(role, inst);
}

/** Read a line-up with the answers (a stale "kan" already counted as
 *  misschien by the caller) and the instruments of substitutes found. */
export function resolveLineup(slots: Slot[], players: LMember[], answerOf: (id: number) => Answer | undefined, subs: string[] = []) {
  const used = new Set<number>(), known = new Set(players.map(p => p.id));
  // A player who left the band leaves their part open.
  slots = slots.map(s => s.member && !known.has(s.member) ? { ...s, member:undefined } : s);
  const out: SlotState[] = slots.map(s => {
    if (s.member && answerOf(s.member) === 'kan') { used.add(s.member); return { ...s, state: 'speelt', by: s.member } }
    return { ...s, state: 'open' };
  });
  const free = subs.map((s, at) => ({ s, at }));
  for (const x of out) {
    if (x.state !== 'open') continue;
    if (optionalVoice(x)) { x.state='optioneel'; continue }
    const p = players.find(p => !used.has(p.id) && answerOf(p.id) === 'kan' && p.roles.some(r => meets(x.role, r)));
    if (p) { used.add(p.id); x.state = 'over'; x.by = p.id; continue }
    const j = free.findIndex(i => meets(x.role, i.s));
    if (j >= 0) { const f = free.splice(j, 1)[0]; x.state = 'invaller'; x.sub = f.s; x.subAt = f.at; continue }
    const a = x.member ? answerOf(x.member) : 'niet';
    if (a === 'misschien') x.state = 'misschien';
    else if (!a) x.state = 'wacht';
  }
  const unplayed = out.filter(x => x.state !== 'optioneel' && !PLAYED.has(x.state));
  const maybe = (x: SlotState) => x.state === 'misschien' || players.some(p => !used.has(p.id) && answerOf(p.id) === 'misschien' && p.roles.some(r => meets(x.role, r)));
  return {
    slots: out,
    complete: out.length > 0 && !unplayed.length,
    /** Parts not played yet (a part without a name says who should play it). */
    missing: unplayed.map(x => partName(x, players)),
    /** Of those, the parts someone answered misschien for. */
    maybeCovers: unplayed.filter(maybe).map(x => partName(x, players)),
  };
}

/** A part's name: its role, or for a part without one the player's name. */
export function partName(s: Slot, players: { id: number; name: string }[]) {
  return s.role || players.find(p => p.id === s.member)?.name || 'speler';
}

/** Who a date waits for: every lid, and the invallers asked for it: named
 *  in its line-up, or asked otherwise (K24's asked: a leerlijst for the date,
 *  its Bezetting, an event they planned; the planner's `asked`). */
export function expectedIds(players: LMember[], slots: Slot[], asked: Iterable<number> = []) {
  const named = new Set([...slots.map(s => s.member).filter(Boolean), ...asked]);
  return new Set(players.filter(p => p.tier !== 'invaller' || named.has(p.id)).map(p => p.id));
}

/** The planner's Coverage, read from a line-up: the counts over who the
 *  date waits for (and anyone else who answered), Compleet and Mist from
 *  the parts. */
export function lineupCoverage(members: LMember[], answerOf0: (id: number) => Answer | undefined, slots: Slot[], subs: string[] = [], asked: Iterable<number> = []): Coverage & { slots: SlotState[] } {
  const answerOf = withSoleLid(members, answerOf0); // a band of one (E95)
  const r = resolveLineup(slots, members, answerOf, subs), want = expectedIds(members, slots, asked);
  const by: Coverage['by'] = { kan: [], misschien: [], niet: [], geen: [] };
  const notInList: LMember[] = [];
  for (const m of members) {
    const a = answerOf(m.id);
    if (!a && m.seat) { if (want.has(m.id)) notInList.push(m); continue } // A2 M39: a seat counts once answered for
    if (a || want.has(m.id)) by[a ?? 'geen'].push(m);
  }
  const total = by.kan.length + by.misschien.length + by.niet.length + by.geen.length, can = by.kan.length, maybe = by.misschien.length;
  return {
    total, can, maybe, no: by.niet.length, open: by.geen.length, notIn: notInList.length, notInList,
    green: r.complete,
    level: total ? Math.min(1, (can + maybe / 2) / total) : 0,
    covered: r.slots.filter(x => PLAYED.has(x.state)).map(x => partName(x, members)),
    missing: r.missing, maybeCovers: r.maybeCovers, by, slots: r.slots,
    // quorum.ts's names: whose part is not played yet, and whose part a stand-in plays.
    absent: members.filter(m => r.slots.some(x => x.member === m.id && x.state !== 'optioneel' && !PLAYED.has(x.state))),
    replaced: members.filter(m => r.slots.some(x => x.member === m.id && (x.state === 'over' || x.state === 'invaller'))),
  };
}

/** A line-up as the editor saves it: trimmed, without empty parts. */
export function cleanSlots(slots: Slot[]): Slot[] {
  return slots.map(s => ({ ...(s.lead ? {lead:true} : {}), ...(s.own_part !== undefined ? {own_part:s.own_part} : {}), role: s.role.trim(), ...(s.member ? { member: s.member } : {}) })).filter(s => s.role || s.member);
}
/** Same parts and players in the same order? */
export function sameLineup(a: Slot[], b: Slot[]) {
  return a.length === b.length && a.every((s, i) => norm(s.role) === norm(b[i].role) && !!s.lead === !!b[i].lead && optionalVoice(s) === optionalVoice(b[i]) && (s.member ?? 0) === (b[i].member ?? 0));
}
/** A suggested standing line-up: every lid on each usual role (the server's automatic one). */
export function autoLineup(members: LMember[]): Slot[] {
  return members.filter(m => m.tier !== 'invaller').flatMap(m => {
    const roles = [...new Set([...m.roles].sort().map(normRole))];
    return roles.length ? roles.map(role => ({ role, member: m.id })) : [{ role: '', member: m.id }];
  });
}

// ---------- the band's role vocabulary (J49, UX §4as) ----------
// A part is chosen from the band's roles, never typed loose: what members
// play (usual players first), the songs' Bezetting, roles added before and
// the common parts. The server sends the vocabulary (store/rolevocab.go);
// "Andere rol…" normalises here with the one list's synonyms (music/instruments.ts).

/** One role of the band's vocabulary (GET /api/planner → role_vocab). */
export interface RoleWord { role: string; usual: number[]; plays: number[]; songs?: number; source: 'leden' | 'liedjes' | 'bezetting' | 'gangbaar' | 'nieuw' }
/** A role as the vocabulary keeps it: lower case, one space, a synonym as the list's part word ("Zanger" → zang, "Bassist" → bas). */
export function normRole(s: string): string {
  return [...partWord(s)].slice(0, 40).join('').trim();
}
/** The vocabulary word a role is (same word in other case or as a synonym), if any. */
export function wordOf(role: string, vocab: RoleWord[]): RoleWord | undefined {
  const n = normRole(role);
  return n ? vocab.find(w => normRole(w.role) === n) : undefined;
}
/** "Andere rol…": the typed role as vocabulary, the band's own word when it already has it. */
export function addRole(typed: string, vocab: RoleWord[]): { role: string; added: boolean } {
  const n = normRole(typed);
  if (!n) return { role: '', added: false };
  const w = wordOf(n, vocab);
  if (w) return { role: w.role, added: false };
  vocab.push({ role: n, usual: [], plays: [], source: 'nieuw' });
  return { role: n, added: true };
}
/** A possible player of the dialog: all their roles and the usual ones. */
export interface RolePlayer { id: number; name: string; tier?: string; roles?: string[]; usual?: string[] }
/** Who plays a part, usual players first, then those who sometimes play it;
 *  the rest of the band after. A player's roles meet it by the vocabulary or
 *  as an instrument that plays it (meets). */
export function playersFor(role: string, vocab: RoleWord[], players: RolePlayer[]): { plays: RolePlayer[]; others: RolePlayer[] } {
  const w = wordOf(role, vocab);
  const playsIt = (p: RolePlayer) => !!role && (!!w?.plays.includes(p.id) || (p.roles ?? []).some(r => normRole(r) === normRole(role) || meets(role, r)));
  const usualIt = (p: RolePlayer) => !!w?.usual.includes(p.id) || (p.usual ?? []).some(r => normRole(r) === normRole(role));
  const plays = players.filter(playsIt).sort((a, b) => Number(usualIt(b)) - Number(usualIt(a)));
  return { plays, others: players.filter(p => !plays.includes(p)) };
}
/** Is role a usual one of player p (Vast)? */
export function usualFor(role: string, vocab: RoleWord[], p: RolePlayer): boolean {
  return !!wordOf(role, vocab)?.usual.includes(p.id) || (p.usual ?? []).some(r => normRole(r) === normRole(role));
}
/** One line for a line-up: "zang Noor · bas Bram · drums open". */
export function lineupLine(slots: Slot[], players: { id: number; name: string }[]) {
  return slots.map(s => {
    const who = players.find(p => p.id === s.member)?.name;
    return s.role ? `${s.role} ${who ?? 'open'}` : who ?? 'open';
  }).join(' · ');
}

/** The day after date d (YYYY-MM-DD): the last day an invaller for that date keeps access. */
export function dayAfter(d: string): string {
  const t = new Date(d + 'T12:00'); t.setDate(t.getDate() + 1);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

/** The next four measures in the standing score. A date may omit a part
 *  altogether, or replace its player. Match identical pairs first so a
 *  second guitar never takes the first guitar's place by accident. */
export interface ScorePlan {
  members: LMember[];
  lineup: Slot[];
  events: { id: number; day: string; part: string; start?: string; state: string; lineup?: Slot[]; subs?: string[] }[];
  availability: { member: number; day: string; part: string; answer: Answer; confirmed_at: number; weekly?: boolean; auto?: boolean }[];
  stale_days: number;
  now: number;
}
export function lineupScore(plan: ScorePlan, today: string) {
  const { lineup, members } = plan;
  const dates = plan.events.filter(e => e.day >= today && e.state !== 'geschrapt')
    .sort((a,b) => a.day.localeCompare(b.day) || (a.start || (a.part === 'middag' ? '12:00' : '19:00')).localeCompare(b.start || (b.part === 'middag' ? '12:00' : '19:00')) || a.id-b.id)
    .slice(0, 4);
  const bars = dates.map(event => {
    const answers = new Map(plan.availability.filter(a => a.day === event.day && a.part === event.part)
      .map(a => [a.member, effective(a.answer, isStale(a, today, plan.now / 1000, plan.stale_days))]));
    const result = resolveLineup(event.lineup ?? lineup, members, id => answers.get(id), event.subs);
    const unmatched = result.slots.slice();
    function take(slot: Slot, exact: boolean) {
      const i = unmatched.findIndex(s => normRole(s.role) === normRole(slot.role) && (s.member === slot.member || (!exact && !!slot.role)));
      return i < 0 ? undefined : unmatched.splice(i, 1)[0];
    }
    const cells = lineup.map(s => take(s, true));
    lineup.forEach((s,i) => { cells[i] ??= take(s, false) });
    return { event, cells, resolved:result.slots, complete: result.complete, missing: result.missing };
  });
  const gaps = lineup.map((slot,i) => ({ slot, count: bars.filter(b => b.cells[i]?.state === 'open').length }))
    .filter(g => g.count >= 2).sort((a,b) => b.count-a.count);
  return { bars, gaps };
}
