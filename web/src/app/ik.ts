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
import { crewInbox } from './crew.ts';
import { openPedal } from './stagepack.ts';
import { openTuner } from './tuner.ts';
import { $, app, on, settings, setSetting, setDeviceOnly, device, toast, ctxMenu, menu, nav, load, store, fitTabs, type Settings, type CtxItem, SCREEN_KEYS } from './core.ts';
import { INSTRUMENTS } from '../music/instrument.ts';
import { icon } from './icons.ts';
import { showProfile, initProfile } from './profile.ts';
import { showAccount, initAccount, logout } from './account.ts';
import { syncStatus, onSync } from './prefs.ts';
import { clearOffline, autoOn, setAuto, offlineSummary, onOfflineChange, refreshNext } from './offline.ts';
import { initInstall, installHtml, safariAdvice } from './install.ts';
import { showAgenda } from './bands.ts';
import { openLogin } from './login.ts';
import { showPrivacy, initPrivacy } from './privacy.ts';
import { showCardEditor } from './muzikant.ts';
import { showWbw } from './wbw.ts';
import { reportProblem } from './datarights.ts';
import { showReminderSettings } from './reminders.ts';
import { languageHtml, wireLanguage } from './language.ts';
import { t } from './i18n.ts';
import { drawMailSettings } from './mail.ts';
import { refreshTalk } from './overleg.ts';
import { notifyHtml, wireNotify } from './notify.ts';
import { hasNews } from './about.ts';
import { registerPlaces } from './places.ts';
import { spotifyHtml, loadSpotify, wireSpotify, spotifyReturn } from './spotify.ts';

export type IkTab = 'profiel' | 'instellingen' | 'account' | 'agenda' | 'privacy' | 'muzikantkaart' | 'wiebetaaldwat';
const PANES: Record<IkTab, string> = { profiel: 'ikProfile', instellingen: 'ikSettings', account: 'ikAccount', agenda: 'ikAgenda', privacy: 'ikPrivacy', muzikantkaart: 'ikCard', wiebetaaldwat: 'ikWbw' };
const TITLES: Record<IkTab, string> = { profiel: 'Mijn profiel', instellingen: 'Instellingen', account: 'Account', agenda: 'Mijn agenda', privacy: 'Privacy', muzikantkaart: 'Muzikantkaart', wiebetaaldwat: 'Wie betaalde wat' };
const SIGNED_OUT: IkTab[] = ['account', 'instellingen'];
let tab: IkTab = 'profiel';

export function showIk(t: IkTab) {
  // In no band (tier geen): only the account and this device's settings.
  const none = app.me?.tier === 'geen';
  if (none && !SIGNED_OUT.includes(t)) { history.replaceState(null, '', '/ik/account'); t = 'account' }
  tab = t;
  for (const [k, id] of Object.entries(PANES)) $(id).hidden = k !== t;
  // Signed out only Instellingen (this device) and Account (herstellen) work here.
  for (const a of document.querySelectorAll<HTMLAnchorElement>('#ikTabs a')) {
    const on = a.dataset.tab === t; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    a.hidden = (!app.me || none) && !SIGNED_OUT.includes(a.dataset.tab as IkTab);
  }
  fitTabs($('ikTabs'));
  document.title = TITLES[t] + ' · Akkoord';
  $('ikCrew').hidden = !app.me || none || !['profiel', 'agenda'].includes(t);
  if (t === 'profiel') { showProfile(); if (app.me) crewInbox() }
  if (t === 'instellingen') {
    spotifyReturn();
    drawSettings(); loadMomentSwitch(() => { if (active() && tab === 'instellingen') drawSettings() });
    void loadSpotify(() => { if (active() && tab === 'instellingen') drawSettings() });
  }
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
    { label: `${me.name}${(me.bands?.length ?? 1) > 1 ? ` · ${me.bands!.length} bands` : me.workspace.name ? ' · ' + me.workspace.name : ''}` },
    { label: t('menu.account'), icon: 'key', hint: t('menu.accountHint'), run: () => nav('/ik/account') },
    { label: t('menu.settings'), icon: 'sliders', hint: t('menu.settingsHint'), run: () => nav('/ik/instellingen') },
    { label: t('menu.problem'), icon: 'flag', hint: t('menu.problemHint'), run: () => reportProblem() },
    { label: t('menu.news'), icon: 'star', hint: t(news ? 'menu.newsHintNew' : 'menu.newsHint'), dot: news, run: () => nav('/nieuw') },
    '-',
    { label: t('account.signOut'), icon: 'logout', run: () => { logout(); nav('/ik/account') } },
  ] : [
    { label: t('menu.signedOut') },
    { label: t('login.title'), icon: 'key', hint: t('menu.signInHint'), run: () => { nav('/liedjes'); openLogin() } },
    { label: t('menu.settings'), icon: 'sliders', hint: t('menu.settingsHintDevice'), run: () => nav('/ik/instellingen') },
    { label: t('login.restore'), icon: 'key', run: () => nav('/ik/account') },
    '-',
    { label: t('landing.footAbout'), icon: 'info', hint: t('menu.aboutHint'), run: () => nav('/over') },
    { label: t('menu.privacy'), icon: 'lock', hint: t('menu.privacyHint'), run: () => { location.href = '/privacy' } },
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
      'Ja: een liedje met een YouTube- of Spotify-link speelt in Meespelen, en het blad volgt de speler. YouTube of Spotify krijgt dan alleen het nummer van de video of het nummer te zien (en dat het van Akkoord komt). Spotify speelt hele nummers alleen in een browser op de computer waarin je bent aangemeld bij Spotify Premium; anders, en op telefoon en tablet, speelt het een fragment van 30 seconden. Open dan de link in Spotify. Bij Nee openen links in een nieuw tabblad en start je de klok zelf.'],
    ['ytHost', 'YouTube-speler laden via', [['nocookie', 'youtube-nocookie.com'], ['youtube', 'youtube.com']],
      'youtube-nocookie.com is privacyvriendelijker, maar herkent je YouTube-account niet: met YouTube Premium zie je daar toch reclame. youtube.com gebruikt je aanmelding bij YouTube in deze browser, zodat Premium werkt. In beide gevallen krijgt YouTube alleen het nummer van de video (en dat het van Akkoord komt).'],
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
    <p class="small ikSync" id="ikSync">${syncLine()}</p>${languageHtml()}` +
    SETTINGS.map(([title, fields]) => `<h3>${title}</h3>` + fields.map(([k, label, opts, hint]) => {
      const local = k in device;
      return `<div class="field${local ? ' local' : ''}" data-field="${k}"><span>${label}${local ? ` <b class="devtag">${icon('device')} dit apparaat</b>` : ''}</span>${typeof opts === 'string' ? rangeHtml(k, opts) : `<div class="seg">${opts.map(([v, l]) =>
        `<button class="${String(settings[k]) === String(v) ? 'on' : ''}" data-set="${k}" data-v="${v}">${l}</button>`).join('')}</div>`}${hint ? `<span class="small">${hint}</span>` : ''}${screen.has(k)
        ? `<label class="small devonly"><input type="checkbox" data-devonly="${k}"${local ? ' checked' : ''}> Alleen op dit apparaat</label>` : ''}</div>`;
    }).join('')).join('') +
    `${spotifyHtml()}${momentSwitchHtml()}<div id="ikReminders"></div><div id="ikNotify">${notifyHtml()}</div><div id="ikMail"></div>
    <h3>Dit apparaat</h3>
    ${offlineHtml()}
    <div class="field"><span>Pedaal</span><p class="small">Welke toets je bluetooth-pedaal stuurt en wat die op het podium doet (volgende pagina of liedje).</p><div class="row"><button data-ik="pedal">${icon('key')} Pedaal testen en instellen</button><button data-ik="tuner">${icon('note')} Stemmen</button></div></div>
    <div class="field"><span>Paneelbreedtes</span><div class="row"><button data-ik="widths">Standaardbreedtes</button></div><span class="small">De breedte van lijsten en het zijpaneel geldt altijd alleen op dit apparaat. Sleep de rand om te wijzigen.</span></div>`;
  void showReminderSettings(root, refreshTalk);
  void drawMailSettings();
}

/** Ik → Instellingen → Dit apparaat: one switch for all full memberships. */
function offlineHtml() {
  const auto = autoOn();
  const seg = (on: boolean, yes: string, no: string, label: string) => `<div class="seg" role="group" aria-label="${label}"><button class="${on ? 'on' : ''}" data-ik="${yes}" aria-pressed="${on}">Aan</button><button class="${on ? '' : 'on'}" data-ik="${no}" aria-pressed="${!on}">Uit</button></div>`;
  return `<div class="field fullonly ikoff"><span>Wat er komt offline</span>
      ${seg(auto, 'autoOn', 'autoOff', 'Wat er komt offline houden')}
      <span class="small">Van alle bands waar je lid of invaller bent, bewaren we liedjes, versies, grepen, aantekeningen, setlijsten en de planner op dit apparaat. Opnames, foto's en gesprekken blijven online. Uitloggen wist de kopieën.</span>
      <p class="small ikoffst" id="ikOff" role="status">${offlineSummary()}</p>
      ${auto ? safariAdvice() : ''}
      <div class="row">${auto ? '<button data-ik="offline">Nu bijwerken</button>' : ''}<button data-ik="clearOffline" data-tip="Wist alle offline bandgegevens op dit apparaat. Je eigen concepten blijven.">Offline kopieën wissen</button></div></div>`;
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
  wireLanguage(root);
  wireNotify(root, () => { if (active() && tab === 'instellingen') drawSettings() });
  wireMomentSwitch(root, () => { if (active() && tab === 'instellingen') drawSettings() });
  wireSpotify(root, () => { if (active() && tab === 'instellingen') drawSettings() });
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
      clearOffline(undefined, true); drawSettings(); toast(autoOn() ? 'Offline kopieën gewist; je eigen concepten blijven. Bij het volgende openen bewaren we de liedjes opnieuw.' : 'Offline kopieën worden gewist. Je eigen concepten blijven bewaard.', 6000);
    }
    if (a?.dataset.ik === 'autoOn' || a?.dataset.ik === 'autoOff') {
      const v = a.dataset.ik === 'autoOn';
      if (v === autoOn()) return;
      setAuto(v); drawSettings();
      toast(v ? 'We bewaren de liedjes van je bands op dit apparaat.' : 'Uit. De offline kopieën van al je bands zijn gewist.', 5000);
      return;
    }
    if (a?.dataset.ik === 'offline') {
      if (!navigator.serviceWorker?.controller) { toast('Offline werken kan hier niet (alleen via https, na één keer herladen).', 6000); return }
      a.disabled = true;
      await refreshNext();
      a.disabled = false;
      if (autoOn() && offlineSummary().includes('Klaar voor offline')) toast('De liedjes van deze band staan klaar voor offline gebruik.', 5000, 'nod');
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
  // The profile redraws the changed controls itself. A second fetch here could replace a focused role picker.
}
