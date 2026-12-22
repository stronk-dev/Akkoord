// Luisteren on a setlist (E41): which songs play from the band's takes and
// which play whole through the member's own Spotify. Pure: setlists.ts offers
// the ways and builds the queue, follow.ts plays it.

/** takes: band takes only (a song without one is a gap); fill: takes first, a
 *  song without one plays its Spotify track; spotify: Spotify first, a song
 *  without a track plays its take. */
export type ListenWay = 'takes' | 'fill' | 'spotify';
export type ListenFrom = 'take' | 'spotify' | '';

/** Per set song (with or without a take, with or without a Spotify track): what plays. */
export function listenOrder(take: boolean[], track: boolean[], way: ListenWay): ListenFrom[] {
  return take.map((t, i) => way === 'takes' ? (t ? 'take' : '')
    : way === 'fill' ? (t ? 'take' : track[i] ? 'spotify' : '')
    : track[i] ? 'spotify' : t ? 'take' : '');
}

export interface ListenOption { way: ListenWay; order: ListenFrom[]; takes: number; spotify: number; gaps: number }

/**
 * The ways worth offering, in this order: takes first, Spotify first, takes
 * only. A way that plays exactly what an earlier one plays is left out, and so
 * is one that plays nothing. Empty when no song has a Spotify track: then
 * Luisteren plays the takes at once, as it always did.
 */
export function listenOptions(take: boolean[], track: boolean[]): ListenOption[] {
  if (!track.some(Boolean)) return [];
  const out: ListenOption[] = [];
  for (const way of ['fill', 'spotify', 'takes'] as const) {
    const order = listenOrder(take, track, way);
    const n = (k: ListenFrom) => order.filter(x => x === k).length;
    const o = { way, order, takes: n('take'), spotify: n('spotify'), gaps: n('') };
    if (!o.takes && !o.spotify) continue;
    if (out.some(x => x.order.join() === order.join())) continue;
    out.push(o);
  }
  return out;
}
