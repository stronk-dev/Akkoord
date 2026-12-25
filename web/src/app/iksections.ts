// Ik's sections (M69, band leader's decision 25 Dec 2026, "Zelfde onderdelen"):
// one list in one order at every width. The phone lists them under Overzicht's
// Kop (ik.ts ikList), the laptop shows them as tabs after Overzicht (#ikTabs),
// and the avatar menu names the same ones. Overzicht's tiles only summarise
// these sections; they add no place of their own.

export type IkSection = 'agenda' | 'wiebetaaldwat' | 'muzikantkaart' | 'uitnodigen' | 'opnames' | 'invalwerk' | 'aantekeningen' | 'instellingen';
export const IK_SECTIONS: IkSection[] = ['agenda', 'wiebetaaldwat', 'muzikantkaart', 'uitnodigen', 'opnames', 'invalwerk', 'aantekeningen', 'instellingen'];

/** The own jobs: a section once the overview names them (overzicht.go: own, deps, notes_kept, notes_here). */
export type Own = 'opnames' | 'invalwerk' | 'aantekeningen';
export const OWN: Own[] = ['opnames', 'invalwerk', 'aantekeningen'];

/** Which own jobs have a section. Mijn opnames whenever the server sends it, empty
 *  too: it is the entry for a first upload, on the phone and the laptop alike. */
export function ownDoors(o: { own?: unknown; deps?: unknown; notes_kept?: number; notes_here?: number }): Set<Own> {
  const have = new Set<Own>();
  if (o.own) have.add('opnames');
  if (o.deps) have.add('invalwerk');
  if (o.notes_kept || o.notes_here) have.add('aantekeningen'); // Mijn notities (M54): own words here, or kept from a band
  return have;
}

export interface IkWho { signedIn: boolean; tier?: string; home?: boolean }

/** May this person open the section? Signed out: only Instellingen (this device).
 *  In no band (tier geen): Instellingen and the own jobs, and when ever let in
 *  (home, UX §4q3) the Muzikantkaart, Uitnodigen, Agenda and Geld too. */
export function sectionAllowed(who: IkWho, s: IkSection | 'overzicht'): boolean {
  if (!who.signedIn) return s === 'instellingen';
  if (who.tier !== 'geen' || s === 'instellingen' || s === 'overzicht' || (OWN as string[]).includes(s)) return true;
  return !!who.home && (s === 'muzikantkaart' || s === 'uitnodigen' || s === 'agenda' || s === 'wiebetaaldwat');
}

/** The sections this person sees, in the one order. */
export function ikSections(who: IkWho, have: Set<Own>): IkSection[] {
  return IK_SECTIONS.filter(s => sectionAllowed(who, s) && (!(OWN as string[]).includes(s) || have.has(s as Own)));
}
