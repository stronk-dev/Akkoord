import { serverProblem } from './serverproblem.ts';
import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Musicians invite musicians (DESIGN §6.4, internal/server/accountinvites.go).
//
// Ik → Uitnodigen (/ik/uitnodigen): "Ken je een muzikant die er nog niet
// is?". Up to three open single-use links (the admin may set another
// number), each with a note for yourself, 14 days valid; a used one comes
// back once that person's probation is over. Below: who you invited and
// who invited you, only for you. On probation, or paused after a moderation
// action of someone you invited, the button gives way to one line saying
// why. This is not a band invite: that stays in Band → Leden.
//
// The link /i/{code} (main.ts links → musicianJoin): who invites you, your
// name, instrument and region (for the Muzikantkaart, which stays off) and
// the 16+ tick; the account is made in no band and lands on Vandaag, where
// K54's joining sheet (secondway.ts openSecondWay('join')) asks for a second
// way in: a synced passkey, the e-mail address, the 12 words.

import { t as labelText } from './i18n.ts';
import { $, api, app, esc, toast, copy, arm, mascot } from './core.ts';
import { icon } from './icons.ts';
import { loadRegions, regionOptions } from './regions.ts';
import { openLogin } from './login.ts';

interface Open { ref: string; note?: string; created: number; expires: number }
interface Invitee { name: string; since: number; probation?: number; gone?: boolean }
interface Mine { quota: number; free: number; open: Open[]; invitees: Invitee[]; invited_by?: string; paused?: boolean; probation?: number; frozen?: boolean; no_home?: boolean }

const day = (s: number) => new Date(s * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
const dayLong = (s: number) => new Date(s * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

const CSS = `
#ikInvite .ivslots{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
#ikInvite .ivslot{width:14px;height:14px;border-radius:50%;border:2px solid var(--acc);display:inline-block}
#ikInvite .ivslot.used{background:var(--acc)}
#ikInvite .ivrow{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)}
#ikInvite .ivrow:first-child{border-top:0}
#ikInvite .ivrow b{overflow-wrap:anywhere}
#ikInvite .ivnew{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end}
#ikInvite .ivnew input{flex:1 1 220px;min-width:0;min-height:44px;font-size:16px}
#ikInvite .ivmade input{width:100%;min-height:44px;font-size:16px}
#ikInvite .ivnote{border-left:3px solid var(--acc);padding:6px 10px;margin:8px 0}
#inbox .mjform{display:grid;gap:8px;margin-top:8px;max-width:420px}
#inbox .mjform input,#inbox .mjform select{min-height:44px;font-size:16px;width:100%}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

// ---------- Ik → Uitnodigen ----------

/** The pane (made once, next to the others; ik.ts shows it). */
export function invitePane(): HTMLElement {
  let s = document.getElementById('ikInvite');
  if (!s) {
    s = document.createElement('section');
    s.id = 'ikInvite'; s.className = 'ikpane'; s.hidden = true;
    $('ikCard').after(s);
  }
  return s;
}

let made: { url: string; note: string } | null = null; // the link just made: its code is shown only now

export async function showInvites(el: HTMLElement) {
  style();
  const r = await api<{ invites: Mine; server_paused?: boolean; message?: string }>('GET', '/api/me/uitnodigingen');
  if (!r.ok) { el.innerHTML = `<p class="small">${uiText('uiBand.uitnodigenLuktNuNiet')}</p>`; return }
  const m = r.j.invites, used = m.quota - m.free;
  const slots = m.quota > 12 ? '' : Array.from({ length: m.quota }, (_, i) => `<span class="ivslot${i < used ? ' used' : ''}"></span>`).join('');
  // Why you cannot invite now, in the order you could act on it.
  const why = m.no_home ? uiText('uiBand.uitnodigenKanZodraJeBent')
    : m.probation ? `${uiText('uiBand.uitnodigenKanVanaf')} ${dayLong(m.probation)}${uiText('uiBand.jeProeftijdDuurt14Dagen')}`
    : m.paused ? uiText('uiBand.jeUitnodigingenStaanStilTot')
    : m.frozen ? uiText('uiBand.jeBerichtenInGedeeldePlekken')
    : r.j.server_paused ? uiText('uiBand.nieuweUitnodigingenMakenStaatOp') + (r.j.message ? ` ${uiText('uiBand.berichtVanDeBeheerder')}${esc(r.j.message)}”` : '')
    : m.quota === 0 ? uiText('uiBand.opDezeServerKunJe') : '';
  const can = !why && m.free > 0;
  el.innerHTML = `<h2>${icon('users')} ${uiText('ik.tabInvite')}</h2>
    <p>${uiText('uiBand.kenJeEenMuzikantDie')}</p>
    ${made ? `<div class="accountBox ivmade" id="ivMade"><b>${icon('check')} Uitnodiging gemaakt${made.note ? ' · ' + esc(made.note) : ''}</b>
      <input readonly aria-label="${uiAttribute('gigsub.link')}" value="${esc(made.url)}">
      <span class="small">${uiText('uiBand.eenKeerTeGebruiken14')}</span>
      <div class="row">${'share' in navigator ? `<button class="pri" data-iv="share">${icon('share')} ${uiText('setlist.share')}</button>` : ''}<button data-iv="copy"${'share' in navigator ? '' : ' class="pri"'}>${icon('copy')} ${uiText('gigsub.copy')}</button></div></div>` : ''}
    <div class="accountBox"><b>${uiText('uiBand.jeOpenUitnodigingen')}</b>
      <span class="ivslots" aria-label="${esc(uiText('invites.slotsUsed', {n: used, total: m.quota}))}">${slots} <span class="small">${esc(uiText('invites.slotsFree', {n: m.free, total: m.quota}))}</span></span>
      ${why ? `<p class="ivnote" data-iv="why">${why}</p>`
        : can ? `<form class="ivnew" id="ivNew"><label class="field" style="flex:1 1 220px"><span>${uiText('uiBand.notitieVoorJezelfOptioneel')}</span><input id="ivNote" maxlength="60" placeholder="${uiAttribute('uiBand.voorFemkeGitaar')}" autocomplete="off"></label>
          <button class="pri">${icon('plus')} ${uiText('uiBand.uitnodigingMaken')}</button></form>`
        : `<p class="small" data-iv="full">${uiText('uiBand.alleUitnodigingenZijnInGebruik')}</p>`}
      <div id="ivOpen">${m.open.map(o => `<div class="ivrow" data-ref="${esc(o.ref)}"><span><b>${esc(o.note || uiText('uiBand.uitnodiging'))}</b><br><span class="small">${uiText('set.phraseOn')} ${day(o.created)} · ${uiText('invitesView.validUntil', { date: day(o.expires) })}</span></span>
        <button class="sm" data-iv="revoke" data-ref="${esc(o.ref)}">${icon('x')} ${uiText('firstchannel.withdraw')}</button></div>`).join('')}</div></div>
    <div class="accountBox"><b>${uiText('uiBand.wieJijUitnodigde')}</b>
      ${m.invitees.length ? m.invitees.map(v => `<div class="ivrow"><span><b>${esc(v.name || uiText('firstcard.musician'))}</b></span><span class="small">${v.gone ? uiText('uiBand.accountVerwijderd') : v.probation ? `${uiText('uiBand.nogInProeftijdTot')} ${day(v.probation)})` : `${uiText('uiBand.binnenSinds')} ${day(v.since)}`}</span></div>`).join('')
        : `<span class="small">${uiText('uiScene.nogNiemand')}</span>`}
      <span class="small">${uiText('uiBand.alleenJijZietDit')}</span></div>
    ${m.invited_by ? `<p class="small" data-iv="by">${icon('user')} ${uiText('uiBand.jijBentBinnengekomenVia')} <b>${esc(m.invited_by)}</b>.</p>` : ''}`;
  el.querySelector<HTMLFormElement>('#ivNew')?.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement, b = f.querySelector('button')!;
    const note = $<HTMLInputElement>('ivNote').value.trim();
    b.disabled = true;
    const c = await api<{ path: string }>('POST', '/api/me/uitnodigingen', { note });
    b.disabled = false;
    if (!c.ok) {
      toast(c.status === 409 ? uiText('uiBand.alleUitnodigingenZijnInGebruik2') : c.status === 429 ? uiText('uiBand.jeHebtVandaagAlVeel') : serverProblem(c.j, 'invites') ?? uiText('uiBand.uitnodigingMakenLukteNiet'), 6000, 'shake');
      return;
    }
    made = { url: location.origin + c.j.path, note };
    mascot('nod');
    await showInvites(el);
    el.querySelector<HTMLButtonElement>('#ivMade .pri')?.focus();
  });
  el.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-iv]');
    if (!b) return;
    if (b.dataset.iv === 'copy' && made) { b.innerHTML = (await copy(made.url)) ? `${icon('check')} ${uiText('gigsub.copied')}` : uiText('uiBand.selecteerLinkKopieer'); return }
    if (b.dataset.iv === 'share' && made) {
      try { await navigator.share({ title: 'Akkoord', text: uiText('uiBand.ikNodigJeUitOp'), url: made.url }) } catch { /* cancelled */ }
      return;
    }
    if (b.dataset.iv === 'revoke') {
      arm(b, uiText('uiBand.echtIntrekken'), async () => {
        const d = await api('DELETE', '/api/me/uitnodigingen/' + encodeURIComponent(b.dataset.ref!));
        toast(d.ok ? uiText('uiBand.ingetrokkenDieLinkWerktNiet') : uiText('uiBand.intrekkenLukteNiet'), 4000, d.ok ? 'nod' : 'shake');
        if (d.ok && made) made = null;
        await showInvites(el);
      });
    }
  };
}

// ---------- the link: /i/{code} ----------

type Banner = (html: string, buttons: [string, () => void][], input?: boolean, age?: boolean) => void;
interface Info { musician: true; inviter: string; expires: number; night?: boolean; name?: string; instrument?: string }

/** The page of a musician invite (main.ts links). welcome: after signing up. */
export async function musicianJoin(tok: string, info: Info, banner: Banner, leave: () => void, welcome: (me: any, to?: string) => void) {
  style();
  const who = esc(info.inviter || uiText('uiScene.eenMuzikant'));
  if (app.me) { // a musician invite never merges accounts or moves a member
    banner(`${who} ${uiText('uiBand.nodigtIemandUitOpAkkoord')}`, [[uiText('firstcard.close'), leave]]);
    return;
  }
  await loadRegions();
  const insts = ['gitaar', 'basgitaar', 'drums', 'toetsen', 'zang', 'blazers', 'strijkers', 'anders'];
  // From a night's list (hostnight.ts): for the next time, with the name
  // and instrument the host typed filled in.
  const inst = info.instrument ?? '';
  if (inst && !insts.includes(inst)) insts.unshift(inst);
  const lead = info.night ? `<b>${uiText('walkin.pageLead', { inviter: who })}</b> ${uiText('walkin.pageNext')}`
    : `<b>${who} ${uiText('uiBand.nodigtJeUitOpAkkoord')}</b>${uiText('uiBand.eenPlekAlleenVoorMuzikanten')}`;
  banner(`<span id="mjLead">${lead}</span>
    <span class="mjform" id="mjForm">
      <label class="field"><span>${uiText('invite.namePlaceholder')}</span><input id="mjName" maxlength="40" autocomplete="name" required value="${esc(info.name ?? '')}"></label>
      <label class="field"><span>${uiText('uiBand.jeInstrumentOptioneel')}</span><select id="mjInst"><option value="">${uiText('uiBand.kiesLater')}</option>${insts.map(x => `<option${x === inst ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label class="field"><span>${uiText('uiBand.jeRegioOptioneel')}</span><select id="mjRegion">${regionOptions('', uiText('uiBand.kiesLater'))}</select></label>
      <span class="small">${uiText('uiBand.jeNaamInstrumentEnRegio')}</span>
    </span>`, [[uiText('uiBand.accountMaken'), go], [uiText('uiBand.ikHebAlEenAccount'), () => { leave(); openLogin() }]], false, true);
  $('mjName').focus();
  $('mjName').onkeydown = e => { if (e.key === 'Enter') go() };
  let sending = false;
  async function go() {
    const name = $<HTMLInputElement>('mjName').value.trim();
    if (!name) { $('mjName').focus(); return }
    if (!$<HTMLInputElement>('inbAgeBox').checked) { $('inbAgeBox').focus(); toast(labelText('invite.age16Need'), 6000, 'shake'); return }
    if (sending) return;
    sending = true;
    const inst = $<HTMLSelectElement>('mjInst').value, region = $<HTMLSelectElement>('mjRegion').value;
    const r = await api('POST', '/api/join', { token: tok, name, instruments: inst ? [inst] : [], region, age16: true });
    sending = false;
    if (r.ok) { welcome(r.j, typeof r.j?.land === 'string' && r.j.land.startsWith('/scene/') ? r.j.land : undefined); return }
    const msg = serverProblem(r.j) ?? (r.status === 423 ? uiText('uiBand.aanmeldenStaatOpDezeServer') + (r.j?.message ? ` ${uiText('uiBand.berichtVanDeBeheerder')}${esc(r.j.message)}”` : '')
      : r.status === 409 ? uiText('uiBand.ditApparaatIsAlIngelogd')
      : r.status === 429 ? uiText('uiBand.teVeelPogingenProbeerHet')
      : r.status === 404 ? uiText('uiBand.dezeUitnodigingIsAlGebruikt')
      : !r.status || r.status >= 500 ? uiText('account.restoreOffline') : uiText('uiBand.datLukteNietControleerJe'));
    toast(msg, 8000, 'shake');
  }
}

// ---------- after signing up: the second way in (secondway.ts) ----------

const WELCOME = 'akkoord.musicianWelcome';
/** Called right before the page reloads into the new account. */
export function markWelcome() { try { sessionStorage.setItem(WELCOME, '1') } catch { /* private mode */ } }
/** On start (main.ts): the newcomer's sheet, once. */
export function welcomeDue(): boolean {
  try { if (sessionStorage.getItem(WELCOME)) { sessionStorage.removeItem(WELCOME); return true } } catch { /* private mode */ }
  return false;
}
