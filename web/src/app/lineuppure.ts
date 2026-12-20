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
import type { Answer, Coverage, QMember } from './quorum.ts';

export interface Slot { role: string; member?: number }
export type SlotStateName = 'speelt' | 'over' | 'invaller' | 'misschien' | 'wacht' | 'open';
export interface SlotState extends Slot { state: SlotStateName; by?: number; sub?: string }
/** A possible player: usual roles, and tier 'invaller' for a stand-in. */
export type LMember = QMember & { tier?: string };

/** The states that count as played. */
export const PLAYED: ReadonlySet<SlotStateName> = new Set(['speelt', 'over', 'invaller']);

/** What a free-text instrument means in the invallerlijst (as invaller.ts listOf). */
const ALIAS: Record<string, string[]> = {
  bas: ['basgitaar', 'contrabas'], bassist: ['basgitaar'], 'bas gitaar': ['basgitaar'], drum: ['drums'], drummer: ['drums'], slagwerk: ['drums', 'percussie'],
  toetsen: ['toetsen', 'piano', 'orgel'], keys: ['toetsen'], keyboard: ['toetsen'], piano: ['piano', 'toetsen'], zang: ['zang', 'tweede stem'], zanger: ['zang'], zangeres: ['zang'],
  vocals: ['zang'], sax: ['saxofoon'], blazers: ['trompet', 'trombone', 'saxofoon', 'klarinet', 'dwarsfluit'], fluit: ['dwarsfluit'], gitarist: ['gitaar'], guitar: ['gitaar'],
};
const norm = (s: string) => s.trim().toLowerCase();
/** Does a player's or substitute's instrument play this part? */
export function meets(role: string, inst: string): boolean {
  const r = norm(role), i = norm(inst);
  if (!r || !i) return false;
  return r === i || (ALIAS[r] ?? []).includes(i) || (ALIAS[i] ?? []).includes(r);
}

/** Read a line-up with the answers (a stale "kan" already counted as
 *  misschien by the caller) and the instruments of substitutes found. */
export function resolveLineup(slots: Slot[], players: LMember[], answerOf: (id: number) => Answer | undefined, subs: string[] = []) {
  const used = new Set<number>(), known = new Set(players.map(p => p.id));
  // A player who left the band leaves their part open.
  slots = slots.map(s => s.member && !known.has(s.member) ? { role: s.role } : s);
  const out: SlotState[] = slots.map(s => {
    if (s.member && answerOf(s.member) === 'kan') { used.add(s.member); return { ...s, state: 'speelt', by: s.member } }
    return { ...s, state: 'open' };
  });
  const free = [...subs];
  for (const x of out) {
    if (x.state !== 'open') continue;
    const p = players.find(p => !used.has(p.id) && answerOf(p.id) === 'kan' && p.roles.some(r => meets(x.role, r)));
    if (p) { used.add(p.id); x.state = 'over'; x.by = p.id; continue }
    const j = free.findIndex(i => meets(x.role, i));
    if (j >= 0) { x.state = 'invaller'; x.sub = free.splice(j, 1)[0]; continue }
    const a = x.member ? answerOf(x.member) : 'niet';
    if (a === 'misschien') x.state = 'misschien';
    else if (!a) x.state = 'wacht';
  }
  const unplayed = out.filter(x => !PLAYED.has(x.state));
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
export function lineupCoverage(members: LMember[], answerOf: (id: number) => Answer | undefined, slots: Slot[], subs: string[] = [], asked: Iterable<number> = []): Coverage & { slots: SlotState[] } {
  const r = resolveLineup(slots, members, answerOf, subs), want = expectedIds(members, slots, asked);
  const by: Coverage['by'] = { kan: [], misschien: [], niet: [], geen: [] };
  for (const m of members) {
    const a = answerOf(m.id);
    if (a || want.has(m.id)) by[a ?? 'geen'].push(m);
  }
  const total = by.kan.length + by.misschien.length + by.niet.length + by.geen.length, can = by.kan.length, maybe = by.misschien.length;
  return {
    total, can, maybe, no: by.niet.length, open: by.geen.length,
    green: r.complete,
    level: total ? Math.min(1, (can + maybe / 2) / total) : 0,
    covered: r.slots.filter(x => PLAYED.has(x.state)).map(x => partName(x, members)),
    missing: r.missing, maybeCovers: r.maybeCovers, by, slots: r.slots,
    // quorum.ts's names: whose part is not played yet, and whose part a stand-in plays.
    absent: r.slots.filter(x => !PLAYED.has(x.state) && x.member).map(x => members.find(m => m.id === x.member)).filter((m): m is LMember => !!m),
    replaced: r.slots.filter(x => (x.state === 'over' || x.state === 'invaller') && x.member).map(x => members.find(m => m.id === x.member)).filter((m): m is LMember => !!m),
  };
}

/** A line-up as the editor saves it: trimmed, without empty parts. */
export function cleanSlots(slots: Slot[]): Slot[] {
  return slots.map(s => ({ role: s.role.trim(), ...(s.member ? { member: s.member } : {}) })).filter(s => s.role || s.member);
}
/** Same parts and players in the same order? */
export function sameLineup(a: Slot[], b: Slot[]) {
  return a.length === b.length && a.every((s, i) => norm(s.role) === norm(b[i].role) && (s.member ?? 0) === (b[i].member ?? 0));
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
// "Andere rol…" normalises here with the same synonym list (keep in step).

/** One role of the band's vocabulary (GET /api/planner → role_vocab). */
export interface RoleWord { role: string; usual: number[]; plays: number[]; songs?: number; source: 'leden' | 'liedjes' | 'bezetting' | 'gangbaar' | 'nieuw' }
const SYNONYMS: Record<string, string> = {
  zanger: 'zang', zangeres: 'zang', leadzang: 'zang', 'lead zang': 'zang', vocals: 'zang', vocal: 'zang', 'lead vocals': 'zang', singer: 'zang',
  achtergrondzang: 'tweede stem', 'backing vocals': 'tweede stem', backings: 'tweede stem',
  gitarist: 'gitaar', gitariste: 'gitaar', guitar: 'gitaar',
  bassist: 'bas', bass: 'bas', basgitaar: 'bas', 'bas gitaar': 'bas', basgitarist: 'bas',
  drum: 'drums', drummer: 'drums', drumstel: 'drums', slagwerk: 'drums',
  keys: 'toetsen', keyboard: 'toetsen', keyboards: 'toetsen', toetsenist: 'toetsen',
  pianist: 'piano', organist: 'orgel', violist: 'viool', cellist: 'cello',
  sax: 'saxofoon', saxofonist: 'saxofoon', trompettist: 'trompet', trombonist: 'trombone',
  klarinettist: 'klarinet', fluit: 'dwarsfluit', fluitist: 'dwarsfluit', percussionist: 'percussie',
};
/** A role as the vocabulary keeps it: lower case, one space, a synonym as the band's word ("Zanger" → zang). */
export function normRole(s: string): string {
  const w = s.toLowerCase().split(/\s+/).filter(Boolean).join(' ');
  return [...(SYNONYMS[w] ?? w)].slice(0, 40).join('').trim();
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
