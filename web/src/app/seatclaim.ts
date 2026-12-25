// Plek laten overnemen (V12, store/seatclaim.go): a lid hands one person the
// single-use link for one unclaimed seat of an imported band. The link is
// shown once, in this dialog, and never stored or listed again.
import { locale, t as uiText } from './i18n.ts';
import { api, esc, modal, toast, copy, formDialog, uid, TIER_NAME } from './core.ts';
import { icon } from './icons.ts';
import { reauth } from './security.ts';

interface Made { token: string; path: string; expires: number; waits?: boolean }

const until = (s: number) => new Date(s * 1000).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** The member menu: "Plek laten overnemen…" on a seat nobody signs in as yet. */
export async function startSeatClaim(m: { id: number; name: string }, done?: () => void, asked = false) {
  const ok = asked || await modal({ title: uiText('seat.claimTitle', { name: m.name }), icon: 'link', ok: uiText('seat.claimMake'),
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

type SeatTier = 'lid' | 'invaller' | 'aanhang';
const TIER_WHY: Record<SeatTier, () => string> = { lid: () => uiText('seat.addTierLid'), invaller: () => uiText('seat.addTierInvaller'), aanhang: () => uiText('seat.addTierAanhang') };

/** The name and tier of someone without an account (A2 M39): null when cancelled. */
function seatForm(taken = ''): Promise<{ name: string; tier: SeatTier } | null> {
  return new Promise(resolve => {
    const { dialog: d, show } = formDialog('ask');
    const id = 'dlg' + uid();
    d.className = 'dlg'; d.id = 'seatAdd'; d.setAttribute('aria-labelledby', id);
    const tier = (t: SeatTier, on = false) => `<label><input type="radio" name="tier" value="${t}"${on ? ' checked' : ''}><b>${esc(TIER_NAME[t])}</b><span class="small">${esc(TIER_WHY[t]())}</span></label>`;
    d.innerHTML = `<form method="dialog"><h2 id="${id}">${icon('user')}<span>${esc(uiText('seat.addTitle'))}</span></h2>
      <p class="small">${esc(uiText('seat.addWhy'))}</p>
      <label class="dlgf"><span>${esc(uiText('seat.addName'))}</span><input name="name" id="seatName" required maxlength="40" autocomplete="off" value="${esc(taken)}"></label>
      ${taken ? `<p class="small err" id="seatTaken" role="alert">${esc(uiText('seat.addTaken', { name: taken }))}</p>` : ''}
      <fieldset class="tiersel" id="seatTier"><legend class="small">${esc(uiText('seat.addAs'))}</legend>${tier('lid', true)}${tier('invaller')}${tier('aanhang')}</fieldset>
      <div class="dlga"><button type="button" value="">${esc(uiText('common.cancel'))}</button><button class="pri" value="ok" id="seatGo">${esc(uiText('seat.addGo'))}</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: { name: string; tier: SeatTier } | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); resolve(v) };
    const f = d.querySelector('form')!;
    f.onsubmit = e => {
      e.preventDefault();
      const name = (f.elements.namedItem('name') as HTMLInputElement).value.trim();
      if (!name) return;
      end({ name, tier: ((f.querySelector('input[name=tier]:checked') as HTMLInputElement)?.value ?? 'lid') as SeatTier });
    };
    d.onclose = () => end(null);
    const surface = show({ onDismiss: () => end(null) });
    (d.querySelector('button[value=""]') as HTMLButtonElement).onclick = () => { void surface.dismiss() };
    const inp = d.querySelector<HTMLInputElement>('#seatName')!;
    inp.focus(); inp.select();
  });
}

/** Band → Leden: "Iemand zonder account" (A2 M39, FT-2). A lid adds a
 *  bandmate who does not use Akkoord (yet) by name; the band answers for
 *  them (via) and they count once answered for. Their own link to take
 *  the place over is offered at once, and stays in the member menu. */
export async function addSeat(done?: () => void) {
  let taken = '';
  for (;;) {
    const v = await seatForm(taken);
    if (!v) return;
    const r = await api<{ id: number; name: string; tier: string }>('POST', '/api/members', v);
    if (r.status === 409) { taken = v.name; continue }
    if (!r.ok) { toast((r.j as any)?.refused ? uiText('seat.addRefused') : uiText('seat.addFailed'), 6000, 'shake'); return }
    done?.();
    const m = { id: r.j.id, name: r.j.name };
    const link = await modal({ title: uiText('seat.addedTitle', { name: m.name }), icon: 'check', ok: uiText('seat.addedLink', { name: m.name }), cancel: uiText('seat.addedLater'),
      note: esc(uiText('seat.addedNote', { name: m.name })) });
    if (link === true) await startSeatClaim(m, done, true);
    return;
  }
}
