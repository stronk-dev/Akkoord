import { reviewRehearsal } from './rehearsallog.ts';
import { dayRecordings } from './recordings.ts';
import { prepChecks } from './moments.ts';
import { roleSummary } from './songroles.ts';
import { discuss } from './overleg.ts';
import { assignSong, practiceLater } from './prepare.ts';
import { suggestAgenda, orderAgenda, refreshTools, closeTools } from './agendatools.ts';
import { eventPath } from './destinations.ts';
// Rehearsal agenda ("Repetitie"): an ordered list of songs (optionally one
// section) and topics with a time box, on a planner rehearsal. Everyone edits
// it, before and during the rehearsal; "Nu bezig", checks and notes follow live
// on every device. A note on a song can go into the song text as "> note"
// (a normal song save, so a revision). Afterwards: a summary, and the open
// items move to the next rehearsal. Pure logic lives in agenda.ts.

import { $, esc, api, app, toast, arm, store, mascot, tier, owner, on, full } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { ago, isoLocal } from './quorum.ts';
import { overlegCss } from './talkcss.ts';
import {
  type AgendaDoc, type Item, type Op, newId, addItem, removeItem, patchItem, moveBeside, setCurrent, setDone, carryOver, summary,
  timeLeft, clock, isOpen, insertNote, sectionNames,
} from './agenda.ts';

interface Ev { id: number; state: string; day: string; part: 'middag' | 'avond'; kind: string; start: string; place: string; note: string; setlist?: number; setlist_name?: string }
export interface Note {
  id: number; thread?: number; song?: number; song_title?: string; section?: string; event?: number; event_day?: string; item?: string;
  author: number; author_name: string; body: string; promoted?: number; created_at: number; edited_at?: number;
}
interface Agenda extends AgendaDoc { event: Ev; next?: Ev | null; notes: Note[]; updated_by: string }
interface SongInfo { id: number; title: string; artist: string; key: string; status: string }

let ag: Agenda | null = null;
let requested=0;
let songs: SongInfo[] = [];
const bodies = new Map<number, string>(); // song id -> text, for section names
let base: Agenda | null = null; // the agenda as the server last had it
let queue: Op[] = [];            // my edits not saved yet, oldest first (ag = base + queue)
let stale = false;               // a live update came in while saving
let editingNote = 0, promoting = 0;
let pendingDraw = false; // a live update waits until nobody is typing
let tick = 0;

const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', o);
const shortDay = (d: string) => fmtDay(d, { weekday: 'short', day: 'numeric', month: 'short' });
const songOf = (id?: number) => songs.find(s => s.id === id);
const title = (it: Item) => it.song ? songOf(it.song)?.title || 'Liedje' : it.topic || '';
const visible = () => $('vReh')?.classList.contains('active');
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
async function loadAgenda(id: number) {
  const r = await api<Agenda>('GET', `/api/agenda/${id}`);
  if (id!==requested) return -1;
  if (!r.ok) return r.status;
  if(!base||base.rev<=r.j.rev){base = r.j; ag = shown()}
  return 200;
}
const shown = (): Agenda | null => base && queue.reduce((a, op) => ({ ...a, ...(op(a) ?? a) }), base);

/** Apply an edit now and save it (edits are saved one at a time, each on the
 *  rev it saw). On 409 the edit is re-applied on top of the current agenda. */
function apply(op: Op) {
  const next=ag&&op(ag);
  if (!next) return;
  if(next.items.length>100){toast('Er passen maximaal 100 punten op de agenda.');return}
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
      if (r.ok) { if(base.rev<=r.j.rev)base = r.j; break }
      if (r.status !== 409) {
        toast(r.status ? 'Opslaan van de agenda lukte niet.' : 'Geen verbinding: de agenda is niet opgeslagen.', 6000, 'shake');
        queue = [];
        ag=base;
        draw(false);
        void refresh();
        return;
      }
      if(base.rev<=r.j.current.rev)base = r.j.current;
      next = op(base);
      if(next&&i===3)toast('De agenda verandert te snel. Controleer je laatste wijziging.',6000,'shake');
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
const gone = () => `<div class="rwrap"><p>Deze repetitie bestaat niet (meer).</p><button data-a="back">${icon('back')} Naar de planner</button></div>`;

function eventLine(e: Ev) {
  return `${esc(fmtDay(e.day))}${e.start ? ` · ${esc(e.start)}` : ` · ${e.part}`}${e.place ? ` · ${esc(e.place)}` : ''}`;
}

function notesHtml(it: Item, compact = false) {
  const ns = ag!.notes.filter(n => n.item === it.id);
  if (!ns.length) return '';
  return `<ul class="rnotes">${ns.map(n => {
    const mine = n.author === app.me?.id;
    if (editingNote === n.id) return `<li><form class="rnedit" data-note="${n.id}"><input name="t" maxlength="2000" value="${esc(n.body)}" aria-label="Notitie"><button class="sm pri">Opslaan</button><button type="button" class="sm" data-a="ncancel">Annuleren</button></form></li>`;
    const promo = it.song && !compact ? (n.promoted ? `<span class="small rin">${icon('check')} in het liedje</span>`
      : promoting === n.id ? promoteForm(it, n) : `<button class="sm" data-a="promote" data-note="${n.id}" data-tip="Zet deze notitie als '> notitie' in de tekst van het liedje, bij de sectie die je kiest (een gewone nieuwe versie)">Als notitie in het liedje</button>`) : '';
    return `<li data-note="${n.id}"><span><b>${esc(n.author_name || '?')}</b> <span class="small">${esc(ago(Date.now() - n.created_at))}${n.edited_at ? ', bewerkt' : ''}</span></span>
      <span class="rntext">${esc(n.body)}</span>
      ${compact ? '' : `<span class="row">${promo}${mine ? `<button class="sm" data-a="nedit" data-note="${n.id}">${icon('pencil')} Bewerken</button><button class="sm" data-a="ndel" data-note="${n.id}">Verwijderen</button>` : ''}</span>`}</li>`;
  }).join('')}</ul>`;
}
function promoteForm(it: Item, n: Note) {
  const secs = sectionNames(bodies.get(it.song!) ?? '');
  const pick = n.section || it.section || '';
  return `<span class="row rprom" data-note="${n.id}"><label class="small">Sectie <select name="sec">${secs.length ? secs.map(s => `<option${s === pick ? ' selected' : ''}>${esc(s)}</option>`).join('') : '<option value="">(geen secties)</option>'}</select></label>
    <button class="sm pri" data-a="doprom" data-note="${n.id}">Invoegen</button><button class="sm" data-a="noprom">Annuleren</button></span>`;
}

function itemHtml(it: Item, i: number, n: number) {
  const a = ag!, cur = a.current === it.id;
  const secs = it.song ? sectionNames(bodies.get(it.song) ?? '') : [];
  const s = songOf(it.song);
  return `<li class="ritem${it.done ? ' done' : ''}${cur ? ' cur' : ''}${it.moved ? ' moved' : ''}" data-id="${esc(it.id)}">
    <button class="rchk" data-a="done" aria-pressed="${!!it.done}" aria-label="${it.done ? 'Niet meer afgevinkt' : 'Afvinken'}: ${esc(title(it))}" data-tip="Afvinken als gedaan">${icon('check')}</button>
    <div class="rmain">
      <div class="ritemHead"><div class="rtitle">${it.song ? `${s ? `<i class="dot st-${s.status}"></i>` : ''}<a href="/liedjes/${it.song}${it.section ? `?oefen=${encodeURIComponent(it.section)}` : ''}">${esc(title(it))}</a>` : `<b>${esc(title(it))}</b>`}
        ${it.section ? `<span class="rsec">${esc(it.section)}</span>` : ''}
        ${it.minutes ? `<span class="small">${it.minutes} min</span>` : ''}
        ${cur ? `<span class="rnow">${icon('play')} Nu bezig</span>` : ''}
        ${it.from ? `<span class="small">doorgeschoven</span>` : ''}${it.moved ? `<span class="small">naar ${a.next?.id === it.moved ? esc(shortDay(a.next.day)) : 'volgende repetitie'}</span>` : ''}</div>
        ${!cur ? `<button class="sm" data-a="now" data-tip="Iedereen ziet waar jullie mee bezig zijn">${icon('play')} Nu</button>` : ''}
        <button class="sm" data-a="configure" aria-label="Wijzig ${esc(title(it))}" aria-controls="re-edit-${esc(it.id)}" aria-expanded="false" data-tip="Tijd, volgorde en agendapunt wijzigen">${icon('pencil')}</button>
      </div>
      <div class="row rctl" id="re-edit-${esc(it.id)}" hidden>
        ${it.song ? `<select data-f="section" aria-label="Sectie"><option value="">Hele liedje</option>${secs.map(x => `<option${x === it.section ? ' selected' : ''}>${esc(x)}</option>`).join('')}${it.section && !secs.includes(it.section) ? `<option selected>${esc(it.section)}</option>` : ''}</select>` : ''}
        <label class="small rmin">min <input type="number" data-f="minutes" min="0" max="240" step="5" value="${it.minutes ?? ''}" aria-label="Minuten"></label>
        <button class="sm" data-a="up" aria-label="Omhoog" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button><button class="sm" data-a="down" aria-label="Omlaag" ${i === n - 1 ? 'disabled' : ''}>${icon('down')}</button>
        <button class="sm" data-a="del" aria-label="Van de agenda halen" data-tip="Van de agenda halen">${icon('x')}</button>
      </div>
      ${it.song ? `<div class="jlinks">
        <a href="/oefenen?bron=song:${it.song}${it.section ? '&sectie='+encodeURIComponent(it.section) : ''}&oefening=reeks" class="btn sm">${icon('repeat')} Oefenen</a>
        <button class="sm" data-a="work">Op mijn werklijst</button>
        ${tier()==='lid' ? '<button class="sm" data-a="assign">Op leerlijst van…</button>' : ''}
      </div>` : ''}
      ${notesHtml(it)}
      <form class="rnote" data-id="${esc(it.id)}"><input name="t" maxlength="2000" placeholder="Notitie…" aria-label="Notitie bij ${esc(title(it))}" autocomplete="off"><button class="sm">Toevoegen</button></form>
    </div></li>`;
}

function nowHtml() {
  const a = ag!, it = a.items.find(i => i.id === a.current);
  if (!it) return `<div class="rnowbar idle"><span class="small">Tik bij een punt op <b>Nu</b> om te beginnen; iedereen ziet live wat er bezig is.</span></div>`;
  const left = timeLeft(a, Date.now());
  return `<div class="rnowbar"><span>${icon('play')} <b>Nu bezig:</b> ${esc(title(it))}${it.section ? ` · ${esc(it.section)}` : ''}</span>
    <span id="rLeft" class="rleft${left !== null && left < 0 ? ' over' : ''}">${left === null ? '' : left < 0 ? `${clock(-left)} over tijd` : `nog ${clock(left)}`}</span>
    <span class="sp"></span><button class="sm pri" data-a="next" data-id="${esc(it.id)}">${icon('check')} Klaar, volgende</button><button class="sm" data-a="stop">Stop</button></div>`;
}

function summaryHtml() {
  const a = ag!, s = summary(a), past = a.event.day < isoLocal(new Date());
  const line = (it: Item) => `<li><b>${esc(title(it))}</b>${it.section ? ` · ${esc(it.section)}` : ''}${notesHtml(it, true)}</li>`;
  const block = (h: string, xs: Item[]) => xs.length ? `<h3>${h} <span class="small">${xs.length}</span></h3><ul class="rsl">${xs.map(line).join('')}</ul>` : '';
  const loose = a.notes.filter(n => !a.items.some(i => i.id === n.item));
  const completed = s.done.some(it => it.song && !it.moved);
  return `<details class="rsum" id="rSum"${(past || completed && !s.open.length) ? ' open' : ''}><summary>Samenvatting</summary>
    <p class="small">${s.done.length} van ${a.items.length} gedaan${s.planned ? ` · ${s.doneMinutes} van ${s.planned} min gepland` : ''} · ${a.notes.length} notitie${a.notes.length === 1 ? '' : 's'}</p>
    ${completed && a.event.state === 'bevestigd' ? `<button class="sm" data-a="reconcile">${icon('check')} Vergelijk met Gespeeld</button>` : ''}
    ${block('Gedaan', s.done)}${block('Nog open', s.open)}${block('Doorgeschoven', s.moved)}
    ${loose.length ? `<h3>Losse notities</h3><ul class="rsl">${loose.map(n => `<li>${esc(n.body)} <span class="small">${esc(n.author_name)}</span></li>`).join('')}</ul>` : ''}
    ${s.open.length ? (a.next ? `<button class="pri" data-a="carry">${icon('right')} Naar volgende repetitie (${esc(shortDay(a.next.day))})</button>
      <p class="small">Zet de ${s.open.length} open punt${s.open.length === 1 ? '' : 'en'} op de agenda van ${esc(fmtDay(a.next.day))}.</p>`
      : `<p class="small">Plan eerst een volgende repetitie in de planner; dan kun je de open punten doorschuiven.</p>`) : ''}
  </details>`;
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
  const refocus = busy ? f.id ? `#${f.id}` : f.closest<HTMLElement>('.rnote') ? `.rnote[data-id="${CSS.escape(f.closest<HTMLElement>('.rnote')!.dataset.id!)}"] input` : '' : '';
  const a = ag, n = a.items.length;
  const notes=[...v.querySelectorAll<HTMLInputElement>('.rnote input,.rnedit input')].filter(el=>el.value&&!el.disabled)
    .map(el=>[el.form?.className==='rnote'?`.rnote[data-id="${CSS.escape(el.form!.dataset.id!)}"] input`:`.rnedit[data-note="${el.form!.dataset.note}"] input`,el.value] as const);
  const editing = new Set([...v.querySelectorAll<HTMLElement>('.ritem:has([data-a=configure][aria-expanded=true])')].map(row => row.dataset.id));
  const expanded=v.querySelector<HTMLDetailsElement>('#rSum')?.open;
  const focused=f?.closest<HTMLElement>('.ritem');
  const action=f?.dataset.a;
  const activeId=focused?.dataset.id;
  const keep = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
  const keepAdd = keep('rAdd'), keepTopic = keep('rTopic');
  v.innerHTML = `<div class="rwrap">
    <div class="rhead"><button class="sm" data-a="back" aria-label="Terug naar de planner">${icon('back')}</button>
      <div><h2>Repetitie</h2><div class="small">${eventLine(a.event)}${a.event.setlist ? ` · setlijst <a href="/setlijsten/${a.event.setlist}?event=${a.event.id}">${esc(a.event.setlist_name || 'setlijst')}</a>` : ''}</div></div></div>
    <div class="jlinks"><a class="btn sm" href="/opnames?dag=${a.event.day}&event=${a.event.id}">${icon('upload')} Opname toevoegen</a>
      <button class="sm" data-a="discuss">Overleg</button>
      ${a.event.setlist ? `<a class="btn sm" href="/oefenen?bron=setlist:${a.event.setlist}">Setlijst oefenen</a>` : ''}
    </div>
    <div id="rRoles"></div><div id="rPrep"></div>
    ${a.event.note ? `<p class="small plnote">${esc(a.event.note)}</p>` : ''}
    <div class="rAgendaHead"><h3>Agenda</h3>
      <button class="sm" data-a="suggest" aria-haspopup="dialog" aria-label="Voorstellen uit het volgende optreden en mijn werklijst">${icon('bulb')} Voorstellen</button>
      ${n>1?`<button class="sm" data-a="order" aria-haspopup="dialog">${icon('list')} Volgorde</button>`:''}</div>
    ${n > 1 ? `<div class="rehProgress small"><progress max="${n}" value="${summary(a).done.length}" aria-label="Agendapunten klaar"></progress>${summary(a).done.length} van ${n} klaar</div>` : ''}
    ${nowHtml()}
    ${!n && a.event.setlist ? `<button class="primary" data-a="from-set">${icon('list')} Liedjes uit ${esc(a.event.setlist_name || 'de setlijst')} toevoegen</button>` : ''}
    <ol class="ritems">${a.items.map((it, i) => itemHtml(it, i, n)).join('') || '<li class="small pad">Nog niets op de agenda. Voeg hieronder liedjes of onderwerpen toe.</li>'}</ol>
    <p class="small">${a.items.length ? `${a.items.reduce((t, i) => t + (i.minutes ?? 0), 0)} min gepland · ` : ''}${a.rev ? `bijgewerkt door ${esc(a.updated_by || '?')}` : 'nog niet opgeslagen'}</p>
    <div class="radd">
      <div class="lsearch"><input id="rAdd" placeholder="Zoek een liedje…" autocomplete="off" aria-label="Liedje toevoegen" value="${esc(keepAdd)}"><div id="rAddRes" class="lres" hidden></div></div>
      <form id="rTopicF" class="row"><input id="rTopic" maxlength="200" placeholder="Onderwerp…" aria-label="Onderwerp" value="${esc(keepTopic)}"><button>${icon('plus')} Onderwerp</button></form>
    </div>
    ${summaryHtml()}
    <section id="rehRecs"></section>
  </div>`;
  if(a.event.setlist||a.items.some(i=>i.song))roleSummary($('rRoles'),0,a.event.id);
  void prepChecks($('rPrep'),a.event.id);
  void dayRecordings($('rehRecs'), a.event.day, a.event.id);
  for (const row of v.querySelectorAll<HTMLElement>('.ritem')) {
    if (editing.has(row.dataset.id)) setConfig(row, true);
  }
  if(expanded!==undefined)$<HTMLDetailsElement>('rSum').open=expanded;
  for(const [selector,value] of notes){
    const input=v.querySelector<HTMLInputElement>(selector);
    if(input)input.value=value;
  }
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
  box.innerHTML = res.map((s, i) => `<button type="button" data-add="${s.id}" class="${i === 0 ? 'on' : ''}"><i class="dot st-${s.status}"></i><b>${esc(s.title || 'Naamloos')}</b><span class="small">${esc([s.artist, s.key].filter(Boolean).join(' · '))}${ag?.items.some(it => it.song === s.id && isOpen(it)) ? ' · staat er al op' : ''}</span></button>`).join('');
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
  if (!r.ok) return toast('De setlijst kon niet worden opgehaald.');
  const ids = r.j.items.flatMap(it => it.song && !it.break && songOf(it.song) ? [it.song] : []);
  if (!ids.length) return toast('Geen beschikbare liedjes in deze setlijst.');
  if (ids.length > 100) return toast('Deze set is te lang. Kies maximaal 100 agendapunten.');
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
  if (!r.ok) { toast('Notitie opslaan lukte niet.', 5000, 'shake'); return false }
  base!.notes.push(r.j); ag = shown();
  return true;
}

/** "Als notitie in het liedje": open the song text, put "> note" under the
 *  chosen section, save on the base revision. A conflict goes through the
 *  songs view's normal conflict choice (the edit waits there as a draft). */
export async function promote(n: Note, section: string): Promise<boolean> {
  if (!n.song) return false;
  const r = await api<{ body: string; rev: number }>('GET', `/api/songs/${n.song}`);
  if (!r.ok) { toast(r.status ? 'Liedje niet gevonden.' : 'Geen verbinding.', 5000, 'shake'); return false }
  const body = insertNote(r.j.body, section, n.body);
  if (body === r.j.body) return false;
  const s = await api<{ rev: number; body: string }>('PUT', `/api/songs/${n.song}`, { body, base: r.j.rev });
  if (s.ok) {
    bodies.set(n.song, body);
    const p = await api<Note>('POST', `/api/comments/${n.id}/promoted`, { rev: s.j.rev });
    if (p.ok) Object.assign(n, p.j);
    toast(`In “${songOf(n.song)?.title || n.song_title || 'het liedje'}” gezet als notitie.`, 5000, 'nod');
    return true;
  }
  if (s.status === 409) {
    store('akkoord.songs.draft.' + n.song, { body, base: r.j.rev, t: Date.now() });
    toast('Het liedje is net door iemand anders aangepast. Kies welke versie blijft.', 7000, 'shake');
    goTo(`/liedjes/${n.song}`);
    return false;
  }
  toast(s.status ? 'Opslaan in het liedje lukte niet.' : 'Geen verbinding: niet in het liedje gezet.', 6000, 'shake');
  return false;
}

// ---------- planner hook: the agenda inside the day inspector ----------
/** A placeholder in a rehearsal's card in the planner; filled by fillAgendaSlots. */
export const agendaSlot = (eventId: number) =>
  `<div class="ragslot" data-agenda="${eventId}"><a class="rbtn" href="/repetitie/${eventId}" data-tip="De agenda van deze repetitie: liedjes, onderwerpen, tijden, notities">${icon('flag')} Agenda openen</a></div>`;
export async function fillAgendaSlots(root: HTMLElement) {
  if (!songs.length) await loadSongs();
  for (const el of root.querySelectorAll<HTMLElement>('[data-agenda]')) {
    const id = +el.dataset.agenda!;
    const r = await api<Agenda>('GET', `/api/agenda/${id}`);
    if (!r.ok || !el.isConnected) continue;
    const items = r.j.items, done = items.filter(i => i.done).length, mins = items.reduce((t, i) => t + (i.minutes ?? 0), 0);
    const t = (it: Item) => it.song ? songs.find(s => s.id === it.song)?.title || 'Liedje' : it.topic || '';
    el.insertAdjacentHTML('afterbegin', items.length ? `<ol class="ragmini">${items.slice(0, 8).map(it => `<li class="${it.done ? 'done' : ''}${r.j.current === it.id ? ' cur' : ''}">${esc(t(it))}${it.section ? ` <span class="small">${esc(it.section)}</span>` : ''}${it.minutes ? ` <span class="small">${it.minutes}′</span>` : ''}</li>`).join('')}${items.length > 8 ? `<li class="small">en nog ${items.length - 8}</li>` : ''}</ol>
      <p class="small">${done}/${items.length} gedaan${mins ? ` · ${mins} min` : ''}${r.j.notes.length ? ` · ${r.j.notes.length} notities` : ''}</p>` : '<p class="small">Nog geen agenda.</p>');
  }
}

// ---------- view ----------
export const rehearsalBusy=()=>!!(queue.length||editingNote||promoting);
export async function showRehearsal(id: number) {
  overlegCss();
  requested=id;
  closeTools();
  document.title = 'Repetitie · Akkoord';
  const v = $('vReh');
  if (!app.me) { v.innerHTML = '<div class="rwrap"><p>Log in bij je band om de repetitie te zien.</p></div>'; return }
  if (ag?.event.id !== id) { ag = base = null; queue = []; editingNote = 0; promoting = 0; v.innerHTML = '<div class="rwrap"><p class="small">Laden…</p></div>' }
  await loadSongs();
  if(requested!==id)return;
  const st = await loadAgenda(id);
  if(requested!==id)return;
  if (st !== 200) { ag = base = null; v.innerHTML = gone(); return }
  document.title = `Repetitie ${shortDay(ag!.event.day)} · Akkoord`;
  draw();
  if (await loadBodies(ag!.items.flatMap(i => i.song ? [i.song] : []))) draw(false);
}

export function initRehearsal() {
  const v = document.createElement('div');
  v.className = 'view'; v.id = 'vReh';
  $('vPlan').after(v);
  let who=owner();
  on('me',()=>{
    if(owner()===who&&full())return;
    closeTools();
    who=owner();requested=0;
    ag=base=null;queue=[];bodies.clear();songs=[];editingNote=promoting=0;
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
    el.textContent = left === null ? '' : left < 0 ? `${clock(-left)} over tijd` : `nog ${clock(left)}`;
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
      if (queue.length) toast('Even wachten tot de agenda is opgeslagen.');
      else void reviewRehearsal({ ...ag.event, kind: 'repetitie' });
      break;
    case 'discuss': void discuss('event', ag.event.id, 'Repetitie · ' + ag.event.day); break;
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
    case 'del': arm(b, 'Echt?', () => apply(removeItem(id))); break;
    case 'nedit': if (note) { editingNote = note.id; draw(); document.querySelector<HTMLInputElement>('.rnedit input')?.focus() } break;
    case 'ncancel': editingNote = 0; draw(); break;
    case 'ndel': if (note) arm(b, 'Echt verwijderen?', async () => {
      const r = await api('DELETE', `/api/comments/${note.id}`);
      if (r.ok || r.status === 404) { base!.notes = base!.notes.filter(n => n.id !== note.id); ag = shown(); draw() } else toast('Verwijderen lukte niet.');
    }); break;
    case 'promote': if (note && it?.song) { promoting = note.id; loadBodies([it.song]).then(draw); draw() } break;
    case 'noprom': promoting = 0; draw(); break;
    case 'doprom': if (note) {
      const sec = b.closest('.rprom')?.querySelector<HTMLSelectElement>('select')?.value ?? '';
      b.setAttribute('disabled', '');
      promote(note, sec).then(() => { promoting = 0; draw() });
    } break;
    case 'carry': carry(b); break;
  }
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
  if(!copied){toast('Doorschuiven lukte niet. Controleer de volgende agenda.',5000,'shake');b.removeAttribute('disabled');return}
  apply(a=>c.from(a,open));
  toast(`${open.length} punt${open.length === 1 ? '' : 'en'} op de volgende agenda.`,5000,'nod');
}

function onChange(e: Event) {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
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
  const inp = f.querySelector<HTMLInputElement>('input[name=t]');
  if (!inp) return;
  const text = inp.value.trim();
  if (f.classList.contains('rnote')) {
    if (!text) return;
    inp.disabled = true;
    const ok = await addNote(f.dataset.id!, text);
    inp.disabled = false;
    if (ok) { inp.value = ''; draw(); document.querySelector<HTMLInputElement>(`.rnote[data-id="${CSS.escape(f.dataset.id!)}"] input`)?.focus() }
  }
  if (f.classList.contains('rnedit')) {
    const id = +f.dataset.note!;
    if (!text) return;
    const r = await api<Note>('PUT', `/api/comments/${id}`, { text });
    if (!r.ok) { toast('Opslaan lukte niet.'); return }
    const n = ag.notes.find(x => x.id === id); if (n) Object.assign(n, r.j);
    editingNote = 0; draw();
  }
}
