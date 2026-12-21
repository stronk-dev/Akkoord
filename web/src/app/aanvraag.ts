// "Band aanvragen" (/aanvragen, DESIGN §6.4): someone who wants to start a
// band but knows nobody on this server asks the server admin. There is no
// open sign-up. The form solves a small proof of work (pow.ts) while the
// person types; a hidden field catches bots. The private status code is
// shown once and kept in this browser; once approved, the page shows the
// start code and "Band beginnen" makes the band and signs them in. The form
// asks "Ik ben 16 jaar of ouder" (U12); a request from before that rule asks
// it at the start.
import { t } from './i18n.ts';
import { $, api, app, esc, toast, mascot, copy, type Me } from './core.ts';
import { icon } from './icons.ts';
import { solve } from './pow.ts';
import { refusedText } from './badges.ts';
import { askDialog, newBand } from './bands.ts';

import { instSelect, instStyle, instValue, wireInst } from './instpick.ts';
import { loadRegions, regionOptions } from './regions.ts';

let musician = false;
let welcome: (me: Me) => void;
const key = () => musician ? 'akkoord.aanvraag.muzikant' : 'akkoord.aanvraag';
const requestPath = '/aanvragen?muzikant=1';
const title = () => musician ? 'Erbij vragen' : t('bandStart.title');

interface Form { open: boolean; message: string; bits: number; challenge: string; min_seconds: number }
interface Status { region?: string; instruments?: string[]; state: 'open' | 'approved' | 'rejected' | 'used' | 'expired'; name: string; band: string; note?: string; start?: string; expires: number; created: number; slug?: string; age16?: boolean }

const CSS = `
#vAanvraag{overflow:auto;width:100%}
.aqwrap{max-width:620px;margin:0 auto;padding:16px;display:grid;gap:12px;align-content:start}
.aqwrap>section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:grid;gap:10px}
.aqwrap h2{margin:0;display:flex;gap:10px;align-items:center}
.aqwrap h2 .ic{color:var(--accent-text)}
.aqwrap p{margin:0}
#aqForm,#aqWelcome,#aqInst{display:grid;gap:6px;min-width:0}.aqwrap select,.aqwrap input:not([type=checkbox]){width:100%;min-width:0}.aqwrap .instpick{min-width:0}#aqAdd{justify-self:start;min-height:44px}
#aqForm input,#aqForm textarea,.aqwrap select,#aqStartName,.aqwrap .instother{font-size:16px;min-height:44px}
#aqForm textarea{min-height:96px}
#aqForm .pri{justify-self:start;min-height:44px;margin-top:6px}
#aqForm .hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.aqage{display:flex;gap:10px;align-items:center;min-height:44px;cursor:pointer}.aqage input{width:20px;height:20px;min-height:0;margin:0}
.aqcode{font:700 26px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.06em;text-align:center;user-select:all;overflow-wrap:anywhere}
.aqstate{font-size:18px;font-weight:700}
#aqMsg{color:var(--accent-text)}#aqMsg:empty{display:none}
.aqrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
@media(max-width:700px){.aqwrap{padding:8px}.aqcode{font-size:20px}}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const saved = () => { try { return localStorage.getItem(key()) ?? '' } catch { return '' } };
const keep = (c: string) => { try { if (c) localStorage.setItem(key(), c); else localStorage.removeItem(key()) } catch { /* storage off */ } };

let work: Promise<string> | null = null, form: Form | null = null, fetched = 0;

function picker(value = '', i = 0) {
  return instSelect({ name: 'instrument' + i, value, empty: i ? 'Geen extra instrument' : 'Kies een instrument', label: 'Instrument ' + (i + 1) });
}
function profile(s?: Status) {
  return `<span>Wat speel je?</span><div id="aqInst">${(s?.instruments || ['']).map(picker).join('')}</div>
    <button type="button" class="sm" id="aqAdd">${icon('plus')} Nog een instrument</button>
    <label for="aqRegion">Je regio</label><select required id="aqRegion">${regionOptions(s?.region || '', 'Kies je regio')}</select>`;
}
function wireProfile(root: HTMLElement) {
  instStyle();
  wireInst(root);
  const add = $('aqAdd'), group = $('aqInst');
  add.hidden = group.childElementCount >= 8;
  add.onclick = () => {
    group.insertAdjacentHTML('beforeend', picker('', group.childElementCount));
    group.lastElementChild?.querySelector('select')?.focus();
    add.hidden = group.childElementCount >= 8;
  };
}
function readProfile() {
  const instruments = [...new Set([...$('aqInst').querySelectorAll('select')].map(el => instValue(el)).filter(Boolean))];
  if (!instruments.length) {
    $('aqMsg').textContent = 'Kies minstens één instrument.';
    $('aqInst').querySelector('select')?.focus();
    return null;
  }
  return { musician: true, instruments, region: $<HTMLSelectElement>('aqRegion').value };
}

export async function showAanvraag(onWelcome: (me: Me) => void) {
  style();
  welcome = onWelcome;
  musician = new URLSearchParams(location.search).get('muzikant') === '1';
  document.title = title() + ' · Akkoord';
  const root = $('aqWrap');
  // The bearer code travels in the fragment only. Remove it before any fetch.
  const link = new URLSearchParams(location.hash.slice(1)).get('status');
  if (link) history.replaceState(history.state, '', location.pathname + location.search);
  const code = link || saved();
  if (code) { await drawStatus(root, code); return }
  await drawForm(root);
}

async function drawForm(root: HTMLElement) {
  // An old link still accepts an existing status code. Without a code,
  // use the same direct form as the chip when the server selects it.
  const route = app.me?.band_start;
  if (!musician && (route === 'direct' || route === 'waiting')) {
    root.innerHTML = `<section><h2 id="aqH">${icon('users')} ${title()}</h2>
      ${route === 'direct' ? `<p>${t('bandStart.direct')}</p><button class="pri" data-q="direct">${title()}</button>` : `<p>${t('bandStart.waiting')}</p>`}
      <p class="small">Heb je al een code? <button type="button" class="sm" data-q="other">Code invullen</button></p></section>`;
    root.querySelector('[data-q=direct]')?.addEventListener('click', newBand);
    root.querySelector('[data-q=other]')!.addEventListener('click', () => otherCode(root));
    return;
  }
  root.innerHTML = '<section><p class="small">Laden…</p></section>';
  const r = await api<Form>('GET', '/api/band-requests/form');
  if (!r.ok) { root.innerHTML = '<section><p>Geen verbinding. Probeer het zo opnieuw.</p></section>'; return }
  form = r.j; fetched = Date.now();
  const intro = musician ? `<h2 id="aqH">${icon('user')} Erbij vragen</h2>
    <p>Wil je meedoen zonder band? De beheerder leest je aanvraag en beslist of je erbij kunt.</p>` : `<h2 id="aqH">${icon('users')} ${title()}</h2>
    <p>${t('bandStart.review')}</p>`;
  if (!form.open) {
    root.innerHTML = `<section>${intro}<p class="aqstate" id="aqClosed">${icon('lock')} Aanmelden is even gesloten.</p>${form.message ? `<p>${esc(form.message)}</p>` : ''}
      <p class="small">Heb je al een aanvraag gedaan? <button type="button" class="sm" data-q="other">Code invullen</button></p></section>`;
    root.querySelector('[data-q=other]')?.addEventListener('click', e => { e.preventDefault(); otherCode(root) });
    return;
  }
  if (musician && app.me) { root.innerHTML = '<section>Je hebt al een account. <a href="/">Naar Akkoord</a></section>'; return }
  if (musician) await loadRegions();
  // Start the proof of work now: it runs while the person types.
  work = solve(form.challenge, form.bits);
  root.innerHTML = `<section>${intro}
    <form id="aqForm" autocomplete="on">
      <label for="aqName">Je naam</label><input id="aqName" name="name" maxlength="40" required autocomplete="name">
      ${musician ? `${profile()}
      <label for="aqNote">Vertel kort wie je bent en wat je zoekt (40 tot 600 tekens)</label><textarea id="aqNote" name="note" minlength="40" maxlength="600" required></textarea>
      <label for="aqKnown">Ken je al iemand op Akkoord? (optioneel)</label><input id="aqKnown" name="known" maxlength="120">
      <p class="small">Alleen de beheerder ziet dit. Die persoon krijgt geen bericht.</p>` : `<label for="aqBand">Naam van de band</label><input id="aqBand" name="band" maxlength="60" required>
      <label for="aqNote">Wie ben je en wat speel je?</label><textarea id="aqNote" name="note" maxlength="600" required placeholder="Een paar zinnen: wie je bent, wat je speelt, wat voor band het wordt."></textarea>`}
      <label for="aqContact">Contact (niet verplicht)</label><input id="aqContact" name="contact" maxlength="120" placeholder="Bijvoorbeeld Instagram @…">
      <div class="hp" aria-hidden="true"><label for="aqSite">Website</label><input id="aqSite" name="website" tabindex="-1" autocomplete="off"></div>
      <label class="aqage"><input type="checkbox" id="aqAge" name="age16" required> Ik ben 16 jaar of ouder <a href="/afspraken" target="_blank" rel="noopener">Onze afspraken</a></label>
      <p class="small">Na het versturen krijg je een ${musician ? 'privélink' : 'code'} om de beslissing te bekijken. Dit apparaat onthoudt de code. Een aanvraag vervalt na 30 dagen.</p>
      <button class="pri" id="aqSend">${icon('send')} Aanvraag versturen</button>
      <div id="aqMsg" role="alert"></div>
    </form>
    <p class="small">Heb je al een code? <button type="button" class="sm" data-q="other">Code invullen</button></p></section>`;
  root.querySelector('[data-q=other]')!.addEventListener('click', e => { e.preventDefault(); otherCode(root) });
  if (musician) wireProfile(root);
  $<HTMLFormElement>('aqForm').onsubmit = e => { e.preventDefault(); send(root) };
}

async function send(root: HTMLElement, retry = true) {
  const f = $<HTMLFormElement>('aqForm'), btn = $<HTMLButtonElement>('aqSend'), msg = $('aqMsg');
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
  const details = musician ? readProfile() : { band: v('band') };
  if (!details) return;
  if (musician && [...v('note').trim()].length < 40) { msg.textContent = 'Vertel wat meer over jezelf (minstens 40 tekens).'; return }
  btn.disabled = true;
  msg.textContent = 'Even rekenen (bescherming tegen bots)…';
  try {
    const nonce = await work!;
    const wait = form!.min_seconds * 1000 - (Date.now() - fetched);
    if (wait > 0) await new Promise(r => setTimeout(r, wait + 200));
    const r = await api<{ code: string }>('POST', '/api/band-requests', { challenge: form!.challenge, nonce, name: v('name'), ...details, known: musician ? v('known') : '', note: v('note'), contact: v('contact'), website: v('website'), age16: $<HTMLInputElement>('aqAge').checked });
    if (r.ok) { keep(r.j.code); drawSent(root, r.j.code); mascot('nod'); return }
    if (r.j?.pow && retry) { // a stale or used challenge: once more with a new one
      const g = await api<Form>('GET', '/api/band-requests/form');
      if (g.ok) { form = g.j; fetched = Date.now(); work = solve(form.challenge, form.bits); await send(root, false); return }
    }
    msg.textContent = refusedText(r.j) ?? (r.status === 429 ? (r.j?.busy ? 'Er liggen nu te veel aanvragen. Probeer het later opnieuw.' : 'Te veel aanvragen vanaf dit adres. Probeer het morgen opnieuw.')
      : r.j?.too_long ? 'Een van de velden is te lang.' : !r.status || r.status >= 500 ? 'Geen verbinding. Probeer het zo opnieuw.' : musician ? 'Controleer je naam, instrument, regio en toelichting.' : 'Versturen lukte niet. Vul je naam, de bandnaam en een paar zinnen in.');
    mascot('shake');
  } finally { if (btn.isConnected) btn.disabled = false }
}

function statusLink(code: string) {
  return location.origin + requestPath + '#status=' + encodeURIComponent(code);
}
function drawSent(root: HTMLElement, code: string) {
  if (musician) {
    const link = statusLink(code);
    root.innerHTML = `<section><h2 id="aqH">Aanvraag verstuurd</h2>
      <p>Je aanvraag is bij de beheerder. Bewaar deze privélink om de beslissing te bekijken en je account te maken. Deel hem met niemand.</p>
      <a id="aqLink" style="overflow-wrap:anywhere" href="${esc(link)}">${esc(link)}</a>
      <div class="aqrow"><button data-q="copy">${icon('copy')} Link kopiëren</button><button data-q="status">Aanvraag bekijken</button></div></section>`;
    root.querySelector('[data-q=copy]')!.addEventListener('click', async () => toast(await copy(link) ? 'Link gekopieerd.' : 'Kopieer de link hierboven.'));
    root.querySelector('[data-q=status]')!.addEventListener('click', () => drawStatus(root, code));
    return;
  }
  root.innerHTML = `<section><h2 id="aqH">${icon('check')} Aanvraag verstuurd</h2>
    <p>Dit is je code. Bewaar hem: alleen daarmee zie je of je aanvraag is goedgekeurd. Hij staat nergens anders en wordt niet nog eens getoond.</p>
    <div class="aqcode" id="aqCode">${esc(code)}</div>
    <div class="aqrow"><button data-q="copy">${icon('copy')} Kopiëren</button><button class="pri" data-q="status">Verder</button></div>
    <p class="small">Dit apparaat onthoudt de code: open later <b>${esc(location.host)}/aanvragen</b> om te kijken.</p></section>`;
  root.querySelector('[data-q=copy]')!.addEventListener('click', async () => toast(await copy(code) ? 'Code gekopieerd.' : 'Kopieer de code hierboven.'));
  root.querySelector('[data-q=status]')!.addEventListener('click', () => drawStatus(root, code));
}

const STATE: Record<Status['state'], string> = {
  open: 'Wacht op de beheerder', approved: 'Goedgekeurd', rejected: 'Afgewezen', used: 'Je band is begonnen', expired: 'Verlopen',
};

async function drawStatus(root: HTMLElement, code: string) {
  const r = await api<Status>('POST', '/api/band-requests/status', { code }, true);
  if (r.status === 404) { keep(''); await drawForm(root); toast('Die code kennen we niet (meer).', 6000, 'shake'); return }
  if (!r.ok) { root.innerHTML = `<section><p>${r.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : 'Geen verbinding. Probeer het zo opnieuw.'}</p></section>`; return }
  const s = r.j, until = new Date(s.expires * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' });
  musician = !!s.region;
  keep(code);
  if (musician && s.state === 'approved') await loadRegions();
  const body = musician && s.state !== 'expired' ? musicianStatus(s, until, code) : s.state === 'open' ? `<p>Je aanvraag voor <b>${esc(s.band)}</b> ligt bij de beheerder van deze server. Kijk later nog eens op deze pagina. Hij vervalt op ${esc(until)} als er niets mee gebeurt.</p>`
    : s.state === 'approved' ? `<p>Je mag <b>${esc(s.band)}</b> beginnen. Met deze startcode maak je de band, met jou als eerste lid, en ben je meteen ingelogd. Hij werkt één keer.</p>
      <div class="aqcode" id="aqStart">${esc(s.start ?? '')}</div>
      ${s.age16 ? '' : '<label class="aqage"><input type="checkbox" id="aqStartAge"> Ik ben 16 jaar of ouder <a href="/afspraken" target="_blank" rel="noopener">Onze afspraken</a></label>'}
      <div class="aqrow"><button class="pri" data-q="start">${icon('plus')} Band beginnen</button></div>
      <p class="small">Op een ander apparaat beginnen? Typ daar je aanvraagcode op deze pagina: je krijgt dan een nieuwe startcode (deze vervalt dan).</p>`
    : s.state === 'rejected' ? `<p>De beheerder heeft je aanvraag voor <b>${esc(s.band)}</b> afgewezen.</p>${s.note ? `<p>“${esc(s.note)}”</p>` : ''}`
    : s.state === 'used' ? `<p><b>${esc(s.band)}</b> bestaat. ${s.slug ? `<a href="/b/${esc(s.slug)}/liedjes" data-band-link>Naar de band</a>` : ''}</p>`
    : '<p>Je aanvraag is na 30 dagen vervallen. Je kunt een nieuwe doen.</p>';
  root.innerHTML = `<section><h2 id="aqH">${icon(s.state === 'approved' || s.state === 'used' ? 'check' : s.state === 'open' ? 'calendar' : 'warn')} ${title()}</h2>
    <p class="aqstate" id="aqState" data-state="${s.state}">${musician && s.state === 'used' ? 'Account gemaakt' : esc(STATE[s.state])}</p>${body}
    <div id="aqMsg" role="alert"></div>
    <div class="aqrow">${s.state === 'open' ? '<button data-q="again">Opnieuw kijken</button>' : ''}${s.state === 'rejected' || s.state === 'expired' ? '<button data-q="new">Nieuwe aanvraag</button>' : ''}
      <button data-q="forget">Code vergeten op dit apparaat</button></div></section>`;
  if (document.getElementById('aqWelcome')) {
    wireProfile(root);
    $<HTMLFormElement>('aqWelcome').onsubmit = async e => {
      e.preventDefault();
      const details = readProfile();
      if (!details) return;
      const btn = $<HTMLButtonElement>('aqCreate');
      btn.disabled = true;
      const x = await api<Me>('POST', '/api/band-requests/start', { code: s.start, ...details, name: $<HTMLInputElement>('aqStartName').value.trim() });
      btn.disabled = false;
      if (x.ok) { keep(''); welcome(x.j); return }
      $('aqMsg').textContent = x.status === 409 ? 'Je bent al ingelogd.' : x.status === 423 ? 'Aanmelden staat even stil. Probeer het later met dezelfde link.' : 'Dat lukte niet. Open je privélink opnieuw en controleer je gegevens.';
    };
  }
  root.querySelector('[data-q=again]')?.addEventListener('click', () => drawStatus(root, code));
  root.querySelector('[data-q=new]')?.addEventListener('click', () => { keep(''); drawForm(root) });
  root.querySelector('[data-q=forget]')!.addEventListener('click', () => { keep(''); drawForm(root) });
  root.querySelector('[data-q=start]')?.addEventListener('click', async e => {
    const b = e.currentTarget as HTMLButtonElement, age = document.getElementById('aqStartAge') as HTMLInputElement | null;
    if (age && !age.checked) { $('aqMsg').textContent = 'Vink aan dat je 16 jaar of ouder bent (zie Onze afspraken).'; age.focus(); return }
    b.disabled = true;
    const x = await api<Me>('POST', '/api/band-requests/start', { code: s.start, age16: !!age?.checked });
    b.disabled = false;
    if (!x.ok) { $('aqMsg').textContent = x.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : 'De startcode werkt niet (meer). Laad deze pagina opnieuw voor een nieuwe.'; mascot('shake'); return }
    keep('');
    sessionStorage.setItem('akkoord.hello', `Welkom in ${x.j.workspace.name}, ${x.j.name}! Nodig je bandleden uit onder Leden.`);
    sessionStorage.setItem('akkoord.joined', '1');
    location.assign('/b/' + x.j.workspace.slug + '/band/leden');
  });
}

function musicianStatus(s: Status, until: string, code: string) {
  const note = s.note ? `<p>${esc(s.note)}</p>` : '';
  if (s.state === 'open') return `<p>De beheerder bekijkt je aanvraag. Kijk voor ${esc(until)} opnieuw via je privélink.</p><a style="overflow-wrap:anywhere" href="${esc(statusLink(code))}">${esc(statusLink(code))}</a>`;
  if (s.state === 'rejected') return `<p>De beheerder heeft je aanvraag afgewezen.</p>${note}`;
  if (s.state === 'used' || app.me) return '<p>Je hebt al een account. <a href="/">Naar Akkoord</a></p>';
  return `<p>Welkom op Akkoord, ${esc(s.name)}!</p>${note}
    <form id="aqWelcome"><label for="aqStartName">Je naam</label>
    <input id="aqStartName" maxlength="40" required value="${esc(s.name)}">${profile(s)}
    <p>Dit komt op je Muzikantkaart. Die staat uit tot je hem zelf aanzet.</p>
    <button class="pri" id="aqCreate">Account maken</button></form>
    <a href="/">Ik heb al een account. Inloggen</a>`;
}

async function otherCode(root: HTMLElement) {
  const v = await askDialog('Code invullen', 'Je aanvraagcode', { ic: 'key', ok: 'Kijken', note: 'De code die je kreeg na het versturen (16 tekens).' });
  if (!v) return;
  keep(v.trim().toUpperCase());
  drawStatus(root, v.trim().toUpperCase());
}

/** For the Inloggen card: a link to the request page (signed out). */
export const requestLink = () => app.me ? '' : `<p class="small">${t('login.requestQ')} <a href="/aanvragen" id="loginAanvraag">${t('bandStart.title')}</a> · <a href="${requestPath}" id="loginMusician">${t('login.musicianRequest')}</a></p>`;
