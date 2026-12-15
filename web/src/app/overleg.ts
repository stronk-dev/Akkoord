// Overleg: threads on a subject ("Intro tempo", "Wie zingt het tweede
// couplet"), band-wide or anchored to a song (optionally a section), a setlist
// or a rehearsal; and proposals to add a song to the repertoire or to drop
// one, with ja / nee / maakt niet uit votes. A vote informs, a person acts:
// any member applies an accepted proposal with one click. The Band page lists
// every thread (newest activity first, unread marked); a song's threads open
// from its "Overleg" button. Details, forms and replies live in the inspector.
// Pure logic lives in threads.ts.

import { $, esc, api, app, toast, arm, inspector, closeInspector, on } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { ago, isoLocal } from './quorum.ts';
import { avatar } from './avatar.ts';
import { STATUSES, statusFromText } from './songs.ts';
import { overlegCss } from './talkcss.ts';
import { promote, type Note } from './repetitie.ts';
import { sectionNames } from './agenda.ts';
import {
  type Thread, type Kind, type Choice, type Filter, CHOICES, KIND_LABEL, STATE_LABEL, byChoice, state, applyLabel, anchors, filterThreads, cleanLink, turnout,
} from './threads.ts';

interface Talk { threads: number; comments: number; unread: number; proposals: number }
interface SongInfo { id: number; title: string; artist: string; status: string; archived_at?: number }
interface SongDoc extends SongInfo { body: string; rev: number }
interface SetInfo { id: number; name: string }
interface Ev { id: number; day: string; kind: string }

type Pane =
  | { kind: 'song'; song: SongDoc; threads: Thread[] }
  | { kind: 'thread'; thread: Thread; messages: Note[]; song: SongDoc | null; back: number | null }
  | { kind: 'new'; type: Kind; song: SongDoc | null; back: number | null };

let counts: Record<string, Talk> = {};
let unreadAll = 0; // threads with something unread, band-wide
let songId: number | null = null; // the band song open in the songs view
let pane: Pane | null = null;
let editing = 0, promoting = 0, renaming = false;
let pending = false; // a live update waits until nobody is typing
let bandEl: HTMLElement | null = null;
let bandThreads: Thread[] = [];
let bandFilter: Filter = '';
let archived: SongInfo[] = [];
let picks: { songs: SongInfo[]; setlists: SetInfo[]; events: Ev[] } | null = null;

const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
const typing = (root: HTMLElement) => { const f = document.activeElement as HTMLInputElement | null; return !!f && root.contains(f) && f.matches('input,textarea,select') && !!f.value };
const kindIcon = (k: Kind) => k === 'topic' ? 'chat' : k === 'add' ? 'plus' : 'x';
const statusLabel = (s: string) => STATUSES.find(x => x[0] === s)?.[1] ?? s;

// ---------- counts: dots in the songs list and on Band, the "Overleg (n)" button ----------
async function refreshCounts() {
  if (!app.me) { counts = {}; unreadAll = 0; drawBadges(); return }
  const r = await api<{ songs: Record<string, Talk>; unread: number }>('GET', '/api/threads/counts', undefined, true);
  if (!r.ok) return;
  counts = r.j.songs; unreadAll = r.j.unread;
  drawBadges();
}
function drawBadges() {
  const list = document.getElementById('sList');
  if (list) talkDots(list);
  drawButton();
  document.querySelector('[data-nav="band"]')?.classList.toggle('tkunread', unreadAll > 0);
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
function rowHtml(t: Thread, withSong: boolean) {
  const st = state(t), g = byChoice(t.votes);
  const where = anchors(t, withSong).map(a => esc(a.label));
  const tally = st ? `<span class="tkst st-${st}">${STATE_LABEL[st]}</span> ${g.ja.length} ja · ${g.nee.length} nee · ${g.neutraal.length} maakt niet uit` : '';
  return `<li><button class="tkrow${t.unread ? ' unread' : ''}" data-open="${t.id}">
    <span class="tki">${icon(kindIcon(t.kind))}</span>
    <span class="tkm"><b>${t.kind !== 'topic' ? `<span class="small">${t.kind === 'add' ? 'Erbij' : 'Eruit'}:</span> ` : ''}${esc(t.title)}</b>
      ${tally || where.length ? `<span class="small">${[tally, ...where].filter(Boolean).join(' · ')}</span>` : ''}
      ${t.last_body ? `<span class="small tklast">${esc(t.last_by || '?')}: ${esc(t.last_body)}</span>` : ''}</span>
    <span class="small tkago">${esc(ago(Date.now() - t.last_at))}${t.messages ? ` · ${t.messages}` : ''}</span>
    ${t.unread ? `<i class="udot" title="${t.unread} nieuw"></i>` : ''}
  </button></li>`;
}

function newButtons(song: SongDoc | null) {
  const b = [`<button class="sm" data-new="topic">${icon('plus')} Onderwerp</button>`];
  if (!song || song.status === 'suggestie' || song.archived_at) b.push(`<button class="sm" data-new="add" data-tip="De band stemt of dit nummer erbij komt">${icon('plus')} Voorstel: ${song ? 'erbij' : 'nieuw liedje'}</button>`);
  if (!song || !song.archived_at) b.push(`<button class="sm" data-new="drop" data-tip="De band stemt of dit nummer uit het repertoire gaat">${icon('x')} Voorstel: ${song ? 'eruit' : 'liedje eruit'}</button>`);
  return `<div class="row tknewrow">${b.join('')}</div>`;
}

function messageHtml(c: Note, t: Thread, song: SongDoc | null) {
  const mine = c.author === app.me?.id;
  if (editing === c.id) return `<li><form class="tkedit" data-c="${c.id}"><textarea name="t" rows="2" maxlength="2000" aria-label="Bericht">${esc(c.body)}</textarea><div class="row"><button class="sm pri">Opslaan</button><button type="button" class="sm" data-a="ccancel">Annuleren</button></div></form></li>`;
  const secs = song ? sectionNames(song.body) : [];
  const promo = !t.song || !song ? '' : c.promoted ? `<span class="small rin">${icon('check')} in het liedje</span>` : promoting === c.id
    ? `<span class="row rprom"><select aria-label="Sectie">${secs.map(s => `<option${s === (c.section || t.section) ? ' selected' : ''}>${esc(s)}</option>`).join('') || '<option value="">(geen secties)</option>'}</select><button class="sm pri" data-a="doprom">Invoegen</button><button class="sm" data-a="noprom">Annuleren</button></span>`
    : `<button class="sm" data-a="promote" data-tip="Zet dit bericht als '> notitie' in de tekst, bij de sectie die je kiest (een gewone nieuwe versie)">Als notitie in het liedje</button>`;
  return `<li data-c="${c.id}">
    <div class="row">${avatar({ id: c.author, name: c.author_name }, 20)}<b>${esc(c.author_name || '?')}</b><span class="small">${esc(ago(Date.now() - c.created_at))}${c.edited_at ? ', bewerkt' : ''}</span>
      ${c.section && c.section !== t.section ? `<span class="rsec">${esc(c.section)}</span>` : ''}${c.event && c.event !== t.event ? `<a class="small" href="/repetitie/${c.event}">repetitie ${esc(shortDay(c.event_day ?? ''))}</a>` : ''}</div>
    <div class="tkbody">${esc(c.body)}</div>
    <div class="row">${promo}${mine ? `<button class="sm" data-a="cedit">${icon('pencil')} Bewerken</button><button class="sm" data-a="cdel">Verwijderen</button>` : ''}</div>
  </li>`;
}

function proposalHtml(t: Thread) {
  const st = state(t)!, g = byChoice(t.votes), mine = t.votes?.find(v => v.member === app.me?.id)?.choice, closed = !!t.closed_at;
  const songLink = t.song ? `<a href="/liedjes/${t.song}">${esc(t.song_title || 'liedje')}</a>` : '';
  const what = t.kind === 'add'
    ? `<b>${esc(t.title)}</b>${t.artist ? ` · ${esc(t.artist)}` : ''}${t.link ? ` <a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">${icon('listen')} Luisteren</a>` : ''}${t.song ? ` · ${songLink} <span class="small">(${esc(statusLabel(t.song_status ?? ''))}${t.song_archived ? ', archief' : ''})</span>` : ''}`
    : `Uit het repertoire: ${t.song ? `${songLink}${t.song_archived ? ' <span class="small">(in het archief)</span>' : ''}` : '<i>dit liedje bestaat niet meer</i>'}`;
  const act = applyLabel(t);
  return `<div class="tkp st-${st}">
    <div>${what}</div>
    <div class="tkvotes" role="group" aria-label="Stemmen">${CHOICES.map(([c, l]) => `<div class="tkvote"><button data-vote="${c}" class="${mine === c ? 'on' : ''}" aria-pressed="${mine === c}" ${closed ? 'disabled' : ''}>${l} <span class="cnt">${g[c].length}</span></button>
      <span class="tkwho">${g[c].map(v => `<span class="tkav">${avatar({ id: v.member, name: v.name }, 20)}${esc(v.name)}</span>`).join('')}</span></div>`).join('')}</div>
    <p class="small"><b class="tkst st-${st}">${STATE_LABEL[st]}</b> · ${turnout(t)}${!closed && !mine ? ' · <b>jij hebt nog niet gestemd</b>' : ''}</p>
    ${closed ? `<p class="small">${t.outcome === 'applied' ? `${icon('check')} Uitgevoerd door ${esc(t.closer || '?')}${t.kind === 'add' && t.song ? ` · <a href="/liedjes/${t.song}">naar het liedje</a>` : ''}` : `Afgesloten door ${esc(t.closer || '?')}`}</p>`
      : `<div class="row">${act ? `<button class="pri sm" data-a="apply">${icon('check')} ${act}</button>` : ''}<button class="sm" data-a="pclose" data-tip="Sluit het voorstel zonder er iets mee te doen">Afsluiten</button></div>
      <p class="small">De stemming doet niets vanzelf: is het aangenomen, dan voert iemand het uit met één klik.</p>`}
  </div>`;
}

function threadHtml(p: Extract<Pane, { kind: 'thread' }>) {
  const t = p.thread, me = app.me?.id, mineOnly = t.created_by === me && p.messages.every(m => m.author === me);
  const an = anchors(t);
  return `<div class="tk tkthread">
    ${p.back ? `<button class="sm tkback" data-a="back">${icon('back')} ${esc(p.song?.title || 'Terug')}</button>` : ''}
    <div class="small tkkind">${icon(kindIcon(t.kind))} ${KIND_LABEL[t.kind]}</div>
    ${renaming ? `<form class="tkren row"><input name="title" maxlength="120" required value="${esc(t.title)}" aria-label="Onderwerp"><button class="sm pri">Opslaan</button><button type="button" class="sm" data-a="noren">Annuleren</button></form>`
      : `<h3 class="tkh">${esc(t.title)} <button class="sm" data-a="rename" aria-label="Onderwerp wijzigen" data-tip="Onderwerp wijzigen (mag iedereen)">${icon('pencil')}</button></h3>`}
    ${an.length ? `<div class="chips">${an.map(a => a.href ? `<a class="rsec" href="${a.href}">${esc(a.label)}</a>` : `<span class="rsec">${esc(a.label)}</span>`).join('')}</div>` : ''}
    <p class="small">Gestart door ${esc(t.creator || '?')}, ${esc(ago(Date.now() - t.created_at))}</p>
    ${t.kind !== 'topic' ? proposalHtml(t) : ''}
    <ul class="tkc">${p.messages.map(c => messageHtml(c, t, p.song)).join('') || '<li class="small">Nog geen berichten.</li>'}</ul>
    <form class="tkf"><textarea name="t" rows="2" maxlength="2000" placeholder="Schrijf een antwoord…" aria-label="Antwoord"></textarea>
      <div class="row"><span class="sp"></span><button class="pri">Plaatsen</button></div></form>
    ${mineOnly ? `<div class="row"><span class="sp"></span><button class="sm" data-a="tdel">Onderwerp verwijderen</button></div>` : ''}
  </div>`;
}

const dayLabel = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
function newHtml(p: Extract<Pane, { kind: 'new' }>) {
  const song = p.song, pk = picks ?? { songs: [], setlists: [], events: [] };
  const back = p.back ? `<button type="button" class="sm tkback" data-a="back">${icon('back')} ${esc(song?.title || 'Terug')}</button>` : '';
  const actions = `<div class="row"><button class="pri">${p.type === 'topic' ? 'Starten' : 'Voorstel doen'}</button><button type="button" data-a="cancel">Annuleren</button></div>`;
  const opts = (xs: { v: string; l: string }[], label: string) => xs.length ? `<optgroup label="${label}">${xs.map(x => `<option value="${x.v}">${esc(x.l)}</option>`).join('')}</optgroup>` : '';
  if (p.type === 'topic') {
    const over = song
      ? `<label>Over <select name="section"><option value="">Hele liedje</option>${sectionNames(song.body).map(s => `<option>${esc(s)}</option>`).join('')}</select></label>`
      : `<label>Over <select name="anchor"><option value="">De hele band</option>${opts(pk.songs.map(s => ({ v: 's' + s.id, l: s.title || 'Naamloos' })), 'Liedje')}${opts(pk.setlists.map(s => ({ v: 'l' + s.id, l: s.name })), 'Setlijst')}${opts(pk.events.map(e => ({ v: 'e' + e.id, l: 'Repetitie ' + dayLabel(e.day) })), 'Repetitie')}</select></label>`;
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
    <ul class="tkl">${p.threads.map(t => rowHtml(t, false)).join('') || '<li class="small">Nog geen onderwerpen over dit nummer. Begin er een, bv. over het intro of wie wat zingt.</li>'}</ul>
  </div>`;
}

// ---------- the inspector ----------
function draw(force = false) {
  const b = document.getElementById('inspB');
  if (!pane || !b || (!force && !b.querySelector('.tk,.tkform'))) return;
  if (!force && typing(b)) { pending = true; return }
  pending = false;
  b.innerHTML = pane.kind === 'song' ? songHtml(pane) : pane.kind === 'thread' ? threadHtml(pane) : newHtml(pane);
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
async function loadThreadPane(id: number, back: number | null, seen = true) {
  const r = await api<{ thread: Thread; messages: Note[] }>('GET', `/api/threads/${id}${seen ? '?seen=1' : ''}`);
  if (!r.ok) return r.status;
  const sid = r.j.thread.song;
  const song = !sid ? null : pane?.kind === 'thread' && pane.song?.id === sid ? pane.song : await songDoc(sid);
  pane = { kind: 'thread', thread: r.j.thread, messages: r.j.messages, song, back };
  if (seen) { const bt = bandThreads.find(x => x.id === id); if (bt) bt.unread = 0 }
  return 200;
}
async function loadPicks() {
  if (picks) return;
  const from = new Date(Date.now() - 30 * 864e5), to = new Date(Date.now() + 120 * 864e5);
  const [s, l, p] = await Promise.all([api<SongInfo[]>('GET', '/api/songs'), api<SetInfo[]>('GET', '/api/setlists'),
    api<{ events: Ev[] }>('GET', `/api/planner?from=${isoLocal(from)}&to=${isoLocal(to)}`)]);
  picks = { songs: s.ok ? s.j : [], setlists: l.ok ? l.j : [], events: p.ok ? (p.j.events ?? []).filter(e => e.kind === 'repetitie') : [] };
}

function openInspector() {
  overlegCss();
  const b = inspector('Overleg', () => { pane = null; editing = promoting = 0; renaming = false });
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
  editing = promoting = 0; renaming = false;
  const st = await loadThreadPane(id, back);
  if (st === 200) { draw(true); refreshCounts(); drawBand() }
  else b.innerHTML = `<p class="small">${st === 404 ? 'Dit onderwerp bestaat niet (meer).' : 'Laden lukte niet.'}</p>`;
}
async function openNew(type: Kind, song: SongDoc | null, back: number | null) {
  if (!inspectorMine()) openInspector();
  await loadPicks();
  pane = { kind: 'new', type, song, back };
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
  const v = t.closest<HTMLElement>('[data-vote]');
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
  const th = p.thread, c = p.messages.find(x => x.id === +(t.closest<HTMLElement>('[data-c]')?.dataset.c ?? 0));
  switch (a) {
    case 'rename': renaming = true; draw(true); document.querySelector<HTMLInputElement>('#inspB .tkren input')?.focus(); break;
    case 'noren': renaming = false; draw(true); break;
    case 'apply': btn.setAttribute('disabled', ''); await apply(th); break;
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
    case 'cedit': if (c) { editing = c.id; draw(true); document.querySelector<HTMLTextAreaElement>('#inspB .tkedit textarea')?.focus() } break;
    case 'ccancel': editing = 0; draw(true); break;
    case 'cdel': if (c) arm(btn, 'Echt verwijderen?', async () => {
      const r = await api('DELETE', `/api/comments/${c.id}`);
      if (r.ok || r.status === 404) { p.messages = p.messages.filter(x => x.id !== c.id); draw(true); refreshCounts(); reloadBand() } else toast('Verwijderen lukte niet.');
    }); break;
    case 'promote': if (c) { promoting = c.id; draw(true) } break;
    case 'noprom': promoting = 0; draw(true); break;
    case 'doprom': if (c) {
      const sec = btn.closest('.rprom')?.querySelector('select')?.value ?? '';
      btn.setAttribute('disabled', '');
      if (await promote(c, sec)) { p.song = await songDoc(th.song!); await loadThreadPane(th.id, p.back, false) }
      promoting = 0; draw(true);
    } break;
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
    const body: Record<string, unknown> = { kind: p.type, title: val('title'), text: val('text') };
    if (p.type === 'topic') {
      if (p.song) { body.song = p.song.id; body.section = val('section') }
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
  const t = val('t');
  if (!t) return;
  if (f.classList.contains('tkf')) {
    const r = await api<Note>('POST', `/api/threads/${p.thread.id}/messages`, { text: t });
    if (!r.ok) { toast('Plaatsen lukte niet.', 5000, 'shake'); return }
    p.messages.push(r.j); p.thread.messages++; draw(true); reloadBand();
    document.querySelector<HTMLTextAreaElement>('#inspB .tkf textarea')?.focus();
  }
  if (f.classList.contains('tkedit')) {
    const r = await api<Note>('PUT', `/api/comments/${f.dataset.c}`, { text: t });
    if (!r.ok) { toast('Opslaan lukte niet.'); return }
    const c = p.messages.find(x => x.id === r.j.id); if (c) Object.assign(c, r.j);
    editing = 0; draw(true);
  }
}

// ---------- votes, and acting on them ----------
async function castVote(t: Thread, choice: Choice) {
  const r = await api<any>('POST', `/api/threads/${t.id}/vote`, { choice });
  if (!r.ok && r.status !== 409) { toast('Stemmen lukte niet.', 5000, 'shake'); return }
  const nt: Thread = r.ok ? r.j : r.j.current;
  if (pane?.kind === 'thread' && pane.thread.id === t.id) pane.thread = nt;
  if (!r.ok) toast('Dit voorstel is al afgesloten.');
  else if (state(nt) === 'accepted' && state(t) !== 'accepted') toast('Aangenomen. Iemand kan het nu uitvoeren.', 6000, 'nod');
  draw(true); reloadBand(); refreshCounts();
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
async function syncStatusLine(id: number, st: string) {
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
      const open = t.closest<HTMLElement>('[data-open]');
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
  const shown = filterThreads(bandThreads, bandFilter), unread = bandThreads.filter(t => t.unread).length, open = bandThreads.filter(t => t.kind !== 'topic' && !t.closed_at).length;
  const chips: [Filter, string][] = [['', 'Alles'], ['voorstellen', `Voorstellen${open ? ` (${open} open)` : ''}`], ['ongelezen', `Ongelezen${unread ? ` (${unread})` : ''}`]];
  el.innerHTML = `<h3>Overleg</h3>
    <p class="small">Praat over van alles: een liedje, een setlijst, een repetitie of iets anders. Stemmen doe je alleen over een liedje erbij of eruit; uitvoeren doet iemand met één klik.</p>
    ${newButtons(null)}
    <div class="chips">${chips.map(([k, l]) => `<button class="sm${bandFilter === k ? ' on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div>
    <ul class="tkl">${shown.map(t => rowHtml(t, true)).join('') || `<li class="small">${bandFilter ? 'Niets hier.' : 'Nog geen onderwerpen. Begin er een.'}</li>`}</ul>
    ${archived.length ? `<details class="tkdone"><summary>Archief (${archived.length})</summary><ul class="tkarch">${archived.map(s => `<li><a href="/liedjes/${s.id}">${esc(s.title || 'Naamloos')}</a>${s.artist ? ` <span class="small">${esc(s.artist)}</span>` : ''}<span class="sp"></span><button class="sm" data-restore="${s.id}">Terughalen</button></li>`).join('')}</ul></details>` : ''}`;
}

export function initOverleg() {
  const b = document.createElement('button');
  b.id = 'sTalk'; b.hidden = true;
  b.dataset.tip = 'Overleg over dit nummer: onderwerpen, berichten en voorstellen van de band';
  b.onclick = () => { if (songId) openTalk(songId) };
  $('sInfo').before(b);
  overlegCss();
  onLive(async e => {
    if (e.type !== 'changed' || !['threads', 'comments', 'agenda', 'songs'].includes(e.topic ?? '')) return;
    if (e.topic === 'songs') picks = null;
    refreshCounts();
    if (bandEl?.isConnected) reloadBand();
    if (!inspectorMine() || !pane) return;
    if (pane.kind === 'song') { if (await loadSongPane(pane.song.id)) draw() }
    else if (pane.kind === 'thread' && e.topic !== 'songs') { if (await loadThreadPane(pane.thread.id, pane.back) === 200) draw() }
  });
  on('me', () => { counts = {}; pane = null; picks = null; refreshCounts() });
  setInterval(() => { if (!document.hidden) refreshCounts() }, 60000);
  addEventListener('visibilitychange', () => { if (!document.hidden) refreshCounts() });
  refreshCounts();
}
export { refreshCounts as refreshTalk };
