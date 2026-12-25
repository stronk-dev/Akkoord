// A Leerlijst from one gig (E91, UX §4q): pure rules for the gig page's
// set block, tested on their own. Who can get the list (invallers first),
// who is picked by default, and what the band sees of each list (a count
// only when its owner shares it).

export interface LearnMember { id: number; name: string; tier?: string }
export interface GigList { member: number; name: string; event?: number; event_day?: string; share: boolean; total: number; done?: number; changed?: boolean }
export interface Candidate { id: number; name: string; invaller: boolean; list?: GigList }

/** Lids and invallers (never aanhang, oud-lid or wacht), invallers first;
 *  oneself only when nobody else is there. */
export function learnCandidates(members: LearnMember[], lists: GigList[], me: number): Candidate[] {
  const players = members.filter(m => !m.tier || m.tier === 'lid' || m.tier === 'invaller');
  const others = players.filter(m => m.id !== me);
  const pool = others.length ? others : players;
  return pool.map(m => ({ id: m.id, name: m.name, invaller: m.tier === 'invaller', list: lists.find(l => l.member === m.id) }))
    .sort((a, b) => +b.invaller - +a.invaller);
}

/** Pre-selected: an invaller without a list for this event, else anyone
 *  without one, else the first. 0 when there is nobody. */
export function learnPick(cands: Candidate[], event: number): number {
  const without = cands.filter(c => c.list?.event !== event);
  return (without.find(c => c.invaller) ?? without[0] ?? cands[0])?.id ?? 0;
}

/** The lists made for this event, as the band sees them. */
export const gigLists = (lists: GigList[], event: number) => lists.filter(l => l.event === event);

/** What making the list does for this person: new, a remake of this
 *  event's list (ticks kept), or replacing a list for another date. */
export function learnAction(c: Candidate | undefined, event: number): 'make' | 'update' | 'replace' {
  if (!c?.list) return 'make';
  return c.list.event === event ? 'update' : 'replace';
}

/** The song verb "Op de werklijst van…" (M54, A2 COH-3): the players to choose from,
 *  "mij" first (one's own werklijst), then the others in the order the band lists them. */
export function songListRows(members: (LearnMember & { roles?: string[] })[], me: number, meLabel: string): { id: number; name: string; detail?: string }[] {
  const players = members.filter(m => !m.tier || m.tier === 'lid' || m.tier === 'invaller');
  const self = players.find(m => m.id === me);
  return [...(self ? [{ id: self.id, name: meLabel, detail: self.roles?.join(' · ') }] : []),
    ...players.filter(m => m.id !== me).map(m => ({ id: m.id, name: m.name, detail: m.roles?.join(' · ') }))];
}
