// Which instrument someone plays in a song (J57, Instruments I1; band
// leader, 20 Dec): the song's Bezetting part first, then their profile in
// that band, then their account. A multi-instrumentalist gets the right
// grips on every song of a set without switching anything on stage. Pure:
// unit-tested in instrumentfor.test.ts; core.ts applies it to the grips.
import { byId, instOf, meets, partWord, type Inst } from '../music/instruments.ts';

/** A part of a song's Bezetting as /api/songroles sends it. */
export interface PartLite { label: string; instrument: string; state: string; players: { id: number; offer?: boolean }[] }
/** The member's profile: this band's instrument (Ik → Instellingen, an id),
 *  their usual roles in this band (Ik → Profiel) and the account's instrument. */
export interface InstProfile { band?: string; usual?: readonly string[]; account?: string }
export interface Playing {
  /** The instrument (undefined: nothing known, the sheet keeps the account's grips). */
  inst?: Inst;
  /** Where it came from: the song's Bezetting, the band profile or the account. */
  source: 'song' | 'band' | 'account';
  /** The member's parts in this song, as the Bezetting names them. */
  parts: string[];
}

const pick = (s?: string) => (s ? byId(s) ?? instOf(s) : undefined);
/** Private suggestions for a card or opt-in list. Never suggest the app's
 *  default guitar or a one-off song part as a personal instrument. */
export function profileInstruments(p: InstProfile): string[] {
  const suggested = new Set<string>();
  const band = pick(p.band);
  if (band) suggested.add(partWord(band.word));
  for (const role of p.usual ?? []) {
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

export function instrumentFor(member: number, parts: readonly PartLite[] | null | undefined, p: InstProfile): Playing {
  const band = pick(p.band), account = pick(p.account);
  const usual = (p.usual ?? []).map(r => instOf(r)).filter((i): i is Inst => !!i);
  // The usual roles pick among instruments with grips (bas: the bass's); a
  // singer's role alone hides no grips: the song's part or a chosen instrument does.
  const roles = usual.find(i => i.grip) ?? usual.find(i => i.written);
  const mine = (parts ?? []).filter(x => x.state === 'assigned' && x.players.some(a => a.id === member && !a.offer));
  const names = mine.map(x => x.label || x.instrument).filter(Boolean);
  const insts = mine.map(x => pick(x.instrument) ?? instOf(x.label)).filter((i): i is Inst => !!i);
  if (insts.length) {
    // Grips follow the part that has them (bas and zang: the bass's); else the first part.
    const own = [band, roles, account];
    const exact = insts.map(i => refine(i, own));
    return { inst: exact.find(i => i.grip) ?? exact.find(i => i.written) ?? exact[0], source: 'song', parts: names };
  }
  if (band) return { inst: band, source: 'band', parts: names };
  if (roles) return { inst: roles, source: 'band', parts: names };
  return { inst: account, source: 'account', parts: names };
}
