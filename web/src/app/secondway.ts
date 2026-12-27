import { t as uiText, uiAttribute } from './i18n.ts';
// A second way in, and getting the account back (DESIGN §6.3).
//
// openSecondWay: "Kom je er ook in als je telefoon kwijt is?". Akkoord asks it
// after a newcomer's first answer when Meedoen made no passkey that goes along
// (A2 M28, askAfterFirstAnswer), on the evening before
// their first gig (a notice and push, store.GigEveCandidates, and the Vandaag
// row) and from Ik → Account. One sheet, in the order that works for most
// people: a synced passkey first (the phone keeps it in iCloud Keychain or
// Google Password Manager, so it is on the next phone too), then the e-mail
// address (when the server sends mail), then the 12 words. Only what still
// works without this device counts (store.SecondWay).
//
// openReturn: "Ik had al een account", from a fresh account (say tonight's
// invite after a stolen phone): prove the earlier account with its passkey,
// password, e-mail link or 12 words, and this account folds into it (both
// keep everything; the two seats in one band become one). An admin's return
// code goes here too when signed in.
import { t as labelText, lang } from './i18n.ts';
import { formDialog, $, api, app, copy, esc, toast, uid, type Me } from './core.ts';
import { icon } from './icons.ts';
import { makePasskey, serverPasskeys, when, type Acc, type Recovery } from './security.ts';
import { getAssertion } from './passkey.ts';
import { phraseWords } from './recoverywords.ts';

interface MailState { available: boolean; address?: string; verified?: boolean }

// "Later" on this device: the joining sheet waits two weeks before it asks
// again here (the evening-before-the-gig notice still comes).
const LATER = 'akkoord.secondWayLater', LATER_DAYS = 14;
const laterRecently = () => { try { return Date.now() - Number(localStorage.getItem(LATER) || 0) < LATER_DAYS * 864e5 } catch { return false } };
const later = () => { try { localStorage.setItem(LATER, String(Date.now())) } catch { /* private mode */ } };

const CSS = `
.swdlg{max-width:min(520px,calc(100vw - 24px))}
.swdlg .swway{display:grid;gap:6px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:8px 0}
.swdlg .swway.first{border-color:var(--acc)}
.swdlg .swway b{display:flex;gap:8px;align-items:center}
.swdlg .swway .row{display:flex;gap:8px;flex-wrap:wrap}
.swdlg .swway input{min-height:44px;font-size:16px;flex:1 1 200px;min-width:0}
.swdlg .swok{color:var(--ok,#2a7a3b);display:flex;gap:6px;align-items:center}
.swdlg .swfoot{display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap;align-items:center;margin-top:8px}
.swdlg .swwords{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:4px 10px;font:600 16px/1.6 ui-monospace,Menlo,Consolas,monospace;user-select:all}
.swdlg .swwords small{color:var(--muted);font-weight:400;min-width:1.6em;display:inline-block}
.swdlg .swfoot .lnk{background:none;border:0;color:var(--accent-text);text-decoration:underline;padding:6px 0;min-height:44px}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

function dialog(id: string, title: string, ic: string, body: string): HTMLDialogElement {
  style();
  document.getElementById(id)?.remove();
  const { dialog: d, show: showForm } = formDialog('ask'), h = 'dlg' + uid();
  d.className = 'dlg swdlg'; d.id = id; d.setAttribute('aria-labelledby', h);
  d.innerHTML = `<form method="dialog"><h2 id="${h}">${icon(ic)}<span>${esc(title)}</span></h2>${body}</form>`;
  document.body.append(d);
  d.onclose = () => d.remove();
  showForm();
  return d;
}

const wayLine = (a: Acc) => {
  const w = a.second_way;
  if (!w) return '';
  const have = [w.synced && uiText('uiShell.eenPasskeyDieMeegaatNaar'), w.password && uiText('uiShell.eenWachtwoord'), w.mail && uiText('uiShell.jeBevestigdeEMailadres'), w.devices > 0 && (w.devices === 1 ? uiText('uiShell.eenAnderApparaat') : `${w.devices} ${uiText('uiShell.andereApparaten')}`)].filter(Boolean);
  return have.length ? `<p class="swok" data-sw="ok">${icon('check')} ${uiText('uiShell.inOrdeJeKomtEr')} ${have.join(', ')}.</p>`
    : a.passkeys.length ? `<p class="small" data-sw="device-only">${uiText('uiShell.jePasskeyStaatAlleenOp')}</p>` : '';
};

/** "Kom je er ook in als je telefoon kwijt is?" (reason: when it is asked). */
export async function openSecondWay(reason: 'join' | 'gig' | 'row' = 'row') {
  if (!app.me) return;
  const [ar, mr, pk] = await Promise.all([api<Acc>('GET', '/api/account'), api<MailState>('GET', '/api/mail', undefined, true), serverPasskeys()]);
  if (!ar.ok) return;
  const a = ar.j, mail = mr.ok && mr.j.available ? mr.j : null;
  const lead = reason === 'join' ? (app.me.workspace?.name ? uiText('secondWay.welcomeBand', { band: esc(app.me.workspace.name) }) : uiText('secondWay.welcome'))
    : reason === 'gig' ? uiText('uiShell.jeEersteOptredenKomtEraan')
    : uiText('uiShell.raakJeDitApparaatKwijt');
  const d = dialog('secondWay', uiText('uiShell.komJeErOokIn'), 'lock', `
    <p class="small">${lead}</p>
    <div id="swState">${wayLine(a)}</div>
    ${pk ? `<div class="swway first" id="swPasskey"><b>${icon('key')} ${uiText('uiShell.passkey')}</b>
      <span class="small">${uiText('uiShell.metJeGezichtVingerafdrukOf')}</span>
      <div class="row"><button type="button" class="pri" data-sw="passkey">${icon('key')} ${uiText('uiShell.passkeyMaken')}</button></div></div>` : ''}
    ${mail ? `<div class="swway${pk ? '' : ' first'}" id="swMail"><b>${icon('send')} E-mailadres</b>
      ${mail.verified ? `<span class="swok">${icon('check')} Bevestigd: ${esc(mail.address)}</span>`
        : `<span class="small">${uiText('uiShell.metEenLinkInJe')}</span>
      <div class="row"><input type="email" id="swAddress" autocomplete="email" placeholder="naam@voorbeeld.nl" value="${esc(mail.address ?? '')}" aria-label="${uiAttribute('uiShell.jeEMailadres')}"><button type="button" data-sw="mail">${uiText('uiIk.linkSturen')}</button></div>`}</div>` : ''}
    <div class="swway${pk || mail ? '' : ' first'}" id="swPhrase"><b>${icon('key')} ${uiText('uiShell.herstelcode12Woorden')}</b>
      <span class="small">${a.recovery ? uiText('uiShell.jeHebtErEenBewaar') : uiText('uiShell.twaalfWoordenDieJeOpschrijft')}</span>
      <div class="row"><button type="button" data-sw="phrase">${a.recovery ? uiText('uiShell.nieuweHerstelcodeMaken') : uiText('uiShell.herstelcodeMaken')}</button></div></div>
    <p class="small" role="status" data-sw="msg"></p>
    <div class="swfoot"><button type="button" class="lnk" data-sw="return">${uiText('account.hadBefore')}</button><button type="button" value="" data-sw="later">${a.second_way?.ok ? labelText('runband.finish') : uiText('uiScene.later')}</button></div>`);
  const msg = (t: string) => { d.querySelector<HTMLElement>('[data-sw=msg]')!.textContent = t };
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sw]');
    if (!b) return;
    const what = b.dataset.sw;
    if (what === 'later') { if (!d.querySelector('#swState .swok')) later(); d.close(); return }
    if (what === 'phrase') { await phraseHere(d, b); return } // A2 M28: the twelve words open in place, not on another page
    if (what === 'return') { d.close(); openReturn(); return }
    if (what === 'passkey') {
      b.disabled = true;
      const next = await makePasskey(a);
      b.disabled = false;
      if (!next) return;
      const synced = next.passkeys.some(p => p.synced);
      const r = await api<Acc>('GET', '/api/account');
      if (r.ok) $('swState').innerHTML = wayLine(r.j);
      msg(synced ? uiText('uiShell.passkeyGemaaktDieGaatMee') : uiText('uiShell.passkeyGemaaktMaarDieStaat'));
      if (synced) d.querySelector('[data-sw=later]')!.textContent = labelText('runband.finish');
      return;
    }
    if (what === 'mail') {
      const v = (d.querySelector<HTMLInputElement>('#swAddress')?.value ?? '').trim();
      if (!v.includes('@')) { msg(uiText('uiShell.vulJeEMailadresIn')); return }
      b.disabled = true;
      const r = await api('PUT', '/api/mail/address', { address: v });
      b.disabled = false;
      msg(r.ok ? `${uiText('uiShell.weStuurdenEenLinkNaar')} ${v}${uiText('uiShell.tikEropOmJeAdres')}` : (r.j as any)?.refused === 'disposable' ? uiText('abuse.disposable') : r.status === 429 ? uiText('uiShell.teVeelPogingenProbeerHet') : uiText('uiShell.datAdresLukteNietControleer'));
    }
  });
}

// A2 M28: the twelve words in the sheet itself. The newcomer stays where they are
// (Vandaag, their first answer just given) and writes them down here; the words
// count once confirmed, as on Ik → Account.
async function phraseHere(d: HTMLDialogElement, b: HTMLButtonElement) {
  b.disabled = true;
  const r = await api<{ phrase: string }>('POST', '/api/account/preview', { lang: lang() === 'xx' ? 'nl' : lang() });
  b.disabled = false;
  const msg = d.querySelector<HTMLElement>('[data-sw=msg]')!;
  if (!r.ok || !d.open) { msg.textContent = labelText('account.makeFailed'); return }
  const phrase = r.j.phrase, box = d.querySelector<HTMLElement>('#swPhrase')!;
  box.innerHTML = `<b>${icon('key')} ${labelText('account.keepH')}</b>
    <span class="small">${labelText('account.keepNote')}</span>
    <div class="swwords" translate="no" data-sw="words">${phrase.split(' ').map((w, i) => `<span><small>${i + 1}</small> ${esc(w)}</span>`).join('')}</div>
    <div class="row"><button type="button" data-sw="copywords">${icon('copy')} ${labelText('account.copy')}</button><button type="button" class="pri" data-sw="activate">${labelText('account.activate')}</button></div>`;
  box.querySelector<HTMLButtonElement>('[data-sw=copywords]')!.onclick = async () => toast(labelText(await copy(phrase) ? 'account.copied' : 'account.copyFailed'));
  const act = box.querySelector<HTMLButtonElement>('[data-sw=activate]')!;
  act.onclick = async () => {
    act.disabled = true;
    const saved = await api('POST', '/api/account/activate', { phrase });
    act.disabled = false;
    if (!saved.ok) { msg.textContent = labelText(saved.status === 404 ? 'account.expired' : 'account.unconfirmed'); return }
    const a = await api<Acc>('GET', '/api/account');
    if (a.ok) $('swState').innerHTML = wayLine(a.j);
    box.innerHTML = `<b>${icon('key')} ${uiText('uiShell.herstelcode12Woorden')}</b><span class="swok" data-sw="phrase-ok">${icon('check')} ${labelText('account.activated')}</span>`;
    d.querySelector('[data-sw=later]')!.textContent = labelText('runband.finish');
  };
  box.scrollIntoView({ block: 'nearest' });
}

// A2 M28 (leader 25 Dec, "Bij Meedoen zelf"): Meedoen makes the passkey in the
// same gesture (main.ts). Whoever skipped it, or whose browser has none, gets
// this sheet only after their first answer (Kan or Kan niet on a date), never
// between the invite and Vandaag. The mark lives on this device until then.
const AFTER = 'akkoord.secondWayAfterAnswer';
export function askAfterFirstAnswer() { try { localStorage.setItem(AFTER, '1') } catch { /* private mode */ } }
addEventListener('akkoord-answered', () => {
  let due = false;
  try { due = localStorage.getItem(AFTER) === '1'; if (due) localStorage.removeItem(AFTER) } catch { /* private mode */ }
  // A moment after the answer, so the row shows Kan first.
  if (due && app.me) setTimeout(() => void afterJoin(), 1200);
});

// ---------- "Ik had al een account" ----------

/** Fold this (fresh) account into the earlier one the person proves. */
export async function openReturn() {
  if (!app.me) return;
  const [pk, mr] = await Promise.all([serverPasskeys(), api<MailState>('GET', '/api/auth/methods', undefined, true)]);
  const mailOn = mr.ok && !!(mr.j as any).mail_recovery;
  const d = dialog('returnDlg', uiText('account.hadBefore'), 'link', `
    <p class="small">${uiText('uiShell.telefoonKwijtEnNetOpnieuw')}</p>
    ${pk ? `<div class="swway first"><b>${icon('key')} ${uiText('uiShell.passkeyVanJeOudeAccount')}</b><span class="small">${uiText('uiShell.eenPasskeyDieJeTelefoon')}</span>
      <div class="row"><button type="button" class="pri" data-rt="passkey">${icon('key')} ${uiText('uiShell.metPasskey')}</button></div></div>` : ''}
    ${mailOn ? `<div class="swway"><b>${icon('send')} E-mail</b><span class="small">${uiText('uiShell.weSturenEenLinkNaar')} <i>${uiText('uiShell.samenvoegen')}</i>.</span>
      <div class="row"><input type="email" id="rtMail" autocomplete="email" aria-label="${uiAttribute('uiShell.eMailadresVanJeOude')}"><button type="button" data-rt="mail">${uiText('uiIk.linkSturen')}</button></div></div>` : ''}
    <div class="swway"><b>${icon('key')} ${uiText('uiShell.herstelcode12Woorden')}</b><span class="small">${uiText('uiShell.deWoordenVanJeOude')}</span>
      <div class="row"><input id="rtWords" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${uiAttribute('uiShell.de12WoordenVanJe')}"><button type="button" data-rt="phrase">${uiText('talk.restore')}</button></div></div>
    <details class="swway"><summary><b>${icon('lock')} ${uiText('uiShell.gebruikersnaamEnWachtwoord')}</b></summary>
      <div class="row"><input id="rtUser" autocomplete="username" autocapitalize="off" spellcheck="false" aria-label="${uiAttribute('login.username')}"><input id="rtPass" type="password" autocomplete="current-password" aria-label="${uiAttribute('login.password')}"><button type="button" data-rt="password">${uiText('talk.restore')}</button></div></details>
    <details class="swway"><summary><b>${icon('user')} ${uiText('uiShell.codeVanDeBeheerder')}</b></summary>
      <span class="small">${uiText('uiShell.luktNietsHiervanDeBeheerder')}</span>
      <div class="row"><input id="rtCode" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="K7QM-3XPA-H4KD" aria-label="${uiAttribute('uiShell.terugzetcode')}"><button type="button" data-rt="code">${uiText('uiShell.codeGebruiken')}</button></div></details>
    <p class="small" role="status" data-rt="msg"></p>
    <div class="swfoot"><span></span><button type="button" value="">${uiText('firstcard.close')}</button></div>`);
  const msg = (t: string) => { d.querySelector<HTMLElement>('[data-rt=msg]')!.textContent = t };
  const done = (me: Me) => {
    d.close();
    sessionStorage.setItem('akkoord.hello', `${uiText('uiShell.welkomTerug')} ${me.name}${uiText('uiShell.jeNieuweAccountIsSamengevoegd')}`);
    location.assign(me.workspace?.slug ? '/b/' + me.workspace.slug + '/' : '/');
  };
  const answer = (r: { ok: boolean; status: number; j: any }) => {
    if (r.ok) { done(r.j); return }
    msg(r.status === 409 && r.j?.self ? uiText('uiShell.datIsDitAccountAl') : r.status === 429 ? uiText('uiShell.teVeelPogingenWachtEven') : r.status === 404 || r.status === 403 ? uiText('uiShell.datKloptNietControleerHet') : uiText('request.failed'));
  };
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-rt]');
    if (!b || b.dataset.rt === 'msg') return;
    b.disabled = true;
    try {
      switch (b.dataset.rt) {
        case 'passkey': {
          const o = await api('POST', '/api/account/return/options');
          if (!o.ok) { msg(uiText('uiShell.passkeyLuktNuNiet')); return }
          let a;
          try { a = await getAssertion(o.j) } catch { msg(uiText('uiShell.geenPasskeyGebruikt')); return }
          answer(await api<Me>('POST', '/api/account/return/passkey', a));
          return;
        }
        case 'phrase': {
          const w = phraseWords($<HTMLInputElement>('rtWords').value);
          if (w.length !== 12) { msg(uiText('account.restoreAll')); return }
          answer(await api<Me>('POST', '/api/account/return', { phrase: w.join(' ') }));
          return;
        }
        case 'password':
          answer(await api<Me>('POST', '/api/account/return', { username: $<HTMLInputElement>('rtUser').value, password: $<HTMLInputElement>('rtPass').value }));
          return;
        case 'mail': {
          const v = $<HTMLInputElement>('rtMail').value.trim();
          if (!v.includes('@')) { msg(uiText('uiShell.vulHetEMailadresVan')); return }
          const r = await api('POST', '/api/mail/recover', { address: v });
          msg(r.ok || r.status === 202 ? uiText('uiShell.alsDatAdresBijEen') : uiText('uiShell.versturenLukteNietProbeerHet'));
          return;
        }
        case 'code': {
          const r = await api<{ ticket: string; recovery?: Recovery }>('POST', '/api/reclaim/redeem', { code: $<HTMLInputElement>('rtCode').value });
          if (!r.ok || !r.j.recovery) { msg(r.status === 429 ? uiText('uiShell.teVeelPogingenWachtEven') : r.status === 409 ? uiText('uiShell.metDieCodeKanDit') : uiText('device.bad')); return }
          msg(uiText('adminMsg.used', {when:r.j.recovery.due ? uiText('copy.onDate',{date:when(r.j.recovery.due)}) : uiText('uiIk.na72Uur')}));
          return;
        }
      }
    } finally { b.disabled = false }
  });
}

/** main.ts: after joining a band, ask once when there is no second way in yet. */
export async function afterJoin() {
  if (laterRecently()) return;
  document.body.dataset.secondWay = 'asking';
  const r = await api<Acc>('GET', '/api/account', undefined, true);
  const ask = r.ok && !r.j.second_way?.ok && !r.j.recovering;
  if (ask) await openSecondWay('join');
  document.body.dataset.secondWay = ask ? 'asked' : 'fine';
}
