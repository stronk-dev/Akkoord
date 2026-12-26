import { locale, t as uiText, tn, uiAttribute } from './i18n.ts';
import { t as msg } from './i18n.ts';
import { afspraakPath, setSongPath } from './afspraakpure.ts';
import { reviewRehearsal } from './rehearsallog.ts';
import { goneCopy, goneLine } from './goneinfo.ts';
import { prepChecks } from './moments.ts';
import { roleSummary } from './songroles.ts';
import { assignSong, practiceLater } from './prepare.ts';
import { suggestAgenda, orderAgenda, refreshTools, closeTools } from './agendatools.ts';
import { eventPath } from './destinations.ts';
// Rehearsal agenda ("Repetitie"): an ordered list of songs (optionally one
// section) and topics with a time box, on a planner rehearsal. Everyone edits
// it, before and during the rehearsal; "Nu bezig", checks and notes follow live
// on every device. A note on a song can go into the song text as "> note"
// (a normal song save, so a revision). Afterwards: a summary, and the open
// items move to the next rehearsal. Pure logic lives in agenda.ts.

import { $, esc, api, app, toast, arm, store, mascot, owner, on, full, may, band } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { ago, isoLocal } from './quorum.ts';
import { overlegCss } from './talkcss.ts';
import { composerHtml, bindComposer, sent } from './composer.ts';
import { deleteLater, deleting } from './undo.ts';
import { renderBody } from './convtext.ts';
import { replaceCodes } from './emoji.ts';
import { convCss } from './convcss.ts';
import type { MentionPerson } from './mentionfield.ts';
import {
  type AgendaDoc, type Item, type Op, newId, addItem, removeItem, patchItem, moveBeside, setCurrent, setDone, carryOver, summary,
  timeLeft, clock, isOpen, insertNote, sectionNames, revive, nextWeekDay,
} from './agenda.ts';

interface Ev { id: number; state: string; day: string; part: 'middag' | 'avond'; kind: string; start: string; place: string; note: string; setlist?: number; setlist_name?: string }
export interface Note {
  id: number; thread?: number; song?: number; song_title?: string; section?: string; event?: number; event_day?: string; item?: string;
  author: number; author_name: string; body: string; promoted?: number; created_at: number; edited_at?: number;
}
/** The last rehearsal before this one that had an agenda: the "vorige keer" line. */
interface Prev { event: Ev; items: number; done: number; moved: number; notes: number }
/** Open items of an earlier rehearsal that went to a rehearsal that was cancelled later (K19). */
interface Bounced { source: Ev; items: Item[]; notes: Record<string, Note[]> }
interface Agenda extends AgendaDoc { event: Ev; next?: Ev | null; pending?: Ev | null; returned?: number[]; notes: Note[]; updated_by: string; carried?: Record<string, Note[]>; prev?: Prev | null; bounced?: Bounced[] }
interface SongInfo { id: number; title: string; artist: string; key: string; status: string }

let ag: Agenda | null = null;
let requested=0;
let songs: SongInfo[] = [];
const bodies = new Map<number, string>(); // song id -> text, for section names
let base: Agenda | null = null; // the agenda as the server last had it
let queue: Op[] = [];            // my edits not saved yet, oldest first (ag = base + queue)
let stale = false;               // a live update came in while saving
let editingNote = 0, promoting = 0;
// The section picked in the open promote form: a redraw (a bandmate's note) draws it picked again.
let promoPick = '';
// Who a note may tag (W37): the band's members, whom the server tells of a mention in the item's thread.
let people: MentionPerson[] = [], peopleOf = '';
async function bandPeople(): Promise<MentionPerson[]> {
  if (peopleOf === owner()) return people;
  const r = await api<MentionPerson[]>('GET', '/api/members', undefined, true);
  if (r.ok && Array.isArray(r.j)) { people = r.j.map(p => ({ id: p.id, name: p.name, band: p.band, avatar: p.avatar })); peopleOf = owner() }
  return people;
}
const noteText = (body: string) => renderBody(body, people, app.me?.id ?? 0, replaceCodes);
const notePath = (id: number) => `/api/comments/${id}`;
/** A note's draft on this device: per rehearsal and agenda point (drafts.ts). */
const noteDraft = (item: string) => ({ kind: 'note' as const, id: `${ag?.event.id ?? 0}.${item}` });
let pendingDraw = false; // a live update waits until nobody is typing
let tick = 0;
const revived = new Set<string>(); // items back from a rehearsal that was cancelled after they were carried there
/** The agenda as the server sent it, with items carried to a cancelled rehearsal open again. */
function take(j: Agenda): Agenda {
  const r = revive(j, j.returned);
  for (const id of r.ids) revived.add(id);
  return r.doc;
}

const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(d + 'T12:00').toLocaleDateString(locale(), o);
const shortDay = (d: string) => fmtDay(d, { weekday: 'short', day: 'numeric', month: 'short' });
const songOf = (id?: number) => songs.find(s => s.id === id);
const title = (it: Item) => it.song ? songOf(it.song)?.title || uiText('uiLiedjes.liedje') : it.topic || '';
const visible = () => panel?.classList.contains('active') && !!panel.closest('#vRec.active, #vAfspraak.active');
/** Navigate inside the app (main.ts routes on popstate). */
export function goTo(url: string) { history.pushState(null, '', url); dispatchEvent(new PopStateEvent('popstate')) }

// ---------- data ----------
async function loadSongs() {
  const r = await api<SongInfo[]>('GET', '/api/songs');
  if (r.ok) songs = r.j;
}
async function loadBodies(ids: number[]) {
  const want = [...new Set(ids)].filter(id => !bodies.has(id));
  await Promise.all(want.map(async id => { const r = await api<{ body: string }>('GET', `/api/songs/${id}`); if (r.ok) bodies.set(id, r.j.body) }));
  return want.length > 0;
}
// Answers can come back out of order (a song save and a note's promotion
// each ask for the agenda again). Notes do not move the agenda's rev, so an
// older answer applied last would bring back a note as it was: keep the
// answer to the latest request that came back.
let loadSeq = 0, loadedSeq = 0;
async function loadAgenda(id: number) {
  const seq = ++loadSeq;
  const r = await api<Agenda>('GET', `/api/agenda/${id}`);
  if (id!==requested) return -1;
  if (!r.ok) return r.status;
  if (seq < loadedSeq) return 200;
  if(!base||base.rev<=r.j.rev){base = take(r.j); ag = shown(); loadedSeq = seq}
  return 200;
}
const shown = (): Agenda | null => base && queue.reduce((a, op) => ({ ...a, ...(op(a) ?? a) }), base);

/** Apply an edit now and save it (edits are saved one at a time, each on the
 *  rev it saw). On 409 the edit is re-applied on top of the current agenda. */
function apply(op: Op) {
  const next=ag&&op(ag);
  if (!next) return;
  if(next.items.length>100){toast(msg('runband.planLimit'));return}
  queue.push(op);
  ag = shown(); draw();
  if (queue.length === 1) flush();
}
async function flush() {
  const id = base?.event.id;
  while (queue.length && base && base.event.id === id) {
    const op = queue[0];
    let next = op(base);
    for (let i = 0; next && i < 4 && base?.event.id === id; i++) {
      const r = await api<any>('PUT', `/api/agenda/${id}`, { rev: base.rev, current: next.current, started: next.started, items: next.items });
      if (base?.event.id !== id||queue[0]!==op) return;
      if (r.ok) { if(base.rev<=r.j.rev)base = take(r.j); break }
      if (r.status !== 409) {
        toast(r.status ? msg('runband.planSave') : msg('runband.planOffline'), 6000, 'shake');
        queue = [];
        ag=base;
        draw(false);
        void refresh();
        return;
      }
      if(base.rev<=r.j.current.rev)base = take(r.j.current);
      next = op(base);
      if(next&&i===3)toast(msg('runband.planChanged'),6000,'shake');
    }
    queue.shift();
    ag = shown();
  }
  if (stale) { stale = false; refresh() } else draw(false);
}

async function refresh() {
  if (!ag) return;
  if (queue.length) { stale = true; return }
  const id = ag.event.id;
  const st = await loadAgenda(id);
  if(id!==requested)return;
  if (st === 404 || st === 403 || st === 401) { closeTools();ag = base = null; if (visible()) $('vReh').innerHTML = gone(); return }
  if(!ag)return;
  await loadBodies(ag!.items.flatMap(i => i.song ? [i.song] : []));
  draw(false);
}

// ---------- rendering ----------
// Inside a session page: the gone page's words (goneinfo.ts), in this panel.
const gone = () => `<div class="rwrap"><p>${esc(goneLine('rehearsal'))}</p><button data-a="back">${icon('back')} ${esc(goneCopy('rehearsal').backLabel)}</button></div>`;

/** A note found in search (/afspraak/5#n12, W38): marked on every redraw until the next tap. */
let landedNote = 0;
export function landNote(id: number) {
  landedNote = id;
  document.addEventListener('pointerdown', () => { landedNote = 0; for (const li of document.querySelectorAll('#vReh li[data-landed], .rnotes li[data-landed]')) li.removeAttribute('data-landed') }, { once: true });
}

function notesHtml(it: Item, compact = false) {
  const ns = ag!.notes.filter(n => n.item === it.id && !deleting(notePath(n.id)));
  if (!ns.length) return '';
  return `<ul class="rnotes">${ns.map(n => {
    const mine = n.author === app.me?.id;
    if (editingNote === n.id) return `<li><form class="rnedit" data-note="${n.id}">${composerHtml({ name: 't', max: 2000, value: n.body, placeholder: '', label: uiText('firstday.note') })}<button class="sm pri">${uiText('firstday.save')}</button><button type="button" class="sm" data-a="ncancel">${uiText('firstsub.cancel')}</button></form></li>`;
    const promo = it.song && !compact ? (n.promoted ? `<span class="small rin">${icon('check')} ${uiText('uiAgenda.inHetLiedje')}</span>`
      : promoting === n.id ? promoteForm(it, n) : `<button class="sm" data-a="promote" data-note="${n.id}" data-tip="${uiText('copy.addNote')}">${uiText('uiAgenda.alsNotitieInHetLiedje')}</button>`) : '';
    return `<li data-note="${n.id}"${n.id === landedNote ? ' data-landed' : ''}><span><b>${esc(n.author_name || '?')}</b> <span class="small">${esc(ago(Date.now() - n.created_at))}${n.edited_at ? `, ${uiText('copy.edited')}` : ''}</span></span>
      <span class="rntext cvbody">${noteText(n.body)}</span>
      ${compact ? '' : `<span class="row">${promo}${mine ? `<button class="sm" data-a="nedit" data-note="${n.id}">${icon('pencil')} ${uiText('firstchannel.edit')}</button><button class="sm" data-a="ndel" data-note="${n.id}">${uiText('firstday.delete')}</button>` : ''}</span>`}</li>`;
  }).join('')}</ul>`;
}
/** Under a carried-over item: the notes written under it at the rehearsal(s)
 *  it came from, folded, latest rehearsal first. Read only: they belong to
 *  that evening (and to the song's Overleg thread). */
function carriedHtml(it: Item) {
  const ns = it.from ? ag!.carried?.[it.id] ?? [] : [];
  if (!ns.length) return '';
  const last = ns[0].event_day;
  return `<details class="rprev" data-id="${esc(it.id)}"><summary>${uiText('uiAgenda.vorigeKeer')}${last ? ` · ${esc(shortDay(last))}` : ''} · ${tn('reh.notes', ns.length)}</summary>
    <ul class="rnotes">${ns.map(n => `<li data-note="${n.id}"${n.id === landedNote ? ' data-landed' : ''}><span><b>${esc(n.author_name || '?')}</b> <span class="small">${esc(n.event_day ? shortDay(n.event_day) : ago(Date.now() - n.created_at))}</span></span>
      <span class="rntext cvbody">${noteText(n.body)}</span></li>`).join('')}</ul></details>`;
}
/** Items of an earlier rehearsal that went to a rehearsal cancelled since:
 *  listed here, on the next confirmed rehearsal, with their notes (the latest
 *  rehearsal first), so nobody has to open the old session. One tap puts an
 *  item on this agenda and marks it moved here at the source (K19). */
function bouncedHtml() {
  const gs = (ag!.bounced ?? []).filter(g => g.items.length);
  if (!gs.length) return '';
  return `<section id="rBounced" class="rbounced" aria-label="${uiAttribute('uiAgenda.terugVanEenGeschrapteRepetitie')}">${gs.map(g => g.items.map(it => {
    const ns = g.notes?.[it.id] ?? [], key = `b${g.source.id}-${it.id}`;
    return `<div class="rbitem" data-src="${g.source.id}" data-id="${esc(it.id)}">
      <div class="rbhead"><span class="rbt"><b>${esc(title(it))}</b>${it.section ? ` · ${esc(it.section)}` : ''}</span>
      <span class="small rback">${uiText('uiAgenda.terugDieRepetitieGingNiet')}</span> <span class="small">${uiText('uiAgenda.van')} <a href="${afspraakPath(g.source.id, 'erna')}">${esc(shortDay(g.source.day))}</a></span>
      <button class="sm" data-a="takeback" data-src="${g.source.id}" data-id="${esc(it.id)}">${icon('plus')} ${msg('runband.planAdd')}</button></div>
      ${ns.length ? `<details class="rprev" data-id="${esc(key)}"><summary>${uiText('uiAgenda.notities2')} ${tn('reh.notes', ns.length)}</summary>
        <ul class="rnotes">${ns.map(n => `<li data-note="${n.id}"${n.id === landedNote ? ' data-landed' : ''}><span><b>${esc(n.author_name || '?')}</b> <span class="small">${esc(n.event_day ? shortDay(n.event_day) : ago(Date.now() - n.created_at))}</span></span>
        <span class="rntext cvbody">${noteText(n.body)}</span></li>`).join('')}</ul></details>` : ''}
    </div>`;
  }).join('')).join('')}</section>`;
}

/** Take a returned item onto this agenda (saved like any edit), then mark it
 *  moved here at the rehearsal it came from, so it is listed apart no more. */
async function takeBack(b: HTMLElement, src: number, id: string) {
  const g = base?.bounced?.find(x => x.source.id === src), it = g?.items.find(x => x.id === id);
  if (!ag || !base || !g || !it) return;
  b.setAttribute('disabled', '');
  const to = ag.event.id, sent: Item[] = [(({ moved: _, ...rest }) => rest)(it)];
  const c = carryOver(src, to);
  apply(c.to(sent));
  g.items = g.items.filter(x => x.id !== id);
  ag = shown(); draw();
  for (let i = 0; i < 4; i++) {
    const r = await api<Agenda>('GET', `/api/agenda/${src}`);
    if (!r.ok) break;
    const next = c.from(revive(r.j, r.j.returned).doc, sent);
    if (!next) break;
    const s = await api('PUT', `/api/agenda/${src}`, { rev: r.j.rev, current: next.current, started: next.started, items: next.items });
    if (s.ok || s.status !== 409) break;
  }
  if (ag?.event.id === to) void refresh();
}

/** One quiet line at the top: what the last rehearsal's Samenvatting said. */
function prevHtml() {
  const p = ag!.prev;
  if (!p?.items) return '';
  const bits = [uiText('reh.doneOf', { done: p.done, total: p.items }), p.moved ? tn('reh.moved', p.moved) : '', p.notes ? tn('reh.notes', p.notes) : ''].filter(Boolean);
  return `<p class="small rprevline" id="rPrev">${uiText('uiAgenda.vorigeKeer2')} <a href="${afspraakPath(p.event.id, 'erna')}">${esc(shortDay(p.event.day))}</a>: ${bits.join(' · ')}</p>`;
}
function promoteForm(it: Item, n: Note) {
  const secs = sectionNames(bodies.get(it.song!) ?? '');
  const pick = (promoting === n.id && promoPick) || n.section || it.section || '';
  return `<span class="row rprom" data-note="${n.id}"><label class="small">${uiText('align.section')} <select name="sec">${secs.length ? secs.map(s => `<option${s === pick ? ' selected' : ''}>${esc(s)}</option>`).join('') : `<option value="">${uiText('uiAgenda.geenSecties')}</option>`}</select></label>
    <button class="sm pri" data-a="doprom" data-note="${n.id}">${uiText('uiAgenda.invoegen')}</button><button class="sm" data-a="noprom">${uiText('firstsub.cancel')}</button></span>`;
}

function itemHtml(it: Item, i: number, n: number) {
  const a = ag!, cur = a.current === it.id;
  const secs = it.song ? sectionNames(bodies.get(it.song) ?? '') : [];
  const s = songOf(it.song);
  return `<li class="ritem${it.done ? ' done' : ''}${cur ? ' cur' : ''}${it.moved ? ' moved' : ''}" data-id="${esc(it.id)}">
    <button class="rchk" data-a="done" aria-pressed="${!!it.done}" aria-label="${it.done ? uiText('uiAgenda.nietMeerAfgevinkt') : uiText('uiAgenda.afvinken')}: ${esc(title(it))}" data-tip="${uiAttribute('uiAgenda.afvinkenAlsGedaan')}">${icon('check')}</button>
    <div class="rmain">
      <div class="ritemHead"><div class="rtitle">${it.song ? `${s ? `<i class="dot st-${s.status}"></i>` : ''}<a href="/liedjes/${it.song}${it.section ? `?oefen=${encodeURIComponent(it.section)}` : ''}">${esc(title(it))}</a>` : `<b>${esc(title(it))}</b>`}
        ${it.section ? `<span class="rsec">${esc(it.section)}</span>` : ''}
        ${it.minutes ? `<span class="small">${it.minutes} min</span>` : ''}
        ${cur ? `<span class="rnow">${icon('play')} ${uiText('uiAgenda.nuBezig')}</span>` : ''}
        ${it.from ? `<span class="small">${uiText('reh.carried')}</span>` : ''}${it.moved ? `<span class="small">${uiText('uiLiedjes.naar2')} ${a.next?.id === it.moved ? esc(shortDay(a.next.day)) : uiText('uiAgenda.volgendeRepetitie')}</span>` : ''}${!it.moved && !it.done && revived.has(it.id) ? `<span class="small rback">${uiText('uiAgenda.terugDieRepetitieGingNiet')}</span>` : ''}</div>
        ${!cur ? `<button class="sm" data-a="now" data-tip="${uiAttribute('uiAgenda.iedereenZietWaarJullieMee')}">${icon('play')} ${msg('daypanel.now')}</button>` : ''}
        <button class="sm" data-a="configure" aria-label="${uiAttribute('uiAgenda.wijzig')} ${esc(title(it))}" aria-controls="re-edit-${esc(it.id)}" aria-expanded="false" data-tip="${msg('runband.planEdit')}">${icon('pencil')}</button>
      </div>
      <div class="row rctl" id="re-edit-${esc(it.id)}" hidden>
        ${it.song ? `<select data-f="section" aria-label="${uiAttribute('align.section')}"><option value="">${uiText('uiLiedjes.heleLiedje')}</option>${secs.map(x => `<option${x === it.section ? ' selected' : ''}>${esc(x)}</option>`).join('')}${it.section && !secs.includes(it.section) ? `<option selected>${esc(it.section)}</option>` : ''}</select>` : ''}
        <label class="small rmin">min <input type="number" data-f="minutes" min="0" max="240" step="5" value="${it.minutes ?? ''}" aria-label="${uiAttribute('setlist.minutes')}"></label>
        <button class="sm" data-a="up" aria-label="${uiAttribute('setlist.up')}" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button><button class="sm" data-a="down" aria-label="${uiAttribute('setlist.down')}" ${i === n - 1 ? 'disabled' : ''}>${icon('down')}</button>
        <button class="sm" data-a="del" aria-label="${msg('runband.planRemove')}" data-tip="${msg('runband.planRemove')}">${icon('x')}</button>
      </div>
      ${it.song ? `<div class="jlinks">
        <a href="/oefenen?bron=song:${it.song}${it.section ? '&sectie='+encodeURIComponent(it.section) : ''}&oefening=reeks" class="btn sm">${icon('repeat')} ${uiText('rail.oefenen')}</a>
        <button class="sm" data-a="work">${uiText('songs.workLabel')}</button>
        ${may('beheer') ? `<button class="sm" data-a="assign">${uiText('context.assign')}</button>` : ''}
      </div>` : ''}
      ${carriedHtml(it)}
      ${notesHtml(it)}
      <form class="rnote" data-id="${esc(it.id)}">${composerHtml({ name: 't', max: 2000, placeholder: uiText('uiAgenda.notitie'), label: `${uiText('uiAgenda.notitieBij')} ${title(it)}`, describedby: `rnWho-${it.id}` })}<span class="small rnwho" id="rnWho-${esc(it.id)}">${uiText('whoSees.band')}</span><button class="sm">${uiText('firstbook.add')}</button></form>
    </div></li>`;
}

function nowHtml() {
  const a = ag!, it = a.items.find(i => i.id === a.current);
  if (!it) return `<div class="rnowbar idle"><span class="small">${msg('daypanel.start')}</span></div>`;
  const left = timeLeft(a, Date.now());
  return `<div class="rnowbar"><span>${icon('play')} <b>${uiText('uiAgenda.nuBezig2')}</b> ${esc(title(it))}${it.section ? ` · ${esc(it.section)}` : ''}</span>
    <span id="rLeft" class="rleft${left !== null && left < 0 ? ' over' : ''}">${left === null ? '' : left < 0 ? `${clock(-left)} ${uiText('uiAgenda.overTijd')}` : uiText('copy.timeLeft', {time: clock(left)})}</span>
    <span class="sp"></span><button class="sm pri" data-a="next" data-id="${esc(it.id)}">${icon('check')} ${msg('runband.planNext')}</button><button class="sm" data-a="stop">${uiText('uiOpnames.stop')}</button></div>`;
}

function summaryHtml() {
  const a = ag!, s = summary(a), past = a.event.day < isoLocal(new Date());
  const line = (it: Item) => `<li><b>${esc(title(it))}</b>${it.section ? ` · ${esc(it.section)}` : ''}${notesHtml(it, true)}</li>`;
  const block = (h: string, xs: Item[]) => xs.length ? `<h3>${h} <span class="small">${xs.length}</span></h3><ul class="rsl">${xs.map(line).join('')}</ul>` : '';
  const loose = a.notes.filter(n => !a.items.some(i => i.id === n.item) && !deleting(notePath(n.id)));
  const completed = s.done.some(it => it.song && !it.moved);
  return `<details class="rsum" id="rSum"${(past || completed && !s.open.length) ? ' open' : ''}><summary>${msg('daypanel.summary')}</summary>
    <p class="small">${uiText('reh.doneOf', { done: s.done.length, total: a.items.length })}${s.planned ? ` · ${uiText('reh.minutesOf', { done: s.doneMinutes, planned: s.planned })}` : ''} · ${tn('reh.notes', a.notes.filter(n => !deleting(notePath(n.id))).length)}</p>
    ${completed && a.event.state === 'bevestigd' ? `<button class="sm" data-a="reconcile">${icon('check')} ${uiText('uiAgenda.vergelijkMetGespeeld')}</button>` : ''}
    ${block(uiText('firstscene.done'), s.done)}${block(uiText('talk.openVotes'), s.open)}${block(uiText('reh.movedHead'), s.moved)}
    ${loose.length ? `<h3>${uiText('uiAgenda.losseNotities')}</h3><ul class="rsl">${loose.map(n => `<li><span class="cvbody">${noteText(n.body)}</span> <span class="small">${esc(n.author_name)}</span></li>`).join('')}</ul>` : ''}
    ${s.open.length ? carryHtml(a, s.open.length) : ''}
  </details>`;
}

/** Carrying open items over: only to the next confirmed rehearsal. Without
 *  one, a link to plan it (the day a week on, the same part of the day) and,
 *  when a proposed one comes first, a link to confirm that one. */
function carryHtml(a: Agenda, open: number) {
  const back = a.items.some(i => revived.has(i.id) && isOpen(i)) ? `<p class="small">${icon('info')} ${uiText('uiAgenda.eenRepetitieWaarPuntenNaartoe')}</p>` : '';
  const pending = a.pending && (!a.next || a.pending.day < a.next.day)
    ? `<p class="small" id="rPending">${uiText('uiAgenda.deRepetitieVan')} ${esc(fmtDay(a.pending.day))} ${uiText('uiAgenda.isNog')} ${a.pending.state === 'optie' ? uiText('uiAgenda.eenOptie') : uiText('uiAgenda.eenVoorstel')}${uiText('uiAgenda.puntenGaanPasMeeAls')} <a href="${eventPath(a.pending.day, a.pending.id)}">${uiText('uiAgenda.bekijkInDeAgenda')}</a></p>` : '';
  if (a.next) return `${back}<button class="pri" data-a="carry">${icon('right')} ${uiText('uiAgenda.naarVolgendeRepetitie')}${esc(shortDay(a.next.day))})</button>
      <p class="small">${esc(msg('runband.planCarry',{n:open,day:fmtDay(a.next.day)}))}.</p>${pending}`;
  const day = nextWeekDay(a.event.day, isoLocal(new Date()));
  return `${back}<p class="small">${tn('uiAgenda.openPuntenDoorschuiven', open)}</p>
      <a class="btn sm" id="rPlanNext" href="/planner/${day.slice(0, 7)}?dag=${day}&amp;plannen=${a.event.part}">${icon('calendar')} ${uiText('uiAgenda.planDeVolgendeRepetitie')}</a>${pending}`;
}

/** force=false (a live update): don't yank an input from under someone typing; redraw when they leave it. */
function draw(force = true) {
  if (!visible()) return;
  const v = $('vReh');
  if (!ag) { closeTools(); v.innerHTML = gone(); return }
  refreshTools();
  const f = document.activeElement as HTMLInputElement | null;
  const busy = f && v.contains(f) && f.matches('input,select,textarea');
  if (!force && busy && (f.value || f.tagName === 'SELECT')) { pendingDraw = true; return }
  pendingDraw = false;
  // An empty field keeps its focus over the redraw.
  const refocus = busy ? f.id ? `#${f.id}` : f.closest<HTMLElement>('.rnote') ? `.rnote[data-id="${CSS.escape(f.closest<HTMLElement>('.rnote')!.dataset.id!)}"] textarea` : '' : '';
  const a = ag, n = a.items.length;
  const notes=[...v.querySelectorAll<HTMLTextAreaElement>('.rnote textarea,.rnedit textarea')].filter(el=>el.value&&!el.disabled)
    .map(el=>[el.form?.className==='rnote'?`.rnote[data-id="${CSS.escape(el.form!.dataset.id!)}"] textarea`:`.rnedit[data-note="${el.form!.dataset.note}"] textarea`,el.value] as const);
  const editing = new Set([...v.querySelectorAll<HTMLElement>('.ritem:has([data-a=configure][aria-expanded=true])')].map(row => row.dataset.id));
  const expanded=v.querySelector<HTMLDetailsElement>('#rSum')?.open;
  const unfolded=new Set([...v.querySelectorAll<HTMLDetailsElement>('.rprev[open]')].map(d=>d.dataset.id));
  const focused=f?.closest<HTMLElement>('.ritem');
  const action=f?.dataset.a;
  const activeId=focused?.dataset.id;
  const keep = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
  const keepAdd = keep('rAdd'), keepTopic = keep('rTopic');
  v.innerHTML = `<div class="rwrap">
    <div id="rRoles"></div><div id="rPrep"></div>
    <div class="rAgendaHead"><h3>${msg('runband.plan')}</h3>
      <button class="sm" data-a="suggest" aria-haspopup="dialog" aria-label="${esc(msg('daypanel.suggest'))}">${icon('bulb')} ${msg('setlist.suggest')}</button>
      ${n>1?`<button class="sm" data-a="order" aria-haspopup="dialog">${icon('list')} ${msg('setlist.order')}</button>`:''}</div>
    ${prevHtml()}
    ${bouncedHtml()}
    ${n > 1 ? `<div class="rehProgress small"><progress max="${n}" value="${summary(a).done.length}" aria-label="${msg('runband.planChecked')}"></progress>${msg('firstday.done',{done:summary(a).done.length,total:n})}</div>` : ''}
    ${nowHtml()}
    ${!n && a.event.setlist ? `<button class="primary" data-a="from-set">${icon('list')} ${uiText('uiAgenda.liedjesUit')} ${esc(a.event.setlist_name || uiText('uiAgenda.deSetlijst'))} ${uiText('uiAgenda.toevoegen3')}</button>` : ''}
    <ol class="ritems">${a.items.map((it, i) => itemHtml(it, i, n)).join('') || `<li class="small pad">${msg('daypanel.empty')}</li>`}</ol>
    <p class="small">${a.items.length ? `${a.items.reduce((t, i) => t + (i.minutes ?? 0), 0)} min gepland · ` : ''}${a.rev ? esc(msg('daypanel.updated',{name:a.updated_by || '?'})) : msg('daypanel.unsaved')}</p>
    <div class="radd">
      <div class="lsearch"><input id="rAdd" placeholder="${esc(msg('daypanel.search'))}" autocomplete="off" aria-label="${esc(msg('songs.addLabel'))}" value="${esc(keepAdd)}"><div id="rAddRes" class="lres" hidden></div></div>
      <form id="rTopicF" class="row"><input id="rTopic" maxlength="200" placeholder="${esc(msg('daypanel.topic'))}…" aria-label="${esc(msg('daypanel.topic'))}" value="${esc(keepTopic)}"><button>${icon('plus')} ${msg('daypanel.topic')}</button></form>
    </div>
    ${summaryHtml()}
  </div>`;
  if(a.event.setlist||a.items.some(i=>i.song))roleSummary($('rRoles'),0,a.event.id);
  void prepChecks($('rPrep'),a.event.id);
  for (const row of v.querySelectorAll<HTMLElement>('.ritem')) {
    if (editing.has(row.dataset.id)) setConfig(row, true);
  }
  if(expanded!==undefined)$<HTMLDetailsElement>('rSum').open=expanded;
  // Afronden and the agenda load independently and stay in sync on live edits.
  const signature = [a.event.id, a.items.filter(isOpen).length, a.next?.id, a.next?.day].join('/');
  if (v.dataset.wrap !== signature) {
    v.dataset.wrap = signature;
    v.dispatchEvent(new Event('rehearsalwrap', { bubbles: true }));
  }
  for(const d of v.querySelectorAll<HTMLDetailsElement>('.rprev'))if(unfolded.has(d.dataset.id))d.open=true;
  for(const [selector,value] of notes){
    const input=v.querySelector<HTMLTextAreaElement>(selector);
    if(input)input.value=value;
  }
  // One composer (W37): each note field keeps its draft on this device, tags the band, grows; Enter adds the note.
  for (const ta of v.querySelectorAll<HTMLTextAreaElement>('.rnote textarea')) bindComposer(ta, { draft: noteDraft(ta.form!.dataset.id!), people: bandPeople, me: () => app.me?.id ?? 0, enterSends: true });
  for (const ta of v.querySelectorAll<HTMLTextAreaElement>('.rnedit textarea')) bindComposer(ta, { people: bandPeople, me: () => app.me?.id ?? 0, edit: true, enterSends: true });
  if (refocus) v.querySelector<HTMLElement>(refocus)?.focus({preventScroll:true});
  if(action&&activeId){
    const row=v.querySelector<HTMLElement>(`.ritem[data-id="${CSS.escape(activeId)}"]`);
    const focus=row?.querySelector<HTMLElement>(`[data-a="${CSS.escape(action)}"]:enabled`)??row?.querySelector<HTMLElement>('[data-a=configure]');
    focus?.focus({preventScroll:true});
    if(force&&(action==='up'||action==='down'))focus?.scrollIntoView({block:'nearest'});
  }
}
function drawResults() {
  const inp = document.getElementById('rAdd') as HTMLInputElement | null, box = document.getElementById('rAddRes');
  if (!inp || !box) return;
  const q = inp.value.trim().toLowerCase();
  const res = songs.filter(s => !q || (s.title + ' ' + s.artist).toLowerCase().includes(q))
    .sort((a, b) => (+(b.status === 'oefenen') - +(a.status === 'oefenen')) || a.title.localeCompare(b.title, 'nl')).slice(0, 10);
  box.hidden = !res.length || document.activeElement !== inp;
  box.innerHTML = res.map((s, i) => `<button type="button" data-add="${s.id}" class="${i === 0 ? 'on' : ''}"><i class="dot st-${s.status}"></i><b>${esc(s.title || uiText('firstday.untitled'))}</b><span class="small">${esc([s.artist, s.key].filter(Boolean).join(' · '))}${ag?.items.some(it => it.song === s.id && isOpen(it)) ? ` ${uiText('uiAgenda.staatErAlOp')}` : ''}</span></button>`).join('');
}
// Agendas contain songs, not gig-specific arrangements. Repeats are
// intentional. If someone filled the agenda while we were saving, a 409
// replay must not insert the whole set again.
async function addLinkedSet(button: HTMLButtonElement) {
  const event = ag?.event;
  if (!event?.setlist || ag?.items.length || button.disabled) return;
  button.disabled = true;
  const r = await api<{ items: { song?: number; break?: boolean }[] }>('GET', '/api/setlists/' + event.setlist);
  button.disabled = false;
  if (!visible() || ag?.event.id !== event.id || ag.event.setlist !== event.setlist || ag.items.length) return;
  if (!r.ok) return toast(uiText('uiAgenda.deSetlijstKonNietWorden'));
  const ids = r.j.items.flatMap(it => it.song && !it.break && songOf(it.song) ? [it.song] : []);
  if (!ids.length) return toast(uiText('uiAgenda.geenBeschikbareLiedjesInDeze'));
  if (ids.length > 100) return toast(msg('runband.planLong'));
  const items = ids.map(song => ({ id: newId(), song }));
  apply(a => a.items.length || (a as Agenda).event.setlist !== event.setlist ? null : { ...a, items });
  if (await loadBodies(ids) && ag?.event.id === event.id) draw(false);
}

async function addSong(id: number) {
  apply(addItem({ id: newId(), song: id }));
  const inp = document.getElementById('rAdd') as HTMLInputElement | null;
  if (inp) { inp.value = ''; inp.focus() }
  if (await loadBodies([id])) draw(false);
}

// ---------- notes ----------
async function addNote(itemId: string, text: string) {
  if (!ag || !text.trim()) return;
  const it = ag.items.find(i => i.id === itemId);
  const r = await api<Note>('POST', `/api/agenda/${ag.event.id}/notes`, { item: itemId, song: it?.song ?? 0, section: it?.section ?? '', text });
  if (!r.ok) { toast(uiText('uiAgenda.notitieOpslaanLukteNiet'), 5000, 'shake'); return false }
  base!.notes.push(r.j); ag = shown();
  return true;
}

/** "Als notitie in het liedje": open the song text, put "> note" under the
 *  chosen section, save on the base revision. A conflict goes through the
 *  songs view's normal conflict choice (the edit waits there as a draft). */
export async function promote(n: Note, section: string, version?: number): Promise<boolean> {
  if (!n.song) return false;
  const id = version || n.song, url = `/api/songs/${id}`;
  const draft = `akkoord.songs.draft.${band()}.${owner()}.${id}`;
  const r = await api<{ body: string; rev: number; version_of?: number }>('GET', url);
  if (!r.ok || (version ? r.j.version_of !== n.song : r.j.version_of)) { toast(r.status ? uiText('uiAgenda.liedjeNietGevonden') : uiText('uiAgenda.geenVerbinding'), 5000, 'shake'); return false }
  const body = insertNote(r.j.body, section, n.body);
  if (body === r.j.body) return false;
  const s = await api<{ rev: number; body: string }>('PUT', url, { body, base: r.j.rev });
  if (s.ok) {
    if (!version) bodies.set(n.song, body);
    const p = await api<Note>('POST', `/api/comments/${n.id}/promoted`, { rev: s.j.rev });
    if (p.ok) { Object.assign(n, p.j); const cur = ag?.notes.find(x => x.id === n.id); if (cur && cur !== n) Object.assign(cur, p.j) }
    toast(`${uiText('uiAgenda.in')}${songOf(n.song)?.title || n.song_title || uiText('uiLiedjes.hetLiedje')}${uiText('uiAgenda.gezetAlsNotitie')}`, 5000, 'nod');
    return true;
  }
  if (s.status === 409) {
    store(draft, { body, base: r.j.rev, t: Date.now() });
    toast(uiText('uiAgenda.hetLiedjeIsNetDoor'), 7000, 'shake');
    goTo(setSongPath(n.song, version));
    return false;
  }
  toast(s.status ? uiText('uiAgenda.opslaanInHetLiedjeLukte') : uiText('uiAgenda.geenVerbindingNietInHet'), 6000, 'shake');
  return false;
}

// ---------- planner hook: the agenda inside the day inspector ----------
// The same agenda stays attached while the recording player redraws.
let panel:HTMLElement;
export const rehearsalPanel=()=>panel;

// ---------- view ----------
export const rehearsalBusy=()=>!!(queue.length||editingNote||promoting);
export async function showRehearsal(id: number) {
  overlegCss(); convCss(); // notes show mentions as the conversation does
  // Names only change how a note with an @ reads: redraw for those alone, so the page does not reflow under the reader.
  void bandPeople().then(() => { if (ag && visible() && [...ag.notes, ...Object.values(ag.carried ?? {}).flat()].some(n => n.body.includes('@'))) draw() });
  requested=id;
  closeTools();
  const v = $('vReh');
  if (!app.me) { v.innerHTML = `<div class="rwrap"><p>${uiText('uiAgenda.logInBijJeBand')}</p></div>`; return }
  if (ag?.event.id !== id) { ag = base = null; queue = []; editingNote = 0; promoting = 0; revived.clear(); v.innerHTML = `<div class="rwrap"><p class="small">${uiText('firstguide.loading')}</p></div>` }
  await loadSongs();
  if(requested!==id)return;
  const st = await loadAgenda(id);
  if(requested!==id)return;
  if (st !== 200) { ag = base = null; v.innerHTML = gone(); return }
  draw(false);
  if (await loadBodies(ag!.items.flatMap(i => i.song ? [i.song] : []))) draw(false);
}

export function initRehearsal() {
  const v = document.createElement('div');
  v.id = 'vReh'; panel=v;
  let who=owner();
  on('me',()=>{
    if(owner()===who&&full())return;
    closeTools();
    who=owner();requested=0;
    ag=base=null;queue=[];bodies.clear();songs=[];editingNote=promoting=0;revived.clear();
    v.replaceChildren();
  });
  v.addEventListener('click', onClick);
  v.addEventListener('change', onChange);
  v.addEventListener('submit', onSubmit);
  v.addEventListener('input', e => { if ((e.target as HTMLElement).id === 'rAdd') drawResults() });
  v.addEventListener('focusin', e => { if ((e.target as HTMLElement).id === 'rAdd') drawResults() });
  v.addEventListener('focusout', () => setTimeout(() => {
    const box = document.getElementById('rAddRes');
    if (box && document.activeElement?.id !== 'rAdd') box.hidden = true;
    if (pendingDraw && !document.activeElement?.matches('#vReh input,#vReh select')) draw()
  }, 150));
  v.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('#rAddRes')) e.preventDefault() });
  v.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    if (t.id !== 'rAdd') return;
    const btns = [...document.querySelectorAll<HTMLElement>('#rAddRes [data-add]')], i = btns.findIndex(b => b.classList.contains('on'));
    if (btns.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const j = (i + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length;
      btns.forEach((b, k) => b.classList.toggle('on', k === j));
      btns[j].scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'Enter' && btns[i]) { e.preventDefault(); addSong(+btns[i].dataset.add!) }
  });
  // The countdown of the current item.
  tick = window.setInterval(() => {
    const el = document.getElementById('rLeft');
    if (!el || !ag || document.hidden) return;
    const left = timeLeft(ag, Date.now());
    el.textContent = left === null ? '' : left < 0 ? `${clock(-left)} ${uiText('uiAgenda.overTijd')}` : uiText('copy.timeLeft', {time: clock(left)});
    el.classList.toggle('over', left !== null && left < 0);
  }, 1000);
  onLive(e => {
    if (e.type !== 'changed' || !ag || !visible()) return;
    if (e.topic === 'agenda' && e.path?.startsWith(`/api/agenda/${ag.event.id}`) || e.topic === 'talk' || e.topic === 'planner') refresh();
    if (e.topic === 'songs') { bodies.clear(); loadSongs().then(refresh) }
  });
  addEventListener('visibilitychange', () => { if (!document.hidden && visible()) refresh() });
}

const tools={
  current:()=>ag?.current??'',items:()=>ag?.items??[],title,hasSong:(id:number)=>!!songOf(id),apply,
  load:async(ids:number[])=>{if(await loadBodies(ids))draw(false)},
};
function setConfig(row: HTMLElement, open: boolean) {
  row.querySelector('[data-a=configure]')!.setAttribute('aria-expanded', String(open));
  row.querySelector<HTMLElement>('.rctl')!.hidden = !open;
}

function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement;
  const add = t.closest<HTMLElement>('[data-add]');
  if (add) { addSong(+add.dataset.add!); return }
  const b = t.closest<HTMLElement>('[data-a]');
  if (b?.dataset.a === 'back') { goTo(ag ? eventPath(ag.event.day, ag.event.id) : '/planner'); return }
  if (!b || !ag) return;
  const id = b.closest<HTMLElement>('[data-id]')?.dataset.id ?? '';
  const i = ag.items.findIndex(x => x.id === id), it = ag.items[i];
  const note = ag.notes.find(n => n.id === +(b.dataset.note ?? 0));
  const now = Date.now();
  switch (b.dataset.a) {
    case 'configure': setConfig(b.closest<HTMLElement>('.ritem')!, b.getAttribute('aria-expanded') !== 'true'); break;
    case 'reconcile':
      if (queue.length) toast(msg('runband.planWait'));
      else void reviewRehearsal({ ...ag.event, kind: 'repetitie' });
      break;
    case 'work': document.getElementById('rAdd')?.blur(); if (it?.song) void practiceLater(it.song,it.section); break;
    case 'assign': if (it?.song) void assignSong(it.song,title(it)); break;
    case 'done': if (it) { apply(setDone(id, !it.done, now)); if (!it.done) mascot('nod') } break;
    case 'now': if (it) apply(setCurrent(ag.current === id ? '' : id, now)); break;
    case 'next': apply(setDone(b.dataset.id!, true, now)); mascot('nod'); break;
    case 'stop': apply(setCurrent('', now)); break;
    case 'from-set': void addLinkedSet(b as HTMLButtonElement); break;
    case 'suggest': void suggestAgenda(tools); break;
    case 'order': orderAgenda(tools); break;
    case 'up': if(i>0)apply(moveBeside(id,ag.items[i-1].id,false)); break;
    case 'down': if(it&&i+1<ag.items.length)apply(moveBeside(id,ag.items[i+1].id,true)); break;
    case 'del': arm(b, uiText('setlist.really'), () => apply(removeItem(id))); break;
    case 'nedit': if (note) { editingNote = note.id; draw(); document.querySelector<HTMLTextAreaElement>('.rnedit textarea')?.focus() } break;
    case 'ncancel': editingNote = 0; draw(); break;
    // At once, with a moment to take it back (W37): the agenda leaves the note out meanwhile.
    case 'ndel': if (note) deleteLater({
      path: notePath(note.id), label: uiText('undo.noteDeleted'),
      hide: () => draw(true), restore: () => draw(true),
      done: ok => { if (ok && base) { base.notes = base.notes.filter(n => n.id !== note.id); ag = shown(); draw(true) } },
    }); break;
    case 'promote': if (note && it?.song) { promoting = note.id; promoPick = ''; loadBodies([it.song]).then(draw); draw() } break;
    case 'noprom': promoting = 0; draw(); break;
    case 'doprom': if (note) {
      const sec = b.closest('.rprom')?.querySelector<HTMLSelectElement>('select')?.value ?? '';
      b.setAttribute('disabled', '');
      // Read the agenda again after the promotion: an answer to a request
      // made while it was saved must not be the last word.
      promote(note, sec).then(ok => { promoting = 0; draw(); if (ok) void refresh() });
    } break;
    case 'carry': carry(b); break;
    case 'takeback': void takeBack(b, +b.dataset.src!, b.dataset.id!); break;
  }
}

/** Share the agenda's actual action with the checklist of this same appointment. */
export function rehearsalWrap(event: number) {
  if (!visible() || ag?.event.id !== event || requested !== event) return;
  const button = panel?.querySelector<HTMLButtonElement>('#rSum [data-a=carry]');
  const plan = panel?.querySelector<HTMLAnchorElement>('#rPlanNext');
  return {
    count: ag.items.filter(isOpen).length,
    // What Afronden says once the open points went on (C16): how many, and to which day.
    carried: ag.next ? ag.items.filter(i => !i.done && i.moved === ag!.next!.id).length : 0,
    nextDay: ag.next ? shortDay(ag.next.day) : '',
    plan: plan?.getAttribute('href'),
    next: button?.textContent?.trim(),
    move: async () => {
      if (button?.isConnected && !button.disabled && visible() && ag?.event.id === event) await carry(button);
    },
  };
}

async function carry(b: HTMLElement) {
  if (!ag?.next) return;
  b.setAttribute('disabled', '');
  const from = ag.event.id, to = ag.next.id, open = ag.items.filter(isOpen);
  const c = carryOver(from, to);
  // First the next agenda (rev + 409 retry), then mark them here.
  const r = await api<Agenda>('GET', `/api/agenda/${to}`);
  let target=r.ok?r.j:null, copied=false;
  for(let i=0;i<4&&target&&ag?.event.id===from;i++){
    const next=c.to(open)(target);
    if(!next){copied=true;break}
    if(next.items.length>100)break;
    const s=await api<any>('PUT', `/api/agenda/${to}`, {rev:target.rev,current:next.current,started:next.started,items:next.items});
    if(s.ok){copied=true;break}
    if(s.status!==409)break;
    target=s.j.current;
  }
  if(ag?.event.id!==from)return;
  if(!copied){toast(msg('runband.planFail'),5000,'shake');b.removeAttribute('disabled');return}
  apply(a=>c.from(a,open));
  toast(msg('runband.planMoved',{n:open.length}),5000,'nod');
}

function onChange(e: Event) {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  if (t instanceof HTMLSelectElement && t.name === 'sec' && t.closest('.rprom')) { promoPick = t.value; return }
  const id = t.closest<HTMLElement>('[data-id]')?.dataset.id;
  if (!id || !ag) return;
  if (t.dataset.f === 'minutes') { const m = Math.max(0, Math.min(240, Math.round(+t.value || 0))); apply(patchItem(id, { minutes: m || undefined })) }
  if (t.dataset.f === 'section') apply(patchItem(id, { section: t.value || undefined }));
}

async function onSubmit(e: SubmitEvent) {
  const f = e.target as HTMLFormElement;
  e.preventDefault();
  if (!ag) return;
  if (f.id === 'rTopicF') {
    const inp = f.querySelector<HTMLInputElement>('#rTopic')!, v = inp.value.trim();
    if (!v) return;
    inp.value = '';
    apply(addItem({ id: newId(), topic: v }));
    document.getElementById('rTopic')?.focus();
    return;
  }
  const inp = f.querySelector<HTMLTextAreaElement>('[name=t]');
  if (!inp) return;
  const text = inp.value.trim();
  if (f.classList.contains('rnote')) {
    if (!text) return;
    inp.disabled = true;
    const ok = await addNote(f.dataset.id!, text);
    inp.disabled = false;
    if (ok) { sent(inp, noteDraft(f.dataset.id!)); draw(); document.querySelector<HTMLTextAreaElement>(`.rnote[data-id="${CSS.escape(f.dataset.id!)}"] textarea`)?.focus() }
  }
  if (f.classList.contains('rnedit')) {
    const id = +f.dataset.note!;
    if (!text) return;
    const r = await api<Note>('PUT', `/api/comments/${id}`, { text });
    if (!r.ok) { toast(uiText('firstday.failedSave')); return }
    const n = ag.notes.find(x => x.id === id); if (n) Object.assign(n, r.j);
    editingNote = 0; draw();
  }
}
