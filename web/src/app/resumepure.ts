// Where you were, per band (W54, the band leader's choice of 23 Dec for S99:
// everything stops on a band switch, and coming back offers to go on). A band
// switch is a fresh page; before it leaves, the page keeps the playing take's
// second and Meespelen's song and section under this band and member's key,
// akkoord.resume.{owner}. Back in the band (or after a plain reload) the mini
// player's place offers *Verder luisteren · m:ss* and *Verder meespelen bij
// {sectie}*. Pure: the value and when an offer is still worth showing.

export const RESUME_PREFIX = 'akkoord.resume.';
/** An offer older than this is not shown: nobody remembers last month's second. */
export const RESUME_AGE = 7 * 864e5;

export interface RecSpot { id: number; name: string; t: number; at: number }
export interface AlongSpot { song: number; title: string; section: string; source: string; t: number; at: number }
export interface Spot { rec?: RecSpot; along?: AlongSpot }

export const resumeKey = (owner: string) => RESUME_PREFIX + owner;

const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x) ? x : NaN;
const str = (x: unknown, max = 200) => typeof x === 'string' ? x.slice(0, max) : '';

/** Read a stored spot; only the known fields, only fresh ones. */
export function readSpot(raw: string | null, now: number): Spot {
  if (!raw) return {};
  let j: any;
  try { j = JSON.parse(raw) } catch { return {} }
  const out: Spot = {};
  const r = j?.rec, a = j?.along;
  if (r && num(r.id) > 0 && num(r.t) >= 0 && num(r.at) > 0 && now - r.at <= RESUME_AGE) out.rec = { id: r.id, name: str(r.name), t: r.t, at: r.at };
  if (a && num(a.song) > 0 && num(a.t) >= 0 && num(a.at) > 0 && now - a.at <= RESUME_AGE) out.along = { song: a.song, title: str(a.title), section: str(a.section, 80), source: str(a.source, 300), t: a.t, at: a.at };
  return out;
}

/** The stored form; null when nothing is left to offer (remove the key). */
export function writeSpot(s: Spot): string | null {
  return s.rec || s.along ? JSON.stringify(s) : null;
}

/** Worth offering: past the first seconds and not at the very end. */
export const worthKeeping = (t: number, duration: number) => t >= 3 && (!duration || t < duration - 3);
