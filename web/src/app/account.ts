// Personal credentials stay on this page until dismissed. No URL or browser storage.
import { $, api, app, arm, copy, emit, esc, toast, type Me } from './core.ts';

interface Device { ref: string; label: string; created: number; seen: number; current: boolean }
interface Account { recovery: boolean; devices: Device[] }
const date = (n: number) => new Date(n * 1000).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' });
const privateInput = 'type="password" autocomplete="off" autocapitalize="off" spellcheck="false" autocorrect="off"';

export const restoreForm = `<details id="restore">
  <summary>Account herstellen</summary>
  <form id="restoreForm" class="accountBox" autocomplete="off">
    <label for="restoreWords">Je 12 woorden in de juiste volgorde</label>
    <input id="restoreWords" ${privateInput} required maxlength="256" placeholder="Plak of typ je herstelcode">
    <label class="small"><input type="checkbox" id="showWords"> Woorden tonen</label>
    <p class="small">Je krijgt je eigen account terug. Alle andere apparaten worden uitgelogd. Je code werkt één keer.</p>
    <button class="pri">Account herstellen</button>
    <span role="alert"></span>
  </form></details>`;

export const accountHtml = `<h3>Mijn account</h3>
  <div id="personal" class="accountBox"><span class="small">Verbinding nodig om je account te beheren.</span></div>
  <div id="draft" class="accountBox" hidden></div>
  <details id="myDevices"><summary>Mijn apparaten</summary>
    <p class="small">Uitloggen stopt de toegang tot de band. Opgeslagen kopieën kunnen offline nog leesbaar zijn.</p>
    <div id="devices"></div>
  </details>`;

let request = 0;
export async function refreshAccount() {
  const panel = $('personal'), me = app.me;
  if (!panel || !me || !$('vBand').classList.contains('active')) return;
  const seq = ++request;
  const r = await api<Account>('GET', '/api/account');
  if (seq !== request || !r.ok || !panel.isConnected || me !== app.me) return;
  const active = r.j.recovery;
  if (panel.dataset.active !== String(active)) panel.innerHTML = `<b>${active ? 'Herstelcode actief' : 'Nog geen herstelcode'}</b>
    <span class="small">${active ? 'Je code werkt één keer. Ben je hem kwijt? Maak een nieuwe.' : 'Ook zonder ingelogd apparaat kun je met 12 geheime woorden terug naar dit account.'}</span>
    <button id="generate" ${active ? '' : 'class="pri"'}>${active ? 'Herstelcode vervangen' : 'Herstelcode maken'}</button>`;
  panel.dataset.active = String(active);
  $('devices').innerHTML = r.j.devices.map(d => `<div class="grant">
    <div><b>${esc(d.label || 'Onbekend apparaat')}</b>
      <span class="small">Sinds ${date(d.created)} · ${esc(d.ref.slice(0, 4))}</span>
      <span class="small">Laatst actief ${date(d.seen)}</span></div>
    ${d.current ? '<b class="small">Dit apparaat</b>' : `<button class="sm" data-signout="${esc(d.ref)}">Uitloggen</button>`}
  </div>`).join('');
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
  if (!b.isConnected || !$('vBand').classList.contains('active')) return;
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
  const text = `Akkoord · ${app.me!.workspace.name} · ${app.me!.name}\n\n${phrase}\n\nBewaar dit geheim. Eenmalig te gebruiken via ${location.origin}/band → Account herstellen.`;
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

export function initAccount() {
  const root = $('bBand');
  addEventListener('pagehide', discard);
  new MutationObserver(() => {
    if (!$('vBand').classList.contains('active')) discard();
  }).observe($('vBand'), { attributes: true, attributeFilter: ['class'] });
  root.addEventListener('toggle', e => {
    const panel = e.target as HTMLDetailsElement;
    if (panel.id === 'myDevices' && panel.open) refreshAccount();
    if ((panel.id === 'restore' || panel.id === 'bMerge') && !panel.open) discard();
  }, true);
  root.addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!button) return;
    if (button.id === 'generate') generate(button);
    const ref = button.dataset.signout;
    if (ref) arm(button, 'Echt uitloggen?', async () => {
      const r = await api('DELETE', '/api/devices/' + ref);
      toast(r.ok ? 'Apparaat uitgelogd.' : 'Uitloggen lukte niet.');
      refreshAccount();
    });
  });
  root.addEventListener('change', e => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'showWords') $<HTMLInputElement>('restoreWords').type = input.checked ? 'text' : 'password';
  });
  root.addEventListener('submit', async e => {
    const form = e.target as HTMLFormElement;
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
