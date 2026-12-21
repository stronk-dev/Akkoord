// Ik → Instellingen → Account and Apparaten (/ik/account opens the Account
// group): recovery phrase, e-mail, sign-in ways, linking and merging
// accounts; my devices (and linking a new one) and signing out. Signed out:
// Account herstellen. Personal credentials stay on this page until
// dismissed. No URL or browser storage.
import { $, api, app, arm, copy, emit, esc, toast, type Me } from './core.ts';
import { icon } from './icons.ts';
import { flushCollections } from './grepen.ts';
import { clearOffline } from './offline.ts';
import { forgetDevice } from './notify.ts';
import { refreshAccess } from './links.ts';
import { linkHtml, linkClick } from './bands.ts';
import { approveDevice } from './login.ts';
import { drawSignin, signinClick, signinSubmit, type Acc } from './security.ts';
import { drawAdminBox } from './beheer.ts';
import { row } from './settingsui.ts';
import { t, lang, locale, fmtDate } from './i18n.ts';
import { phraseWords } from './recoverywords.ts';
import { drawMailAccount, drawMailRecover } from './mail.ts';
import { openSecondWay, openReturn } from './secondway.ts';

interface Device { ref: string; label: string; created: number; seen: number; current: boolean }
interface Account extends Acc { devices: Device[] }
interface Member { id: number; name: string }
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
  return row({ id: 'phrase', label: t('account.phraseH'), valueId: 'phraseVal', words: 'herstelcode herstel recovery code kwijt woorden',
      editor: `<div id="personal" class="accountBox"><span class="small">${t('account.needNet')}</span></div><div id="draft" class="accountBox" hidden></div>` })
    + row({ id: 'mail', label: t('set.mailH'), valueId: 'aMailVal', words: 'e-mailadres mail email adres herstellen', editor: '<div id="aMail"></div>', attrs: 'hidden' })
    + row({ id: 'signin', label: t('set.signinRow'), labelId: 'signinH', valueId: 'signinVal', words: 'passkey wachtwoord gebruikersnaam inloggen beveiliging meldingen over je account', editor: '<div id="aSignin"></div>' })
    + '<div id="aAdmin"></div>'
    + row({ id: 'return', label: 'Ik had al een account', hint: 'Telefoon kwijt en opnieuw binnengekomen? Haal je oude account terug; dit account gaat erin op.', words: 'oud account terug telefoon kwijt gestolen herstellen terugzetcode beheerder samenvoegen',
      action: `<button class="sm" data-b="return">${icon('link')} Oud account terughalen</button>` })
    + row({ id: 'link', label: t('set.linkRow'), more: t('set.open'), words: 'koppelen koppelcode twee accounts andere account', editor: `<div id="aLinkBox">${linkHtml()}</div>` })
    + '<div id="aMergeBox"></div>';
}

/** The rows of the Apparaten group. */
export function devicesRowsHtml(): string {
  if (!app.me) return '';
  return row({ id: 'devices', label: t('account.devicesH'), labelId: 'myDevices', valueId: 'devVal', more: t('set.view'), words: 'apparaten devices sessies afmelden uitloggen',
      editor: `<p class="small">${t('account.devicesNote')}</p><div id="devices"></div>` })
    + row({ id: 'pair', label: t('set.pairRow'), hint: t('account.signInElsewhereTip'), words: 'ander apparaat inloggen koppelen goedkeuren',
      action: `<button class="sm" data-b="dev" data-tip="${t('account.signInElsewhereTip')}">${icon('device')} ${t('account.signInElsewhere')}</button>
    <button class="sm" data-b="approve" data-tip="${t('account.approveTip')}">${icon('link')} ${t('account.approve')}</button>` })
    + `<div id="devRequests" aria-live="polite" hidden></div><div id="devMsg" class="msgbox" role="status" hidden></div>`
    + row({ id: 'out', label: t('account.outHere'), hint: t('account.outNote'), words: 'uitloggen afmelden logout',
      action: `<button class="sm" data-b="out">${icon('logout')} ${t('account.outH')}</button>` });
}

let members: Member[] = [];

/** Called by ik.ts when Instellingen is shown (and on login changes). */
export async function showAccount() {
  const me = app.me;
  if (!me) { void drawMailRecover(); return }
  if (!document.getElementById('personal')) return;
  refreshAccount();
  const none = me.tier === 'geen'; // in no band: the account only (no requests, no members to merge)
  if (!none) refreshAccess();
  void drawMailAccount();
  if (new URLSearchParams(location.search).get('tweede')) { // Vandaag's row, the gig-eve push
    history.replaceState(history.state, '', location.pathname + location.hash);
    void openSecondWay('row');
  }
  if (new URLSearchParams(location.search).get('hersteld') === 'email') {
    history.replaceState(history.state, '', location.pathname + location.hash);
    toast('Je bent weer ingelogd via je e-mail. Je andere apparaten kregen een melding. Voeg een passkey toe of maak een herstelcode, dan kom je ook zonder mail terug.', 10000, 'nod');
  }
  drawAdminBox();
  if (none) return;
  const r = await api<Member[]>('GET', '/api/members');
  if (r.ok && app.me?.id === me.id) { members = r.j; if (!document.querySelector('#bMerge select:focus, #bMerge input:focus') && !$('mergeResult')?.childElementCount) $('aMergeBox').innerHTML = mergeHtml(me.id) }
}

// Members with the same (trimmed, case-insensitive) name: probably one person
// who joined twice instead of linking a device.
function duplicates(): Member[][] {
  const by = new Map<string, Member[]>();
  for (const m of members) { const k = m.name.trim().toLowerCase(); by.set(k, [...(by.get(k) ?? []), m]) }
  return [...by.values()].filter(g => g.length > 1);
}
function mergeHtml(id: number) {
  if (members.length < 2) return '';
  const dups = duplicates().filter(g => g.some(m => m.id === id));
  const options = members.filter(m => m.id !== id).map(m => `<option value="${m.id}"${dups[0]?.includes(m) ? ' selected' : ''}>${esc(m.name)} · #${m.id}</option>`).join('');
  return row({ id: 'merge', label: 'Twee accounts?', value: dups.length ? `${icon('warn')} Je naam staat er meer dan eens in` : '', more: 'Samenvoegen', open: dups.length > 0, words: 'samenvoegen dubbel account merge',
    editor: `<div id="bMerge"><b>Mijn accounts samenvoegen</b>
      <div class="accountBox">
        <p class="small">Je bent ingelogd op account #${id}. Je hebt beide accounts nodig. Alleen je twee plekken in deze band worden één: rollen en bijdragen gaan mee, en bij dubbele antwoorden telt de beschikbaarheid van de plek die je houdt. Het andere account blijft bestaan met alles wat erop staat en blijft ingelogd. Wil je ook de accounts zelf samenvoegen, gebruik dan Accounts koppelen.</p>
        <label for="mergeOther">Mijn andere account</label><select id="mergeOther">${options}</select>
        <b>1 · Op het dubbele account</b>
        <button id="makeProof">Code maken voor overdracht</button><div id="mergeResult"></div>
        <b>2 · Op het account dat je houdt</b>
        <label for="mergeCode">Selecteer hierboven het dubbele account en plak de overdrachtscode.</label>
        <input id="mergeCode" type="password" autocomplete="off" spellcheck="false">
        <button data-b="merge">Dit account houden en samenvoegen</button>
      </div></div>` });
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
  setText('signinVal', r.j.second_way && !r.j.second_way.ok ? (pk ? 'Passkey alleen op dit apparaat' : t('set.signinNone'))
    : [pk ? (pk === 1 ? t('set.onePasskey') : t('set.passkeys', { n: pk })) : '', r.j.password ? t('set.password') : '', r.j.second_way?.mail ? 'e-mail' : ''].filter(Boolean).join(' · ') || t('set.signinNone'));
  setText('devVal', String(r.j.devices.length));
  if (panel.dataset.active !== String(active)) panel.innerHTML = `<b>${t(active ? 'account.phraseActive' : 'account.phraseNone')}</b>
    <span class="small">${t(active ? 'account.phraseActiveNote' : 'account.phraseNoneNote')}</span>
    <button id="generate" ${active ? '' : 'class="pri"'}>${t(active ? 'account.phraseReplace' : 'account.phraseMake')}</button>`;
  panel.dataset.active = String(active);
  const html = r.j.devices.map(d => `<div class="grant">
    <div><b>${esc(d.label || t('account.unknownDevice'))}</b>
      <span class="small">${t('account.since', { date: date(d.created) })} · ${esc(d.ref.slice(0, 4))}</span>
      <span class="small">${t('account.lastSeen', { date: date(d.seen) })}</span></div>
    ${d.current ? `<b class="small">${t('account.thisDevice')}</b>` : `<button class="sm" data-signout="${esc(d.ref)}">${t('account.signOut')}</button>`}
  </div>`).join('');
  const list = $('devices');
  if (list.dataset.rendered !== html && !list.querySelector('[data-armed]')) { list.innerHTML = html; list.dataset.rendered = html }
}

function discard() {
  const box = $('draft');
  if (box) { box.hidden = true; box.replaceChildren(); $('personal').hidden = false }
  for (const id of ['restoreWords', 'mergeCode']) {
    const input = $<HTMLInputElement>(id);
    if (input) input.value = '';
  }
  $('mergeResult')?.replaceChildren();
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
  await flushCollections();
  const result = await api('POST', '/api/logout');
  if (!result.ok && result.status !== 401) { b.disabled = false; toast(t('account.outFailed'), 6000, 'shake'); return }
  clearOffline();
  forgetDevice(); // notify.ts: no notifications for a signed-out device
  app.me = null; emit('me');
  toast(t('account.outDone'));
}
/** Sign out from anywhere (the header menu). */
export const logout = () => signOut(document.createElement('button'));

export function initAccount() {
  const root = $('ikSettings');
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
    if (button.id === 'makeProof') {
      const into = +$<HTMLSelectElement>('mergeOther').value;
      const r = await api('POST', '/api/account/merge-proof', { into });
      if (!r.ok || !button.isConnected) { toast('Overdrachtscode maken lukte niet.'); return }
      const result = $('mergeResult');
      result.innerHTML = `<p>Alleen voor account #${into}. Houd dit apparaat 5 minuten ingelogd. Deel de code met niemand.</p>
        <code>${esc(r.j.proof)}</code> <button class="sm">Kopiëren</button>`;
      const copyBtn = result.querySelector('button')!;
      copyBtn.onclick = async () => toast(await copy(r.j.proof) ? 'Code gekopieerd.' : 'Kopieer de code hierboven.');
      setTimeout(() => { if (copyBtn.isConnected) result.replaceChildren() }, 300000);
    }
    if (a === 'merge' && app.me) {
      const from = +$<HTMLSelectElement>('mergeOther').value, into = app.me.id;
      const proof = $<HTMLInputElement>('mergeCode').value.trim();
      if (!proof) { toast('Vul de overdrachtscode van het dubbele account in.'); return }
      arm(button, `Plek #${from} samenvoegen met #${into}?`, async () => {
        const r = await api('POST', `/api/members/${from}/merge`, { into, proof });
        if (!r.ok) { toast('Controleer beide accounts en de overdrachtscode.', 5000, 'shake'); return }
        toast('Samengevoegd.', 4000, 'nod');
        discard();
        $('aMergeBox').replaceChildren();
        await showAccount();
      });
    }
  });
  root.addEventListener('change', e => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'showWords') $<HTMLInputElement>('restoreWords').type = input.checked ? 'text' : 'password';
    if (input.id === 'mergeOther') { $('mergeResult').replaceChildren(); $<HTMLInputElement>('mergeCode').value = '' }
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
    app.me = r.j; emit('me');
    toast(t('account.restored'), 10000, 'nod');
  });
}
