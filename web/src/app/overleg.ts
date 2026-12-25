import { lastAttachText } from './convattach.ts';
import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Overleg: threads on a subject ("Intro tempo", "Wie zingt het tweede
// couplet"), band-wide or anchored to a song (optionally a section), a setlist
// or a rehearsal; and the songs on Suggestie with their ja / nee / maakt niet
// uit votes (Kiezen, kiezen.ts: a proposal is a song, proposed through one
// form, and its status is the decision). A vote informs, a person acts. The Band page lists
// every thread (newest activity first, unread marked); a song's threads open
// from its "Overleg" button. Details, forms and replies live in the inspector.
// Pure logic lives in threads.ts.

import { $, esc, api, app, owner, toast, arm, inspector, closeInspector, on, nav, may } from './core.ts';
import { proposeChange, canPropose } from './changeproposal.ts';
import { reminderButton, sendReminder } from './reminders.ts';
import { shareButton } from './delen.ts';
import { shareVote } from './groepslink.ts';
import { t as tr } from './i18n.ts';
import { icon } from './icons.ts';
import { decisionHtml, showArrangement, confirmResolution } from './partdecision.ts';
import { songRoles } from './songroles.ts';
import { onLive, onLiveOpen } from './live.ts';
import { ago, isoLocal } from './quorum.ts';
import { avatar } from './avatar.ts';
import { statusName, statusLabel, statusFromText } from './songs.ts';
import { proposeSong } from './kiezen.ts';
import { overlegCss } from './talkcss.ts';
import { promote, type Note } from './repetitie.ts';
import { mountConv, type ConvView, type Msg } from './conv.ts';
import { sectionNames } from './agenda.ts';
import { takeName, takeLine } from '../music/takename.ts';
import {
  decisionLabel, type Thread, type Kind, type Choice, type Filter, type Vote, CHOICES, KIND_LABEL, STATE_LABEL, byChoice, state, applyLabel, anchors, type Anchor, filterThreads, turnout, tally,
} from './threads.ts';

interface Talk { threads: number; comments: number; unread: number; proposals: number }
interface SongInfo { id: number; title: string; artist: string; status: string; archived_at?: number }
interface SongDoc extends SongInfo { body: string; rev: number; version?: number; band_version?: number; version_of?: number }
interface SetInfo { id: number; name: string }
interface Ev { id: number; day: string; kind: string }
/** A take the band may talk about (GET /api/recordings, visible to the band). */
interface TakeInfo { id: number; name: string; day?: string; created_at?: number; song?: number; song_title?: string; chapters?: { title?: string; song?: number }[] }

type Pane =
  | { kind: 'song'; song: SongDoc; threads: Thread[] }
  | { kind: 'thread'; thread: Thread; song: SongDoc | null; back: number | null }
  | { kind: 'new'; type: Kind|'part'; song: SongDoc | null; back: number | null; target?: {value:string; label:string}; chosen?: boolean };

let counts: Record<string, Talk> = {};
let unreadAll = 0; // threads with something unread, band-wide
let songVersion: number | undefined;
let songId: number | null = null; // the band song open in the songs view
let pane: Pane | null = null;
let promoting = 0, renaming = false;
let view: ConvView | null = null; // the thread's conversation
let all: Counts | null = null;
const countSubs: Array<(c: Counts) => void> = [];
export interface Counts { songs: Record<string, Talk>; unread: number; topics: number; channels: Record<string, number>; spaces: Record<string, number>; directs?: Record<string, number>; notices: number }
/** talkview.ts hook: called with every fresh count. */
export const onCounts = (f: (c: Counts) => void) => { countSubs.push(f); if (all) f(all) };
let pending = false; // a live update waits until nobody is typing
let bandEl: HTMLElement | null = null;
let bandThreads: Thread[] = [];
let bandFilter: Filter = '';
let retired = 0; // songs on Niet meer: they live in Liedjes (K38), Overleg only points there
let picks: { songs: SongInfo[]; setlists: SetInfo[]; events: Ev[]; takes: TakeInfo[] } | null = null;

const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
const typing = (root: HTMLElement) => { const f = document.activeElement as HTMLInputElement | null; return !!f && root.contains(f) && f.matches('input,textarea,select') && !!f.value };
const kindIcon = (k: Kind, rec = false) => rec ? 'wave' : k === 'topic' ? 'chat' : k === 'add' ? 'plus' : 'x';

// ---------- counts: dots in the songs list and on Band, the "Overleg (n)" button ----------
async function refreshCounts() {
  if (!app.me) { counts = {}; unreadAll = 0; drawBadges(); return } // geen (in no band): the counts of their direct messages and the bell
  if (app.me.tier === 'wacht') { counts = {}; unreadAll = 0; drawBadges(); return } // waiting: only the waiting page, no Overleg yet
  const r = await api<Counts>('GET', '/api/convs/counts', undefined, true);
  if (!r.ok) return;
  all = r.j;
  counts = r.j.songs; unreadAll = r.j.topics + Object.values(r.j.channels ?? {}).filter(Boolean).length + Object.values(r.j.spaces ?? {}).filter(Boolean).length + Object.values(r.j.directs ?? {}).filter(Boolean).length;
  drawBadges();
  for (const f of countSubs) f(r.j);
}
function drawBadges() {
  const list = document.getElementById('sList');
  if (list) talkDots(list);
  drawButton();
  document.querySelector('[data-nav="overleg"]')?.classList.toggle('tkunread', unreadAll > 0);
}
/** songs.ts hook: mark band songs with unread messages or open proposals in the list. */
export function talkDots(list: HTMLElement) {
  for (const b of list.querySelectorAll<HTMLElement>('button[data-k^="b"]')) {
    const t = counts[b.dataset.k!.slice(1)], has = !!t?.unread || !!t?.proposals;
    let d = b.querySelector<HTMLElement>('.udot');
    if (has && !d) { d = document.createElement('i'); d.className = 'udot'; b.append(d) }
    if (d && !has) { d.remove(); continue }
    if (d) d.title = [t.unread ? `${t.unread} ${uiText('plays.new')}${t.unread === 1 ? ' bericht' : 'e berichten'}` : '', t.proposals ? `${t.proposals} open voorstel${t.proposals === 1 ? '' : 'len'}` : ''].filter(Boolean).join(', ');
  }
}
/** songs.ts hook: which band song is open (null: none or a device-only song). */
export function talkSong(id: number | null, version?: number) {
  songId = id;
  songVersion = version;
  drawButton();
}
function drawButton() {
  const b = document.getElementById('sTalk');
  if (!b) return;
  b.hidden = !songId || !app.me;
  const t = songId ? counts[songId] : undefined, n = t?.threads ?? 0;
  b.innerHTML = `${icon('chat')}<span class="tkl"> ${uiText('rail.overleg')}</span>${n ? ` <span class="tkn">${n}</span>` : ''}`;
  b.classList.toggle('unread', !!t?.unread || !!t?.proposals);
  const more = document.querySelector<HTMLElement>('#vSongs .objmore');
  if (more) {
    if (n && !b.hidden) more.dataset.count = String(n); else delete more.dataset.count;
  }
}

// ---------- pieces ----------
/** Faces of the lids who have not voted yet (the server's list), with their names in words. */
function waitingHtml(t: Thread) {
  const w = t.waiting ?? [];
  if (!w.length || t.closed_at) return '';
  const me = app.me?.id, names = w.map(v => v.member === me ? 'jij' : v.name);
  return `<p class="small tkwait"><span class="tkfaces" aria-hidden="true">${w.slice(0, 8).map(v => avatar({ id: v.member, name: v.name }, 22)).join('')}</span><span class="tkwaitw">${uiText('uiOverleg.nogNietGestemd')} ${esc(names.join(', '))}</span></p>`;
}
/** A proposal's tally as a bar with its words and counts, the faces of who has
 *  not voted, and (in a list) the vote buttons for a lid. */
function pollHtml(t: Thread, buttons: boolean) {
  const parts = tally(t), total = parts.reduce((n, p) => n + p.n, 0);
  const words = parts.map(p => `${p.label} ${p.n}`).join(', ');
  const mine = t.votes?.find(v => v.member === app.me?.id)?.choice;
  // Kiezen: listening comes before reacting. A proposed song with a link opens on its page and plays.
  const listen = buttons && !t.closed_at && t.kind === 'add' && t.song && t.link
    ? `<a class="btn sm pri tklisten" href="/liedjes/${t.song}?luister=1">${icon('listen')} ${uiText('firstchannel.listen')}</a>` : '';
  const vote = buttons && !t.closed_at && may('beheer')
    ? `${listen}<div class="tkquick" role="group" aria-label="${uiAttribute('uiOverleg.stemmenOp')} ${esc(t.title)}">${CHOICES.map(([c, l]) => `<button class="sm${mine === c ? ' on' : ''}" data-vote="${c}" data-thread="${t.id}" aria-pressed="${mine === c}">${l}</button>`).join('')}</div>` : '';
  return `<div class="tkpoll" data-poll="${t.id}">
    ${total ? `<div class="tkbar" role="img" aria-label="${esc(words)}">${parts.filter(p => p.n).map(p => `<i class="tb-${p.key}" style="flex:${p.n}"></i>`).join('')}</div>` : ''}
    <p class="small tkbarw">${parts.map(p => `<span class="tw-${p.key}"><i aria-hidden="true"></i>${p.label} <b>${p.n}</b></span>`).join('')}</p>
    ${waitingHtml(t)}${vote}</div>`;
}
function rowHtml(t: Thread, withSong: boolean, buttons = false) {
  const st = state(t);
  const where = anchors(t, withSong).map(a => esc(a.label));
  const tally = t.decision?`${esc(decisionLabel(t))} · ${deadlineText(t)}${t.decision.muted?' · Gedempt':''}`:st ? `<span class="tkst st-${st}">${STATE_LABEL[st]}</span> ${turnout(t)}` : '';
  const poll = !t.decision && st && !t.recording ? pollHtml(t, buttons) : '';
  return `<li${poll ? ' class="tkpl"' : ''}><button class="tkrow${t.unread ? ' unread' : ''}" data-open="${t.id}">
    <span class="tki">${icon(t.decision?'users':kindIcon(t.kind, !!t.recording))}</span>
    <span class="tkm"><b>${t.decision?(t.decision.change?`${uiText('uiOverleg.voorstel')} `:`${uiText('uiOverleg.bezetting')} `):t.kind !== 'topic' ? `<span class="small">${t.kind === 'add' ? uiText('songs.stSuggestie') : 'Eruit'}:</span> ` : ''}${esc(t.title)}</b>${t.version_name ? ` <span class="vertag${t.version_gone ? ' gone' : ''}" title="${uiAttribute('uiOverleg.overDeVersie')} ${esc(t.version_name)}">${icon(t.version_gone ? 'warn' : 'branch')}${esc(t.version_gone ? uiText('verGone.option', { name: t.version_name }) : t.version_name)}</span>` : ''}
      ${tally || where.length ? `<span class="small">${[tally, ...where].filter(Boolean).join(' · ')}</span>` : ''}
      ${t.last_body || t.last_attach ? `<span class="small tklast">${esc(t.last_by || '?')}: ${esc(t.last_body || lastAttachText(t.last_attach))}</span>` : ''}</span>
    <span class="small tkago">${esc(ago(Date.now() - t.last_at))}${t.messages ? ` · ${t.messages}` : ''}</span>
    ${t.unread ? `<i class="udot" title="${t.unread} ${uiAttribute('plays.new')}"></i>` : ''}
  </button>${poll}</li>`;
}

function newButtons(song: SongDoc | null) {
  const b = [`<button class="sm pri" data-new="topic">${icon('plus')} ${uiText('talk.newTopic')}</button>`];
  // Kiezen still owns adding (or bringing back) a song.
  const nietMeer = song?.status === 'nietmeer';
  if (may('beheer') && (!song || nietMeer)) b.push(`<button class="sm" data-new="add" data-tip="${song ? uiText('uiOverleg.weerOpSuggestieDeBand') : uiText('uiOverleg.eenNummerVoorstellenDeBand')}">${icon('bulb')} ${song ? uiText('uiOverleg.opnieuwVoorstellen') : uiText('uiOverleg.liedjeVoorstellen')}</button>`);
  if(may('beheer')&&!nietMeer)b.push(`<button class="sm" data-new="part">${icon('users')} ${uiText('uiOverleg.bezettingVoorstellen')}</button>`);
  if(canPropose()&&!nietMeer)b.push(`<button class="sm" data-new="change">${icon('calendar')} ${uiText('setlist.proposal')}</button>`);
  return `<div class="row tknewrow">${b.join('')}</div>`;
}

/** Extra controls on a message in a song thread: put it in the song as a note. */
function promoHtml(c: Msg) {
  const p = pane;
  if (p?.kind !== 'thread' || !p.thread.song || !p.song || c.deleted) return '';
  const t = p.thread, secs = sectionNames(p.song.body);
  return c.promoted ? `<span class="small rin">${icon('check')} ${uiText('uiAgenda.inHetLiedje')}</span>` : promoting === c.id
    ? `<span class="row rprom"><select aria-label="${uiAttribute('align.section')}">${secs.map(s => `<option${s === (c.section || t.section) ? ' selected' : ''}>${esc(s)}</option>`).join('') || `<option value="">${uiText('uiAgenda.geenSecties')}</option>`}</select><button class="sm pri" data-a="doprom">${uiText('uiAgenda.invoegen')}</button><button class="sm" data-a="noprom">${uiText('firstsub.cancel')}</button></span>`
    : `<button class="sm" data-a="promote" data-tip="${uiText('copy.addNote')}">${uiText('uiAgenda.alsNotitieInHetLiedje')}</button>`;
}
async function promoAction(a: string, c: Msg | undefined, btn: HTMLElement) {
  const p = pane;
  if (!c || p?.kind !== 'thread') return false;
  if (a === 'promote') { promoting = c.id; view?.redraw(); return true }
  if (a === 'noprom') { promoting = 0; view?.redraw(); return true }
  if (a !== 'doprom') return false;
  const sec = btn.closest('.rprom')?.querySelector('select')?.value ?? '';
  btn.setAttribute('disabled', '');
  if (p.song && await promote(c as unknown as Note, sec, p.thread.version)) {
    p.song = await songDoc(p.thread.song!, p.thread.version);
    if (p === pane) await view?.reload();
  }
  promoting = 0; view?.redraw();
  return true;
}

function deadlineText(t:Thread) {
  return esc(new Date(t.closed_at||t.decision!.deadline).toLocaleString(locale(),{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}));
}
/** A vote given for someone through the group link (G22): (door Pim) or (via de groepslink). */
const voteMark = (v: Vote) => v.by ? ` <span class="small tkby">(${esc(v.by > 0 && v.by_name ? tr('delen.voteBy', { name: v.by_name }) : tr('delen.voteVia'))})</span>` : '';
/** A vote via de groepslink may have come from outside the band (a forwarded
 *  link, no minimum): the member or any other voter takes it back with one tap
 *  until the proposal closes (S89, band leader 23 Dec). */
const voteUndo = (v: Vote, open: boolean) => open && (v.by ?? 0) < 0
  ? ` <button type="button" class="sm tkundo" data-undo-vote="${v.member}" aria-label="${esc(tr('delen.voteUndoAria', { name: v.name }))}">${icon('undo')}${tr('delen.voteUndo')}</button>` : '';
function proposalHtml(t: Thread) {
  const st = state(t)!, g = byChoice(t.votes), mine = t.votes?.find(v => v.member === app.me?.id)?.choice, closed = !!t.closed_at;
  const songLink = t.song ? `<a href="/liedjes/${t.song}">${esc(t.song_title || 'liedje')}</a>` : '';
  const what = t.kind === 'add'
    ? `<b>${esc(t.title)}</b>${t.artist ? ` · ${esc(t.artist)}` : ''}${t.song ? ` · ${songLink} <span class="small">(${esc(statusName(t.song_status ?? ''))})</span>` : ''}
      ${t.link ? `<div class="row">${t.song && !closed ? `<a class="btn sm pri" href="/liedjes/${t.song}?luister=1">${icon('listen')} ${uiText('firstchannel.listen')}</a>` : `<a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">${icon('listen')} ${uiText('uiOverleg.luisteren')}</a>`}</div>` : ''}`
    : `${uiText('uiOverleg.uitHetRepertoire')} ${t.song ? `${songLink}${t.song_archived ? ` <span class="small">${uiText('uiOverleg.staatOpNietMeer')}</span>` : ''}` : `<i>${uiText('uiOverleg.ditLiedjeBestaatNietMeer')}</i>`}`;
  const waiting = !closed && !t.recording && (t.kind !== 'drop' || t.song && !t.song_archived)
    && (t.members ?? 0) > (t.votes?.length ?? 0) + (mine ? 0 : 1);
  const act = applyLabel(t);
  return `<div class="tkp st-${st}">
    <div>${what}</div>
    <div class="tkvotes" role="group" aria-label="${uiAttribute('uiOverleg.stemmen')}">${CHOICES.map(([c, l]) => `<div class="tkvote"><button data-vote="${c}" class="${mine === c ? 'on' : ''}" aria-pressed="${mine === c}" ${closed || !may('stemmen') ? 'disabled' : ''}>${l} <span class="cnt">${g[c].length}</span></button>
      <span class="tkwho">${g[c].map(v => `<span class="tkav">${avatar({ id: v.member, name: v.name }, 20)}${esc(v.name)}${voteMark(v)}${voteUndo(v, !closed && may('stemmen'))}</span>`).join('')}</span></div>`).join('')}</div>
    <p class="small"><b class="tkst st-${st}">${STATE_LABEL[st]}</b> · ${turnout(t)}${!closed && !mine && may('stemmen') ? ` · <b>${uiText('uiOverleg.jijHebtNogNietGestemd')}</b>` : ''}${!may('stemmen') ? ` · <span data-novote>${uiText('coach.noVote')}</span>` : ''}${closed ? '' : ` · ${tr('prik.silence')}`}</p>
    ${waitingHtml(t)}
    ${closed ? `<p class="small">${t.outcome === 'applied' ? `${icon('check')} ${uiText('uiOverleg.uitgevoerdDoor')} ${esc(t.closer || '?')}${t.kind === 'add' && t.song ? ` · <a href="/liedjes/${t.song}">${uiText('uiOverleg.naarHetLiedje')}</a>` : ''}` : `${uiText('uiOverleg.afgeslotenDoor')} ${esc(t.closer || '?')}`}</p>`
      : `<div class="row">${act ? `<button class="pri sm" data-a="apply">${icon('check')} ${act}</button>` : ''}${waiting ? reminderButton(t.id, true) : ''}${may('beheer') && !t.recording ? shareButton('data-a="stemdelen"') : ''}<button class="sm" data-a="pclose" data-tip="${uiAttribute('uiOverleg.sluitHetVoorstelZonderEr')}">${uiText('uiOverleg.afsluiten')}</button></div>
      <p class="small">${uiText('uiOverleg.deStemmingDoetNietsVanzelf')}</p>`}
  </div>`;
}

/** The song chip names the version the topic is about (W70), and keeps a deleted one's name (W69). */
function anchorVersion(a: Anchor) {
  if (!a.version) return '';
  const text = a.gone ? uiText('verGone.option', { name: a.version }) : a.version;
  return ` <span class="vertag${a.gone ? ' gone' : ''}" title="${uiAttribute('uiOverleg.overDeVersie')} ${esc(a.version)}">${icon(a.gone ? 'warn' : 'branch')}${esc(text)}</span>`;
}
function threadHtml(p: Extract<Pane, { kind: 'thread' }>) {
  const t = p.thread, me = app.me?.id, mineOnly = !t.decision && t.created_by === me && (view?.messages() ?? []).every(m => m.author === me);
  const an = anchors(t);
  return `<div class="tk tkthread">
    ${p.back ? `<button class="sm tkback" data-a="back">${icon('back')} ${esc(p.song?.title || uiText('venue.back'))}</button>` : ''}
    <div class="small tkkind">${t.decision?icon('users')+(t.decision.change?` ${uiText(t.decision.guest&&t.created_by===app.me?.id?'guestProposal.kind':'uiOverleg.voorstelAlleenLeden')}`:` ${uiText('uiOverleg.bezettingAlleenLeden')}`):icon(kindIcon(t.kind))+' '+KIND_LABEL[t.kind]}</div>
    ${t.decision?`<h3 class="tkh">${esc(t.title)}</h3>`:renaming ? `<form class="tkren row"><input name="title" maxlength="120" required value="${esc(t.title)}" aria-label="${uiAttribute('daypanel.topic')}"><button class="sm pri">${uiText('firstday.save')}</button><button type="button" class="sm" data-a="noren">${uiText('firstsub.cancel')}</button></form>`
      : `<h3 class="tkh">${esc(t.title)} <button class="sm" data-a="rename" aria-label="${uiAttribute('uiOverleg.onderwerpWijzigen')}" data-tip="${uiAttribute('uiOverleg.onderwerpWijzigenMagIedereen')}">${icon('pencil')}</button></h3>`}
    ${an.length ? `<div class="chips">${an.map(a => { const inner = esc(a.label) + anchorVersion(a); return a.href ? `<a class="rsec" href="${esc(a.href)}">${inner}</a>` : `<span class="rsec">${inner}</span>` }).join('')}</div>` : ''}
    <p class="small">${uiText('uiOverleg.gestartDoor')} ${esc(t.creator || '?')}, ${esc(ago(Date.now() - t.created_at))}</p>
    ${t.decision?decisionHtml(t,waitingHtml(t)+(t.waiting?.some(v=>v.member!==me)?reminderButton(t.id,true):'')):t.kind !== 'topic' ? proposalHtml(t) :
      canPropose()&&(t.scope==='band'||t.scope==='internal')&&!t.recording&&!t.song_archived?`<button class="sm" data-new="change">${icon('calendar')} ${uiText('setlist.proposal')}</button>`:''}
    <div class="tkconv"></div>
    ${mineOnly ? `<div class="row"><span class="sp"></span><button class="sm" data-a="tdel">${uiText('uiOverleg.onderwerpVerwijderen')}</button></div>` : ''}
  </div>`;
}

const dayLabel = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
/** Waarover? (E70): starting a topic offers the thing first, so the talk hangs
 *  on it: the next dates, sets, the songs being learned (others in a list) and
 *  the newest takes (their comments live on the take). The whole band comes
 *  last, quiet and optional. Rows come from what the band has; none: only that. */
function aboutHtml(pk: NonNullable<typeof picks>, back: string) {
  const today = isoLocal(new Date());
  const dates = pk.events.filter(e => e.day >= today).sort((a, b) => a.day.localeCompare(b.day)).slice(0, 3)
    .map(e => ({ v: 'e' + e.id, l: (e.kind === 'optreden' ? uiText('firstsub.gig') : uiText('uiBand.repetitie')) + ' ' + dayLabel(e.day), i: 'calendar' }));
  const sets = pk.setlists.slice(0, 3).map(l => ({ v: 'l' + l.id, l: l.name || uiText('agenda.setlist'), i: 'list' }));
  const live = pk.songs.filter(x => !x.archived_at);
  const learning = [...live.filter(x => x.status === 'instuderen'), ...live.filter(x => x.status !== 'instuderen')];
  const songs = learning.slice(0, 4).map(x => ({ v: 's' + x.id, l: x.title || uiText('firstday.untitled'), i: 'note' }));
  const rest = learning.slice(4);
  const title = (id: number) => pk.songs.find(x => x.id === id)?.title;
  const takes = pk.takes.slice(0, 3).map(r => ({ v: 'r' + r.id, l: takeLine(r.chapters?.[0] ? takeName(r.chapters[0], title, r.name || uiText('firstcard.recording')) : { title: r.song_title || r.name || uiText('firstcard.recording'), subtitle: '' }), i: 'listen', h: uiText('talk.aboutTakeHint') }));
  const btn = (x: { v: string; l: string; i: string; h?: string }) => `<button type="button" class="tkab" data-about="${esc(x.v)}" data-label="${esc(x.l)}">${icon(x.i)}<span class="grow"><b>${esc(x.l)}</b>${x.h ? `<small>${esc(x.h)}</small>` : ''}</span>${icon('right')}</button>`;
  const group = (name: string, xs: { v: string; l: string; i: string; h?: string }[], extra = '') => xs.length ? `<div class="tkabg" role="group" aria-label="${esc(name)}"><h4>${esc(name)}</h4>${xs.map(btn).join('')}${extra}</div>` : '';
  const other = rest.length ? `<label class="tkabother"><span class="sr">${uiText('talk.aboutOtherSong')}</span><select data-about-song><option value="">${uiText('talk.aboutOtherSong')}</option>${rest.map(x => `<option value="s${x.id}">${esc(x.title || uiText('firstday.untitled'))}</option>`).join('')}</select></label>` : '';
  const any = dates.length + sets.length + songs.length + takes.length;
  return `<div class="tkform tkabout">${back}<h3>${uiText('talk.aboutWhat')}</h3>
    <p class="small">${any ? uiText('talk.aboutLead') : uiText('talk.aboutNone')}</p>
    ${group(uiText('talk.aboutDates'), dates)}${group(uiText('talk.aboutSongs'), songs, other)}${group(uiText('talk.aboutSets'), sets)}${group(uiText('talk.aboutTakes'), takes)}
    <button type="button" class="tkab tkabband" data-about="" data-label="${esc(uiText('uiOverleg.deHeleBand'))}">${icon('people')}<span class="grow"><b>${uiText('talk.aboutBand')}</b><small>${uiText('talk.aboutOptional')}</small></span>${icon('right')}</button>
    <div class="row"><button type="button" data-a="cancel">${uiText('firstsub.cancel')}</button></div></div>`;
}

function newHtml(p: Extract<Pane, { kind: 'new' }>) {
  const song = p.song, pk = picks ?? { songs: [], setlists: [], events: [], takes: [] };
  const back = p.back ? `<button type="button" class="sm tkback" data-a="back">${icon('back')} ${esc(song?.title || uiText('venue.back'))}</button>` : '';
  const actions = `<div class="row"><button class="pri">${p.type === 'topic' ? uiText('copy.start') : uiText('uiLiedjes.voorstelDoen')}</button><button type="button" data-a="cancel">${uiText('firstsub.cancel')}</button></div>`;
  const opts = (xs: { v: string; l: string }[], label: string) => xs.length ? `<optgroup label="${label}">${xs.map(x => `<option value="${x.v}">${esc(x.l)}</option>`).join('')}</optgroup>` : '';
  if(p.type==='part')return `<form class="tkform tknew" data-type="part"><h3>${uiText('uiOverleg.bezettingVoorstellen')}</h3>
    <label>${uiText('uiOverleg.liedje')}<select name="song" required><option value="">${uiText('uiOverleg.kiesEenLiedje')}</option>${pk.songs.map(s=>`<option value="${s.id}">${esc([s.title||uiText('firstday.untitled'),s.artist].filter(Boolean).join(' · '))}</option>`).join('')}</select></label>
    <div class="row"><button class="pri">${uiText('uiOverleg.naarBezetting')}</button><button type="button" data-a="cancel">${uiText('firstsub.cancel')}</button></div></form>`;
  if (p.type === 'topic' && !song && !p.target) return aboutHtml(pk, back);
  if (p.type === 'topic') {
    const over = p.target
      ? `<p class="small tkover">${uiText('uiOverleg.over')} <b>${esc(p.target.label)}</b>${p.chosen ? ` <button type="button" class="sm" data-a="rechoose">${uiText('talk.aboutChange')}</button>` : ''}</p><input type="hidden" name="anchor" value="${esc(p.target.value)}">`
      : song
      ? `<label>${uiText('uiOverleg.over')} <select name="section"><option value="">${uiText('uiOverleg.heleLiedje')}</option>${sectionNames(song.body).map(s => `<option>${esc(s)}</option>`).join('')}</select></label>`
      : `<label>${uiText('uiOverleg.over')} <select name="anchor"><option value="">${uiText('uiOverleg.deHeleBand')}</option>${opts(pk.songs.map(s => ({ v: 's' + s.id, l: s.title || uiText('firstday.untitled') })), uiText('uiOverleg.liedje'))}${opts(pk.setlists.map(s => ({ v: 'l' + s.id, l: s.name })), uiText('agenda.setlist'))}${opts(pk.events.map(e => ({ v: 'e' + e.id, l: (e.kind === 'optreden' ? `${uiText('firstsub.gig')} ` : `${uiText('uiBand.repetitie')} `) + dayLabel(e.day) })), uiText('firstday.event'))}</select></label>`;
    return `<form class="tkform tknew" data-type="topic">${back}<h3>${uiText('talk.newTopic')}${song ? ` ${uiText('uiOverleg.over2')} ${esc(song.title)}` : ''}</h3>
      <label>${uiText('daypanel.topic')} <input name="title" maxlength="120" required placeholder="${uiAttribute('uiOverleg.bvIntroTempoWieZingt')}"></label>
      ${over}
      <textarea name="text" rows="3" maxlength="2000" placeholder="${uiAttribute('uiOverleg.eersteBerichtMagLeeg')}" aria-label="${uiAttribute('firstsub.first')}"></textarea>${actions}</form>`;
  }
  return '';
}

function songHtml(p: Extract<Pane, { kind: 'song' }>) {
  const s = p.song;
  return `<div class="tk">
    ${s.status === 'nietmeer' ? `<p class="tkarchnote">${icon('archive')} ${uiText('uiOverleg.ditLiedjeStaatOp')} <b>${uiText('songs.stNietmeer')}</b>${uiText('uiOverleg.deBandSpeeltHetNiet')} <button class="sm" data-restore="${s.id}">${uiText('talk.restore')}</button></p>` : ''}
    ${newButtons(s)}
    <ul class="tkl">${p.threads.map(t => rowHtml(t, false, true)).join('') || `<li class="small">${uiText('uiOverleg.nogGeenOnderwerpenOverDit')}</li>`}</ul>
  </div>`;
}

// ---------- the inspector ----------
function draw(force = false) {
  const b = document.getElementById('inspB');
  if (!pane || !b || (!force && !b.querySelector('.tk,.tkform'))) return;
  if (!force && typing(b)) { pending = true; return }
  pending = false;
  // The conversation keeps its own state (composer, scroll): move it, never rebuild it.
  const keep = pane.kind === 'thread' && view?.el.isConnected && view.conv()?.id === pane.thread.id ? view.el : null;
  b.innerHTML = pane.kind === 'song' ? songHtml(pane) : pane.kind === 'thread' ? threadHtml(pane) : newHtml(pane);
  if(pane.kind==='thread'&&pane.thread.decision)showArrangement(b,pane.thread);
  const slot = b.querySelector<HTMLElement>('.tkconv');
  if (!slot || pane.kind !== 'thread') { view?.destroy(); view = null; return }
  if (keep) { slot.replaceWith(keep); return }
  const id = pane.thread.id;
  view = mountConv(slot, id, { seen: () => {
    const bt = bandThreads.find(x => x.id === id);
    if (bt) bt.unread = 0;
    refreshCounts(); drawBand();
  }, extra: promoHtml, action: promoAction, changed: () => { reloadBand(); refreshCounts() }, placeholder: uiText('uiOverleg.schrijfEenAntwoord') });
  slot.dataset.id = String(id);
}

// A discussion belongs to the root song, but sections and note edits
// belong to the arrangement we opened. Keep that identity while composing.
async function songDoc(id: number, version?: number) {
  const d = await api<SongDoc>('GET', `/api/songs/${version || id}`);
  if (!d.ok || (version ? d.j.version_of !== id : d.j.version_of)) return null;
  return { ...d.j, id, version: version || d.j.band_version };
}
async function loadSongPane(id: number) {
  const version = id === songId ? songVersion : undefined;
  const [root, chart, ts] = await Promise.all([
    songDoc(id), version && songDoc(id, version), api<Thread[]>('GET', `/api/threads?song=${id}`),
  ]);
  if (!root || chart === null || !ts.ok) return false;
  // Title, artist and repertoire status remain the root's.
  const song = chart ? { ...root, body: chart.body, rev: chart.rev, version } : root;
  pane = { kind: 'song', song, threads: ts.j };
  return true;
}
async function loadThreadPane(id: number, back: number | null) {
  const r = await api<{ thread: Thread }>('GET', `/api/threads/${id}`);
  if (!r.ok) return r.status;
  const sid = r.j.thread.song;
  const song = sid ? await songDoc(sid, r.j.thread.version) : null;
  pane = { kind: 'thread', thread: r.j.thread, song, back };
  return 200;
}
async function loadPicks() {
  if (picks) return;
  const from = new Date(Date.now() - 30 * 864e5), to = new Date(Date.now() + 120 * 864e5);
  const [s, l, p, r] = await Promise.all([api<SongInfo[]>('GET', '/api/songs'), api<SetInfo[]>('GET', '/api/setlists'),
    api<{ events: Ev[] }>('GET', `/api/planner?from=${isoLocal(from)}&to=${isoLocal(to)}`), api<any[]>('GET', '/api/recordings', undefined, true)]);
  // Takes the band can see and talk about (as Delen in a conversation, convpop.ts): shared, finished, a take.
  const takes = (r.ok ? r.j : []).filter(x => x.take && x.visibility === 'band' && x.state !== 'uploading' && !x.release_master)
    .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0) || String(b.day ?? '').localeCompare(String(a.day ?? ''))) as TakeInfo[];
  picks = { songs: s.ok ? s.j : [], setlists: l.ok ? l.j : [], events: p.ok ? (p.j.events ?? []).filter(e => e.kind === 'repetitie' || e.kind === 'optreden') : [], takes };
}

function openInspector() {
  overlegCss();
  const b = inspector(uiText('rail.overleg'), () => { pane = null; promoting = 0; renaming = false; view?.destroy(); view = null });
  b.innerHTML = `<div class="tk"><p class="small">${uiText('firstguide.loading')}</p></div>`;
  b.oninput = null;
  b.onchange = e => { // Waarover?: Ander liedje… from the list
    const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-about-song]');
    if (sel?.value) chooseAbout(sel.value, sel.selectedOptions[0]?.textContent ?? '');
  };
  b.onclick = onClick;
  b.onsubmit = onSubmit;
  b.onfocusout = () => setTimeout(() => { if (pending && pane && !typing(b)) draw() }, 100);
  return b;
}
const inspectorMine = () => !!pane && !!document.querySelector('#inspB .tk,#inspB .tkform');

/** The song's Overleg: its threads and proposals. */
export async function openTalk(id: number) {
  const b = openInspector();
  if (await loadSongPane(id)) draw(true);
  else b.innerHTML = `<p class="small">${uiText('firstday.load')}</p>`;
}
/** One thread in the inspector; back: the song whose list to return to. */
export async function openThread(id: number, back: number | null = null) {
  const b = inspectorMine() ? $('inspB') : openInspector();
  promoting = 0; renaming = false;
  const st = await loadThreadPane(id, back);
  if (st === 200) { draw(true); refreshCounts(); drawBand() }
  else b.innerHTML = `<p class="small">${st === 404 ? uiText('uiOverleg.ditOnderwerpBestaatNietMeer') : uiText('firstday.load')}</p>`;
}
/** Read and start topics without losing the originating set or date. */
export async function discuss(kind: 'event' | 'setlist', id: number, label: string) {
  const box = openInspector(), loading = box.firstElementChild!;
  const result = await api<Thread[]>('GET', `/api/convs?kind=topic&${kind}=${id}`);
  if (!loading.isConnected) return;
  if (!result.ok) { box.textContent = tr('talk.topicsFailed'); return }
  box.innerHTML = `<section class="tk"><h3>${esc(label)}</h3>
    <p class="small">${uiText('uiOverleg.overlegMetDeBand')}</p>
    <ul class="tkl">${result.j.map(t => rowHtml(t, false)).join('')}</ul>
    <button class="pri" data-topic>${icon('plus')} ${uiText('talk.newTopic')}</button>
    ${kind==='setlist'&&canPropose()?`<button data-new="change">${icon('calendar')} ${uiText('setlist.proposal')}</button>`:''}</section>`;
  box.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.new==='change') void proposeChange({setlist:id});
    if (b.dataset.open) void openThread(+b.dataset.open);
    if (b.hasAttribute('data-topic')) void openNew('topic', null, null, {value:(kind === 'event' ? 'e' : 'l') + id, label});
  };
}
/** The evening's thread, inline on its afspraak page (K47): the same rows as
 *  discuss(); a row opens in the inspector, Nieuw onderwerp is tied to the date. */
export async function eventTopics(el: HTMLElement, id: number, label: string) {
  overlegCss();
  const r = await api<Thread[]>('GET', `/api/convs?kind=topic&event=${id}`, undefined, true);
  if (!el.isConnected) return;
  el.innerHTML = `<h3>${icon('chat')} ${uiText('rail.overleg')}</h3>
    ${!r.ok ? `<p class="small">${tr('talk.topicsFailed')}</p>` : r.j.length ? `<ul class="tkl">${r.j.map(t => rowHtml(t, false)).join('')}</ul>` : `<p class="small">${uiText('uiOverleg.nogNietsBesprokenOverDeze')}</p>`}
    <button class="sm" data-topic>${icon('plus')} ${uiText('talk.newTopic')}</button>`;
  el.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.open) void openThread(+b.dataset.open);
    if (b.hasAttribute('data-topic')) void openNew('topic', null, null, { value: 'e' + id, label });
  };
}
async function openNew(type: Kind|'part', song: SongDoc | null, back: number | null, target?: {value:string; label:string}) {
  if(type==='part' && song){
    return songRoles({song:song.id,version:song.version},undefined,true);
  }
  if (!inspectorMine()) openInspector();
  if (!target) await loadPicks();
  pane = { kind: 'new', type, song, back, target };
  draw(true);
  document.querySelector<HTMLElement>('#inspB .tknew select[name=song]:not([required]),#inspB .tknew [name=title],#inspB .tknew select,#inspB .tkab')?.focus();
}
/** Start a topic at the thing (E70): Waarover? first, from anywhere (the Inbox's +, a band channel's line). */
export const startTopic = () => openNew('topic', null, null);

/** Waarover?: a take opens on its own page (its comments live there); anything else hangs the new topic on it. */
function chooseAbout(value: string, label: string) {
  const p = pane;
  if (p?.kind !== 'new') return;
  if (value[0] === 'r') { closeInspector(); nav(`/opnames/${+value.slice(1)}`); return }
  p.target = { value, label }; p.chosen = true;
  draw(true);
  document.querySelector<HTMLElement>('#inspB .tknew [name=title]')?.focus();
}

async function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement, p = pane;
  if (!p) return;
  const ab = t.closest<HTMLElement>('[data-about]');
  if (ab && p.kind === 'new') { chooseAbout(ab.dataset.about!, ab.dataset.label ?? ''); return }
  if (t.closest('[data-a=rechoose]') && p.kind === 'new') { p.target = undefined; p.chosen = false; draw(true); document.querySelector<HTMLElement>('#inspB .tkab')?.focus(); return }
  const open = t.closest<HTMLElement>('[data-open]');
  if (open) { openThread(+open.dataset.open!, p.kind === 'song' ? p.song.id : null); return }
  const nw = t.closest<HTMLElement>('[data-new]');
  if (nw?.dataset.new==='change') return proposeChange(p.kind==='song'?{song:p.song.id}:p.kind==='thread'?p.thread:{});
  if (nw && p.kind === 'song' && nw.dataset.new === 'add') { void proposeSong({ song: p.song.id, title: p.song.title, artist: p.song.artist }); return }
  if (nw && p.kind === 'song') { openNew(nw.dataset.new as Kind, p.song, p.song.id); return }
  const rs = t.closest<HTMLElement>('[data-restore]');
  if (rs) { await restore(+rs.dataset.restore!); if (p.kind === 'song' && await loadSongPane(p.song.id)) draw(true); return }
  const control=t.closest<HTMLButtonElement>('[data-decision]');
  if(control && p.kind==='thread' && p.thread.decision){
    const action=control.dataset.decision!;
    const th=p.thread;
    if(action==='home')return songRoles(th.decision!.target);
    const review=Number(control.closest<HTMLElement>('[data-review]')?.dataset.review);
    const identity=owner();
    if(action==='revisit'&&th.decision!.state==='stale'&&!th.decision!.before)
      return songRoles(th.decision!.target,undefined,true,{revisit:th.decision!.after});
    if(action==='assign')return songRoles(th.decision!.target,undefined,false,{key:th.decision!.after.key,volunteers:th.decision!.volunteers??[]});
    if(action==='apply'||action==='reject'){
      if(review!==th.decision!.review){draw(true);return}
      if(!await confirmResolution(th,action==='apply')||owner()!==identity)return;
    }
    const send=async()=>{
      if(pane?.kind!=='thread'||pane.thread.id!==th.id||control.disabled)return;
      control.disabled=true;
      const res=await api<Thread & {error?:string}>('POST',`/api/threads/${th.id}/decision`,{action,review});
      control.disabled=false;
      if(pane?.kind!=='thread'||pane.thread.id!==th.id)return;
      if(res.ok){
        pane.thread=res.j;draw(true);reloadBand();refreshCounts();
        if(res.j.decision?.state==='stale')toast(th.decision?.change?uiText('uiOverleg.nietToegepastBekijkDeHuidige'):uiText('uiOverleg.nietToegepastControleerDeHuidige'));
        return;
      }
      toast(res.j?.error==='stale'?(th.decision?.change?uiText('uiOverleg.intussenGewijzigdDeNieuwereVersie'):uiText('uiOverleg.deBezettingIsIntussenGewijzigd')):res.status===409?uiText('uiOverleg.hetVoorstelIsIntussenVeranderd'):uiText('uiLiedjes.ditLukteNietControleerJe'),5000);
      if(res.status===409)await openThread(th.id,p.back);
    };
    if(action==='undo'||action==='withdraw')arm(control,action==='undo'?uiText('uiBand.echtTerugdraaien'):uiText('uiBand.echtIntrekken'),send);
    else await send();
    return;
  }
  const v = t.closest<HTMLElement>('[data-vote]');
  if (v?.dataset.thread) {
    const th = p.kind === 'song' ? p.threads.find(x => x.id === +v.dataset.thread!) : undefined;
    if (th) { await castVote(th, v.dataset.vote as Choice); if (pane?.kind === 'song' && await loadSongPane(pane.song.id)) draw(true) }
    return;
  }
  if (v && p.kind === 'thread') { await castVote(p.thread, v.dataset.vote as Choice); return }
  const u = t.closest<HTMLElement>('[data-undo-vote]');
  if (u && p.kind === 'thread') { await undoLinkVote(p.thread, +u.dataset.undoVote!, u); return }
  const btn = t.closest<HTMLElement>('[data-a]');
  if (!btn) return;
  const a = btn.dataset.a;
  if (a === 'back' || a === 'cancel') {
    const back = p.kind === 'song' ? null : p.back;
    if (back) { if (await loadSongPane(back)) draw(true) } else closeInspector();
    return;
  }
  if (p.kind !== 'thread') return;
  const th = p.thread;
  switch (a) {
    case 'rename': renaming = true; draw(true); document.querySelector<HTMLInputElement>('#inspB .tkren input')?.focus(); break;
    case 'noren': renaming = false; draw(true); break;
    case 'apply': btn.setAttribute('disabled', ''); await apply(th); break;
    case 'remind': await sendReminder(btn, { conv: th.id }); break;
    case 'stemdelen': if (!await shareVote(th)) toast(uiText('delen.voteGone')); break;
    case 'pclose': arm(btn, uiText('uiOverleg.echtAfsluiten'), async () => {
      const r = await api<any>('POST', `/api/threads/${th.id}/close`);
      if (r.ok || r.status === 409) { p.thread = r.ok ? r.j : r.j.current; draw(true); reloadBand(); refreshCounts() } else toast(uiText('uiOverleg.afsluitenLukteNiet'));
    }); break;
    case 'tdel': arm(btn, uiText('setlist.really'), async () => {
      const r = await api('DELETE', `/api/threads/${th.id}`);
      if (!r.ok) { toast(r.status === 409 ? uiText('uiOverleg.erHebbenAnderenInGeschreven') : uiText('uiBand.verwijderenLukteNiet'), 5000, 'shake'); return }
      reloadBand(); refreshCounts();
      if (p.back) { if (await loadSongPane(p.back)) draw(true) } else closeInspector();
    }); break;
  }
}

async function onSubmit(e: SubmitEvent) {
  e.preventDefault();
  const f = e.target as HTMLFormElement, p = pane;
  if (!p) return;
  const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
  if (f.classList.contains('tknew') && p.kind === 'new') {
    if(p.type==='part')return songRoles({song:+val('song')},undefined,true);
    const body: Record<string, unknown> = { kind: p.type, title: val('title'), text: val('text') };
    if (p.type === 'topic') {
      if (p.song) {
        body.song = p.song.id; body.section = val('section');
        // On a song with versions: about the version on screen (DESIGN §4b).
        if (p.song.version) body.version = p.song.version;
      }
      const an = val('anchor'), id = +an.slice(1);
      if (an[0] === 's') body.song = id; else if (an[0] === 'l') body.setlist = id; else if (an[0] === 'e') body.event = id;
    }
    if (!body.title) { toast(uiText('uiOverleg.geefHetOnderwerpEenNaam')); return }
    const go = f.querySelector('button.pri');
    go?.setAttribute('disabled', '');
    const r = await api<Thread>('POST', '/api/threads', body);
    if (!r.ok) { go?.removeAttribute('disabled'); toast(uiText('uiAgenda.startenLukteNiet'), 5000, 'shake'); return }
    toast('Onderwerp gestart.', 4000, 'nod');
    reloadBand(); refreshCounts();
    await openThread(r.j.id, p.back);
    return;
  }
  if (p.kind !== 'thread') return;
  if (f.classList.contains('tkren')) {
    const r = await api<Thread>('PUT', `/api/threads/${p.thread.id}`, { title: val('title') });
    if (!r.ok) { toast(uiText('uiBand.wijzigenLukteNiet')); return }
    p.thread = r.j; renaming = false; draw(true); reloadBand();
    return;
  }
}

// ---------- votes, and acting on them ----------
async function castVote(t: Thread, choice: Choice) {
  const r = await api<any>('POST', `/api/threads/${t.id}/vote`, { choice });
  if (!r.ok && (r.status !== 409 || !r.j?.current)) { toast(t.decision?uiText('uiOverleg.jeReactieIsNietVerstuurd'):uiText('firstday.voteFail'), 5000, 'shake'); return }
  const nt: Thread = r.ok ? r.j : r.j.current;
  if (pane?.kind === 'thread' && pane.thread.id === t.id) pane.thread = nt;
  const i = bandThreads.findIndex(x => x.id === nt.id);
  if (i >= 0) { bandThreads[i] = { ...nt, unread: bandThreads[i].unread }; drawBand() } // the list follows at once
  if (!r.ok) toast(uiText('uiOverleg.ditVoorstelIsAlAfgesloten'));
  else if(nt.decision?.state==='applied')toast(nt.decision.change?uiText('uiOverleg.iedereenAkkoordVoorstelToegepast'):uiText('uiOverleg.iedereenAkkoordBezettingBijgewerkt'),3500,'nod');
  else if (state(nt) === 'accepted' && state(t) !== 'accepted') toast(uiText('uiOverleg.aangenomenIemandKanHetNu'), 6000, 'nod');
  else if (!(pane?.kind === 'thread' && pane.thread.id === t.id)) toast(uiText('socialMsg.voted', {choice: CHOICES.find(c => c[0] === choice)?.[1] ?? choice}), 2500, 'nod');
  if(pane?.kind==='thread' && pane.thread.id===t.id){
    draw(true);
    if(t.decision&&r.ok&&choice==='nee')document.querySelector<HTMLTextAreaElement>('#inspB .cvf textarea')?.focus();
  }
  reloadBand(); refreshCounts();
}

async function undoLinkVote(t: Thread, member: number, btn: HTMLElement) {
  const name = t.votes?.find(v => v.member === member)?.name ?? '';
  btn.setAttribute('disabled', '');
  const r = await api<any>('DELETE', `/api/threads/${t.id}/vote/${member}`);
  if (!r.ok && (r.status !== 409 || !r.j?.current)) { btn.removeAttribute('disabled'); toast(uiText('firstday.voteFail'), 5000, 'shake'); return }
  const nt: Thread = r.ok ? r.j : r.j.current;
  if (pane?.kind === 'thread' && pane.thread.id === t.id) pane.thread = nt;
  const i = bandThreads.findIndex(x => x.id === nt.id);
  if (i >= 0) { bandThreads[i] = { ...nt, unread: bandThreads[i].unread }; drawBand() }
  toast(r.ok ? tr('delen.voteUndone', { name }) : uiText('uiOverleg.ditVoorstelIsAlAfgesloten'), 3500, r.ok ? 'nod' : undefined);
  if (pane?.kind === 'thread' && pane.thread.id === t.id) draw(true);
  reloadBand(); refreshCounts();
}

async function apply(t: Thread) {
  const r = await api<any>('POST', `/api/threads/${t.id}/apply`);
  const nt: Thread | undefined = r.ok ? r.j : r.j?.current;
  if (nt && pane?.kind === 'thread' && pane.thread.id === t.id) pane.thread = nt;
  if (!r.ok) { toast(r.status === 409 ? (nt?.closed_at ? uiText('uiOverleg.iemandAndersHeeftHetNet') : uiText('uiOverleg.deStemmingDraagtHetNog')) : uiText('uiOverleg.uitvoerenLukteNiet'), 6000, 'shake'); draw(true); return }
  if (t.song) await syncStatusLine(t.song, t.kind === 'drop' ? 'nietmeer' : 'uitzoeken');
  toast(t.kind === 'drop' ? `${t.song_title || uiText('uiOverleg.hetLiedje')} ${uiText('uiOverleg.staatNuOpNietMeer')}` : `${nt!.song_title || t.title} ${uiText('uiOverleg.staatNuInUitzoeken')}`, 6000, 'nod');
  if (pane?.kind === 'thread' && nt?.song && !pane.song) pane.song = await songDoc(nt.song, nt.version);
  picks = null;
  draw(true); reloadBand(); refreshCounts();
}
/** Keep a "Status:" line in the song text in step, as a normal revision on its base. */
export async function syncStatusLine(id: number, st: string) {
  for (let i = 0; i < 2; i++) {
    const d = await api<SongDoc>('GET', `/api/songs/${id}`);
    if (!d.ok) return;
    const m = /^(\s*(?:status|stand)\s*:\s*)(.*)$/im.exec(d.j.body);
    if (!m || statusFromText(m[2]) === st) return;
    const at = m.index + m[1].length;
    const body = d.j.body.slice(0, at) + statusLabel(st) + d.j.body.slice(at + m[2].length);
    const s = await api('PUT', `/api/songs/${id}`, { body, base: d.j.rev });
    if (s.status !== 409) return;
  }
}
async function restore(id: number) {
  const r = await api<SongInfo>('PUT', `/api/songs/${id}/archived`, { archived: false });
  if (!r.ok) { toast(uiText('uiOpnames.terughalenLukteNiet'), 5000, 'shake'); return }
  toast(uiText('uiReview.restored', {name: r.j.title || uiText('uiOverleg.hetLiedje'), status: statusName(r.j.status)}), 5000, 'nod');
  picks = null;
  reloadBand();
}

// ---------- the Band page: every thread, newest activity first ----------
/** band.ts hook: the Overleg section of the Band page. */
export async function bandTalk(el: HTMLElement, filter?: Filter) {
  if (filter !== undefined) bandFilter = filter;
  overlegCss();
  bandEl = el;
  if (!el.onclick) {
    el.onclick = e => {
      const t = e.target as HTMLElement;
      // A vote straight from the list (a lid, an open proposal).
      const v = t.closest<HTMLElement>('[data-vote][data-thread]');
      if (v) { const th = bandThreads.find(x => x.id === +v.dataset.thread!); if (th) void castVote(th, v.dataset.vote as Choice); return }
      const open = t.closest<HTMLElement>('[data-open]');
      // A take's comments live with the take: open it there (its timed comments next to the waveform).
      const rt = open && bandThreads.find(x => x.id === +open.dataset.open!);
      if (rt?.recording) { nav(`/opnames/${rt.recording}`); return }
      if (open) { openThread(+open.dataset.open!); return }
      const nw = t.closest<HTMLElement>('[data-new]');
      if (nw?.dataset.new === 'change') { void proposeChange(); return }
      if (nw?.dataset.new === 'add') { void proposeSong(); return }
      if (nw) { openNew(nw.dataset.new as Kind, null, null); return }
      const f = t.closest<HTMLElement>('[data-filter]');
      if (f) { bandFilter = f.dataset.filter as Filter; drawBand(); return }
    };
  }
  await reloadBand();
}
async function reloadBand() {
  const el = bandEl;
  if (!el?.isConnected) return;
  const [r, a] = await Promise.all([api<Thread[]>('GET', '/api/threads', undefined, true), api<SongInfo[]>('GET', '/api/songs?archived=1', undefined, true)]);
  if (!r.ok || bandEl !== el) return;
  bandThreads = r.j; retired = a.ok ? a.j.length : 0;
  drawBand();
}
function drawBand() {
  const el = bandEl;
  if (!el?.isConnected) return;
  const shown = filterThreads(bandThreads, bandFilter), unread = bandThreads.filter(t => t.unread).length, open = bandThreads.filter(t => (t.decision || t.kind !== 'topic') && !t.closed_at).length;
  const chips: [Filter, string][] = [['', uiText('talk.all')], ['voorstellen', `${uiText('uiOverleg.stemmen')}${open ? ` (${open} open)` : ''}`], ['ongelezen', `${uiText('talk.unread')}${unread ? ` (${unread})` : ''}`]];
  el.innerHTML = `<p class="small">${uiText('uiOverleg.bespreekEenOnderwerpStelEen')}</p>
    ${newButtons(null)}
    <div class="chips">${chips.map(([k, l]) => `<button class="sm${bandFilter === k ? ' on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div>
    <ul class="tkl">${shown.map(t => rowHtml(t, true, true)).join('') || `<li class="small">${bandFilter ? uiText('uiOverleg.nietsHier') : uiText('uiOverleg.nogGeenOnderwerpenBeginEr')}</li>`}</ul>
    ${retired ? `<p class="small tkretired">${icon('archive')} ${uiText('uiOverleg.liedjesDieJullieNietMeer')} <a href="/liedjes?status=nietmeer">${uiText('uiOverleg.nietMeer')}${retired})</a>.</p>` : ''}`;
}

export function initOverleg() {
  const b = document.createElement('button');
  b.id = 'sTalk'; b.setAttribute('aria-label', uiText('uiOverleg.overlegOverDitLiedje')); b.hidden = true;
  b.dataset.tip = uiText('uiOverleg.overlegOverDitNummerOnderwerpen');
  b.onclick = () => { if (songId) openTalk(songId) };
  $('songButtons').append(b);
  overlegCss();
  onLive(async e => {
    if(e.type==='changed'&&e.topic==='songroles'&&inspectorMine()&&pane?.kind==='thread'&&pane.thread.decision){
      const body=document.getElementById('inspB');
      if(body)showArrangement(body,pane.thread);
    }
    if (e.type !== 'changed' || !['talk', 'agenda', 'songs'].includes(e.topic ?? '')) return;
    if (e.topic === 'songs') picks = null;
    refreshCounts();
    if (bandEl?.isConnected) reloadBand();
    if (!inspectorMine() || !pane) return;
    if (pane.kind === 'song') { if (await loadSongPane(pane.song.id)) draw() }
    else if (pane.kind === 'thread' && e.topic === 'talk' && e.path === `/api/convs/${pane.thread.id}`) { if (await loadThreadPane(pane.thread.id, pane.back) === 200) draw() }
  });
  onLiveOpen(async()=>{
    const p=pane;
    if(p?.kind==='thread'&&p.thread.decision){
      const res=await api<{thread:Thread}>('GET','/api/threads/'+p.thread.id);
      if(res.ok && p===pane){p.thread=res.j.thread;draw()}
    }
    if(bandEl?.isConnected)void reloadBand();
  });
  on('me', () => { document.querySelector<HTMLDialogElement>('.tkChange[open]')?.close(); counts = {}; pane = null; picks = null; refreshCounts() });
  setInterval(() => { if (!document.hidden) refreshCounts() }, 60000);
  addEventListener('visibilitychange', () => { if (!document.hidden) refreshCounts() });
  refreshCounts();
}
export { refreshCounts as refreshTalk };
