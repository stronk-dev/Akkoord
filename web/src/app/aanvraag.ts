import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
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
import { askAfterFirstAnswer } from './secondway.ts';

import { instSelect, instStyle, instValue, wireInst, showInst } from './instpick.ts';
import { nightLabel } from './nightlabel.ts';
import { loadRegions, regionOptions } from './regions.ts';

let musician = false;
let welcome: (me: Me, to?: string) => void;
// "Ik wil meespelen" on a night's public page (/uitagenda/{id}, P0-40): the
// request carries that night; once the account is made it signs up there,
// waiting for the host, and the host is told (publicnight.go).
interface Night { id: number; kind: 'gig' | 'jam' | 'open'; host: string; day: string; part?: string; start?: string; region?: string; region_id?: string; city?: string; instruments: string[]; open: string[]; room: boolean; rules?: string; play: boolean; cancelled?: boolean; past?: boolean }
let night: Night | null = null;
let nightClosed = false;
async function loadNight(id: number): Promise<Night | null> {
  if (!(id > 0)) return null;
  const r = await api<Night>('GET', '/api/uitagenda/' + id, undefined, true);
  return r.ok ? r.j : null;
}
function nightCard(n: Night) {
  const pool = n.open.length ? n.open : n.instruments;
  return `<div id="aqNight" class="aqnight" data-night="${n.id}"><span class="small">${uiText('night.askWith')}</span>
    <b><a href="/uitagenda/${n.id}">${esc(nightLabel(n))}</a></b>${n.city || n.region ? `<span class="small">${esc([n.city, n.region].filter(Boolean).join(' · '))}</span>` : ''}
    ${n.kind === 'jam' && pool.length ? `<label for="aqNightInst">${uiText('night.askInstrument')}</label><select id="aqNightInst" required><option value="">${uiText('uiLanding.kiesEenInstrument')}</option>${pool.map(w => `<option value="${esc(w)}">${esc(showInst(w))}</option>`).join('')}</select>` : ''}
    ${n.rules ? `<span class="small">${uiText('night.rulesLine')}</span><p class="aqrules" id="aqRules">${esc(n.rules)}</p>
    <label class="aqage"><input type="checkbox" id="aqNightRules" required> ${uiText('night.askRules')}</label>` : ''}</div>`;
}
const key = () => musician ? 'akkoord.aanvraag.muzikant' : 'akkoord.aanvraag';
const requestPath = '/aanvragen?muzikant=1';
const title = () => musician ? uiText('uiLanding.erbijVragen') : t('bandStart.title');

interface Form { open: boolean; message: string; bits: number; challenge: string; min_seconds: number }
interface Status { night?: number; region?: string; instruments?: string[]; state: 'open' | 'approved' | 'rejected' | 'used' | 'expired'; name: string; band: string; note?: string; start?: string; expires: number; created: number; slug?: string; age16?: boolean; /** M36: the band is set up already, privately, while the request waits */ draft?: boolean }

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
.aqdraft{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:12px 0}.aqdraft p{margin:6px 0 10px}
#aqMsg{color:var(--accent-text)}#aqMsg:empty{display:none}
.aqrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.aqnight{display:grid;gap:4px;padding:10px 12px;border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:10px;background:var(--bg)}
.aqkind{border:0;padding:0;margin:0 0 4px;display:grid;gap:8px;min-width:0}.aqkind legend{padding:0;margin-bottom:6px}
.aqkind label{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 10px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:10px;min-height:44px;cursor:pointer;background:var(--bg)}
.aqkind input{grid-row:span 2;width:20px;height:20px;min-height:0;margin:0}.aqkind label:has(input:checked){border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}
@media(min-width:701px){.aqkind{grid-template-columns:1fr 1fr}.aqkind legend{grid-column:1/-1}}
.aqnight select{margin-top:2px}.aqnight a{color:var(--accent-text)}.aqrules{white-space:pre-line;overflow-wrap:anywhere;font-size:14px}
@media(max-width:700px){.aqwrap{padding:8px}.aqcode{font-size:20px}}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const saved = () => { try { return localStorage.getItem(key()) ?? '' } catch { return '' } };
const keep = (c: string) => { try { if (c) localStorage.setItem(key(), c); else localStorage.removeItem(key()) } catch { /* storage off */ } };

let work: Promise<string> | null = null, form: Form | null = null, fetched = 0;

function picker(value = '', i = 0) {
  return instSelect({ name: 'instrument' + i, value, empty: i ? uiText('uiLanding.geenExtraInstrument') : uiText('uiLanding.kiesEenInstrument'), label: `${uiText('firstguide.instrument')} ` + (i + 1) });
}
function profile(s?: Status) {
  return `<span>${uiText('uiLanding.watSpeelJe')}</span><div id="aqInst">${(s?.instruments || ['']).map(picker).join('')}</div>
    <button type="button" class="sm" id="aqAdd">${icon('plus')} ${uiText('firstsub.another')}</button>
    <label for="aqRegion">${uiText('uiLanding.jeRegio')}</label><select required id="aqRegion">${regionOptions(s?.region || '', uiText('uiLanding.kiesJeRegio'))}</select>`;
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
    $('aqMsg').textContent = uiText('uiLanding.kiesMinstensEenInstrument');
    $('aqInst').querySelector('select')?.focus();
    return null;
  }
  return { musician: true, instruments, region: $<HTMLSelectElement>('aqRegion').value };
}

export async function showAanvraag(onWelcome: (me: Me, to?: string) => void) {
  style();
  welcome = onWelcome;
  const q = new URLSearchParams(location.search);
  musician = q.get('muzikant') === '1';
  night = null; nightClosed = false;
  if (musician && q.get('avond')) {
    night = await loadNight(Number(q.get('avond')));
    if (!night?.play) { night = null; nightClosed = true }
  }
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
      ${route === 'direct' ? `<p>${t('bandStart.direct')}</p><div class="aqrow"><button class="pri" data-q="direct">${title()}</button><button data-q="solo" id="aqDirectSolo">${uiText('small.startSolo')}</button></div>` : `<p>${t('bandStart.waiting')}</p>`}
      <p class="small">${uiText('uiLanding.hebJeAlEenCode')} <button type="button" class="sm" data-q="other">${uiText('firstday.code')}</button></p></section>`;
    root.querySelector('[data-q=direct]')?.addEventListener('click', () => newBand());
    root.querySelector('[data-q=solo]')?.addEventListener('click', () => newBand('solo')); // a band of one or a duo (E95)
    root.querySelector('[data-q=other]')!.addEventListener('click', () => otherCode(root));
    return;
  }
  root.innerHTML = `<section><p class="small">${uiText('firstguide.loading')}</p></section>`;
  const r = await api<Form>('GET', '/api/band-requests/form');
  if (!r.ok) { root.innerHTML = `<section><p>${uiText('common.offline')}</p></section>`; return }
  form = r.j; fetched = Date.now();
  const intro = musician ? `<h2 id="aqH">${icon('user')} ${uiText('uiLanding.erbijVragen')}</h2>
    <p>${uiText('uiLanding.wilJeMeedoenZonderBand')}</p>` : `<h2 id="aqH">${icon('users')} ${title()}</h2>
    <p>${t('bandStart.review')}</p>`;
  if (!form.open) {
    root.innerHTML = `<section>${intro}<p class="aqstate" id="aqClosed">${icon('lock')} ${uiText('uiLanding.aanmeldenIsEvenGesloten')}</p>${form.message ? `<p>${esc(form.message)}</p>` : ''}
      <p class="small">${uiText('uiLanding.hebJeAlEenAanvraag')} <button type="button" class="sm" data-q="other">${uiText('firstday.code')}</button></p></section>`;
    root.querySelector('[data-q=other]')?.addEventListener('click', e => { e.preventDefault(); otherCode(root) });
    return;
  }
  if (musician && app.me) {
    root.innerHTML = night ? `<section><p id="aqSignedIn">${uiText('night.askSignedIn')}</p><a class="btn pri" href="/scene/${night.id}">${uiText('night.toNight')}</a></section>`
      : `<section>${uiText('uiLanding.jeHebtAlEenAccount')} <a href="/">${uiText('uiLanding.naarAkkoord')}</a></section>`;
    return;
  }
  if (musician) await loadRegions();
  // Start the proof of work now: it runs while the person types.
  work = solve(form.challenge, form.bits);
  root.innerHTML = `<section>${intro}
    ${night ? nightCard(night) : nightClosed ? `<p class="small" id="aqNightClosed">${uiText('night.askClosed')}</p>` : ''}
    <form id="aqForm" autocomplete="on">
      <label for="aqName">${uiText('invite.namePlaceholder')}</label><input id="aqName" name="name" maxlength="40" required autocomplete="name">
      ${musician ? `${profile()}
      <label for="aqNote">${uiText('uiLanding.vertelKortWieJeBent')}</label><textarea id="aqNote" name="note" minlength="40" maxlength="600" required></textarea>
      <label for="aqKnown">${uiText('uiLanding.kenJeAlIemandOp')}</label><input id="aqKnown" name="known" maxlength="120">
      <p class="small">${uiText('uiLanding.alleenDeBeheerderZietDit')}</p>` : `${kindChoice()}<label for="aqBand" id="aqBandLabel">${uiText('bandStart.name')}</label><input id="aqBand" name="band" maxlength="60" required>
      <label for="aqNote">${uiText('uiLanding.wieBenJeEnWat')}</label><textarea id="aqNote" name="note" maxlength="600" required placeholder="${uiAttribute('uiLanding.eenPaarZinnenWieJe')}"></textarea>`}
      <label for="aqContact">${uiText('uiLanding.contactNietVerplicht')}</label><input id="aqContact" name="contact" maxlength="120" placeholder="${uiAttribute('uiLanding.bijvoorbeeldInstagram')}">
      <div class="hp" aria-hidden="true"><label for="aqSite">${uiText('uiAgenda.website')}</label><input id="aqSite" name="website" tabindex="-1" autocomplete="off"></div>
      <label class="aqage"><input type="checkbox" id="aqAge" name="age16" required> ${t('invite.age16')} <a href="/afspraken" target="_blank" rel="noopener">${t('invite.age16Terms')}</a></label>
      <p class="small">${uiText('uiLanding.naHetVersturenKrijgJe')} ${musician ? uiText('uiLanding.privelink') : uiText('uiLanding.code')} ${uiText('uiLanding.omDeBeslissingTeBekijken')}</p>
      <button class="pri" id="aqSend">${icon('send')} ${uiText('uiLanding.aanvraagVersturen')}</button>
      <div id="aqMsg" role="alert"></div>
    </form>
    <p class="small">${uiText('uiLanding.hebJeAlEenCode')} <button type="button" class="sm" data-q="other">${uiText('firstday.code')}</button></p></section>`;
  root.querySelector('[data-q=other]')!.addEventListener('click', e => { e.preventDefault(); otherCode(root) });
  if (musician) wireProfile(root);
  else wireKind();
  // The night's region is the likely one: preselect it when the person has not chosen.
  const region = document.getElementById('aqRegion') as HTMLSelectElement | null;
  if (night?.region_id && region && !region.value && [...region.options].some(o => o.value === night!.region_id)) region.value = night.region_id;
  $<HTMLFormElement>('aqForm').onsubmit = e => { e.preventDefault(); send(root) };
}

async function send(root: HTMLElement, retry = true) {
  const f = $<HTMLFormElement>('aqForm'), btn = $<HTMLButtonElement>('aqSend'), msg = $('aqMsg');
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
  const details = musician ? readProfile() : { band: v('band'), kind: v('kind') || 'band' };
  if (!details) return;
  if (musician && [...v('note').trim()].length < 40) { msg.textContent = uiText('uiLanding.vertelWatMeerOverJezelf'); return }
  const nightInst = document.getElementById('aqNightInst') as HTMLSelectElement | null, nightRules = document.getElementById('aqNightRules') as HTMLInputElement | null;
  if (night && nightInst && !nightInst.value) { msg.textContent = uiText('night.askInstrumentNeed'); nightInst.focus(); return }
  if (night && nightRules && !nightRules.checked) { msg.textContent = uiText('night.askRulesNeed'); nightRules.focus(); return }
  const withNight = night && musician ? { night: night.id, night_instrument: nightInst?.value ?? '', night_rules: !!nightRules?.checked } : {};
  btn.disabled = true;
  msg.textContent = 'Even rekenen (bescherming tegen bots)…';
  try {
    const nonce = await work!;
    const wait = form!.min_seconds * 1000 - (Date.now() - fetched);
    if (wait > 0) await new Promise(r => setTimeout(r, wait + 200));
    const r = await api<{ code: string }>('POST', '/api/band-requests', { challenge: form!.challenge, nonce, name: v('name'), ...details, known: musician ? v('known') : '', note: v('note'), contact: v('contact'), website: v('website'), age16: $<HTMLInputElement>('aqAge').checked, ...withNight });
    if (r.ok) { keep(r.j.code); drawSent(root, r.j.code); mascot('nod'); return }
    if (r.j?.night) { // the night closed while the person typed: say so, keep the form, send without it
      night = null; nightClosed = true;
      document.getElementById('aqNight')?.replaceWith(Object.assign(document.createElement('p'), { className: 'small', id: 'aqNightClosed', textContent: uiText('night.askClosed') }));
      msg.textContent = uiText('night.askClosed');
      return;
    }
    if (r.j?.rules || r.j?.night_instrument) { msg.textContent = uiText(r.j.rules ? 'night.askRulesNeed' : 'night.askInstrumentNeed'); return }
    if (r.j?.pow && retry) { // a stale or used challenge: once more with a new one
      const g = await api<Form>('GET', '/api/band-requests/form');
      if (g.ok) { form = g.j; fetched = Date.now(); work = solve(form.challenge, form.bits); await send(root, false); return }
    }
    msg.textContent = refusedText(r.j) ?? (r.status === 429 ? (r.j?.busy ? uiText('uiLanding.erLiggenNuTeVeel') : uiText('uiAgenda.teVeelAanvragenVanafDit'))
      : r.j?.too_long ? uiText('uiLanding.eenVanDeVeldenIs') : !r.status || r.status >= 500 ? uiText('common.offline') : musician ? uiText('uiLanding.controleerJeNaamInstrumentRegio') : uiText('uiLanding.versturenLukteNietVulJe'));
    mascot('shake');
  } finally { if (btn.isConnected) btn.disabled = false }
}

/** Band aanvragen: a band, or a solo act or duo (E95). The choice goes to
 *  the admin with the request and starts the band with that kind (the
 *  invite then opens on Invaller, for someone hired); every count rule
 *  follows the number of lids, whatever is picked here. */
function kindChoice() {
  const opt = (v: 'band' | 'solo', on: boolean) => `<label><input type="radio" name="kind" value="${v}"${on ? ' checked' : ''}><b>${uiText(v === 'band' ? 'small.kindBand' : 'small.kindSolo')}</b><span class="small">${uiText(v === 'band' ? 'small.kindBandHint' : 'small.kindSoloHint')}</span></label>`;
  return `<fieldset class="aqkind" id="aqKind"><legend>${uiText('small.kindLegend')}</legend>${opt('band', true)}${opt('solo', false)}</fieldset>`;
}
function wireKind() {
  const box = document.getElementById('aqKind');
  if (!box) return;
  box.onchange = () => {
    const solo = box.querySelector<HTMLInputElement>('input[value=solo]')!.checked;
    $('aqBandLabel').textContent = solo ? uiText('small.nameSolo') : uiText('bandStart.name');
  };
}

function statusLink(code: string) {
  return location.origin + requestPath + '#status=' + encodeURIComponent(code);
}
function drawSent(root: HTMLElement, code: string) {
  if (musician) {
    const link = statusLink(code);
    root.innerHTML = `<section><h2 id="aqH">${uiText('uiLanding.aanvraagVerstuurd')}</h2>
      <p>${uiText('uiLanding.jeAanvraagIsBijDe')}</p>${night ? `<p id="aqNightSent">${uiText('night.askSent')} <a href="/uitagenda/${night.id}">${esc(nightLabel(night))}</a></p>` : ''}
      <a id="aqLink" style="overflow-wrap:anywhere" href="${esc(link)}">${esc(link)}</a>
      <div class="aqrow"><button data-q="copy">${icon('copy')} ${uiText('context.copyLink')}</button><button data-q="status">${uiText('uiLanding.aanvraagBekijken')}</button></div></section>`;
    root.querySelector('[data-q=copy]')!.addEventListener('click', async () => toast(await copy(link) ? uiText('context.copied') : uiText('copy.linkAbove')));
    root.querySelector('[data-q=status]')!.addEventListener('click', () => drawStatus(root, code));
    return;
  }
  root.innerHTML = `<section><h2 id="aqH">${icon('check')} ${uiText('uiLanding.aanvraagVerstuurd')}</h2>
    <p>${uiText('uiLanding.ditIsJeCodeBewaar')}</p>
    <div class="aqcode" id="aqCode">${esc(code)}</div>
    <div class="aqrow"><button data-q="copy">${icon('copy')} ${uiText('gigsub.copy')}</button><button class="pri" data-q="status">${uiText('uiLanding.verder')}</button></div>
    <p class="small">${uiText('uiAgenda.ditApparaatOnthoudtDeCode')} <b>${esc(location.host)}/aanvragen</b> ${uiText('uiLanding.omTeKijken')}</p></section>`;
  root.querySelector('[data-q=copy]')!.addEventListener('click', async () => toast(await copy(code) ? uiText('copy.codeDone') : uiText('copy.codeAbove')));
  root.querySelector('[data-q=status]')!.addEventListener('click', () => drawStatus(root, code));
}

const STATE: Record<Status['state'], string> = uiTable(() => ({
  open: uiText('uiLanding.wachtOpDeBeheerder'), approved: uiText('uiLanding.goedgekeurd'), rejected: uiText('myCrew.declined'), used: uiText('uiLanding.jeBandIsBegonnen'), expired: uiText('adminMsg.expired'),
}));

async function drawStatus(root: HTMLElement, code: string) {
  const r = await api<Status>('POST', '/api/band-requests/status', { code }, true);
  if (r.status === 404) { keep(''); await drawForm(root); toast(uiText('uiLanding.dieCodeKennenWeNiet'), 6000, 'shake'); return }
  if (!r.ok) { root.innerHTML = `<section><p>${r.status === 429 ? uiText('uiLanding.teVeelPogingenWachtEen') : uiText('common.offline')}</p></section>`; return }
  const s = r.j, until = new Date(s.expires * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
  musician = !!s.region;
  keep(code);
  // The night the request came from, while it still takes sign-ups (else the request goes on without it).
  const n = musician && s.night && (s.state === 'open' || s.state === 'approved') ? await loadNight(s.night) : null;
  const nightLine = n?.play ? `<p id="aqNightSent">${uiText('night.askSent')} <a href="/uitagenda/${n.id}">${esc(nightLabel(n))}</a></p>` : '';
  if (musician && s.state === 'approved') await loadRegions();
  // A2 M36: while a band request waits, the band can be set up already, privately.
  const toDraft = s.slug ? `<div class="aqrow"><a class="btn" href="/b/${esc(s.slug)}/vandaag" data-band-link>${icon('next')} ${uiText('invite.toBand')}</a></div>` : '';
  const draft = musician || s.night ? '' : s.draft ? `<div id="aqDraftReady"><p>${icon('pencil')} ${t('draft.ready')}</p>${toDraft}</div>`
    : `<div class="aqdraft" id="aqDraft"><b>${t('draft.offerH')}</b><p>${t('draft.offer')}</p>
      ${s.age16 ? '' : `<label class="aqage"><input type="checkbox" id="aqDraftAge"> ${t('invite.age16')} <a href="/afspraken" target="_blank" rel="noopener">${t('invite.age16Terms')}</a></label>`}
      <div class="aqrow"><button class="pri" data-q="draft">${icon('pencil')} ${t('draft.make')}</button></div></div>`;
  const body = musician && s.state !== 'expired' ? musicianStatus(s, until, code) : s.state === 'open' ? `<p>${uiText('uiLanding.jeAanvraagVoor')} <b>${esc(s.band)}</b> ${uiText('uiLanding.ligtBijDeBeheerderVan')} ${esc(until)} ${uiText('uiLanding.alsErNietsMeeGebeurt')}</p>${draft}`
    : s.state === 'approved' ? `<p>${uiText('uiLanding.jeMag')} <b>${esc(s.band)}</b> ${uiText('uiLanding.beginnenMetDezeStartcodeMaak')}</p>
      <div class="aqcode" id="aqStart">${esc(s.start ?? '')}</div>
      ${s.age16 ? '' : `<label class="aqage"><input type="checkbox" id="aqStartAge"> ${t('invite.age16')} <a href="/afspraken" target="_blank" rel="noopener">${t('invite.age16Terms')}</a></label>`}
      <div class="aqrow"><button class="pri" data-q="start">${icon('plus')} ${uiText('uiLanding.bandBeginnen')}</button></div>
      <p class="small">${uiText('uiLanding.opEenAnderApparaatBeginnen')}</p>`
    : s.state === 'rejected' ? `<p>${uiText('uiLanding.aanvraagAfgewezen', { band: `<b>${esc(s.band)}</b>` })}</p>${s.note ? `<p>“${esc(s.note)}”</p>` : ''}${s.draft ? `<div id="aqDraftKept"><p>${t('draft.kept')}</p>${toDraft}</div>` : ''}`
    : s.state === 'used' ? `<p>${uiText('uiLanding.bandBestaat', { band: `<b>${esc(s.band)}</b>` })} ${s.slug ? `<a href="/b/${esc(s.slug)}/liedjes" data-band-link>${uiText('invite.toBand')}</a>` : ''}</p>`
    : `<p>${uiText('uiLanding.jeAanvraagIsNa30')}</p>${s.draft ? `<div id="aqDraftKept"><p>${t('draft.kept')}</p>${toDraft}</div>` : ''}`;
  root.innerHTML = `<section><h2 id="aqH">${icon(s.state === 'approved' || s.state === 'used' ? 'check' : s.state === 'open' ? 'calendar' : 'warn')} ${title()}</h2>
    <p class="aqstate" id="aqState" data-state="${s.state}">${musician && s.state === 'used' ? uiText('aanvraag.accountMade') : esc(STATE[s.state])}</p>${body}${nightLine}
    <div id="aqMsg" role="alert"></div>
    <div class="aqrow">${s.state === 'open' ? `<button data-q="again">${uiText('uiLanding.opnieuwKijken')}</button>` : ''}${s.state === 'rejected' || s.state === 'expired' ? `<button data-q="new">${uiText('uiLanding.nieuweAanvraag')}</button>` : ''}
      <button data-q="forget">${uiText('uiLanding.codeVergetenOpDitApparaat')}</button></div></section>`;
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
      if (x.ok) { keep(''); welcome(x.j, s.night ? '/scene/' + s.night : undefined); return }
      $('aqMsg').textContent = x.status === 409 ? uiText('uiLanding.jeBentAlIngelogd') : x.status === 423 ? uiText('uiLanding.aanmeldenStaatEvenStilProbeer') : uiText('uiLanding.datLukteNietOpenJe');
    };
  }
  root.querySelector('[data-q=again]')?.addEventListener('click', () => drawStatus(root, code));
  root.querySelector('[data-q=new]')?.addEventListener('click', () => { keep(''); drawForm(root) });
  root.querySelector('[data-q=forget]')!.addEventListener('click', () => { keep(''); drawForm(root) });
  root.querySelector('[data-q=draft]')?.addEventListener('click', async e => {
    const b = e.currentTarget as HTMLButtonElement, age = document.getElementById('aqDraftAge') as HTMLInputElement | null;
    if (age && !age.checked) { $('aqMsg').textContent = t('invite.age16Need'); age.focus(); return }
    b.disabled = true;
    const x = await api<Me>('POST', '/api/band-requests/draft', { code, age16: !!age?.checked });
    b.disabled = false;
    if (!x.ok) { $('aqMsg').textContent = x.status === 429 ? uiText('uiLanding.teVeelPogingenWachtEen') : uiText('uiLanding.datLukteNietOpenJe'); mascot('shake'); drawStatus(root, code); return }
    // The code stays on this device: the request still waits, and its page says when it is decided.
    sessionStorage.setItem('akkoord.hello', t('draft.hello', {band: x.j.workspace.name, name: x.j.name}));
    askAfterFirstAnswer(); // a new account too: the second way in after the first answer (A2 M47)
    location.assign('/b/' + x.j.workspace.slug + '/vandaag');
  });
  root.querySelector('[data-q=start]')?.addEventListener('click', async e => {
    const b = e.currentTarget as HTMLButtonElement, age = document.getElementById('aqStartAge') as HTMLInputElement | null;
    if (age && !age.checked) { $('aqMsg').textContent = t('invite.age16Need'); age.focus(); return }
    b.disabled = true;
    const x = await api<Me>('POST', '/api/band-requests/start', { code: s.start, age16: !!age?.checked });
    b.disabled = false;
    if (!x.ok) { $('aqMsg').textContent = x.status === 429 ? uiText('uiLanding.teVeelPogingenWachtEen') : uiText('uiLanding.deStartcodeWerktNietMeer'); mascot('shake'); return }
    keep('');
    sessionStorage.setItem('akkoord.hello', uiText('socialMsg.hello', {band: x.j.workspace.name, name: x.j.name}));
    // A2 M47: the second way in waits for the first answer, as after Meedoen (M28).
    askAfterFirstAnswer();
    location.assign('/b/' + x.j.workspace.slug + '/band/leden');
  });
}

function musicianStatus(s: Status, until: string, code: string) {
  const note = s.note ? `<p>${esc(s.note)}</p>` : '';
  if (s.state === 'open') return `<p>${uiText('uiLanding.deBeheerderBekijktJeAanvraag')} ${esc(until)} ${uiText('uiLanding.opnieuwViaJePrivelink')}</p><a style="overflow-wrap:anywhere" href="${esc(statusLink(code))}">${esc(statusLink(code))}</a>`;
  if (s.state === 'rejected') return `<p>${uiText('uiLanding.deBeheerderHeeftJeAanvraag2')}</p>${note}`;
  if (s.state === 'used' || app.me) return `<p>${uiText('uiLanding.jeHebtAlEenAccount')} <a href="/">${uiText('uiLanding.naarAkkoord')}</a></p>`;
  return `<p>${uiText('uiLanding.welkomOpAkkoord')} ${esc(s.name)}!</p>${note}
    <form id="aqWelcome"><label for="aqStartName">${uiText('invite.namePlaceholder')}</label>
    <input id="aqStartName" maxlength="40" required value="${esc(s.name)}">${profile(s)}
    <p>${uiText('uiLanding.ditKomtOpJeMuzikantkaart')}</p>
    <button class="pri" id="aqCreate">${uiText('uiBand.accountMaken')}</button></form>
    <a href="/">${uiText('uiLanding.ikHebAlEenAccount')}</a>`;
}

async function otherCode(root: HTMLElement) {
  const v = await askDialog(uiText('firstday.code'), uiText('uiLanding.jeAanvraagcode'), { ic: 'key', ok: uiText('uiLanding.kijken'), note: uiText('uiLanding.deCodeDieJeKreeg') });
  if (!v) return;
  keep(v.trim().toUpperCase());
  drawStatus(root, v.trim().toUpperCase());
}

/** For the Inloggen card: a link to the request page (signed out). */
export const requestLink = () => app.me ? '' : `<p class="small">${t('login.requestQ')} <a href="/aanvragen" id="loginAanvraag">${t('bandStart.title')}</a> · <a href="${requestPath}" id="loginMusician">${t('login.musicianRequest')}</a></p>`;
