// The owner's own numbers (DESIGN §7.0.5, U29, E17): the follower total, for
// a band's lids in Band → Bandpagina → Releases and for a musician on their
// own channel. Counts only: the server never says who follows.
// Plays are not shown: the earlier count took any start or automatic download
// of the file as a play. They return only under the rule in DESIGN §7.0.5.

import { tn } from './i18n.ts';

export interface BandNumbers { followers: number }

/** The follower total in words. */
export function followersLine(n: BandNumbers): string {
  return tn('plays.followers', n.followers);
}
