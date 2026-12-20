// Overleg: threads on a subject ("Intro tempo", "Wie zingt het tweede
// couplet"), band-wide or anchored to a song (optionally a section), a setlist
// or a rehearsal; and proposals to add a song to the repertoire or to drop
// one, with ja / nee / maakt niet uit votes. A vote informs, a person acts:
// any member applies an accepted proposal with one click. The Band page lists
// every thread (newest activity first, unread marked); a song's threads open
// from its "Overleg" button. Details, forms and replies live in the inspector.
// Pure logic lives in threads.ts.

import { $, esc, api, app, owner, toast, arm, inspector, closeInspector, on, nav, tier } from './core.ts';
import { reminderButton, sendReminder } from './reminders.ts';
import { icon } from './icons.ts';
import { shownVersion, versionList } from './versions.ts';
import { decisionHtml, showArrangement, confirmResolution } from './partdecision.ts';
import { songRoles } from './songroles.ts';
import { onLive, onLiveOpen } from './live.ts';
import { ago, isoLocal } from './quorum.ts';
import { avatar } from './avatar.ts';
import { STATUSES, statusFromText } from './songs.ts';
import { overlegCss } from './talkcss.ts';
import { promote, type Note } from './repetitie.ts';
import { mountConv, type ConvView, type Msg } from './conv.ts';
import { sectionNames } from './agenda.ts';
import {
  decisionLabel, type Thread, type Kind, type Choice, type Filter, CHOICES, KIND_LABEL, STATE_LABEL, byChoice, state, applyLabel, anchors, filterThreads, cleanLink, turnout, tally,
} from './threads.ts';

interface Talk { threads: number; comments: number; unread: number; proposals: number }
interface SongInfo { id: number; title: string; artist: string; status: string; archived_at?: number }
interface SongDoc extends SongInfo { body: string; rev: number }
interface SetInfo { id: number; name: string }
interface Ev { id: number; day: string; kind: string }

type Pane =
  | { kind: 'song'; song: SongDoc; threads: Thread[] }
  | { kind: 'thread'; thread: Thread; song: SongDoc | null; back: number | null }
  | { kind: 'new'; type: Kind|'part'; song: SongDoc | null; back: number | null; target?: {value:string; label:string} };

let counts: Record<string, Talk> = {};
let unreadAll = 0; // threads with something unread, band-wide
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
let archived: SongInfo[] = [];
let picks: { songs: SongInfo[]; setlists: SetInfo[]; events: Ev[] } | null = null;

const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
const typing = (root: HTMLElement) => { const f = document.activeElement as HTMLInputElement | null; return !!f && root.contains(f) && f.matches('input,textarea,select') && !!f.value };
const kindIcon = (k: Kind, rec = false) => rec ? 'wave' : k === 'topic' ? 'chat' : k === 'add' ? 'plus' : 'x';
const statusLabel = (s: string) => STATUSES.find(x => x[0] === s)?.[1] ?? s;

// ---------- counts: dots in the songs list and on Band, the "Overleg (n)" button ----------
async function refreshCounts() {
  if (!app.me) { counts = {}; unreadAll = 0; drawBadges(); return } // geen (in no band): the counts of their Gesprekken and the bell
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
    if (d && !has) d.remove();
    if (d) d.title = [t.unread ? `${t.unread} nieuw${t.unread === 1 ? ' bericht' : 'e berichten'}` : '', t.proposals ? `${t.proposals} open voorstel${t.proposals === 1 ? '' : 'len'}` : ''].filter(Boolean).join(', ');
  }
}
/** songs.ts hook: which band song is open (null: none or a device-only song). */
export function talkSong(id: number | null) {
  songId = id;
  drawButton();
}
function drawButton() {
  const b = document.getElementById('sTalk');
  if (!b) return;
  b.hidden = !songId || !app.me;
  const t = songId ? counts[songId] : undefined, n = t?.threads ?? 0;
  b.innerHTML = `${icon('chat')}<span class="tkl"> Overleg</span>${n ? ` <span class="tkn">${n}</span>` : ''}`;
  b.classList.toggle('unread', !!t?.unread || !!t?.proposals);
}

// ---------- pieces ----------
/** Faces of the lids who have not voted yet (the server's list), with their names in words. */
function waitingHtml(t: Thread) {
  const w = t.waiting ?? [];
  if (!w.length || t.closed_at) return '';
  const me = app.me?.id, names = w.map(v => v.member === me ? 'jij' : v.name);
  return `<p class="small tkwait"><span class="tkfaces" aria-hidden="true">${w.slice(0, 8).map(v => avatar({ id: v.member, name: v.name }, 22)).join('')}</span><span class="tkwaitw">Nog niet gestemd: ${esc(names.join(', '))}</span></p>`;
}
/** A proposal's tally as a bar with its words and counts, the faces of who has
 *  not voted, and (in a list) the vote buttons for a lid. */
function pollHtml(t: Thread, buttons: boolean) {
  const parts = tally(t), total = parts.reduce((n, p) => n + p.n, 0);
  const words = parts.map(p => `${p.label} ${p.n}`).join(', ');
  const mine = t.votes?.find(v => v.member === app.me?.id)?.choice;
  const vote = buttons && !t.closed_at && tier() === 'lid'
    ? `<div class="tkquick" role="group" aria-label="Stemmen op ${esc(t.title)}">${CHOICES.map(([c, l]) => `<button class="sm${mine === c ? ' on' : ''}" data-vote="${c}" data-thread="${t.id}" aria-pressed="${mine === c}">${l}</button>`).join('')}</div>` : '';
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
    <span class="tkm"><b>${t.decision?'Bezetting · ':t.kind !== 'topic' ? `<span class="small">${t.kind === 'add' ? 'Erbij' : 'Eruit'}:</span> ` : ''}${esc(t.title)}</b>${t.version_name ? ` <span class="vertag" title="Over de versie ${esc(t.version_name)}">${icon('branch')}${esc(t.version_name)}</span>` : ''}
      ${tally || where.length ? `<span class="small">${[tally, ...where].filter(Boolean).join(' · ')}</span>` : ''}
      ${t.last_body ? `<span class="small tklast">${esc(t.last_by || '?')}: ${esc(t.last_body)}</span>` : ''}</span>
    <span class="small tkago">${esc(ago(Date.now() - t.last_at))}${t.messages ? ` · ${t.messages}` : ''}</span>
    ${t.unread ? `<i class="udot" title="${t.unread} nieuw"></i>` : ''}
  </button>${poll}</li>`;
}

function newButtons(song: SongDoc | null) {
  const b = [`<button class="sm pri" data-new="topic">${icon('plus')} Nieuw onderwerp</button>`];
  if (!song || song.status === 'suggestie' || song.archived_at) b.push(`<button class="sm" data-new="add" data-tip="De band stemt of dit nummer erbij komt">${song ? 'Voorstel: liedje erbij' : 'Liedje voorstellen'}</button>`);
  if (!song || !song.archived_at) b.push(`<button class="sm" data-new="drop" data-tip="De band stemt of dit nummer uit het repertoire gaat">Voorstel: liedje eruit</button>`);
  if(tier()==='lid'&&!song?.archived_at)b.push(`<button class="sm" data-new="part">${icon('users')} Bezetting voorstellen</button>`);
  return `<div class="row tknewrow">${b.join('')}</div>`;
}

/** Extra controls on a message in a song thread: put it in the song as a note. */
function promoHtml(c: Msg) {
  const p = pane;
  if (p?.kind !== 'thread' || !p.thread.song || !p.song || c.deleted) return '';
  const t = p.thread, secs = sectionNames(p.song.body);
  return c.promoted ? `<span class="small rin">${icon('check')} in het liedje</span>` : promoting === c.id
    ? `<span class="row rprom"><select aria-label="Sectie">${secs.map(s => `<option${s === (c.section || t.section) ? ' selected' : ''}>${esc(s)}</option>`).join('') || '<option value="">(geen secties)</option>'}</select><button class="sm pri" data-a="doprom">Invoegen</button><button class="sm" data-a="noprom">Annuleren</button></span>`
    : `<button class="sm" data-a="promote" data-tip="Zet dit bericht als '> notitie' in de tekst, bij de sectie die je kiest (een gewone nieuwe versie)">Als notitie in het liedje</button>`;
}
async function promoAction(a: string, c: Msg | undefined, btn: HTMLElement) {
  const p = pane;
  if (!c || p?.kind !== 'thread') return false;
  if (a === 'promote') { promoting = c.id; view?.redraw(); return true }
  if (a === 'noprom') { promoting = 0; view?.redraw(); return true }
  if (a !== 'doprom') return false;
  const sec = btn.closest('.rprom')?.querySelector('select')?.value ?? '';
  btn.setAttribute('disabled', '');
  if (await promote(c as unknown as Note, sec)) { p.song = await songDoc(p.thread.song!); await view?.reload() }
  promoting = 0; view?.redraw();
  return true;
}

function deadlineText(t:Thread) {
  return esc(new Date(t.closed_at||t.decision!.deadline).toLocaleString('nl-NL',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}));
}
function proposalHtml(t: Thread) {
  const st = state(t)!, g = byChoice(t.votes), mine = t.votes?.find(v => v.member === app.me?.id)?.choice, closed = !!t.closed_at;
  const songLink = t.song ? `<a href="/liedjes/${t.song}">${esc(t.song_title || 'liedje')}</a>` : '';
  const what = t.kind === 'add'
    ? `<b>${esc(t.title)}</b>${t.artist ? ` · ${esc(t.artist)}` : ''}${t.link ? ` <a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">${icon('listen')} Luisteren</a>` : ''}${t.song ? ` · ${songLink} <span class="small">(${esc(statusLabel(t.song_status ?? ''))}${t.song_archived ? ', archief' : ''})</span>` : ''}`
    : `Uit het repertoire: ${t.song ? `${songLink}${t.song_archived ? ' <span class="small">(in het archief)</span>' : ''}` : '<i>dit liedje bestaat niet meer</i>'}`;
  const waiting = st === 'open' && !t.recording && (t.kind !== 'drop' || t.song && !t.song_archived)
    && (t.members ?? 0) > (t.votes?.length ?? 0) + (mine ? 0 : 1);
  const act = applyLabel(t);
  return `<div class="tkp st-${st}">
    <div>${what}</div>
    <div class="tkvotes" role="group" aria-label="Stemmen">${CHOICES.map(([c, l]) => `<div class="tkvote"><button data-vote="${c}" class="${mine === c ? 'on' : ''}" aria-pressed="${mine === c}" ${closed ? 'disabled' : ''}>${l} <span class="cnt">${g[c].length}</span></button>
      <span class="tkwho">${g[c].map(v => `<span class="tkav">${avatar({ id: v.member, name: v.name }, 20)}${esc(v.name)}</span>`).join('')}</span></div>`).join('')}</div>
    <p class="small"><b class="tkst st-${st}">${STATE_LABEL[st]}</b> · ${turnout(t)}${!closed && !mine ? ' · <b>jij hebt nog niet gestemd</b>' : ''}</p>
    ${waitingHtml(t)}
    ${closed ? `<p class="small">${t.outcome === 'applied' ? `${icon('check')} Uitgevoerd door ${esc(t.closer || '?')}${t.kind === 'add' && t.song ? ` · <a href="/liedjes/${t.song}">naar het liedje</a>` : ''}` : `Afgesloten door ${esc(t.closer || '?')}`}</p>`
      : `<div class="row">${act ? `<button class="pri sm" data-a="apply">${icon('check')} ${act}</button>` : ''}${waiting ? reminderButton(t.id, true) : ''}<button class="sm" data-a="pclose" data-tip="Sluit het voorstel zonder er iets mee te doen">Afsluiten</button></div>
      <p class="small">De stemming doet niets vanzelf: is het aangenomen, dan voert iemand het uit met één klik.</p>`}
  </div>`;
}

function threadHtml(p: Extract<Pane, { kind: 'thread' }>) {
  const t = p.thread, me = app.me?.id, mineOnly = !t.decision && t.created_by === me && (view?.messages() ?? []).every(m => m.author === me);
  const an = anchors(t);
  return `<div class="tk tkthread">
    ${p.back ? `<button class="sm tkback" data-a="back">${icon('back')} ${esc(p.song?.title || 'Terug')}</button>` : ''}
    <div class="small tkkind">${t.decision?icon('users')+' Bezetting · alleen leden':icon(kindIcon(t.kind))+' '+KIND_LABEL[t.kind]}</div>
    ${t.decision?`<h3 class="tkh">${esc(t.title)}</h3>`:renaming ? `<form class="tkren row"><input name="title" maxlength="120" required value="${esc(t.title)}" aria-label="Onderwerp"><button class="sm pri">Opslaan</button><button type="button" class="sm" data-a="noren">Annuleren</button></form>`
      : `<h3 class="tkh">${esc(t.title)} <button class="sm" data-a="rename" aria-label="Onderwerp wijzigen" data-tip="Onderwerp wijzigen (mag iedereen)">${icon('pencil')}</button></h3>`}
    ${an.length ? `<div class="chips">${an.map(a => a.href ? `<a class="rsec" href="${esc(a.href)}">${esc(a.label)}</a>` : `<span class="rsec">${esc(a.label)}</span>`).join('')}</div>` : ''}
    <p class="small">Gestart door ${esc(t.creator || '?')}, ${esc(ago(Date.now() - t.created_at))}</p>
    ${t.decision?decisionHtml(t):t.kind !== 'topic' ? proposalHtml(t) : ''}
    <div class="tkconv"></div>
    ${mineOnly ? `<div class="row"><span class="sp"></span><button class="sm" data-a="tdel">Onderwerp verwijderen</button></div>` : ''}
  </div>`;
}

const dayLabel = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
function newHtml(p: Extract<Pane, { kind: 'new' }>) {
  const song = p.song, pk = picks ?? { songs: [], setlists: [], events: [] };
  const back = p.back ? `<button type="button" class="sm tkback" data-a="back">${icon('back')} ${esc(song?.title || 'Terug')}</button>` : '';
  const actions = `<div class="row"><button class="pri">${p.type === 'topic' ? 'Starten' : 'Voorstel doen'}</button><button type="button" data-a="cancel">Annuleren</button></div>`;
  const opts = (xs: { v: string; l: string }[], label: string) => xs.length ? `<optgroup label="${label}">${xs.map(x => `<option value="${x.v}">${esc(x.l)}</option>`).join('')}</optgroup>` : '';
  if(p.type==='part')return `<form class="tkform tknew" data-type="part"><h3>Bezetting voorstellen</h3>
    <label>Liedje<select name="song" required><option value="">Kies een liedje…</option>${pk.songs.map(s=>`<option value="${s.id}">${esc([s.title||'Naamloos',s.artist].filter(Boolean).join(' · '))}</option>`).join('')}</select></label>
    <div class="row"><button class="pri">Naar Bezetting</button><button type="button" data-a="cancel">Annuleren</button></div></form>`;
  if (p.type === 'topic') {
    const over = p.target
      ? `<p class="small">Over ${esc(p.target.label)}</p><input type="hidden" name="anchor" value="${esc(p.target.value)}">`
      : song
      ? `<label>Over <select name="section"><option value="">Hele liedje</option>${sectionNames(song.body).map(s => `<option>${esc(s)}</option>`).join('')}</select></label>`
      : `<label>Over <select name="anchor"><option value="">De hele band</option>${opts(pk.songs.map(s => ({ v: 's' + s.id, l: s.title || 'Naamloos' })), 'Liedje')}${opts(pk.setlists.map(s => ({ v: 'l' + s.id, l: s.name })), 'Setlijst')}${opts(pk.events.map(e => ({ v: 'e' + e.id, l: (e.kind === 'optreden' ? 'Optreden ' : 'Repetitie ') + dayLabel(e.day) })), 'Afspraak')}</select></label>`;
    return `<form class="tkform tknew" data-type="topic">${back}<h3>Nieuw onderwerp${song ? ` over ${esc(song.title)}` : ''}</h3>
      <label>Onderwerp <input name="title" maxlength="120" required placeholder="bv. Intro tempo, Wie zingt het tweede couplet"></label>
      ${over}
      <textarea name="text" rows="3" maxlength="2000" placeholder="Eerste bericht (mag leeg)" aria-label="Eerste bericht"></textarea>${actions}</form>`;
  }
  if (p.type === 'add') {
    const sugg = pk.songs.filter(s => s.status === 'suggestie');
    const pick = song ? `<input type="hidden" name="song" value="${song.id}">` : sugg.length
      ? `<label>Bestaande suggestie <select name="song"><option value="">Nee, een nieuw liedje</option>${sugg.map(s => `<option value="${s.id}">${esc(s.title || 'Naamloos')}</option>`).join('')}</select></label>` : '';
    return `<form class="tkform tknew" data-type="add">${back}<h3>Voorstel: nieuw liedje</h3>
      <p class="small">Iedereen stemt ja, nee of maakt niet uit. Is het aangenomen, dan zet iemand het met één klik in Uitzoeken.</p>
      ${pick}
      <label>Titel <input name="title" maxlength="120" required value="${esc(song?.title ?? '')}"></label>
      <label>Artiest <input name="artist" maxlength="120" value="${esc(song?.artist ?? '')}"></label>
      <label>Link om te luisteren <input name="link" type="url" maxlength="500" placeholder="https://…"></label>
      <textarea name="text" rows="3" maxlength="2000" placeholder="Waarom dit nummer? (mag leeg)" aria-label="Toelichting"></textarea>${actions}</form>`;
  }
  const choose = song ? `<input type="hidden" name="song" value="${song.id}"><p><b>${esc(song.title)}</b></p>`
    : `<label>Liedje <select name="song" required><option value="">Kies…</option>${pk.songs.map(s => `<option value="${s.id}">${esc(s.title || 'Naamloos')}</option>`).join('')}</select></label>`;
  return `<form class="tkform tknew" data-type="drop">${back}<h3>Voorstel: liedje eruit</h3>
    <p class="small">Iedereen stemt ja, nee of maakt niet uit. Is het aangenomen, dan zet iemand het met één klik in het archief (terughalen kan altijd).</p>
    ${choose}
    <textarea name="text" rows="3" maxlength="2000" placeholder="Waarom? (mag leeg)" aria-label="Toelichting"></textarea>${actions}</form>`;
}

function songHtml(p: Extract<Pane, { kind: 'song' }>) {
  const s = p.song;
  return `<div class="tk">
    ${s.archived_at ? `<p class="tkarchnote">${icon('warn')} Dit liedje staat in het archief: het hoort niet meer bij het repertoire. <button class="sm" data-restore="${s.id}">Terughalen</button></p>` : ''}
    ${newButtons(s)}
    <ul class="tkl">${p.threads.map(t => rowHtml(t, false, true)).join('') || '<li class="small">Nog geen onderwerpen over dit nummer. Begin er een, bv. over het intro of wie wat zingt.</li>'}</ul>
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
  }, extra: promoHtml, action: promoAction, changed: () => { reloadBand(); refreshCounts() }, placeholder: 'Schrijf een antwoord…' });
  slot.dataset.id = String(id);
}

async function songDoc(id: number) {
  const d = await api<SongDoc>('GET', `/api/songs/${id}`);
  return d.ok ? d.j : null;
}
async function loadSongPane(id: number) {
  const [song, ts] = await Promise.all([songDoc(id), api<Thread[]>('GET', `/api/threads?song=${id}`)]);
  if (!song || !ts.ok) return false;
  pane = { kind: 'song', song, threads: ts.j };
  return true;
}
async function loadThreadPane(id: number, back: number | null) {
  const r = await api<{ thread: Thread }>('GET', `/api/threads/${id}`);
  if (!r.ok) return r.status;
  const sid = r.j.thread.song;
  const song = !sid ? null : pane?.kind === 'thread' && pane.song?.id === sid ? pane.song : await songDoc(sid);
  pane = { kind: 'thread', thread: r.j.thread, song, back };
  return 200;
}
async function loadPicks() {
  if (picks) return;
  const from = new Date(Date.now() - 30 * 864e5), to = new Date(Date.now() + 120 * 864e5);
  const [s, l, p] = await Promise.all([api<SongInfo[]>('GET', '/api/songs'), api<SetInfo[]>('GET', '/api/setlists'),
    api<{ events: Ev[] }>('GET', `/api/planner?from=${isoLocal(from)}&to=${isoLocal(to)}`)]);
  picks = { songs: s.ok ? s.j : [], setlists: l.ok ? l.j : [], events: p.ok ? (p.j.events ?? []).filter(e => e.kind === 'repetitie' || e.kind === 'optreden') : [] };
}

function openInspector() {
  overlegCss();
  const b = inspector('Overleg', () => { pane = null; promoting = 0; renaming = false; view?.destroy(); view = null });
  b.innerHTML = '<div class="tk"><p class="small">Laden…</p></div>';
  b.oninput = null;
  b.onclick = onClick;
  b.onsubmit = onSubmit;
  b.onchange = onChange;
  b.onfocusout = () => setTimeout(() => { if (pending && pane && !typing(b)) draw() }, 100);
  return b;
}
const inspectorMine = () => !!pane && !!document.querySelector('#inspB .tk,#inspB .tkform');

/** The song's Overleg: its threads and proposals. */
export async function openTalk(id: number) {
  const b = openInspector();
  if (await loadSongPane(id)) draw(true);
  else b.innerHTML = '<p class="small">Laden lukte niet.</p>';
}
/** One thread in the inspector; back: the song whose list to return to. */
export async function openThread(id: number, back: number | null = null) {
  const b = inspectorMine() ? $('inspB') : openInspector();
  promoting = 0; renaming = false;
  const st = await loadThreadPane(id, back);
  if (st === 200) { draw(true); refreshCounts(); drawBand() }
  else b.innerHTML = `<p class="small">${st === 404 ? 'Dit onderwerp bestaat niet (meer).' : 'Laden lukte niet.'}</p>`;
}
/** Read and start topics without losing the originating set or date. */
export async function discuss(kind: 'event' | 'setlist', id: number, label: string) {
  const box = openInspector(), loading = box.firstElementChild!;
  const result = await api<Thread[]>('GET', `/api/convs?kind=topic&${kind}=${id}`);
  if (!loading.isConnected) return;
  if (!result.ok) { box.textContent = 'Gesprekken laden lukte niet.'; return }
  box.innerHTML = `<section class="tk"><h3>${esc(label)}</h3>
    <p class="small">Overleg met de band</p>
    <ul class="tkl">${result.j.map(t => rowHtml(t, false)).join('')}</ul>
    <button class="pri" data-topic>${icon('plus')} Nieuw onderwerp</button></section>`;
  box.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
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
  el.innerHTML = `<h3>${icon('chat')} Overleg</h3>
    ${!r.ok ? '<p class="small">Gesprekken laden lukte niet.</p>' : r.j.length ? `<ul class="tkl">${r.j.map(t => rowHtml(t, false)).join('')}</ul>` : '<p class="small">Nog niets besproken over deze afspraak.</p>'}
    <button class="sm" data-topic>${icon('plus')} Nieuw onderwerp</button>`;
  el.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.open) void openThread(+b.dataset.open);
    if (b.hasAttribute('data-topic')) void openNew('topic', null, null, { value: 'e' + id, label });
  };
}
async function openNew(type: Kind|'part', song: SongDoc | null, back: number | null, target?: {value:string; label:string}) {
  if(type==='part' && song){
    const version=versionList()?.song===song.id?shownVersion()?.id:undefined;
    return songRoles({song:song.id,version},undefined,true);
  }
  if (!inspectorMine()) openInspector();
  if (!target) await loadPicks();
  pane = { kind: 'new', type, song, back, target };
  draw(true);
  document.querySelector<HTMLElement>('#inspB .tknew select[name=song]:not([required]),#inspB .tknew [name=title],#inspB .tknew select')?.focus();
}

async function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement, p = pane;
  if (!p) return;
  const open = t.closest<HTMLElement>('[data-open]');
  if (open) { openThread(+open.dataset.open!, p.kind === 'song' ? p.song.id : null); return }
  const nw = t.closest<HTMLElement>('[data-new]');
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
        if(res.j.decision?.state==='stale')toast('Niet toegepast. Controleer de huidige bezetting.');
        return;
      }
      toast(res.j?.error==='stale'?'De bezetting is intussen gewijzigd. De nieuwere afspraak blijft staan.':res.status===409?'Het voorstel is intussen veranderd.':'Dit lukte niet. Controleer je verbinding.',5000);
      if(res.status===409)await openThread(th.id,p.back);
    };
    if(action==='undo'||action==='withdraw')arm(control,action==='undo'?'Echt terugdraaien?':'Echt intrekken?',send);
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
    case 'pclose': arm(btn, 'Echt afsluiten?', async () => {
      const r = await api<any>('POST', `/api/threads/${th.id}/close`);
      if (r.ok || r.status === 409) { p.thread = r.ok ? r.j : r.j.current; draw(true); reloadBand(); refreshCounts() } else toast('Afsluiten lukte niet.');
    }); break;
    case 'tdel': arm(btn, 'Echt verwijderen?', async () => {
      const r = await api('DELETE', `/api/threads/${th.id}`);
      if (!r.ok) { toast(r.status === 409 ? 'Er hebben anderen in geschreven; het blijft staan.' : 'Verwijderen lukte niet.', 5000, 'shake'); return }
      reloadBand(); refreshCounts();
      if (p.back) { if (await loadSongPane(p.back)) draw(true) } else closeInspector();
    }); break;
  }
}

function onChange(e: Event) {
  const s = e.target as HTMLSelectElement;
  const f = s.closest<HTMLFormElement>('.tknew[data-type="add"]');
  if (!f || s.name !== 'song' || !picks) return;
  const song = picks.songs.find(x => x.id === +s.value);
  if (song) { (f.elements.namedItem('title') as HTMLInputElement).value = song.title; (f.elements.namedItem('artist') as HTMLInputElement).value = song.artist }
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
        const v = shownVersion();
        if (v && versionList()?.song === p.song.id) body.version = v.id;
      }
      const an = val('anchor'), id = +an.slice(1);
      if (an[0] === 's') body.song = id; else if (an[0] === 'l') body.setlist = id; else if (an[0] === 'e') body.event = id;
    } else if (p.type === 'add') {
      const link = cleanLink(val('link'));
      if (link === null) { toast('Die link werkt niet; begin hem met https://', 5000, 'shake'); return }
      Object.assign(body, { artist: val('artist'), link, song: +val('song') || 0 });
    } else {
      const id = +val('song'), s = p.song ?? picks?.songs.find(x => x.id === id);
      if (!s) { toast('Kies een liedje.'); return }
      Object.assign(body, { song: s.id, title: `${s.title || 'Naamloos'} eruit?` });
    }
    if (!body.title) { toast('Geef het onderwerp een naam.'); return }
    const go = f.querySelector('button.pri');
    go?.setAttribute('disabled', '');
    const r = await api<Thread>('POST', '/api/threads', body);
    if (!r.ok) { go?.removeAttribute('disabled'); toast(r.status === 409 ? 'Dat liedje staat al in het archief.' : 'Starten lukte niet.', 5000, 'shake'); return }
    toast(p.type === 'topic' ? 'Onderwerp gestart.' : 'Voorstel gedaan. Iedereen kan nu stemmen.', 4000, 'nod');
    reloadBand(); refreshCounts();
    await openThread(r.j.id, p.back);
    return;
  }
  if (p.kind !== 'thread') return;
  if (f.classList.contains('tkren')) {
    const r = await api<Thread>('PUT', `/api/threads/${p.thread.id}`, { title: val('title') });
    if (!r.ok) { toast('Wijzigen lukte niet.'); return }
    p.thread = r.j; renaming = false; draw(true); reloadBand();
    return;
  }
}

// ---------- votes, and acting on them ----------
async function castVote(t: Thread, choice: Choice) {
  const r = await api<any>('POST', `/api/threads/${t.id}/vote`, { choice });
  if (!r.ok && (r.status !== 409 || !r.j?.current)) { toast(t.decision?'Je reactie is niet verstuurd. Controleer je verbinding en de deadline.':'Stemmen lukte niet.', 5000, 'shake'); return }
  const nt: Thread = r.ok ? r.j : r.j.current;
  if (pane?.kind === 'thread' && pane.thread.id === t.id) pane.thread = nt;
  const i = bandThreads.findIndex(x => x.id === nt.id);
  if (i >= 0) { bandThreads[i] = { ...nt, unread: bandThreads[i].unread }; drawBand() } // the list follows at once
  if (!r.ok) toast('Dit voorstel is al afgesloten.');
  else if(nt.decision?.state==='applied')toast('Iedereen akkoord. Bezetting bijgewerkt.',3500,'nod');
  else if (state(nt) === 'accepted' && state(t) !== 'accepted') toast('Aangenomen. Iemand kan het nu uitvoeren.', 6000, 'nod');
  else if (!(pane?.kind === 'thread' && pane.thread.id === t.id)) toast(`Gestemd: ${CHOICES.find(c => c[0] === choice)?.[1] ?? choice}.`, 2500, 'nod');
  if(pane?.kind==='thread' && pane.thread.id===t.id){
    draw(true);
    if(t.decision&&r.ok&&choice==='nee')document.querySelector<HTMLTextAreaElement>('#inspB .cvf textarea')?.focus();
  }
  reloadBand(); refreshCounts();
}

async function apply(t: Thread) {
  const r = await api<any>('POST', `/api/threads/${t.id}/apply`);
  const nt: Thread | undefined = r.ok ? r.j : r.j?.current;
  if (nt && pane?.kind === 'thread' && pane.thread.id === t.id) pane.thread = nt;
  if (!r.ok) { toast(r.status === 409 ? (nt?.closed_at ? 'Iemand anders heeft het net uitgevoerd.' : 'De stemming draagt het (nog) niet.') : 'Uitvoeren lukte niet.', 6000, 'shake'); draw(true); return }
  if (t.kind === 'add' && t.song) await syncStatusLine(t.song, 'uitzoeken');
  toast(t.kind === 'drop' ? `${t.song_title || 'Het liedje'} staat nu in het archief.` : `${nt!.song_title || t.title} staat nu in Uitzoeken.`, 6000, 'nod');
  if (pane?.kind === 'thread' && nt?.song && !pane.song) pane.song = await songDoc(nt.song);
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
  if (!r.ok) { toast('Terughalen lukte niet.', 5000, 'shake'); return }
  toast(`${r.j.title || 'Het liedje'} hoort weer bij het repertoire.`, 5000, 'nod');
  picks = null;
  reloadBand();
}

// ---------- the Band page: every thread, newest activity first ----------
/** band.ts hook: the Overleg section of the Band page. */
export async function bandTalk(el: HTMLElement) {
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
      if (nw) { openNew(nw.dataset.new as Kind, null, null); return }
      const f = t.closest<HTMLElement>('[data-filter]');
      if (f) { bandFilter = f.dataset.filter as Filter; drawBand(); return }
      const rs = t.closest<HTMLElement>('[data-restore]');
      if (rs) restore(+rs.dataset.restore!);
    };
  }
  await reloadBand();
}
async function reloadBand() {
  const el = bandEl;
  if (!el?.isConnected) return;
  const [r, a] = await Promise.all([api<Thread[]>('GET', '/api/threads', undefined, true), api<SongInfo[]>('GET', '/api/songs?archived=1', undefined, true)]);
  if (!r.ok || bandEl !== el) return;
  bandThreads = r.j; archived = a.ok ? a.j : [];
  drawBand();
}
function drawBand() {
  const el = bandEl;
  if (!el?.isConnected) return;
  const shown = filterThreads(bandThreads, bandFilter), unread = bandThreads.filter(t => t.unread).length, open = bandThreads.filter(t => (t.decision || t.kind !== 'topic') && !t.closed_at).length;
  const chips: [Filter, string][] = [['', 'Alles'], ['voorstellen', `Voorstellen${open ? ` (${open} open)` : ''}`], ['ongelezen', `Ongelezen${unread ? ` (${unread})` : ''}`]];
  el.innerHTML = `<p class="small">Bespreek een onderwerp, stel een bezetting voor of stem over het repertoire.</p>
    ${newButtons(null)}
    <div class="chips">${chips.map(([k, l]) => `<button class="sm${bandFilter === k ? ' on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div>
    <ul class="tkl">${shown.map(t => rowHtml(t, true, true)).join('') || `<li class="small">${bandFilter ? 'Niets hier.' : 'Nog geen onderwerpen. Begin er een.'}</li>`}</ul>
    ${archived.length ? `<details class="tkdone"><summary>Archief (${archived.length})</summary><ul class="tkarch">${archived.map(s => `<li><a href="/liedjes/${s.id}">${esc(s.title || 'Naamloos')}</a>${s.artist ? ` <span class="small">${esc(s.artist)}</span>` : ''}<span class="sp"></span><button class="sm" data-restore="${s.id}">Terughalen</button></li>`).join('')}</ul></details>` : ''}`;
}

export function initOverleg() {
  const b = document.createElement('button');
  b.id = 'sTalk'; b.setAttribute('aria-label', 'Overleg over dit liedje'); b.hidden = true;
  b.dataset.tip = 'Overleg over dit nummer: onderwerpen, berichten en voorstellen van de band';
  b.onclick = () => { if (songId) openTalk(songId) };
  $('sInfo').before(b);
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
  on('me', () => { counts = {}; pane = null; picks = null; refreshCounts() });
  setInterval(() => { if (!document.hidden) refreshCounts() }, 60000);
  addEventListener('visibilitychange', () => { if (!document.hidden) refreshCounts() });
  refreshCounts();
}
export { refreshCounts as refreshTalk };
