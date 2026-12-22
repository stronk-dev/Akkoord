// The pure half of listencount.ts (DESIGN §7.0.5, E83): when a release has
// really been listened to. internal/server/releaselisten.js has the same
// rule for the public page and the embed.

export const LISTEN_SECONDS = 30;

/** Seconds of real playback a release of this duration needs. */
export function listenNeed(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return LISTEN_SECONDS;
  return Math.min(LISTEN_SECONDS, Math.max(1, duration - 1));
}

export interface ListenClock { heard: number; last: number | null; sent: boolean }
export const listenClock = (): ListenClock => ({ heard: 0, last: null, sent: false });

/** One timeupdate: t the element's position, playing whether it plays,
 *  rate its playback rate. Only a small forward step is time heard. */
export function listenStep(c: ListenClock, t: number, playing: boolean, rate = 1) {
  if (!playing) { c.last = null; return }
  if (c.last !== null && t > c.last && t - c.last <= 1.5 * Math.max(1, rate) + 0.5) c.heard += t - c.last;
  c.last = t;
}

/** The release an element plays: named on it, or in its own URL. */
const RELEASE = /\/api\/(?:b\/[^/]+\/)?releases\/(\d+)\/(?:audio|play|video)(?:[?#]|$)/;
export function releaseOf(src: string, named = '', playUrl = ''): number {
  const m = RELEASE.exec(src) ?? (src.startsWith('blob:') && /^\d+$/.test(named) ? [named, named] : null) ?? RELEASE.exec(playUrl);
  return m ? Number(m[1]) : 0;
}

