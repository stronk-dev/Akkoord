import { t as uiText } from './i18n.ts';
// Ik → Instellingen → Account and Apparaten (/ik/account opens the Account
// group): recovery phrase, e-mail, sign-in ways, linking and merging
// accounts; my devices (and linking a new one) and signing out. Signed out:
// Account herstellen. Personal credentials stay on this page until
// dismissed. No URL or browser storage.
import { $, api, app, arm, copy, emit, esc, toast, setBand, nav, type Me } from './core.ts';
import { icon } from './icons.ts';
import { flushCollections } from './grepen.ts';
import { clearOffline } from './offline.ts';
import { forgetDevice, KIND_LABEL, notifySummary } from './notify.ts';
import { refreshAccess } from './links.ts';
import { linkHtml, linkClick } from './bands.ts';
import { approveDevice, returnToInvite } from './login.ts';
import { onSigninState, drawSignin, signinClick, signinSubmit, type Acc } from './security.ts';
import { drawAdminBox } from './beheer.ts';
import { padBeforeSignOut } from './kladblok.ts';
import { draftsBeforeSignOut, clearDrafts } from './drafts.ts';
import { pairRow, row } from './settingsui.ts';
import { t, lang, locale, fmtDate } from './i18n.ts';
import { phraseWords } from './recoverywords.ts';
import { tuner, type AccountState } from './accounttuner.ts';
import { motion } from './staff.ts';
import { drawMailAccount, drawMailRecover, onAccountMail } from './mail.ts';
import { openSecondWay, openReturn } from './secondway.ts';

interface Device { ref: string; label: string; created: number; seen: number; current: boolean; push?: number; service?: string; kinds?: string }
interface Account extends Acc { devices: Device[] }
const date = (n: number) => fmtDate(n, { dateStyle: 'medium', timeStyle: 'short' });
const privateInput = 'type="password" autocomplete="off" autocapitalize="off" spellcheck="false" autocorrect="off"';
const shown = () => $('vIk').classList.contains('active') && !$('ikSettings').hidden && !!document.getElementById('ikAccount');

export const restoreForm = () => `<details id="restore" open>
  <summary>${t('account.restoreH')}</summary>
  <form id="restoreForm" class="accountBox" autocomplete="off">
    <label for="restoreWords">${t('account.restoreLabel')}</label>
    <input id="restoreWords" ${privateInput} required maxlength="400" placeholder="${t('account.restorePlaceholder')}">
    <label class="small"><input type="checkbox" id="showWords"> ${t('account.showWords')}</label>
    <p class="small">${t('account.restoreNote')}</p>
    <button class="pri">${t('account.restoreH')}</button>
    <span role="alert"></span>
  </form></details>`;

/** The rows of the Account group (ik.ts builds the page once per person). */
export function accountRowsHtml(): string {
  if (!app.me) return `<p class="small">${t('account.signedOut')}</p>${restoreForm()}<div id="mailRecover"></div>`;
  return '<div id="accountTuner"></div>'
    + row({ id: 'phrase', label: t('account.phraseH'), valueId: 'phraseVal', words: 'herstelcode herstel recovery code kwijt woorden',
      editor: `<div id="personal" class="accountBox"><span class="small">${t('account.needNet')}</span></div><div id="draft" class="accountBox" hidden></div>` })
    + row({ id: 'mail', label: t('set.mailH'), valueId: 'aMailVal', words: 'e-mailadres mail email adres herstellen', editor: '<div id="aMail"></div>', attrs: 'hidden' })
    + row({ id: 'signin', label: t('set.signinRow'), labelId: 'signinH', valueId: 'signinVal', words: uiText('uiIk.passkeyWachtwoordGebruikersnaamInloggenBeveiliging'), editor: '<div id="aSignin"></div>' })
    + '<div id="aAdmin"></div>'
    + row({ id: 'return', label: t('account.hadBefore'), hint: uiText('uiIk.telefoonKwijtEnOpnieuwBinnengekomen'), words: uiText('uiIk.oudAccountTerugTelefoonKwijt'),
      action: `<button class="sm" data-b="return">${icon('link')} ${uiText('uiIk.oudAccountTerughalen')}</button>` })
    + row({ id: 'link', label: t('set.linkRow'), more: t('set.open'), words: uiText('uiIk.koppelenKoppelcodeTweeAccountsAndere'), editor: `<div id="aLinkBox">${linkHtml()}</div>` });
}

/** The rows of the Apparaten group. */
export function devicesRowsHtml(): string {
  if (!app.me) return '';
  return row({ id: 'devices', label: t('account.devicesH'), labelId: 'myDevices', valueId: 'devVal', more: t('set.view'), words: 'apparaten devices ingelogd apparaat sessies afmelden uitloggen push meldingen',
      editor: `<p class="small">${t('account.devicesNote')} ${uiText('uiIk.meldingenBijGeslotenBrowserGaan')}</p><div id="devices"></div>` })
    + row({ id: pairRow.id, labelId: pairRow.id, label: pairRow.label(), hint: t('account.signInElsewhereTip'), words: uiText('uiIk.anderApparaatInloggenKoppelenGoedkeuren'),
      action: `<button class="sm" data-b="dev" data-tip="${t('account.signInElsewhereTip')}">${icon('device')} ${pairRow.action('dev')}</button>
    <button class="sm" data-b="approve" data-tip="${t('account.approveTip')}">${icon('link')} ${pairRow.action('approve')}</button>` })
    + `<div id="devRequests" aria-live="polite" hidden></div><div id="devMsg" class="msgbox" role="status" hidden></div>`
    + row({ id: 'out', label: t('account.outHere'), hint: t('account.outNote'), words: 'uitloggen afmelden logout', scope: 'device',
      action: `<button class="sm" data-b="out">${icon('logout')} ${t('account.outH')}</button>` });
}

/** Called by ik.ts when Instellingen is shown (and on login changes). */
export async function showAccount() {
  const me = app.me;
  if (!me) { void drawMailRecover(); return }
  if (!document.getElementById('personal')) return;
  refreshAccount();
  const none = me.tier === 'geen';
  if (!none) refreshAccess();
  void drawMailAccount();
  if (new URLSearchParams(location.search).get('tweede')) { // Vandaag's row, the gig-eve push
    history.replaceState(history.state, '', location.pathname + location.hash);
    void openSecondWay('row');
  }
  if (new URLSearchParams(location.search).get('hersteld') === 'email') {
    history.replaceState(history.state, '', location.pathname + location.hash);
    toast(uiText('uiIk.jeBentWeerIngelogdVia'), 10000, 'nod');
  }
  drawAdminBox();
}

const setText = (id: string, v: string) => { const el = document.getElementById(id); if (el && el.textContent !== v) el.textContent = v };

let request = 0;
export async function refreshAccount() {
  const panel = $('personal'), me = app.me;
  if (!panel || !me || !shown()) return;
  const seq = ++request;
  const r = await api<Account>('GET', '/api/account');
  if (seq !== request || !r.ok || !panel.isConnected || me !== app.me) return;
  drawSignin(r.j);
  const active = r.j.recovery;
  const pk = r.j.passkeys.length;
  setText('phraseVal', t(active ? 'set.phraseOn' : 'set.phraseOff'));
  setText('signinVal', r.j.second_way && !r.j.second_way.ok ? (pk ? uiText('uiIk.passkeyAlleenOpDitApparaat') : t('set.signinNone'))
    : [pk ? (pk === 1 ? t('set.onePasskey') : t('set.passkeys', { n: pk })) : '', r.j.password ? t('set.password') : '', r.j.second_way?.mail ? 'e-mail' : ''].filter(Boolean).join(' · ') || t('set.signinNone'));
  setText('devVal', `${r.j.devices.length} ingelogd · ${r.j.devices.filter(d => d.push).length} met push`);
  if (panel.dataset.active !== String(active)) panel.innerHTML = `<b>${t(active ? 'account.phraseActive' : 'account.phraseNone')}</b>
    <span class="small">${t(active ? 'account.phraseActiveNote' : 'account.phraseNoneNote')}</span>
    <button id="generate" ${active ? '' : 'class="pri"'}>${t(active ? 'account.phraseReplace' : 'account.phraseMake')}</button>`;
  panel.dataset.active = String(active);
  const html = r.j.devices.map(d => `<div class="grant">
    <div><b>${esc(d.label || t('account.unknownDevice'))}</b>
      <span class="small">${t('account.since', { date: date(d.created) })} · ${esc(d.ref.slice(0, 4))}</span>
      <span class="small">${uiText('uiIk.ingelogd')} ${t('account.lastSeen', { date: date(d.seen) })}</span>
      <span class="small">${uiText('shell.noticesLabel')}${d.push ? ` via ${esc(d.service ?? '')} · ${esc(d.kinds?.split(',').map(k => KIND_LABEL[k] ?? k).join(', ') || uiText('uiIk.geenSoorten'))}` : d.current ? ` · ${esc(notifySummary())} ${uiText('uiIk.geenPush')}` : ` ${uiText('uiIk.geenPush')}`}</span>
      ${d.push ? `<button type="button" class="sm" data-pushdel="${d.push}"${d.current ? ' data-current' : ''}>${uiText('uiIk.pushUitzetten')}</button>` : ''}</div>
    ${d.current ? `<b class="small">${t('account.thisDevice')}</b>` : `<button class="sm" data-signout="${esc(d.ref)}">${t('account.signOut')}</button>`}
  </div>`).join('');
  const list = $('devices');
  if (list.dataset.rendered !== html && !list.querySelector('[data-armed]')) { list.innerHTML = html; list.dataset.rendered = html }
}

function discard() {
  const box = $('draft');
  if (box) { box.hidden = true; box.replaceChildren(); $('personal').hidden = false }
  const input = $<HTMLInputElement>('restoreWords');
  if (input) input.value = '';
}

async function generate(b: HTMLButtonElement) {
  b.disabled = true;
  // The words come in this page's language (Dutch for the pseudo-locale); every list stays valid forever.
  const r = await api<{ phrase: string }>('POST', '/api/account/preview', { lang: lang() === 'xx' ? 'nl' : lang() });
  b.disabled = false;
  if (!b.isConnected || !shown()) return;
  if (!r.ok) { toast(t('account.makeFailed')); return }
  const box = $('draft'), phrase = r.j.phrase;
  $('personal').hidden = true;
  box.hidden = false;
  box.innerHTML = `<b>${t('account.keepH')}</b>
    <p class="small">${t('account.keepNote')}</p>
    <div class="words" translate="no">${phrase.split(' ').map((word,i) => `<span><small>${i+1}</small> ${esc(word)}</span>`).join('')}</div>
    <div class="row"><button id="copyWords">${t('account.copy')}</button><button id="saveWords">${t('account.download')}</button><button id="printWords">${t('account.print')}</button></div>
    <p class="small">${t('account.activateWithin')}</p>
    <button class="pri" id="activate">${t('account.activate')}</button>
    <button id="discard">${t('common.cancel')}</button><span role="alert"></span>`;
  const text = `Akkoord · ${app.me!.workspace.name ? app.me!.workspace.name + ' · ' : ''}${app.me!.name}\n\n${phrase}\n\n${t('account.fileText', { url: location.origin + '/ik/account' })}`;
  $('copyWords').onclick = async () => toast(t(await copy(phrase) ? 'account.copied' : 'account.copyFailed'));
  $('saveWords').onclick = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = t('account.fileName'); a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  $('printWords').onclick = () => {
    const paper = $('print'), sheet = document.createElement('p');
    sheet.style.cssText = 'white-space:pre-wrap;font:18pt/1.6 sans-serif;padding:12mm;color:black';
    sheet.textContent = text;
    paper.replaceChildren(sheet);
    try { window.print() } finally { sheet.remove() }
  };
  $('discard').onclick = discard;
  const activate = $<HTMLButtonElement>('activate');
  activate.onclick = async () => {
    activate.disabled = true;
    const saved = await api('POST', '/api/account/activate', { phrase });
    activate.disabled = false;
    if (!saved.ok) {
      if (activate.isConnected) box.querySelector('[role=alert]')!.textContent = t(saved.status === 404 ? 'account.expired' : 'account.unconfirmed');
      return;
    }
    discard(); refreshAccount(); toast(t('account.activated'), 5000, 'nod');
  };
  box.scrollIntoView({ block: 'nearest' });
  setTimeout(() => { if (activate.isConnected) discard() }, 900000);
}

async function signOut(b: HTMLButtonElement) {
  b.disabled = true;
  // Kladblok lines still on this device: say so before they are left behind.
  if (!(await padBeforeSignOut())) { b.disabled = false; return }
  // Half-written comments and posts on this device (W54): said before, removed after.
  if (!(await draftsBeforeSignOut())) { b.disabled = false; return }
  await flushCollections();
  const result = await api('POST', '/api/logout');
  if (!result.ok && result.status !== 401) { b.disabled = false; toast(t('account.outFailed'), 6000, 'shake'); return }
  clearOffline();
  clearDrafts(); // a shared device keeps nobody's half-written text
  forgetDevice(); // notify.ts: no notifications for a signed-out device
  setBand('');
  history.replaceState(null, '', '/');
  app.me = null; emit('me');
  nav('/');
  toast(t('account.outDone'));
}
/** Sign out from anywhere (the header menu). */
export const logout = () => signOut(document.createElement('button'));

// Join the two existing settings reads. The server decides what counts
// as another way in, including whether a confirmed address can be used.
function followTuning() {
  let person: Me | null = null, account: AccountState | undefined, mail: AccountState['mail'];
  const views = new WeakMap<HTMLElement, string>();
  const draw = () => {
    const box = document.getElementById('accountTuner');
    if (!box || !account || mail === undefined || !person || person !== app.me) return;
    const html = tuner({ ...account, mail }, motion());
    if (views.get(box) !== html) { box.innerHTML = html; views.set(box, html) }
  };
  const reset = () => {
    if (person === app.me) return;
    person = app.me;
    account = undefined;
    mail = undefined;
  };
  onSigninState(state => { reset(); account = state; draw() });
  onAccountMail(state => {
    reset();
    const changed = mail !== undefined && (mail === 'confirmed') !== (state === 'confirmed');
    mail = state;
    if (changed && shown()) void refreshAccount();
    else draw();
  });
}

export function initAccount() {
  const root = $('ikSettings');
  followTuning();
  addEventListener('pagehide', discard);
  // Leaving the page (another view or another Ik tab) drops any phrase on screen.
  const leave = () => { if (!shown()) discard() };
  new MutationObserver(leave).observe($('vIk'), { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(leave).observe(root, { attributes: true, attributeFilter: ['hidden'] });
  root.addEventListener('toggle', e => {
    const panel = e.target as HTMLDetailsElement;
    if (panel.id === 'restore' && !panel.open) discard();
  }, true);
  root.addEventListener('click', async e => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!button) return;
    if (signinClick(button)) return;
    if (button.id === 'generate') generate(button);
    const ref = button.dataset.signout;
    if (ref) arm(button, t('account.reallyOut'), async () => {
      const r = await api('DELETE', '/api/devices/' + ref);
      toast(t(r.ok ? 'account.deviceOut' : 'account.deviceOutFailed'));
      refreshAccount();
    });
    const a = button.dataset.b;
    if (a === 'out') { signOut(button); return }
    if (a === 'return') { void openReturn(); return }
    if (a === 'linkMake' || a === 'linkUse') { linkClick(a); return }
    if (a === 'approve') { if (await approveDevice()) refreshAccount(); return }
  });
  root.addEventListener('change', e => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'showWords') $<HTMLInputElement>('restoreWords').type = input.checked ? 'text' : 'password';
  });
  root.addEventListener('submit', async e => {
    const form = e.target as HTMLFormElement;
    if (form.id === 'pwForm') { e.preventDefault(); signinSubmit(form); return }
    if (form.id !== 'restoreForm') return;
    e.preventDefault();
    const field = $<HTMLInputElement>('restoreWords'), submit = form.querySelector('button')!;
    const msg = form.querySelector('[role=alert]')!;
    const words = phraseWords(field.value);
    if (words.length !== 12) { msg.textContent = t('account.restoreAll'); return }
    submit.disabled = true;
    const r = await api<Me>('POST', '/api/recover', { phrase: words.join(' ') });
    submit.disabled = false;
    if (!r.ok) {
      const unknown: number[] = r.status === 404 && Array.isArray(r.j?.unknown) ? r.j.unknown : [];
      msg.textContent = r.status === 429 ? t('common.tooMany') : !r.status || r.status >= 500 ? t('account.restoreOffline')
        : unknown.length ? t('account.restoreUnknown', { list: new Intl.ListFormat(locale(), { type: 'conjunction' }).format(unknown.map(i => String(i + 1))) }) : t('account.restoreBad');
      return;
    }
    field.value = '';
    if (returnToInvite()) return;
    app.me = r.j; emit('me');
    toast(t('account.restored'), 10000, 'nod');
  });
}
