// Ik → Account (/ik/account): recovery phrase, my devices (and linking a new
// one), merging a duplicate account, signing out. Signed out: Account herstellen.
// Personal credentials stay on this page until dismissed. No URL or browser storage.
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
import { drawDataRights } from './datarights.ts';
import { drawMailAccount, drawMailRecover } from './mail.ts';

interface Device { ref: string; label: string; created: number; seen: number; current: boolean }
interface Account extends Acc { devices: Device[] }
interface Member { id: number; name: string }
const date = (n: number) => new Date(n * 1000).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' });
const privateInput = 'type="password" autocomplete="off" autocapitalize="off" spellcheck="false" autocorrect="off"';
const shown = () => $('vIk').classList.contains('active') && !$('ikAccount').hidden;

export const restoreForm = `<details id="restore" open>
  <summary>Account herstellen</summary>
  <form id="restoreForm" class="accountBox" autocomplete="off">
    <label for="restoreWords">Je 12 woorden in de juiste volgorde</label>
    <input id="restoreWords" ${privateInput} required maxlength="256" placeholder="Plak of typ je herstelcode">
    <label class="small"><input type="checkbox" id="showWords"> Woorden tonen</label>
    <p class="small">Je krijgt je eigen account terug. Alle andere apparaten worden uitgelogd. Je code werkt één keer.</p>
    <button class="pri">Account herstellen</button>
    <span role="alert"></span>
  </form></details>`;

const accountHtml = `<h2>Account</h2>
  <p class="small">Alleen voor jou: hoe je inlogt en weer binnenkomt. Niemand anders in de band ziet dit.</p>
  <h3>Herstelcode</h3>
  <div id="personal" class="accountBox"><span class="small">Verbinding nodig om je account te beheren.</span></div>
  <div id="draft" class="accountBox" hidden></div>
  <div id="aMail"></div>
  <div id="aSignin"></div>
  <div id="aAdmin"></div>
  <h3 id="myDevices">Mijn apparaten</h3>
  <p class="small">Uitloggen stopt de toegang tot de band. Opgeslagen kopieën kunnen offline nog leesbaar zijn.</p>
  <div id="devices"></div>
  <div id="devRequests" aria-live="polite" hidden></div>
  <div class="row"><button data-b="dev" data-tip="Een code van 5 minuten om op je telefoon, tablet of een andere computer als jezelf in te loggen">${icon('device')} Op ander apparaat inloggen</button>
    <button data-b="approve" data-tip="Het andere apparaat toont een code (Koppel dit apparaat): typ die hier">${icon('link')} Apparaat koppelen</button></div>
  <div id="devMsg" class="msgbox" role="status" hidden></div>
  ${'' /* linking: bands.ts */}<div id="aLinkBox"></div>
  <div id="aMergeBox"></div>
  <div id="aData"></div>
  <h3>Uitloggen</h3>
  <p class="small">De bandcollecties gaan van dit apparaat; je eigen spullen en instellingen blijven.</p>
  <div class="row"><button data-b="out">${icon('logout')} Uitloggen op dit apparaat</button></div>`;

let members: Member[] = [];

/** Called by ik.ts when /ik/account is shown (and on login changes). */
export async function showAccount() {
  const root = $('ikAccount'), me = app.me;
  if (!me) {
    delete root.dataset.member;
    if (!root.querySelector('#restoreForm')) root.innerHTML = `<h2>Account</h2><p>Je bent niet aangemeld. Log in met een code van je andere apparaat of je uitnodigingscode in het vak <b>Inloggen</b> bovenaan. Ook met je passkey of je gebruikersnaam en wachtwoord log je daar in. Geen van die meer (telefoon kwijt)? Met je herstelcode kom je terug in je eigen account. Lukt ook dat niet, vraag dan de leden van je band om je plek terug te koppelen: je krijgt een code en na 72 uur ben je terug in die band (alleen die band).</p>${restoreForm}<div id="mailRecover"></div>`;
    void drawMailRecover();
    return;
  }
  if (root.dataset.member !== String(me.id)) { root.innerHTML = accountHtml; $('aLinkBox').innerHTML = linkHtml(); root.dataset.member = String(me.id) }
  refreshAccount();
  refreshAccess();
  void drawMailAccount();
  if (new URLSearchParams(location.search).get('hersteld') === 'email') {
    history.replaceState(history.state, '', location.pathname + location.hash);
    toast('Je bent weer ingelogd via je e-mail. Je andere apparaten kregen een melding. Voeg een passkey toe of maak een herstelcode, dan kom je ook zonder mail terug.', 10000, 'nod');
  }
  drawAdminBox();
  drawDataRights();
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
  return `<h3>Twee accounts?</h3>${dups.length ? `<p class="dupl">${icon('warn')} Je naam staat er meer dan eens in. Heb je twee accounts?</p>` : ''}
    <details id="bMerge"${dups.length ? ' open' : ''}><summary>Mijn accounts samenvoegen</summary>
      <div class="accountBox">
        <p class="small">Je bent ingelogd op account #${id}. Je hebt beide accounts nodig. Het dubbele account verdwijnt en de apparaten daarvan worden uitgelogd. Rollen en bijdragen gaan mee. Bij dubbele antwoorden telt de beschikbaarheid van het account dat je houdt.</p>
        <label for="mergeOther">Mijn andere account</label><select id="mergeOther">${options}</select>
        <b>1 · Op het dubbele account</b>
        <button id="makeProof">Code maken voor overdracht</button><div id="mergeResult"></div>
        <b>2 · Op het account dat je houdt</b>
        <label for="mergeCode">Selecteer hierboven het dubbele account en plak de overdrachtscode.</label>
        <input id="mergeCode" type="password" autocomplete="off" spellcheck="false">
        <button data-b="merge">Dit account houden en samenvoegen</button>
      </div></details>`;
}

let request = 0;
export async function refreshAccount() {
  const panel = $('personal'), me = app.me;
  if (!panel || !me || !shown()) return;
  const seq = ++request;
  const r = await api<Account>('GET', '/api/account');
  if (seq !== request || !r.ok || !panel.isConnected || me !== app.me) return;
  drawSignin(r.j);
  const active = r.j.recovery;
  if (panel.dataset.active !== String(active)) panel.innerHTML = `<b>${active ? 'Herstelcode actief' : 'Nog geen herstelcode'}</b>
    <span class="small">${active ? 'Je code werkt één keer. Ben je hem kwijt? Maak een nieuwe.' : 'Ook zonder ingelogd apparaat kun je met 12 geheime woorden terug naar dit account.'}</span>
    <button id="generate" ${active ? '' : 'class="pri"'}>${active ? 'Herstelcode vervangen' : 'Herstelcode maken'}</button>`;
  panel.dataset.active = String(active);
  const html = r.j.devices.map(d => `<div class="grant">
    <div><b>${esc(d.label || 'Onbekend apparaat')}</b>
      <span class="small">Sinds ${date(d.created)} · ${esc(d.ref.slice(0, 4))}</span>
      <span class="small">Laatst actief ${date(d.seen)}</span></div>
    ${d.current ? '<b class="small">Dit apparaat</b>' : `<button class="sm" data-signout="${esc(d.ref)}">Uitloggen</button>`}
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
  const r = await api<{ phrase: string }>('POST', '/api/account/preview');
  b.disabled = false;
  if (!b.isConnected || !shown()) return;
  if (!r.ok) { toast('Herstelcode maken lukte niet. Controleer je verbinding.'); return }
  const box = $('draft'), phrase = r.j.phrase;
  $('personal').hidden = true;
  box.hidden = false;
  box.innerHTML = `<b>Bewaar je herstelcode</b>
    <p class="small">Iedereen met deze woorden kan je account overnemen. Bewaar ze in je wachtwoordmanager of op papier. Je ziet ze maar één keer.</p>
    <div class="words">${phrase.split(' ').map((word,i) => `<span><small>${i+1}</small> ${esc(word)}</span>`).join('')}</div>
    <div class="row"><button id="copyWords">Kopiëren</button><button id="saveWords">Downloaden</button><button id="printWords">Afdrukken</button></div>
    <p class="small">Activeer binnen 15 minuten. Je vorige code vervalt pas bij activering.</p>
    <button class="pri" id="activate">Ik heb de code bewaard · activeren</button>
    <button id="discard">Annuleren</button><span role="alert"></span>`;
  const text = `Akkoord · ${app.me!.workspace.name} · ${app.me!.name}\n\n${phrase}\n\nBewaar dit geheim. Eenmalig te gebruiken via ${location.origin}/ik/account → Account herstellen.`;
  $('copyWords').onclick = async () => toast(await copy(phrase) ? 'Herstelcode gekopieerd.' : 'Kopiëren lukte niet. Download de code of schrijf hem op.');
  $('saveWords').onclick = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'akkoord-herstelcode.txt'; a.click();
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
      if (activate.isConnected) box.querySelector('[role=alert]')!.textContent = saved.status === 404 ? 'Deze code is verlopen of vervangen. Maak een nieuwe.' : 'Activering niet bevestigd. Controleer je verbinding en probeer opnieuw.';
      return;
    }
    discard(); refreshAccount(); toast('Herstelcode actief. Bewaar hem goed.', 5000, 'nod');
  };
  box.scrollIntoView({ block: 'nearest' });
  setTimeout(() => { if (activate.isConnected) discard() }, 900000);
}

async function signOut(b: HTMLButtonElement) {
  b.disabled = true;
  await flushCollections();
  const result = await api('POST', '/api/logout');
  if (!result.ok && result.status !== 401) { b.disabled = false; toast('Uitloggen mislukt. Controleer je verbinding.', 6000, 'shake'); return }
  clearOffline();
  forgetDevice(); // notify.ts: no notifications for a signed-out device
  app.me = null; emit('me');
  toast('Uitgelogd. De bandcollecties staan niet meer op dit apparaat; je eigen spullen wel.');
}
/** Sign out from anywhere (the header menu). */
export const logout = () => signOut(document.createElement('button'));

export function initAccount() {
  const root = $('ikAccount');
  addEventListener('pagehide', discard);
  // Leaving the page (another view or another Ik tab) drops any phrase on screen.
  const leave = () => { if (!shown()) discard() };
  new MutationObserver(leave).observe($('vIk'), { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(leave).observe(root, { attributes: true, attributeFilter: ['hidden'] });
  root.addEventListener('toggle', e => {
    const panel = e.target as HTMLDetailsElement;
    if ((panel.id === 'restore' || panel.id === 'bMerge') && !panel.open) discard();
  }, true);
  root.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const button = t.closest<HTMLButtonElement>('button');
    if (!button) return;
    if (signinClick(button)) return;
    if (button.id === 'generate') generate(button);
    const ref = button.dataset.signout;
    if (ref) arm(button, 'Echt uitloggen?', async () => {
      const r = await api('DELETE', '/api/devices/' + ref);
      toast(r.ok ? 'Apparaat uitgelogd.' : 'Uitloggen lukte niet.');
      refreshAccount();
    });
    const a = button.dataset.b;
    if (a === 'out') { signOut(button); return }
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
      arm(button, `#${from} opheffen en #${into} houden?`, async () => {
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
    if (field.value.trim().split(/[\s-]+/).length !== 12) { msg.textContent = 'Vul alle 12 woorden in.'; return }
    submit.disabled = true;
    const r = await api<Me>('POST', '/api/recover', { phrase: field.value });
    submit.disabled = false;
    if (!r.ok) {
      msg.textContent = r.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : !r.status || r.status >= 500 ? 'Geen verbinding. Probeer het opnieuw.' : 'Deze code is ongeldig of al gebruikt.';
      return;
    }
    field.value = '';
    app.me = r.j; emit('me');
    toast('Je bent weer ingelogd. Maak nu een nieuwe herstelcode.', 10000, 'nod');
  });
}
