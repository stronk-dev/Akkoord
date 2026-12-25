// Plek laten overnemen (V12, store/seatclaim.go): a lid hands one person the
// single-use link for one unclaimed seat of an imported band. The link is
// shown once, in this dialog, and never stored or listed again.
import { locale, t as uiText } from './i18n.ts';
import { api, esc, modal, toast, copy } from './core.ts';
import { reauth } from './security.ts';

interface Made { token: string; path: string; expires: number; waits?: boolean }

const until = (s: number) => new Date(s * 1000).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** The member menu: "Plek laten overnemen…" on a seat nobody signs in as yet. */
export async function startSeatClaim(m: { id: number; name: string }, done?: () => void) {
  const ok = await modal({ title: uiText('seat.claimTitle', { name: m.name }), icon: 'link', ok: uiText('seat.claimMake'),
    note: esc(uiText('seat.claimNote', { name: m.name })) });
  if (ok !== true) return;
  const call = () => api<Made>('POST', `/api/members/${m.id}/seat-claim`);
  let r = await call();
  // It hands someone a seat with its history: a session that proved itself lately (DESIGN §6.3).
  if (r.status === 403 && (r.j as any)?.reauth) {
    if (!await reauth(undefined, uiText('seat.reauthWhy'))) return;
    r = await call();
  }
  if (!r.ok) {
    toast(r.status === 409 ? uiText('seat.notSeat', { name: m.name }) : uiText('seat.claimFailed'), 6000, 'shake');
    done?.();
    return;
  }
  const url = location.origin + r.j.path;
  const share = 'share' in navigator;
  const again = await modal({ title: uiText('seat.linkTitle', { name: m.name }), icon: 'link', ok: uiText(share ? 'seat.share' : 'context.copyLink'), cancel: uiText('common.close'),
    note: `<a class="seatlink" id="seatLink" href="${esc(r.j.path)}">${esc(url)}</a><br><br>${esc(uiText(r.j.waits ? 'seat.linkNoteFourEyes' : 'seat.linkNote', { name: m.name, until: until(r.j.expires) }))}` });
  if (again === true) {
    if (share) { try { await navigator.share({ title: uiText('seat.linkTitle', { name: m.name }), url }); done?.(); return } catch { /* cancelled: copy below */ } }
    toast(await copy(url) ? uiText('context.copied') : uiText('copy.linkAbove'));
  }
  done?.();
}
