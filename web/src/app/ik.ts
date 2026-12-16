// Ik: everything personal, a rail item of its own (at the bottom, apart from
// the band's work; on a phone under Meer). One page with tabs and routes:
//   /ik                 Profiel        (profile.ts)
//   /ik/agenda          Agenda         (bands.ts: all your bands' plans)
//   /ik/wiebetaaldwat   Wie betaalde wat (wbw.ts: my balances with people across bands)
//   /ik/muzikantkaart   Muzikantkaart  (muzikant.ts: the opt-in card for other musicians)
//   /ik/privacy         Privacy        (privacy.ts: contact requests, blocks, findable)
//   /ik/account         Account        (account.ts: recovery, devices, merge, sign out)
//   /ik/instellingen    Instellingen   (here: display and music settings; notify.ts: Meldingen op dit apparaat)
// Your picture in the header is a short menu of quick things (whoMenu).
// Settings follow the account (prefs.ts); screen-dependent ones can be set
// "alleen op dit apparaat".

import { momentSwitchHtml, wireMomentSwitch, loadMomentSwitch } from './moments.ts';
import { openPedal } from './stagepack.ts';
import { openTuner } from './tuner.ts';
import { $, app, on, settings, setSetting, setDeviceOnly, device, toast, ctxMenu, menu, nav, load, store, fitTabs, type Settings, type CtxItem, SCREEN_KEYS } from './core.ts';
import { INSTRUMENTS } from '../music/instrument.ts';
import { icon } from './icons.ts';
import { showProfile, initProfile } from './profile.ts';
import { showAccount, initAccount, logout } from './account.ts';
import { syncStatus, onSync } from './prefs.ts';
import { warm, clearOffline, autoOn, setAuto, allSongsOn, allSongsOff, offlineSummary, onOfflineChange, refreshNext } from './offline.ts';
import { initInstall, installHtml } from './install.ts';
import { showAgenda } from './bands.ts';
import { openLogin } from './login.ts';
import { showPrivacy, initPrivacy } from './privacy.ts';
import { showCardEditor } from './muzikant.ts';
import { showWbw } from './wbw.ts';
import { reportProblem } from './datarights.ts';
import { notifyHtml, wireNotify } from './notify.ts';
import { hasNews } from './about.ts';
import { registerPlaces } from './places.ts';

export type IkTab = 'profiel' | 'instellingen' | 'account' | 'agenda' | 'privacy' | 'muzikantkaart' | 'wiebetaaldwat';
const PANES: Record<IkTab, string> = { profiel: 'ikProfile', instellingen: 'ikSettings', account: 'ikAccount', agenda: 'ikAgenda', privacy: 'ikPrivacy', muzikantkaart: 'ikCard', wiebetaaldwat: 'ikWbw' };
const TITLES: Record<IkTab, string> = { profiel: 'Mijn profiel', instellingen: 'Instellingen', account: 'Account', agenda: 'Mijn agenda', privacy: 'Privacy', muzikantkaart: 'Muzikantkaart', wiebetaaldwat: 'Wie betaalde wat' };
const SIGNED_OUT: IkTab[] = ['account', 'instellingen'];
let tab: IkTab = 'profiel';

export function showIk(t: IkTab) {
  tab = t;
  for (const [k, id] of Object.entries(PANES)) $(id).hidden = k !== t;
  // Signed out only Instellingen (this device) and Account (herstellen) work here.
  for (const a of document.querySelectorAll<HTMLAnchorElement>('#ikTabs a')) {
    const on = a.dataset.tab === t; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    a.hidden = !app.me && !SIGNED_OUT.includes(a.dataset.tab as IkTab);
  }
  fitTabs($('ikTabs'));
  document.title = TITLES[t] + ' · Akkoord';
  if (t === 'profiel') showProfile();
  if (t === 'instellingen') { drawSettings(); loadMomentSwitch(() => { if (active() && tab === 'instellingen') drawSettings() }) }
  if (t === 'account') showAccount();
  if (t === 'agenda') showAgenda($('ikAgenda'));
  if (t === 'privacy') showPrivacy($('ikPrivacy'));
  if (t === 'muzikantkaart') showCardEditor();
  if (t === 'wiebetaaldwat') showWbw($('ikWbw'));
}
const active = () => $('vIk').classList.contains('active');

// ---------- header: your picture opens a short menu of quick things ----------
// The rest of Ik is its rail item; Beheer is the header lock; Over Akkoord is
// at the bottom of the Ik page (and /over).
export function whoMenu(anchor: HTMLElement, at?: { x: number; y: number }) {
  const me = app.me, news = hasNews();
  const items: CtxItem[] = me ? [
    { label: `${me.name}${(me.bands?.length ?? 1) > 1 ? ` · ${me.bands!.length} bands` : ' · ' + me.workspace.name}` },
    { label: 'Account', icon: 'key', hint: 'Inloggen, apparaten en herstel', run: () => nav('/ik/account') },
    { label: 'Instellingen', icon: 'sliders', hint: 'Weergave, instrument, blad en podium', run: () => nav('/ik/instellingen') },
    { label: 'Probleem melden', icon: 'flag', hint: 'Naar de beheerder van deze server', run: () => reportProblem() },
    { label: 'Wat is nieuw', icon: 'star', hint: news ? 'Nieuw sinds je laatst keek' : 'Wat er veranderd is in Akkoord', dot: news, run: () => nav('/nieuw') },
    '-',
    { label: 'Uitloggen', icon: 'logout', run: () => { logout(); nav('/ik/account') } },
  ] : [
    { label: 'Niet aangemeld' },
    { label: 'Inloggen', icon: 'key', hint: 'Met een code van je andere apparaat', run: () => { nav('/liedjes'); openLogin() } },
    { label: 'Instellingen', icon: 'sliders', hint: 'Gelden op dit apparaat', run: () => nav('/ik/instellingen') },
    { label: 'Herstelcode gebruiken', icon: 'key', run: () => nav('/ik/account') },
    '-',
    { label: 'Over Akkoord', icon: 'info', hint: 'Versie, onze afspraken, wat is nieuw', run: () => nav('/over') },
    { label: 'Privacy en huisregels', icon: 'lock', hint: 'Wat deze server bewaart, en de afspraken', run: () => { location.href = '/privacy' } },
  ];
  if (at) ctxMenu(at.x, at.y, items); else menu(anchor, items, 'Ik', 'end');
}

// ---------- Instellingen ----------
type Field = [keyof Settings, string, [string | number | boolean, string][] | string, string?];
const YN: [boolean, string][] = [[true, 'Ja'], [false, 'Nee']];
const SETTINGS: [string, Field[]][] = [
  ['Grepen', [
    ['instrument', 'Instrument', INSTRUMENTS.map(x => [x.id, x.name] as [string, string]),
      'Per band: in elke band kies je je eigen instrument. Bibliotheek, bladen en podium tonen grepen voor dit instrument. Bas: grondtoon en grondtoon–kwint–octaaf in plaats van akkoorden.'],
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
    ['stageLight', 'Podiumlicht', [['normal', 'Normaal'], ['amber', 'Amber op zwart'], ['red', 'Rood op zwart']], 'Op een donker podium: het blad licht niet op. Ook met de knop Licht op het podium.'],
    ['theme', 'Thema', [['auto', 'Automatisch'], ['light', 'Licht'], ['dark', 'Donker']]],
  ]],
  ['Luisteren', [
    ['embeds', 'Spelers van YouTube/Spotify insluiten', YN,
      'Ja: een liedje met een YouTube- of Spotify-link speelt in Meespelen, en het blad volgt de speler. YouTube of Spotify krijgt dan alleen het nummer van de video of het nummer te zien (en dat het van Akkoord komt). Nee: links openen in een nieuw tabblad en je start de klok zelf.'],
  ]],
];

function syncLine() {
  const s = syncStatus();
  return s === 'local' ? `${icon('device')} Je bent niet aangemeld: deze instellingen gelden alleen op dit apparaat.`
    : s === 'pending' ? `${icon('upload')} Nog niet in je account bewaard. Gaat vanzelf zodra er verbinding is.`
    : `${icon('check')} Bewaard in je account: ook op je andere apparaten.`;
}

function rangeHtml(k: string, spec: string) {
  const [, min, max, step] = spec.split(':'), v = settings[k as keyof Settings] as number;
  return `<div class="row"><input type="range" data-range="${k}" min="${min}" max="${max}" step="${step}" value="${v}" aria-label="${k}"><output>${Math.round(v * 100)}%</output></div>`;
}

function drawSettings() {
  const root = $('ikSettings');
  if ((document.activeElement as HTMLInputElement | null)?.matches?.('#ikSettings [data-range]')) return; // don't break a drag
  const screen = new Set<string>(SCREEN_KEYS);
  root.innerHTML = `<h2>Instellingen</h2>${installHtml()}
    <p class="small">Hoe jij liedjes, grepen en het podium ziet: op al je apparaten hetzelfde. Wat van het scherm afhangt kun je per apparaat anders zetten met <i>alleen op dit apparaat</i>.</p>
    <p class="small ikSync" id="ikSync">${syncLine()}</p>` +
    SETTINGS.map(([title, fields]) => `<h3>${title}</h3>` + fields.map(([k, label, opts, hint]) => {
      const local = k in device;
      return `<div class="field${local ? ' local' : ''}" data-field="${k}"><span>${label}${local ? ` <b class="devtag">${icon('device')} dit apparaat</b>` : ''}</span>${typeof opts === 'string' ? rangeHtml(k, opts) : `<div class="seg">${opts.map(([v, l]) =>
        `<button class="${String(settings[k]) === String(v) ? 'on' : ''}" data-set="${k}" data-v="${v}">${l}</button>`).join('')}</div>`}${hint ? `<span class="small">${hint}</span>` : ''}${screen.has(k)
        ? `<label class="small devonly"><input type="checkbox" data-devonly="${k}"${local ? ' checked' : ''}> Alleen op dit apparaat</label>` : ''}</div>`;
    }).join('')).join('') +
    `${momentSwitchHtml()}<div id="ikNotify">${notifyHtml()}</div>
    <h3>Dit apparaat</h3>
    ${offlineHtml()}
    <div class="field"><span>Pedaal</span><p class="small">Welke toets je bluetooth-pedaal stuurt en wat die op het podium doet (volgende pagina of liedje).</p><div class="row"><button data-ik="pedal">${icon('key')} Pedaal testen en instellen</button><button data-ik="tuner">${icon('note')} Stemmen</button></div></div>
    <div class="field"><span>Paneelbreedtes</span><div class="row"><button data-ik="widths">Standaardbreedtes</button></div><span class="small">De breedte van lijsten en het zijpaneel geldt altijd alleen op dit apparaat. Sleep de rand om te wijzigen.</span></div>`;
}

/** Ik → Instellingen → Dit apparaat: offline by default, and all songs as the advanced choice. */
function offlineHtml() {
  const auto = autoOn(), all = allSongsOn();
  const seg = (on: boolean, yes: string, no: string, label: string) => `<div class="seg" role="group" aria-label="${label}"><button class="${on ? 'on' : ''}" data-ik="${yes}" aria-pressed="${on}">Aan</button><button class="${on ? '' : 'on'}" data-ik="${no}" aria-pressed="${!on}">Uit</button></div>`;
  return `<div class="field fullonly ikoff"><span>Wat er komt offline</span>
      ${seg(auto, 'autoOn', 'autoOff', 'Wat er komt offline houden')}
      <span class="small">De volgende 2 optredens en 2 repetities blijven op dit apparaat, ook zonder internet: setlijsten, liedjes met akkoorden en grepen, jouw eigen weergave, draaiboek en planner. Alleen tekst, alleen in deze browser; na het optreden gaat het weer weg, en uitloggen wist alles.</span>
      <p class="small ikoffst" id="ikOff" role="status">${offlineSummary()}</p></div>
    <div class="field fullonly ikoff"><span>Ook alle liedjes offline</span>
      ${seg(all, 'offline', 'offlineOff', 'Ook alle liedjes offline')}
      <span class="small">Alle liedjes en setlijsten van de band, bijvoorbeeld voor de studio. Opnames en backing tracks blijven online.</span>
      <div class="row"><button data-ik="clearOffline" data-tip="Wist de bandgegevens die op dit apparaat staan. Je eigen concepten blijven.">Offline kopieën wissen</button></div></div>`;
}

export function initIk() {
  registerPlaces(SETTINGS.flatMap(([section, fields]) => fields.map(([k, label, opts, hint]) => ({
    title: label, where: `Ik → Instellingen → ${section}`, href: '/ik/instellingen', at: `#ikSettings [data-field="${k}"]`,
    words: [Array.isArray(opts) ? opts.map(o => o[1]).join(' ') : '', hint ?? '', k].join(' '),
  }))));
  initProfile();
  initAccount();
  initPrivacy(() => active() && tab === 'privacy');
  const root = $('ikSettings');
  initInstall(root);
  wireNotify(root, () => { if (active() && tab === 'instellingen') drawSettings() });
  wireMomentSwitch(root, () => { if (active() && tab === 'instellingen') drawSettings() });
  root.addEventListener('input', e => {
    const r = (e.target as HTMLElement).closest<HTMLInputElement>('[data-range]');
    if (!r) return;
    r.nextElementSibling!.textContent = Math.round(+r.value * 100) + '%';
    setSetting(r.dataset.range as keyof Settings, +r.value as never);
  });
  root.addEventListener('change', e => {
    const c = (e.target as HTMLElement).closest<HTMLInputElement>('[data-devonly]');
    if (c) { setDeviceOnly(c.dataset.devonly as keyof Settings, c.checked); toast(c.checked ? 'Geldt nu alleen op dit apparaat.' : 'Volgt weer je account.', 3000) }
    if ((e.target as HTMLElement).matches('[data-range]')) (e.target as HTMLElement).blur();
  });
  root.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const b = t.closest<HTMLElement>('[data-set]');
    if (b) {
      const k = b.dataset.set as keyof Settings, v = b.dataset.v!;
      const cur = settings[k];
      setSetting(k, (typeof cur === 'boolean' ? v === 'true' : typeof cur === 'number' ? +v : v) as never);
      return;
    }
    const a = t.closest<HTMLButtonElement>('[data-ik]');
    if (a?.dataset.ik === 'pedal') openPedal();
    if (a?.dataset.ik === 'tuner') openTuner();
    if (a?.dataset.ik === 'clearOffline') {
      clearOffline(); drawSettings(); toast(autoOn() ? 'Offline kopieën gewist; je eigen concepten blijven. Wat er komt, wordt bij het volgende openen weer bewaard.' : 'Offline kopieën worden gewist. Je eigen concepten blijven bewaard.', 6000);
    }
    if (a?.dataset.ik === 'autoOn' || a?.dataset.ik === 'autoOff') {
      const v = a.dataset.ik === 'autoOn';
      if (v === autoOn()) return;
      setAuto(v); drawSettings();
      toast(v ? 'Wat er komt, wordt weer op dit apparaat bewaard.' : allSongsOn() ? 'Uit. Alle liedjes blijven bewaard zolang dat aan staat.' : 'Uit. De offline kopieën van deze band zijn van dit apparaat gewist.', 5000);
      return;
    }
    if (a?.dataset.ik === 'offlineOff') {
      if (!allSongsOn()) return;
      allSongsOff(); drawSettings();
      toast(autoOn() ? 'Alleen wat er komt blijft op dit apparaat.' : 'De offline kopieën van deze band zijn van dit apparaat gewist.', 5000);
      return;
    }
    if (a?.dataset.ik === 'offline') {
      if (!navigator.serviceWorker?.controller) { toast('Offline werken kan hier niet (alleen via https, na één keer herladen).', 6000); return }
      if (!app.me) { toast('Offline bewaren is voor de liedjes van je band. Meld je eerst aan.', 5000); return }
      a.disabled = true;
      const n = await warm(true).catch(() => -1);
      a.disabled = false;
      if (n < 0) { toast("Niet alles kon worden bewaard. Controleer je verbinding en opslag.", 6000, "shake"); return }
      toast(`${n} liedjes en je setlijsten staan klaar voor offline gebruik.`, 5000, 'nod');
      drawSettings(); void refreshNext();
    }
    if (a?.dataset.ik === 'widths') {
      const w = load<Record<string, number>>('akkoord.widths', {});
      for (const k of Object.keys(w)) document.documentElement.style.removeProperty(k);
      store('akkoord.widths', {});
      dispatchEvent(new Event('resize'));
      toast('Standaardbreedtes terug.', 3000);
    }
  });
  on('settings', () => { if (active() && tab === 'instellingen') drawSettings() });
  onOfflineChange(() => { const el = document.getElementById('ikOff'); if (el) el.innerHTML = offlineSummary() });
  onSync(() => { const s = document.getElementById('ikSync'); if (s) s.innerHTML = syncLine() });
  on('me', () => { if (active()) showIk(tab) });
  on('profile', () => { if (active() && tab === 'profiel') showProfile() });
}
