// Stems played in sync, and the loop of the play-along dock. Pure: the player
// (app/player.ts stemsSource) has one <audio> per stem; the first is the
// clock (the master) and the others follow it. Why media elements and not Web
// Audio buffers: a stem streams (no full decode: five 4-minute stems would be
// ~400 MB of float samples), and slow-down keeps its pitch (preservesPitch),
// which an AudioBufferSourceNode's playbackRate cannot. The price is drift of
// a few tens of ms between elements, corrected here: small drift by nudging the
// follower's rate (inaudible with pitch kept), large drift by a seek.

/** Followers within this of the master are left alone (seconds). */
export const SOFT = 0.03;
/** Beyond this a follower jumps to the master's time instead of catching up. */
export const HARD = 0.25;
/** The largest rate nudge while catching up (3 %: a 0.1 s drift is gone in ~3 s). */
export const NUDGE = 0.03;

/** What to do with a follower at time f when the master is at m and plays at rate. */
export function correct(m: number, f: number, rate: number): { seek: number | null; rate: number } {
  const d = f - m; // > 0: the follower is ahead
  if (Math.abs(d) > HARD) return { seek: m, rate };
  if (Math.abs(d) <= SOFT) return { seek: null, rate };
  const n = Math.max(-NUDGE, Math.min(NUDGE, d * 0.5));
  return { seek: null, rate: rate * (1 - n) };
}

export interface StemState { label: string; mute: boolean; solo: boolean; vol: number }

/**
 * The gain of each stem: with any stem soloed only the soloed ones sound
 * (mute still wins on a soloed stem), otherwise every stem that is not muted,
 * at its own volume (0..1).
 */
export function stemGains(s: StemState[]): number[] {
  const solo = s.some(x => x.solo);
  return s.map(x => (x.mute || (solo && !x.solo) ? 0 : Math.max(0, Math.min(1, x.vol))));
}

/** A loop from a to b (seconds, b > a). */
export interface Loop { a: number; b: number }
/** Where to jump when playing at t inside a loop: back to a once t reaches b (or t is before a by more than a beat). */
export function loopJump(l: Loop | null, t: number): number | null {
  if (!l || l.b <= l.a) return null;
  return t >= l.b || t < l.a - 1 ? l.a : null;
}

/** Slow-down steps offered for practising (pitch kept). */
export const RATES = [0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1];
