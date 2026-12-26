import { t as uiText } from './i18n.ts';
import { initViewPick } from './viewpick.ts';
import { rememberTab, sectionHome } from './sectionlinks.ts';
import { pairPath } from './settingsui.ts';
import { t, has, locale, fmtTime, localize } from './i18n.ts';
import { startLanguage, languageSelect, chooseLanguage } from './language.ts';
import { initCrew, closeCrew, crewInvite } from './crew.ts';
import { closeMicCheck } from './miccheck.ts';
import { closePreview } from './recplayer.ts';
import { initPreviews } from './preview.ts';
import { initRescroll } from './rescroll.ts';
// Akkoord app shell: rail, views, inspector, invite/share links.

import '../../brand/akkoord-mascot.js';
import { $, esc, tapNow, api, app, emit, on, tier, full, applyTheme, closeInspector, dismissInspector, toast, mascot, initTips, tipHide, setNetHook, dragWidth, band, here, pagePath, onBandLost, onBandMoved, menu, onCtx, bar3, bar3Suggestion, settings, noteBar3, setSetting, type Me, type CtxItem } from './core.ts';
import { drawChip, bandGone, hello, switchTo } from './bands.ts';
import { drawLogin, koppelLink, gated, landing, openLogin, unknownAddress, loginReturn } from './login.ts';
import { showLanding, hideLanding } from './landing.ts';
import { skeletonHtml, shapeFor, SKELETON_CSS } from './skeleton.ts';
import { initSongs, showSongs } from './songs.ts';
import { fillIcons, icon } from './icons.ts';
import { showTravelOnly } from './luisteren.ts';
import { initTravel, resumeTravel } from './travel.ts';
import { initOffline, noteNet } from './offline.ts';
import { initLive } from './live.ts';
import { initInk } from './ink.ts';
import { initOwnMargin } from './ownmargin.ts';
import { initRemarkMarks } from './remarkmarks.ts';
import { initGrepen, showGrepen, addCollection } from './grepen.ts';
import { initBand, showBand } from './band.ts';
import { initSets, showSets } from './setlists.ts';
import { initPlanner, showPlanner } from './planner.ts';
import { fillMoment } from './moments.ts';
import { initPractice, showPractice } from './practice.ts';
import { initRecordings, showRecordings, leaveEditor } from './recordings.ts';
import { enteringView, initNowPlaying, leaveSheet } from './nowplaying.ts';
import { initSamen } from './bandsession.ts';
import { initBottom } from './bottom.ts';
import { initListen } from './listen.ts';
import { initListenCount } from './listencount.ts';
import { initMedia } from './media.ts';
import { initVideos } from './videos.ts';
import { clean, dec2 } from '../music/share.ts';
import { showScat } from './scat.ts';
import { initTour } from './tour.ts';
import { initTourMock } from './tourmock.ts';
import { initHelp } from './help.ts';
import { initIk, showIk, whoItems, type IkTab } from './ik.ts';
import { spotifyReturn } from './spotify.ts';
import { initPrefs } from './prefs.ts';
import { avatar, rememberAvatars, setAvatarBase } from './avatar.ts';

import { showToday, markBandWelcome } from './today.ts';
import { showGone, showMoved } from './gone.ts';
import { takeConcept } from './conceptin.ts';
import { bareObject, type GoneKind } from './goneinfo.ts';
type View = 'live' | 'vandaag' | 'liedjes' | 'setlijsten' | 'planner' | 'oefenen' | 'opnames' | 'repetitie' | 'afspraak' | 'grepen' | 'band' | 'overleg' | 'scene' | 'ik' | 'agenda' | 'wacht' | 'afscheid' | 'beheer' | 'aanvragen' | 'aanhang' | 'over' | 'avond' | 'bemiddeling' | 'hulp' | 'gone';
const VIEWS: Record<View, string> = { live:'vLive', vandaag:'vToday', liedjes: 'vSongs', setlijsten: 'vSets', planner: 'vPlan', oefenen: 'vPrac', opnames: 'vRec', repetitie:'vRec', afspraak:'vAfspraak', grepen: 'vGrepen', band: 'vBand', overleg: 'vTalk', scene: 'vScene', ik: 'vIk', agenda: 'vAgenda', wacht: 'vWait', afscheid: 'vBye', beheer: 'vAdmin', aanvragen: 'vAanvraag', aanhang: 'vFan', over: 'vOver', avond: 'vAvond', bemiddeling: 'vMed', hulp: 'vHulp', gone: 'vGone' };
import { initSecurity, joinPasskey, serverPasskeys } from './security.ts';
import { openSecondWay, askAfterFirstAnswer } from './secondway.ts';
import { musicianJoin, markWelcome, welcomeDue } from './uitnodigen.ts';
import { initMail } from './mail.ts';
import { initReclaims } from './reclaim.ts';
import { initTiers, tierView, showAgenda, showWait, moreTabs } from './tiers.ts';
import { showAfscheid } from './lineup.ts';
import { initRehearsal } from './repetitie.ts';
import { initBroadcasts, broadcastRoute } from './broadcastviewer.ts';
import { initAfspraak, showAfspraak } from './afspraak.ts';
import { showLooseNight, loosePath } from './afspraaklos.ts';
import { initKladblok } from './kladblok.ts';
import { initResume } from './resume.ts';
import { initSessies, makeAppointment } from './sessies.ts';
import { initSessionPage, sectionOf, type Appointment } from './sessionpage.ts';
import { afspraakPath } from './afspraakpure.ts';
import { parseNight } from './mediapure.ts';
import { initNeeds } from './needs.ts';
import { initOverleg } from './overleg.ts';
import { showSceneView, scenePath } from './sceneview.ts';
import { initTalk, showTalk, spaceInvite } from './talkview.ts';
import { initNotify } from './notify.ts';
import { initAppMenus } from './context.ts';
import { initSearch } from './search.ts';
import { initPills } from './takepills.ts';
import { initBeheer, showBeheer } from './beheer.ts';
import { initReport } from './report.ts';
import { initVolgen } from './volgen.ts';
import { showAanvraag } from './aanvraag.ts';
import { showFanJoin } from './fanjoin.ts';
import { showAvond } from './avond.ts';
import { showBemiddeling } from './bemiddeling.ts';
import { refusedText } from './badges.ts';
import { returning } from './core.ts';
import { initKeepTyping } from './keepview.ts';
import { initAbout, showOver, hasNews, onNews, type OverTab } from './about.ts';
import { initHulp, showHulp } from './hulp.ts';

async function route(following?:()=>boolean) {
  closeCrew();
  closeMicCheck();
  tipHide();
  // A scoped preview belongs to the originating page, even if a cached
  // view stays mounted while another band or section becomes active.
  closePreview();
  // Old notices opened the request list in Privacy. Replace that history entry.
  if (app.me && /^\/ik(?:\/(?:privacy|instellingen))?\/?$/.test(here()) && /^#pv(In|Requests|Out)$/.test(location.hash)) {
    history.replaceState(history.state, '', '/overleg/inbox' + (location.hash === '#pvOut' ? '#pvOut' : '#pvIn'));
  }
  // The scene left Overleg (16 Dec 2026): its old paths open their new place.
  const moved = scenePath(here());
  if (moved) history.replaceState(null, '', moved + location.search + location.hash);
  const p = here();
  // Return to the same public poster or player after signing in. The watch
  // page verifies this session again and offers an explicit follow action.
  const concert=/^\/live\/(?:agenda-([1-9]\d*)|k-([a-f0-9]{32}))$/.exec(p);
  // Signed out, it opens the sign-in over the landing page, which returns to the stream (S84).
  if(concert){const to='/kijken/'+(concert[1]?'agenda/'+concert[1]:concert[2]);location.replace(app.me?to:'/?terug='+encodeURIComponent(to));return}
  if(app.me&&loginReturn()){location.replace(loginReturn());return}
  let resolvedEvent: Appointment | undefined, goneKind: GoneKind = 'page';
  let v: View = 'liedjes', id: number | null = null, m: RegExpExecArray | null, month: string | null = null, week: string | undefined = undefined, sub = '', edit = false, batch = 0, night = '', album = '', loose = 0;
  // `/` is the start page for everyone signed in (UX §4ad): it reads as /vandaag.
  if (p === '/' && app.me) { v = 'vandaag'; history.replaceState(history.state, '', '/vandaag' + location.search + location.hash) }
  else if (/^\/vandaag\/?$/.test(p)) v = 'vandaag';
  else if ((m = /^\/(?:liedjes|songs)(?:\/(\d+))?\/?$/.exec(p))) id = m[1] ? +m[1] : null;
  else if ((m = /^\/setlijsten(?:\/(\d+))?\/?$/.exec(p))) { v = 'setlijsten'; id = m[1] ? +m[1] : null }
  else if ((m = /^\/planner(?:\/(\d{4}-\d{2}))?\/?$/.exec(p))) { v = 'planner'; month = m[1] ?? null }
  else if ((m = /^\/planner\/week(?:\/(\d{4}-\d{2}-\d{2}))?\/?$/.exec(p))) { v = 'planner'; month = null; week = m[1] ?? '' }
  else if (/^\/oefenen\/?$/.test(p)) v = 'oefenen';
  else if (/^\/opnames\/?$/.test(p) && new URLSearchParams(location.search).get('tab') === 'momenten') {
    const intent = new URLSearchParams(location.search).has('vastleggen') ? '?vastleggen=1' : '';
    history.replaceState(history.state, '', location.pathname.replace(/\/opnames\/?$/, '/agenda/geweest') + intent);
    v = 'agenda';
  }
  else if ((m = /^\/opnames(?:\/(\d+)(\/bewerken)?)?\/?$/.exec(p))) { v = 'opnames'; id = m[1] ? +m[1] : null; edit = !!m[2] }
  else if ((m = /^\/opnames\/sessie\/(\d+)\/?$/.exec(p))) { v = 'opnames'; id = null; batch = +m[1] }
  else if ((m = /^\/opnames\/sessie\/(n\d{4}-\d{2}-\d{2}_[a-z]*_\d+)(\/bewerken)?\/?$/.exec(p))) { v = 'opnames'; id = null; night = m[1]; edit = !!m[2] }
  else if ((m = /^\/opnames\/album\/(n\d{4}-\d{2}-\d{2}_[a-z]*_\d+)\/?$/.exec(p))) { v = 'opnames'; id = null; album = m[1] }
  else if (/^\/opnames\/liedje\/\d+\/?$/.test(p)) { v = 'opnames'; id = null }
  // The past evenings are Agenda → Geweest (K27): the old Sessies page and Opnames' Momenten tab land there.
  else if (/^\/sessies\/?$/.test(p)) { history.replaceState(history.state, '', location.pathname.replace(/\/sessies\/?$/, '/agenda/geweest')); v = 'agenda' }
  else if ((m = /^\/repetitie\/(\d+)\/?$/.exec(p))) { v = 'repetitie'; id = +m[1] }
  else if ((m = /^\/live\/(\d+)\/?$/.exec(p))) { v = 'live'; id = +m[1] }
  else if ((m = /^\/afspraak\/(\d+)\/?$/.exec(p))) { v = 'afspraak'; id = +m[1] }
  // A losse opname's evening (S96 B4): the afspraak page with only its Erna blocks.
  else if ((m = /^\/afspraak\/los\/(\d+)\/?$/.exec(p))) { v = 'afspraak'; loose = +m[1] }
  else if (/^\/grepen\/?$/.test(p)) v = 'grepen';
  else if ((m = /^\/band(?:\/(statistiek|podium|podiumplan|leden|leerlijst|afspraken|kroniek|bandpagina|videos|instellingen|pot|geld|spullen))?\/?$/.exec(p))) { v = 'band'; sub = m[1] ?? 'profiel' }
  else if ((m = /^\/ik(?:\/(profiel|instellingen|account|agenda|privacy|muzikantkaart|uitnodigen|wiebetaaldwat|geld|opnames|invalwerk|aantekeningen))?\/?$/.exec(p))) { v = 'ik'; sub = m[1] ?? 'overzicht' }
  else if (/^\/overleg(?:\/.*)?$/.test(p)) v = 'overleg';
  else if (/^\/scene(?:\/.*)?$/.test(p)) v = 'scene';
  else if (/^\/agenda(\/geweest)?\/?$/.test(p)) v = 'agenda';
  else if (/^\/afscheid\/?$/.test(p)) v = 'afscheid';
  else if (/^\/beheer\/?$/.test(p)) v = 'beheer';
  else if (/^\/aanvragen\/?$/.test(p)) v = 'aanvragen';
  else if (/^\/aanhang\/[a-z0-9-]+\/?$/.test(p)) v = 'aanhang'; // Aanhang worden from a public band page (fanjoin.ts)
  else if (/^\/avond(\/[A-Za-z0-9-]+|\/commissie\/[A-Za-z0-9_-]+)?\/?$/.test(p)) v = 'avond';
  else if (/^\/bemiddeling\/?$/.test(p)) v = 'bemiddeling';
  else if (/^\/hulp\/?$/.test(p)) v = 'hulp'; // Hulp (I20 F18): the tour, the explanation per place, what is new
  else if ((m = /^\/(over|afspraken|nieuw)\/?$/.exec(p))) { v = 'over'; sub = m[1] }
  else if (p !== '/' && !PUBLIC.test(p)) v = 'gone'; // an address Akkoord has no page for: say so, never a silent Liedjes (UX §4an)
  if (/^\/songs/.test(p)) history.replaceState(null, '', p.replace(/^\/songs/, '/liedjes'));
  // I09: Band → Video's folded: a night's videos sit on that night, all of them in Opnames → Video's.
  // I09: one home for money. Band → Pot became Band → Geld, Ik → Wie betaalde wat became Ik → Geld;
  // the old addresses land there (the panes keep their names inside).
  if ((v === 'band' && sub === 'pot') || (v === 'ik' && sub === 'wiebetaaldwat')) history.replaceState(history.state, '', location.pathname.replace(/\/(pot|wiebetaaldwat)\/?$/, '/geld') + location.search + location.hash);
  if (v === 'band' && sub === 'geld') sub = 'pot';
  if (v === 'ik' && sub === 'geld') sub = 'wiebetaaldwat';
  if (v === 'band' && sub === 'videos') { v = 'opnames'; sub = ''; history.replaceState(history.state, '', '/opnames?weergave=video') }
  // The old room task went through the session page, which rewrites its
  // address before the appointment can read the equipment anchor.
  if (night && !edit && location.hash === '#needs' && new URLSearchParams(location.search).get('deel') === 'plan') {
    const event = Number(night.split('_').at(-1));
    if (event) { v = 'afspraak'; id = event; history.replaceState(history.state, '', afspraakPath(event) + '#needs') }
  }
  // I09: an evening with an appointment has one page, that appointment on Erna. The library's night
  // page stays for a recording without one, for editing (/bewerken) and the judging round (?beoordelen=1),
  // for aanhang, who have no appointment page, and for a link to one moment or one publisher's group
  // in its recordings (?rec, ?t, ?groep, ?deel=opnames: the recordings side by side). An old link lands on the evening.
  if (v === 'opnames' && night && !edit && app.me && full() && !['beoordelen', 'rec', 't', 'groep'].some(k => new URLSearchParams(location.search).has(k)) && new URLSearchParams(location.search).get('deel') !== 'opnames') {
    const event = parseNight(night)?.event;
    const deel = new URLSearchParams(location.search).get('deel') ?? '';
    const to = deel === 'plan' ? afspraakPath(event ?? 0) : ['afronden', 'kosten', 'gespeeld'].includes(deel) ? afspraakPath(event ?? 0, 'erna') + '#afronden' : afspraakPath(event ?? 0, 'erna') + location.hash;
    if (event) { v = 'afspraak'; id = event; history.replaceState(history.state, '', to) }
    // A losse opname's old address (S96): night_keys names its night; it opens that evening's page, the
    // afspraak's Erna when it was added to one. The privacy rule is the server's: an address whose
    // evening the viewer sees nothing of stays where it was.
    else {
      const asked = location.href;
      const r = await api<{ event?: number; home?: number }>('GET', '/api/nights/resolve?key=' + encodeURIComponent(night), undefined, true);
      if (location.href !== asked || (following && !following())) return;
      if (r.ok && r.j.event) { v = 'afspraak'; id = r.j.event; history.replaceState(history.state, '', afspraakPath(r.j.event, 'erna') + location.hash) }
      else if (r.ok && r.j.home) { v = 'afspraak'; loose = r.j.home; history.replaceState(history.state, '', loosePath(r.j.home) + location.hash) }
    }
  }
  // Aanhang reads a rehearsal or gig in the band's Agenda (the afspraak page is a member's).
  if (v === 'afspraak' && app.me && tier() === 'aanhang') { history.replaceState(null, '', loose ? '/opnames' : '/agenda?event=' + id); v = loose ? 'opnames' : 'agenda'; id = null; loose = 0 }
  // Tiers: aanhang has only Overleg, Agenda, Opnames and Ik; someone waiting only Ik.
  unknownAddress(v === 'gone' ? p : null);
  const tv = v === 'gone' ? v : tierView(v);
  if (tv !== v) {
    v = tv;
    if (v !== 'wacht') {
      const keep = v === 'agenda' && new URLSearchParams(location.search).has('event');
      history.replaceState(null, '', '/' + v + (keep ? location.search : '')); id = null; batch = 0; edit = false }
  }
  // A rehearsal's old address opens its page (K47); a past part (costs, Gespeeld, notes) on Erna (K27).
  if (v === 'repetitie') {
    const deel = new URLSearchParams(location.search).get('deel') ?? '';
    const erna = ['afronden', 'kosten', 'gespeeld', 'notities', 'opnames'].includes(deel);
    history.replaceState(history.state, '', afspraakPath(id!, erna ? 'erna' : undefined) + (deel === 'afronden' || deel === 'kosten' || deel === 'gespeeld' ? '#afronden' : ''));
    v = 'afspraak';
  }
  broadcastRoute(v === 'live' && !gated() ? id : null);
  if (landing()) { // signed out at /: the landing page, not the app
    for (const el of [...Object.values(VIEWS), 'vSkel']) $(el).classList.remove('active');
    closeInspector(); leaveEditor(false);
    showLanding(openLogin); drawLogin();
    return;
  }
  hideLanding();
  const skel = gated();
  if (v !== 'liedjes' && $('vSongs').matches('.active.has-song')) leaveSheet();
  if (!skel && !$(VIEWS[v]).classList.contains('active')) enteringView();
  for (const el of new Set(Object.values(VIEWS))) $(el).classList.toggle('active', !skel && el === VIEWS[v]);
  // Grepen is a tool of Oefenen (no tab of its own): Oefenen is lit on it.
  const selected = v === 'grepen' ? 'oefenen' : v === 'afspraak' ? 'planner' : v;
  // The bar's third slot follows what this person opens (E51): the day counts for Automatisch.
  if (!skel && (selected === 'scene' || selected === 'oefenen')) noteBar3(selected);
  for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-nav]')) {
    if (a.classList.toggle('on', a.dataset.nav === selected)) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  // Agenda (the phone bar's, U85) is the Planner: lit on it. Setlijsten has its own place under Meer (M32).
  if (selected === 'planner') document.querySelector('nav.rail [data-nav=agenda]')?.classList.add('on');
  // The desktop rail's Agenda (the Planner's tab, J38) is lit on Komend (/agenda) too.
  if (selected === 'agenda') document.querySelector('nav.rail [data-nav=planner]')?.classList.add('on');
  // Meer is on when the page's own tab is folded into it (which tabs the bottom bar shows depends on the tier).
  $('railMore').classList.toggle('on', moreTabs().some(a => a.dataset.nav === selected));
  closeInspector();
  if (skel) { skeleton(v); return }
  $('vSkel').classList.remove('active'); $('vSkel').replaceChildren(); drawLogin();
  if (v === 'vandaag') await showToday();
  else document.getElementById('jdAgreement')?.remove();
  if (v === 'liedjes') { await showSongs(id, following); fillMoment() }
  if (v === 'setlijsten') await showSets(id, following);
  if (v === 'planner') await showPlanner(month, following, week);
  if (v === 'oefenen') await showPractice();
  if (v !== 'opnames') leaveEditor(false);
  if (v === 'opnames') await showRecordings(id, edit, batch, night, album, following, resolvedEvent);
  if (v === 'afspraak') await (loose ? showLooseNight(loose, following, ev => showAfspraak(ev, following)) : showAfspraak(id!, following));
  if (v === 'grepen') { showGrepen(!!following); document.title = t('rail.grepen') + ' · Akkoord' }
  if (v === 'band') await showBand(sub as Parameters<typeof showBand>[0]);
  if (v === 'ik') showIk(sub as IkTab);
  if (v === 'overleg') await showTalk();
  if (v === 'scene') await showSceneView();
  if (v === 'agenda') await showAgenda();
  // Snel opens a reviewable appointment once. Keep old recording links working.
  if ((v === 'agenda' && /^\/agenda\/geweest\/?$/.test(here()) || v === 'opnames' && here() === p) && new URLSearchParams(location.search).has('vastleggen')) {
    const q = new URLSearchParams(location.search); q.delete('vastleggen');
    history.replaceState(history.state, '', location.pathname + (q.size ? '?' + q : ''));
    makeAppointment();
  }
  if (v === 'wacht') await showWait();
  if (v === 'afscheid') await showAfscheid();
  if (v === 'beheer') await showBeheer();
  if (v === 'aanvragen') await showAanvraag(welcomeMusician); // a full page: no Inloggen dialog over it
  if (v === 'aanhang') await showFanJoin(); // a full page, signed in or out
  if (v === 'avond') await showAvond(); // the organiser's public page (no account)
  if (v === 'bemiddeling') await showBemiddeling(); // mediators only (the server 404s anyone else)
  if (v === 'hulp') await showHulp();
  if (v === 'over') await showOver(sub as OverTab, !!following); // readable signed out (/over, /afspraken, /nieuw)
  if (v === 'gone') showGone(goneKind);
}

// Signed out on a band page: the page's shape in grey blocks under the
// Inloggen dialog (login.ts). No show*(): nothing of the band is fetched.
let skelCss = false;
function skeleton(v: View) {
  if (!skelCss) { skelCss = true; const s = document.createElement('style'); s.textContent = SKELETON_CSS; document.head.append(s) }
  leaveEditor(false);
  const el = $('vSkel');
  el.innerHTML = skeletonHtml(v);
  el.classList.add('active');
  document.title = (has('rail.' + v) ? t('rail.' + v) : shapeFor(v).title) + ' · Akkoord';
  drawLogin();
}

function drawWho() {
  const me = app.me;
  drawChip();
  if (me) rememberAvatars([me]);
  $('who').innerHTML = me
    ? `<button id="whoBtn" class="caret" data-tour="who" aria-haspopup="menu" data-tip="${esc(t('shell.whoTip'))}" aria-label="${esc(t('shell.whoMenu', { name: me.name }))}"><span class="whot"><span>${esc(me.name)}</span></span><span class="whoav">${avatar(me, 30)}</span></button>`
    : `<button id="whoBtn" class="caret" data-tour="who" aria-haspopup="menu" data-tip="${esc(t('shell.whoTipSignedOut'))}" aria-label="${esc(t('shell.whoMenuSignedOut'))}"><span class="whot"><span>${esc(t('menu.signedOut'))}</span></span><span class="whoav"><span class="av" aria-hidden="true" style="--s:30px;--av:#6b645c">${icon('user')}</span></span></button>`;
  // Ik in the rail: your own small picture. Signed out, Instellingen (per device) is what works.
  $('railMed').hidden = !me?.mediator; // Bemiddeling: only for the role (the server 404s anyone else)
  const ik = $('railIk') as HTMLAnchorElement;
  ik.querySelector('.railav')!.innerHTML = me ? avatar(me, 24) : icon('user');
  ik.setAttribute('href', me ? '/ik' : '/ik/instellingen');
  drawNewsDot();
}
// A Wat is nieuw entry this device has not seen: a dot on your picture (and in the menu).
function drawNewsDot() {
  const n = hasNews();
  $('who').classList.toggle('news', n);
  document.getElementById('whoBtn')?.setAttribute('aria-label', app.me ? t(n ? 'shell.whoMenuNews' : 'shell.whoMenu', { name: app.me.name }) : t(n ? 'shell.whoMenuSignedOutNews' : 'shell.whoMenuSignedOut'));
}
onNews(drawNewsDot);

// ---------- links: /i/<token> (invite / device), /s/<token> (shared collectie), #ak2… (code) ----------
// age: the "Ik ben 16 jaar of ouder" tick, for a join that makes a new account (U12).
function banner(textHtml: string, buttons: [string, () => void][], input = false, age = false) {
  delete $('inbox').dataset.wait;
  delete $('inbox').dataset.card; document.getElementById('inbFoot')?.remove();
  $('inbT').innerHTML = textHtml;
  $('inbName').hidden = !input;
  $('inbAge').hidden = !age;
  $('inbA').replaceChildren(...buttons.map(([l, f], i) => { const b = document.createElement('button'); b.textContent = l; if (i === 0) b.className = 'pri'; b.onclick = f; return b }));
  $('inbox').hidden = false;
  drawLogin();
  if (input && !document.getElementById('inbLogin')) $('inbName').focus();
}
const closeBanner = () => { $('inbox').hidden = true; delete $('inbox').dataset.wait; delete $('inbox').dataset.card; document.getElementById('inbFoot')?.remove(); drawLogin() };
/** A2 M47 (FT-7): an invitation to join shows as a card over a plain backdrop instead of a strip over
 *  the device library: who invites, the band, the tier and Meedoen first. Signed out, "Al een account?
 *  Log in" and the compact language picker sit below it. */
function inviteCard(signedOut: boolean) {
  const box = $('inbox');
  box.dataset.card = '1';
  if (!signedOut) return;
  const foot = document.createElement('div');
  foot.id = 'inbFoot';
  foot.innerHTML = `<span id="inbExisting">${esc(t('invite.existing'))} <button type="button" id="inbLogin">${esc(t('invite.login'))}</button></span>${languageSelect('inbLang')}`;
  box.append(foot);
  $('inbLogin').onclick = openLogin;
  $<HTMLSelectElement>('inbLang').onchange = e => chooseLanguage((e.target as HTMLSelectElement).value);
}
function leave() {
  closeBanner();
  if (app.me && !band() && app.me.workspace.slug) { location.replace('/b/' + app.me.workspace.slug + '/liedjes'); return }
  history.replaceState(null, '', '/liedjes'); route();
}

interface Pending { joining?: boolean; ticket: string; check: string; expires: number; device: boolean; band?: string; asked?: number }
const waitingKey = 'akkoord.pending';
// keyed: Meedoen made a passkey that goes along (A2 M28): the second way in is there, no sheet.
function welcome(me: Me, joining: boolean, keyed = false) {
  if (joining) markBandWelcome(me);
  // A fresh page in the band just joined (also when signed in to other bands),
  // on Vandaag: for every tier the start page names the first things to do
  // (a newcomer's Begin hier, aanhang's gigs), UX §4ad.
  sessionStorage.setItem('akkoord.hello', t('invite.welcome', { band: me.workspace.name, name: me.name }));
  // A2 M28: the second-way sheet waits for the newcomer's first answer (secondway.ts).
  if (!keyed) askAfterFirstAnswer();
  if (me.workspace.slug) { location.assign('/b/' + me.workspace.slug + '/'); return }
  app.me = me; emit('me'); closeBanner(); history.replaceState(null, '', '/'); route(); hello();
}

/** Signed up with a musician invite: a fresh start on Vandaag in no band, then K54's second-way sheet. */
// to: the night the request came from ("Ik wil meespelen", publicnight.go): the new account lands on it.
function welcomeMusician(me: Me, to = '/') {
  sessionStorage.setItem('akkoord.hello', uiText('adminMsg.hello', {name:me.name}));
  markWelcome();
  try { localStorage.removeItem('akkoord.band') } catch { /* storage disabled */ }
  location.assign(to);
}

// Keep the random claim ticket out of the URL. It stays in this browser
// (localStorage) until it is decided or withdrawn, so reopening Akkoord shows
// the request again (J36): a band request waits until a lid decides (J38), a
// device link expires after 15 minutes. The four digits on the screen only
// help people compare requests. stay: signed in elsewhere, the banner sits
// on top of the page they opened instead of replacing it.
function waitForApproval(p: Pending, stay = false) {
  if (!stay) history.replaceState(null, '', '/band');
  try { localStorage.setItem(waitingKey, JSON.stringify(p)) } catch { /* private tab */ }
  let stopped = false;
  function clear() {
    stopped = true;
    try { localStorage.removeItem(waitingKey); sessionStorage.removeItem(waitingKey) } catch { /* private tab */ }
  }
  const cancel = async () => {
    clear();
    await api('POST', '/api/claim', { ticket: p.ticket, cancel: true });
    if (stay) closeBanner(); else leave();
  };
  const hint = p.device ? t('invite.waitDevice', { path: esc(pairPath()) }) : t('invite.waitMember');
  const asked = p.asked ? new Date(p.asked * 1000).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  const until = p.expires ? t('invite.waiting', { time: fmtTime(p.expires) }) : t('invite.waitingOpen') + (asked ? ' ' + t('invite.askedOn', { date: esc(asked) }) : '');
  banner(`${p.band ? `<b id="inbPending">${t('invite.pendingAt', { band: esc(p.band) })}</b> ` : ''}<strong class="plate">${esc(p.check)}</strong> · ${hint} ${until}`,
    [[t(p.device ? 'common.cancel' : 'wait.withdraw'), cancel]]);
  // Signed out on a band link: the dialog opens beside the strip, not over it (login.ts).
  if (stay && !app.me) { $('inbox').dataset.wait = '1'; drawLogin() }
  async function poll() {
    if (stopped) return;
    const r = await api<Me>('POST', '/api/claim', { ticket: p.ticket }, true);
    if (stopped) return;
    if (r.status === 202 || r.status === 0 || r.status >= 500 || r.status === 429) {
      window.setTimeout(poll, r.status === 202 ? 2200 : r.status === 429 ? 60000 : 6000);
      return;
    }
    clear();
    if (r.ok) welcome(r.j, !!p.joining);
    else banner(t('invite.denied'), [[t('common.close'), stay ? closeBanner : leave]]);
  }
  poll();
}

const problem = (status: number) => t(status === 429 ? 'common.tooManyRetry' : !status || status >= 500 ? 'common.offline' : 'invite.bad');

async function links(): Promise<boolean> {
  const p = here();
  let m: RegExpExecArray | null;
  // A request to join that still waits, also after reopening Akkoord (J36,
  // J38). Signed out it is the page; signed in (asking to join one more
  // band) it is a strip above whatever page opens.
  const invite = /^\/(?:i|d)\//.test(p);
  if (!invite) {
    try {
      const pending: Pending | null = JSON.parse(localStorage.getItem(waitingKey) || sessionStorage.getItem(waitingKey) || 'null');
      if (pending?.ticket && (!pending.expires || pending.expires * 1000 > Date.now())) {
        if (!app.me && (p === '/band' || p === '/')) { waitForApproval(pending); return true }
        // Signed out on any other band link (a set or song a bandmate posted): the
        // strip stays above the Inloggen dialog, digits and Verzoek intrekken included.
        if (app.me ? !pending.device : gated()) waitForApproval(pending, true);
      } else if (pending) { localStorage.removeItem(waitingKey); sessionStorage.removeItem(waitingKey) }
    } catch { /* storage disabled */ }
  }
  if ((m = /^\/(?:i\/((?:[\w-]+\/)?[\w-]+)|d\/([\w-]+))\/?$/.exec(p))) {
    const tok = m[1] || m[2], r = await api('GET', '/api/invites/' + tok);
    // A musician invite (uitnodigen.ts): no band; the account lands on Vandaag.
    if (r.ok && r.j?.musician) { await musicianJoin(tok, r.j, banner, leave, welcomeMusician); return true }
    const until = r.j?.until ? new Date(r.j.until + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const as = r.j?.tier === 'invaller' && r.j?.coach ? (until ? t('invite.asCoachUntil', { date: esc(until) }) : t('invite.asCoach'))
      : r.j?.tier === 'invaller' ? (until ? t('invite.asInvallerUntil', { date: esc(until) }) : t('invite.asInvaller')) : r.j?.tier === 'aanhang' ? t('invite.asAanhang') : r.j?.tier === 'lid' ? t('invite.asLid') : '';
    // C16: aanhang is the inner circle; the invite says who that is and what they see.
    // A2 M47 (FT-7): every tier says in one line what it means.
    const what = r.j?.tier === 'aanhang' ? 'invite.aanhangWhat' : r.j?.tier === 'lid' ? 'invite.whatLid' : r.j?.tier === 'invaller' ? (r.j?.coach ? 'invite.whatCoach' : 'invite.whatInvaller') : '';
    const about = what ? ` <span id="${what === 'invite.aanhangWhat' ? 'inbAanhang' : 'inbTierWhat'}">${t(what)}</span>` : '';
    // Who invites, by first name (store InviteInfo.Inviter), and the band.
    const head = r.j?.workspace ? `<span id="inbHead">${r.j.inviter ? t('invite.byWho', { who: esc(r.j.inviter), band: esc(r.j.workspace.name), as }) : t('invite.forBand', { band: esc(r.j.workspace.name), as })}</span>` : '';
    const close: [string, () => void] = [t('common.close'), leave], notNow: [string, () => void] = [t('common.notNow'), leave];
    // A personal invite (DESIGN §6.1): made for one person, in at once.
    // A founding group link (M20) admits at once too, and says so the same way (A2 M47).
    const personal = r.j?.for ? `<span id="inbPersonal">${esc(t('personal.joinPage', { name: r.j.for }))}</span> `
      : r.j?.founding ? `<span id="inbFounding">${esc(t('invite.foundingNow'))}</span> ` : '';
    // Keep the account the person saw, even if a different tab signs out or switches accounts.
    const expected = app.me?.account ?? 0;
    let sending = false;
    // A2 M28 (leader 25 Dec, "Bij Meedoen zelf"): for a new account, Meedoen also makes
    // the passkey, in the same tap; "Zonder passkey" joins without it.
    const join = async (name?: string, force = false, key = false) => {
      if (sending) return;
      sending = true;
      const j = await api('POST', '/api/join', { token: tok, name, force, expected_account: name ? expected : undefined, age16: $<HTMLInputElement>('inbAgeBox').checked });
      sending = false;
      if (j.status === 409 && j.j?.session_changed) { location.reload(); return }
      if (j.status === 409 && j.j?.name_taken) { // probably them, on a new device
        banner(t('invite.nameTaken', { name: esc(name) }), [[t('invite.login'), openLogin], [t('invite.joinAnyway'), () => join(name, true, key)], notNow]);
        $('inbA').querySelector('button')!.id = 'inbLogin';
        return;
      }
      if (!j.ok) { banner(refusedText(j.j) ?? problem(j.status), [close]); return }
      const joining = !r.j.device && !r.j.member;
      if (j.status === 202) waitForApproval({ ...j.j, device: !!r.j.device, band: r.j.workspace?.name, joining });
      else if (key) await keyThenWelcome(j.j, joining);
      else welcome(j.j, joining);
    };
    // The passkey right after the join signed this device in. A synced one is the
    // second way in, so no sheet follows; anything else asks after the first answer.
    const keyThenWelcome = async (me: Me, joining: boolean) => {
      const made = await joinPasskey();
      if (made === 'gesture') { // the browser wants its own tap: one more, on the strip
        banner(`<span id="inbKeyAgain">${esc(t('invite.keyAgain'))}</span>`, [[t('invite.keyMake'), async () => {
          const again = await joinPasskey();
          welcome(me, joining, again === 'synced');
        }], [t('invite.keySkip'), () => welcome(me, joining)]]);
        return;
      }
      welcome(me, joining, made === 'synced');
    };
    // "Zonder passkey": a quiet link beside Meedoen, only where a passkey can be made.
    const noKey = (go: () => void) => {
      const b = document.createElement('button');
      b.type = 'button'; b.id = 'inbNoKey'; b.textContent = t('invite.noKey'); b.onclick = go;
      $('inbA').append(b);
    };
    // A2 FT-9: an old link from the chat (expired, used or withdrawn) says what happened and who
    // to ask; signed out, Inloggen for whoever already joined; signed in, the way to their band.
    // Nothing about the band: the link no longer opens it.
    if (r.status === 404) {
      if (app.me) banner(`<span id="inbGone">${esc(t('invite.gone'))}</span>`, [[t('invite.goneBands'), leave], close]);
      else banner(`<span id="inbGone">${esc(t('invite.gone'))}</span> <span id="inbGoneAccount">${esc(t('invite.goneAccount'))}</span>`, [[t('invite.login'), openLogin], close]);
      // Signed out the button is the invite's own Log in (login.ts onInvitation opens the card beside the strip).
      $('inbA').querySelector('button')!.id = app.me ? 'inbGoneGo' : 'inbLogin';
    } else if (!r.ok) banner(problem(r.status), [close]);
    else if (r.j.device && !r.j.approval) { // a pairing code: this device signs in as its owner (all bands)
      banner(t(app.me ? 'invite.deviceSignedIn' : 'invite.deviceAsk'), [[t('invite.signIn'), () => join()], notNow]);
    } else if (r.j.device && r.j.approval) {
      banner(t('invite.linkAsk'), [[t('invite.link'), () => join()], notNow]);
    } else if (r.j.seat) { // a seat claim (V12): take over that seat with its history; the seat keeps its name
      const seat = t('seat.joinPage', { name: esc(r.j.seat), band: esc(r.j.workspace.name), as }) + about;
      if (app.me && (app.me.bands ?? [app.me.workspace]).some(b => b.id === r.j.workspace.id)) {
        banner(`${seat} ${t('seat.alreadyIn', { band: esc(r.j.workspace.name) })}`, [close]);
      } else if (app.me) {
        banner(`${seat} ${t('seat.joinSignedIn', { name: esc(app.me.name) })}`, [[t('seat.joinGo'), () => join(r.j.seat)], notNow]);
      } else {
        const withKey = await serverPasskeys();
        const go = (key = withKey) => {
          if (!$<HTMLInputElement>('inbAgeBox').checked) { $('inbAgeBox').focus(); toast(t('invite.age16Need'), 6000, 'shake'); return }
          join(r.j.seat, false, key);
        };
        banner(`<span id="inbSeat">${seat}</span>`, [[t('seat.joinGo'), () => go()], notNow], false, true);
        inviteCard(true);
        if (withKey) noKey(() => go(false));
      }
    } else if (r.j.member) {
      const already = app.me && (app.me.bands ?? [app.me.workspace]).some(b => b.id === r.j.workspace.id) && app.me.name === r.j.member;
      banner(already ? t('invite.alreadyAs', { name: esc(r.j.member) }) : t('invite.signInAs', { name: esc(r.j.member), band: esc(r.j.workspace.name) }),
        already ? [close] : [[t('invite.signIn'), () => join()], notNow]);
    } else if (app.me && (app.me.bands ?? [app.me.workspace]).some(b => b.id === r.j.workspace.id)) {
      const b = app.me.bands?.find(x => x.id === r.j.workspace.id);
      banner(t('invite.alreadyMember', { band: esc(r.j.workspace.name) }), b?.slug ? [[t('invite.toBand'), () => switchTo(b.slug)], close] : [close]);
    } else if (app.me) { // signed in: join as yourself, keep your other bands
      const go = () => { const n = $<HTMLInputElement>('inbName').value.trim(); if (!n) { $('inbName').focus(); return } join(n) };
      $('inbName').onkeydown = e => { if (e.key === 'Enter') go() };
      const mine = (app.me.bands ?? [app.me.workspace]).map(b => b.name).filter(Boolean);
      banner(head + about + personal + `<span id="inbAsk">${t(mine.length ? 'invite.asMeAlso' : 'invite.asMe', { name: esc(app.me.name), bands: esc(new Intl.ListFormat(locale()).format(mine)) })}</span>`,
        [[t(r.j.approval ? 'invite.ask' : 'invite.go'), go], notNow], true);
      inviteCard(false);
      $<HTMLInputElement>('inbName').value = app.me.name;
    } else { // a new account: name and the 16+ tick
      // A request (Toegang vragen) makes no account yet: nothing to put a passkey on.
      const withKey = !r.j.approval && await serverPasskeys();
      const go = (key = withKey) => {
        const n = $<HTMLInputElement>('inbName').value.trim();
        if (!n) { $('inbName').focus(); return }
        if (!$<HTMLInputElement>('inbAgeBox').checked) { $('inbAgeBox').focus(); toast(t('invite.age16Need'), 6000, 'shake'); return }
        join(n, false, key);
      };
      $('inbName').onkeydown = e => { if (e.key === 'Enter') go() };
      banner(`${head}${about}${personal}<span id="inbAsk">${esc(t('invite.nameQ'))}</span>`,
        [[t(r.j.approval ? 'invite.ask' : 'invite.go'), () => go()], notNow], true, true);
      inviteCard(true);
      if (withKey) noKey(() => go(false));
      if (r.j.for) $<HTMLInputElement>('inbName').value = r.j.for; // the name the lid typed; theirs to change
    }
    return true;
  }
  if ((m = /^\/ruimte\/([\w-]+)\/?$/.exec(p))) { await spaceInvite(m[1], banner, leave); return true }
  if ((m = /^\/koppel\/([\w-]+)\/?$/.exec(p))) { koppelLink(m[1], banner, leave); return true }
  if ((m = /^\/s\/([\w-]+)$/.exec(p))) {
    const r = await api('GET', '/api/s/' + m[1]);
    if (r.ok && r.j.kind === 'voicing_sheet') offer(clean(r.j.sheet));
    else if (r.ok && r.j.kind === 'scat') showScat(r.j, leave);
    // A link of a band that moved away (moves.go): its calm line, never the new server.
    else banner(r.status === 410 && typeof r.j?.message === 'string' ? esc(r.j.message) : problem(r.status), [[uiText('firstcard.close'), leave]]);
    return true;
  }
  const h = decodeURIComponent(location.hash.slice(1));
  if (/^(ak2|AK1)/.test(h)) {
    try { offer(clean(await dec2(h))); return true } catch { /* not a code */ }
  }
  return false;
}
function offer(s: any) {
  banner(`${uiText('uiShell.erIsEenCollectieMet')}${esc(s.name)}” (${s.chords.length} ${uiText('uiShell.akkoorden')}`, [
    [uiText('songs.import'), () => { addCollection(s); closeBanner(); history.replaceState(null, '', '/grepen'); route(); mascot('nod') }],
    [uiText('request.ignore'), leave]]);
}

// ---------- start ----------
applyTheme();
// The offline state from the first request on (the sign-in check below).
setNetHook(noteNet);
// Everything below draws text, so it runs once the interface language is known
// (start() in the boot below): a label built before the catalogue loads stays Dutch.
function start() {
  initTips();
  initKeepTyping(); // the field being typed in keeps focus and caret through any redraw (Q32)
  initRescroll(); // iPad: list panes rebuild their touch scroller after a content swap (M72)
  initViewPick();
  // The listening volume: before the views, so its slider keys come before their key handlers.
  initListen();
  initListenCount();
  initOffline();
  initTravel();
  initLive();
  initInk();
  initOwnMargin();
  initRemarkMarks();
  for (const l of document.querySelectorAll<HTMLElement>('.slist')) dragWidth(l, '--lw', 270, 180, 520, 'right', uiText('copy.resizeList'), l.parentElement!);
  dragWidth($('insp'), '--iw', 400, 300, 760, 'left', uiText('copy.resizePane'));
  fillIcons();
  initSongs();
  initSets();
  initPlanner();
  initPractice();
  initRecordings();
  initPreviews();
  initMedia(); initVideos();
  initRehearsal();
  initAfspraak();
  initBroadcasts();
  initSessionPage();
  initSessies();
  initNeeds(); // what the band needs from a rehearsal room
  initOverleg();
  initTalk();
  initSearch();
  initAppMenus();
  initPills();
  initGrepen();
  initBand();
  initIk();
  initTour(route);
  initTourMock(route); // a chapter's examples (F11): the engine's hooks start and end them
  initHelp();
  initHulp(); // Hulp (F18): Zoeken finds its chapters and explanations; Laat het zien and Hoe? start the tour
  initNotify(); // browser notifications on this device
  initPrefs();
  initTiers();
  initCrew();
  initSecurity();
  initMail();
  initReclaims();
  initBeheer();
  initAbout();
  initReport();
  initVolgen(); // Volgen buttons anywhere (volgen.ts)
  initKladblok(); // the evening's kladblok (kladblok.ts): after Samen and the stage exist
  // Nu speelt (the expanded mini player) and the player keys: last, so its key handler runs after every other.
  initNowPlaying();
  initResume(); // W54: Verder luisteren and Verder meespelen in the mini player's place, kept per band
  initSamen(route);
  initBottom();
  on('me', drawWho);
  // The band's name or logo changed: the chip (and the list of bands) follows.
  on('band', async () => { const r = await api<Me['bands']>('GET', '/api/bands', undefined, true); if (r.ok && app.me) app.me.bands = r.j; drawChip() });
  on('me', () => { drawLogin(); if (gated() && document.body.dataset.ready && !$('vSkel').classList.contains('active')) route() });
  addEventListener('popstate', drawLogin);
  on('profile', drawWho);
  // Your picture in the header opens the Ik menu (click, right click or long press).
  $('who').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('#whoBtn'); if (b) menu(b, whoItems(), t('rail.ik'), 'end') });
  document.addEventListener('click', rememberTab, true);
  onCtx($('who'), target => target.closest('#whoBtn') ? whoItems() : null, () => t('rail.ik'));
  document.addEventListener('click', e => {
    // Rail links and in-app links (/liedjes/3 from a setlist) stay in the app.
    // (Links may already carry this tab's band, see fixHref; another band's is a real navigation.)
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="/"]');
    if (!a || e.defaultPrevented || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey || a.hasAttribute('download')) return;
    const mine = '/b/' + band();
    let h = a.getAttribute('href')!;
    if (band() && (h === mine || h.startsWith(mine + '/'))) h = h.slice(mine.length) || '/liedjes';
    if (!a.hasAttribute('data-nav') && !/^\/(live|vandaag|liedjes|setlijsten|grepen|oefenen|opnames|planner|repetitie|afspraak|overleg|scene|band|ik|agenda|beheer|bemiddeling|aanvragen|avond|over|afspraken|nieuw|hulp)(\/|$|\?|#)/.test(h)) return;
    e.preventDefault();
    if (a.matches('nav.rail a[data-nav]')) h = sectionHome(h);
    if (here() + location.search + location.hash !== h) history.pushState(null, '', h);
    route();
  });
  // In-app links carry no band; for a new tab or a copied link they get this tab's.
  const fixHref = (e: Event) => {
    const a = (e.target as HTMLElement).closest?.<HTMLAnchorElement>('a[href^="/"]');
    const h = a?.getAttribute('href');
    if (a && h && !a.hasAttribute('download') && !a.hasAttribute('data-band-link')) { const p = pagePath(h); if (p !== h) a.setAttribute('href', p) }
  };
  for (const t of ['pointerdown', 'focusin', 'contextmenu', 'auxclick']) document.addEventListener(t, fixHref, true);
  // A pen touched this device (persona audit 23 Dec): from then on Ik → Instellingen shows the Pen rows (ik.ts).
  const penSeen = (e: PointerEvent) => {
    if (e.pointerType !== 'pen') return;
    try { localStorage.setItem('akkoord.pen', '1') } catch { /* private mode: the rows stay hidden */ }
    document.removeEventListener('pointerdown', penSeen, true);
    dispatchEvent(new Event('akkoord-pen'));
  };
  if (!localStorage.getItem('akkoord.pen')) document.addEventListener('pointerdown', penSeen, true);
  addEventListener('popstate', async e => {
    const restore = e.isTrusted ? returning() : null;
    await route();
    if (restore) requestAnimationFrame(restore);
  });
  $('inspShade').onclick = dismissInspector;
  $('railMore').onclick = () => {
    const b = $('railMore');
    const links = moreTabs();
    const text = (a: HTMLElement) => [...a.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim();
    // By the loop (U85): Setlijsten (M32) first, then Terugluisteren (Opnames, Sessies) under its own heading, then the scene and mediation, then Band;
    // signed out, the band's work comes first and Ik sits apart at the bottom, as in the rail.
    const group = (nav: string) => nav === 'opnames' ? 1 : ['overleg', 'scene', 'bemiddeling'].includes(nav) ? 2 : nav === 'band' ? 3 : nav === 'ik' ? 4 : 0;
    links.sort((x, y) => group(x.dataset.nav!) - group(y.dataset.nav!));
    // The bar's third slot (SC16): the one of Scene and Oefenen that sits here can take the other's place in one tap.
    // Automatisch never moves it (S97 V1): when the person mostly opens the other one, this row asks instead, and a
    // tap keeps Automatisch with the new slot (bar3Shown); any other swap is the person's own choice (bar3).
    // A suggestion is never news: Meer gets no dot for it.
    const now = bar3(), other = now === 'scene' ? 'oefenen' : 'scene', auto = !settings.bar3, asks = auto && bar3Suggestion() === other;
    const swap: CtxItem[] = ['lid', 'invaller'].includes(document.body.dataset.tier ?? '') && links.some(a => a.dataset.nav === other)
      ? ['-', { label: t(asks ? 'rail.suggestBar' : 'rail.toBar', { name: t('rail.' + other) }), hint: asks ? t('rail.suggestBarHint', { name: t('rail.' + other), other: t('rail.' + now) }) : t('rail.toBarHint', { name: t('rail.' + now) }), icon: 'move',
        run: () => { setSetting(asks ? 'bar3Shown' : 'bar3', other); toast(t('rail.toBarDone', { name: t('rail.' + other), other: t('rail.' + now) }), 4000, 'nod') } }]
      : [];
    menu(b, [...links.flatMap((a, i): CtxItem[] => {
      const g = group(a.dataset.nav!), prev = i ? group(links[i-1].dataset.nav!) : -1;
      return [...(i && g !== prev ? ['-' as const] : []), ...(g === 1 && prev !== 1 ? [{ label: t('rail.terugluisteren') }] : []), {
        label: [text(a), a.querySelector('span[id]:not([hidden])')?.textContent].filter(Boolean).join(' ') || a.dataset.nav!,
        lead: a.dataset.nav === 'ik' ? a.querySelector('.railav')!.innerHTML : a.querySelector('svg')?.outerHTML ?? (a.querySelector('[data-ic]') as HTMLElement | null)?.innerHTML,
        on: a.classList.contains('on'), run: tapNow(a)
      }];
    }), ...swap], t('rail.more'), 'end');
  };
  // The logo leads to the start page (UX §4ad), the mascot nods either way.
  $('logo').addEventListener('click', () => {
    mascot('nod');
    if (!app.me || here() === '/vandaag') return;
    history.pushState(null, '', '/vandaag'); void route();
  });
  // A link for the keyboard too (role=link, tabindex=0): Enter follows it.
  $('logo').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); $('logo').click() } });
  addEventListener('keydown', e => { if (!e.defaultPrevented && !document.querySelector('dialog[open]') && e.key === 'Escape' && $('stage').hidden && !$('insp').hidden) dismissInspector() });
}

// Old URLs (no /b/{band}): an object link opens in the band that has it,
// anything else in the band this device used last.
// Any object route (goneinfo.ts bareObject): the server answers only with a band where you may see it.
async function bandOf(to: string) {
  const o = bareObject(here(), location.search);
  if (!o) return to;
  const x = await api<{ slug: string }>('GET', `/api/bands/resolve?${o.kind}=${o.id}`, undefined, true);
  return x.ok ? x.j.slug : to;
}
const PUBLIC = /^\/(i|d|s|ruimte|koppel|aanhang)\/|^\/aanvragen\/?$|^\/avond(\/|$)/;
onBandLost(slug => bandGone(slug));
let started = false;
onBandMoved(m => { if (started) showMoved(m) });

(async () => {
  // A bare URL (the home-screen icon opens /liedjes): the band this device used
  // last, without asking the server first, so it also works offline.
  const last = localStorage.getItem('akkoord.band');
  if (!band() && last && !crewInvite() && !PUBLIC.test(here()) && !/^#(ak2|AK1)/.test(decodeURIComponent(location.hash))) {
    const to = await bandOf(last); // an object link opens in the band that has it (online)
    location.replace('/b/' + to + here().replace(/^\/songs/, '/liedjes') + location.search + location.hash); return;
  }
  // The interface language: its catalogue loads next to /api/me, before anything is drawn.
  const [r] = await Promise.all([api<Me>('GET', '/api/me'), startLanguage()]);
  start();
  localize(document.body); // the rail, Ik tabs and song bar in app.html
  $<HTMLInputElement>('inbName').placeholder = $('inbName').ariaLabel = t('invite.namePlaceholder');
  $('inbAgeT').textContent = t('invite.age16'); $('inbAgeLink').textContent = t('invite.age16Terms');
  if (r.status === 404 && r.j?.band === false && band()) { bandGone(band()); return }
  started = true;
  if (r.status === 410 && r.j?.moved && band()) { showMoved(r.j.moved); document.body.dataset.ready = '1'; return }
  if ((r.status === 0 || r.status === 503 && !navigator.onLine) && !PUBLIC.test(here()) && await resumeTravel()) {
    // No band identity offline. Expose only explicitly retained music.
    for (const el of [...Object.values(VIEWS),'vSkel']) $(el).classList.toggle('active',el==='vScene');
    showTravelOnly($('vScene'));
    document.body.dataset.ready = '1';
    return;
  }
  if (r.ok) app.me = r.j;
  if (app.me && !band() && !PUBLIC.test(here()) && !/^#(ak2|AK1)/.test(decodeURIComponent(location.hash))) {
    const to = await bandOf(app.me.workspace.slug ?? '');
    if (to) { location.replace('/b/' + to + here().replace(/^\/songs/, '/liedjes') + location.search + location.hash); return }
  }
  if (band()) setAvatarBase('/api/b/' + band());
  if (band() && app.me) localStorage.setItem('akkoord.band', band());
  if (band() && app.me) void takeConcept(); // a draft carried from the old server (conceptin.ts)
  if (!app.me && r.status === 401) localStorage.removeItem('akkoord.band');
  drawWho();
  hello();
  emit('me');
  spotifyReturn(); // back from Spotify's consent, on whatever page the member started it
  if (!(await links())) await route();
  else { for (const el of Object.values(VIEWS)) $(el).classList.remove('active'); $('vSongs').classList.add('active'); await showSongs(null) }
  if (app.me && welcomeDue()) void openSecondWay('join'); // just signed up with a musician invite: K54's second way in
  document.body.dataset.ready = '1';
})();
