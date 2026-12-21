// An online check never extends the original 30-day window.
export const travelLifetime = 30 * 24 * 60 * 60 * 1000;
export interface TravelStamp { id: number; saved: number; version: string }
export interface TravelCopy extends TravelStamp { account: number; kept: number }
export function usable(copy: TravelCopy, account: number, now: number, verified?: ReadonlyMap<number,string>) {
  return account > 0 && copy.account === account && copy.id > 0 && !!copy.version
    && now >= copy.kept && now - copy.kept < travelLifetime
    && (!verified || verified.get(copy.id) === copy.version);
}
export function saveOrder(a: TravelStamp, b: TravelStamp) { return b.saved - a.saved || b.id - a.id }
