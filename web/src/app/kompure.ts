// Kom je?'s management rules, shared by the planner's day sheet, the afspraak
// page's Kom block (W22) and Vandaag (W23). Pure: no DOM, no i18n.

export interface KomEvent { id: number; day: string; part: string; start?: string; state: string }

/** A date of today that has begun, from its start or its day part's (store.EventStart). From then on
 *  Herinner is no longer offered (the server refuses it too, S63); an answer is still taken. */
export const begunAt = (e: { day: string; part: string; start?: string }, today: string, clock: string) =>
  e.day === today && clock >= (e.start || (e.part === 'middag' ? '14:00' : '20:00'));

/**
 * May this person nudge who has not answered this appointment (Herinner)? Only whoever may manage it,
 * for a date that goes ahead, from today on and not yet begun, while somebody else still has to answer,
 * and only for the first appointment that goes ahead on that day part (the question is per day part).
 * othersOpen: how many others have not answered; left out where the caller asks about one face.
 */
export function mayRemind(e: KomEvent, o: { manage: boolean; today: string; clock: string; firstLive?: number; othersOpen?: number }) {
  if (!o.manage || e.state === 'geschrapt' || e.day < o.today || begunAt(e, o.today, o.clock)) return false;
  return (o.othersOpen ?? 1) > 0 && (o.firstLive === undefined || o.firstLive === e.id);
}
