// The owner's own numbers (DESIGN §7.0.5, U29, E17, E83): the follower total,
// for a band's lids in Band → Bandpagina → Releases and for a musician on
// their own channel, and per release the people who listened (one real
// listen, once per person; see listencount.ts). Counts only: the server
// never says who listened or who follows.

import { locale, t, tn } from './i18n.ts';

export interface BandNumbers { followers: number }

/** The follower total in words. */
export function followersLine(n: BandNumbers): string {
  return tn('plays.followers', n.followers);
}

/** The people who listened to a release, with what it counts in the label
 *  itself, and the day counting began when that was after the release. ''
 *  when the viewer does not get the count. */
export function listensLine(x: { listened?: number; listen_since?: number }): string {
  if (x.listened === undefined) return '';
  const n = x.listened ? tn('listens.people', x.listened) : t('listens.none');
  if (!x.listen_since) return n;
  const when = new Date(x.listen_since).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
  return `${n} (${t('listens.from', { when })})`;
}
