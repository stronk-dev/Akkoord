import { locale, localizeLabel, t as uiText, tn } from './i18n.ts';
// Ik: everything personal, a rail item of its own (at the bottom, apart from
// the band's work; on a phone under Meer). One page with tabs and routes:
//   /ik                 Overzicht      (ikoverzicht.ts: you as a person, no task list)
//   /ik/agenda          Agenda         (bands.ts: all your bands' plans)
//   /ik/wiebetaaldwat   Wie betaalde wat (wbw.ts: my balances with people across bands)
//   /ik/muzikantkaart   Muzikantkaart  (muzikant.ts: the opt-in card for other musicians)
//   /ik/opnames         Mijn opnames (ikopnames.ts: yours, of no band;
//                       reached from Overzicht, also in no band at all)
//   /ik/invalwerk       Invalwerk (invalwerk.ts: your jobs as an invaller, fee and
//                       paid, yours alone; reached from Overzicht and Wie betaalde wat)
//   /ik/aantekeningen   Mijn notities (iknotes.ts, E93: own notes a former
//                       membership handed over; from Overzicht and Afscheid)
//   /ik/instellingen    Instellingen   (here; UX §4ad, P0-30, S97 §4): four tabs by
//                       where a setting acts (Overal, Per band, Dit apparaat,
//                       Account; #overal, #band, #apparaat, #veilig); every row
//                       says where it applies with a tag (M58), each a few
//                       groups with a jump list beside them from a laptop up, one
//                       filter over all, one row pattern (settingsui.ts).
//                       A group's own address (#meldingen) opens its tab; the old
//                       tab addresses (#muzikant, #ingrijpend) still land.
//   /ik/profiel, /ik/privacy, /ik/account  open Instellingen at that group
//                       (Jij in {band}, Privacy, Account); /ik#prRoles and
//                       /ik#prBrings, the old profile anchors, go to /ik/profiel.
// Your picture in the header is the menu of Ik: every Ik tab (Mijn opnames,
// Invalwerk and Mijn notities once you have any), Beheer and Bemiddeling
// for who holds that role, the four settings tabs under Instellingen, and a few
// quick things (whoItems).
// Settings follow the account (prefs.ts); screen-dependent ones can be set
// "alleen op dit apparaat" in their own row, the one way to do so (M58); typing
// "dit apparaat" in the filter shows every row that applies only here.
// On a phone (up to 700 px, U92, widths.ts) the tabs give way to a section list under
// Overzicht's Kop, and a section opens with "‹ Ik".

import { sectionHome } from './sectionlinks.ts';
import { momentSwitchHtml, wireMomentSwitch, loadMomentSwitch } from './moments.ts';
import { helpSwitchHtml, wireHelpSwitch, loadHelpSwitch } from './help.ts';
import { openPedal } from './stagepack.ts';
import { $, app, api, on, esc, band, here, tier, bar3, settings, setSetting, setDeviceOnly, device, toast, nav, load, store, fitTabs, ownInstrumentNow, may, type Settings, type CtxItem, type MyBand, SCREEN_KEYS, DEFAULTS } from './core.ts';
import { padMenuItem } from './kladblok.ts';
import { INSTS, byId } from '../music/instruments.ts';
import { instSelect, instName, instStyle } from './instpick.ts';
import { icon } from './icons.ts';
import { showProfile, initProfile, unfoldProfile } from './profile.ts';
import { showOverview, ikSums, type Overzicht } from './ikoverzicht.ts';
import { accountTuning, TUNER_CSS } from './accounttuner.ts';
import { installStaffCss } from './staff.ts';
import { secListHtml, setSums, secPhone, type SecRow } from './seclist.ts';
import { type Commitment } from './destinations.ts';
import { showAccount, refreshAccount, initAccount, logout, accountRowsHtml, devicesRowsHtml } from './account.ts';
import { syncStatus, onSync } from './prefs.ts';
import { clearOffline, autoOn, setAuto, offlineReady, offlineSummary, onOfflineChange, refreshNext } from './offline.ts';
import { initInstall, installHtml, safariAdvice } from './install.ts';
import { showAgenda, leaveCurrent, switchTo } from './bands.ts';
import { startDeparture } from './lineup.ts';
import { openLogin } from './login.ts';
import { showPrivacy, initPrivacy } from './privacy.ts';
import { showCardEditor } from './muzikant.ts';
import { invitePane, showInvites } from './uitnodigen.ts';
import { showWbw } from './wbw.ts';
import { showOwnRecordings } from './ikopnames.ts';
import { showDeps } from './invalwerk.ts';
import { showKeptNotes } from './iknotes.ts';
import { reportProblem, dataRowsHtml, deleteRowHtml, dataRightsClick } from './datarights.ts';
import { remindersRow, loadReminders, wireReminders } from './reminders.ts';
import { talkMuteRow, loadTalkMute, wireTalkMute } from './talkmute.ts';
import { languageHtml, wireLanguage } from './language.ts';
import { t } from './i18n.ts';
import { drawMailSettings } from './mail.ts';
import { drawWeekly } from './weekly.ts';
import { refreshTalk } from './overleg.ts';
import { notifyHtml, notifySummary, wireNotify, notifyGridHtml, gridSummary } from './notify.ts';
import { hasNews } from './about.ts';
import { registerPlaces, type Place } from './places.ts';
import { spotifyHtml, loadSpotify, wireSpotify, spotifyReturn, spotifyLinked } from './spotify.ts';
import { pairRow, row, sub, group, jumpList, filterRows, toggleRow, reveal, settingsCss, tabStrip, showSetTab, watchScopes, scopeOf, isScopeTerm, type Group, type SetTab, type Scope } from './settingsui.ts';
import { openSearch } from './search.ts';
import { PHONE } from './widths.ts';
import { OWN, ownDoors, sectionAllowed, ikSections, type Own } from './iksections.ts';

export type IkTab = 'overzicht' | 'profiel' | 'instellingen' | 'account' | 'agenda' | 'privacy' | 'muzikantkaart' | 'uitnodigen' | 'wiebetaaldwat' | 'opnames' | 'invalwerk' | 'aantekeningen';
type Pane = Exclude<IkTab, 'account' | 'privacy' | 'profiel'>;
const PANES: Record<Pane, string> = { overzicht: 'ikOverview', instellingen: 'ikSettings', agenda: 'ikAgenda', muzikantkaart: 'ikCard', uitnodigen: 'ikInvite', wiebetaaldwat: 'ikWbw', opnames: 'ikOpnames', invalwerk: 'ikDeps', aantekeningen: 'ikNotes' };
const TITLES: Record<IkTab, () => string> = { overzicht: () => t('rail.ik'), profiel: () => t('set.gJij', { band: app.me?.workspace.name ?? '' }), instellingen: () => t('menu.settings'), account: () => t('menu.account'), agenda: () => t('agenda.mine'), privacy: () => t('ik.tabPrivacy'), muzikantkaart: () => t('ik.tabCard'), uitnodigen: () => t('ik.tabInvite'), wiebetaaldwat: () => t('ik.tabMoney'), opnames: () => t('ov.own'), invalwerk: () => t('dep.title'), aantekeningen: () => t('keptNotes.title') };
let tab: Pane = 'overzicht';
/** The Ik tabs as the avatar menu names them (the same words and icons as #ikTabs). */
const TAB_LABEL: Partial<Record<Pane, () => string>> = { agenda: () => t('agenda.mine'), wiebetaaldwat: () => t('ik.tabMoney'), muzikantkaart: () => t('ik.tabCard'), uitnodigen: () => t('ik.tabInvite'), opnames: () => t('ov.own'), invalwerk: () => t('dep.title'), aantekeningen: () => t('keptNotes.title') };
const TAB_ICON: Partial<Record<Pane, string>> = { agenda: 'calendar', wiebetaaldwat: 'euro', muzikantkaart: 'note', uitnodigen: 'users', opnames: 'mic', invalwerk: 'card', aantekeningen: 'pencil' };
/** The own jobs (W27, S97 §1 row 11; iksections.ts): Mijn opnames, Invalwerk and Mijn notities are
 *  sections, on the phone and the laptop alike (M69), once the overview names them (overzicht.go: own, deps, notes_kept, notes_here). */
let doors: { who: number; have: Set<Own>; at: number } | null = null;
/** The doors this device saw last (at 0: not asked yet on this page), so the first paint already has the
 *  tabs the answer will bring and the bar does not reflow or wrap under the reader when it arrives. */
const DOORS_KEY = 'akkoord.ikDoors';
function remembered() {
  const me = app.me;
  if (doors || !me) return;
  try {
    const [who, list] = (localStorage.getItem(DOORS_KEY) ?? '').split(':');
    if (Number(who) === me.id) doors = { who: me.id, have: new Set((list ?? '').split(',').filter((x): x is Own => (OWN as string[]).includes(x))), at: 0 };
  } catch { /* storage blocked: the answer draws the tabs */ }
}
/** The own jobs this page knows of (the overview's answer, or what this device saw last). */
const haveOwn = (): Set<Own> => { remembered(); return doors && doors.who === app.me?.id ? doors.have : new Set() };
const who = () => ({ signedIn: !!app.me, tier: app.me?.tier, home: !!app.me?.home });
/** Ik's sections for this person (iksections.ts, M69): the phone list, the desk tabs and the avatar menu. */
const sections = () => ikSections(who(), haveOwn());
/** Remember which own jobs the overview listed (from showOverview, or a quiet fetch for the avatar menu). */
function noteDoors(o: Overzicht) {
  const me = app.me;
  if (!me) return;
  const have = ownDoors(o); // Mijn opnames empty too: the entry for a first upload on both widths (M69)
  remembered();
  const same = doors?.who === me.id && [...have].join() === [...doors.have].join();
  doors = { who: me.id, have, at: Date.now() };
  try { localStorage.setItem(DOORS_KEY, me.id + ':' + [...have].join(',')) } catch { /* the next page asks again */ }
  if (!same && active()) drawIkTabs();
  else if (active()) $('ikTabs').dataset.doors = '1';
}
async function loadDoors() {
  const me = app.me;
  if (!me || (doors?.who === me.id && Date.now() - doors.at < 60_000)) return;
  const r = await api<Overzicht>('GET', '/api/me/overzicht', undefined, true);
  if (r.ok && app.me?.id === me.id) noteDoors(r.j);
}
/** The Instellingen groups with a URL of their own. */
const GROUP_URL: Partial<Record<IkTab, GroupId>> = { profiel: 'jij', account: 'account', privacy: 'privacy' };

export function showIk(want: IkTab) {
  // The former card publisher addressed an upload, never a release or a retained band recording.
  const legacy = want === 'muzikantkaart' && /^#mkChannel(?:-(\d+))?$/.exec(location.hash);
  if (legacy && app.me) {
    want = 'opnames';
    history.replaceState(history.state, '', '/ik/opnames' + (legacy[1] ? '#upload-' + legacy[1] : '#releases'));
  }
  // The old profile anchors (/ik#prRoles, /ik#prBrings) are rows of Jij in {band} now.
  if (want === 'overzicht' && /^#pr[A-Z]/.test(location.hash)) { history.replaceState(history.state, '', '/ik/profiel' + location.hash); want = 'profiel' }
  // Signed out: only Instellingen (this device, the account). In no band
  // (tier geen): Overzicht and Instellingen, and the Muzikantkaart when ever
  // let in (the home, UX §4q3); the ways back in are on the start page.
  // /ik/profiel, /ik/account and /ik/privacy are groups of Instellingen; their URLs stay.
  const at: GroupId | null = GROUP_URL[want] ?? null;
  let pane: Pane = at ? 'instellingen' : want as Pane;
  ownPane();
  invitePane();
  if (!allowed(pane)) { history.replaceState(null, '', '/ik/instellingen'); pane = 'instellingen' }
  if (want === 'profiel' && app.me) unfoldProfile(location.hash);
  tab = pane;
  for (const [k, id] of Object.entries(PANES)) $(id).hidden = k !== pane;
  drawIkTabs();
  document.title = TITLES[want === 'profiel' || at ? want : pane]() + ' · Akkoord';
  const back = document.getElementById('ikBack');
  if (back) back.hidden = pane === 'overzicht' || !allowed('overzicht');
  if (pane === 'overzicht') { void showOverview($('ikOverview'), o => { if (o) noteDoors(o); return ikList(o) }); void loadAgendaSum() }
  else void loadDoors();
  if (pane === 'instellingen') showSettings(at);
  if (pane === 'agenda') showAgenda($('ikAgenda'));
  if (pane === 'muzikantkaart') showCardEditor();
  if (pane === 'uitnodigen') void showInvites($('ikInvite'));
  if (pane === 'wiebetaaldwat') showWbw($('ikWbw'));
  if (pane === 'opnames') void showOwnRecordings($('ikOpnames'));
  if (pane === 'invalwerk') void showDeps($('ikDeps'));
  if (pane === 'aantekeningen') void showKeptNotes($('ikNotes'));
}

/** The desk tabs: Overzicht, then Ik's sections in the phone list's order (M69), the current one always. */
function drawIkTabs() {
  const strip = $('ikTabs');
  for (const p of OWN) {
    if (strip.querySelector(`a[data-tab=${p}]`)) continue;
    const a = document.createElement('a');
    a.href = '/ik/' + p; a.dataset.tab = p;
    a.innerHTML = `${icon(TAB_ICON[p]!)} ${esc(TAB_LABEL[p]!())}`;
    strip.querySelector('a[data-tab=instellingen]')!.before(a);
  }
  const shown = new Set<string>(['overzicht', ...sections()]);
  for (const a of strip.querySelectorAll<HTMLAnchorElement>('a')) {
    const p = a.dataset.tab as Pane, on = p === tab;
    if ((OWN as Pane[]).includes(p)) a.lastChild!.textContent = ' ' + TAB_LABEL[p]!();
    a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    a.hidden = !allowed(p) || (!on && !shown.has(p));
  }
  // Set once this page has the overview's answer (a check waits for it before measuring the bar).
  if (doors?.at) strip.dataset.doors = '1'; else delete strip.dataset.doors;
  fitTabs(strip);
}

/** The panes this person may open. In no band (tier geen): Overzicht and
 *  Instellingen, and when ever let in (me.home, UX §4q3) the Muzikantkaart,
 *  Uitnodigen, Agenda and Wie betaalde wat too. Uitnodigen (uitnodigen.ts):
 *  anyone signed in; the pane itself says when inviting is not possible yet. */
function allowed(p: Pane): boolean {
  return sectionAllowed(who(), p);
}

/** The Mijn opnames, Invalwerk and Mijn notities panes: made once, next to the others (no tab of their own). */
function ownPane() {
  for (const id of ['ikDeps', 'ikOpnames', 'ikNotes']) {
    if (document.getElementById(id)) continue;
    const s = document.createElement('section');
    s.id = id; s.className = 'ikpane'; s.hidden = true;
    $('ikWbw').after(s);
  }
}
const active = () => $('vIk').classList.contains('active');

// ---------- the phone's section list (U92, seclist.ts) ----------
// Up to 700 px the tab strip gives way: Overzicht lists Ik's sections (iksections.ts, the
// desk tabs' set and order, M69) under the Kop, each with a summary; a section opens with
// "‹ Ik" (#ikBack in app.html). Mijn opnames is also the entry point for a first upload;
// Invalwerk (E92) is for whoever is or was an invaller; Mijn notities (E93, M54) only with any.
let agendaSum: { who: number; text: string; at: number } | null = null;
function ikList(o?: Overzicht): string {
  const me = app.me;
  if (!me) return '';
  const s = o ? ikSums(o) : null, tuning = o && accountTuning(o.account);
  const row: Record<Exclude<Pane, 'overzicht'>, () => SecRow> = {
    agenda: () => ({ tab: 'agenda', href: '/ik/agenda', icon: 'calendar', name: t('agenda.mine'), sum: agendaSum?.who === me.id ? agendaSum.text : '' }),
    wiebetaaldwat: () => ({ tab: 'wiebetaaldwat', href: '/ik/geld', icon: 'euro', name: t('ik.tabMoney'), sum: s?.wiebetaaldwat ?? '' }),
    muzikantkaart: () => ({ tab: 'muzikantkaart', href: '/ik/muzikantkaart', icon: 'note', name: t('ik.tabCard'), sum: s?.muzikantkaart ?? '' }),
    uitnodigen: () => ({ tab: 'uitnodigen', href: '/ik/uitnodigen', icon: 'users', name: t('ik.tabInvite'), sum: '' }),
    opnames: () => ({ tab: 'opnames', href: '/ik/opnames', icon: 'mic', name: t('ov.own'), sum: s?.opnames ?? '' }),
    invalwerk: () => ({ tab: 'invalwerk', href: '/ik/invalwerk', icon: 'card', name: t('dep.title'), sum: s?.invalwerk ?? '' }),
    aantekeningen: () => ({ tab: 'aantekeningen', href: '/ik/aantekeningen', icon: 'pencil', name: t('keptNotes.title'), sum: o?.notes_kept || o?.notes_here ? tn('keptNotes.count', (o.notes_kept ?? 0) + (o.notes_here ?? 0)) : '' }),
    instellingen: () => ({ tab: 'instellingen', href: tuning?.missing ? tuning.href : '/ik/instellingen', icon: 'sliders', name: t('menu.settings'), sum: s?.instellingen ?? '' }),
  };
  return secListHtml('ikSecs', t('ik.secsLabel'), sections().map(x => row[x]()));
}
/** Agenda's line: the next thing in any of your bands (the same list as Ik → Agenda). */
async function loadAgendaSum() {
  const me = app.me;
  if (!me || me.tier === 'geen' || !secPhone() || (agendaSum?.who === me.id && Date.now() - agendaSum.at < 30_000)) return;
  const d = new Date(), to = new Date(); to.setDate(to.getDate() + 90);
  const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const r = await api<Commitment[]>('GET', `/api/me/agenda?from=${iso(d)}&to=${iso(to)}`, undefined, true);
  if (!r.ok || app.me?.id !== me.id) return;
  const next = r.j.filter(e => e.state !== 'geschrapt').sort((a, b) => a.day.localeCompare(b.day) || (a.start ?? '').localeCompare(b.start ?? ''))[0];
  const day = next && new Date(next.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
  agendaSum = { who: me.id, at: Date.now(), text: next ? t('ik.secNext', { when: [day, next.band].filter(Boolean).join(' · ') }) : t('agenda.nothing') };
  const list = document.getElementById('ikSecs');
  if (list) setSums(list, { agenda: agendaSum.text });
}

// ---------- header: your picture opens the menu of Ik ----------
// Every Ik tab (P0-30): the name row (Overzicht, or the section last chosen),
// Agenda, Wie betaalde wat, Muzikantkaart, Uitnodigen, then Instellingen's four
// tabs, so theme, notifications and the data download are one tap from the
// menu. Beheer is the header lock and, by name, a row here for an admin (E57);
// Over Akkoord is at the bottom of the Ik page (and /over).
function adminItem(): CtxItem {
  const n = Number(document.getElementById('admBtn')?.dataset.waiting) || 0;
  return { label: t('firstday.admin'), icon: 'lock', hint: n ? tn('menu.adminWaiting', n) : t('menu.adminHint'), badge: n > 99 ? '99+' : n || undefined, on: here().startsWith('/beheer'), run: () => nav(sectionHome('/beheer')) };
}
export function whoItems(): CtxItem[] {
  const me = app.me, news = hasNews(), pad = padMenuItem();
  const path = here(), inSettings = /^\/ik\/(instellingen|profiel|account|privacy)\/?$/.test(path);
  const onTab = inSettings ? (document.getElementById('ikSet')?.dataset.tab ?? '') : '';
  // The own jobs (W27): a row once the person has any, so Invalwerk and the rest never depend on finding Overzicht's tile.
  const paneItems: CtxItem[] = sections().filter(p => p !== 'instellingen').map(p => ({
    label: TAB_LABEL[p]!(), icon: TAB_ICON[p], on: path === '/ik/' + p, run: () => nav('/ik/' + p) }));
  const items: CtxItem[] = me ? [
    // Ik lives here on every width (U85): the name row reopens the chosen section.
    { label: `${me.name}${(me.bands?.length ?? 1) > 1 ? ` · ${me.bands!.length} bands` : me.workspace.name ? ' · ' + me.workspace.name : ''}`, icon: 'user', hint: t('menu.ikHint'), on: path === '/ik', run: () => nav(sectionHome('/ik')) },
    ...paneItems,
    // Beheer by name (E57), next to the header lock: what waits, from the lock's own count.
    ...(me.admin ? [adminItem()] : []),
    // Bemiddeling by name (W27, S97 §1 row 12): the mediator's door in every tier, also in no band,
    // as oud-lid or while waiting, where the rail and Meer hide it.
    ...(me.mediator ? [{ label: t('rail.bemiddeling'), icon: 'calendar', hint: t('menu.mediationHint'), on: path.startsWith('/bemiddeling'), run: () => nav('/bemiddeling') } as CtxItem] : []),
    { label: t('menu.settings') },
    ...setTabs(state()).map(x => ({ label: x.label, icon: x.icon, danger: x.danger, on: onTab === x.id, run: () => nav('/ik/instellingen#' + x.id) } as CtxItem)),
    '-',
    // Hulp (I20 F18, design §5.2): the tour, the explanation per place and what is new, on /hulp.
    { label: t('menu.help'), icon: 'help', hint: t('menu.helpHint'), on: path === '/hulp', run: () => nav('/hulp') },
    { label: t('menu.problem'), icon: 'flag', hint: t('menu.problemHint'), run: () => reportProblem() },
    { label: t('menu.news'), icon: 'star', hint: t(news ? 'menu.newsHintNew' : 'menu.newsHint'), dot: news, run: () => nav('/nieuw') },
    // The evening's kladblok, also outside an evening (a loose evening of today).
    ...(pad ? ['-' as const, pad] : []),
    '-',
    { label: t('account.signOut'), icon: 'logout', run: logout },
  ] : [
    { label: t('menu.signedOut') },
    { label: t('login.title'), icon: 'key', hint: t('menu.signInHint'), run: () => { nav('/liedjes'); openLogin() } },
    { label: t('menu.settings'), icon: 'sliders', hint: t('menu.settingsHintDevice'), run: () => nav('/ik/instellingen') },
    { label: t('login.restore'), icon: 'key', run: () => nav('/ik/account') },
    '-',
    { label: t('landing.footAbout'), icon: 'info', hint: t('menu.aboutHint'), run: () => nav('/over') },
    { label: t('menu.privacy'), icon: 'lock', hint: t('menu.privacyHint'), run: () => { location.href = '/privacy' } },
  ];
  return items;
}

// ---------- Instellingen ----------
type Field = [keyof Settings, string, [string | number | boolean, string][] | string, string?];
/** The settings list in the interface language (a function: the catalogue loads after the modules). */
function settingsList(): [string, Field[]][] {
  const YN: [boolean, string][] = [[true, t('common.yes')], [false, t('common.no')]];
  const auto = t('set.auto'), normal = t('set.normal');
  return [
    [t('rail.grepen'), [
      ['instrument', t('set.instrument'), INSTS.map(x => [x.id, instName(x)] as [string, string]), t('set.instrumentHint')],
      ['lefty', t('set.hand'), [[false, t('set.rightHanded')], [true, t('set.leftHanded')]]],
      ['lab', t('set.dots'), [['g', t('set.dotsFingers')], ['i', t('set.dotsIntervals')], ['n', t('set.dotsNotes')], ['-', t('set.dotsNone')]]],
      ['diaSize', t('set.diaSize'), 'range:0.5:3:0.05', t('set.diaSizeHint')],
    ]],
    // The sheet's settings (text size, grips, tabs, paper, margins, binder
    // holes, sides) live in the song's Opmaak panel (UX §4b4): one place, a link here.
    [t('songs.sheetLabel'), []],
    [t('set.chords'), [
      ['accidentals', t('set.accidentals'), [['auto', t('set.asWritten')], ['sharp', t('set.alwaysSharp')], ['flat', t('set.alwaysFlat')]]],
      ['sheetReading', t('set.reading'), [['auto', t('set.readingAuto')], ['chords', t('set.readingChords')], ['lyrics', t('set.readingLyrics')], ['vorm', t('set.readingVorm')], ['nashville', 'Nashville'], ['roman', t('set.readingRoman')]], t('set.readingHint')],
      ['capoView', t('set.capo'), [['shapes', t('set.capoShapes')], ['sounding', t('set.capoSounding')]], t('set.capoHint')],
      ['hNotation', t('set.hNotation'), YN, t('set.hNotationHint')],
      ['chordColor', t('set.color'), [['red', t('set.red')], ['blue', t('set.blue')], ['ink', t('set.black')]]],
      ['chordBold', t('set.bold'), YN],
    ]],
    [t('set.stageApp'), [
      ['theme', t('set.theme'), [['auto', auto], ['light', t('set.light')], ['dark', t('set.dark')]]],
      ['stageLight', t('set.stageLight'), [['auto', auto], ['normal', normal], ['dark', t('set.dark')], ['amber', t('set.amber')], ['red', t('set.redOnBlack')]], t('set.stageLightHint')],
      // The phone bar's third slot (SC16): only a lid and an invaller have Oefenen and the Scene to choose from.
      ...(app.me && ['lid', 'invaller'].includes(tier()) ? [['bar3', t('set.bar3'), [['', auto], ['oefenen', t('rail.oefenen')], ['scene', t('rail.scene')]], t('set.bar3Hint')] as Field] : []),
    ]],
    // Pen (P58): what a stylus does on the sheet, and the honest line about what a web page cannot hear.
    [t('set.pen'), [
      ['penDraw', t('set.penDraw'), YN, t('set.penDrawHint')],
      ['penTaps', t('set.penTaps'), YN, t('set.penTapsHint')],
    ]],
    [t('set.players'), [
      ['lowVideo', t('set.lowVideo'), YN, t('set.lowVideoHint')],
      ['embeds', t('set.embeds'), YN, t('set.embedsHint')],
      ['ytHost', t('set.ytHost'), [['nocookie', 'youtube-nocookie.com'], ['youtube', 'youtube.com']], t('set.ytHostHint')],
    ]],
    // Shown once the member's Spotify is linked (spotifyLinked).
    [t('set.spPlay'), [
      ['spPlay', t('set.spPlay'), YN, t('set.spPlayHint')],
      ['spDevice', t('set.spDevice'), [['auto', t('set.spAuto')], ['browser', t('set.spBrowser')], ['app', t('set.spApp')]], t('set.spDeviceHint')],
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

// ---------- the groups ----------
type GroupId = 'jij' | 'weergave' | 'muziek' | 'luisteren' | 'meldingen' | 'bandmeldingen' | 'vertrekken' | 'privacy' | 'account' | 'apparaten' | 'hier' | 'dit-apparaat' | 'gegevens';
// Four tabs by where a setting acts (S97 §4, the band leader's decision V2 of 23 Dec 2026), in this order:
//   Overal        follows you to every device: how screens look, grips and chords, the players, which
//                 notices reach you where (by e-mail too), the week overview and the tips
//   Per band      you in a band: Jij in {band}, reminders and quiet chats per band, leaving a band
//   Dit apparaat  only this phone or laptop: its own notification switch, install, offline, the pedal,
//                 panel widths, and one row that shows the settings set differently here (M58: a filtered
//                 view of those rows, not a second copy of them)
//   Account       signing in and recovery, devices, privacy and blocks, your data, deleting the account
// Ingrijpend is no tab: leaving sits with the bands, deleting the account under Account, both red.
type TabId = 'overal' | 'band' | 'apparaat' | 'veilig';
const TAB_OF: Record<GroupId, TabId> = { weergave: 'overal', meldingen: 'overal', muziek: 'overal', luisteren: 'overal',
  jij: 'band', bandmeldingen: 'band', vertrekken: 'band', hier: 'apparaat', 'dit-apparaat': 'apparaat',
  account: 'veilig', apparaten: 'veilig', privacy: 'veilig', gegevens: 'veilig' };
const ORDER: GroupId[] = ['weergave', 'meldingen', 'muziek', 'luisteren', 'jij', 'bandmeldingen', 'vertrekken', 'hier', 'dit-apparaat', 'account', 'apparaten', 'privacy', 'gegevens'];
const TAB_IDS: TabId[] = ['overal', 'band', 'apparaat', 'veilig'];
/** Addresses of the tabs before S97 (#muzikant, #ingrijpend): the group that holds their settings now. */
const OLD_TAB: Record<string, () => GroupId> = { muzikant: () => state() === 'band' ? 'jij' : 'muziek', ingrijpend: () => groupsFor(state()).includes('vertrekken') ? 'vertrekken' : 'gegevens',
  // Anders op dit apparaat was a group until M58; its row lives in App en offline.
  anders: () => 'dit-apparaat' };
type State = 'out' | 'none' | 'band';
const state = (): State => !app.me ? 'out' : app.me.tier === 'geen' ? 'none' : 'band';
/** The groups that work for this person: signed out only this device's, grips and chords, and Account herstellen;
 *  in no band (tier geen) no Per band. Vertrekken only with a band to leave. */
function groupsFor(st: State): GroupId[] {
  if (st === 'out') return ['weergave', 'muziek', 'luisteren', 'dit-apparaat', 'account'];
  if (st === 'none') return ORDER.filter(g => TAB_OF[g] !== 'band' && (g !== 'privacy' || !!app.me?.home));
  return ORDER.filter(g => g !== 'vertrekken' || leaveBands().length > 0);
}
/** The tabs that have a group for this person, in order. */
function setTabs(st: State): SetTab[] {
  const have = new Set(groupsFor(st).map(g => TAB_OF[g]));
  const info: Record<TabId, SetTab> = {
    overal: { id: 'overal', label: t('set.tabEverywhere'), icon: 'sliders' },
    band: { id: 'band', label: t('set.tabPerBand'), icon: 'users' },
    apparaat: { id: 'apparaat', label: t('set.device'), icon: 'device' },
    veilig: { id: 'veilig', label: t('menu.account'), icon: 'lock' },
  };
  return TAB_IDS.filter(x => have.has(x)).map(x => info[x]);
}
const bandName = () => esc(app.me?.workspace.name ?? '');
function groupInfo(id: GroupId): Group {
  const title: Record<GroupId, string> = { jij: t('set.gJij', { band: bandName() }), weergave: t('set.gWeergave'), muziek: t('set.gMuziek'), luisteren: t('set.gLuisteren'), meldingen: t('set.gMeldingen'),
    bandmeldingen: t('set.gBandNotices'), vertrekken: t('set.gLeave'), privacy: t('ik.tabPrivacy'),
    account: t('menu.account'), apparaten: t('set.gApparaten'), hier: t('set.gHere'), 'dit-apparaat': t('set.gApp'), gegevens: t('set.gGegevens') };
  const intro: Record<GroupId, string> = { jij: t('set.gJijIntro'), weergave: t('set.gWeergaveIntro'), muziek: t('set.gMuziekIntro'), luisteren: t('set.gLuisterenIntro'), meldingen: t('set.gMeldingenIntro'),
    bandmeldingen: t('set.gBandNoticesIntro'), vertrekken: t('set.gLeaveIntro'), privacy: state() === 'none' ? t('set.gContactIntro') : t('set.gPrivacyIntro'),
    account: t('set.gAccountIntro'), apparaten: t('set.gApparatenIntro'), hier: t('set.gHereIntro'), 'dit-apparaat': t('set.gDeviceIntro'), gegevens: t('set.gGegevensIntro') };
  return { id, title: title[id], intro: intro[id], danger: id === 'vertrekken', summary: summary(id), tab: TAB_OF[id], ...groupScope(id) };
}
/** Where a group's rows apply unless a row says otherwise (M58, COH-8: every setting says where).
 *  Signed out everything is this browser's. Je gegevens holds actions and links, Vertrekken leaves bands: no tag. */
function groupScope(id: GroupId): { scope: Scope; scopeLabel?: string } {
  // Account and Apparaten are the account by their tab's name and mostly actions (koppelen, beheerder worden): a tag on
  // each would say nothing; Uitloggen op dit apparaat says dit apparaat itself. Privacy's switches are settings: je account.
  if (id === 'vertrekken' || id === 'gegevens' || id === 'account' || id === 'apparaten') return { scope: 'none' };
  if (state() === 'out') return { scope: id === 'account' ? 'none' : 'device' };
  if (id === 'jij') return { scope: 'band', scopeLabel: app.me?.workspace.name ?? '' };
  if (id === 'bandmeldingen') return { scope: 'band', scopeLabel: t('set.scopePerBand') };
  if (id === 'hier' || id === 'dit-apparaat') return { scope: 'device' };
  return { scope: 'account' };
}
/** The tag's words for a scope that neither row nor group names. */
const scopeWords = (s: Scope) => s === 'device' ? t('set.deviceTag') : s === 'account' ? t('set.scopeAccount') : s === 'band' ? app.me?.workspace.name ?? '' : '';
/** One short line per group, for the list of groups on a phone. */
function summary(id: GroupId): string {
  const me = app.me;
  if (id === 'jij' && me) return esc([me.name, ...(me.usual ?? [])].join(' · '));
  if (id === 'weergave') return esc(settings.theme === 'auto' ? '' : settings.theme === 'dark' ? t('set.dark') : t('set.light'));
  if (id === 'muziek') return esc(app.me ? ownInstrumentText().name : byId(settings.instrument) ? instName(byId(settings.instrument)!) : '');
  if (id === 'meldingen' && me) return esc(gridSummary());
  if (id === 'hier' && me) return t('set.browserIs', { v: notifySummary().toLowerCase() });
  if (id === 'dit-apparaat' && me) { const n = ownDeviceKeys().length; return n ? esc(tn('set.ownDeviceCount', n)) : '' }
  return '';
}

let built = '';
/** The page's frame: header, filter, jump list, one section per group. Built once per person and language. */
function buildSettings() {
  instStyle();
  const root = $('ikSettings'), st = state();
  const key = [st, !!app.me?.home, app.me?.id ?? 0, app.me?.tier ?? '', (app.me?.bands ?? []).map(b => b.slug + b.tier).join(','), t('menu.settings')].join('|');
  if (built === key && root.querySelector('#ikSet')) return;
  built = key;
  settingsCss();
  const groups = groupsFor(st);
  const body: Partial<Record<GroupId, string>> = {
    jij: '<div id="ikProfile" class="prof"></div>',
    weergave: '<div id="ikWeergave"></div>',
    muziek: '<div id="ikMuziek"></div>',
    luisteren: '<div id="ikLuisteren"></div>',
    meldingen: '<div id="ikMeld"></div>',
    bandmeldingen: '<div id="ikBandMeld"></div>',
    vertrekken: '<div id="ikDanger"></div>',
    privacy: '<div id="ikPrivacyBody"></div>',
    account: accountRowsHtml(),
    apparaten: devicesRowsHtml(),
    hier: '<div id="ikHere"></div>',
    'dit-apparaat': '<div id="ikDevice"></div>',
    gegevens: dataRowsHtml() + (st === 'out' ? '' : '<hr class="sdiv">' + deleteRowHtml()),
  };
  const attrs: Partial<Record<GroupId, string>> = { privacy: 'id="ikPrivacy"', account: 'id="ikAccount"' };
  root.innerHTML = `<div class="ikset tabbed" id="ikSet" data-at="" data-tab="">
    <div class="iksethead"><h2>${t('menu.settings')}</h2><input type="search" id="ikFilter" placeholder="${esc(t('set.filter'))}" aria-label="${esc(t('set.filter'))}" autocomplete="off" enterkeyhint="search"></div>
    <p class="small ikSync" id="ikSync">${syncLine()}</p>
    ${tabStrip(setTabs(st), t('menu.settings'))}
    <div class="iksetbody"><nav class="ikjump" id="ikJump" aria-label="${esc(t('menu.settings'))}"></nav>
      <div class="ikgroups" id="ikGroups">${groups.map(g => group(groupInfo(g), body[g] ?? '', attrs[g])).join('')}
        <p class="snone" id="ikNoHit" hidden>${t('set.noHit')} <a href="#" data-search-all>${t('set.searchAll')} ›</a></p></div></div></div>`;
  fitTabs($('ikSetTabs'));
  watchGroups();
  scopeWatch?.disconnect();
  scopeWatch = watchScopes($('ikGroups'), scopeWords);
}
let scopeWatch: MutationObserver | null = null;

/** Redraw the groups drawn from this device's state (cheap, on every change). */
function drawSettings() {
  const root = $('ikSettings');
  if ((document.activeElement as HTMLInputElement | null)?.matches?.('#ikSettings [data-range]')) return; // don't break a drag
  if (!root.querySelector('#ikSet')) buildSettings();
  const st = state();
  const fill = (id: string, html: string) => { const el = document.getElementById(id); if (el) el.innerHTML = html };
  $('ikJump').innerHTML = jumpList(groupsFor(st).map(groupInfo));
  openTab(setTab);
  markJump(current);
  const sync = document.getElementById('ikSync'); if (sync) sync.innerHTML = syncLine();
  const [grepen, blad, akkoorden, podium, penGroup, listen, whole] = settingsList();
  const subs = (list: [string, Field[]][]) => list.map(([title, fields]) => sub(title) + (fields.length ? fields.map(fieldRow).join('') : sheetRow())).join('');
  // Overal → Weergave: the theme first and open (one tap from the avatar menu), the stage light, the bar, the language, the pen.
  // The Pen rows only once a pen touched this device, or when one was changed (persona audit 23 Dec: R2 with an iPad and a Pencil).
  fill('ikWeergave', podium[1].map(fieldRow).join('') + languageHtml() + (showPen(penGroup) ? subs([penGroup]) + penLine() : ''));
  fill('ikMuziek', subs([grepen, blad, akkoorden]));
  fill('ikLuisteren', listen[1].map(fieldRow).join('') + spotifyHtml() + (spotifyLinked() ? whole[1].filter(f => f[0] === 'spPlay' || settings.spPlay).map(fieldRow).join('') : ''));
  if (st !== 'out') {
    // Keep an open editor (including a pending save) across device redraws.
    const weekly = document.getElementById('ikPleinRow');
    fill('ikMeld', meldingenHtml());
    if (weekly) document.getElementById('ikPleinRow')?.replaceWith(weekly);
    fill('ikBandMeld', talkMuteRow() + remindersRow());
    fill('ikHere', hereHtml());
    if (st === 'band') fillJij();
  }
  fill('ikDevice', deviceHtml());
  if (st !== 'out') fill('ikDanger', dangerHtml());
  void drawMailSettings();
  if (st !== 'out') void drawWeekly();
  const f = document.getElementById('ikFilter') as HTMLInputElement | null;
  if (f?.value) runFilter(f.value);
}

const screen = () => new Set<string>(SCREEN_KEYS);
/** A pen touched this device (main.ts sets the mark on the first pen pointer). */
const penSeen = () => { try { return localStorage.getItem('akkoord.pen') === '1' } catch { return false } };
/** The Pen rows only once a pen touched this device, or when one was changed (persona audit 23 Dec: R2 with an iPad and a Pencil). */
const showPen = (penGroup: [string, Field[]]) => penSeen() || penGroup[1].some(([k]) => k in device || settings[k] !== DEFAULTS[k]);
/** Under Pen: what iPadOS never tells a web page, so nobody looks for a setting that cannot exist. */
const penLine = () => `<p class="small" id="penPlatform" data-words="pen stylus apple pencil knijpen dubbeltikken s pen">${icon('info')} ${t('set.penPlatform')}</p>`;
/** Blad: the sheet's settings moved to the song's Opmaak panel; this row only leads there. */
const sheetRow = () => row({ id: 'blad', label: t('set.sheetRow'), hint: t('set.sheetRowHint'), words: SHEET_WORDS, scope: 'none',
  action: `<a class="sm btn" href="/liedjes?opmaak=scherm" data-blad>${t('set.sheetRowOpen')} ›</a>` });
let SHEET_WORDS: string;
localizeLabel(() => { SHEET_WORDS = uiText('uiIk.bladPodiumZoomScrollenTekstgrootte') });
/** What I play outside a song, in words, and where the app took it from (P0-30: asked once). */
function ownInstrumentText() {
  const own = ownInstrumentNow(), b = bandName();
  const name = instName(own.inst ?? byId('guitar')!); // nothing said yet: the grips stay the guitar's
  const from = { chosen: t('set.instChosen', { band: b }), roles: t('set.instFromRoles'), card: t('set.instFromCard'), account: t('set.instEarlier'), none: t('set.instDefault') }[own.source];
  return { own, name, from };
}
/** Grepen → Instrument for someone signed in: it follows the one answer to "what do I play"
 *  (the usual roles in Jij in {band}, else the Muzikantkaart); a choice here overrides it for
 *  this band only, and Weer volgen drops that choice. Nothing is shown as chosen when it was not. */
function instrumentRow(label: string): string {
  const { own, name, from } = ownInstrumentText(), inBand = state() === 'band', b = bandName();
  const where = inBand && (may('beheer') || tier() === 'invaller')
    ? `<a href="/ik/profiel#prRoles" data-inst-answer>${t('set.instToRoles', { band: b })}</a>`
    : app.me?.home || state() === 'none' ? `<a href="/ik/muzikantkaart" data-inst-answer>${t('set.instToCard')}</a>` : '';
  let line: string;
  if (own.source === 'chosen') {
    const base = ownInstrumentNow(false);
    const follow = instName(base.inst ?? byId('guitar')!);
    line = `${t('set.instChosenLine', { band: b })} <button type="button" class="sm" id="ikInstFollow">${t('set.instFollowAgain', { instrument: esc(follow) })}</button>`;
  } else if (own.source === 'roles') line = t('set.instRolesLine', { band: b });
  else if (own.source === 'card') line = t('set.instCardLine');
  else line = inBand ? t('set.instAskLine', { band: b }) : t('set.instAskCard');
  const control = instSelect({ name: 'instrument', as: 'id', value: own.source === 'chosen' ? own.inst!.id : '', other: false, label, cls: 'ikinst', empty: t('set.instFollow') });
  // Chosen for this band, or taken from your roles here: this band's (Q4); else the account's (M58).
  const perBand = own.source === 'chosen' || own.source === 'roles';
  return row({ id: 'f-instrument', label, value: `${esc(name)} <span class="small" id="ikInstFrom">· ${from}</span>`, attrs: 'data-field="instrument"',
    ...(perBand ? { scope: 'band' as const, scopeLabel: app.me?.workspace.name ?? '' } : {}),
    words: `${t('set.instrumentHint')} instrument grepen rollen muzikantkaart`,
    editor: `<p class="small" id="ikInstLine">${line} ${where}</p>${control}<span class="small">${t('set.instrumentHint')}</span>` });
}
/** One display setting as a row: value in words, the segmented control unfolds. */
function fieldRow([k, label, opts, hint]: Field): string {
  if (k === 'instrument' && app.me && !(k in device)) return instrumentRow(label);
  const local = k in device, v = settings[k];
  // The bar's slot (E51): Automatisch says what it is now.
  const value = (typeof opts === 'string' ? `${Math.round((v as number) * 100)}%` : opts.find(([o]) => String(o) === String(v))?.[1] ?? '') + (k === 'bar3' && !v ? ` (${t('rail.' + bar3())})` : '');
  // The instrument: the one list grouped by family (J57), too long for a row of buttons.
  const control = k === 'instrument' ? instSelect({ name: 'instrument', as: 'id', value: String(v), other: false, label: label, cls: 'ikinst' })
    : typeof opts === 'string' ? rangeHtml(k, opts) : `<div class="seg">${opts.map(([o, l]) =>
    `<button class="${String(v) === String(o) ? 'on' : ''}" data-set="${k}" data-v="${o}">${l}</button>`).join('')}</div>`;
  // Thema and Hand open at the top of their tab: the two looked for most (lid-theme, lid-lefty); their choice is the one control.
  return row({ id: 'f-' + k, label, value: esc(String(value)), device: local, always: k === 'theme' || k === 'lefty', attrs: `data-field="${k}"`, words: [Array.isArray(opts) ? opts.map(o => o[1]).join(' ') : '', hint ?? '', k].join(' '),
    editor: `${control}${hint ? `<span class="small">${hint}</span>` : ''}${screen().has(k) && app.me ? `<label class="small devonly"><input type="checkbox" data-devonly="${k}"${local ? ' checked' : ''}> ${t('set.deviceOnly')}</label>` : ''}` });
}

/** Overal → Meldingen: what reaches me where (kinds × channels, unfolded; the same choice on every
 *  device), e-mail, the week overview, tips. Each band's own switches are under Per band, this
 *  device's switch under Dit apparaat (S97 §4). */
function meldingenHtml(): string {
  const grid = notifyGridHtml();
  // The grid's columns are where each choice applies (Dit apparaat, E-mail): the row needs no tag of its own (M58).
  return row({ id: 'soorten', label: t('set.whereRow'), value: esc(gridSummary()), open: true, scope: 'none', words: uiText('uiIk.meldingenSoortenKanalenApparaatE'), editor: `<div id="ntGridBox" data-html="${esc(grid)}">${grid}</div>` })
    + '<div id="ikMailRow"></div>'
    + '<div id="ikPleinRow"></div>'
    + momentSwitchHtml()
    + helpSwitchHtml();
}

/** Dit apparaat → Meldingen op dit apparaat: this browser's own switch, and the other devices. */
function hereHtml(): string {
  return row({ id: 'notify', label: t('set.notifyRow'), labelId: 'ntHead', value: notifySummary(), device: true, open: true, words: uiText('uiIk.meldingenNotificatiesPushBrowserDit'), editor: `<div id="ikNotify">${notifyHtml()}</div>` })
    + `<p class="small"><a href="/ik/instellingen#devices" id="ntDevices">${uiText('uiIk.meldingenOpAndereApparatenBekijken')}</a></p>`;
}

/** Per band → Jij in {band}: a lid finds the band's own settings from here (one line, S97 §4). */
function fillJij() {
  const box = document.getElementById('ikProfile');
  if (!box || !may('beheer')) return;
  if (!document.getElementById('ikBandWide')) box.insertAdjacentHTML('afterend', `<p class="small" id="ikBandWide"><a href="/band/instellingen">${icon('sliders')} ${t('set.bandWide')} ›</a></p>`);
}

/** The screen settings of Instellingen ticked "alleen op dit apparaat" (Opmaak's own Dit scherm keys have no row here). */
function ownDeviceKeys(): (keyof Settings)[] {
  const rows = new Set(settingsList().flatMap(([, f]) => f).map(f => f[0]));
  return SCREEN_KEYS.filter(k => k in device && rows.has(k));
}
/** App en offline → Anders op dit apparaat (M58): how many rows differ here, and Bekijken filters
 *  Instellingen to every row that applies only on this device. The rows themselves stay where they are. */
function ownDeviceRow(): string {
  if (!app.me) return '';
  const n = ownDeviceKeys().length;
  return row({ id: 'own', label: t('set.gOwnDevice'), value: esc(n ? tn('set.ownDeviceCount', n) : t('set.ownDeviceNone')), scope: 'none',
    words: `${t('set.deviceOnly')} ${t('set.deviceTag')}`, action: `<button type="button" class="sm" data-ik="hereOnly">${t('set.view')}</button>` });
}

/** Dit apparaat: install, offline, the pedal test, panel widths (the tuner lives in Oefenen). */
function deviceHtml(): string {
  const auto = autoOn();
  const seg = (on: boolean, yes: string, no: string, label: string) => `<div class="seg" role="group" aria-label="${label}"><button class="${on ? 'on' : ''}" data-ik="${yes}" aria-pressed="${on}">${t('common.on')}</button><button class="${on ? '' : 'on'}" data-ik="${no}" aria-pressed="${!on}">${t('common.off')}</button></div>`;
  const install = installHtml();
  return (install ? row({ id: 'install', label: t('set.install'), words: 'app beginscherm installeren homescreen', action: install }) : '')
    + row({ id: 'offline', label: t('set.offline'), value: t(auto ? 'common.on' : 'common.off'), cls: 'fullonly ikoff', words: uiText('uiIk.offlineZonderInternetBewarenCache'),
      editor: `${seg(auto, 'autoOn', 'autoOff', t('set.offlineLabel'))}
      <span class="small">${t('set.offlineHint')}</span>
      <p class="small ikoffst" id="ikOff" role="status">${offlineSummary()}</p>
      ${auto ? safariAdvice() : ''}
      <div class="row">${auto ? `<button data-ik="offline">${t('set.offlineNow')}</button>` : ''}<button data-ik="clearOffline" data-tip="${t('set.offlineClearTip')}">${t('set.offlineClear')}</button></div>` })
    + row({ id: 'test', label: t('set.test'), hint: t('set.pedalHint'), words: 'pedaal pedal bluetooth voetpedaal',
      action: `<button class="sm" data-ik="pedal">${icon('key')} ${t('set.pedal')}</button>` })
    + row({ id: 'widths', label: t('set.widths'), hint: t('set.widthsHint'), device: true, words: 'paneelbreedtes breedte zijpaneel',
      action: `<button class="sm" data-ik="widths">${t('set.widthsReset')}</button>` })
    + ownDeviceRow();
}

/** The bands this person can leave, stop following or withdraw from. */
function leaveBands(): MyBand[] {
  const me = app.me;
  if (!me) return [];
  const list: MyBand[] = me.bands?.length ? me.bands : me.workspace.slug ? [{ id: me.workspace.id, name: me.workspace.name, slug: me.workspace.slug, member: me.id, unread: 0, tier: tier() }] : [];
  return list.filter(b => ['lid', 'invaller', 'aanhang', 'wacht'].includes(b.slug === band() ? tier() : b.tier ?? 'lid'));
}
/** Per band → Vertrekken: leaving each band, each with its own confirmation (the account is deleted under Account). */
function dangerHtml(): string {
  return leaveBands().map(b => {
    const tr = b.slug === band() ? tier() : b.tier ?? 'lid', here = b.slug === band(), n = esc(b.name);
    const [label, hint, go] = tr === 'lid' || tr === 'invaller' ? [t('set.leave', { band: n }), t('set.leaveHint'), t('set.leaveGo')]
      : tr === 'aanhang' ? [t('set.unfollow', { band: n }), t('set.unfollowHint'), t('set.unfollowGo')]
      : tr === 'wacht' ? [t('set.withdraw', { band: n }), t('set.withdrawHint'), t('set.withdrawGo')] : ['', '', ''];
    if (!label) return '';
    return row({ id: 'leave-' + b.slug, label, danger: true, value: here ? hint : `${hint} ${t('set.leaveSwitch', { band: n })}`, words: uiText('uiIk.vertrekkenUitDeBandStoppen'),
      action: `<button class="sm" data-leave="${esc(b.slug)}">${go}</button>` });
  }).join('');
}

/** Start leaving the tab's band: the same action as in Leden or the band menu. */
function leaveHere() {
  const me = app.me, tr = tier();
  if (!me) return;
  if (tr === 'lid' || tr === 'invaller') void startDeparture(me.id, me.name);
  else if (tr === 'aanhang' || tr === 'wacht') void leaveCurrent();
}

// ---------- tabs, jump list, groups in view, the filter ----------
let current: GroupId | null = null;
let setTab: TabId = 'overal';
/** Show one of the four tabs (one this person has; else the first). */
function openTab(x: TabId) {
  const have = setTabs(state()).map(s => s.id as TabId);
  setTab = have.includes(x) ? x : have[0] ?? 'overal';
  const set = document.getElementById('ikSet');
  if (set) showSetTab(set, setTab);
  // The one line about where a setting lives belongs to Overal, the settings that follow the account (persona audit 23 Dec, S97 §4).
  const sync = document.getElementById('ikSync'); if (sync) sync.hidden = setTab !== 'overal';
}
const phone = () => matchMedia(PHONE).matches;
function markJump(g: GroupId | null) {
  for (const a of document.querySelectorAll<HTMLAnchorElement>('#ikJump a')) {
    const on = a.dataset.jump === g; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  }
}
let observer: IntersectionObserver | null = null;
function watchGroups() {
  observer?.disconnect();
  if (typeof IntersectionObserver === 'undefined') return;
  observer = new IntersectionObserver(es => {
    if (phone()) return;
    const top = es.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (top) markJump((top.target as HTMLElement).dataset.group as GroupId);
  }, { root: $('vIk'), rootMargin: '0px 0px -65% 0px' });
  for (const g of document.querySelectorAll('#ikGroups .sgroup')) observer.observe(g);
}

/** Open a group: its tab, then a scroll to it (none: the top of the tab). */
function openGroup(g: GroupId | null, scroll = true) {
  current = g;
  const set = document.getElementById('ikSet');
  if (!set) return;
  if (g) openTab(TAB_OF[g]);
  set.dataset.at = g ?? '';
  for (const el of document.querySelectorAll<HTMLElement>('#ikGroups .sgroup')) el.classList.toggle('sgat', el.dataset.group === g);
  markJump(g);
  if (!scroll) return;
  const el = g && document.querySelector<HTMLElement>(`#ikGroups .sgroup[data-group="${g}"]`);
  if (el) el.scrollIntoView({ block: 'start' }); else $('vIk').scrollTop = 0;
}

/** The tab, group (and maybe a spot in it) the URL asks for. */
function fromLocation(at: GroupId | null): [GroupId | null, string, TabId | null] {
  const [g, spot] = groupFromLocation(at);
  const h = location.hash.slice(1);
  return [g, spot, g ? TAB_OF[g] : (TAB_IDS as string[]).includes(h) ? h as TabId : null];
}
function groupFromLocation(at: GroupId | null): [GroupId | null, string] {
  const h = decodeURIComponent(location.hash.slice(1)), p = /\/ik\/(profiel|account|privacy)\/?$/.exec(here())?.[1] as IkTab | undefined;
  at ??= (p && GROUP_URL[p]) ?? null;
  if (h && (ORDER as string[]).includes(h)) return [h as GroupId, ''];
  if ((TAB_IDS as string[]).includes(h)) return [null, ''];
  if (OLD_TAB[h]) return [OLD_TAB[h](), ''];
  // Old anchors whose rows are drawn later (Spotify's return, mail, Privacy).
  const later: Record<string, GroupId> = { diensten: 'luisteren', plRustH: 'meldingen', aMail: 'account', pvBusy: 'privacy', pvBusyH: 'privacy', personal: 'account', myDevices: 'apparaten', ikReminders: 'bandmeldingen', ikTalkMute: 'bandmeldingen' };
  if (later[h] && !document.getElementById(h)) return [later[h], ''];
  if (h && /^[A-Za-z][\w-]*$/.test(h)) {
    const el = document.getElementById(h), g = el?.closest<HTMLElement>('.sgroup')?.dataset.group as GroupId | undefined;
    if (g) return [g, h];
  }
  return [at, ''];
}

function runFilter(term: string) {
  const groups = document.getElementById('ikGroups');
  if (!groups) return;
  // The device tag's words: every row that applies only here, by scope (M58), not by text.
  const n = filterRows(groups, term, isScopeTerm(term, t('set.deviceTag')) ? r => scopeOf(r) === 'device' : undefined);
  $('ikSet').classList.toggle('filtering', !!term.trim());
  $('ikNoHit').hidden = !term.trim() || n > 0;
}

let quiet = false; // a redraw for a changed person: stay where the reader is
function showSettings(at: GroupId | null) {
  spotifyReturn();
  buildSettings();
  drawSettings();
  const redraw = () => { if (active() && tab === 'instellingen') drawSettings() };
  loadMomentSwitch(redraw);
  void loadHelpSwitch(redraw);
  void loadSpotify(redraw);
  void showAccount();
  if (document.getElementById('ikPrivacyBody')) void showPrivacy($('ikPrivacyBody'));
  if (state() === 'band') void showProfile();
  if (state() !== 'out') { void loadReminders(redraw); void loadTalkMute(redraw) }
  const [g, spot, tb] = fromLocation(at);
  // No tab in the address: Overal; a redraw for a changed person stays in the tab.
  openTab(tb ?? (quiet ? setTab : 'overal'));
  openGroup(g, false);
  if (!quiet) requestAnimationFrame(() => {
    const el = spot === 'plRustH' ? document.getElementById('plPrefs') : spot ? document.getElementById(spot) : null;
    if (el) { reveal(el); (el.closest('.srow') ?? el).scrollIntoView({ block: 'start' }) }
    else openGroup(g);
  });
  // A leave row of another band switched here: start it now.
  const q = new URLSearchParams(location.search);
  if (q.has('vertrek')) { history.replaceState(history.state, '', location.pathname + '#vertrekken'); leaveHere() }
}

/** Every row of Instellingen in the search (places.ts), with its group. */
function places(): Place[] {
  const P = (...p: string[]) => [t('rail.ik'), t('menu.settings'), ...p].join(' → ');
  const [grepen, blad, akkoorden, podium, penGroup, listen] = settingsList();
  const fields = ([section, fields]: [string, Field[]], g: string, hash: GroupId): Place[] => fields.map(([k, label, opts, hint]) => ({
    title: label, where: P(g, section), href: '/ik/instellingen#' + hash, at: `#ikSettings [data-field="${k}"]`,
    words: [Array.isArray(opts) ? opts.map(o => o[1]).join(' ') : '', hint ?? '', k].join(' '),
  }));
  const own = (title: string, g: GroupId, at: string, words: string): Place => ({ title, where: P(groupInfo(g).title), href: '/ik/instellingen#' + g, at, words });
  return [
    // The four tabs themselves (P0-30, S97 §4).
    ...setTabs(state()).map(x => ({ title: x.label, where: [t('rail.ik'), t('menu.settings')].join(' → '), href: '/ik/instellingen#' + x.id, words: x.label })),
    ...[grepen, blad, akkoorden].flatMap(x => fields(x, t('set.gMuziek'), 'muziek')),
    // Weergave shows its first rows without a small heading; Pen has one.
    ...fields(podium, t('set.gWeergave'), 'weergave').map(p => ({ ...p, where: P(t('set.gWeergave')) })),
    ...(showPen(penGroup) ? fields(penGroup, t('set.gWeergave'), 'weergave') : []),
    { title: t('set.sheetRow'), where: [t('rail.liedjes'), uiText('uiIk.opmaak')].join(' → '), href: '/liedjes?opmaak=scherm', words: SHEET_WORDS },
    ...fields([t('set.gLuisteren'), listen[1]], t('set.gLuisteren'), 'luisteren').map(p => ({ ...p, where: P(t('set.gLuisteren')) })),
    own(t('lang.h'), 'weergave', '#langField', 'taal language vertaling'),
    own(t('set.whereRow'), 'meldingen', '[data-row=soorten]', uiText('uiIk.watKomtWaarMeldingenSoorten')),
    own(t('set.notifyRow'), 'hier', '[data-row=notify]', uiText('uiIk.meldingenOpDitApparaatNotificaties')),
    own(t('set.gOwnDevice'), 'dit-apparaat', '[data-row=own]', `${t('set.deviceOnly')} ${t('set.deviceTag')}`),
    own(t('account.devicesH'), 'apparaten', '[data-row=devices]', 'pushdienst apparaten meldingen'),
    own(uiText('uiIk.bandgesprekkenStil'), 'bandmeldingen', '[data-row=talkmute]', uiText('uiIk.stilDempenMuteKanaalBand')),
    own(t('set.remindersRow'), 'bandmeldingen', '[data-row=reminders]', uiText('uiIk.herinneringenHerinnerenStemmenBeschikbaarheid')),
    own(uiText('uiIk.rustEnWeekoverzicht'), 'meldingen', '[data-row=pleinrust]', uiText('uiIk.pleinenRustStilleUrenWeekoverzicht')),
    own(t('set.signinRow'), 'account', '#signinH', uiText('uiIk.passkeyWachtwoordGebruikersnaamInloggen')),
    own(t('set.linkRow'), 'account', '[data-row=link]', uiText('uiIk.koppelenKoppelcodeTweeAccounts')),
    own(pairRow.label(), pairRow.group, `[data-row=${pairRow.id}]`, uiText('uiIk.anderApparaatInloggenKoppelenGoedkeuren')),
    own(t('set.test'), 'dit-apparaat', '[data-ik=pedal]', 'pedaal pedal testen'),
    own(uiText('uiIk.mijnGegevensDownloaden'), 'gegevens', '#aExport', 'download export zip gegevens'),
    own(uiText('uiBeheer.accountVerwijderen'), 'gegevens', '#aDelete', uiText('uiIk.accountVerwijderenOpzeggen')),
    own(t('set.gLeave'), 'vertrekken', '#ikDanger', uiText('uiIk.vertrekkenUitDeBandUit')),
  ];
}

export function initIk() {
  installStaffCss();
  document.head.append(Object.assign(document.createElement('style'), { textContent: TUNER_CSS }));
  registerPlaces(places);
  initAccount();
  initPrivacy(() => active() && tab === 'instellingen');
  const root = $('ikSettings');
  const redraw = () => { if (active() && tab === 'instellingen') drawSettings() };
  initProfile(root);
  initInstall(root);
  wireLanguage(root);
  wireNotify(root, redraw, refreshAccount);
  wireMomentSwitch(root, redraw);
  wireHelpSwitch(root, redraw);
  wireSpotify(root, redraw);
  wireReminders(root, redraw, refreshTalk);
  wireTalkMute(root, redraw);
  root.addEventListener('input', e => {
    const el = e.target as HTMLElement;
    if (el.id === 'ikFilter') { runFilter((el as HTMLInputElement).value); return }
    const r = el.closest<HTMLInputElement>('[data-range]');
    if (!r) return;
    r.nextElementSibling!.textContent = Math.round(+r.value * 100) + '%';
    setSetting(r.dataset.range as keyof Settings, +r.value as never);
  });
  root.addEventListener('keydown', e => {
    const f = e.target as HTMLInputElement;
    if (f.id === 'ikFilter' && e.key === 'Escape' && f.value) { e.stopPropagation(); f.value = ''; runFilter('') }
  });
  root.addEventListener('change', e => {
    const c = (e.target as HTMLElement).closest<HTMLInputElement>('[data-devonly]');
    if (c) { setDeviceOnly(c.dataset.devonly as keyof Settings, c.checked); toast(t(c.checked ? 'set.nowDeviceOnly' : 'set.followsAccount'), 3000) }
    if ((e.target as HTMLElement).matches('[data-range]')) (e.target as HTMLElement).blur();
    const ins = (e.target as HTMLElement).closest<HTMLSelectElement>('.ikinst select');
    // Empty: Volgt wat je speelt (drops this band's own choice; signed in only).
    if (ins && (ins.value || app.me && !('instrument' in device))) setSetting('instrument', ins.value);
  });
  root.addEventListener('click', async e => {
    const el = e.target as HTMLElement;
    const u = el.closest<HTMLElement>('[data-unfold]');
    if (u) { toggleRow(u); return }
    if (el.closest('#ikInstFollow')) { setSetting('instrument', ''); toast(t('set.instFollowing'), 3000, 'nod'); return }
    const st = el.closest<HTMLAnchorElement>('.iksettabs a[data-settab]');
    if (st && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const path = '/ik/instellingen#' + st.dataset.settab;
      if (here() + location.hash !== path) history.pushState(null, '', path);
      openTab(st.dataset.settab as TabId);
      openGroup(null);
      return;
    }
    const j = el.closest<HTMLAnchorElement>('[data-jump]');
    if (j && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const g = (j.dataset.jump || null) as GroupId | null;
      const path = '/ik/instellingen' + (g ? '#' + g : '');
      if (here() + location.hash !== path) history.pushState(null, '', path);
      openGroup(g);
      return;
    }
    if (el.closest('[data-search-all]')) { e.preventDefault(); openSearch(($('ikFilter') as HTMLInputElement).value); return }
    const lv = el.closest<HTMLElement>('[data-leave]');
    if (lv) {
      const slug = lv.dataset.leave!;
      if (slug === band()) leaveHere(); else switchTo(slug, '/ik/instellingen?vertrek=1#vertrekken');
      return;
    }
    if (dataRightsClick(el)) return;
    const b = el.closest<HTMLElement>('[data-set]');
    if (b) {
      const k = b.dataset.set as keyof Settings, v = b.dataset.v!;
      const cur = settings[k];
      // Back to Automatisch: the bar keeps what it shows now (S97 V1, nothing moves under the thumb).
      if (k === 'bar3' && !v && settings.bar3) setSetting('bar3Shown', bar3());
      setSetting(k, (typeof cur === 'boolean' ? v === 'true' : typeof cur === 'number' ? +v : v) as never);
      return;
    }
    const a = el.closest<HTMLButtonElement>('[data-ik]');
    if (a?.dataset.ik === 'pedal') openPedal();
    // Anders op dit apparaat → Bekijken: the filter shows what applies only here (Esc clears it).
    if (a?.dataset.ik === 'hereOnly') { const f = $('ikFilter') as HTMLInputElement; f.value = t('set.deviceTag'); runFilter(f.value); f.focus(); return }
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
      if (autoOn() && offlineReady()) toast(t('set.offlineReady'), 5000, 'nod');
    }
    if (a?.dataset.ik === 'widths') {
      const w = load<Record<string, number>>('akkoord.widths', {});
      for (const k of Object.keys(w)) document.documentElement.style.removeProperty(k);
      store('akkoord.widths', {});
      dispatchEvent(new Event('resize'));
      toast(t('set.widthsBack'), 3000);
    }
  });
  on('settings', redraw);
  // The first pen on this device (main.ts): the Pen rows appear.
  addEventListener('akkoord-pen', redraw);
  // A link that only changes the address's group or tab (#meldingen, #veilig) on this page.
  addEventListener('hashchange', () => {
    if (!active() || tab !== 'instellingen') return;
    const [g, , tb] = fromLocation(null);
    if (tb) openTab(tb);
    openGroup(g);
  });
  onOfflineChange(() => { const el = document.getElementById('ikOff'); if (el) el.innerHTML = offlineSummary() });
  onSync(() => { const s = document.getElementById('ikSync'); if (s) s.innerHTML = syncLine() });
  on('me', () => {
    if (active()) { quiet = true; try { showIk(tab) } finally { quiet = false } }
    // The avatar menu's own-job rows (W27) need the overview's answer before it opens.
    else if (app.me) setTimeout(() => void loadDoors(), 1500);
  });
  // The profile redraws the changed controls itself. A second fetch here could replace a focused role picker.
}
