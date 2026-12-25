import { DESK } from './widths.ts';
import { lastAttachText } from './convattach.ts';
import { bandReadonly } from './bandgate.ts';
import { serverProblem } from './serverproblem.ts';
import { helpDetails } from './help.ts';
import { t as uiText, uiAttribute, uiTable, tn } from './i18n.ts';
import {mountChannelLive} from './scenelive.ts';
import { showRequests } from './privacy.ts';
import { answerCredit } from './releaseinfo.ts';
import { t as tr, tn, locale } from './i18n.ts';
import { showGone, isGone } from './gone.ts';
import { previewHtml } from './preview.ts';
import { loadRegions } from './regions.ts';
import { pendingShare } from './spaceshare.ts';
import { guide } from './guide.ts';
import { batch } from './batch.ts';
// The Overleg area (/overleg): the band's channels, the subject threads and
// proposals (overleg.ts), shared spaces with other bands, and the notice list
// in the top bar. The band directory with connection requests and blocks, and
// another band's card, live here too but show under Scene → Bands
// (sceneview.ts calls showDirectory).
// Every conversation renders with conv.ts; the server decides who sees what.

import { settingsReady } from './prefs.ts';
import { $, esc, api, app, toast, arm, copy, inspector, closeInspector, on, here, band, full, may, bp, tier, menu, modal, settings, setSetting, nav, onCtx, load, TIER_NAME, type Tier, type CtxItem } from './core.ts';
import { partName } from './firstday.ts';
import { contextLink } from './context.ts';
import { badgePills, type Badge } from './badges.ts';
import { switchTo, rightsOnce } from './bands.ts';
import { icon } from './icons.ts';
import { firstStep } from './firststep.ts';
import { volHtml } from './listen.ts';
import { refreshProfileLinks, linkPills, factChips, gigTimeline, faceList } from './bandpage.ts';
import { avatarColor, initials } from './avatar.ts';
import { followButton, setFollow, supporterFollow } from './volgen.ts';
import { bandChannel } from './kanaal.ts';
import { onLive } from './live.ts';
import { ago } from './quorum.ts';
import { mountConv, cardHtml, type ConvInfo, type Card, type Person } from './conv.ts';
import { convCss } from './convcss.ts';
import { reportButton, blockPerson } from './report.ts';
import { bandTalk, onCounts, openThread, refreshTalk, startTopic, type Counts } from './overleg.ts';
import { sceneLive } from './scene.ts';
import { chordSign, openChords, type Chord } from './akkoorden.ts';
import { installStaffCss } from './staff.ts';
import { decisionLabel, shortWhen, type Thread } from './threads.ts';
import { avatar } from './avatar.ts';
import { messageBandmate } from './gesprek.ts';
import { joinedPleinen, loadPleinen, initPleinen, forumNews } from './pleinen.ts';

// One evening, two bands (E80, store/doublebill.go): what changed on the shared card.
const BILL_NOTICE: Record<string, string> = { samen: 'bill.nStart', samenja: 'bill.nConfirmed', samenrond: 'bill.nRond', samentijd: 'bill.nTime', samenregel: 'bill.nLine',
  samenaf: 'bill.nOff', samenweg: 'bill.nGuestOff', samendag: 'bill.nDay', samengeld: 'bill.nCost', samenherinner: 'bill.nRemind' };

interface Chan extends ConvInfo { unread: number; last_at: number; messages?: number; people?: number[]; last_body?: string; last_by?: string; last_member?: number }
interface SpaceBand { id: number; name: string; accepted_by: string; joined_at: number; mine?: boolean; badges?: Badge[] }
interface Space { id: number; name: string; created_at: number; bands: SpaceBand[] }
interface SpaceItem extends Card { shared_by: string; created_at: number; copyable?: boolean; with_lyrics?: boolean }
interface Profile { use_profile?: boolean; band: number; name: string; listed: boolean; city: string; style: string; about: string; state?: string; connection?: number; shared?: boolean; space?: number; badges?: Badge[]; contact?: boolean; followed?: boolean;
  // The band page (bandpage.ts), when the band lets us see it.
  bio?: string; logo?: number; region?: string; region_name?: string; genres?: string[]; links?: Record<string, string>;
  gigs?: { event: number; day: string; part: string; start?: string; place?: string }[]; takes?: { id: number; name: string; day: string; audio: string; duration: number }[];
  names?: { member: number; name: string; roles?: string[]; photo?: string }[] }
interface ContactPerson { member: number; name: string; instrument?: string; state?: string }
interface Conn { id: number; from: number; from_name: string; to: number; to_name: string; by: string; note?: string; state: string; incoming: boolean; space?: number; created_at: number }
export interface Notice { path?: string; crew_start?: string; crew_part?: string; credit?: number; night?: string; expense?: number; event?: number; what?: string; event_kind?: string; new_day?: string; subject_id?: number; id: number; kind: string; at: number; read: boolean; home?: string; home_slug?: string; by?: string; band?: string; conv?: number; conv_title?: string; space?: number; space_name?: string; message?: number; excerpt?: string; connection?: number; state?: string; batch?: number; count?: number; recording?: number; rec_name?: string; day?: string; t?: number; subject?: string; tier?: string; joining?: boolean; one_lid?: boolean; for?: string; until?: number; refuser?: string; seat?: boolean; group?: boolean; request?: number; post?: number; instrument?: string; plan_label?: string; page?: string; plein?: number; plein_title?: string; follow_band?: number; follow_card?: number; following?: boolean; lines?: { owner: string; title: string; page: string }[] }

/** Scene → Bands (/scene/bands) and another band's card (/scene/bands/{id}). */
export type DirRoute = { kind: 'bands' } | { kind: 'band'; id: number };
type Route = { kind: 'conv'; id: number } | { kind: 'topics' } | { kind: 'space'; id: number } | { kind: 'new'; space: number } | { kind: 'home' } | { kind: 'inbox' }
  | { kind: 'newspace' } | DirRoute;

let route: Route = { kind: 'home' };
let chans: Chan[] = [];
let spaces: Space[] = [];
let spaceChans: Record<number, Chan[]> = {};
let directs: Chan[] = []; // Privé: my 1-on-1s across bands (the account's, in every band)
let counts: Counts | null = null;

// Audiences and their tooltips, in the interface language (functions: the catalogue loads after the modules).
const aud = (): Record<string, [string, string]> => ({
  band: ['hash', tr('talk.audBand')], internal: ['lock', tr('talk.audInternal')], aanhang: ['people', tr('talk.audAanhang')], private: ['lock', tr('talk.audPrivate')], space: ['hash', tr('talk.audSpace')],
  direct: ['chat', tr('talk.audDirect')],
});
/** What an audience means, on the header label's tooltip (no standing banner above the chat). */
const audTip = (): Record<string, string> => ({
  aanhang: tr('talk.audAanhangTip'),
  space: tr('talk.audSpaceTip'),
  direct: tr('talk.audDirectTip'),
});
/** The inbox filters: the ids stay Dutch (they are in the URL), the buttons follow the language. */
const groupName = (g: string) => (({ Alles: tr('talk.all'), Ongelezen: tr('talk.unread'), Privé: tr('talk.audPrivate'), Ruimtes: tr('talk.spaces'), Band: tr('rail.band'), Pleinen: tr('talk.fromPleinen'), Onderwerpen: tr('talk.topics'), Voorstellen: tr('talk.proposals') }) as Record<string, string>)[g] ?? g;
const go = (path: string) => { if (here() + location.search + location.hash !== path) history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')) };

function parse(p: string): Route {
  let m: RegExpExecArray | null;
  if ((m = /^\/overleg\/(\d+)\/?$/.exec(p))) return { kind: 'conv', id: +m[1] };
  if (p === '/overleg/inbox') return { kind: 'inbox' };
  if (/^\/overleg\/onderwerpen\/?$/.test(p)) return { kind: 'topics' };
  if (/^\/overleg\/ruimte\/nieuw\/?$/.test(p)) return { kind: 'newspace' };
  if ((m = /^\/overleg\/ruimte\/(\d+)\/?$/.exec(p))) return { kind: 'space', id: +m[1] };
  if ((m = /^\/overleg\/nieuw(?:\/(\d+))?\/?$/.exec(p))) return { kind: 'new', space: m[1] ? +m[1] : 0 };
  return { kind: 'home' };
}

/** Nieuw kanaal and Onderwerpen need a lid or invaller (POST /api/convs, GET
 *  /api/threads); Nieuwe ruimte needs the band's beheer (POST /api/spaces,
 *  /api/connections). Anyone else following an old or shared link lands on
 *  their Inbox, where the side list leads (aanhang, oud-lid, geen and crew). */
const mayOpen = (k: Route['kind']) => k === 'new' || k === 'topics' ? full() : k === 'newspace' ? full() && may('beheer') : true;

let sideVersion = 0;
async function loadSide() {
  const ticket = ++sideVersion, who = app.me;
  const current = () => ticket === sideVersion && app.me === who && $('vTalk').classList.contains('active');
  // Aanhang: their channels only (spaces between bands are the band's business).
  const personal = tier() === 'geen' || tier() === 'oud-lid';
  const [c, s, d] = await Promise.all([personal ? Promise.resolve({ ok: true, j: [] as Chan[] }) : api<Chan[]>('GET', '/api/convs?kind=channel', undefined, true), full() ? api<Space[]>('GET', '/api/spaces', undefined, true) : Promise.resolve({ ok: true, status: 200, j: [] as Space[] }),
    api<Chan[]>('GET', '/api/gesprekken', undefined, true), loadPleinen()]);
  if (!current()) return false;
  if (d.ok) directs = d.j;
  const rooms = s.ok ? s.j : spaces;
  const per = await batch(rooms, sp => api<Chan[]>('GET', `/api/convs?space=${sp.id}&kind=channel`, undefined, true), current);
  if (!per) return false;
  if (c.ok) chans = c.j.sort((a, b) => a.id - b.id); // a stable order: as made
  spaces = rooms;
  spaceChans = {};
  spaces.forEach((sp, i) => { spaceChans[sp.id] = per[i].ok ? per[i].j.sort((a, b) => a.id - b.id) : [] });
  return true;
}

let directsBusy = false;
async function loadDirects() {
  if (directsBusy) return;
  directsBusy = true;
  const who = app.me, r = await api<Chan[]>('GET', '/api/gesprekken', undefined, true);
  directsBusy = false;
  if (r.ok && app.me === who) { directs = r.j; if ($('vTalk').classList.contains('active')) drawSide() }
}

function chanLink(c: Chan, on: boolean) {
  const n = counts?.channels?.[c.id] ?? c.unread;
  // Muted (announce.go): quiet in the list, no dot; Mededelingen still reach you.
  return `<a class="tch${on ? ' on' : ''}${n ? ' unread' : ''}${c.muted ? ' muted' : ''}" href="/overleg/${c.id}" data-conv="${c.id}">${icon(aud()[c.scope]?.[0] ?? 'hash')}<span class="grow">${esc(c.title)}</span>${c.muted ? `<span class="tchm" title="${uiAttribute('context.silent')}">${icon('belloff')}</span>` : n ? `<i class="udot" title="${tr('talk.newCount', { n })}"></i>` : ''}</a>`;
}

/** Privé: the 1-on-1s, "Naam · Band" of the other, newest first (none: no section). */
function directSide(cur: number) {
  if (!directs.length) return '';
  return `<h4 class="tkdm">${tr('talk.directs')}</h4>${directs.map(c => {
    const n = counts?.directs?.[c.id] ?? c.unread;
    return `<a class="tch${c.id === cur ? ' on' : ''}${n ? ' unread' : ''}" href="/overleg/${c.id}" data-conv="${c.id}" data-direct="${c.id}">${icon('chat')}<span class="grow">${esc(c.other ?? c.title)}</span>${n ? `<i class="udot" title="${n} ${uiAttribute('plays.new')}"></i>` : ''}</a>`;
  }).join('')}`;
}

const anyUnread = () => (counts?.topics ?? 0) + Object.values(counts?.channels ?? {}).filter(Boolean).length + Object.values(counts?.spaces ?? {}).filter(Boolean).length + Object.values(counts?.directs ?? {}).filter(Boolean).length > 0;
/** ✓ Alles gelezen, only while something is unread. */
const allReadButton = () => anyUnread() ? `<button class="sm btn" data-a="allread" id="tAllRead" data-tip="${tr('talk.allRead')}" aria-label="${tr('talk.allRead')}">${icon('check')}</button>` : '';

function sideHtml() {
  const cur = route.kind === 'conv' ? route.id : 0, open = chans.filter(c => !c.archived_at), gone = chans.filter(c => c.archived_at);
  const topicsUnread = (counts?.topics ?? 0) > 0;
  const chanList = `${open.map(c => chanLink(c, c.id === cur)).join('')}
    ${gone.length ? `<details class="tkarch"><summary class="small">${tr('talk.archived', { n: gone.length })}</summary>${gone.map(c => chanLink(c, c.id === cur)).join('')}</details>` : ''}`;
  const gesprekken = directSide(cur);
  // Beside the Inbox its own header holds ✓ (S48), so the side list has no second one.
  const allRead = route.kind !== 'inbox' ? allReadButton() : '';
  const inbox = `<a class="tch${route.kind==='inbox'?' on':''}" href="/overleg/inbox">${icon('list')} ${tr('talk.inbox')}</a>`;
  if (tier() === 'oud-lid' || tier() === 'geen') return `${inbox}${gesprekken || `<h4>${tr('talk.directs')}</h4><p class="small" id="tNoDirects">${tr('talk.noDirects')}</p>`}`; // a former member, or someone in no band: their own Gesprekken (the pleinen are in the Scene)
  if (!full()) return `${inbox}<h4 class="tkch">${tr('talk.channels')}<span class="sp"></span>${allRead}</h4>${chanList}${gesprekken}`; // aanhang: the Aanhang channel (and private ones they are in), their 1-on-1s
  return `${inbox}<h4 class="tkch">${tr('talk.channels')}<span class="sp"></span>${allRead}<a class="sm btn" href="/overleg/nieuw" data-tip="${tr('talk.newChannel')}" aria-label="${tr('talk.newChannel')}">${icon('plus')}</a></h4>
    ${chanList}
    <h4>${tr('talk.topics')}</h4>
    <a class="tch${route.kind === 'topics' ? ' on' : ''}${topicsUnread ? ' unread' : ''}" href="/overleg/onderwerpen" id="tTopics">${icon('chat')}<span class="grow">${tr('talk.topicsAndProposals')}</span>${topicsUnread ? '<i class="udot"></i>' : ''}</a>
    ${gesprekken}
    ${spaces.length ? `<h4>${tr('talk.otherBands')}</h4>` : ''}
    ${spaces.map(sp => `<a class="tch${route.kind === 'space' && route.id === sp.id ? ' on' : ''}" href="/overleg/ruimte/${sp.id}" data-space="${sp.id}">${icon('space')}<span class="grow">${esc(sp.name)}</span></a>
      ${(spaceChans[sp.id] ?? []).filter(c => !c.archived_at).map(c => chanLink(c, c.id === cur).replace('class="tch', 'class="tch sub')).join('')}`).join('')}`;
}

function drawSide() {
  const s = document.querySelector<HTMLElement>('#vTalk .tkside');
  if (s) s.innerHTML = sideHtml();
  document.getElementById('talkIndex')?.dispatchEvent(new Event('refresh'));
}

// Scene → Bands draws the directory and band cards into its own pane, with
// the same actions (sceneview.ts); host is that pane, null in Overleg.
let host: HTMLElement | null = null;
/** Draw the band directory or another band's card into Scene's pane. */
export function showDirectory(main: HTMLElement, r: DirRoute) {
  convCss();
  route = r; host = main;
  main.onclick = click; main.onsubmit = submit;
  main.onchange = e => { // the directory's badge filter and sort
    const t = e.target as HTMLInputElement;
    if (t.dataset.a === 'dirsort') dirSort = t.checked;
    else if (t.dataset.a === 'dirbadge') dirBadge = t.value;
    else return;
    setSetting('bandsFilter', { ...settings.bandsFilter, sort: dirSort, badge: dirBadge });
    showBands(main);
  };
  if (r.kind === 'bands') { const k = settings.bandsFilter ?? {}; dirSort = k.sort !== false; dirBadge = typeof k.badge === 'string' ? k.badge.slice(0, 40) : '' }
  return r.kind === 'bands' ? showBands(main) : showBandCard(main, r.id);
}
/** Draw the current page again after an action. */
const redo = () => host && (route.kind === 'bands' || route.kind === 'band') ? showDirectory(host, route) : showTalk();

/** Show the Overleg area for the current URL. */
export async function showTalk() {
  convCss();
  const v = $('vTalk');
  route = parse(here());
  host = null;
  document.title = tr('rail.overleg') + ' · Akkoord';
  if (!app.me) { v.innerHTML = `<div class="tkmain"><p>${tr('talk.membersOnly')}</p></div>`; return }
  if (!v.querySelector('.tkside')) {
    v.innerHTML = `<nav class="tkside" aria-label="${tr('talk.sideLabel')}"></nav><section class="tkmain"></section>`;
    v.onclick = click;
    v.onsubmit = submit;
  }
  if (!mayOpen(route.kind)) { history.replaceState(null, '', '/overleg/inbox'); route = { kind: 'inbox' } }
  if (!await loadSide()) return;
  if (route.kind === 'home') {
    // Overleg always lands on the Inbox (U99c), at every width and for any
    // number of unread messages: "who wrote to me?" has one answer. On a phone
    // /overleg/kanalen (the back button) stays the channel list itself.
    const desk = matchMedia(DESK).matches;
    if (desk || here() !== '/overleg/kanalen') { history.replaceState(null, '', '/overleg/inbox'); route = { kind: 'inbox' } }
  }
  v.classList.toggle('open', route.kind !== 'home');
  v.classList.toggle('inbox', route.kind === 'inbox');
  drawSide();
  const main = v.querySelector<HTMLElement>('.tkmain')!;
  main.innerHTML = '';
  switch (route.kind) {
    case 'inbox': return showInbox(main);
    case 'conv': return showConv(main, route.id);
    case 'topics': return showTopics(main);
    case 'space': return showSpace(main, route.id);
    case 'new': return showNew(main, route.space);
    case 'newspace': return showNewSpace(main);
  }
}

// The index links into the original audience and composer of each conversation.
let inboxTerm = '';
const threadPath = (t: Thread) => t.recording ? '/opnames/' + t.recording : '/overleg/' + t.id;

function proposalStrip(open: Chord[], recent: Chord[], now: number) {
  if (!open.length && !recent.length) return '';
  installStaffCss();
  const link = (c: Chord, i: number) => {
    const t = c.thread, title = t.title || t.song_title || t.setlist_name || tr('talk.proposals');
    const min = Math.ceil((c.deadline - now) / 60000);
    const time = !c.deadline ? '' : min <= 0 ? tr('talk.awaitResult') : min < 60 ? tr('talk.timeMinutes', { n: min }) : c.deadline - now >= 48 * 3600000 ? tr('talk.timeDays', { n: Math.ceil(min / 1440) }) : tr('talk.timeHours', { n: Math.ceil(min / 60) });
    const label = c.status === 'yes' ? tr('talk.isYes') : c.status === 'no' ? tr('talk.isClosed') :
      [c.waiting && tr('talk.yourVote'), time].filter(Boolean).join(' · ') || tr('talk.openVotes');
    return `<a href="${threadPath(t)}" data-chord="${t.id}" data-state="${c.status}"${c.waiting ? ' data-waiting' : ''}${i >= (c.status === 'open' ? 3 : 1) ? ' class="chord-extra"' : ''}>
      <svg viewBox="0 0 48 52" width="48" height="52" aria-hidden="true">${chordSign(c)}</svg>
      <b>${esc(title)}</b><small>${esc(label)}</small></a>`;
  };
  const total = open.length + recent.length;
  const more = (n: number) => n > 0 ? esc(tr('talk.moreVotes', { n })) : '';
  return `<div class="chord-head">${open.length ? `<a class="btn sm" href="/overleg/onderwerpen?groep=Voorstellen" data-show-votes>${tr('talk.openVotes')} (${open.length})</a>` : `<b>${tr('talk.recentVotes')}</b>`}
    <span class="chord-wide">${more(total-Math.min(open.length,4)-Math.min(recent.length,3))}</span>
    <span class="chord-slim">${more(total-Math.min(open.length,3)-Math.min(recent.length,1))}</span></div>
    <div class="chord-line">${open.slice(0,4).map(link).join('')}${recent.slice(0,3).map(link).join('')}</div>`;
}

/** A topic's date in the row, in the reader's language ("za 26 dec"), never ISO. */
const rowDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });

async function showInbox(main: HTMLElement) {
  // M54 (A2 COH-7): the page is titled like its tab, Overleg; Inbox stays the name of the list's side link.
  document.title = tr('rail.overleg') + ' · Akkoord';
  // + is the one door at every width (S48, U93): the thing first (E70), a
  // bandmate, then a space with another band (R15, rare); the list starts high.
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg/kanalen" data-a="side" aria-label="${tr('login.back')}">${icon('back')}</a><h2>${tr('rail.overleg')}</h2><span class="sp"></span><span class="tkallread"></span>${full() ? `<button type="button" class="sm tkadd caret" id="tkInboxAdd" aria-haspopup="menu" aria-label="${tr('talk.aboutThing')}, ${tr('talk.messageMember')}${may('beheer') ? `, ${tr('talk.newSpace')}` : ''}" data-tip="${tr('talk.aboutThing')}, ${tr('talk.messageMember')}${may('beheer') ? `, ${tr('talk.newSpace')}` : ''}">${icon('plus')}</button>` : ''}</header>
    <div class="tkpanel" id="talkIndex">
      <div id="inboxRequests"></div>
      <input type="search" aria-label="${tr('talk.searchLabel')}" placeholder="${tr('talk.searchPh')}">
      <div class="jlinks seg" role="group" aria-label="${tr('talk.filterLabel')}"></div>
      <section id="inboxChords" hidden></section>
      <div class="jcard" aria-live="polite">${tr('common.loading')}</div>
    </div>`;
  const add = main.querySelector<HTMLElement>('#tkInboxAdd');
  // J40: a private message starts where messages are read: the bandmates under +
  // (at every width, S48), each opening the one-on-one as Bericht on their card does (K50).
  if (add) add.onclick = async () => {
    // Rarer: a new channel (R1), a space with another band (R15, the band's beheer).
    const links: CtxItem[] = [{ label: tr('talk.newChannel'), icon: 'hash', run: () => go('/overleg/nieuw') },
      ...(may('beheer') ? [{ label: tr('talk.newSpaceWith'), icon: 'space', run: () => go('/overleg/ruimte/nieuw') }] : [])];
    const mates = await bandmateItems();
    if (!add.isConnected) return;
    // E70: talk at the thing first; a private message and a space after it.
    const thing: CtxItem = { label: tr('talk.aboutThing'), icon: 'chat', run: () => void startTopic() };
    // A read-only band still talks (S47): + then offers only the bandmates, no topic, channel or space.
    if (bandReadonly()) { if (mates.length) menu(add, mates, tr('rail.overleg'), 'end', { sheet: true }); return }
    menu(add, [thing, '-', ...mates, ...(mates.length ? ['-' as const] : []), ...links], tr('rail.overleg'), 'end', { sheet: true });
  };
  const box = main.querySelector<HTMLElement>('#talkIndex')!;
  void showRequests(box.querySelector<HTMLElement>('#inboxRequests')!);
  const threads = full() ? await api<Thread[]>('GET','/api/threads',undefined,true) : null;
  if (!box.isConnected) return;
  const strip = box.querySelector<HTMLElement>('#inboxChords')!;
  const input = box.querySelector<HTMLInputElement>('input[type=search]')!;
  input.value = inboxTerm;
  input.addEventListener('input', () => { inboxTerm = input.value });
  const filters = box.querySelector<HTMLElement>(':scope > [role=group]')!;
  const results = box.querySelector<HTMLElement>(':scope > .jcard')!;
  const query = new URLSearchParams(location.search);
  // The URL and the filter use stable keys. Translate only the button text.
  let group = query.get('groep') || 'Alles';
  // One row per conversation (U56 #3, S48): the face of who wrote last, the
  // title (bold with a count when unread), who said what last ("Jij:" for me;
  // "Nog geen berichten." when empty) and when; unread conversations first,
  // then newest first. The kind of channel ("De band") is not repeated: only a
  // space's name, a plein's news and a topic's anchor say where it lives (ctx).
  // Only what this person may read already (the server's lists): a plein gives
  // a dot, never a number, and its preview only once joined.
  type Row = { group: string; title: string; audience: string; ctx?: string; empty?: boolean; path: string; unread: number; dot?: boolean; at: number; by?: string; who?: number; body?: string; icon: string };
  const slot = main.querySelector<HTMLElement>('.tkallread');
  const draw = () => {
    const now = Date.now();
    if (slot) slot.innerHTML = allReadButton();
    const {open, recent} = openChords(threads?.ok ? threads.j : [], app.me?.id ?? 0, now);
    const news = forumNews();
    const latest = new Map(news.map(n => [n.plein, n.at] as const).reverse());
    const rows: Row[] = [
      ...[...chans,...directs,...Object.values(spaceChans).flat()].filter(c=>!c.archived_at).map(c=>({
        group:c.scope==='direct'?'Privé':c.scope==='space'?'Ruimtes':'Band', title:c.other || c.title,
        audience: (c.space ? spaces.find(s=>s.id===c.space)?.name : '') || aud()[c.scope]?.[1] || tr('rail.band'),
        ctx: c.space ? spaces.find(s=>s.id===c.space)?.name : '', empty: !c.messages && !c.last_body && !c.last_attach,
        path:'/overleg/'+c.id, unread:c.scope==='direct' ? counts?.directs?.[c.id] ?? c.unread : counts?.channels?.[c.id] ?? c.unread, at:c.last_at||0,
        by:c.last_by, who:c.last_member, body:c.last_body || lastAttachText(c.last_attach), icon:aud()[c.scope]?.[0] ?? 'hash',
      })),
      ...news.map(n=>({...n,ctx:n.audience,group:'Pleinen',unread:1,dot:true,icon:'globe'})),
      // Keep general discussion links, but don't repeat the same post as a plein preview.
      ...joinedPleinen().filter(p=>!p.muted && (!latest.has(p.id) || (p.last_at || 0)>latest.get(p.id)!)).map(p=>({group:'Pleinen',title:p.title,audience:uiText('uiOverleg.plein'),path:'/scene/plein/'+p.id,unread:p.unread?1:0,dot:true,at:p.last_at||0,by:p.last_by,body:p.last_body,icon:'globe'})),
      ...(threads?.ok ? threads.j : []).filter(t=>!t.closed_at || (t.decision && t.unread)).map(t=>({
        group:t.decision&&!t.decision.muted?'Voorstellen':'Onderwerpen',title:t.title || t.song_title || t.recording_name || uiText('daypanel.topic'),
        audience:[t.decision?decisionLabel(t):uiText('rail.band'),t.song_title || t.setlist_name || t.event_day || t.recording_name].filter(Boolean).join(' · '),
        ctx:[t.decision?decisionLabel(t):'',t.song_title || t.setlist_name || (t.event_day ? rowDay(t.event_day) : '') || t.recording_name].filter(Boolean).join(' · '),
        path:threadPath(t),unread:t.unread,at:t.last_at||0,
        by:t.last_by, who:t.last_member, body:t.last_body || lastAttachText(t.last_attach), icon:t.decision ? 'users' : t.kind === 'topic' ? 'chat' : 'flag',
      }))
    ].sort((a,b)=>(b.unread?1:0)-(a.unread?1:0) || b.at-a.at);
    const groups = ['Alles','Ongelezen',...new Set(rows.map(r=>r.group))];
    if (!groups.includes(group)) group='Alles';
    filters.innerHTML = groups.map(g=>`<button class="sm" data-group="${g}" aria-pressed="${g===group}">${groupName(g)}</button>`).join('');
    const term = input.value.toLocaleLowerCase().trim();
    strip.innerHTML = group === 'Alles' && !term ? proposalStrip(open, recent, now) : '';
    strip.hidden = !strip.innerHTML;
    const matches = rows.filter(r=>(group==='Alles' || (group==='Ongelezen'?r.unread:r.group===group)) && [r.title,r.audience,r.by,r.body].join(' ').toLocaleLowerCase().includes(term));
    results.innerHTML = matches.map(r=>{
      const face = r.who && r.by ? avatar({ id: r.who, name: r.by.split(' · ')[0] }, 36) : `<span class="tkixic" aria-hidden="true">${icon(r.icon)}</span>`;
      const count = r.unread ? (r.dot ? `<b class="tkixn dot" aria-label="${tr('talk.new')}">${tr('talk.new')}</b>` : `<b class="tkixn" aria-label="${tr('talk.newCount', { n: r.unread })}">${r.unread > 99 ? '99+' : r.unread}</b>`) : '';
      const by = r.who && r.who === app.me?.id ? tr('talk.you') : r.by?.split(' · ')[0];
      const line = r.body ? `${by ? `${esc(by)}: ` : ''}${esc(r.body.split('\n')[0])}` : by ? esc(by) : '';
      return `<a class="jdrow tkix${r.unread ? ' unread' : ''}" aria-keyshortcuts="Shift+F10" href="${esc(r.path)}">${face}<span class="tkixm"><span class="tkixt"><b>${esc(r.title)}</b>${count}</span><time class="small">${r.at ? esc(shortWhen(r.at, now)) : ''}</time>
        ${line ? `<span class="small tkixl">${line}</span>` : r.empty ? `<span class="small tkixl none">${esc(tr('talk.noMessages'))}</span>` : ''}${r.ctx ? `<small>${esc(r.ctx)}</small>` : ''}</span></a>`;
    }).join('') || `<p class="small">${tr('talk.noneSelected')}</p>`;
    if (threads && !threads.ok) results.insertAdjacentHTML('beforeend',`<p class="small">${tr('talk.topicsFailed')}</p>`);
  };
  filters.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-group]');
    if (!b) return;
    group=b.dataset.group!;
    history.replaceState(history.state,'','/overleg/inbox?groep='+encodeURIComponent(group));
    draw(); filters.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
  };
  input.oninput=draw;
  box.addEventListener('refresh',draw);
  draw();
}

/** The bandmates one may message privately (lids and invallers, the same rule as Bericht on a card, K50). */
async function bandmateItems(): Promise<CtxItem[]> {
  if (!full()) return [];
  const r = await api<{ id: number; name: string; avatar?: number; tier?: string; memoriam?: boolean }[]>('GET', '/api/members', undefined, true);
  const mates = (r.ok ? r.j : []).filter(m => m.id !== app.me?.id && !m.memoriam && (!m.tier || m.tier === 'lid' || m.tier === 'invaller'))
    .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  return mates.length ? [{ label: uiText('uiScene.berichtAan') }, ...mates.map((m): CtxItem => ({ label: m.name, lead: avatar(m, 22), hint: uiText('talk.audDirect'), run: () => void messageBandmate(m.id) }))] : [];
}

async function showTopics(main: HTMLElement) {
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg/kanalen" data-a="side" aria-label="${tr('talk.backToChannels')}">${icon('back')}</a><h2>${tr('talk.topicsAndProposals')}</h2></header><section id="bTalk" class="tkpanel"></section>`; await bandTalk($('bTalk'), new URLSearchParams(location.search).get('groep') === 'Voorstellen' ? 'voorstellen' : undefined);
  const id = Number(new URLSearchParams(location.search).get('onderwerp'));
  if (id > 0 && route.kind === 'topics' && here().startsWith('/overleg/onderwerpen')) await openThread(id);
}

// ---------- one channel ----------
async function showConv(main: HTMLElement, id: number) {
  let c = [...chans, ...Object.values(spaceChans).flat(), ...directs].find(x => x.id === id);
  if (!c) {
    // Not a channel: a recording's discussion lives on the recording, a band
    // subject thread in the inspector; a shared item's discussion shows here.
    const r = await api<{ conv: Chan }>('GET', `/api/convs/${id}`);
    if (!r.ok) { if (isGone(r.status)) showGone('conv'); else main.innerHTML = `<p>${uiText('uiOverleg.ladenLukteNietControleerJe')}</p>`; return }
    if (r.j.conv.recording) { history.replaceState(null, '', `/opnames/${r.j.conv.recording}${location.hash}`); dispatchEvent(new PopStateEvent('popstate')); return }
    // A plein lives in the Scene (Pleinen tab): an old link to its conversation opens it there.
    if (r.j.conv.plein) { history.replaceState(null, '', `/scene/${r.j.conv.kind === 'topic' ? 'onderwerp/' + id : 'plein/' + r.j.conv.plein}${location.hash}`); dispatchEvent(new PopStateEvent('popstate')); return }
    if (r.j.conv.scope !== 'space' && r.j.conv.scope !== 'direct') {
      if (route.kind !== 'conv' || route.id !== id || !main.isConnected) return;
      history.replaceState(null, '', '/overleg/onderwerpen?onderwerp=' + id + location.hash);
      route = {kind:'topics'};
      drawSide();
      return showTopics(main);
    }
    c = r.j.conv;
  }
  if (c.scope === 'direct') return showDirect(main, c);
  // Waarover? shows once per person: on a new device wait for the account's settings first.
  if (!settings.talkThingSeen) { await settingsReady(); if (route.kind !== 'conv' || route.id !== id || !main.isConnected) return }
  const sp = c.space ? spaces.find(s => s.id === c.space) : undefined;
  const a = aud()[c.scope] ?? aud().band, tips = audTip(), tip = tips[sp ? 'space' : c.scope];
  const arch = tr(c.archived_at ? 'talk.restore' : 'talk.archive');
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg/kanalen" data-a="side" aria-label="${tr('login.back')}">${icon('back')}</a>${icon(a[0])}<h2 class="tkh">${esc(c.title)}</h2>
      <span class="small${sp ? ' tkspace' : ''}"${tip ? ` data-tip="${tip}"` : ''}>${sp ? `${esc(sp.name)}: ${esc(sp.bands.map(b => b.name).join(` ${tr('talk.and')} `))}` : esc(a[1])}</span><span class="sp"></span>
      <span class="tkacts">${muteButton(c)}<button class="sm" data-a="people" aria-label="${tr('talk.readers')}">${icon('people')}<span class="lbl"> ${tr('talk.readers')}</span></button>
      <button class="sm" data-a="chmore" data-id="${c.id}" data-on="${c.archived_at ? 0 : 1}" aria-haspopup="menu" aria-label="${uiAttribute('uiOverleg.meerVoorDitKanaal')} ${tr('talk.rename')}, ${arch}" data-tip="${tr('talk.rename')}, ${arch}">${icon('dots')}</button></span></header>
    ${thingLine(c)}<div class="tkpanel" id="tConv"></div>`;
  mountConv($('tConv'), id, { seen: () => { c.unread = 0; refreshTalk(); drawSide() }, changed: () => { refreshTalk() }, empty: tr('talk.empty') });

}

/** Algemeen reads as optional (E70): in the band's first channel one quiet line
 *  says that talk about a song, date, set or take starts there, with Waarover?
 *  (the same chooser as Nieuw onderwerp). Once per person (S43): the first visit
 *  that shows it marks it seen in the account's settings, so it does not stand
 *  under the header again on any device; × closes it at once. */
const THING_OFF = 'akkoord.talk.thingLine'; // the device-only flag before S43, still honoured
let thingNow = 0; // the channel showing the line during this visit
function thingLine(c: Chan) {
  if (thingNow !== c.id) thingNow = 0;
  if (!full() || c.scope !== 'band' || c.space || c.archived_at || load(THING_OFF, false) || (settings.talkThingSeen && !thingNow)) return '';
  const first = chans.filter(x => x.scope === 'band' && !x.space).sort((a, b) => a.id - b.id)[0];
  if (first?.id !== c.id) return '';
  if (!settings.talkThingSeen) { thingNow = c.id; setSetting('talkThingSeen', true) }
  return `<p class="tkthing" id="tkThing">${icon('chat')}<span>${tr('talk.thingLine')}</span><button type="button" class="sm" data-a="thing">${tr('talk.aboutWhat')}</button><button type="button" class="sm" data-a="thingoff" aria-label="${uiAttribute('common.close')}">${icon('x')}</button></p>`;
}

/** Meldingen of this channel for me (announce.go): normal; Stil (no dot,
 *  no Vandaag row, but an @mention or reply to you and a Mededeling still
 *  come through, as in a chat app); or Ook vermeldingen stil (only a
 *  Mededeling). The button says the current choice and opens the three. */
const muteLevels = (): [level: string, label: string, hint: string][] => [
  ['', tr('shell.noticesLabel'), tr('context.mentions')],
  ['stil', tr('context.silent'), tr('context.silentHint')],
  ['quiet', tr('context.quiet'), tr('context.quietHint')],
];
const muteLevel = (c: { muted?: boolean; quiet?: boolean }) => c.quiet ? 'quiet' : c.muted ? 'stil' : '';
const byChannel = (id: number) => [...chans, ...Object.values(spaceChans).flat()].find(x => x.id === id);
function muteItems(id: number, now: string): CtxItem[] {
  const c = byChannel(id);
  const set = async (lv: string) => {
    if (lv === now) return;
    const muted = lv !== '', quiet = lv === 'quiet';
    const r = await api('PUT', `/api/convs/${id}/muted`, { muted, quiet });
    if (!r.ok) { toast(tr('context.failed')); return }
    if (c) { c.muted = muted; c.quiet = quiet }
    document.querySelector(`#tMute[data-id="${id}"]`)?.replaceWith(Object.assign(document.createElement('template'), { innerHTML: muteButton(c ?? { id, muted, quiet } as Chan) }).content);
    refreshTalk(); drawSide();
    const name = c?.title ?? tr('context.thisChannel');
    toast(tr(quiet ? 'context.quieted' : muted ? 'context.silenced' : 'context.resumed', { name }), 4000, 'nod');
  };

  return muteLevels().map(([lv, label, hint]) => ({ label, hint, icon: lv ? 'belloff' : 'bell', on: lv === now, run: () => { void set(lv) } }));
}

function muteButton(c: Chan) {
  const lv = muteLevel(c), [, label, hint] = muteLevels().find(x => x[0] === lv)!;
  const tip = tr('context.channelTip', { label, hint });
  return `<button class="sm caret" data-a="chmute" data-id="${c.id}" id="tMute" data-level="${lv}" aria-haspopup="menu" aria-pressed="${!!c.muted}" aria-label="${esc(tip)}" data-tip="${esc(tip)}">${icon(c.muted ? 'belloff' : 'bell')}<span class="lbl"> ${esc(lv === 'quiet' ? tr('context.quietShort') : label)}</span></button>`;
}

// ---------- a 1-on-1 (Privé) ----------
function showDirect(main: HTMLElement, c: Chan) {
  document.title = `${c.other ?? c.title} · Akkoord`;
  const bands = c.band_space ? `<a class="sm btn" href="/overleg/ruimte/${c.band_space}" id="tToSpace">${icon('space')}<span class="lbl"> ${uiText('firstsub.space')}</span></a>`
    : !c.gone && !c.archived_at && full() ? `<button class="sm" data-a="tobands" data-id="${c.id}" id="tToBands" data-tip="${uiAttribute('uiOverleg.openEenGedeeldeRuimteTussen')}">${icon('space')}<span class="lbl"> ${uiText('uiOverleg.metOnzeBandsVerder')}</span></button>` : '';
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg/kanalen" data-a="side" aria-label="${tr('login.back')}">${icon('back')}</a>${icon('chat')}<h2 class="tkh">${esc(c.other ?? c.title)}</h2>
      <span class="small tkdirect" data-tip="${audTip().direct}">${esc(aud().direct[1])}</span><span class="sp"></span>
      <span class="tkacts">${bands}${c.other_member && !c.gone ? `<button class="sm" data-a="dblock" data-member="${c.other_member}" data-name="${esc(c.other ?? '')}" aria-label="${uiAttribute('request.block')}">${icon('block')}<span class="lbl"> ${uiText('request.block')}</span></button>` : ''}</span></header>
    <div class="tkpanel" id="tConv"></div>`;
  mountConv($('tConv'), c.id, { seen: () => { c.unread = 0; refreshTalk(); drawSide() }, changed: () => { refreshTalk() }, empty: tr('talk.empty'), placeholder: tr('talk.messageTo', { name: (c.other ?? '').split(' · ')[0] || tr('talk.theOther') }) });
}

async function showPeople(id: number) {
  const r = await api<Person[]>('GET', `/api/convs/${id}/people`);
  const b = inspector(uiText('talk.readers'));
  // Bericht (K50): from a bandmate's face, the one-on-one with them (no channel).
  const dm = (p: Person) => full() && !p.band && p.id !== app.me?.id
    ? `<button type="button" class="sm" data-dm="${p.id}" aria-label="${uiAttribute('uiScene.berichtAan')} ${esc(p.name)}">${icon('chat')}<span class="lbl"> ${uiText('firstcard.message')}</span></button>` : '';
  b.innerHTML = r.ok ? `<ul class="ntl">${r.j.map(p => `<li class="row" style="display:flex;align-items:center;gap:8px">${avatar(p, 28)}<span class="grow">${esc(p.name)}${p.band ? ` <span class="cvband">${esc(p.band)}</span>` : ''}</span>${dm(p)}</li>`).join('')}</ul>` : `<p class="small">${uiText('firstday.load')}</p>`;
  b.onclick = e => {
    const d = (e.target as Element).closest<HTMLElement>('[data-dm]');
    if (d) { closeInspector(); void messageBandmate(+d.dataset.dm!) }
  };
}

// ---------- a new channel ----------
async function showNew(main: HTMLElement, space: number) {
  const ms = space ? { ok: true, j: [] as Person[] } : await api<Person[]>('GET', '/api/members', undefined, true);
  const others = (ms.ok ? ms.j : []).filter(m => m.id !== app.me?.id);
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg/kanalen" data-a="side" aria-label="${uiAttribute('talk.backToChannels')}">${icon('back')}</a><h2>${uiText('talk.newChannel')}</h2></header>
    <form class="form tkpanel" id="tNew" data-space="${space}">
      <label class="field"><span>${uiText('set.name')}</span><input name="title" maxlength="80" required placeholder="${uiAttribute('uiOverleg.bvGearVervoerMerch')}"></label>
      ${space ? `<p class="small">${uiText('uiOverleg.voorBeideBandsInDeze')}</p>` : `<fieldset class="field"><legend>${uiText('talk.readers')}</legend><div class="checks">
        ${([['band', uiText('firstsub.band'), uiText('uiBand.ledenEnInvallers')], ['internal', uiText('talk.audInternal'), uiText('uiOverleg.geenInvallers')], ['aanhang', uiText('talk.audAanhang'), uiText('uiOverleg.ookFansPartnersEnCrew')], ['private', uiText('uiOverleg.alleenWieIkKies'), uiText('uiOverleg.eenKleinGroepjeVoorEen')]] as const)
          .map(([v, l, h], i) => `<label class="check"><input type="radio" name="aud" value="${v}"${i ? '' : ' checked'}><span>${l}<span class="small">${h}</span></span></label>`).join('')}</div></fieldset>
        <fieldset class="field" id="tNewPeople" hidden><legend>${uiText('uiOverleg.wie')}</legend><div class="checks cols">${others.map(m => `<label class="check"><input type="checkbox" name="p" value="${m.id}"><span>${esc(m.name)}</span></label>`).join('') || `<p class="small">${uiText('uiOverleg.nogGeenAndereBandleden')}</p>`}</div></fieldset>`}
      <div class="actions"><button class="pri">${uiText('uiOpnames.maken')}</button><a class="btn" href="/overleg">${uiText('firstsub.cancel')}</a></div></form>`;
  const f = $('tNew') as HTMLFormElement;
  f.onchange = () => { const p = document.getElementById('tNewPeople'); if (p) p.hidden = (f.elements.namedItem('aud') as RadioNodeList)?.value !== 'private' };
  f.querySelector<HTMLInputElement>('[name=title]')!.focus();
}

// ---------- a space with another band ----------
async function showSpace(main: HTMLElement, id: number) {
  const r = await api<{ space: Space; items: SpaceItem[] }>('GET', `/api/spaces/${id}`);
  if (!r.ok) { main.innerHTML = `<p>${uiText('uiOverleg.dezeRuimteBestaatNietMeer')}</p>`; return }
  const sp = r.j.space, items = r.j.items, ch = (spaceChans[id] ?? []).filter(c => !c.archived_at);
  // Uitnodigen, Hernoemen, Verlaten and Blokkeren are band management (tierrules.go beheer): an invaller would only be refused (W40, F22).
  const lid = may('beheer');
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg/kanalen" data-a="side" aria-label="${uiAttribute('venue.back')}">${icon('back')}</a>${icon('space')}<h2>${esc(sp.name)}</h2><span class="sp"></span>
      ${lid ? `<span class="tkacts"><button class="sm" data-a="invite" data-id="${id}" aria-label="${uiAttribute('ik.tabInvite')}">${icon('link')}<span class="lbl"> ${uiText('ik.tabInvite')}</span></button>
      <button class="sm" data-a="srename" data-id="${id}" aria-label="${uiAttribute('talk.rename')}">${icon('pencil')}<span class="lbl"> ${uiText('talk.rename')}</span></button>
      <button class="sm" data-a="leave" data-id="${id}" aria-label="${uiAttribute('uiBand.verlaten')}">${icon('leave')}<span class="lbl"> ${uiText('uiBand.verlaten')}</span></button></span>` : ''}</header>
    <div class="tkpanel">
      ${pendingShare().html}
      <p class="small">${uiText('uiOverleg.eenRuimteDeeltAlleenWat')}</p>
      <h3>${uiText('firstguide.bands')}</h3><ul class="tkcards">${sp.bands.map(b => `<li><span class="grow">${b.mine ? `<b>${esc(b.name)}</b>` : `<a class="tknsb" href="/scene/bands/${b.id}"><b>${esc(b.name)}</b></a>`} ${badgePills(b.badges)} <span class="small">${b.accepted_by ? `${uiText('uiOverleg.geaccepteerdDoor')} ${esc(b.accepted_by)}` : 'begonnen'}, ${esc(ago(Date.now() - b.joined_at))}</span></span><span class="acts">${b.mine ? `<span class="small">${uiText('request.yourBand')}</span>` : !lid ? '' : `<button class="sm" data-a="block" data-band="${b.id}" data-name="${esc(b.name)}">${icon('block')} ${uiText('request.block')}</button>`}</span></li>`).join('')}</ul>
      <div id="tInvite"></div>
      <h3>${uiText('talk.channels')} <a class="sm btn" href="/overleg/nieuw/${id}">${icon('plus')} ${uiText('uiOpnames.kanaal')}</a></h3>
      <ul class="tkcards">${ch.map(c => `<li><a href="/overleg/${c.id}" class="grow">${icon('hash')} ${esc(c.title)}</a></li>`).join('')}</ul>
      <h3>${uiText('uiOverleg.gedeeld')}${items.length})</h3>
      <ul class="tkcards" id="tItems">${items.map(it => `<li data-item="${it.item}">${cardHtml(it, { scope: 'space' })}<span class="acts"><span class="small">${esc(it.shared_by)}, ${esc(ago(Date.now() - it.created_at))}</span>
        ${it.gone ? '' : `<button class="sm" data-a="discuss" data-item="${it.item}">${icon('chat')} ${uiText('uiOverleg.bespreken')}</button>`}${it.mine ? `<button class="sm" data-a="unshare" data-item="${it.item}">${uiText('uiOverleg.nietMeerDelen')}</button>` : ''}${it.kind === 'song' && !it.gone ? (it.mine
          ? `<label class="small" data-copy-lyrics="${it.with_lyrics ? 'yes' : 'no'}"><input type="checkbox" data-a="copyable" data-item="${it.item}"${it.copyable ? ' checked' : ''}> ${uiText(it.with_lyrics ? 'uiOverleg.copyWithLyrics' : 'uiOverleg.copyScatOnly')}</label>`
          : it.copyable ? `<button class="sm" data-a="takecopy" data-item="${it.item}">${icon('copy')} ${uiText('uiOverleg.kopieNemen')}</button><span class="small" data-copy-lyrics="${it.with_lyrics ? 'yes' : 'no'}">${uiText(it.with_lyrics ? 'uiOverleg.copyGetsLyrics' : 'uiOverleg.copyGetsScat')}</span>` : '') : ''}</span></li>`).join('') || `<li class="small"><span class="grow">${uiText('uiOverleg.nogNietsGedeeldDeelIets')} <b>${uiText('talk.share')}</b> ${uiText('uiOverleg.inEenKanaalHierboven')}</span></li>`}</ul>
    </div>`;
}

// ---------- directory, connections, blocks ----------
/** The band's directory listing (opt-in), for band settings: renders into el. */
export async function directorySettings(el: HTMLElement) {
  const r = await api<Profile>('GET', '/api/directory/profile', undefined, true);
  if (!r.ok) { el.textContent = uiText('uiOverleg.deVermeldingInDeBandgids'); return }
  const p = r.j;
  if (tier() !== 'lid') { el.textContent = p.listed ? uiText('uiOverleg.jullieStaanInDeBandgids') : uiText('uiOverleg.jullieStaanNietInDe'); return }
  const legacy = !p.use_profile && [p.style,p.about].filter(Boolean).join(' · ');
  el.innerHTML = `<form class="form" id="tProfile" data-on="${p.listed}">
    <label class="check"><input type="checkbox" name="listed"${p.listed ? ' checked' : ''}><span>${uiText('uiOverleg.vermeldOnzeBandInDe')}</span></label>
    <p class="small">${uiText('uiOverleg.andereBandsZienJullieNaam')}</p>
    <p data-profile-facts style="overflow-wrap:anywhere"></p>
    ${legacy ? `<p class="small" data-old-guide>${uiText('uiOverleg.oudeGidstekst')} ${esc(legacy)}<br>${uiText('uiOverleg.bijHetBewarenVervangtHet')}</p>` : ''}
    <div class="actions"><button type="button" data-edit-profile>${uiText('uiScene.bandprofielBewerken')}</button><button class="pri" disabled>${uiText('firstcard.save')}</button></div></form>`;
  refreshProfileLinks();
}

/** The guide only decides whether to list the band. */
export async function saveDirectory(f: HTMLFormElement) {
  const listed = (f.elements.namedItem('listed') as HTMLInputElement).checked;
  const r = await api('PUT', '/api/directory/profile', { listed, use_profile: true });
  if (r.ok) {
    f.querySelector('[data-old-guide]')?.remove();
    f.dataset.on = String(listed);
    refreshProfileLinks();
  }
  toast(r.ok ? (listed ? uiText('uiOverleg.jullieStaanInDeBandgids') : uiText('uiOverleg.jullieStaanNietInDe')) : uiText('firstchannel.saveError'), 3000, r.ok ? 'nod' : 'shake');
}

// Scene → Bands: Officieel eerst and the badge, the account's last choice (J42).
let dirSort = true, dirBadge = '';
/** "Nieuwe ruimte met een andere band": pick the band from the band gids
 *  (one contact request; after their yes you share a space), or, for a band
 *  that is not listed, make the space and send a one-time invite link. */
function spaceAfterCreation(id:number) {
  go('/overleg/ruimte/'+id+pendingShare().query);
}
async function showNewSpace(main: HTMLElement) {
  document.title = uiText('uiOverleg.nieuweRuimteAkkoord');
  const [d, c] = await Promise.all([api<Profile[]>('GET', '/api/directory'), api<Conn[]>('GET', '/api/connections')]);
  const dir = (d.ok ? d.j : []).filter(p => !p.contact && p.state !== 'own');
  const incoming = (c.ok ? c.j : []).filter(x => x.state === 'pending' && x.incoming);
  const act = (p: Profile) => p.state === 'connected' ? `<a class="btn sm" href="/scene/bands/${p.band}">${icon('space')} ${uiText('uiOverleg.alVerbonden')}</a>`
    : p.state === 'sent' ? `<span class="small">${uiText('uiOverleg.gevraagdWachtOpAntwoord')}</span>`
    : p.state === 'received' ? `<button class="sm pri" data-a="decide" data-id="${p.connection}" data-accept="1">${uiText('request.accept')}</button>`
    : `<button class="sm pri" data-a="connect" data-band="${p.band}">${icon('share')} ${tr('publish.request')}</button>`;
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg/kanalen" data-a="side" aria-label="${uiAttribute('venue.back')}">${icon('back')}</a><h2 class="tkh">${icon('space')}${uiText('talk.newSpace')}</h2></header>
    <div class="tkpanel" id="tNewSp">
      ${pendingShare().html}
      ${incoming.length ? `<h3>${uiText('uiOverleg.verzoekenAanJullie')}</h3><ul class="tkcards">${incoming.map(x => `<li><span class="grow"><b>${esc(x.from_name)}</b> ${uiText('uiOverleg.wilEenRuimte')}${esc(x.by)})${x.note ? `<br><span class="small">${esc(x.note)}</span>` : ''}</span><span class="acts"><button class="sm pri" data-a="decide" data-id="${x.id}" data-accept="1">${uiText('request.accept')}</button><button class="sm" data-a="decide" data-id="${x.id}" data-accept="0">${uiText('uiScene.afwijzen')}</button></span></li>`).join('')}</ul>` : ''}
      <h3>${uiText('uiOverleg.metWelkeBand')}</h3>
      <p class="small">${uiText('uiOverleg.bandsOpDezeServerUit')}</p>
      ${dir.length > 6 ? `<input type="search" id="tNewSpQ" placeholder="${uiAttribute('uiOverleg.zoekEenBandPlaatsOf')}" aria-label="${uiAttribute('uiOverleg.zoekEenBand')}">` : ''}
      ${dir.length ? `<ul class="tkcards" id="tNewSpDir">${dir.map(p => `<li data-q="${esc([p.name, p.city, p.style].join(' ').toLowerCase())}"><span class="grow"><a class="tknsb" href="/scene/bands/${p.band}"><b>${esc(p.name)}</b></a>${p.city || p.style ? `<br><span class="small">${esc([p.city, p.style].filter(Boolean).join(' · '))}</span>` : ''}</span><span class="acts">${act(p)}</span></li>`).join('')}</ul>`
        : `<p class="small">${uiText('uiOverleg.nogGeenAndereBandsIn')}</p>`}
      <h3>${uiText('uiOverleg.staatDeBandErNiet')}</h3>
      <p class="small">${uiText('uiOverleg.maakDeRuimteEnStuur')}</p>
      <p><button data-a="newspace">${icon('plus')} ${uiText('uiOverleg.ruimteMakenMetEenUitnodigingslink')}</button></p>
      <p class="small">${uiText('uiOverleg.alleBandsEnWieJe')} <a href="/scene/bands">${uiText('uiOverleg.sceneBands')}</a>${uiText('uiOverleg.jullieEigenVermelding')} <a href="/band/bandpagina#bandgids">${uiText('uiOverleg.bandBandpagina')}</a>.</p>
    </div>`;
  const q = main.querySelector<HTMLInputElement>('#tNewSpQ');
  if (q) q.oninput = () => { const t = q.value.trim().toLowerCase(); for (const li of main.querySelectorAll<HTMLElement>('#tNewSpDir li')) li.hidden = !!t && !li.dataset.q!.includes(t) };
}

async function showBands(main: HTMLElement) {
  const [regions, d, c, b] = await Promise.all([loadRegions(), api<Profile[]>('GET', '/api/directory'), api<Conn[]>('GET', '/api/connections'), api<{ band: number; name: string }[]>('GET', '/api/blocks')]);
  // Scene replaces its panel at each tab change. A late response must not bind to a different directory.
  if (!main.isConnected || main !== host) return;
  const dir = d.ok ? d.j : [], conns = c.ok ? c.j : [], blocks = b.ok ? b.j : [];
  const pend = conns.filter(x => x.state === 'pending');
  // Badges from the server admin: sort "Officieel eerst" (the admin band
  // first of all), or show only bands with one badge.
  const badgeKeys: [string, string][] = [];
  for (const p of dir) for (const b of p.badges ?? []) if (!badgeKeys.some(x => x[0] === b.key)) badgeKeys.push([b.key, b.label]);
  if (dirBadge && !badgeKeys.some(x => x[0] === dirBadge)) dirBadge = ''; // a kept badge that no band has any more
  const rank = (p: Profile) => p.contact ? 0 : p.badges?.some(b => b.key === 'officieel') ? 1 : p.badges?.some(b => b.key === 'geverifieerd') ? 2 : 3;
  let shown = dir.filter(p => !dirBadge || p.badges?.some(b => b.key === dirBadge));
  if (dirSort) shown = [...shown].sort((a, b) => rank(a) - rank(b));
  // Contact vragen, accepting, blocking: band management, so an invaller sees who asks instead of a button the server refuses (W40, F12/F22).
  const lid = may('beheer'), byLid = lid ? '' : `<p class="small" id="tDirLid">${esc(uiText('talk.contactByLid', { band: app.me?.workspace.name ?? '' }))}</p>`;
  const act = (p: Profile) => p.state === 'connected' ? `<span class="small">${uiText('uiOverleg.verbonden')}</span>`
    : p.state === 'sent' ? `<span class="small">${uiText('uiOverleg.gevraagdWachtOpAntwoord')}</span>`
    : !lid ? (p.state === 'received' ? `<span class="small">${uiText('uiOverleg.wilContact2')}</span>` : '')
    : p.state === 'received' ? `<button class="sm pri" data-a="decide" data-id="${p.connection}" data-accept="1">${uiText('request.accept')}</button><button class="sm" data-a="decide" data-id="${p.connection}" data-accept="0">${uiText('uiScene.afwijzen')}</button>`
    : `<button class="sm" data-a="connect" data-band="${p.band}">${icon('share')} ${uiText('uiOverleg.contactVragen')}</button>`;
  main.innerHTML = `<header>${icon('globe')}<h2>${uiText('uiOverleg.bandsZoekenEnVerbinden')}</h2></header>
    <div class="tkpanel">
      ${pend.length ? `<h3>${uiText('uiOverleg.verzoeken')}</h3><ul class="tkcards" id="tConns">${pend.map(x => `<li><span class="grow">${x.incoming ? `<b>${esc(x.from_name)}</b> ${uiText('uiOverleg.wilContact')}${esc(x.by)})` : `${uiText('uiOverleg.gevraagdAan')} <b>${esc(x.to_name)}</b>`}${x.note ? `<br><span class="small">${esc(x.note)}</span>` : ''}</span>
        ${x.incoming && lid ? `<span class="acts"><button class="sm pri" data-a="decide" data-id="${x.id}" data-accept="1">${uiText('request.accept')}</button><button class="sm" data-a="decide" data-id="${x.id}" data-accept="0">${uiText('uiScene.afwijzen')}</button></span>` : ''}</li>`).join('')}</ul>` : ''}
      <h3>${uiText('uiBand.bandgids')}</h3>
      <p class="small">${uiText('uiOverleg.bandsOpDezeServerDie')}</p>${byLid}
      ${badgeKeys.length ? `<div class="tkfilter" id="tDirFilter"><label><input type="checkbox" data-a="dirsort"${dirSort ? ' checked' : ''}> ${uiText('uiOverleg.officieelEerst')}</label>
        <label>${uiText('uiOverleg.badge')} <select data-a="dirbadge"><option value="">${uiText('uiOverleg.alleBands')}</option>${badgeKeys.map(([k, l]) => `<option value="${esc(k)}"${dirBadge === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>` : ''}
      <div id="dirViews"></div><ul class="tkcards" id="tDir">${shown.map(p => `<li data-band="${p.band}"${p.contact ? ' data-contact="1"' : ''}><span class="grow"><a class="tknsb" href="/scene/bands/${p.band}"><b>${esc(p.name)}</b></a> ${badgePills(p.badges)} ${p.contact ? `<span class="small"><b>${uiText('uiOverleg.contactMetBeheer')}</b>${uiText('uiOverleg.deBeheerdersVanDezeServer')}</span>` : `<span class="small">${esc([p.city, p.style].filter(Boolean).join(' · '))}</span>`}${p.about ? `<br><span class="small">${esc(p.about)}</span>` : ''}</span><span class="acts">${p.contact ? '' : followButton('band', p.band, !!p.followed, p.name)}${act(p)}${p.contact || !lid ? '' : `<button class="sm" data-a="block" data-band="${p.band}" data-name="${esc(p.name)}" aria-label="${uiAttribute('request.block')}" data-tip="${uiAttribute('request.block')}">${icon('block')}</button>`}</span></li>`).join('') || (dir.length ? `<li class="small">${uiText('uiOverleg.nogGeenAndereBandsIn2')}</li>` : `<li>${firstStep('dirFirst', uiText('uiOverleg.nogGeenAndereBandsIn2'), uiText('firstStep.bandsText'), [{ href: '/ik/uitnodigen', label: uiText('firstStep.invite'), icon: 'users' }])}</li>`)}</ul>
      <h3>${uiText('uiOverleg.onzeVermelding')}</h3><p class="small" id="tDirProfile">${uiText('uiOverleg.hoeJullieInDeBandgids')} <a href="/band/bandpagina#bandgids" id="tDirLink">${uiText('uiOverleg.bandBandpaginaGevondenWorden')}</a>${uiText('uiOverleg.naastDeRestVanWat')}</p>
      ${blocks.length ? `<h3>${uiText('uiOverleg.geblokkeerd')}</h3><ul class="tkcards">${blocks.map(x => `<li><span class="grow">${esc(x.name)}</span>${lid ? `<span class="acts"><button class="sm" data-a="unblock" data-band="${x.band}">${uiText('livechat.unblock')}</button></span>` : ''}</li>`).join('')}</ul>` : ''}
    </div>`;
  const locations = shown.map(p => {
    const city = p.city?.trim().toLowerCase();
    const area = regions.find(r => r.id === p.region) ?? regions.find(r => [r.id, r.name.toLowerCase(), r.name.toLowerCase().replace(/ e\.o\.$/,'')].includes(city || ''));
    return { region: area?.id, region_name: area?.name };
  });
  const rows = $('tDir').querySelectorAll<HTMLElement>('li[data-band]');
  guide($('dirViews'), $('tDir'), locations, false, results => {
    const visible = new Set(results);
    rows.forEach((li,i) => { li.hidden = !visible.has(locations[i]) });
  });
}

/** Another band's page: reached from "Bezet bij …" in the planner (a person
 *  plays in both bands) or the directory. One click asks for a channel. */
async function showBandCard(main: HTMLElement, id: number) {
  const r = full() ? await api<Profile>('GET', `/api/directory/${id}`) : null;
  if (!main.isConnected || main !== host) return;
  if (!r?.ok) {
    // Aanhang and a former member have no band directory, but may see a
    // band's channel (kanaal.ts): its name, posts and releases only.
    const box = document.createElement('div');
    const ch = await bandChannel(box, id);
    if (!main.isConnected || main !== host) return;
    const supporter=tier()==='aanhang'&&app.me?.workspace.id===id;
    if (ch && (box.innerHTML||supporter)) {
      document.title = `${ch.name} · Akkoord`;
      main.innerHTML = `<header>${full() ? `<a class="sm btn tkback" href="/scene/bands" aria-label="${uiAttribute('uiOverleg.terugNaarDeBands')}">${icon('back')}</a>` : ''}${icon('people')}<h2 id="tCardName">${esc(ch.name)}</h2></header><div class="tkpanel tkcard" id="tCardReleasesBox"></div>`;
      if (supporter) $('tCardReleasesBox').insertAdjacentHTML('beforebegin', `<p class="tkpanel" id="tCardFollow">${supporterFollow({band:id,name:ch.name,following:!!ch.followed},true)}</p>`);
      else if (!ch.own) $('tCardReleasesBox').insertAdjacentHTML('beforebegin', `<p class="tkpanel" id="tCardFollow">${followButton('band', id, !!ch.followed, ch.name)} <span class="small">${tr('follow.choice')} ${esc(tr('follow.private', {band:ch.name}))}</span></p>`);
      $('tCardReleasesBox').insertAdjacentHTML('beforebegin','<section id="tCardLive" hidden></section>');
      mountChannelLive($('tCardLive'),{kind:'band',id});
      $('tCardReleasesBox').append(...box.childNodes);
      return;
    }
    main.innerHTML = `<header><a class="sm btn tkback" href="/scene/bands" aria-label="${uiAttribute('uiOverleg.terugNaarDeBands')}">${icon('back')}</a><h2>${uiText('rail.band')}</h2></header><p class="tkpanel">${uiText('uiOverleg.dezeBandBestaatNietMeer')}</p>`; return
  }
  const p = r.j;
  document.title = `${p.name} · Akkoord`;
  const own = p.state === 'own';
  const act = own ? `<p class="small" id="tCardOwn">${icon('eye')} ${uiText('uiOverleg.ditIsJullieEigenBand')}${p.listed ? '' : ` ${uiText('uiOverleg.nuNietWantJullieStaan')}`}.${tier() === 'lid' ? ` <a href="/band/bandpagina#overdeband">${uiText('uiOverleg.bandpaginaAanpassen')}</a>.` : ''}</p>`
    : p.state === 'connected' ? `<p>${icon('check')} ${uiText('uiOverleg.jullieZijnVerbonden')}${p.space ? ` <a class="btn sm" href="/overleg/ruimte/${p.space}">${icon('space')} ${uiText('uiOverleg.naarDeGedeeldeRuimte')}</a>` : ''}</p>`
    : p.state === 'sent' ? `<p class="small">${icon('send')} ${esc(tr('publish.requested', { band: p.name }))}</p>`
    : !may('beheer') && (p.state === 'received' || !p.state || p.state === 'none') ? `<p class="small" id="tCardLid">${p.state === 'received' ? `<b>${esc(p.name)}</b> ${uiText('uiOverleg.wilContact2')} ` : ''}${esc(uiText('talk.contactByLid', { band: app.me?.workspace.name ?? '' }))}</p>`
    : p.state === 'received' ? `<p><b>${esc(p.name)}</b> ${uiText('uiOverleg.wilContact2')} <button class="sm pri" data-a="decide" data-id="${p.connection}" data-accept="1">${uiText('request.accept')}</button> <button class="sm" data-a="decide" data-id="${p.connection}" data-accept="0">${uiText('uiScene.afwijzen')}</button></p>`
    : p.state === 'blocked' ? `<p class="small">${uiText('uiOverleg.geblokkeerdDeblokkerenKanOnderScene')}</p>`
    : `<p><button class="pri" data-a="connect" data-band="${p.band}" id="tCardConnect">${icon('chat')} ${tr('publish.request')}</button></p>
       <p class="small">${esc(tr('publish.roomHint', { band: p.name }))}</p>`;
  // The directory and the band profile often describe the same city and genre.
  const key = (v?: string) => (v || '').trim().toLocaleLowerCase('nl');
  const sameArea = key(p.region_name).replace(/ e\.o\.$/, '') === key(p.city);
  const place = [sameArea ? '' : p.city, p.region_name].filter(Boolean).join(' · ');
  const genres = [...(p.genres ?? [])];
  if (p.style && key(p.style) !== key(genres.join(', ')) && !genres.some(g => key(g) === key(p.style))) genres.unshift(p.style);
  const chips = [place, ...genres].filter(Boolean);
  main.innerHTML = `<header><a class="sm btn tkback" href="/scene/bands" aria-label="${uiAttribute('uiOverleg.terugNaarDeBands')}">${icon('back')}</a>${icon('people')}<h2 id="tCardName">${esc(p.name)}</h2></header>
    <div class="tkpanel tkcard">
      ${p.badges?.length ? `<p id="tCardBadges">${badgePills(p.badges)}</p>` : ''}
      ${p.contact ? `<p class="small">${icon('key')} ${tr('publish.contact')}</p>` : ''}
      <div class="bphero">${p.logo ? `<img class="blogo" src="${esc(bp(`/api/directory/${p.band}/logo`))}?v=${p.logo}" alt="" width="72" height="72">` : `<span class="bpini" aria-hidden="true" style="background:${avatarColor(-p.band)}">${esc(initials(p.name))}</span>`}
        <div>${factChips(chips, 'tCardFacts')}${p.names?.length ? `<a class="avs" href="#tCardNames" aria-label="${uiAttribute('uiBand.wieSpelenEr')}">${p.names.slice(0, 6).map(n => n.photo ? `<img class="av" src="${esc(bp(n.photo))}" alt="" width="28" height="28" style="--s:28px">` : `<span class="av" style="--s:28px;--av:${avatarColor(n.member)}">${esc(initials(n.name))}</span>`).join('')}</a>` : ''}</div></div>
      <section id="tCardLive" hidden></section><div id="tCardReleasesBox"></div>
      ${p.bio ? `<p class="bbio" id="tCardBio">${esc(p.bio)}</p>` : ''}
      ${p.about && p.about !== p.bio ? `<p>${esc(p.about)}</p>` : ''}
      ${linkPills(p.links, 'tCardLinks')}
      ${p.takes?.length ? `<div class="vcrow" data-lv-scope><h3>${uiText('rail.opnames')}</h3>${volHtml()}</div><ul class="bplist" id="tCardTakes">${p.takes.map(t => `<li><span class="grow"><b>${esc(t.name)}</b> <span class="small">${esc(t.day)}</span></span>${previewHtml(bp(t.audio), t.name, p.name, t.duration)}</li>`).join('')}</ul>` : ''}
      ${p.gigs?.length ? `<h3>${uiText('firstday.gigs')}</h3>${gigTimeline(p.gigs, 'tCardGigs')}` : ''}
      ${p.names?.length ? `<h3 id="tCardNames">${uiText('uiBand.wieSpelenEr')}</h3>${faceList(p.names.map(n => ({ ...n, photo: n.photo && bp(n.photo) })), 'tCardFaces')}` : ''}
      ${p.shared ? `<p class="small">${icon('users')} ${uiText('uiOverleg.iemandVanJullieSpeeltOok')} ${esc(p.name)} ${uiText('uiOverleg.enLaatDatZienDaarom')} <i>${uiText('firstday.busyWith')} ${esc(p.name)}</i>${uiText('uiOverleg.alleenDeBandnaamEnOf')}</p>` : ''}
      ${own ? '' : `<p id="tCardFollow">${followButton('band', p.band, !!p.followed, p.name)} <span class="small">${tr('follow.choice')} ${esc(tr('follow.private', {band:p.name}))}</span></p>`}
      ${act}
      <div id="tCardPeople"></div>
      ${own ? '' : `<p class="small tkcardrep">${reportButton('band', p.band).replace('class="ctxi"', 'class="sm"')}</p>`}
    </div>`;
  mountChannelLive($('tCardLive'),{kind:'band',id});
  void bandChannel($('tCardReleasesBox'), id);
  if (!own) drawPeople(id, p.name);
}

/** The band card's musicians who chose to be findable (Ik → Privacy): one
 *  contact request each, or block. Not for your own bands. */
async function drawPeople(band: number, bandName: string) {
  const r = await api<ContactPerson[]>('GET', `/api/directory/${band}/people`);
  const box = document.getElementById('tCardPeople');
  if (!box || !r.ok || !r.j.length) return;
  box.innerHTML = `<h3>${uiText('venue.people')}</h3><p class="small">${uiText('uiOverleg.wieVindbaarWilZijnEen')}</p>
    <ul class="tkcards">${r.j.map(x => `<li data-person="${x.member}"><span class="grow"><b>${esc(x.name)}</b>${x.instrument ? ` <span class="small">${esc(x.instrument)}</span>` : ''}</span>
      <span class="acts">${x.state === 'sent' ? `<span class="small">${uiText('uiOverleg.verzoekVerstuurd')}</span>` : x.state === 'blocked' ? `<span class="small">${uiText('uiOverleg.geblokkeerd')}</span>` : `<button class="sm pri" data-a="contact" data-member="${x.member}" data-name="${esc(x.name + ' · ' + bandName)}">${icon('chat')} ${uiText('uiOverleg.contactOpnemen')}</button>`}
      ${x.state !== 'blocked' ? `<button class="sm" data-a="pblock" data-member="${x.member}" data-name="${esc(x.name + ' · ' + bandName)}">${uiText('request.block')}</button>` : ''}${reportButton('member', x.member).replace('class="ctxi"', 'class="sm"')}</span></li>`).join('')}</ul>`;
}

/** The contact request form under a person (one message, at most 500 characters). */
function contactForm(li: HTMLElement, member: number, name: string) {
  document.getElementById('tContact')?.remove();
  const f = document.createElement('form');
  f.id = 'tContact'; f.className = 'form tkask'; f.dataset.member = String(member); f.dataset.name = name;
  f.innerHTML = `<label class="field"><span>${uiText('uiScene.berichtAan')} ${esc(name)}</span><textarea name="text" rows="4" maxlength="500" required placeholder="${uiAttribute('uiOverleg.wieJeBentWatJe')}"></textarea></label>
    <p class="small"><span data-count>0</span>/500 · Alleen dit ene bericht. Links kunnen pas na de eerste 14 dagen van je account.</p>
    <div class="actions"><button class="pri">${uiText('firstcard.send')}</button><button type="button" data-a="contactcancel">${uiText('firstsub.cancel')}</button></div>`;
  li.after(f);
  const ta = f.querySelector('textarea')!;
  ta.oninput = () => { f.querySelector('[data-count]')!.textContent = String([...ta.value].length) };
  ta.focus();
}

// ---------- events ----------
/** A small inline form under the header (no modal dialogs). */
function ask(label: string, value: string, run: (v: string) => void, optional = false) {
  const main = host ?? document.querySelector<HTMLElement>('#vTalk .tkmain')!;
  main.querySelector('.tkask')?.remove();
  const f = document.createElement('form');
  f.className = 'form tkask';
  f.innerHTML = `<label class="field"><span>${esc(label)}</span><input maxlength="120" value="${esc(value)}"${optional ? '' : ' required'}></label><div class="actions"><button class="pri">OK</button><button type="button">${uiText('firstsub.cancel')}</button></div>`;
  const head = main.querySelector('header');
  if (head) head.after(f); else main.prepend(f);
  // On a phone Overleg's home shows only the side list: open the pane for the form (and close it again).
  const v = $('vTalk'), opened = !host && !v.classList.contains('open');
  if (opened) v.classList.add('open');
  const close = () => { f.remove(); if (opened && !main.firstElementChild) v.classList.remove('open') };
  const inp = f.querySelector('input')!;
  inp.focus(); inp.select();
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = close;
  inp.onkeydown = e => { if (e.key === 'Escape') close() };
  f.onsubmit = e => { e.preventDefault(); e.stopPropagation(); const v = inp.value.trim(); if (!v && !optional) return; close(); run(v) };
}

async function click(e: MouseEvent) {
  const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-a]');
  if (!b || b.closest('.cv')) return;
  const id = +(b.dataset.id ?? 0);
  switch (b.dataset.a) {
    case 'allread': {
      const r = await api('POST', '/api/convs/seen');
      if (!r.ok) return;
      for (const c of [...chans, ...Object.values(spaceChans).flat(), ...directs]) c.unread = 0;
      await refreshTalk(); drawSide();
      if (route.kind === 'topics') showTalk();
      return;
    }
    case 'people': if (route.kind === 'conv') showPeople(route.id); return;
    case 'thing': void startTopic(); return;
    case 'thingoff': thingNow = 0; setSetting('talkThingSeen', true); document.getElementById('tkThing')?.remove(); return;
    case 'tobands': arm(b, uiText('uiOverleg.ruimteBandsOpenen'), async () => {
      const r = await api<{ space: number; mode: string }>('POST', `/api/gesprekken/${id}/bands`);
      if (!r.ok) { toast(serverProblem(r.j) ?? uiText('firstsub.failed'), 5000, 'shake'); return }
      toast(uiText('uiOverleg.erIsEenGedeeldeRuimte2'), 5000, 'nod');
      go(`/overleg/ruimte/${r.j.space}`);
    }); return;
    case 'dblock': if (await blockPerson(+b.dataset.member!, b.dataset.name!)) { directs = directs.filter(x => x.other_member !== +b.dataset.member!); go('/overleg') } return;
    case 'rename': {
      const c = [...chans, ...Object.values(spaceChans).flat()].find(x => x.id === id);
      ask(uiText('uiOverleg.nieuweNaam'), c?.title ?? '', async title => {
        const r = await api('PUT', `/api/convs/${id}`, { title });
        if (!r.ok) toast(uiText('uiOverleg.hernoemenLukteNiet')); else showTalk();
      });
      return;
    }
    case 'archive': arm(b, b.dataset.on === '1' ? 'Echt archiveren?' : 'Terughalen?', async () => {
      const r = await api('PUT', `/api/convs/${id}/archived`, { archived: b.dataset.on === '1' });
      if (!r.ok) toast(uiText('firstday.failedAction')); else showTalk();
    }); return;
    // The channel's ⋯: Hernoemen and Archiveren (or Terughalen), out of the way of reading and writing.
    case 'chmute':
      menu(b, muteItems(id, b.dataset.level ?? ''), tr('context.channel'), 'end');
      return;
    case 'chmore': {
      const on = b.dataset.on === '1', c = [...chans, ...Object.values(spaceChans).flat()].find(x => x.id === id);
      menu(b, [
        { label: tr('talk.rename'), icon: 'pencil', run: () => ask(uiText('uiOverleg.nieuweNaam'), c?.title ?? '', async title => {
          const r = await api('PUT', `/api/convs/${id}`, { title });
          if (!r.ok) toast(uiText('uiOverleg.hernoemenLukteNiet')); else showTalk();
        }) },
        { label: tr(on ? 'talk.archive' : 'talk.restore'), icon: 'archive', danger: on, hint: on ? uiText('uiOverleg.hetKanaalVerdwijntUitDe') : undefined, run: async () => {
          if (on && await modal({ title: uiText('copy.archive'), note: `<b>${esc(c?.title ?? '')}</b> ${uiText('uiOverleg.verdwijntUitDeLijstVan')}`, ok: tr('talk.archive') }) !== true) return;
          const r = await api('PUT', `/api/convs/${id}/archived`, { archived: on });
          if (!r.ok) toast(uiText('firstday.failedAction')); else showTalk();
        } },
      ], uiText('uiOverleg.meerVoorDitKanaal2'), 'end');
      return;
    }
    case 'newspace': {
      ask(uiText('uiOverleg.naamVanDeNieuweRuimte'), '', async name => {
        const r = await api<Space>('POST', '/api/spaces', { name });
        if (!r.ok) { toast(uiText('uiOverleg.makenLukteNiet')); return }
        spaceAfterCreation(r.j.id);
      });
      return;
    }
    case 'invite': {
      const r = await api<{ token: string; path: string; expires: number }>('POST', `/api/spaces/${id}/invites`);
      if (!r.ok) { toast(uiText('uiOverleg.uitnodigenLukteNiet')); return }
      const url = location.origin + r.j.path;
      $('tInvite').innerHTML = `<div class="form tkbox"><div class="field"><label for="tInvUrl">${uiText('gigsub.link')}</label><span class="inline"><input readonly value="${esc(url)}" id="tInvUrl"><button data-a="copyinv">${icon('copy')} ${uiText('gigsub.copy')}</button></span></div>
        <p class="small">${uiText('uiOverleg.stuurDezeLinkNaarIemand')}</p></div>`;
      return;
    }
    case 'copyinv': copy($<HTMLInputElement>('tInvUrl').value).then(ok => toast(ok ? uiText('context.copied') : uiText('uiBand.kopierenLukteNiet'), 2500)); return;
    case 'srename': {
      const sp = spaces.find(s => s.id === id);
      ask(uiText('uiOverleg.nieuweNaam'), sp?.name ?? '', async name => {
        const r = await api('PUT', `/api/spaces/${id}`, { name });
        if (!r.ok) toast(uiText('uiOverleg.hernoemenLukteNiet')); else showTalk()
      });
      return;
    }
    case 'leave': arm(b, uiText('uiOverleg.echtVerlatenWatJullieDeelden'), async () => {
      const r = await api('POST', `/api/spaces/${id}/leave`);
      if (!r.ok) { toast(uiText('uiOverleg.verlatenLukteNiet')); return }
      toast(uiText('uiOverleg.jeBandHeeftDeRuimte'), 4000); go('/overleg');
    }); return;
    case 'discuss': {
      const sp = route.kind === 'space' ? route.id : 0;
      const r = await api<ConvInfo>('POST', `/api/spaces/${sp}/items/${b.dataset.item}/conv`);
      if (!r.ok) { toast(uiText('firstday.failedAction')); return }
      go(`/overleg/${r.j.id}`);
      return;
    }
    case 'copyable': {
      const sp = route.kind === 'space' ? route.id : 0, on = (b as HTMLInputElement).checked;
      if (on && !(await rightsOnce())) { (b as HTMLInputElement).checked = false; return }
      const r = await api('PUT', `/api/spaces/${sp}/items/${b.dataset.item}/copyable`, { copyable: on });
      if (!r.ok) { toast(uiText('firstday.failedAction')); (b as HTMLInputElement).checked = !on } else toast(on ? uiText('uiOverleg.deAndereBandsKunnenNu') : uiText('uiOverleg.kopierenStaatWeerUit'));
      return;
    }
    case 'takecopy': {
      const sp = route.kind === 'space' ? route.id : 0;
      if (!(await rightsOnce())) return;
      const r = await api<{ song: { id: number; title: string } }>('POST', `/api/spaces/${sp}/items/${b.dataset.item}/copy`);
      if (!r.ok) { toast(uiText('uiOverleg.kopieNemenLukteNiet'), 5000, 'shake'); return }
      toast(`“${r.j.song.title || uiText('uiOverleg.liedje')}${uiText('uiOverleg.staatNuBijJullieLiedjes')}`, 6000, 'nod');
      return;
    }
    case 'unshare': arm(b, uiText('uiOverleg.echtNietMeerDelen'), async () => {
      const sp = route.kind === 'space' ? route.id : 0;
      const r = await api('DELETE', `/api/spaces/${sp}/items/${b.dataset.item}`);
      if (!r.ok) toast(uiText('firstday.failedAction')); else showTalk();
    }); return;
    case 'connect': {
      const band = +b.dataset.band!;
      ask(uiText('uiOverleg.eenKortBerichtjeErbijMag'), '', async note => {
        const r = await api('POST', '/api/connections', { band, note });
        if (!r.ok) toast(r.status === 409 ? uiText('uiOverleg.erLooptAlEenVerzoek') : uiText('firstsub.askFailed')); else { toast(uiText('uiOverleg.gevraagdDeAndereBandBeslist'), 4000, 'nod'); redo() }
      }, true);
      return;
    }
    case 'decide': {
      const r = await api<Conn>('POST', `/api/connections/${id}`, { accept: b.dataset.accept === '1' });
      if (!r.ok) { toast(uiText('firstday.failedAction')); return }
      if (r.j.space) { toast(uiText('uiOverleg.verbondenJullieHebbenNuEen'), 5000, 'nod'); spaceAfterCreation(r.j.space) } else redo();
      return;
    }
    case 'block': arm(b, `${b.dataset.name} blokkeren?`, async () => {
      const r = await api('POST', '/api/blocks', { band: +b.dataset.band! });
      if (!r.ok) { toast(uiText('uiOverleg.blokkerenLukteNiet')); return }
      toast(`${b.dataset.name} ${uiText('uiOverleg.isGeblokkeerdGedeeldeRuimtesZijn')}`, 5000); go('/scene/bands');
    }); return;
    case 'contact': { const li = b.closest<HTMLElement>('li'); if (li) contactForm(li, +b.dataset.member!, b.dataset.name!); return }
    case 'contactcancel': document.getElementById('tContact')?.remove(); return;
    case 'pblock': if (await blockPerson(+b.dataset.member!, b.dataset.name!) && route.kind === 'band') redo(); return;
    case 'unblock': {
      const r = await api('DELETE', `/api/blocks/${b.dataset.band}`);
      if (!r.ok) toast(uiText('firstday.failedAction')); else redo();
      return;
    }
  }
}

async function submit(e: SubmitEvent) {
  const f = e.target as HTMLFormElement;
  if (f.closest('.cv')) return;
  e.preventDefault();
  const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
  if (f.id === 'tContact') {
    const text = val('text'), btn = f.querySelector<HTMLButtonElement>('button.pri')!;
    if (!text) return;
    btn.disabled = true;
    const r = await api('POST', '/api/contact', { to: +f.dataset.member!, text });
    btn.disabled = false;
    if (r.ok) { f.remove(); toast(uiText('socialMsg.sent', {name:f.dataset.name ?? ''}), 6000, 'nod'); if (route.kind === 'band') redo(); return }
    toast(r.j?.reach ? serverProblem(r.j) ?? uiText('firstsub.failed') : r.j?.closed ? uiText('uiOverleg.dezePersoonNeemtGeenContactverzoeken') : r.j?.already ? uiText('firstcard.already')
      : r.j?.sent ? uiText('uiOverleg.jeHebtDezePersoonAl') : r.j?.blocked ? uiText('uiOverleg.jeHebtDezePersoonGeblokkeerd') : r.status === 429 ? uiText('uiOverleg.jeHebtVandaagAlGenoeg') : uiText('firstcard.sendFail'), 7000, 'shake');
    return;
  }
  if (f.id === 'tNew') {
    const space = +f.dataset.space!, aud = space ? '' : (f.elements.namedItem('aud') as RadioNodeList).value;
    const body: Record<string, unknown> = { kind: 'channel', title: val('title') };
    if (space) body.space = space;
    else if (aud === 'private') {
      body.people = [...f.querySelectorAll<HTMLInputElement>('[name=p]:checked')].map(x => +x.value);
      if (!(body.people as number[]).length) { toast(uiText('uiOverleg.kiesWieErMeeleest')); return }
    } else body.audience = aud;
    const r = await api<ConvInfo>('POST', '/api/convs', body);
    if (!r.ok) { toast(uiText('uiOverleg.makenLukteNiet'), 4000, 'shake'); return }
    go(`/overleg/${r.j.id}`);
    return;
  }
  if (f.id === 'tProfile') await saveDirectory(f);
}

// ---------- notices (top bar) ----------
let notices: Notice[] = [];

/** A personal brief's answer (E14): the name typed on the link and the gig. */
const briefAnswer = (n: { what?: string; subject?: string; day?: string; event_kind?: string }) => esc(uiText(n.event_kind === 'repetitie' ? (n.what === 'playing' ? 'pbrief.noticePlayingReh' : 'pbrief.noticeNotPlayingReh') : n.what === 'playing' ? 'pbrief.noticePlaying' : 'pbrief.noticeNotPlaying', {
  name: n.subject ?? '', day: n.day ? new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) : '' }));
/** A gig's set changed, told to its invallers (S87): the day and who, never a title. */
const setChanged = (n: { day?: string; by?: string }) => `<b>${esc(uiText('pbrief.noticeSet', {
  day: n.day ? new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) : '' }))}</b>${n.by ? ` ${uiText('uiScene.door')} ${esc(n.by)}` : ''}`;
const NOTICE_TEXT: Record<string, (n: Notice) => string> = {
  reminder: n => n.conv ? uiText('uiOverleg.wilJeNogStemmenOp') : esc(uiText('uiOverleg.beschikbaarheidInvullenVraag', { day: n.day ?? '', what: n.what ?? '' })),
  crew: n => n.what?.startsWith('moved:') ? esc(n.crew_start
    ? tr('crew.moved', {day: n.day ?? '', time: n.crew_start})
    : tr('crew.movedPart', {day: n.day ?? '', part: partName(n.crew_part ?? '')})) : ({
    seat: tr('crewSeat.awaiting'), asked: tr('crewSeat.askedNotice'), accepted: tr('crewSeat.accepted'),
    host: uiText('uiOverleg.deAanmeldingenVoorEenTaak'),
    confirmed: uiText('uiOverleg.jeHelptMeeBijEen'),
    declined: uiText('uiOverleg.jeBentNietIngedeeldVoor'),
    changed: uiText('uiOverleg.deAfsprakenVoorJeTaak'),
    ended: uiText('uiOverleg.jeTaakBijEenOptreden'),
  } as Record<string, string>)[(n.what || '').split(':')[0]] || uiText('uiOverleg.jeTaakIsGewijzigd'),
  mention: n => `<b>${esc(n.by)}</b> ${uiText('uiOverleg.noemdeJeIn')} ${esc(n.conv_title || uiText('uiOverleg.eenGesprek'))}`,
  mededeling: n => `<b>${uiText('uiOverleg.mededeling')}</b> ${uiText('uiOverleg.vanAfzender')} ${esc(n.by || uiText('uiOverleg.eenBandlid'))} in ${esc(n.conv_title || uiText('uiOverleg.eenKanaal'))}`,
  reply: n => n.what === 'first-post' ? `<b>${esc(n.by || uiText('uiScene.eenMuzikant'))}</b> ${uiText('uiOverleg.plaatsteEenEersteBerichtIn')} ${esc(n.plein_title || uiText('uiOverleg.eenPlein'))}.`
    : n.what === 'unanswered' ? `${uiText('uiOverleg.hetEersteOnderwerpVan')} <b>${esc(n.by || uiText('uiOverleg.eenMuzikant'))}</b> ${uiText('uiOverleg.heeftNogGeenAntwoord')}`
    : `<b>${esc(n.by)}</b> ${uiText('uiOverleg.antwoorddeJeIn')} ${esc(n.conv_title || uiText('uiOverleg.eenGesprek'))}`,
  dm: n => { const band = (n.conv_title || '').split(' · ')[1]; return `<b>${esc(n.by || (n.conv_title || '').split(' · ')[0] || uiText('socialMsg.someone'))}</b>${band ? ` · ${esc(band)}` : ''} ${uiText('uiOverleg.stuurdeJe')} ${(n.count ?? 1) > 1 ? uiText('socialMsg.messages', {n:n.count ?? 0}) : uiText('uiOverleg.eenBericht')}` },
  event: n => n.what === 'playing' || n.what === 'notplaying' ? briefAnswer(n) : n.what === 'set' ? setChanged(n) : `<b>${n.event_kind === 'optreden' ? uiText('uiOverleg.hetOptreden') : n.event_kind === 'repetitie' ? uiText('uiOverleg.deRepetitie') : n.event_kind === 'studio' ? uiText('uiOverleg.deStudiodag') : uiText('uiOverleg.deAfspraak')} ${uiText('uiOverleg.vanDatum')} ${esc(n.day ? new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) : '')}</b> ${n.what === 'announced' ? uiText('uiOverleg.heeftEenOptredenAangekondigd') : n.what === 'cancelled' ? uiText('socialMsg.cancelled') : n.what === 'changed' ? uiText('uiOverleg.isGewijzigd') : BILL_NOTICE[n.what ?? ''] ? uiText(BILL_NOTICE[n.what ?? '']) : n.new_day ? esc(uiText('socialMsg.movedTo', { day: new Date(n.new_day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }) })) : uiText('socialMsg.moved')}${n.by ? ` ${uiText('uiScene.door')} ${esc(n.by)}` : ''}`,
  share: n => `<b>${esc(n.by)}</b>${n.band ? ` (${esc(n.band)})` : ''} ${uiText('uiOverleg.deeldeIetsIn')} ${esc(n.space_name || n.conv_title || uiText('uiOverleg.eenRuimte'))}`,
  connect: n => `<b>${esc(n.band)}</b> ${n.state === 'accepted' ? uiText('uiOverleg.isNuMetJullieVerbonden') : n.state === 'declined' ? uiText('uiOverleg.wilNuGeenContact') : uiText('uiOverleg.wilContactMetJullieBand')}`,
  space: n => `<b>${esc(n.band)}</b> ${uiText('socialMsg.takesPart')} ${esc(n.space_name || uiText('uiOverleg.eenRuimte'))}`,
  judge: n => `${uiText('uiShell.takesBeoordelen')} (${n.count ?? 0}) · ${esc(n.day ?? '')}`,
  comment: n => `<b>${esc(n.by)}</b> ${uiText('socialMsg.reacted')} ${esc(n.rec_name || uiText('uiOverleg.eenTake'))} ${uiText('uiOverleg.dieJeVolgt')}`,
  plan: n => n.what === 'ending'
    ? `<b>${uiText('uiOverleg.julliePlanLooptNogTot')} ${esc(n.day ? new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) : '')}</b>${uiText('uiOverleg.daarnaWerktAllesNogEven')}`
    : `<b>${n.what === 'approved' ? uiText('socialMsg.approved') : uiText('socialMsg.denied')}</b>${n.plan_label ? `: ${esc(n.plan_label)}` : ''}`,
  // The operator's covers switch made a cover release aanhang-only (store/releases.go): to the lids.
  release: n => `<b>‘${esc(n.subject)}${uiText('uiOverleg.isNuAlleenVoorJullie')}</b>${uiText('uiOverleg.deBeheerderVanDezeServer')}`,
  // An invaller's end date (store/invallerend.go): to the invaller (self) and the lids.
  invaller: n => {
    const d = esc(n.day ? new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) : ''), next = n.tier === 'oud-lid' ? uiText('ov.afterOud') : uiText('ov.afterAanhang');
    if (n.what === 'ended') return `<b>${esc(n.subject)} ${uiText('uiBand.isNu')} ${next}</b>: ${uiText('socialMsg.ended', {day:d})}`;
    return n.what === 'self' ? `<b>${uiText('uiOverleg.jeSpeeltMeeAlsInvaller')} ${d}</b>${uiText('uiOverleg.daarnaBenJe')} ${next}.`
      : `<b>${esc(n.subject)} ${uiText('socialMsg.standin', {day:d})}</b>, ${uiText('socialMsg.next', {role:next})}${uiText('uiOverleg.verlengenKanOnderLeden')}`;
  },
  // Stil geworden (store/drift.go): to the other lids only; who and since when, never a count.
  stil: n => `<b>${esc(uiText('drift.notice', { name: n.subject ?? '' }))}</b>${n.day ? `: ${esc(uiText('drift.since', { day: new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: n.day.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric' }) }))}.` : '.'} ${esc(uiText('drift.ask'))}`,
  // Songs on your Leerlijst (store/transitions.go): who, how many, for which gig. Never a title.
  roles: n => `<b>${esc(n.by || uiText('uiOverleg.eenBandlid2'))}</b> ${uiText('uiOverleg.heeftJeRollenAangepastBekijk')}`,
  // An answer a bandmate filled in for you (E12, store/availabilityfor.go): who, what, which day part.
  invullen: n => `<b>${esc(uiText('avfor.notice', { name: n.by || uiText('firstday.theBand'), answer: uiText(n.what === 'kan' ? 'agenda.can' : n.what === 'niet' ? 'agenda.cannot' : 'agenda.maybe').toLowerCase() }))}</b>${n.day ? `, ${esc(new Date(n.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }))}${n.state === 'middag' ? ' ' + esc(uiText('agenda.afternoon').toLowerCase()) : n.state === 'avond' ? ' ' + esc(uiText('agenda.evening').toLowerCase()) : ''}` : ''}`,
  leerlijst: n => `<b>${n.by ? uiText('socialMsg.added', {name:esc(n.by)}) : uiText('uiOverleg.erStaan')} ${n.count === 1 ? uiText('uiOverleg.n1Liedje') : uiText('socialMsg.songs', {n:n.count ?? 0})} ${uiText('learn.learning')}</b>${n.day ? ` ${uiText('uiOverleg.voorHetOptredenVan')} ${esc(new Date(n.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long' }))}` : ''}`,
  // Band opheffen (bandclose.ts): to each lid who has not answered yet.
  opheffen: n => `<b>${uiText('uiOverleg.opheffenVanDeBandVoorgesteld')}</b>${n.by ? ` ${uiText('uiScene.door')} ${esc(n.by)}` : ''}${uiText('uiOverleg.gaJeAkkoordElkLid')}`,
  // A plein without a moderator, a hand-over (store/pleinhandover.go), a report waiting for its moderators
  // (store/pleinreports.go). n.state: why; n.subject: who offers it; n.count: open reports.
  plein: n => {
    const t = `<b>${esc(n.plein_title ?? uiText('uiOverleg.eenPlein2'))}</b>`;
    if (n.what === 'admin' || n.what === 'orphan') return `${t} ${uiText('uiOverleg.heeftGeenModeratorKiesEen')}`;
    if (n.what === 'report') return esc(tn('modr.bell', n.count ?? 1, {plein: n.plein_title ?? uiText('uiOverleg.eenPlein2')}));
    if (n.what === 'offer') return `<b>${esc(n.subject ?? '')}</b> ${uiText('uiOverleg.wilHetBeheerVan')} ${t} ${uiText('uiOverleg.aanJouOverdragenNeemJe')}`;
    return `${uiText('uiOverleg.jijBeheertNu')} ${t}${uiText('uiOverleg.jeKuntZelfModeratorenToevoegen')}`;
  },
  // A visitor's question from the public band page (publicquestion.go): never the visitor's name or text.
  vraag: n => `<b>${uiText('uiOverleg.eenVraagViaJullieBandpagina')}</b> in ${esc(n.conv_title || uiText('uiBand.algemeen'))}`,
  // A join request that waited a day (store/invites.go): who, and since when.
  // Or someone a personal invite let in (store/personal.go): the name on the link, Toch weigeren until when, or who refused.
  aanvraag: n => n.what === 'binnen' || n.what === 'geweigerd' ? personalNotice(n) : `<b>${esc(n.subject)}</b> ${uiText('socialMsg.waiting')}${n.day ? ` ${uiText('firstday.sinceWhen')} ${esc(new Date(n.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }))}` : ''} ${uiText('uiOverleg.opEenAntwoordOmErbij')} ${n.tier === 'invaller' ? uiText('socialMsg.theStandin') : n.tier === 'coach' ? uiText('socialMsg.theCoach') : n.tier === 'aanhang' ? uiText('socialMsg.theEntourage') : uiText('uiOverleg.hetNieuweLid')} ${uiText('uiOverleg.toe')}`,
  approval: n => n.one_lid ? `<b>${esc(n.subject)}</b> ${uiText('uiOverleg.wilDatEenLidWeer')}` : n.joining && n.tier === 'aanhang' ? `<b>${esc(n.subject)}</b> ${uiText('uiOverleg.wilAanhangWordenViaDe')}` : `<b>${esc(n.subject)}</b> ${n.joining ? uiText('uiOverleg.wilErbijAls') : uiText('socialMsg.becomes')} ${n.tier === 'invaller' ? uiText('ov.tierInvaller') : n.tier === 'coach' ? uiText('ov.tierCoach') : uiText('ov.tierLid')}${uiText('uiOverleg.keurJeHetGoed')}${n.by ? ` ${uiText('uiOverleg.gevraagdDoor')} ${esc(n.by)})` : ''}`,
};
function personalNotice(n: Notice) {
  const tierName = TIER_NAME[(n.tier || 'lid') as Tier].toLowerCase();
  // A claimed seat (V12): someone took over the seat of an imported band; refusing gives the seat back.
  const head = `<b>${esc(uiText(n.seat ? 'seat.joinedAs' : 'personal.joinedAs', { name: n.subject ?? '', tier: tierName }))}</b>`;
  const link = esc(n.seat ? uiText(n.by ? 'seat.linkForBy' : 'seat.linkFor', { by: n.by ?? '' }) : n.group ? uiText('personal.viaGroup') : uiText(n.by ? 'personal.linkForBy' : 'personal.linkFor', { name: n.for ?? '', by: n.by ?? '' }));
  if (n.what === 'geweigerd') return `${head} · ${link}. ${esc(uiText(n.seat ? 'seat.refusedBy' : 'personal.refusedBy', { name: n.refuser || uiText('uiShell.hetLid') }))}`;
  return `${head} · ${link}. ${esc(n.until ? uiText('personal.refuseUntil', { time: new Date(n.until * 1000).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : uiText('personal.refuseOver'))}`;
}
// Scene notices (social events, scene.ts): your RSVP moved, an event you go to moved or was cancelled, a request to host, the weekly digest.
const SCENE_RSVP: Record<string, string> = uiTable(() => ({ going: uiText('uiOverleg.jeBentAangemeldErKwam'), waitlist: uiText('uiOverleg.jeStaatOpDeWachtlijst'), removed: uiText('uiOverleg.deHostHeeftJeAfgemeld') }));
const sceneWhat = (n: Notice) => `${esc(n.band)}${n.day ? `, ${esc(new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' }))}` : ''}`;
NOTICE_TEXT['scene-rsvp'] = n => `<b>${sceneWhat(n)}</b>: ${esc(SCENE_RSVP[n.what ?? ''] ?? uiText('uiOverleg.jeAanmeldingIsGewijzigd'))}`;
NOTICE_TEXT['scene-event'] = n => n.what === 'series' && n.day
  ? `<b>${uiText('uiOverleg.jamVan')} ${esc(n.band)}</b> ${uiText('uiOverleg.gaJe')} ${esc(new Date(n.day + 'T12:00').toLocaleDateString(locale(), {weekday: 'short', day: 'numeric', month: 'short'}))}? <b>${tier() === 'lid' || tier() === 'invaller' ? uiText('firstsub.join') : uiText('uiScene.ikKom')}</b>`
  : `<b>${sceneWhat(n)}</b> ${n.what === 'cancelled' ? uiText('socialMsg.cancelled') : uiText('socialMsg.moved')}`;
NOTICE_TEXT['scene-request'] = n => `${uiText('uiOverleg.iemandWilMeeNaar')} <b>${sceneWhat(n)}</b>${uiText('uiOverleg.keurJeHetGoed')}`;
// Wie betaalde wat (wbw.ts): n.band is who did it, n.day what it was about.
const WBW_NOTICE: Record<string, string> = uiTable(() => ({ expense: uiText('uiOverleg.zetteEenUitgaveMetJou'), payment: uiText('uiOverleg.noteerdeEenBetalingMetJou'), klopt: uiText('uiOverleg.zegtDatJeBetalingKlopt'), klopt_niet: uiText('uiOverleg.zegtDatJeBetalingNiet'), verrekenen: uiText('settle.noticeSent'), betaald: uiText('settle.noticePaid') }));
NOTICE_TEXT['scene-wbw'] = n => `<b>${esc(n.band)}</b> ${esc(WBW_NOTICE[n.what ?? ''] ?? uiText('ik.tabWbw'))}${n.day ? `: ${esc(n.day)}` : ''}`;
// "Nog eens spelen?" (samen.ts): the round opened (n.band: the host,
// n.count: how many people), or both ticked (n.band: "Naam · Band" of the other).
NOTICE_TEXT['scene-samen'] = n => n.what === 'mutual'
  ? `<b>${tr('chatlabels.mutual')}</b> · ${esc(n.band)}`
  : `<b>${tr('chatlabels.play')}</b> ${n.count === 1 ? tr('chatlabels.onePerson', {band:esc(n.band)}) : tr('chatlabels.people', {n:n.count ?? 0, band:esc(n.band)})}${n.day ? ` (${esc(new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' }))})` : ''}`;
NOTICE_TEXT['scene-digest'] = n => `<b>${uiText('uiOverleg.jeWeekInAkkoord')}</b> ${uiText('uiOverleg.openWeekoverzicht')} ${[n.count ? `${n.count} ${n.count === 1 ? uiText('uiOverleg.nieuwEvenement') : uiText('uiOverleg.nieuweEvenementen')} ${uiText('uiOverleg.vanBandsDieJeVolgt')}` : '', +(n.what || 0) ? `${n.what} ${n.what === '1' ? uiText('uiOverleg.nieuwBericht') : uiText('uiOverleg.nieuweBerichten2')} ${uiText('uiOverleg.opHetPrikbordBijJe')}` : ''].filter(Boolean).join(' · ')}`
  // Nieuw van wie je volgt (store/following.go): up to five lines, owner and title, no numbers.
  + (n.lines?.length ? `<span class="ntlines" data-digest-follow><span class="small">${uiText('uiScene.nieuwVanWieJeVolgt')}</span>${n.lines.map(l => `<span>${esc(l.owner)}: ${esc(l.title)}</span>`).join('')}</span>` : '');
// A band or musician you follow. Each broadcast or première has its own notice.
NOTICE_TEXT['scene-credit'] = n => `<b>${esc(n.band)}</b> ${uiText('uiOverleg.wilJeBij', {title: esc(n.subject)})}${n.what ? ' · ' + esc(n.what) : ''}${uiText('uiOverleg.laatJeNaamZienAan')}`;
NOTICE_TEXT['scene-aanhang'] = n => `<b>${esc(tr('follow.now',{band:n.band||''}))}</b> ${tr('follow.hear')}`;
NOTICE_TEXT['scene-live'] = n => n.what === 'replay' ? `<b>${esc(n.band)}</b>: ${uiText('uiOverleg.liveTerugkijken')}` : n.what === 'broadcast' ? `<b>${esc(n.band)}</b> ${uiText('uiOverleg.isNuLiveKijken')}` : `${uiText('uiOverleg.premiereBij')} <b>${esc(n.band)}</b> ${uiText('uiOverleg.meeluisteren')}`;
NOTICE_TEXT['scene-release'] = n => (n.count ?? 1) > 1
  ? `<b>${esc(n.band)}</b> ${uiText('socialMsg.releases', {n:n.count ?? 0})} <b>${esc(n.what)}</b>`
  : `<b>${esc(n.band)}</b> ${uiText('socialMsg.release', {title:'<b>' + esc(n.what) + '</b>'})}`;
NOTICE_TEXT['scene-release_comment'] = n => `${uiText('uiOverleg.nieuweReactieOp')} <b>${esc(n.what ?? tr('publish.yourRelease'))}</b>`;
NOTICE_TEXT['scene-rec'] = n => `<b>${esc(n.band)}</b> ${uiText('socialMsg.recommend', {release:esc(n.what ?? tr('publish.aRelease'))})}`;
NOTICE_TEXT['scene-post'] = n => `<b>${esc(n.band)}</b> ${uiText('uiOverleg.schreefEenBericht')}`;
// The prikbord (prikbord.ts): n.day is the post's title, n.band who (empty when it must stay anonymous).
NOTICE_TEXT['scene-prikbord'] = n => ({
  reaction: `<b>${esc(n.band)}</b> ${uiText('socialMsg.reacted')} ${esc(n.day)}`,
  interest: `<b>${uiText('uiScene.eenBand')}</b> ${uiText('uiOverleg.heeftInteresseInJeBericht')} ${esc(n.day)}`,
  mutual: `<b>${esc(n.band)}</b> ${uiText('uiOverleg.enJijHebbenAllebeiInteresse')}${esc(n.day)}${uiText('uiOverleg.erIsEenRuimteGeopend')}`,
  accepted: `<b>${esc(n.band)}</b> ${uiText('uiOverleg.wilKennismakenNaJeReactie')} ${esc(n.day)}`,
  match: `${uiText('uiOverleg.nieuwOpHetPrikbord')} <b>${esc(n.day)}</b>${n.band ? ` ${uiText('uiOverleg.vanAfzender')} ${esc(n.band)}` : ''}`,
} as Record<string, string>)[n.what ?? ''] ?? uiText('socialMsg.board', {title:esc(n.day)});
// Invaller zoeken (invaller.ts): n.band is the band (or, for kan, the person), n.instrument what, n.day when.
const ivDay = (n: Notice) => n.day ? esc(new Date(n.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long' })) : '';
NOTICE_TEXT['scene-inval'] = n => ({
  ask: `<b>${uiText('uiOverleg.kanJijOp')} ${ivDay(n)}?</b> ${esc(n.band)} ${uiText('uiOverleg.zoektEenInvaller')}${esc(n.instrument)})`,
  lastminute: `<b>${uiText('firstsub.line')}</b>: ${esc(n.band)} ${uiText('uiOverleg.zoektNogIemand')}${esc(n.instrument)}${uiText('uiOverleg.voor')} ${ivDay(n)}`,
  jam: `<b>${uiText('uiOverleg.speelJeMee')}</b> ${esc(n.band)} ${uiText('socialMsg.seeks')} ${esc(n.instrument)} ${uiText('uiOverleg.voorDeJamVan')} ${ivDay(n)}`,
  kan: `<b>${esc(n.band)} · ${esc(n.instrument)}</b> ${uiText('uiOverleg.kanInvallenOp')} ${ivDay(n)}`,
  picked: `<b>${esc(n.band)}</b> ${uiText('uiOverleg.koosJouAlsInvallerOp')} ${ivDay(n)}`,
  found: `${esc(n.band)}${uiText('uiOverleg.erIsAlIemandGevonden')} ${ivDay(n)}${uiText('uiOverleg.dankJe')}`,
  closed: `${esc(n.band)}${uiText('uiOverleg.deInvalvraagVoor')} ${ivDay(n)} ${uiText('uiOverleg.isNietMeerNodig')}`,
} as Record<string, string>)[n.what ?? ''] ?? `${uiText('uiOverleg.invalvraagVan')} ${esc(n.band)}`;
// The server calls its admins (server/opsnotices.go): the same words as the push. n.band is the disk or the machine.
const OPS_DISK: Record<string, string> = uiTable(() => ({ db: uiText('socialMsg.database'), recordings: uiText('uiOverleg.deOpnames'), media: uiText('socialMsg.photos') }));
// Vraag deze muzikant (musicianquestion.go): only that a question came in; its words are in Ik → Muzikantkaart.
// An admin answered your problem report (S86): the answer itself shows as the excerpt.
// Lid aanwijzen in Beheer (S86): the person who is lid of the band now.
NOTICE_TEXT['lid'] = n => `<b>${esc(tr('adminCalls.madeLid', { band: n.home || '' }))}</b>`;
// Video the admin gave up when the Frameworks account was gone for good (store/fwgone.go): how many, never which.
NOTICE_TEXT['videoweg'] = n => esc(tn('videoweg.notice', n.count ?? 0));
NOTICE_TEXT['scene-videoweg'] = n => esc(tn('videoweg.own', n.count ?? 0));
NOTICE_TEXT['scene-problem'] = () => `<b>${uiText('firstday.admin')}</b>: ${esc(tr('adminCalls.replied'))}`;
NOTICE_TEXT['scene-vraag'] = () => `<b>${esc(tr('cardask.notice'))}</b> ${esc(tr('cardask.noticeOpen'))}`;
NOTICE_TEXT['scene-spotify'] = () => esc(tr('slot.readyNotice'));
// Mediation (store/mediation.go): the asked band's lids (until a lid answers), and the mediator's own requests.
// The day and, for a cancellation, the band; never the organiser, the place or a reason.
const medDay = (n: Notice) => n.day ? new Date(n.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long' }) : '';
NOTICE_TEXT['bemiddeling'] = n => `<b>${esc(tr('mediation.askNotice', { day: medDay(n) }))}</b> ${esc(tr('mediation.askOpen'))}`;
NOTICE_TEXT['scene-bemiddeling'] = n => `<b>${esc(tr('mediation.title'))}</b>: ${esc(n.what === 'afgezegd' ? tr('mediation.bandOffNotice', { band: n.band ?? '', day: medDay(n) })
  : n.what === 'ingetrokken' ? tr('mediation.offNotice', { day: medDay(n) }) : tr('mediation.newNotice', { day: medDay(n) }))}`;
NOTICE_TEXT['scene-server'] = n => {
  const c = n.count ?? 1;
  switch (n.what) {
    case 'spotify': return esc(tr('slot.askNotice', {name:n.band ?? ''}));
    case 'musicians': return `<b>${uiText('firstday.admin')}</b>: ${c === 1 ? uiText('uiOverleg.n1AanvraagVanEenMuzikant') : `${c} ${uiText('uiOverleg.aanvragenVanMuzikantenWachten')}`} ${uiText('uiOverleg.opJeBesluit')}`;
    case 'requests': return `<b>${uiText('firstday.admin')}</b>: ${c === 1 ? uiText('uiOverleg.n1BandaanvraagWacht') : uiText('socialMsg.requests', {n:c})} ${uiText('uiOverleg.opJeBesluit')}`;
    case 'reports': return `<b>${uiText('firstday.admin')}</b>: ${c === 1 ? uiText('uiOverleg.n1MeldingWacht') : uiText('socialMsg.reports', {n:c})} ${uiText('socialMsg.review')}`;
    case 'problems': return `<b>${uiText('firstday.admin')}</b>: ${esc(tn('adminCalls.problems', c, {n: c}))}`;
    case 'plans': return `<b>${uiText('firstday.admin')}</b>: ${esc(tn('adminCalls.plans', c, {n: c}))}`;
    case 'held': return `<b>${uiText('firstday.admin')}</b>: ${esc(tn('adminCalls.held', c, {n: c}))}`;
    case 'jobs': return `<b>${uiText('firstday.admin')}</b>: ${esc(tn('adminCalls.jobs', c, {n: c}))}`;
    case 'backup_none': return `<b>${uiText('firstday.admin')}</b>${uiText('uiOverleg.erIsGeenBackUp')}`;
    case 'backup_stale': return `<b>${uiText('firstday.admin')}</b>${uiText('uiOverleg.deBackUpIsTe')}`;
    case 'backup_sheet': return `<b>${uiText('firstday.admin')}</b>${uiText('recsheet.notice')}`;
    case 'disk': return `<b>${uiText('firstday.admin')}</b>${uiText('uiOverleg.deSchijfVan')} ${esc(OPS_DISK[n.band ?? ''] ?? uiText('uiOverleg.eenOpslag'))} ${uiText('socialMsg.almostFull')}`;
    case 'machine': return `<b>${uiText('firstday.admin')}</b>: ${esc(n.band || uiText('uiOverleg.eenMachine'))} ${uiText('socialMsg.offline')}`;
    case 'version': return `<b>${uiText('firstday.admin')}</b>: ${esc(uiText('versionCheck.notice',{tag:n.band ?? ''}))}`;
    // Another admin asks this one to decide about updates (store/update.go): only who asked.
    case 'update_ask': return `<b>${uiText('firstday.admin')}</b>: ${esc(uiText('update.askNotice',{name:n.band ?? ''}))}`;
  }
  return `<b>${uiText('firstday.admin')}</b>${uiText('uiOverleg.deServerVraagtIetsVan')}`;
};
// A pupil's take through a lesbrief, or its inbox full (S98 P5): the link's maker alone. The bell names
// the pupil; push and mail never do (server/push.go).
NOTICE_TEXT['lesinbox'] = n => n.what === 'full' ? `<b>${esc(uiText('lbinbox.noticeFull'))}</b> ${esc(uiText('lbinbox.noticeFullHint'))}`
  : `<b>${esc(n.subject ? uiText('lbinbox.noticeFrom', { name: n.subject }) : uiText('lbinbox.notice'))}</b> ${esc(uiText('lbinbox.noticeHint'))}`;
// Photos of the night on the band page (mediapublic.ts): bell only.
const fotoDay = (n: Notice) => n.day ? new Date(n.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }) : '';
// New takes of a night (W31, store/notices.go noticeTakes): bell only, never pushed or mailed. n.count: the
// night's takes not heard yet.
NOTICE_TEXT['take'] = n => `<b>${esc(uiText('takeNotice.shared', { by: n.by || uiText('pubphotos.aMember') }))}</b> ${esc([n.rec_name, n.count ? tn('takeNotice.unheard', n.count) : '', n.day ? fotoDay(n) : ''].filter(Boolean).join(' · '))}`;
NOTICE_TEXT['fotos'] = n => ({
  pub: `<b>${esc(tn('pubphotos.nPub', n.count ?? 1, { by: n.by || uiText('pubphotos.aMember'), date: fotoDay(n) }))}</b> ${uiText('pubphotos.nPubHint')}`,
  weg: `<b>${esc(uiText('pubphotos.nDown', { by: n.by || uiText('pubphotos.aMember'), date: fotoDay(n) }))}</b>`,
  ja: `<b>${esc(uiText('pubphotos.nYes', { name: n.subject ?? '', date: fotoDay(n) }))}</b>`,
  nee: `<b>${esc(uiText('pubphotos.nNo', { name: n.subject ?? '', date: fotoDay(n) }))}</b>`,
  req: `<b>${esc(uiText('pubphotos.nReq', { date: fotoDay(n) }))}</b> ${uiText(n.state ? 'pubphotos.nReqDone' : 'pubphotos.nReqHint')}`,
} as Record<string, string>)[n.what ?? ''] ?? uiText('uiOverleg.melding');
const NOTICE_ICON: Record<string, string> = { bemiddeling: 'calendar', 'scene-bemiddeling': 'calendar', 'scene-live': 'play', 'scene-release_comment': 'chat', 'scene-rec': 'star', 'scene-server': 'key', 'scene-problem': 'reply', 'scene-vraag': 'chat', reminder: 'bell', crew: 'users', 'scene-inval': 'users', 'scene-rsvp': 'calendar', 'scene-event': 'calendar', 'scene-request': 'users', 'scene-digest': 'star', 'scene-wbw': 'euro', 'scene-prikbord': 'flag', 'scene-samen': 'note', 'scene-release': 'send', 'scene-post': 'chat', mention: 'chat', mededeling: 'megaphone', reply: 'reply', dm: 'chat', event: 'calendar', share: 'share', connect: 'globe', space: 'space', judge: 'check', comment: 'chat', approval: 'users', aanvraag: 'users', plan: 'layers', invaller: 'calendar', release: 'send', opheffen: 'leave', plein: 'globe', roles: 'users', lid: 'users', leerlijst: 'list', invullen: 'users', fotos: 'image', stil: 'user', videoweg: 'video', 'scene-videoweg': 'video', lesinbox: 'mic', take: 'listen' };

function drawBell() {
  const b = document.getElementById('noticeBtn');
  if (!b) return;
  const n = counts?.notices ?? 0;
  b.hidden = !app.me;
  b.innerHTML = `${icon('bell')}${n ? `<span class="nb">${n > 99 ? '99+' : n}</span>` : ''}`;
  b.setAttribute('aria-label', n ? tr('chatlabels.noticeCount', {n}) : tr('shell.noticesLabel'));
}

/** Niet meer volgen under a notice of a band or musician you follow. */
const creditAnswer = (n: Notice) => n.kind === 'scene-credit' && n.credit ? `<span class="ntfollow"><button class="sm" data-nt-credit="${n.id}" data-reply="yes">${uiText('uiOverleg.naamTonen')}</button> <button class="sm" data-nt-credit="${n.id}" data-reply="no">${uiText('uiOpnames.nietVermelden')}</button></span>` : '';
const unfollowHtml = (n: Notice) => (n.kind === 'scene-aanhang' || n.kind === 'scene-live' || n.kind === 'scene-release' || n.kind === 'scene-post' || n.kind === 'scene-rec') && n.following && (n.follow_band || n.follow_card)
  ? `<span class="ntfollow"><button type="button" class="sm" data-unfollow="${n.id}"${n.kind==='scene-aanhang'?' data-auto-stop':''}>${tr('publish.stop')}</button></span>` : '';
export const noticeHtml = (n: Notice) => (NOTICE_TEXT[n.kind] ?? (() => uiText('uiOverleg.melding')))(n);
export async function visitNotice(n: Notice) {
  await api('POST', '/api/notices/seen', { ids: [n.id] }, true);
  refreshTalk();
  closeInspector();
  // Where it lands comes with the notice (store/noticepath.go): the same
  // place push and mail open.
  const path = n.path || '/overleg';
  if (n.home_slug && n.home_slug !== band()) switchTo(n.home_slug, path);
  else go(path);
}
async function openNotices() {
  const b = inspector(tr('shell.noticesLabel'));
  b.innerHTML = `<p class="small">${uiText('firstguide.loading')}</p>`;
  const r = await api<Notice[]>('GET', '/api/notices');
  if (!r.ok) { b.innerHTML = `<p class="small">${uiText('firstday.load')}</p>`; return }
  notices = r.j;
  b.innerHTML = `${helpDetails('bel', !notices.length)}<div class="row"><span class="sp"></span>${notices.some(n => !n.read) ? `<button class="sm" data-a="allread">${uiText('talk.allRead')}</button>` : ''}</div>
    <ul class="ntl">${notices.map(n => `<li><button class="${n.read ? '' : 'unread'}" data-n="${n.id}">${icon(NOTICE_ICON[n.kind] ?? 'bell')}<span>${(NOTICE_TEXT[n.kind] ?? (() => uiText('uiOverleg.melding')))(n)}</span>
      <span class="small">${n.home_slug && n.home_slug !== band() ? `<span class="ntband">${esc(n.home)}</span> · ` : ''}${n.excerpt ? `“${esc(n.excerpt)}” · ` : ''}${esc(ago(Date.now() - n.at))}</span></button>${creditAnswer(n)}${unfollowHtml(n)}</li>`).join('') || `<li class="small">${uiText('uiOverleg.geenMeldingenHierKomtHet')}</li>`}</ul>
    <p class="ntfoot"><a href="/ik/instellingen#meldingen" id="ntSettings">${icon('sliders')} ${tr('set.gMeldingen')}</a></p>`;
  b.onclick = async e => {
    const t = e.target as HTMLElement;
    if (t.closest('#ntSettings')) { closeInspector(); return } // the link itself goes to Ik → Instellingen → Meldingen instellen
    if (t.closest('[data-a=allread]')) { await api('POST', '/api/notices/seen'); refreshTalk(); openNotices(); return }
    const credit = t.closest<HTMLButtonElement>('[data-nt-credit]');
    if (credit) {
      const n = notices.find(x => x.id === Number(credit.dataset.ntCredit));
      const id = Number(n?.page?.split('/').pop());
      if (id && n?.credit && await answerCredit(id, n.credit, credit.dataset.reply === 'yes')) { refreshTalk(); void openNotices() }
      return;
    }
    // Niet meer volgen, in the notice itself (volgen.ts).
    const un = t.closest<HTMLElement>('[data-unfollow]');
    if (un) {
      const n = notices.find(x => x.id === +un.dataset.unfollow!);
      if (n && await setFollow(n.follow_band ? 'band' : 'card', n.follow_band || n.follow_card || 0, false, n.band ?? '')) { refreshTalk(); void openNotices() }
      return;
    }
    const nb = t.closest<HTMLElement>('[data-n]'), n = nb && notices.find(x => x.id === +nb.dataset.n!);
    if (!n) return;
    await visitNotice(n);
  };
}

export function initTalk() {
  convCss();
  // The index combines private messages, channels, threads, recordings and
  // public topics. Only an actual channel offers its notification controls.
  const link = '#talkIndex a.tkix, .tkside a.tch[data-conv]';
  onCtx($('vTalk'), t => {
    const row = t.closest<HTMLAnchorElement>(link);
    if (!row) return null;
    const items = contextLink(row, tr('context.openChat'), 'chat');
    const id = /\/overleg\/(\d+)$/.exec(row.pathname)?.[1];
    const channel = id && byChannel(+id);
    if (channel && !channel.archived_at && !bandReadonly()) items.push('-', { label: tr('context.channel'), icon: 'bell', sub: muteItems(channel.id, muteLevel(channel)) });
    return items;
  }, () => tr('context.chat'), { sheet: true, pressWhen: t => !!t.closest(link) });
  onCounts(c => {
    counts = c; drawBell();
    if (!$('vTalk').classList.contains('active')) return;
    drawSide();
    // A 1-on-1 that is new here (accepted elsewhere, or opened by the other):
    // list it. Only the direct messages (loadSide would cancel a showTalk under way).
    if (Object.keys(c.directs ?? {}).some(id => !directs.some(d => d.id === +id))) loadDirects();
  });
  $('noticeBtn').onclick = openNotices;
  initPleinen(() => { if ($('vTalk').classList.contains('active')) drawSide() });
  on('me', () => { document.getElementById('inboxRequests')?.replaceChildren(); inboxTerm = ''; ++sideVersion; chans = []; spaces = []; spaceChans = {}; directs = []; drawBell() });
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'privacy' && route.kind === 'inbox' && $('vTalk').classList.contains('active')) {
      const requests = document.getElementById('inboxRequests');
      if (requests) void showRequests(requests);
    }
    if ((e.topic === 'recordings' && e.type === 'changed' && /\/\d+(\/share)?$/.test(e.path ?? '')) || e.topic === 'notices' || e.topic === 'spaces' || e.topic === 'talk') refreshTalk();
    if (e.topic === 'scene') sceneLive(e.path);
    if (e.topic === 'spaces' && $('vTalk').classList.contains('active')) {
      const typing = (document.activeElement as HTMLElement | null)?.closest('#vTalk form');
      if (!typing) {
        if (route.kind === 'space' || !$('vTalk').querySelector('.tkmain')?.firstChild) showTalk();
        else loadSide().then(ok => { if (ok) drawSide() });
      }
    }
    if (e.topic === 'spaces' && host?.querySelector('#tDir') && route.kind === 'bands' && $('vScene').classList.contains('active') && !(document.activeElement as HTMLElement | null)?.closest('#vScene form')) redo();
  });
}

/** main.ts links(): /ruimte/<token>, an invitation for this band into a space. */
export async function spaceInvite(token: string, banner: (html: string, buttons: [string, () => void][]) => void, leave: () => void) {
  const r = await api<{ space: number; name: string; bands: string[]; by: string; expires: number; member?: boolean }>('GET', `/api/space-invites/${token}`);
  if (!app.me) { banner(uiText('uiOverleg.logEerstInBijJe'), [[uiText('firstcard.close'), leave]]); return }
  if (!r.ok) { banner(uiText('uiOverleg.dezeUitnodigingIsVerlopenAl'), [[uiText('firstcard.close'), leave]]); return }
  const mine = (app.me.bands ?? []).filter(b => !r.j.bands.includes(b.name));
  if (r.j.member && (!app.me.bands || !mine.length)) { banner(`${uiText('uiOverleg.jeBandZitAlIn')}${esc(r.j.name)}”.`, [[uiText('set.open'), () => { leave(); go(`/overleg/ruimte/${r.j.space}`) }]]); return }
  const accept = async (slug: string, name: string) => {
    const a = await api<Space>('POST', `/api/b/${slug}/space-invites/${token}`);
    if (!a.ok) { banner(uiText('uiOverleg.accepterenLukteNietDeUitnodiging'), [[uiText('firstcard.close'), leave]]); return }
    sessionStorage.setItem('akkoord.hello', `${name} ${uiText('uiOverleg.isNuWelkomIn')} ${a.j.name}.`);
    switchTo(slug, `/overleg/ruimte/${a.j.id}`);
  };
  // In several bands: say which one accepts (one of yours may even have sent it; both get a notice).
  const choices: [string, () => void][] = mine.length > 1
    ? mine.slice(0, 4).map(b => [uiText('socialMsg.onBehalf', {name:b.name}), () => accept(b.slug, b.name)] as [string, () => void])
    : [[uiText('request.accept'), () => mine[0] ? accept(mine[0].slug, mine[0].name) : accept(band() || app.me!.workspace.slug || '', app.me!.workspace.name)]];
  banner(`<b>${esc(r.j.by)}</b> (${esc(r.j.bands.join(', '))}) ${uiText('copy.inviteVerb')} ${mine.length > 1 ? uiText('uiOverleg.eenVanJeBands') : `<b>${esc(mine[0]?.name ?? app.me.workspace.name)}</b>`} ${uiText('uiOverleg.uitVoorDeRuimte')}${esc(r.j.name)}${uiText('uiOverleg.jeAccepteertNamensJeBand')}`, [
    ...choices,
    [uiText('common.notNow'), leave]]);
}
