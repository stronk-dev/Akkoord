import { manageSeats } from './crewseats.ts';
import { bandReadonly } from './bandgate.ts';
import { locale, localizeLabel, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Band: the band as a whole (UX §4ad, U40d). Header (logo, name, bio) and tabs:
//   /band                    Overzicht    tiles (bandoverzicht.ts): Klaar voor {dag}?, Leden (the faces), Dit jaar,
//                                         Releases and Plan en opslag; then #kroniek: the band's timeline (lineup.ts)
//   /band/leden              Leden        #wacht (departures, In memoriam, requests, approvals, reclaims),
//                                         #ledenlijst with #uitnodigen, #links (active links, Iemand zoeken),
//                                         #bezetting (Wie speelt wat), #vastecrew, #afspraken (Bandregels)
//                                         and #leerlijst (lineup.ts)
//   /band/bandpagina         Bandpagina   everything others see: #kanaal (the way to the band's channel,
//                                         kanaal.ts), #uitgaven (releases.ts), the band page edited in
//                                         place (bandpage.ts; #overdeband is its hero: logo, photo, bio) and #gevonden (bandgids, repertoire overlap,
//                                         Boekbaar); the monthly parts first
//   /band/pot                Pot          the band's money as a ledger (pot.ts; lid and invaller)
//   /band/podiumplan         Podiumplan       stage plot and input list (plot.ts; lid and invaller)
//   /band/spullen            Spullen      equipment and loans (gear.ts, lid only)
//   /band/instellingen       Instellingen the row pattern of Ik (settingsui.ts) in five groups: Band,
//                                         Toegang, Plan en gebruik, Je gegevens, Ingrijpend
// On a phone (up to 700 px, U92) the tab strip gives way to a section list on
// /band, under the readiness line: one row per tab with a live summary (seclist.ts,
// the summaries in bandoverzicht.ts); a section opens with a back row to /band.
// The old tabs and anchors keep working: /band/kroniek, /band/afspraken and
// /band/leerlijst open their parent tab scrolled to the section,
// /band/podium redirects to Podiumplan, and an anchor whose section moved (#bPageBox,
// #uitgaven, #bandgids, #boekbaar) opens the tab it lives on now.
// Everything personal (my profile, settings, account) lives under Ik (ik.ts).
// Slots for the band directory (city, style, "vindbaar in de bandgids") are
// marked data-slot. Membership tiers (Lid / Invaller / Aanhang, store/tiers.go):
// a pill on every member, a lid changes it in the member's card from Leden (a raise waits for a
// second lid, links.ts shows the approvals), invites pick a tier.

import { t as titleText } from './i18n.ts';
import { showGear, initGear } from './gear.ts';
import { showNeedsProfile } from './needs.ts';
import { refreshReclaims, redrawReclaims, startReclaim, refreshOtherSeats, redrawOtherSeats } from './reclaim.ts';
import { startSeatClaim, addSeat } from './seatclaim.ts';
import { secListHtml, secBackHtml, setSums, secPhone, type SecRow } from './seclist.ts';
import { $, esc, api, app, emit, toast, on, arm, copy, onCtx, inspector, nav, bp, tier, tierPill, tierLabel, TIER_NAME, TIER_HINT, full, fitTabs, closeInspector, inspectorOpen, type Tier, type TierLabel, type CtxItem, may } from './core.ts';
import { initAccess, enterCode, refreshAccess, openApprovals, setSecondLid, redrawJoined } from './links.ts';
import { row, group, jumpList, toggleRow, settingsCss, type Group } from './settingsui.ts';
import { icon } from './icons.ts';
import { showStats, hideStats } from './stats.ts';
import { showPlot, hidePlot } from './plot.ts';
import { goStats } from './played.ts';
import { directorySettings, saveDirectory } from './talkview.ts';
import { bandRepertoire } from './repertoire.ts';
import { bandPlanPane, planLine } from './bandplan.ts';
import { avatar, avatarColor, initials, rememberAvatars } from './avatar.ts';
import { onLive, onPresence, presence } from './live.ts';
import { bandChannel } from './kanaal.ts';
import { showBandPage, initBandPage, fillFacts, fillState } from './bandpage.ts';
import { startRelease, showOwnReleases, initOwnReleases } from './releases.ts';
import { showPot } from './pot.ts';
import { boekbaarSettings } from './boekbaar.ts';
import { ledenPrikbord } from './prikbord.ts';
import { bandLineupPane } from './lineupedit.ts';
import { ledenExtras, leerlijstPane, afsprakenPane, kroniekPane, rustPane, memberLineupItems } from './lineup.ts';
import { closePane } from './bandclose.ts';
import { movePane } from './movepane.ts';
import { messageBandmate } from './gesprek.ts';
import { spoor } from './spoor.ts';
import { motion } from './staff.ts';
import { overviewTiles, readyPointer, ledenSum, potSum, podiumSum, gearSum, paginaSum, instSum, type BandOverzicht } from './bandoverzicht.ts';
import { tile, tiles, style as tileStyle } from './tiles.ts';
import { afspraakPath } from './afspraakpure.ts';
import { PHONE } from './widths.ts';

export interface Member { id: number; name: string; avatar?: number; roles?: string[]; usual?:string[]; joined?: number; tier?: Tier; invaller_until?: string; invaller_after?: 'aanhang' | 'oud-lid'; memoriam?: boolean; /** the coach label on the invaller tier (DESIGN §10.2 "Coach") */ coach?: boolean; /** nobody signs in as this seat yet (an imported band, V12) */ seat?: boolean }
/** The member's tier as Leden shows it: Coach for an invaller with the coach label. */
const labelOf = (m: Member): TierLabel => tierLabel(m.tier, m.coach);
/** The quiet mark by the name of someone in memoriam (DESIGN §10.2d). */
let memoriamMark: string;
localizeLabel(() => { memoriamMark = `<span class="small mmem" data-memoriam data-tip="${uiAttribute('uiBand.tweeLedenZettenDezeNaam')}">in memoriam</span>` });
interface Band { id: number; name: string; bio: string; logo?: number; second_lid?: boolean; /** E95: band or solo (Solo of duo), and the active lids now */ kind?: 'band' | 'solo'; lids?: number }
export type BandTab = 'overzicht' | 'leden' | 'bandpagina' | 'instellingen' | 'pot' | 'podium' | 'spullen';
const TAB_TITLE: Record<BandTab, string> = {
  overzicht: 'rail.band', leden: 'bandtab.leden', bandpagina: 'bandtab.bandpagina',
  instellingen: 'bandtab.instellingen', pot: 'bandtab.pot', podium: 'bandtab.podium', spullen: 'bandtab.spullen',
};
const tabTitle = (tab: BandTab) => titleText(TAB_TITLE[tab]);
/** Instellingen: the groups, and the anchors that open one (with the row to unfold). */
type SetGroup = 'band' | 'toegang' | 'plan' | 'gegevens' | 'ingrijpend';
const SET_AT: Record<string, [SetGroup, string?]> = {
  band: ['band'], bandnaam: ['band', 'bandnaam'], soort: ['band', 'soort'], toegang: ['toegang'], nieuweLeden: ['toegang', 'nieuweleden'],
  plan: ['plan', 'plan'], gegevens: ['gegevens'], exporteren: ['gegevens'], verhuizen: ['gegevens'], ingrijpend: ['ingrijpend'], rusten: ['ingrijpend'], opheffen: ['ingrijpend'],
};
/** The sections of a tab: an anchor opens the tab it lives on (old URLs and moved sections land there). */
const SECTION_TAB: Record<string, BandTab> = {
  kroniek: 'overzicht', bReady: 'overzicht',
  vastecrew:'leden', wacht: 'leden', ledenlijst: 'leden', uitnodigen: 'leden', links: 'leden', afspraken: 'leden', leerlijst: 'leden',
  kanaal: 'bandpagina', overdeband: 'bandpagina', bPageBox: 'bandpagina', uitgaven: 'bandpagina', gevonden: 'bandpagina', bGids: 'bandpagina', bandgids: 'bandpagina', boekbaar: 'bandpagina',
  ...Object.fromEntries(Object.keys(SET_AT).map(k => [k, 'instellingen' as BandTab])),
};
const OLD_ROUTE = /\/band\/(kroniek|afspraken|leerlijst|podium)\/?$/;
const tabPath = (t: BandTab) => t === 'overzicht' ? '/band' : t === 'podium' ? '/band/podiumplan' : t === 'pot' ? '/band/geld' : '/band/' + t;
/** The current URL with the Band tab swapped (keeps the /b/{slug} prefix). */
const withTab = (t: BandTab) => location.pathname.replace(/\/band(\/[a-z]+)?\/?$/, tabPath(t));

let members: Member[] = [];
let band: Band | null = null;
let tab: BandTab = 'overzicht';
let section = ''; // the section to scroll to once its tab has loaded (kroniek, afspraken, leerlijst)
let kronAll = false; // the whole Kroniek, not only the latest entries
let ov: BandOverzicht | null = null; // Overzicht's figures (GET /api/band/overzicht), players only
let ovSeq = 0;
const NEW_DAYS = 7; // members in their first week get a "nieuw" badge
const open = () => $('vBand').classList.contains('active');

const podium = () => document.getElementById('bPodium');

/** Counts the jump list's taps: a group the person opened while the panes loaded is kept (no reset by showBand). */
let jumped = 0;
export async function showBand(t: BandTab | 'profiel' | 'statistiek' | 'podiumplan' | 'kroniek' | 'afspraken' | 'leerlijst' = 'overzicht') {
  const pod = podium(), jumps = jumped;
  if (t === 'statistiek') { if (pod) hidePlot(pod); await showStats($('vBand')); document.title = 'Statistiek · Akkoord'; return }
  // The old tabs: the parent tab at its section, under the new URL.
  if (OLD_ROUTE.test(location.pathname)) {
    const old = OLD_ROUTE.exec(location.pathname)![1];
    const to = old === 'podium' ? tabPath('podium') : tabPath(SECTION_TAB[old]);
    history.replaceState(null, '', location.pathname.replace(OLD_ROUTE, to) + location.search + (old === 'podium' ? location.hash : '#' + old));
  }
  let tt: BandTab = t === 'profiel' ? 'overzicht' : t === 'podiumplan' ? 'podium' : SECTION_TAB[t] ?? t as BandTab;
  const hash = location.hash.slice(1);
  // A section that moved to another tab (/band#bPageBox, /band/instellingen#bandgids): that tab.
  if (SECTION_TAB[hash] && SECTION_TAB[hash] !== tt) { tt = SECTION_TAB[hash]; history.replaceState(null, '', withTab(tt) + location.search + location.hash) }
  section = SECTION_TAB[hash] === tt ? hash : '';
  if (section === 'kroniek') kronAll = true;
  hideStats($('vBand'));
  tab = tt;
  document.title = tabTitle(tt) + ' · Akkoord';
  draw();
  if (tt === 'spullen' && document.getElementById('bGear')) { void showNeedsProfile($('bNeeds')); showGear($('bGear')) }
  if (tt !== 'podium' && pod) hidePlot(pod);
  if (tt === 'pot' && document.getElementById('bPot')?.dataset.bound) showPot($('bPot')); // a fresh pane is started by draw()
  if (tt === 'podium' && podium()) { await showPlot(podium()!); document.title = tabTitle('podium') + ' · Akkoord' }
  await load();
  if (tt === 'bandpagina' && document.getElementById('bPageBox')) {
    showBandPage($('bPageBox'));
    if (hash === 'knCompose' || hash === 'knChannel') void openChannel(hash === 'knCompose');
  }
  if (tt === 'bandpagina' && document.getElementById('uitgaven')) await showOwnReleases($('uitgaven'));
  await lineupPane();
  if (tt === 'leden' && tab === tt && open()) {
    // The global search links to an active profile in this band. Resolve
    // it again in the freshly loaded roster, including after a band switch.
    const url = new URL(location.href), id = Number(url.searchParams.get('lid'));
    if (id > 0) {
      const since = url.searchParams.get('stil') ?? '';
      url.searchParams.delete('lid'); url.searchParams.delete('stil');
      history.replaceState(history.state, '', url);
      const profile = members.find(m => m.id === id);
      // From a Stil geworden notice (store/drift.go): the card says so and offers what a lid can do.
      quietOf = profile && /^\d{4}-\d{2}-\d{2}$/.test(since) ? { id, since } : null;
      if (profile) memberPanel(profile, quietOf ? '[data-quiet-ask]' : undefined);
    }
  }
  const release = tt === 'bandpagina' && /^release-(\d+)$/.exec(hash);
  if (release && tab === tt && open() && location.hash === '#' + hash && may('beheer')) {
    const row = document.getElementById('bRelease-' + release[1]);
    if (row) row.focus({ preventScroll: true });
    else toast(titleText('publish.unavailable'));
    toSection(row?.id ?? 'uitgaven');
  } else if (section && open()) { if (tt === 'instellingen') settingsAt(section); else toSection(section); section = '' }
  else if (tt === 'instellingen' && open() && jumped === jumps) settingsAt(''); // a tap on a group meanwhile wins
}

/** Scroll the Band view to a section once it has content, and again while
 *  the page above it still settles (the band page, the gallery) for about a
 *  second, unless the person scrolls themselves. */
function toSection(id: string) {
  const v = $('vBand'), el = document.getElementById(id);
  if (!el) return;
  let mine = false, last = -1;
  const stop = () => { mine = true };
  const opts = { passive: true, once: true } as const;
  for (const t of ['wheel', 'touchstart', 'keydown', 'pointerdown']) v.addEventListener(t, stop, opts);
  const go = () => {
    if (mine || !open() || el.hidden) return;
    const top = el.getBoundingClientRect().top - v.getBoundingClientRect().top;
    if (Math.abs(top) > 2 && top !== last) { el.scrollIntoView({ block: 'start' }); last = el.getBoundingClientRect().top - v.getBoundingClientRect().top }
  };
  const ro = new ResizeObserver(go);
  ro.observe($('bBand'));
  go();
  const t0 = performance.now();
  const tick = () => { go(); if (!mine && performance.now() - t0 < 1200) requestAnimationFrame(tick); else { ro.disconnect(); for (const t of ['wheel', 'touchstart', 'keydown', 'pointerdown']) v.removeEventListener(t, stop) } };
  requestAnimationFrame(tick);
}

const KRON_SHOWN = 8; // Overzicht shows the latest entries of the Kroniek, Alles tonen the rest

/** The sections drawn by lineup.ts: they load their own data when shown. */
async function lineupPane() {
  if (!app.me || !open()) return;
  if (tab === 'overzicht') await Promise.all([loadOverview(), kroniekPane($('bKron'), kronAll ? 0 : KRON_SHOWN), loadSums()]);
  if (tab === 'instellingen') await Promise.all([rustPane($('rustBox')), closePane($('closeBox')), movePane(document.getElementById('moveBox'))]);
  if (tab === 'leden') await Promise.all([manageSeats(document.getElementById('bCrewSeats')), ledenExtras($('lnExtras')), afsprakenPane($('bAgree')), bandLineupPane(document.getElementById('bLineup'), may('beheer'), id => {
    const member = members.find(m => m.id === id);
    if (member) memberPanel(member);
  }, () => void showBand("leden")),
    leerlijstPane($('bLearn'), members, +(new URLSearchParams(location.search).get('voor') ?? 0))]);
}

/** Overzicht's figures: readiness, the year and the lid's tiles (bandoverzicht.go). */
async function loadOverview() {
  const me = app.me, seq = ++ovSeq;
  if (!me || !full()) { ov = null; return }
  const r = await api<BandOverzicht>('GET', '/api/band/overzicht', undefined, true);
  if (seq !== ovSeq || app.me?.id !== me.id) return;
  ov = r.ok ? r.j : null;
  draw();
}

async function load() {
  const me = app.me;
  if (!me) return;
  const [ms, b] = await Promise.all([api<Member[]>('GET', '/api/members'), api<Band>('GET', '/api/band')]);
  if (app.me?.id !== me.id) return;
  if (ms.ok) { members = ms.j; rememberAvatars(members) }
  if (b.ok) { band = b.j; setSecondLid(!!band.second_lid) }
  draw();
  refreshOtherSeats();
  if (tab === 'leden') { refreshReclaims(); const pk = document.getElementById('lnPrikbord'); if (pk) ledenPrikbord(pk) }
}

/** Logo: the uploaded picture, else the band's initials on a colour of its own. */
export function bandLogo(b: { id: number; name: string; logo?: number }, size: number) {
  if (b.logo) return `<img class="blogo" src="${bp('/api/band/logo')}?v=${b.logo}" alt="" width="${size}" height="${size}" style="--s:${size}px" decoding="async" draggable="false">`;
  return `<span class="blogo" aria-hidden="true" style="--s:${size}px;--av:${avatarColor(-b.id)};font-size:${Math.round(size * 0.38)}px">${esc(initials(b.name))}</span>`;
}

const online = () => new Set(presence().filter(h => h.state !== 'left').map(h => h.member)); // a hidden tab still counts, net nog hier does not
const isNew = (m: Member) => !!m.joined && Date.now() / 1000 - m.joined < NEW_DAYS * 86400;
const date = (s: number) => new Date(s * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });

function roleText(m:Member){
  if(!m.roles?.length)return uiText('firstday.noRoles');
  const fixed=m.usual??m.roles;
  const occasional=m.roles.filter(s=>!fixed.includes(s));
  return [esc(fixed.join(', ')),occasional.length?`${uiText('uiBand.kanOok')} `+esc(occasional.join(', ')):''].filter(Boolean).join(' · ');
}

/** The faces in Overzicht's Leden tile: name, presence, tier pill and nieuw; the roles live in Leden. */
function gallery(id: number) {
  const on = online();
  return members.map(m => `<li class="mcard" data-mid="${m.id}" tabindex="0" aria-label="${esc(m.name)}${m.roles?.length ? ', ' + esc(m.roles.join(', ')) : ''}">
    <span class="mav">${avatar(m, 44)}${on.has(m.id) ? `<i class="ondot" data-tip="${m.id === id ? uiText('uiBand.jij') : esc(m.name)} ${uiAttribute('uiBand.heeftAkkoordNuOpen')}"></i>` : ''}</span>
    <b>${esc(m.name)}${m.id === id ? ` <span class="small">${uiText('firstcard.me')}</span>` : ''}</b>
    ${m.memoriam ? memoriamMark : tierPill(labelOf(m))}
    ${isNew(m) ? `<span class="badge">${uiText('plays.new')}</span>` : ''}
  </li>`).join('');
}

/** Leden's rows (U81): one tap target each, the face, name, roles, presence and the tier as a word.
 *  The row opens the member's card (memberPanel), where the actions live; long press or right click gives the same as a menu. */
function memberRows(id: number) {
  const on = online();
  return members.map(m => `<li data-mid="${m.id}"><button type="button" class="mem" data-person="${m.id}" aria-label="${esc(m.name)}${m.id === id ? ` ${uiText('firstcard.me')}` : ''}: profiel en acties">${avatar(m, 32)}<span><span class="mname"><b>${esc(m.name)}</b>${m.id === id ? `<span class="small">${uiText('firstcard.me')}</span>` : ''}${isNew(m) ? `<span class="badge">${uiText('plays.new')}</span>` : ''}</span>
      <span class="small mroles">${rolesLine(m, on)}</span></span>
    <span class="mtier" data-slot="tier">${tierWord(m)}</span>${icon('right')}</button></li>`).join('');
}

/** Presence changed: patch each row's line in place, so a tap that is landing on a row is never lost to a redraw. */
function presenceRows() {
  const on = online();
  for (const li of document.querySelectorAll<HTMLElement>('#bLeden .members li[data-mid]')) {
    const m = members.find(x => x.id === +li.dataset.mid!), line = li.querySelector('.mroles');
    if (m && line) line.innerHTML = rolesLine(m, on);
  }
}

/** A row's second line: an unclaimed seat says so first (V12), then the roles and presence. */
const rolesLine = (m: Member, on: Set<number>) => (m.seat ? `<span class="mseat" data-seat="${m.id}">${uiText('seat.label')}</span> · ` : '') + roleText(m) + (on.has(m.id) ? ' · online' : '');

/** The tier as a word on the row: the pill (Lid too), an invaller's end date, a raise that waits. */
function tierWord(m: Member) {
  if (m.memoriam) return memoriamMark;
  const t = m.tier ?? 'lid', l = labelOf(m), asked = openApprovals().find(a => a.member === m.id);
  const wait = asked && !asked.joining ? ` <span class="small" data-tip="${uiAttribute('uiBand.wachtOpEenTweedeLid')}">→ ${esc(TIER_NAME[tierLabel(asked.tier, asked.coach)].toLowerCase())}?</span>` : '';
  const text = (t === 'invaller' || t === 'wacht') ? untilText(m) : '';
  return `<span data-tier-of="${m.id}" data-value="${l}">${tierPill(l, true)}</span>${text ? `<span class="small muntil" data-until="${m.id}">${esc(text)}</span>` : ''}${wait}`;
}

// ---------- an invaller until a date (store/invallerend.go) ----------
let untilOpen = 0; // the member whose end date form is open
const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: d.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric' });
const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const untilText = (m: Member) => m.invaller_until ? `t/m ${shortDay(m.invaller_until)}, daarna ${m.invaller_after === 'oud-lid' ? 'oud-lid' : 'aanhang'}` : '';

/** In the card: for a lid, the button that opens the end date form of an invaller. */
function untilControl(m: Member) {
  if (!may('beheer') || m.tier !== 'invaller') return '';
  const text = untilText(m);
  return `<button type="button" class="sm muntil" data-until-of="${m.id}" aria-expanded="${untilOpen === m.id}" data-tip="${esc(uiText('uiBand.totWanneerSpeeltMee', { name: m.name }))}">${icon('calendar')} ${text ? esc(text) : uiText('uiBand.einddatum')}</button>`;
}

/** The form in an invaller's card: the last day and what they become afterwards. */
function untilForm(m: Member) {
  const after = m.invaller_after ?? 'aanhang';
  return `<form class="muntilform" data-until-form="${m.id}">
    <label class="small" for="untilDate">${uiText('uiBand.laatsteDagAlsInvaller')}</label>
    <input type="date" id="untilDate" name="until" required min="${localDay()}" value="${esc(m.invaller_until ?? '')}">
    <fieldset class="tiersel"><legend class="small">${uiText('uiAgenda.daarnaIs')} ${esc(m.name)}</legend>
      <label><input type="radio" name="after" value="aanhang"${after === 'aanhang' ? ' checked' : ''}><b>${uiText('gigsub.fan')}</b><span class="small">${uiText('uiBand.blijftErbijHetKanaalAanhang')}</span></label>
      <label><input type="radio" name="after" value="oud-lid"${after === 'oud-lid' ? ' checked' : ''}><b>${uiText('gigsub.former')}</b><span class="small">${titleText('terms.leaveBrief')}</span></label>
    </fieldset>
    <p class="small">${uiText('uiBand.totEnMetDieDag')} ${esc(m.name)} ${uiText('uiBand.meeDeDagErnaNiet')} ${esc(m.name)} ${uiText('uiBand.enDeLedenEenMelding')}</p>
    <div class="row"><button class="pri sm">${uiText('firstcard.save')}</button>${m.invaller_until ? `<button type="button" class="sm" data-until-clear>${uiText('uiBand.geenEinddatum')}</button>` : ''}<button type="button" class="sm" data-until-cancel>${uiText('firstsub.cancel')}</button></div>
  </form>`;
}

async function saveUntil(id: number, until: string, after: string) {
  const m = members.find(x => x.id === id);
  const r = await api<{ until: string; after: string }>('PUT', `/api/members/${id}/invaller`, { until, after });
  if (!r.ok) { toast(r.j?.date ? uiText('uiBand.kiesEenDagVanafVandaag') : uiText('firstchannel.saveError'), 5000, 'shake'); return }
  untilOpen = 0;
  if (m) {
    m.invaller_until = r.j.until || undefined; m.invaller_after = (r.j.until ? r.j.after : undefined) as Member['invaller_after'];
    toast(r.j.until ? `${m.name} speelt mee tot en met ${longDay(r.j.until)}; daarna ${r.j.after === 'oud-lid' ? 'oud-lid' : 'aanhang'}.` : `${m.name} ${uiText('uiBand.isInvallerZonderEinddatum')}`, 5000, 'nod');
  }
  await refreshMembers(true);
}

/** In the card: for a lid a segmented chip to change the tier; otherwise nothing (the pill is in the head). */
function tierControl(m: Member) {
  const t = labelOf(m), asked = openApprovals().find(a => a.member === m.id);
  if (m.memoriam || !may('beheer') || t === 'wacht' || t === 'oud-lid') return '';
  const wait = asked && !asked.joining ? `<p class="small" data-tip="${uiAttribute('uiBand.wachtOpEenTweedeLid')}">${uiText('uiBand.wordt')} ${esc(TIER_NAME[tierLabel(asked.tier, asked.coach)].toLowerCase())} ${uiText('uiBand.zodraEenAnderLidHet')}</p>` : '';
  return `<h3 id="mTierH">${uiText('uiBand.soortLid')}</h3><span class="seg tierseg" role="radiogroup" aria-labelledby="mTierH" data-tier-seg="${m.id}" data-value="${t}">${(['lid', 'invaller', 'coach', 'aanhang'] as TierLabel[]).map(x =>
    `<button type="button" role="radio" class="${x === t ? 'on' : ''}" aria-checked="${x === t}" data-tier="${x}" data-tip="${esc(TIER_HINT[x])}">${TIER_NAME[x]}</button>`).join('')}</span>${wait}`;
}

const TIER_CHOICES: [TierLabel, string][] = uiTable(() => ([
  ['lid', uiText('uiBand.speeltVastMeeEnBeslist')],
  ['invaller', uiText('uiBand.valtInOfSpeeltTijdelijk')],
  ['coach', uiText('tier.coachChoice')],
  ['aanhang', uiText('uiBand.partnersCrewFansHetKanaal')],
]));

async function setTier(id: number, t: TierLabel) {
  const m = members.find(x => x.id === id);
  if (!m || labelOf(m) === t) return;
  const seg = document.querySelector<HTMLElement>(`#inspB [data-tier-seg="${id}"]`);
  seg?.setAttribute('aria-busy', 'true');
  const r = await api('PUT', `/api/members/${id}/tier`, { tier: t });
  seg?.removeAttribute('aria-busy');
  if (r.status === 202) toast(uiText('uiBand.wordtZodraGoedgekeurd', { name: m.name, tier: TIER_NAME[t].toLowerCase() }), 6000, 'nod');
  else if (r.ok) { m.tier = t === 'coach' ? 'invaller' : t; m.coach = t === 'coach'; toast(uiText('uiBand.isNuTier', { name: m.name, tier: TIER_NAME[t].toLowerCase() }), 4000, 'nod') }
  else toast(r.j?.last_lid ? uiText('uiAgenda.deBandHoudtMinstensEen2') : r.j?.pending ? uiText('uiBand.beslisEerstOverDeOpenstaande') : uiText('uiBand.wijzigenLukteNiet'), 5000, 'shake');
  refreshAccess();
  await refreshMembers(true);
}

/** The rows of the phone's section list (U92): the tabs this viewer has, each with its summary. */
function bandRows(): SecRow[] {
  const rows: SecRow[] = [{ tab: 'leden', href: '/band/leden', icon: 'people', name: tabTitle('leden'), sum: ledenLine() }];
  if (full()) rows.push({ tab: 'bandpagina', href: '/band/bandpagina', icon: 'globe', name: tabTitle('bandpagina'), sum: paginaSum(ov?.releases) },
    ...(may('geld') ? [{ tab: 'pot' as BandTab, href: '/band/geld', icon: 'card', name: tabTitle('pot'), sum: sums.pot ?? uiText('uiBand.gagesKostenEnWieWat') }] : []), // a coach sees no money
    { tab: 'podium', href: tabPath('podium'), icon: 'layout', name: tabTitle('podium'), sum: sums.podium ?? uiText('uiBand.opstellingEnInputlijstVoorDe') });
  if (may('beheer')) rows.push({ tab: 'spullen', href: '/band/spullen', icon: 'equipment', name: tabTitle('spullen'), sum: sums.spullen ?? uiText('uiBand.gearEnWieWatLeent') });
  rows.push({ tab: 'instellingen', href: '/band/instellingen', icon: 'sliders', name: tabTitle('instellingen'), sum: instSum(ov?.plan) });
  return rows;
}
/** The header count: who plays in the band, leden and invallers, the same
 *  numbers as the Leden tile (aanhang, wacht, oud-lid and in memoriam are not players). */
const playersLine = () => {
  const n = (t: Tier) => members.filter(m => (m.tier ?? 'lid') === t && !m.memoriam).length;
  const lid = n('lid'), inv = n('invaller');
  return lid + inv ? ledenSum({ lid, invaller: inv, aanhang: 0 }) : '';
};
const ledenLine = () => {
  const n = (t: Tier) => members.filter(m => (m.tier ?? 'lid') === t && !m.memoriam).length;
  return members.length ? ledenSum({ lid: n('lid'), invaller: n('invaller'), aanhang: n('aanhang'), waiting: ov?.waiting }) : '';
};

/** The summaries that need a request of their own, fetched only when the phone's list shows. */
let sums: Partial<Record<'pot' | 'podium' | 'spullen', string>> = {};
let sumsFor = '', sumsAt = 0;
addEventListener('akkoord-tour-cleared', () => { sumsAt = 0 }); // the tour's examples ended (tourmock.ts)
async function loadSums() {
  const me = app.me;
  if (!me || !open() || tab !== 'overzicht' || !secPhone()) return;
  const key = `${me.id}:${me.workspace.id}:${tier()}`;
  if (key !== sumsFor) sums = {};
  else if (Date.now() - sumsAt < 30_000) return;
  sumsFor = key; sumsAt = Date.now();
  const year = new Date().getFullYear();
  const [p, s, g] = await Promise.all([
    may('geld') ? api<{ kas: number; limited?: boolean; balances: { member: number; balance: number }[] }>('GET', `/api/pot?year=${year}`, undefined, true) : null,
    full() ? api<{ body: { items?: unknown[]; inputs?: unknown[] } | null }>('GET', '/api/stageplot', undefined, true) : null,
    may('beheer') ? api<{ items: { retired: boolean; loans: { state: string }[] | null }[] }>('GET', '/api/gear', undefined, true) : null,
  ]);
  if (app.me?.id !== me.id || sumsFor !== key) return;
  if (p?.ok) sums.pot = potSum(p.j, me.id);
  if (s?.ok) sums.podium = podiumSum(s.j.body);
  if (g?.ok) sums.spullen = gearSum(g.j.items ?? []);
  const list = document.getElementById('bSecs');
  if (list) setSums(list, sums);
}

function header(me: NonNullable<typeof app.me>) {
  const b = band ?? { id: me.workspace.id, name: me.workspace.name, bio: '' };
  const land = tab === 'overzicht';
  return `<header class="bhead${land ? '' : ' bsub'}">${bandLogo(b, 88)}<div class="bhtext">
      <h2 id="bName">${esc(b.name)}</h2>
      ${b.bio ? `<p class="bbio">${esc(b.bio)}</p>` : `<p class="small">${uiText('uiBand.nogGeenBeschrijving')} ${tab === 'bandpagina' ? '' : `<a href="/band/bandpagina#overdeband" data-write>${uiText('uiBand.schrijfErEen')}</a>`}</p>`}
      <div class="bslot" data-slot="directory" id="bFacts" hidden></div><!-- region · genres · links (bandpage.ts) -->
      ${playersLine() ? `<span class="small" id="bCount">${playersLine()}</span>` : ''}
    </div></header>
    <nav class="tabs" id="bTabs" aria-label="${esc(tabTitle('overzicht'))}">
      <a href="/band" data-tab="overzicht">${icon('mic')} ${esc(titleText('ik.tabOverzicht'))}</a>
      <a href="/band/leden" data-tab="leden" data-tip="${esc(titleText('bandtab.membersHint'))}">${icon('people')} ${esc(tabTitle('leden'))}<span class="tabn" id="bReqN" hidden></span></a>
      ${full() ? `<a href="/band/bandpagina" data-tab="bandpagina" data-tip="${esc(titleText('bandtab.pageHint'))}">${icon('globe')} ${esc(tabTitle('bandpagina'))}</a>
      ${may('geld') ? `<a href="/band/geld" data-tab="pot" data-tip="${esc(titleText('bandtab.fundHint'))}">${icon('card')} ${esc(tabTitle('pot'))}</a>` : ''}
      <a href="${tabPath('podium')}" data-tab="podium" data-tip="${esc(titleText('bandtab.stageHint'))}">${icon('layout')} ${esc(tabTitle('podium'))}</a>` : ''}
      ${may('beheer') ? `<a href="/band/spullen" data-tab="spullen">${icon('equipment')} ${esc(tabTitle('spullen'))}</a>` : ''}
      <a href="/band/instellingen" data-tab="instellingen" aria-label="${esc(tabTitle('instellingen'))}">${icon('sliders')} ${esc(titleText('menu.settings'))}</a>
    </nav>
    ${secBackHtml('bBack', '/band', tabTitle('overzicht'), tabTitle(tab), land)}
    ${land && full() && ov ? readyLine(ov) : ''}
    ${secListHtml('bSecs', titleText('bandtab.sections'), bandRows(), !land)}`;
}

/** One line to the next gig, whose page holds *Klaar voor {dag}?* (I09). */
function readyLine(ov: BandOverzicht) {
  const p = readyPointer(ov.ready, id => afspraakPath(id));
  return p ? `<p class="bready" id="bReady"><a href="${esc(p.href)}">${icon('calendar')} <span>${esc(p.text)}</span> ${icon('right')}</a></p>` : '';
}

/** Open the band's posts in place, keeping a draft while reading. */
function kanaalPane(me: NonNullable<typeof app.me>) {
  return `<h3 id="kanaalH">${icon('chat')} ${titleText('publish.bandPosts')}</h3>
    <p class="small">${uiText('uiBand.nieuwsVoorJullieAanhangDe')}</p>
    <div class="row">${may('beheer') ? `<button type="button" class="pri sm" id="bPost" aria-controls="bChannelPanel">${icon('send')} ${uiText('publish.announce')}</button>` : ''}
      <button type="button" class="sm" id="bChannel" aria-controls="bChannelPanel">${titleText('publish.seePosts')}</button>
      <button type="button" class="sm" id="bChannelClose" hidden>${uiText('firstcard.close')}</button></div>
    <div id="bChannelPanel" data-band="${me.workspace.id}" hidden></div>`;
}

async function openChannel(write: boolean) {
  const panel = $('bChannelPanel');
  const band = Number(panel.dataset.band);
  panel.hidden = false;
  $('bChannelClose').hidden = false;
  if (!panel.querySelector('#bkChannel') && !panel.dataset.loading) {
    panel.dataset.loading = '1';
    panel.textContent = uiText('uiBand.berichtenLaden');
    await bandChannel(panel,band,true);
    delete panel.dataset.loading;
  }
  if (!panel.isConnected || panel.hidden || tab !== 'bandpagina') return;
  const target = panel.querySelector<HTMLElement>(write ? '#knCompose textarea' : '#bkPosts, #bkNone');
  target?.scrollIntoView({ block: 'center' });
  target?.focus({preventScroll:true});
}

/** Overzicht: the band's tiles (bandoverzicht.ts); the Kroniek follows in its own section.
 *  *Klaar voor …?* is drawn by header(), above the phone's section rows (U99b). */
function overviewPane(me: NonNullable<typeof app.me>) {
  tileStyle();
  const on = online(), n = (t: Tier) => members.filter(m => (m.tier ?? 'lid') === t && !m.memoriam).length;
  // Muziek maken: the band's song loop (moved from Vandaag, P0-24), under *Klaar voor …?*.
  const loop = full() && ov?.loop ? `<div class="tgrid bloop" data-motion="${motion()}" style="grid-template-columns:1fr;margin-bottom:14px">${spoor(ov.loop)}</div>` : '';
  return `${may('beheer')?`<button type="button" class="sm" data-release-start>${icon('send')} ${uiText('rs.start')}</button>`:''}<div id="otherSeats" aria-live="polite" hidden></div>` + loop + tiles(overviewTiles(full() ? ov : null, {
    gallery: gallery(me.id), lid: n('lid'), invaller: n('invaller'), aanhang: n('aanhang'), online: members.filter(m => on.has(m.id)).length,
  }));
}

/** Bandpagina → Over de band: logo and bio, and the form to change them. */
/** Leden (UX §4ad, persona audit 23 Dec): what waits, the members with inviting, links and finding, then who plays
 *  what and the standing crew, then Afspraken and Leerlijst (own sections). R1 opens it to see or invite people. */
function ledenPane(me: NonNullable<typeof app.me>) {
  const lid = may('beheer');
  // Solo of duo (E95): the invite opens on Invaller, for someone hired for a gig.
  const preset: Tier = band?.kind === 'solo' ? 'invaller' : 'lid';
  return `<nav class="jlinks lnjump" aria-label="${uiAttribute('uiBand.naarEenDeelVanLeden')}">
      <a class="btn sm" href="/band/leden#wacht">${uiText('bandset.waiting')}</a>
      <a class="btn sm" href="/band/leden#ledenlijst">${uiText('bandtab.leden')}</a>
      <a class="btn sm" href="/band/leden#links">${lid ? uiText('uiBand.linksEnZoeken') : uiText('uiBand.iemandZoeken')}</a>
      <a class="btn sm" href="/band/leden#bezetting">${uiText('firstday.standing')}</a>
      <a class="btn sm" href="/band/leden#afspraken">${titleText('bandset.rules')}</a>
      <a class="btn sm" href="/band/leden#leerlijst">${uiText('bandset.learn')}</a>
    </nav>
    <section id="wacht" class="lnwacht" aria-labelledby="wachtH" data-tour="wacht"><h3 id="wachtH">${icon('bell')} ${uiText('bandset.waiting')}</h3>
      <div id="lnExtras" class="lnextras" aria-live="polite" hidden></div>
      <div id="requests" aria-live="polite" hidden></div>
      <div id="joined" aria-live="polite" hidden></div>
      <div id="approvals" aria-live="polite" hidden></div>
      <div id="reclaims" aria-live="polite" hidden></div>
    </section>
    <section id="ledenlijst"  aria-labelledby="ledenlijstH"><h3 id="ledenlijstH">${icon('people')} ${uiText('bandtab.leden')}</h3>
    <p class="small">${uiText('uiBand.tikOpIemandVoorHet')}${lid ? uiText('uiBand.soortLidEinddatumVertrekOf') : ''}.</p>
    ${lid ? `<div class="lninv" id="uitnodigen"><div id="lnInvite" data-tour="uitnodigen">
      <div class="lninvrow"><span class="lnplus" aria-hidden="true">${icon('plus')}</span><b id="invLabel">${uiText('uiBand.uitnodigenAls')}</b>
        <span class="seg lninvseg" role="radiogroup" aria-labelledby="invLabel" id="invTier">${TIER_CHOICES.map(([t]) =>
          `<label class="${t === preset ? 'on' : ''}"><input type="radio" name="invTier" value="${t}"${t === preset ? ' checked' : ''}>${TIER_NAME[t]}</label>`).join('')}</span></div>
      <div class="lninvrow lninvfor"><label for="invFor">${uiText('personal.forLabel')}</label>
        <input id="invFor" maxlength="40" autocomplete="off" enterkeyhint="go" placeholder="${uiAttribute('personal.forPlaceholder')}">
        <button class="pri sm" data-b="inv">${icon('link')} ${uiText('gigsub.link')}</button></div>
      <p class="small" id="invForHint">${uiText('personal.forHint')}</p>
      <p class="small lnseat" id="lnSeat"><button type="button" class="lnk" data-b="seat">${icon('user')} ${uiText('seat.addAction')}</button> ${uiText('seat.addHint')}</p>
      <p class="small" id="invHint">${esc(TIER_CHOICES.find(([x]) => x === preset)?.[1] ?? '')}</p>
      ${band?.kind === 'solo' ? `<p class="small" id="invSolo">${uiText('small.inviteSolo')}</p>` : ''}
      <div id="invUntil" class="invuntil"${preset === 'invaller' ? '' : ' hidden'}>
        <label class="small" for="invUntilDate">${uiText('uiBand.speeltMeeTotEnMet')}</label>
        <input type="date" id="invUntilDate" min="${localDay()}">
        <fieldset class="tiersel" id="invAfter"><legend class="small">${uiText('gigsub.after')}</legend>
          <label><input type="radio" name="invAfter" value="aanhang" checked><b>${uiText('gigsub.fan')}</b><span class="small">${uiText('uiBand.blijftErbijAlsAanhangGeen')}</span></label>
          <label><input type="radio" name="invAfter" value="oud-lid"><b>${uiText('gigsub.former')}</b><span class="small">${titleText('terms.leaveBrief')}</span></label>
        </fieldset>
        <p class="small">${uiText('uiBand.leegInvallerZonderEinddatumLater')}</p>
      </div>
      <details class="lninvmore"><summary class="small">${uiText('uiBand.hoeUitnodigenWerkt')}</summary>
        <p class="small">${uiText('personal.howPersonal')}</p>
        <p class="small">${uiText('uiBand.eenUitnodigingIs14Dagen')} ${band?.second_lid
          ? uiText('uiBand.aanhangIsDanMeteenBinnen')
          : uiText('uiBand.danIsIedereenMeteenBinnen')} ${uiText('uiBand.jeEigenApparatenKoppelJe')} <a href="/ik/instellingen#apparaten">${uiText('uiBand.ikInstellingenApparaten')}</a>.</p>
        <p class="small lntoegang" id="lnToegang">${uiText('uiBand.wieLaatIemandToe')} <b>${band?.second_lid ? uiText('bandset.second') : uiText('bandset.one')}</b> · <a href="/band/instellingen#toegang">${uiText('set.change')}</a></p>
      </details>
      <div id="bMsg" class="msgbox" role="status" hidden></div></div></div>` : ''}
    <ul class="members">${memberRows(me.id)}</ul></section>
    <section id="links" aria-labelledby="linksH" data-tour="links"><h3 id="linksH">${icon('link')} ${lid ? uiText('uiBand.linksEnZoeken') : uiText('uiBand.iemandZoeken')}</h3>
    ${lid ? `<div class="lnblock" id="lnLinks"><h4>${uiText('bandset.links')}</h4>
    <p class="small">${uiText('uiBand.uitnodigingenDeellinksEnApparaatcodesDie')}</p>
    <div id="activeLinks"></div></div>` : ''}
    <section id="lnPrikbord" class="lnprik" hidden></section></section>
    <section id="bezetting" aria-labelledby="bezettingH"><h3 id="bezettingH">${icon('people')} ${uiText('firstday.fixedLine')}</h3><div id="bLineup"></div></section>
    ${lid?`<section id="vastecrew" aria-labelledby="crewSeatsHead"><h3 id="crewSeatsHead">${icon('people')} ${uiText('crewSeat.title')}</h3><div id="bCrewSeats"></div></section>`:''}`;
}

/** Instellingen → Toegang: who decides (store/tiers.go). */
function secondLidRow() {
  const on = !!band?.second_lid, alone = band?.lids === 1;
  const opt = (v: boolean, title: string, hint: string) => `<label><input type="radio" name="secondLid" value="${v ? 1 : 0}"${on === v ? ' checked' : ''}><b>${title}</b><span class="small">${hint}</span></label>`;
  return row({ id: 'nieuweleden', label: titleText('bandset.new'), labelId: 'nieuweLeden', value: on ? titleText('bandset.second') : titleText('bandset.one'),
    words: uiText('uiBand.goedkeuringTweedeLidToelatenKeuren'),
    editor: `<fieldset class="tiersel" id="secondLid"><legend class="small">${esc(titleText('bandset.who'))}</legend>
    ${opt(false, titleText('bandset.one'), titleText('bandset.oneHint'))}
    ${opt(true, titleText('bandset.second'), titleText('bandset.secondHint'))}</fieldset>
    ${alone ? `<p class="small" id="secondAlone">${uiText('small.secondAlone')}</p>` : ''}
    <p class="small">${esc(titleText('bandset.limits'))}</p>` });
}

/** Soort (E95): Band, or Solo of duo. A manual choice that only presets the
 *  invite on Invaller (someone hired); every count rule and its words follow
 *  the number of lids. Lids change it; others read it. */
function kindRow() {
  const solo = band?.kind === 'solo', name = uiText(solo ? 'small.kindSolo' : 'small.kindBand');
  if (!may('beheer')) return row({ id: 'soort', label: uiText('small.kindLabel'), value: esc(name), words: 'solo duo band soort', hint: uiText('small.kindRowHint') });
  const opt = (v: 'band' | 'solo') => `<label><input type="radio" name="bandKind" value="${v}"${(v === 'solo') === solo ? ' checked' : ''}><b>${uiText(v === 'solo' ? 'small.kindSolo' : 'small.kindBand')}</b><span class="small">${uiText(v === 'solo' ? 'small.kindSoloHint' : 'small.kindBandHint')}</span></label>`;
  return row({ id: 'soort', label: uiText('small.kindLabel'), value: esc(name), words: 'solo duo band soort',
    editor: `<fieldset class="tiersel" id="bandKind"><legend class="small">${uiText('small.kindLegend')}</legend>${opt('band')}${opt('solo')}</fieldset>
    <p class="small">${uiText('small.kindRowHint')}</p>` });
}

async function saveKind(kind: 'band' | 'solo') {
  const r = await api<Band>('PATCH', '/api/band', { kind });
  if (!r.ok) { toast(uiText('firstday.failedSave'), 5000, 'shake'); draw(); return }
  band = r.j;
  if (app.me) app.me.band_kind = band.kind;
  draw();
}

function nameRow() {
  const name = band?.name ?? app.me?.workspace.name ?? '';
  // Renaming the band is a lid's (PATCH /api/band is lidOnly): an invaller reads the name.
  if (!may('bandnaam')) return row({ id: 'bandnaam', label: titleText('bandset.name'), value: esc(name), words: uiText('uiBand.naamHernoemen'), hint: titleText('bandset.nameMember') });
  return row({ id: 'bandnaam', label: titleText('bandset.name'), value: esc(name), words: uiText('uiBand.naamHernoemen'),
    editor: `<div class="row"><input id="bNameIn" maxlength="60" value="${esc(name)}" aria-label="${esc(titleText('bandset.name'))}"></div>
    <p class="small">${esc(titleText('bandset.nameHint'))}</p>` });
}

function setGroups() {
  const groups: (Group & { id: SetGroup; lid?: boolean })[] = [
    { id: 'band', title: titleText('rail.band'), intro: titleText('bandset.bandIntro') },
    { id: 'toegang', title: titleText('bandset.access'), intro: titleText('bandset.accessIntro'), lid: true },
    { id: 'plan', title: titleText('bandset.plan'), intro: titleText('bandset.planIntro'), lid: true },
    { id: 'gegevens', title: titleText('bandset.data'), intro: titleText('bandset.dataIntro'), lid: true },
    { id: 'ingrijpend', title: titleText('set.gIngrijpend'), intro: titleText('set.gIngrijpendIntro'), danger: true },
  ];
  return groups.filter(g => !g.lid || may('beheer'));
}

/** Instellingen: built once per member and tier; rows that change are filled in by draw(). */
function confPane() {
  settingsCss();
  const groups = setGroups();
  const body: Record<SetGroup, string> = {
    band: '<div id="bgBand"></div>',
    toegang: '<div id="bgToegang"></div><div id="oneLidReq" aria-live="polite" hidden></div>',
    plan: row({ id: 'plan', label: titleText('bandset.currentPlan'), valueId: 'bPlanVal', value: '…', words: uiText('uiBand.opslagRuimteLedenAbonnementMeer'),
      editor: '<div class="bslot" data-slot="plan-settings" hidden></div><!-- bandplan.ts: Plan en gebruik -->' }),
    gegevens: row({ id: 'exporteren', label: titleText('bandset.export'), words: 'export backup download zip verhuizen',
      hint: titleText('bandset.exportHint'),
      action: `<a class="btn sm" id="bExport" href="${bp('/api/band/export')}" download>${icon('download')} ${esc(titleText('bandset.download'))}</a>` })
      + '<div id="moveBox" class="bpane"></div>',
    ingrijpend: '<div id="rustBox" class="bpane"></div><div id="closeBox" class="bpane"></div>',
  };
  return `<div class="ikset bset" id="bSet" data-at="">
    <div class="iksethead"><h2>${esc(titleText('bandset.title'))}</h2></div>
    <div class="iksetbody"><nav class="ikjump" id="bJump" aria-label="${esc(titleText('bandset.title'))}">${jumpList(groups, '/band/instellingen')}</nav>
      <div class="ikgroups" id="bGroups">${groups.map(g => group(g, body[g.id], '', '/band/instellingen')).join('')}</div></div></div>`;
}

// Re-render only what changed: keeps focus, armed buttons and open forms.
function put(el: Element | null, html: string) {
  if (!el || (el as HTMLElement).dataset.html === html) return;
  (el as HTMLElement).dataset.html = html;
  el.innerHTML = html;
}

function draw() {
  const me = app.me, root = $('bBand');
  if (!me) {
    root.innerHTML = `<div class="bout"><akkoord-mascot follow style="width:88px"></akkoord-mascot><h2>${uiText('menu.signedOut')}</h2>
      <p>${uiText('uiBand.jeBentNogNietAangemeld')}</p>
      <p class="small">${uiText('uiBand.alLidMaarUitgelogdOf')} <a href="/ik/account">${uiText('account.restoreH')}</a> ${uiText('uiBand.metJeHerstelcode')}</p>${enterCode}</div>`;
    delete root.dataset.member;
    return;
  }
  const who = `${me.id}:${tier()}`; // the lid-only parts (Instellingen groups, invite) follow the tier
  if (root.dataset.member !== who) {
    root.dataset.member = who;
    bandCss();
    root.innerHTML = `<div id="bHeadBox"></div><div id="bProf" class="bpane"></div>
      <section id="kroniek" class="bpane bsec" aria-labelledby="kroniekH"><h3 id="kroniekH">${icon('calendar')} ${uiText('bandset.history')}</h3><div id="bKron" class="bpane"></div></section>
      <div id="bPageTop" class="bpane"><p class="small bpstate" id="bpState" role="status" hidden></p>
        <nav class="jlinks lnjump" aria-label="${uiAttribute('uiBand.naarEenDeelVanBandpagina')}">
          <a class="btn sm" href="/band/bandpagina#kanaal">${titleText('firstchannel.posts')}</a>
          <a class="btn sm lidonly" href="/band/bandpagina#uitgaven">${titleText('firstchannel.releases')}</a>
          <a class="btn sm" href="/band/bandpagina#bPageBox">${uiText('uiBand.paginaBewerken')}</a>
          <a class="btn sm lidonly" href="/band/bandpagina#bpKitBlk" data-kit-jump hidden>${uiText('uiBand.kitTitle')}</a>
          <a class="btn sm" href="/band/bandpagina#gevonden">${uiText('uiBand.gevondenWorden')}</a>
        </nav>
        <section id="kanaal" class="bsec" aria-labelledby="kanaalH"></section></div>
      <section id="uitgaven" class="bpane bsec" hidden></section>
      <div id="bPageBox" class="bpane"></div>
      <section id="gevonden" class="bpane bsec" aria-labelledby="gevondenH"><h3 id="gevondenH">${icon('search')} ${uiText('uiBand.gevondenWorden')}</h3>
        <p class="small">${uiText('uiBand.hoeAndereBandsEnOrganisatoren')}</p>
        <div id="bGids" class="bslot" data-slot="directory-settings" hidden></div><!-- talkview.ts: band directory listing -->
        <div class="bslot" data-slot="repertoire-settings" hidden></div><!-- repertoire.ts: Repertoire-overlap -->
        <div class="bslot bsec" data-slot="boekbaar-settings" hidden></div><!-- boekbaar.ts: Boekbaar and the band's mediated evenings --></section>
      <div id="bLeden" class="bpane"></div>
      <section id="afspraken" class="bpane bsec" aria-labelledby="afsprakenH"><h3 id="afsprakenH">${icon('check')} ${titleText('bandset.rules')}</h3><div id="bAgree" class="bpane"></div></section>
      <section id="leerlijst" class="bpane bsec" aria-labelledby="leerlijstH" data-empty><h3 id="leerlijstH">${icon('list')} ${uiText('bandset.learn')}</h3><div id="bLearn" class="bpane"></div></section>
      <div id="bConf" class="bpane">${confPane()}</div><div id="bPot" class="bpane"></div><div id="bNeeds" class="bpane"></div><div id="bGear" class="bpane"></div><div id="bPodium" class="bpane"></div>`;
    initBandPage($('bPageBox'));
    initOwnReleases($('uitgaven'));
  }
  put($('bHeadBox'), header(me));
  fillFacts();
  fillState();
  put($('bProf'), overviewPane(me));
  const launch=$('bProf').querySelector<HTMLButtonElement>('[data-release-start]');
  if(launch)launch.onclick=()=>void startRelease(launch);
  put($('kanaal'), kanaalPane(me));
  put($('bLeden'), ledenPane(me));
  redrawCard();
  redrawReclaims();
  redrawJoined(); // Net binnen from its cached list, so a redraw keeps it (links.ts)
  redrawOtherSeats();
  if (!document.activeElement?.matches('#bNameIn')) put(document.getElementById('bgBand'), nameRow() + (band ? kindRow() : ''));
  put(document.getElementById('bgToegang'), may('beheer') ? secondLidRow() : '');
  for (const [k, id] of [['overzicht', 'bProf'], ['overzicht', 'kroniek'], ['bandpagina', 'bPageTop'], ['bandpagina', 'bPageBox'], ['bandpagina', 'gevonden'], ['leden', 'bLeden'], ['leden', 'afspraken'], ['leden', 'leerlijst'], ['instellingen', 'bConf'], ['pot', 'bPot'], ['spullen', 'bNeeds'], ['spullen', 'bGear'], ['podium', 'bPodium']]) $(id).hidden = k !== tab;
  $('uitgaven').hidden = tab !== 'bandpagina' || !may('beheer'); // the band's releases (releases.ts)
  if (tab === 'pot' && !may('geld')) put($('bPot'), `<p class="small" id="bPotCoach">${uiText('coach.noMoney')}</p>`); // a coach opened an old /band/pot link
  else if (tab === 'pot' && !$('bPot').dataset.bound) showPot($('bPot'));
  for (const a of document.querySelectorAll<HTMLAnchorElement>('#bTabs a')) { const on = a.dataset.tab === tab; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current') }
  fitTabs($('bTabs'));
  if (open()) {
    refreshAccess();
    const find = $('gevonden');
    // The band directory listing (also under Scene → Bands) lives on Bandpagina → Gevonden worden.
    const dir = find.querySelector<HTMLElement>('[data-slot="directory-settings"]');
    if (dir && dir.hidden && tab === 'bandpagina') {
      dir.hidden = false;
      // From a moment card (moments.ts): #bandgids lands on the listing.
      directorySettings(dir).then(() => { if (location.hash === '#bandgids') { history.replaceState(null, '', location.pathname); dir.scrollIntoView({ block: 'start', behavior: 'smooth' }); dir.querySelector<HTMLInputElement>('[name=listed]')?.focus({ preventScroll: true }) } });
    }
    const rep = find.querySelector<HTMLElement>('[data-slot="repertoire-settings"]');
    if (rep && rep.hidden && !rep.dataset.bound && tab === 'bandpagina') { rep.dataset.bound = '1'; bandRepertoire(rep) }
    const boek = find.querySelector<HTMLElement>('[data-slot="boekbaar-settings"]');
    if (boek && !boek.dataset.bound && tab === 'bandpagina') {
      boek.dataset.bound = '1';
      // From the planner's Bemiddeling link: #boekbaar lands on it.
      boekbaarSettings(boek).then(() => { if (location.hash === '#boekbaar') boek.scrollIntoView({ block: 'start', behavior: 'smooth' }) });
    }
    const plan = $('bConf').querySelector<HTMLElement>('[data-slot="plan-settings"]');
    if (plan && !plan.dataset.bound && tab === 'instellingen') {
      plan.dataset.bound = '1';
      // From a refusal, a notice or the grace bar: /band/instellingen#plan unfolds the panel.
      bandPlanPane(plan).then(p => { planValue(p); if (location.hash === '#plan' && open() && tab === 'instellingen') settingsAt('plan') });
    }
  }
}

/** The plan row's value: "Basis · 3,2 GB van 20 GB". */
function planValue(p: Awaited<ReturnType<typeof bandPlanPane>>) {
  const v = document.getElementById('bPlanVal');
  if (v) v.textContent = p ? planLine(p) : '';
  const r = document.querySelector<HTMLElement>('#bConf [data-row="plan"]');
  if (r) r.hidden = !p;
}

// ---------- Instellingen: groups, the jump list and anchors ----------
const phone = () => matchMedia(PHONE).matches;

/** Open a group: on a phone as its own page, wider as a scroll to it. */
function openGroup(g: string | null, scroll = true) {
  const set = document.getElementById('bSet');
  if (!set) return;
  set.dataset.at = g ?? '';
  for (const el of set.querySelectorAll<HTMLElement>('.sgroup')) el.classList.toggle('sgat', el.dataset.group === g);
  for (const a of set.querySelectorAll<HTMLAnchorElement>('#bJump a')) a.classList.toggle('on', a.dataset.jump === g);
  if (!scroll) return;
  if (phone()) { $('vBand').scrollTop = 0; return }
  const el = g && set.querySelector<HTMLElement>(`.sgroup[data-group="${g}"]`);
  if (el) el.scrollIntoView({ block: 'start' });
}

/** Land on an anchor of Instellingen: its group, the row unfolded, scrolled there. */
function settingsAt(at: string) {
  const hit = SET_AT[at], g = hit?.[0] ?? null, rowId = hit?.[1];
  const set = document.getElementById('bSet');
  if (!set || (g && !set.querySelector(`.sgroup[data-group="${g}"]`))) { openGroup(null, false); return }
  openGroup(g, false);
  if (rowId) { const b = set.querySelector<HTMLElement>(`[data-row="${rowId}"] [data-unfold]`); if (b && b.getAttribute('aria-expanded') !== 'true') toggleRow(b, true) }
  if (!g) return;
  const el = at === 'verhuizen' ? document.getElementById('moveBox') : at === 'opheffen' ? document.getElementById('closeBox') : at === 'rusten' ? document.getElementById('rustBox') : rowId ? set.querySelector<HTMLElement>(`[data-row="${rowId}"]`) : set.querySelector<HTMLElement>(`.sgroup[data-group="${g}"]`);
  requestAnimationFrame(() => el?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}

let styled = false;
function bandCss() {
  if (styled) return;
  styled = true;
  document.head.append(Object.assign(document.createElement('style'), { textContent: `
#bBand .lnjump{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 10px}
#bReady{margin:4px 0 10px}#bReady a{display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);font-weight:600;text-decoration:none;overflow-wrap:anywhere}#bReady a span{flex:1;min-width:0}
#bProf .tgrid{margin:4px 0 6px}
#bProf .bfaces{grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:6px;margin-top:4px}
#bProf .bfaces .mcard{padding:8px 4px 6px;border-radius:10px;gap:2px;font-size:13.5px}
#bProf .bfaces .mcard b{font-weight:600;overflow-wrap:anywhere}
#bProf .bfaces .mav{margin-bottom:2px}
#bProf .bfaces .ondot{width:11px;height:11px;right:0;bottom:0}
#bProf .bfaces .mcard .badge{top:3px;right:3px}
#bReady .brrows{display:grid;gap:6px;margin-top:2px}
#bReady .brbar{display:flex;height:12px;border-radius:6px;overflow:hidden;background:var(--line)}
#bReady .brbar i,#bReady .brlegend i{display:block;background:var(--c)}
#bReady .k{--c:#2f9e44}#bReady .o{--c:#d9a400}#bReady .u{--c:var(--mut)}
#bReady .brlegend{display:flex;flex-wrap:wrap;gap:4px 14px;margin:0;font-size:13.5px;color:var(--mut)}
#bReady .brlegend span{display:inline-flex;align-items:center;gap:5px}
#bReady .brlegend i{width:10px;height:10px;border-radius:2px}
#bReady .brline{margin:0;font-size:14px;overflow-wrap:anywhere}
#bReady .brline b{font-weight:600;color:var(--mut)}
#bBand:not(:has(#wacht > div:not([hidden]))) #wacht,#bBand:not(:has(#wacht > div:not([hidden]))) .lnjump a[href$="#wacht"]{display:none}
#bBand .lnwacht{border:1px solid var(--line);border-radius:14px;padding:4px 14px 12px;margin-bottom:14px;background:color-mix(in srgb,var(--sup) 6%,transparent)}
#bBand .lnwacht > div > h3{font-size:15px;margin:12px 0 4px}
#bBand #ledenlijst,#bBand #uitnodigen,#bBand #links,#bBand #bezetting,#bBand #vastecrew{scroll-margin-top:8px}
#bBand .lninv{border:1px dashed var(--line);border-radius:12px;padding:8px 10px;margin:4px 0 8px;display:grid;gap:4px}
#bBand .lninvrow{display:flex;align-items:center;gap:8px 10px;flex-wrap:wrap}
#bBand .lnplus{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--card);color:var(--accent-text,var(--acc));flex:none}
#bBand .lnplus .ic{width:18px;height:18px}
#bBand .lninvseg label{display:inline-flex;align-items:center;min-height:32px;padding:0 10px;border-radius:8px;font-size:14px;cursor:pointer}
#bBand .lninvseg label:has(input:focus-visible){outline:2px solid var(--sup);outline-offset:1px}
#bBand .lninvseg input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
#bBand .lninv p,#bBand .lninv details{margin:0}
#bBand .lninvrow .pri{margin-left:auto}
#bBand .lninvfor input{flex:1 1 160px;min-width:0;max-width:260px}
#inspB .tierseg button{min-height:38px;padding:0 12px;font-size:14px;color:var(--mut)}
#inspB .tierseg button.on,#bBand .lninvseg label.on{background:var(--bg);color:var(--ink);font-weight:600;box-shadow:0 0 0 1px var(--line)}
#inspB .tierseg[aria-busy=true]{opacity:.6}
#bBand .members li:not(.lninv){display:block;padding:0;min-height:0;background:none}
#bBand .members button.mem{display:flex;width:100%;align-items:center;gap:9px;min-height:48px;padding:6px 8px;margin:0;background:var(--bg);border:0;border-radius:10px;text-align:left;white-space:normal;color:inherit;font:inherit;justify-content:flex-start}
#bBand .members button.mem:hover{background:var(--card)}
#bBand .members .mem>span:not(.mtier,.av){flex:1;display:grid;min-width:0}
#bBand .members .mem .mtier{flex:none;display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;justify-content:flex-end;margin:0 0 0 auto;max-width:45%;text-align:right}
#bBand .members .mem .muntil{white-space:normal}
#bBand .members .mem>.ic{flex:none;width:16px;height:16px;color:var(--mut)}
#inspB .mcardp .muntilbox{display:grid;gap:6px;margin:10px 0 0}#inspB .mcardp .muntilbox>.muntil{justify-self:start;display:inline-flex;align-items:center;gap:4px}
#inspB .mcardp .muntilform{display:grid;gap:6px}#inspB .mcardp .muntilform input[type=date]{max-width:220px}
#inspB .mcardp .macts{display:grid;gap:6px;margin-top:16px}
#inspB .mcardp .macts .btn{justify-content:flex-start;gap:8px;min-height:42px}
#inspB .mcardp .macts .mrm{color:light-dark(#a11e18,#ff9789)}
#bLeden .mseat{font-style:italic}
#inspB .mcardp .mseatnote{margin:8px 0 0;padding:8px 12px;border:1px dashed var(--line);border-radius:12px}
#inspB .mcardp .mquiet{display:grid;gap:6px;margin:12px 0 4px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}#inspB .mcardp .mquiet h3,#inspB .mcardp .mquiet p{margin:0}
#inspB .mcardp .mquietacts{display:grid;gap:6px}#inspB .mcardp .mquietacts .btn{justify-content:flex-start;gap:8px;min-height:42px}
#bBand .lnblock{display:grid;gap:6px;margin:6px 0 16px}
#bBand .lnblock > h4{margin:6px 0 0}
#bBand .babout{display:flex;gap:14px;align-items:flex-start}
#bBand .babout .bbio{white-space:pre-line;margin:6px 0}
#bBand .bpstate{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 12px;border-radius:12px;background:var(--card);margin:4px 0 12px}
#bBand .bpstate .ic{width:16px;height:16px}
#bBand .bpstate[data-on="true"] .ic:first-child{color:var(--sup)}
@media (min-width:701px){
  #bBand .bset .ikjump{display:none}
  #bBand .bset .iksetbody{grid-template-columns:minmax(0,1fr)}
}
` }));
}

async function refreshMembers(force = false) {
  const me = app.me;
  if (!me) return;
  const r = await api<Member[]>('GET', '/api/members');
  if (!r.ok || me.id !== app.me?.id || (!force && JSON.stringify(members) === JSON.stringify(r.j))) return;
  members = r.j;
  rememberAvatars(members);
  draw();
}

// ---------- a member's card in the inspector: the profile and every action on that member (U81) ----------
let cardOf = 0; // the member whose card is open

/** The actions on a member, one list for the card and the row's menu (long press, right click).
 *  Every lid gets the same ones: the controls moved here from the row, nothing is hidden per person. */
function memberActions(m: Member): CtxItem[] {
  const me = m.id === app.me?.id, lid = may('beheer');
  const out: CtxItem[] = me ? [{ label: uiText('uiBand.mijnProfielEnRollenBewerken'), icon: 'pencil', run: () => nav('/ik/profiel') }] : [];
  if (bandReadonly()) return out; // read-only band (S47): every action below is a band change the server refuses
  // An unclaimed seat (V12): a lid hands one person its link; nobody to message or reclaim yet.
  if (m.seat && lid && !m.memoriam) out.push({ label: uiText('seat.claimAction'), icon: 'link', hint: uiText('seat.claimHint'), run: () => void startSeatClaim(m, () => void refreshMembers(true)) });
  if (!me && lid && !m.memoriam && (m.tier??'lid')==='lid') out.push({label:uiText('set.roles'),icon:'pencil',run:async()=>{
    if(tab!=='leden') {nav('/band/leden#bezetting');return}
    const edit = document.querySelector<HTMLElement>('#bLineup [data-lineup-band]');
    if(edit){edit.dataset.focus=String(m.id);edit.click()}
  }});
  // Bericht (K50): a one-on-one with a bandmate, between lids and invallers.
  if (!me && !m.seat && full() && !m.memoriam && (m.tier ?? 'lid') !== 'wacht' && (m.tier === 'lid' || m.tier === 'invaller' || !m.tier)) out.push({ label: uiText('firstcard.message'), icon: 'chat', hint: uiText('uiBand.eenGesprekMetJullieTwee'), run: () => void messageBandmate(m.id) });
  out.push(...memberLineupItems(m));
  if (!me && !m.seat && lid && m.tier !== 'wacht') out.push({ label: uiText('uiBand.lidTerugkoppelen'), icon: 'key', hint: uiText('uiBand.toegangKwijtNa72Uur'), run: () => {
    if (tab !== 'leden') nav('/band/leden');
    startReclaim(m);
  } });
  return out;
}
const canRemove = (m: Member) => m.id !== app.me?.id && may('beheer');

// ---------- Stil geworden (store/drift.go): a lid opened the card from the quiet notice ----------
let quietOf: { id: number; since: string } | null = null;

/** The card's Stil geworden box: only for a lid, never on the member's own card, only from the notice.
 *  Three ways on: ask how it goes (a Bericht), a lower tier, an end date. */
function quietBox(m: Member) {
  const t = m.tier ?? 'lid';
  if (!quietOf || quietOf.id !== m.id || m.id === app.me?.id || !may('beheer') || m.memoriam || (t !== 'lid' && t !== 'invaller')) return '';
  const day = new Date(quietOf.since + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: quietOf.since.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric' });
  const lower: Tier = t === 'lid' ? 'invaller' : 'aanhang';
  return `<section class="mquiet" data-quiet="${m.id}" aria-labelledby="mQuietH"><h3 id="mQuietH">${uiText('drift.head')}</h3>
    <p>${esc(uiText('drift.body', { name: m.name, day }))}</p>
    <p class="small">${esc(uiText('drift.private', { name: m.name }))}</p>
    <div class="row mquietacts"><button type="button" class="btn pri" data-quiet-ask>${icon('chat')} ${uiText('drift.askBtn')}</button>
      <button type="button" class="btn" data-quiet-lower="${lower}">${icon('users')} ${uiText(lower === 'invaller' ? 'drift.toInvaller' : 'drift.toAanhang')}</button>
      <button type="button" class="btn" data-quiet-until>${icon('calendar')} ${uiText('drift.until')}</button></div></section>`;
}

/** Een einddatum from the quiet box: an invaller gets the date form; a lid first becomes invaller (a second lid may need to agree). */
async function quietUntil(m: Member) {
  if ((m.tier ?? 'lid') === 'lid') {
    const r = await api('PUT', `/api/members/${m.id}/tier`, { tier: 'invaller' });
    if (!r.ok) { toast(r.j?.pending ? uiText('drift.pending') : uiText('firstchannel.saveError'), 6000, 'shake'); return }
    if (r.status === 202) { toast(uiText('drift.pending'), 6000, 'nod'); return }
    m.tier = 'invaller';
  }
  untilOpen = m.id;
  memberPanel(m, '#untilDate');
  void refreshMembers(true);
}

function memberPanel(m: Member, focus?: string) {
  const keep = untilOpen, quiet = quietOf; // inspector() closes the previous card first, which resets them
  const b = inspector(m.name, () => { cardOf = 0; untilOpen = 0; quietOf = null });
  cardOf = m.id; untilOpen = keep; quietOf = quiet?.id === m.id ? quiet : null;
  const on = online().has(m.id), acts = memberActions(m);
  const btn = (it: CtxItem, i: number) => it === '-' ? '' : `<button type="button" class="btn" data-ci="${i}"${it.hint ? ` data-tip="${esc(it.hint)}"` : ''}>${it.icon ? icon(it.icon) : ''} ${esc(it.label)}</button>`;
  b.innerHTML = `<div class="prof mcardp" data-card="${m.id}"><div class="prhead">${avatar(m, 96, 'prav')}<b>${esc(m.name)}</b>
    ${m.seat ? `<span class="small">${uiText('seat.label')}</span>` : `<span class="small">${on ? uiText('uiBand.heeftAkkoordNuOpen2') : uiText('uiBand.nuNietOnline')}${m.joined ? ' · lid sinds ' + date(m.joined) : ''}</span>`}${m.memoriam ? memoriamMark : tierPill(labelOf(m), true)}</div>
    ${quietBox(m)}
    ${m.seat ? `<p class="small mseatnote" data-seat-note>${esc(uiText(may('beheer') ? 'seat.cardNoteLid' : 'seat.cardNote', { name: m.name }))}</p>` : ''}
    <p class="small">${esc(TIER_HINT[labelOf(m)])}</p>
    <h3>${uiText('set.roles')}</h3><p>${roleText(m)}</p>
    ${tierControl(m)}
    ${m.invaller_until && !untilControl(m) ? `<p class="small" data-until-panel>${uiText('uiBand.invallerTotEnMetDaarna', { day: esc(longDay(m.invaller_until)), after: uiText(m.invaller_after === 'oud-lid' ? 'ov.afterOud' : 'ov.afterAanhang') })}</p>` : ''}
    ${untilControl(m) ? `<div class="muntilbox">${untilControl(m)}${untilOpen === m.id ? untilForm(m) : ''}</div>` : ''}
    ${acts.length || canRemove(m) ? `<div class="macts">${acts.map(btn).join('')}${canRemove(m) ? `<button type="button" class="btn mrm" data-rm="${m.id}" data-tip="${uiAttribute('uiBand.alDieApparatenWordenUitgelogd')}">${icon('x')} ${uiText('uiBand.uitDeBandHalen')}</button>` : ''}</div>` : ''}</div>`;
  b.onclick = e => {
    const t = e.target as HTMLElement;
    const ci = t.closest<HTMLElement>('[data-ci]');
    if (ci) { const it = acts[+ci.dataset.ci!]; if (it !== '-' && it?.run && !it.off) { closeInspector(); it.run() } return }
    if (t.closest('[data-quiet-ask]')) { closeInspector(); void messageBandmate(m.id); return }
    const ql = t.closest<HTMLElement>('[data-quiet-lower]');
    if (ql) { void setTier(m.id, ql.dataset.quietLower as Tier); return }
    if (t.closest('[data-quiet-until]')) { void quietUntil(m); return }
    const rm = t.closest<HTMLElement>('[data-rm]');
    if (rm) { removeMember(rm); return }
    const ts = t.closest<HTMLElement>('[data-tier-seg] [data-tier]');
    if (ts) { setTier(m.id, ts.dataset.tier as TierLabel); return }
    const uo = t.closest<HTMLElement>('[data-until-of]');
    if (uo) { untilOpen = untilOpen === m.id ? 0 : m.id; memberPanel(m, untilOpen ? '#untilDate' : '[data-until-of]'); return }
    if (t.closest('[data-until-cancel]')) { untilOpen = 0; memberPanel(m, '[data-until-of]'); return }
    if (t.closest('[data-until-clear]')) { saveUntil(m.id, '', 'aanhang'); return }
  };
  b.onsubmit = e => {
    const f = e.target as HTMLFormElement;
    if (!f.matches('[data-until-form]')) return;
    e.preventDefault();
    saveUntil(m.id, (f.elements.namedItem('until') as HTMLInputElement).value, (f.querySelector<HTMLInputElement>('input[name=after]:checked')?.value ?? 'aanhang'));
  };
  b.onchange = null; b.oninput = null;
  if (focus) b.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
}

/** The open card follows the member list (a tier changed, an end date saved, someone left). */
function redrawCard() {
  if (!cardOf || !inspectorOpen() || !document.querySelector(`#inspB [data-card="${cardOf}"]`)) return;
  const inForm = !!document.activeElement?.closest('#inspB [data-until-form]');
  if (document.querySelector('#inspB [data-armed]') || (untilOpen && inForm)) return; // mid-confirm or typing a date
  const m = members.find(x => x.id === cardOf);
  if (!m) { closeInspector(); return }
  const f = document.activeElement?.closest('#inspB [data-tier-seg]') ? '[data-tier-seg] .on' : inForm ? '[data-until-of]' : undefined;
  memberPanel(m, f);
}

function removeMember(rm: HTMLElement) {
  const id = +rm.dataset.rm!;
  arm(rm, uiText('uiBand.echtUitDeBandHalen'), async () => {
    const r = await api('DELETE', '/api/members/' + id);
    if (r.ok) { members = members.filter(m => m.id !== id); if (cardOf === id) closeInspector(); draw(); toast(uiText('uiBand.uitDeBandGehaaldAl'), 5000, 'nod') }
    else toast(r.j?.last_lid ? uiText('uiAgenda.deBandHoudtMinstensEen2') : uiText('uiBand.verwijderenLukteNiet'));
  });
}

async function saveSecondLid(on: boolean) {
  const r = await api<Band>('PATCH', '/api/band', { second_lid: on });
  if (!r.ok) { toast(uiText('firstday.online'), 5000, 'shake'); draw(); return }
  if (r.status === 202) toast(uiText('uiBand.gevraagdZodraEenAnderLid'), 6000, 'nod');
  else { band = r.j; setSecondLid(!!band.second_lid); toast(on ? uiText('uiBand.eenTweedeLidKeurtVoortaan') : uiText('uiBand.wieUitnodigtBeslist'), 4000, 'nod') }
  draw();
  for (const i of document.querySelectorAll<HTMLInputElement>('input[name="secondLid"]')) i.checked = i.value === (band?.second_lid ? '1' : '0');
  refreshAccess();
}

async function saveBand(patch: { name?: string; bio?: string }) {
  const r = await api<any>('PATCH', '/api/band', patch);
  if (!r.ok) { toast(r.j?.lyrics ? uiText('uiError.lyricsBio') : r.status === 400 ? uiText('uiBand.deBandHeeftEenNaam') : uiText('firstday.online'), 5000, 'shake'); return false }
  band = r.j;
  if (app.me && app.me.workspace.name !== band.name) { app.me = { ...app.me, workspace: { ...app.me.workspace, name: band.name } }; emit('profile') }
  emit('band');
  return true;
}

export function initBand() {
  initGear();
  initAccess(refreshMembers);
  // Turning a tablet or narrowing a window to a phone's width: the section list needs its summaries.
  matchMedia(PHONE).addEventListener?.('change', () => { if (open()) void loadSums() });
  const root = $('bBand');
  onCtx(root, (t) => {
    const el = t.closest<HTMLElement>('[data-mid]'), m = el && members.find(x => x.id === +el.dataset.mid!);
    if (!m) return null;
    const me = m.id === app.me?.id;
    return [{ label: m.name },
      { label: uiText('copy.profile'), icon: 'user', run: () => memberPanel(m) },
      { label: uiText('uiBand.naamKopieren'), icon: 'copy', run: async () => toast(await copy(m.name) ? uiText('uiBand.naamGekopieerd') : uiText('uiBand.kopierenLukteNiet')) },
      '-',
      ...memberActions(m),
      ...(!me && may('beheer') && !bandReadonly() && !m.memoriam && m.tier !== 'wacht' && m.tier !== 'oud-lid' ? (['lid', 'invaller', 'aanhang'] as Tier[]).filter(t => t !== (m.tier ?? 'lid')).map(t => ({ label: uiText('socialMsg.assign', {role:TIER_NAME[t].toLowerCase()}), icon: 'users', hint: TIER_HINT[t], run: () => setTier(m.id, t) })) : []),
      ...(canRemove(m) && !bandReadonly() ? [{ label: uiText('uiBand.uitDeBandHalen2'), icon: 'x', danger: true, hint: uiText('uiBand.daarnaBevestigenInDeKaart'), run: () => {
        memberPanel(m);
        const rm = document.querySelector<HTMLElement>(`#inspB [data-rm="${m.id}"]`);
        if (rm) { removeMember(rm); rm.focus() }
      } }] : []),
    ] as CtxItem[];
  });
  root.addEventListener('keydown', e => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('.mcard');
    if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); const m = members.find(x => x.id === +card.dataset.mid!); if (m) memberPanel(m) }
  });
  root.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    if (t.closest('#bPost,#bChannel')) { void openChannel(!!t.closest('#bPost')); return }
    if (t.closest('#bChannelClose')) { $('bChannelPanel').hidden = true; $('bChannelClose').hidden = true; $('bChannel').focus(); return }
    if (t.closest('[data-edit-profile]')) {
      root.querySelector<HTMLButtonElement>('#overdeband [data-bp=edit]')?.click();
      const f = root.querySelector<HTMLElement>('#bEdit');
      f?.scrollIntoView({ block: 'center' });
      f?.querySelector<HTMLElement>(t.closest('#bkForm') ? '[name=region]' : '#bBio')?.focus();
      return;
    }
    if (t.closest('#kronAll')) { kronAll = true; kroniekPane($('bKron')); return }
    const u = t.closest<HTMLElement>('#bConf [data-unfold]');
    if (u) { toggleRow(u); return }
    const j = t.closest<HTMLAnchorElement>('#bConf [data-jump]');
    if (j && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      jumped++;
      const g = j.dataset.jump || '';
      const path = withTab('instellingen') + (g ? '#' + g : '');
      if (location.pathname + location.hash !== path) history.pushState(null, '', path);
      openGroup(g || null);
      return;
    }
    const card = t.closest<HTMLElement>('.mcard');
    const person = (e.target as Element).closest<HTMLElement>('[data-person]');
    if (person) { const m = members.find(x=>x.id===Number(person.dataset.person)); if (m) memberPanel(m); return }
    if (card) { const m = members.find(x => x.id === +card.dataset.mid!); if (m) memberPanel(m); return }
    const a = t.closest<HTMLElement>('[data-b]')?.dataset.b;
    if (a === 'stats') { goStats(); return }
    if (a === 'seat') { void addSeat(() => { void refreshMembers(true) }); return }
  });
  root.addEventListener('submit', async e => {
    const f = e.target as HTMLFormElement;
    if (f.id === 'tProfile') { e.preventDefault(); await saveDirectory(f); return }
  });
  root.addEventListener('change', async e => {
    const t = e.target as HTMLInputElement;
    if (t.name === 'invTier') {
      $('invUntil').hidden = t.value !== 'invaller' && t.value !== 'coach'; // a coach's term may end too
      $('invHint').textContent = TIER_CHOICES.find(([x]) => x === t.value)?.[1] ?? '';
      for (const l of document.querySelectorAll('#invTier label')) l.classList.toggle('on', !!l.querySelector('input:checked'));
      return;
    }
    if (t.name === 'secondLid') { saveSecondLid(t.value === '1'); return }
    if (t.name === 'bandKind') { saveKind(t.value === 'solo' ? 'solo' : 'band'); return }
    if (t.id === 'bNameIn') { if (await saveBand({ name: t.value })) { toast(uiText('uiBand.bandnaamOpgeslagen')); draw() } return }
  });
  onLive(e => { if (e.type === 'changed' && (e.topic === 'band' || e.topic === 'members') && open()) load().then(lineupPane) });
  // Klaar voor follows the planner, the songs' statuses, the setlists and Gespeeld.
  onLive(e => { if (e.type === 'changed' && ['planner', 'songs', 'setlists', 'played', 'crew', 'releases'].includes(e.topic ?? '') && open() && tab === 'overzicht') void loadOverview() });
  onLive(e => {
    const plan = document.querySelector<HTMLElement>('#bConf [data-slot="plan-settings"][data-bound]');
    if (e.type === 'changed' && (e.topic === 'band' || e.topic === 'members' || e.topic === 'recordings' || e.topic === 'media') && plan && open() && tab === 'instellingen') bandPlanPane(plan).then(planValue);
  });
  // The band page editor follows a bandmate's save (W39): bio, logo, photo, links, picked gigs and takes, who is named.
  // showBandPage keeps a half-typed block form (bandpage.ts); keepview keeps what was opened, focused and scrolled to.
  let pageT = 0;
  onLive(e => {
    if (e.type !== 'changed' || !['band', 'members', 'planner', 'recordings'].includes(e.topic ?? '') || !open() || tab !== 'bandpagina') return;
    clearTimeout(pageT);
    pageT = window.setTimeout(() => { if (open() && tab === 'bandpagina' && document.getElementById('bPageBox')) void showBandPage($('bPageBox')) }, 300);
  });
  on('band', () => { if (open()) lineupPane() });
  // The band page's hero (bandpage.ts) changed the bio, logo or photo: the header follows.
  on('band', () => { if (open() && tab === 'bandpagina') void api<Band>('GET', '/api/band').then(r => { if (r.ok && app.me) { band = r.j; put($('bHeadBox'), header(app.me)); fillFacts() } }) });
  onPresence(() => { if (open() && app.me) { put($('bGallery'), gallery(app.me.id)); presenceRows() } });
  on('profile', () => { if (open()) load() });
  // A typed or followed section anchor on the Band page (#kroniek, #afspraken, #plan, …): that section's tab, scrolled there.
  addEventListener('hashchange', () => { const h = location.hash.slice(1), t = SECTION_TAB[h]; if (!open() || !t) return;
    if (t !== tab) history.replaceState(null, '', withTab(t) + location.search + location.hash);
    showBand(t);
  });
  on('me', () => { members = []; band = null; sums = {}; sumsFor = ''; if (open()) showBand(/\/band\/statistiek\/?$/.test(location.pathname) ? 'statistiek' : tab); else draw() });
  draw();
}
