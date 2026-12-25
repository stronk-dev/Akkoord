// Which instrument someone plays in a song (J57, Instruments I1; band
// leader, 20 Dec): the song's Bezetting part first, then their profile in
// that band, then their account. A multi-instrumentalist gets the right
// grips on every song of a set without switching anything on stage. Pure:
// unit-tested in instrumentfor.test.ts; core.ts applies it to the grips.
import { byId, instOf, meets, partWord, type Inst } from '../music/instruments.ts';

/** A part of a song's Bezetting as /api/songroles sends it. */
export interface PartLite { label: string; instrument: string; state: string; players: { id: number; offer?: boolean }[]; own_part?: boolean }
/** The member's profile: this band's instrument (Ik → Instellingen, an id),
 *  their usual roles in this band (Jij in {band}), the instruments on their
 *  Muzikantkaart (the answer of someone in no band) and the account's instrument. */
export interface InstProfile { band?: string; usual?: readonly string[]; card?: readonly string[]; account?: string; /** every role in this band, also the ones not kept as vaste rol (line marks only) */ roles?: readonly string[] }
export interface Playing {
  /** The instrument (undefined: nothing known, the sheet keeps the account's grips). */
  inst?: Inst;
  /** Where it came from: the song's Bezetting, the band profile or the account. */
  source: 'song' | 'band' | 'account';
  /** The member's parts in this song, as the Bezetting names them. */
  parts: string[];
  /** Of those, the vocal parts marked Backing (zingt mee) in the Bezetting: they sing the 2e stem (R2-13). */
  backing?: string[];
}

const pick = (s?: string) => (s ? byId(s) ?? instOf(s) : undefined);
/** Private suggestions for a card or opt-in list. Never suggest the app's
 *  default guitar or a one-off song part as a personal instrument. */
export function profileInstruments(p: InstProfile): string[] {
  const suggested = new Set<string>();
  const band = pick(p.band);
  if (band) suggested.add(partWord(band.word));
  for (const role of [...p.usual ?? [], ...p.card ?? []]) {
    const inst = instOf(role);
    if (inst) suggested.add(partWord(inst.word));
  }
  const account = pick(p.account);
  if (!suggested.size && account) suggested.add(partWord(account.word));
  return [...suggested];
}

/** The more exact of a part's instrument and the player's own: a "bas" part
 *  played by someone whose instrument is the 5-snarige bas gets its grips. */
function refine(part: Inst, own: (Inst | undefined)[]): Inst {
  if (part.written && part.written !== 'ask') return part;
  return own.find(o => o && o.id !== part.id && meets(part.word, o.word) && o.family === part.family) ?? part;
}

/** The best instrument among words someone plays (roles or a card): one with grips first. */
function fromWords(words?: readonly string[]): Inst | undefined {
  const insts = (words ?? []).map(r => instOf(r)).filter((i): i is Inst => !!i);
  // bas: the bass's grips; a singer's role alone hides no grips: the song's part or a chosen instrument does.
  return insts.find(i => i.grip) ?? insts.find(i => i.written);
}

/** Where the instrument outside a song comes from (P0-30, asked once): a choice
 *  made for this band overrides; else the usual roles in this band; else the
 *  Muzikantkaart; else an earlier own choice of the account; else nothing yet. */
export type OwnSource = 'chosen' | 'roles' | 'card' | 'account' | 'none';
export function ownInstrument(p: InstProfile): { inst?: Inst; source: OwnSource } {
  const band = pick(p.band);
  if (band) return { inst: band, source: 'chosen' };
  const roles = fromWords(p.usual);
  if (roles) return { inst: roles, source: 'roles' };
  const card = fromWords(p.card);
  if (card) return { inst: card, source: 'card' };
  const account = pick(p.account);
  return account ? { inst: account, source: 'account' } : { source: 'none' };
}

export function instrumentFor(member: number, parts: readonly PartLite[] | null | undefined, p: InstProfile): Playing {
  const band = pick(p.band), account = pick(p.account);
  const roles = fromWords(p.usual) ?? fromWords(p.card);
  const mine = (parts ?? []).filter(x => x.state === 'assigned' && x.players.some(a => a.id === member && !a.offer));
  const names = mine.map(x => x.label || x.instrument).filter(Boolean);
  const insts = mine.map(x => pick(x.instrument) ?? instOf(x.label)).filter((i): i is Inst => !!i);
  if (insts.length) {
    // Grips follow the part that has them (bas and zang: the bass's); else the first part.
    const own = [band, roles, account];
    const exact = insts.map(i => refine(i, own));
    const backing = mine.filter(x => x.own_part === false).map(x => x.label || x.instrument).filter(Boolean);
    return { inst: exact.find(i => i.grip) ?? exact.find(i => i.written) ?? exact[0], source: 'song', parts: names, ...(backing.length ? { backing } : {}) };
  }
  if (band) return { inst: band, source: 'band', parts: names };
  if (roles) return { inst: roles, source: 'band', parts: names };
  return { inst: account, source: 'account', parts: names };
}

/** The chart follows the player's parts even when somebody else is the
 * only person in the line-up. Unlike diagrams it has no default guitar. */
export function sheetParts(member: number, parts: readonly PartLite[] | null, profile: InstProfile, choice = '') {
  const who = instrumentFor(member, parts, profile);
  const own = new Set(who.parts);
  if (own.size) {
    for (const p of parts ?? []) if (p.state === 'assigned' && p.players.some(a => a.id === member && !a.offer) && p.instrument)
      own.add(p.instrument);
  } else if (who.source === 'band' && pick(profile.band)) {
    own.add(partWord(who.inst!.word));
  } else if (profile.usual?.length) {
    for (const role of profile.usual) if (role) own.add(role);
  } else if (who.inst) own.add(partWord(who.inst.word));
  const fallback = !own.size;
  if (fallback && choice && choice !== 'all') own.add(choice);
  const names = new Set((parts ?? []).flatMap(p => [p.label, p.instrument]).filter(Boolean));
  return { mine: [...own], names: [...new Set([...names, ...own])], fallback };
}

/** Where grip diagrams go on the sheet and Podium (P59 B5). An instrument
 *  without grips (zang, sax, drums, toetsen) shows none. A place the member
 *  chose in Blad → Scherm (explicit) always wins; without one a gitaar keeps
 *  the default and bas (grips exist, but bassists rarely read them) shows none. */
export type GripPlace = 'top' | 'sections' | 'off';
export function gripPlace(inst: Inst | undefined, explicit: GripPlace | undefined, fallback: GripPlace): GripPlace {
  if (inst && !inst.grip) return 'off';
  if (explicit) return explicit;
  return inst && !inst.chordal ? 'off' : fallback;
}

/**
 * The parts a member's line marks follow (W79, M46): the song's Bezetting
 * when it names them; else what the sheet shows as theirs plus the roles they
 * keep in this band and on their card. A singer without a part in this song
 * is never read as the app's default guitar: a "zang" role marks the lead and
 * samen lines, also when this band's instrument is a guitar.
 */
export function cueParts(who: Playing, mine: readonly string[], p: InstProfile): string[] {
  if (who.source === 'song' && who.parts.length) return who.parts;
  // Only the account's instrument known (often the old default guitar): it says nothing about singing.
  const shown = who.source === 'account' ? [] : mine;
  return [...new Set([...shown, ...(p.usual ?? []), ...(p.roles ?? []), ...(p.card ?? [])].filter(Boolean))];
}
