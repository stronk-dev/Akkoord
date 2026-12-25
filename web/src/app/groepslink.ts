import { api } from './core.ts';
import { delen, shareLink } from './delen.ts';
import { dateLine, voteLine } from './delenpure.ts';
// The same group link for a date and a vote (G22, UX §4bb). A date's Delen
// hands the group chat the date's line with a link that opens without
// sign-in (/prik/a…): anyone answers kan, misschien or kan niet for anyone,
// in one tap. An open song proposal's Delen does the same for its vote
// (/stemmen/…). The server derives the link; nothing is stored. When it
// cannot be had (offline), the date falls back to its app page (E11).
// A set's Delen (M21) hands out the set's group link (/setlijst/…): the
// order, keys, lengths and scat sheets without sign-in; the server makes it
// on first use and a lid revokes it in Band → Leden → Links.

interface DateEv { id: number; kind: string; day: string; part?: string; start?: string; place?: string; state?: string }

/** Delen on a date: its line and its group link. slug: another band's date (Vandaag's regelaar lines). */
export async function shareDate(e: DateEv, today: string, title: string, slug?: string) {
  const r = await api<{ link: string }>('GET', `${slug ? '/api/b/' + encodeURIComponent(slug) : '/api'}/planner/events/${e.id}/link`, undefined, true);
  if (r.ok && r.j?.link) return shareLink(dateLine(e, today), location.origin + r.j.link, title);
  return delen(dateLine(e, today), `${slug ? '/b/' + encodeURIComponent(slug) : ''}/afspraak/${e.id}?kom=1`, title);
}

/** Delen on an open song proposal: its line and its vote link. */
export async function shareVote(p: { id: number; kind: string; title: string; artist?: string }) {
  const r = await api<{ link: string }>('GET', `/api/threads/${p.id}/link`, undefined, true);
  if (!r.ok || !r.j?.link) return false;
  await shareLink(voteLine(p), location.origin + r.j.link, `${p.title} · Akkoord`);
  return true;
}

/** Delen on a set (M21): its line and its group link; offline, its app page. */
export async function shareSet(id: number, line: string, title: string) {
  const r = await api<{ link: string }>('POST', `/api/setlists/${id}/link`, undefined, true);
  if (r.ok && r.j?.link) return shareLink(line, location.origin + r.j.link, title);
  return delen(line, `/setlijsten/${id}`, title);
}
