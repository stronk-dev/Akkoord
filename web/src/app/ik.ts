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
const TITLES: Record<IkTab, () => string> = { profiel: () => t('ik.myProfile'), instellingen: () => t('menu.settings'), account: () => t('menu.account'), agenda: () => t('agenda.mine'), privacy: () => t('ik.tabPrivacy'), muzikantkaart: () => t('ik.tabCard'), wiebetaaldwat: () => t('ik.tabWbw') };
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
  document.title = TITLES[t]() + ' · Akkoord';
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
  if (at) ctxMenu(at.x, at.y, items); else menu(anchor, items, t('rail.ik'), 'end');
}

// ---------- Instellingen ----------
type Field = [keyof Settings, string, [string | number | boolean, string][] | string, string?];
/** The settings list in the interface language (a function: the catalogue loads after the modules). */
function settingsList(): [string, Field[]][] {
  const YN: [boolean, string][] = [[true, t('common.yes')], [false, t('common.no')]];
  const auto = t('set.auto'), normal = t('set.normal'), large = t('set.large'), xl = t('set.xl');
  return [
    [t('rail.grepen'), [
      ['instrument', t('set.instrument'), INSTRUMENTS.map(x => [x.id, x.name] as [string, string]), t('set.instrumentHint')],
      ['lefty', t('set.hand'), [[false, t('set.rightHanded')], [true, t('set.leftHanded')]]],
      ['lab', t('set.dots'), [['g', t('set.dotsFingers')], ['i', t('set.dotsIntervals')], ['n', t('set.dotsNotes')], ['-', t('set.dotsNone')]]],
      ['diaSize', t('set.diaSize'), 'range:0.5:3:0.05', t('set.diaSizeHint')],
    ]],
    [t('songs.sheetLabel'), [
      ['grips', t('set.grips'), [['top', t('set.gripsTop')], ['sections', t('set.gripsSections')], ['off', t('common.off')]], t('set.gripsHint')],
      ['textSize', t('set.textSize'), [['compact', t('set.compact')], ['normal', normal], ['large', large], ['xl', xl]], t('set.textSizeHint')],
      ['maxPages', t('set.maxPages'), [[1, '1'], [2, '2'], [3, '3'], [4, '4']]],
      ['columns', t('set.columns'), [['auto', auto], ['1', '1'], ['2', '2']]],
      ['hideTabs', t('set.hideTabs'), YN],
      ['paper', t('set.paper'), [['a4', 'A4'], ['letter', 'Letter']]],
      ['margin', t('set.margin'), [['narrow', t('set.narrow')], ['normal', normal], ['wide', t('set.wide')]]],
    ]],
    [t('set.chords'), [
      ['accidentals', t('set.accidentals'), [['auto', t('set.asWritten')], ['sharp', t('set.alwaysSharp')], ['flat', t('set.alwaysFlat')]]],
      ['capoView', t('set.capo'), [['shapes', t('set.capoShapes')], ['sounding', t('set.capoSounding')]], t('set.capoHint')],
      ['hNotation', t('set.hNotation'), YN, t('set.hNotationHint')],
      ['chordColor', t('set.color'), [['red', t('set.red')], ['blue', t('set.blue')], ['ink', t('set.black')]]],
      ['chordBold', t('set.bold'), YN],
    ]],
    [t('set.stageApp'), [
      ['stageLayout', t('songs.stage'), [['auto', auto], ['pages', t('set.pages')], ['scroll', t('set.scroll')]], t('set.stageLayoutHint')],
      ['stageScale', t('set.stageScale'), [[0.8, t('set.small')], [1, normal], [1.25, large], [1.5, xl]]],
      ['stageLight', t('set.stageLight'), [['normal', normal], ['amber', t('set.amber')], ['red', t('set.redOnBlack')]], t('set.stageLightHint')],
      ['theme', t('set.theme'), [['auto', auto], ['light', t('set.light')], ['dark', t('set.dark')]]],
    ]],
    [t('set.listen'), [
      ['embeds', t('set.embeds'), YN, t('set.embedsHint')],
      ['ytHost', t('set.ytHost'), [['nocookie', 'youtube-nocookie.com'], ['youtube', 'youtube.com']], t('set.ytHostHint')],
    ]],
  ];
}

function syncLine() {
  const s = syncStatus();
  return s === 'local' ? `${icon('device')} ${t('set.syncLocal')}`
    : s === 'pending' ? `${icon('upload')} ${t('set.syncPending')}`
    : `${icon('check')} ${t('set.syncSaved')}`;
}

function rangeHtml(k: string, spec: string) {
  const [, min, max, step] = spec.split(':'), v = settings[k as keyof Settings] as number;
  return `<div class="row"><input type="range" data-range="${k}" min="${min}" max="${max}" step="${step}" value="${v}" aria-label="${k}"><output>${Math.round(v * 100)}%</output></div>`;
}

function drawSettings() {
  const root = $('ikSettings');
  if ((document.activeElement as HTMLInputElement | null)?.matches?.('#ikSettings [data-range]')) return; // don't break a drag
  const screen = new Set<string>(SCREEN_KEYS);
  root.innerHTML = `<h2>${t('menu.settings')}</h2>${installHtml()}
    <p class="small">${t('set.intro')}</p>
    <p class="small ikSync" id="ikSync">${syncLine()}</p>${languageHtml()}` +
    settingsList().map(([title, fields]) => `<h3>${title}</h3>` + fields.map(([k, label, opts, hint]) => {
      const local = k in device;
      return `<div class="field${local ? ' local' : ''}" data-field="${k}"><span>${label}${local ? ` <b class="devtag">${icon('device')} ${t('set.deviceTag')}</b>` : ''}</span>${typeof opts === 'string' ? rangeHtml(k, opts) : `<div class="seg">${opts.map(([v, l]) =>
        `<button class="${String(settings[k]) === String(v) ? 'on' : ''}" data-set="${k}" data-v="${v}">${l}</button>`).join('')}</div>`}${hint ? `<span class="small">${hint}</span>` : ''}${screen.has(k)
        ? `<label class="small devonly"><input type="checkbox" data-devonly="${k}"${local ? ' checked' : ''}> ${t('set.deviceOnly')}</label>` : ''}</div>`;
    }).join('')).join('') +
    `${spotifyHtml()}${momentSwitchHtml()}<div id="ikReminders"></div><div id="ikNotify">${notifyHtml()}</div><div id="ikMail"></div>
    <h3>${t('set.device')}</h3>
    ${offlineHtml()}
    <div class="field"><span>${t('set.pedal')}</span><p class="small">${t('set.pedalHint')}</p><div class="row"><button data-ik="pedal">${icon('key')} ${t('set.pedalTest')}</button><button data-ik="tuner">${icon('note')} ${t('set.tune')}</button></div></div>
    <div class="field"><span>${t('set.widths')}</span><div class="row"><button data-ik="widths">${t('set.widthsReset')}</button></div><span class="small">${t('set.widthsHint')}</span></div>`;
  void showReminderSettings(root, refreshTalk);
  void drawMailSettings();
}

/** Ik → Instellingen → Dit apparaat: one switch for all full memberships. */
function offlineHtml() {
  const auto = autoOn();
  const seg = (on: boolean, yes: string, no: string, label: string) => `<div class="seg" role="group" aria-label="${label}"><button class="${on ? 'on' : ''}" data-ik="${yes}" aria-pressed="${on}">${t('common.on')}</button><button class="${on ? '' : 'on'}" data-ik="${no}" aria-pressed="${!on}">${t('common.off')}</button></div>`;
  return `<div class="field fullonly ikoff"><span>${t('set.offline')}</span>
      ${seg(auto, 'autoOn', 'autoOff', t('set.offlineLabel'))}
      <span class="small">${t('set.offlineHint')}</span>
      <p class="small ikoffst" id="ikOff" role="status">${offlineSummary()}</p>
      ${auto ? safariAdvice() : ''}
      <div class="row">${auto ? `<button data-ik="offline">${t('set.offlineNow')}</button>` : ''}<button data-ik="clearOffline" data-tip="${t('set.offlineClearTip')}">${t('set.offlineClear')}</button></div></div>`;
}

export function initIk() {
  // Ik → Instellingen → <section> in the search, in the language on screen.
  registerPlaces(() => settingsList().flatMap(([section, fields]) => fields.map(([k, label, opts, hint]) => ({
    title: label, where: [t('rail.ik'), t('menu.settings'), section].join(' → '), href: '/ik/instellingen', at: `#ikSettings [data-field="${k}"]`,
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
    if (c) { setDeviceOnly(c.dataset.devonly as keyof Settings, c.checked); toast(t(c.checked ? 'set.nowDeviceOnly' : 'set.followsAccount'), 3000) }
    if ((e.target as HTMLElement).matches('[data-range]')) (e.target as HTMLElement).blur();
  });
  root.addEventListener('click', async e => {
    const el = e.target as HTMLElement;
    const b = el.closest<HTMLElement>('[data-set]');
    if (b) {
      const k = b.dataset.set as keyof Settings, v = b.dataset.v!;
      const cur = settings[k];
      setSetting(k, (typeof cur === 'boolean' ? v === 'true' : typeof cur === 'number' ? +v : v) as never);
      return;
    }
    const a = el.closest<HTMLButtonElement>('[data-ik]');
    if (a?.dataset.ik === 'pedal') openPedal();
    if (a?.dataset.ik === 'tuner') openTuner();
    if (a?.dataset.ik === 'clearOffline') {
      clearOffline(undefined, true); drawSettings(); toast(t(autoOn() ? 'set.offlineClearedAuto' : 'set.offlineCleared'), 6000);
    }
    if (a?.dataset.ik === 'autoOn' || a?.dataset.ik === 'autoOff') {
      const v = a.dataset.ik === 'autoOn';
      if (v === autoOn()) return;
      setAuto(v); drawSettings();
      toast(t(v ? 'set.offlineOn' : 'set.offlineOff'), 5000);
      return;
    }
    if (a?.dataset.ik === 'offline') {
      if (!navigator.serviceWorker?.controller) { toast(t('set.offlineUnavailable'), 6000); return }
      a.disabled = true;
      await refreshNext();
      a.disabled = false;
      if (autoOn() && offlineSummary().includes('Klaar voor offline')) toast(t('set.offlineReady'), 5000, 'nod');
    }
    if (a?.dataset.ik === 'widths') {
      const w = load<Record<string, number>>('akkoord.widths', {});
      for (const k of Object.keys(w)) document.documentElement.style.removeProperty(k);
      store('akkoord.widths', {});
      dispatchEvent(new Event('resize'));
      toast(t('set.widthsBack'), 3000);
    }
  });
  on('settings', () => { if (active() && tab === 'instellingen') drawSettings() });
  onOfflineChange(() => { const el = document.getElementById('ikOff'); if (el) el.innerHTML = offlineSummary() });
  onSync(() => { const s = document.getElementById('ikSync'); if (s) s.innerHTML = syncLine() });
  on('me', () => { if (active()) showIk(tab) });
  // The profile redraws the changed controls itself. A second fetch here could replace a focused role picker.
}
