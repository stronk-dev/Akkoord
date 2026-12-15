// Band: members, invites, other devices, my name, and the device settings.

import { $, esc, api, app, emit, settings, setSetting, toast, on, arm, copy } from './core.ts';
import { initAccess, enterCode, refreshAccess } from './links.ts';
import { clearOffline, warm } from './offline.ts';
import { flushCollections } from './grepen.ts';
import { INSTRUMENTS } from '../music/instrument.ts';
import { accountHtml, initAccount, refreshAccount, restoreForm } from './account.ts';
import { icon } from './icons.ts';
import { showStats, hideStats } from './stats.ts';
import { goStats } from './played.ts';
import { bandTalk } from './overleg.ts';
import { avatar, rememberAvatars } from './avatar.ts';
import { openProfile } from './profile.ts';

interface Member { id: number; name: string; avatar?: number; roles?: string[] }
let members: Member[] = [];

export async function showBand() {
  if (/^\/band\/statistiek/.test(location.pathname)) { await showStats($('vBand')); return }
  hideStats($('vBand'));
  if (app.me) { const r = await api<Member[]>('GET', '/api/members'); members = r.ok ? r.j : []; rememberAvatars(members) }
  draw();
}

function memberList(id: number) {
  return members.map(m => `<li><span class="mem">${avatar(m, 28)}<span>${esc(m.name)}${m.id === id ? ' <span class="small">(jij)</span>' : ''}${m.roles?.length ? ` <span class="small">· ${esc(m.roles.join(', '))}</span>` : ''}</span></span>${m.id === id ? '' : `<button class="sm" data-rm="${m.id}" aria-label="${esc(m.name)} uit de band halen">×</button>`}</li>`).join('');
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
  return `${dups.length ? `<p class="dupl">${icon('warn')} Je naam staat er meer dan eens in. Heb je twee accounts?</p>` : ''}
    <details id="bMerge"><summary>Mijn accounts samenvoegen</summary>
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

async function refreshMembers() {
  const me = app.me;
  if (!me) return;
  const r = await api<Member[]>('GET', '/api/members');
  const list = document.querySelector<HTMLElement>('#bBand .members');
  if (!r.ok || !list || me.id !== app.me?.id || JSON.stringify(members) === JSON.stringify(r.j)) return;
  members = r.j;
  rememberAvatars(members);
  list.innerHTML = memberList(me.id);
  if (!document.querySelector('#bMerge select:focus')) $('bMergeBox').innerHTML = mergeHtml(me.id);
}

function draw() {
  const me = app.me;
  $('bBand').innerHTML = me
    ? `<h2>${esc(me.workspace.name)}</h2>
      <p class="small">Alles van de band wordt vanzelf bewaard en is te zien voor alle bandleden.</p>
      <div id="requests" aria-live="polite" hidden></div>
      <div class="bprof">${avatar(me, 44)}<span><b>${esc(me.name)}</b><span class="small">${me.roles?.length ? esc(me.roles.join(', ')) : 'Nog geen rollen'}</span></span>
        <button data-b="profile" data-tip="Naam, foto en wat je speelt">${icon('pencil')} Mijn profiel</button></div>
      <h3>Leden</h3><ul class="members">${memberList(me.id)}</ul>
      <div id="bMergeBox">${mergeHtml(me.id)}</div>
      <div class="row"><button class="pri" data-b="inv">Uitnodigingslink</button><button data-b="dev">Op ander apparaat inloggen</button><button data-b="out">Uitloggen</button><button data-b="stats" data-tip="Wat speelden we waar, hoe vaak, en het jaar in het kort">Statistiek</button><button data-b="offline" data-tip="Haalt alle liedjes en setlijsten nu op, zodat ze zonder internet werken (bijv. in de studio). Dit gebeurt ook vanzelf op de achtergrond.">Offline bewaren</button></div>
      <div id="bMsg" role="status" hidden></div>
      ${accountHtml}
      <h3>Actieve links</h3>
      <p class="small">Intrekken blokkeert de link en openstaande aanvragen. Bestaande leden blijven ingelogd.</p>
      <div id="activeLinks"></div>
      <section id="bTalk"></section>`
    : `<akkoord-mascot follow style="width:88px"></akkoord-mascot><h2>Niet aangemeld</h2><p>Je bent (nog) niet aangemeld bij een band. Vraag een bandlid om een uitnodigingslink. Tot die tijd blijft alles op dit apparaat.</p>${restoreForm}`;
  $('bBand').insertAdjacentHTML('beforeend', enterCode);
  if (me && $('vBand').classList.contains('active')) { refreshAccess(); refreshAccount(); bandTalk($('bTalk')) }
  $('bSettings').innerHTML = `<h2>Weergave</h2><p class="small">Geldt op dit apparaat, overal: liedjes, bibliotheek, afdrukken en podium.</p>` +
    SETTINGS.map(([title, fields]) => `<h3>${title}</h3>` + fields.map(([k, label, opts, hint]) =>
      `<div class="field"><span>${label}</span>${typeof opts === 'string' ? rangeHtml(k, opts) : `<div class="seg">${opts.map(([v, l]) =>
        `<button class="${String(settings[k]) === String(v) ? 'on' : ''}" data-set="${k}" data-v="${v}">${l}</button>`).join('')}</div>`}${hint ? `<span class="small">${hint}</span>` : ''}</div>`).join('')).join('');
}
function rangeHtml(k: string, spec: string) {
  const [, min, max, step] = spec.split(':'), v = settings[k as keyof typeof settings] as number;
  return `<div class="row"><input type="range" data-range="${k}" min="${min}" max="${max}" step="${step}" value="${v}" aria-label="${k}"><output>${Math.round(v * 100)}%</output></div>`;
}

type Field = [keyof typeof settings, string, [string | number | boolean, string][] | string, string?];
const YN: [boolean, string][] = [[true, 'Ja'], [false, 'Nee']];
const SETTINGS: [string, Field[]][] = [
  ['Grepen', [
    ['instrument', 'Instrument', INSTRUMENTS.map(x => [x.id, x.name] as [string, string]),
      'Bibliotheek, bladen en podium tonen grepen voor dit instrument. Bas: grondtoon en grondtoon–kwint–octaaf in plaats van akkoorden.'],
    ['lefty', 'Hand', [[false, 'Rechtshandig'], [true, 'Linkshandig']]],
    ['lab', 'In de stippen', [['g', 'Vingers'], ['i', 'Intervallen'], ['n', 'Noten'], ['-', 'Niets']]],
    ['diaSize', 'Grootte van de diagrammen', 'range:0.5:3:0.05', 'Geldt overal: blad, podium, lijsten. Ook te schuiven boven het blad.'],
  ]],
  ['Blad', [
    ['grips', 'Grepen op het blad', [['top', 'Bovenaan'], ['sections', 'Per sectie'], ['off', 'Uit']],
      'Per sectie: elke greep waar het akkoord voor het eerst klinkt, en opnieuw waar een sectie een andere greep gebruikt.'],
    ['textSize', 'Lettergrootte', [['compact', 'Compact'], ['normal', 'Normaal'], ['large', 'Groot'], ['xl', 'Extra groot']],
      "Groter kost ruimte: verhoog dan ook het aantal pagina's, anders wordt het weer kleiner om te passen."],
    ['maxPages', "Max. pagina's", [[1, '1'], [2, '2'], [3, '3'], [4, '4']]],
    ['columns', 'Kolommen', [['auto', 'Automatisch'], ['1', '1'], ['2', '2']]],
    ['hideTabs', 'Tabregels (e|--3--) verbergen', YN],
    ['paper', 'Papier', [['a4', 'A4'], ['letter', 'Letter']]],
    ['margin', 'Marges', [['narrow', 'Smal'], ['normal', 'Normaal'], ['wide', 'Breed']]],
  ]],
  ['Akkoorden', [
    ['accidentals', '♯ of ♭', [['auto', 'Zoals geschreven'], ['sharp', 'Altijd ♯'], ['flat', 'Altijd ♭']]],
    ['capoView', 'Met capo', [['shapes', 'Grepen zoals je speelt'], ['sounding', 'Klinkende akkoorden']],
      'Klinkend is handig voor bas en toetsen; de gitaargrepen verdwijnen dan van het blad.'],
    ['hNotation', 'H in plaats van B', YN, 'Alleen weergave: de tekst blijft zoals hij is.'],
    ['chordColor', 'Kleur', [['red', 'Rood'], ['blue', 'Blauw'], ['ink', 'Zwart']]],
    ['chordBold', 'Vet', YN],
  ]],
  ['Podium en app', [
    ['stageLayout', 'Podium', [['auto', 'Automatisch'], ['pages', 'Pagina’s'], ['scroll', 'Scrollen']], 'Automatisch: staand scherm scrolt, liggend bladert.'],
    ['stageScale', 'Letters op het podium', [[0.8, 'Klein'], [1, 'Normaal'], [1.25, 'Groot'], [1.5, 'Extra groot']]],
    ['theme', 'Thema', [['auto', 'Automatisch'], ['light', 'Licht'], ['dark', 'Donker']]],
  ]],
];

export function initBand() {
  initAccess(refreshMembers);
  initAccount();
  $('bSettings').addEventListener('input', e => {
    const r = (e.target as HTMLElement).closest<HTMLInputElement>('[data-range]');
    if (!r) return;
    r.nextElementSibling!.textContent = Math.round(+r.value * 100) + '%';
    setSetting(r.dataset.range as keyof typeof settings, +r.value as never);
  });
  $('bSettings').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-set]');
    if (!b) return;
    const k = b.dataset.set as keyof typeof settings, v = b.dataset.v!;
    const cur = settings[k];
    setSetting(k, (typeof cur === 'boolean' ? v === 'true' : typeof cur === 'number' ? +v : v) as never);
  });
  $('bBand').addEventListener('change', async e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'mergeOther') { $('mergeResult').replaceChildren(); $<HTMLInputElement>('mergeCode').value = '' }
    if (t.id !== 'bMe') return;
    const r = await api('PATCH', '/api/me', { name: t.value });
    if (r.ok) { app.me = r.j; emit('me'); toast('Naam opgeslagen.') } else toast('Naam opslaan lukte niet.');
  });
  $('bBand').addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const rm = t.closest<HTMLElement>('[data-rm]');
    if (rm) {
      const id = +rm.dataset.rm!;
      arm(rm, 'Echt verwijderen?', async () => {
        const r = await api('DELETE', '/api/members/' + id);
        if (r.ok) { members = members.filter(m => m.id !== id); draw(); toast('Uit de band gehaald; al die apparaten zijn uitgelogd.', 5000, 'nod') }
        else toast('Verwijderen lukte niet.');
      });
      return;
    }
    const a = t.closest<HTMLElement>('[data-b]')?.dataset.b;
    if (a === 'stats') { goStats(); return }
    if (a === 'profile') { openProfile(); return }
    if (a === 'offline') {
      if (!navigator.serviceWorker?.controller) { toast('Offline werken kan hier niet (alleen via https, na één keer herladen).', 6000); return }
      (t as HTMLButtonElement).disabled = true;
      const n = await warm(true);
      (t as HTMLButtonElement).disabled = false;
      toast(`${n} liedjes en je setlijsten staan klaar voor offline gebruik.`, 5000, 'nod');
      return;
    }
    if (t.id === 'makeProof') {
      const into = +$<HTMLSelectElement>('mergeOther').value;
      const r = await api('POST', '/api/account/merge-proof', { into });
      if (!r.ok || !t.isConnected) { toast('Overdrachtscode maken lukte niet.'); return }
      const result = $('mergeResult');
      result.innerHTML = `<p>Alleen voor account #${into}. Houd dit apparaat 5 minuten ingelogd. Deel de code met niemand.</p>
        <code>${esc(r.j.proof)}</code> <button class="sm">Kopiëren</button>`;
      const button = result.querySelector('button')!;
      button.onclick = async () => toast(await copy(r.j.proof) ? 'Code gekopieerd.' : 'Kopieer de code hierboven.');
      setTimeout(() => { if (button.isConnected) result.replaceChildren() }, 300000);
    }
    if (a === 'merge' && app.me) {
      const from = +$<HTMLSelectElement>('mergeOther').value, into = app.me.id;
      const proof = $<HTMLInputElement>('mergeCode').value.trim();
      if (!proof) { toast('Vul de overdrachtscode van het dubbele account in.'); return }
      arm(t.closest<HTMLElement>('[data-b]')!, `#${from} opheffen en #${into} houden?`, async () => {
        const r = await api('POST', `/api/members/${from}/merge`, { into, proof });
        if (!r.ok) { toast('Controleer beide accounts en de overdrachtscode.', 5000, 'shake'); return }
        toast('Samengevoegd.', 4000, 'nod');
        await showBand();
      });
      return;
    }
    if (a === 'out') {
      (t as HTMLButtonElement).disabled = true;
      await flushCollections();
      await api('POST', '/api/logout');
      clearOffline();
      app.me = null; emit('me'); draw();
      toast('Uitgelogd. De bandcollecties staan niet meer op dit apparaat; je eigen spullen wel.');
    }
  });
  on('settings', draw);
  on('profile', () => { if ($('vBand').classList.contains('active')) showBand() });
  on('me', () => { if ($('vBand').classList.contains('active')) showBand(); else draw() });
  draw();
}
