import { WIDE } from './widths.ts';
import { saveProblem } from './serverproblem.ts';
import { beginMark } from './beginhier.ts';
import { t as msg, tn, locale } from './i18n.ts';
// Oefenen: the member's one list (Werklijst: the band's Leerlijst as a
// group, then the member's own items; one tick each, UX §4ap) and the trainer (Wissel-
// trainer, docs/PRACTICE.md) over any bron: a song or section, a setlist or
// the next gig, the werklijst, or a collectie. Everything here is the
// member's own: the list and the drills go to /api/practice and nobody else
// sees them. No scheduling and no scores: you decide what needs work, and a
// drill only remembers its tempo. Bronnen, wissels and reeksen are pure
// (music/bron.ts); this file only fetches, draws and times.

import { $, esc, api, app, owner, full, band, load, store, look, toast, on, mascot, nav, laneChoices, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { bandReadonly } from './bandgate.ts';
import { folded, playsFrom } from './songactions.ts';
import { openSpotifyPlaylist } from './spotify.ts';
import { openTuner } from './tuner.ts';
import { dia } from '../music/diagram.ts';
import { parseSong, type Song } from '../song/parse.ts';
import { playMoment } from './recordings.ts';
import { resolve, type Grip } from '../song/resolve.ts';
import { useTuning, parseTuning, TUNINGS } from '../music/tuning.ts';
import { instOf, instrument } from '../music/instrument.ts';
import { songBron, collectieBron, mergeBronnen, gigSong, mixWalk, rememberedTempo, oldShapes, shapesOf, type Bron, type Wissel, type Reeks, type Step } from '../music/bron.ts';
import { collecties, saveSnapshot } from './grepen.ts';
import { findPanel } from './reeks.ts';
import { parseMeter, parseTempo, clampBpm, barLen } from '../music/beat.ts';
import { run, type Run } from './metronome.ts';
import { changeWork, overlay, syncWork, workState } from './workqueue.ts';
import { eventName } from './firstday.ts';
import { setDoing, onLive } from './live.ts';
import { claimPlayback } from './playback.ts';
import { filterHtml, practiceParts, partSelect } from './workparts.ts';
import { datedRows, datedParts, type DatedRow, type DatedRoles, snapshot as partSnapshot, sectionWork, type PracticePart, plan, partOf, matches, resolveEntry, visibleWork, reorderWork, type Session, type PracticeParts, type SetItem, type SetSource } from '../music/workplan.ts';
import { daysBetween, dayKey, splitWork, readiness, momentSpan, type WorkItem, type Drill, type PGig, type Ready } from '../music/practice.ts';
import { lessonHref, practicePart } from '../music/workplay.ts';
import { changeHint, levelKey } from './practicecopy.ts';
import { byPointer } from './touch.ts';
import { installStaffCss } from './staff.ts';
import { METER_CSS, practiceStaff } from './oefenmaten.ts';

// An appointment is a view of one set revision. It never writes into the
// practice queue and is intentionally absent from trainer/session bookmarks.
type PracticeDate = {error:'missing'|'retry'} | {
  event:number; set:number; rev:number; day:string; kind:string; rows:DatedRow[]; filter:string;
};
let dated:PracticeDate|undefined, practiceSeq=0;
async function loadDate(q:URLSearchParams):Promise<PracticeDate|undefined> {
  if(!q.has('event') || !q.has('voor') || q.has('bron') || q.has('wissel') || q.has('item'))return;
  // A leerlijst link (Leren voor dit optreden, #prLearnG) opens the member's leerlijst when they have one;
  // without one it opens the date's parts like the date page's Oefenen.
  if(location.hash==='#prLearnG' && data.work.some(w=>w.learn))return;
  const event=Number(q.get('event'));
  // voor=programma: a date without a set, read from its rehearsal programme (M23, "Programma telt mee").
  if(q.get('voor')==='programma')return loadProgramme(event);
  const set=Number(/^setlist:(\d+)$/.exec(q.get('voor')!)?.[1]);
  if(!Number.isSafeInteger(event)||event<=0||!Number.isSafeInteger(set)||set<=0||!full())return {error:'missing'};
  const [day,roles]=await Promise.all([
    api<{id:number;kind:string;day:string;state:string;setlist?:number}>('GET','/api/planner/events/'+event,undefined,true),
    api<DatedRoles[]>('GET',`/api/songroles?set=${set}&event=${event}`,undefined,true)
  ]);
  if(!day.ok || !roles.ok)return {error:[day,roles].some(r=>[403,404].includes(r.status))?'missing':'retry'};
  if(day.j.setlist!==set || day.j.id!==event || day.j.state==='geschrapt')return {error:'missing'};
  const source=setlists.find(s=>s.id===set);
  if(!source?.rev)return {error:'retry'};
  const rows=datedRows(source,event,roles.j,app.me?.id??0);
  if(!rows)return {error:'retry'};
  const saved=history.state?.practiceDate;
  const prior=saved?.owner===owner()&&saved.event===event&&saved.set===set ? saved.filter : 'mine';
  const keep=prior===''||rows.some(row=>datedParts(row,prior).length);
  return {event,set,rev:source.rev,day:day.j.day,kind:day.j.kind,rows,filter:keep?prior:'mine'};
}

/** The date's songs when it has no set: its rehearsal programme in order, each item with its section. */
async function loadProgramme(event:number):Promise<PracticeDate> {
  if(!Number.isSafeInteger(event)||event<=0||!full())return {error:'missing'};
  const [day,songs,roles]=await Promise.all([
    api<{id:number;kind:string;day:string;state:string;setlist?:number}>('GET','/api/planner/events/'+event,undefined,true),
    api<{source:string;songs:{song:number;section?:string}[]}>('GET',`/api/planner/events/${event}/songs`,undefined,true),
    api<DatedRoles[]>('GET',`/api/songroles?event=${event}`,undefined,true)
  ]);
  if(!day.ok || !songs.ok || !roles.ok)return {error:[day,songs,roles].some(r=>[403,404].includes(r.status))?'missing':'retry'};
  // A set was added meanwhile: the date's songs are its set, so the link opens it.
  if(day.j.setlist)return loadDate(new URLSearchParams({voor:'setlist:'+day.j.setlist,event:String(event)})) as Promise<PracticeDate>;
  if(day.j.state==='geschrapt' || songs.j.source!=='programma')return {error:'missing'};
  const rows=datedRows({id:0,name:'',items:songs.j.songs.map(x=>({song:x.song,section:x.section||undefined}))},event,roles.j,app.me?.id??0);
  if(!rows)return {error:'retry'};
  const saved=history.state?.practiceDate;
  const prior=saved?.owner===owner()&&saved.event===event&&saved.set===0 ? saved.filter : 'mine';
  const keep=prior===''||rows.some(row=>datedParts(row,prior).length);
  return {event,set:0,rev:0,day:day.j.day,kind:day.j.kind,rows,filter:keep?prior:'mine'};
}

function rememberDate(position?:number) {
  if(!dated || 'error' in dated)return;
  const {set,event,rev,filter}=dated;
  history.replaceState({...history.state,practiceDate:{owner:owner(),set,event,rev,filter,position}},'');
}

function dateHtml(d:PracticeDate) {
  if('error' in d)return `<section id="prDate" class="prSession" role="status">
    ${msg(d.error==='missing'?'practiceDate.missing':'practiceDate.retry')}
    <button class="sm" id="prDateRetry">${msg('learn.retry')}</button></section>`;
  const options=filterHtml(d.rows.flatMap(row=>row.mine),'prFilter',d.filter,true);
  const rows=d.rows.map(row=>{
    const mine=datedParts(row,d.filter);
    if(d.filter&&!mine.length)return '';
    const target=practicePart(...mine.flatMap(p=>[p.instrument,p.label]));
    const href=lessonHref(row.song,row.item.section||'',target,row.item)+(d.set?'&set='+d.set:'')+'&event='+d.event;
    return `<li value="${row.position}"><a data-pr-position="${row.position}" href="${esc(href)}">
      <span class="small">${row.position}</span>
      <span><b>${esc(row.title||msg('songs.untitled'))}</b>${row.version?` <span class="small">· ${esc(row.version)}</span>`:''}${row.item.section?` <span class="small">· ${esc(row.item.section)}</span>`:''}</span>
      <span class="prDatePart">${esc(mine.map(p=>p.label.slice(0,1).toLocaleUpperCase(locale())+p.label.slice(1)).join(' · '))}</span></a></li>`;
  }).join('');
  const day=new Date(d.day+'T12:00').toLocaleDateString(locale(),{weekday:'long',day:'numeric',month:'long'});
  return `<section id="prDate" data-event="${d.event}" aria-labelledby="prDateTitle">
    <div class="jhead"><h3 id="prDateTitle">${esc(eventName(d.kind))} · ${esc(day)}</h3>${d.set?trainSet(d.set):`<span class="small" id="prDateProg">${msg('practiceDate.programme')}</span>`}</div>
    ${options}
    ${rows?`<ol>${rows}</ol>`:d.rows.length?`<div class="prSession">${msg('practiceDate.none')} <button class="sm" id="prDateAll">${msg('practiceDate.show')}</button></div>`:`<p>${msg('practiceDate.empty')}</p>`}
  </section>`;
}

/** Oefenen without a date (J12): one line to the next confirmed date's parts,
 *  the same view the date page opens, so nobody needs to know it sits under Agenda. */
function nextHtml() {
  const n=data.next;
  if(!n || !full())return '';
  const day=new Date(n.day+'T12:00').toLocaleDateString(locale(),{weekday:'short',day:'numeric',month:'short'});
  const voor=n.setlist?'setlist:'+n.setlist:'programma';
  return `<a id="prNext" class="prNext" href="/oefenen?voor=${voor}&amp;event=${n.event}">${icon('calendar')}<span>${esc(msg('practiceDate.next',{kind:eventName(n.kind),day}))}</span>${icon('right')}</a>`;
}

function filterDate(value:string) {
  if(!dated || 'error' in dated)return;
  dated.filter=value;
  rememberDate();
  $('prDate').outerHTML=dateHtml(dated);
  document.querySelector<HTMLElement>('#prDate select,#prDate [data-pr-position]')?.focus({preventScroll:true});
}

const now = () => Math.floor(Date.now() / 1000);

// ---------- data ----------
type Gig = PGig & { setlist?: number };
/** The Leerlijst header (who gave it, for which gig, shared or not); its songs are the learn items in work. */
interface LearnHead { id: number; made_by?: string; event_day?: string; event_place?: string; share: boolean; total: number; setlist?: number;
  items?: LearnRow[] }
/** One song of the band's list with its slot in the set (E91): which set, the key the set plays it in, capo, version. */
interface LearnRow { item: number; song: number; title: string; done: boolean; reference?: number; part?: number; part_label?: string;
  in_set?: boolean; set_no?: number; slot_key?: string; capo?: number; version?: number; version_name?: string }
interface Data { work: WorkItem[]; drills: Drill[]; gig: Gig | null; gigs?: Gig[]; learn?: LearnHead | null; next?: { event: number; setlist: number; day: string; kind: string } }
let data: Data = { work: [], drills: [], gig: null };

let songs: { id: number; title: string; status: string }[] = [];
const LS_PREF = 'akkoord.practice', pendingKey = () => 'akkoord.practice.pending.' + owner();
// bpm: the last tempo set by hand, only when neither the drill nor the song has one.
const pref = { bpm: 0, seconds: 60, click: true, beats: 2, ...load<any>(LS_PREF, {}) };
const savePref = () => store(LS_PREF, pref);
type Pending = { path: string; body: any; band?: string }; // band: where it was played (before bands: unknown, sent to the current one)
// Drill entries are append-only. Worklist edits have a separate checked queue.
let pending: Pending[] = [];

async function fetchAll(ticket?:number): Promise<boolean> {
  if (!app.me) return false;
  const who=owner();
  if(workState().count)await syncWork();
  if(owner()!==who)return false;
  const [p, s, l, roles] = await Promise.all([api<Data>('GET', `/api/practice?today=${dayKey(now())}`), api<any[]>('GET', '/api/songs'), api<any[]>('GET', '/api/setlists'),practiceParts()]);
  if(who!==owner() || (ticket!=null && ticket!==practiceSeq)) return false;
  parts=roles;
  if (p.ok) { data = p.j; data.work=overlay(data.work); }
  if (s.ok) songs = s.j.map(x => ({ id: x.id, title: x.title || msg('songs.untitled'), status: x.status ?? '' })).sort((a, b) => a.title.localeCompare(b.title, locale()));
  setlists = (l.ok?l.j:[]).map(x => ({ id: x.id, rev:x.rev, name: x.name || msg('agenda.setlist'), items: x.items ?? [] }));
  return p.ok;
}
/** Drills not sent yet count too. */
const allDrills = (): Drill[] => [...data.drills, ...pending.map(p => p.body as Drill)];

/** Send (or keep for later, offline) a drill score. */
async function sendDrill(body: Drill): Promise<boolean> {
  const who = owner();
  const r = await api('POST', '/api/practice/drills', body);
  if (!who || owner() !== who) return false;
  if (r.ok) { data.drills.push(body); return true }
  if (r.status === 0) { pending.push({ path: '/api/practice/drills', body }); if (!store(pendingKey(), pending)) { toast(msg('learn.full'), 5000, 'shake'); return false } toast(msg('learn.offline')); return true }
  toast(r.status === 400 ? msg('learn.fail', {error:msg('uiError.practice')}) : saveProblem(r.status), 5000, 'shake');
  return false;
}
let flushing = false;
async function flushPending() {
  if (!pending.length || !app.me || flushing) return;
  const who = owner();
  flushing = true;
  try {
    for (const p of [...pending]) {
      const r = await api('POST', p.path, p.body, true);
      if (who !== owner() || !r.ok) return;
      pending = pending.filter(item => item !== p);
      store(pendingKey(), pending);
    }
  } finally { flushing = false }
}

/** Work-list calls: the item back, or null or false (with a toast; false: the song or sheet left the band). */
async function work(method: string, path: string, body?: unknown): Promise<WorkItem | true | false | null> {
  const sheet=(body as Partial<WorkItem>)?.sheet;
  return changeWork(data.work,method,path,body,sheet?collecties().find(c=>c.sid===sheet)?.name:undefined);
}
function upsert(it: WorkItem) { data.work = [...data.work.filter(w => w.id !== it.id), it] }
/** Put a song or section on the list (or update the note of the open one). */
async function addWork(song: number, section: string, note: string, extra:Partial<WorkItem>={}): Promise<WorkItem | null> {
  const it = await work('POST', '', { song, section, note,...extra });
  if (!it || it === true) return null;
  upsert(it);
  mascot('nod');
  return it;
}
async function setDone(id: number, done: boolean) {
  const it = await work('PATCH', `/${id}`, { done });
  if (it && it !== true) upsert(it);
  if (done && it) mascot('sing');
  return !!it;
}

const songTitle = (id: number) => songs.find(s => s.id === id)?.title ?? msg('songs.add');
function songHref(id: number, section: string, w?: WorkItem, gig?: Gig) {
  // A deliberate worklist part survives later line-up edits. For an
  // unscoped song use the same assignment and profile as the chart.
  const roles = (parts.get(id) ?? []).map(p => ({ ...p, state:p.state ?? '', players:p.players ?? [] }));
  const current = laneChoices(roles);
  const target = w?.part ? practicePart(w.instrument, w.part_label) :
    practicePart(...current.mine);
  const event = gig ?? (w?.learn ? learnGig() : undefined) ??
    data.gigs?.find(g => g.songs.includes(id)) ?? data.gig;
  // The band's list reads the set it was made from (E91), so the song opens in the set's key, capo and version.
  const own = data.learn?.setlist, inOwn = !!own && !!setlists.find(s => s.id === own)?.items.some(i => i.song === id);
  const listSet = w?.learn ? learnSet ?? (inOwn ? own : undefined) : undefined;
  const set = listSet ?? event?.setlist;
  const item = setlists.find(s => s.id === set)?.items.find(i => i.song === id);
  return lessonHref(id, section, target, item);
}
const openItem = (song: number, section: string) => data.work.find(w => !w.done && !w.change && !w.shapes && !w.sheet && w.song === song && w.section === section && (w.part||'')===$<HTMLSelectElement>('prBarPart').value);

// A session only remembers the order and next stop. Resolve against current
// permissions every time. Visiting a song or closing the trainer pauses it.
let session:Session|null=null, inSession=false, focusWork:WorkItem|undefined;
let gigItem:SetItem|undefined, filter='', parts:PracticeParts=new Map();
const sessionKey=()=> 'akkoord.practise.'+band()+'.'+owner();
const gigSet=()=>setlists.find(s=>s.id===data.gig?.setlist);
const visible=(w:WorkItem)=>!!dated||visibleWork(w,parts,filter,app.me?.id??0);
const includeGig=(id:number)=>matches(parts.get(id)??[],filter,app.me?.id??0);
const linked=(w:WorkItem)=>!!(w.song||w.sheet);
const workTitle=(w:WorkItem)=>w.song?songTitle(w.song):w.sheet?w.collection||msg('learn.collection'):msg('learn.gone');
const targetText=(w:WorkItem)=>[w.part_label,w.change?.replace('>',' → ')].filter(Boolean).join(' · ');
const workHref=(w:WorkItem)=>!w.song||w.change?`/oefenen?item=${w.id}`:songHref(w.song,w.section,w);
function readSession():Session|null {
  try {
    const s=JSON.parse(sessionStorage.getItem(sessionKey())||'null');
    return s && s.entries?.[s.pos] ? s : null;
  } catch {return null}
}
function saveSession() {
  try {
    if (session) sessionStorage.setItem(sessionKey(),JSON.stringify(session));
    else sessionStorage.removeItem(sessionKey());
  } catch { /* usable until navigation */ }
}
function sessionHtml(open:WorkItem[], inline=false) {
  const count=plan(open,gigSet(),includeGig).entries.length;
  if (!count&&!session) return '';
  const mine=open.some(linked), next=gigSet()?.items.some(i=>i.song&&includeGig(i.song));
  return `<div class="prSession${inline?' inline':''}">
    ${session?`<span><b>${msg('learn.session')}</b> · ${msg('learn.progress',{position:session.pos+1, total:session.entries.length})}</span>
      <button class="sm" id="prEnd">${msg('learn.end')}</button><button class="sm pri" id="prResume">${icon('play')} ${msg('learn.resume')}</button>`:
    `<label class="small" for="prSource">${msg('learn.session')}</label>
      <select id="prSource">${mine&&next?`<option value="both">${msg('learn.both')}</option>`:''}
        ${mine?`<option value="list">${msg('learn.list')}</option>`:''}${next?`<option value="gig">${msg('learn.nextGig')}</option>`:''}</select>
      <button class="sm pri" id="prStart">${icon('play')} ${msg('learn.start')}</button>`}</div>`;
}
function trainerTarget(w?:WorkItem) {
  focusWork=w;
  bronSec=w?.section||undefined;
  const sheet=w?.sheet && collecties().find(c=>c.sid===w.sheet&&!c.loc);
  bronSel=w?.sheet?(sheet?'coll:'+sheet.id:'missing'):'song:'+(gigItem?.song??w?.song??0);
  mode=w?.change?'wissels':'reeks';
  setTab('wissels');
  $('vPrac').scrollTop=0;
}
function sessionClick(t:HTMLElement) {
  if(t.closest('#prPause')) {setTab('lijst');return true}
  if(t.closest('#prEnd')) {session=null;saveSession();setTab('lijst');return true}
  if(!t.closest('#prStart,#prResume,#prSkip,#prBack')) return false;
  if(t.closest('#prStart')) {
    const src=$<HTMLSelectElement>('prSource').value;
    session=plan(src==='gig'?[]:splitWork(data.work).open.filter(visible),src==='list'?undefined:gigSet(),includeGig);
  }
  if(!session)return true;
  stopDrill(false);
  const direction=t.closest('#prBack')?-1:1, previous=session.pos;
  if(t.closest('#prBack,#prSkip'))session.pos+=direction;
  while (session.entries[session.pos]) {
    const at=resolveEntry(session.entries[session.pos],data.work,gigSet());
    if (at) {
      saveSession();
      inSession=true;
      gigItem=at.item;
      trainerTarget(at.work);
      return true;
    }
    session.pos+=direction;
    if(session.pos<0){session.pos=previous;toast(msg('learn.lost'));return true}
  }
  session=null;
  saveSession();
  setTab('lijst');
  toast(msg('learn.endSession'));
  return true;
}
function progressHtml() {
  if(!inSession||!session)return '';
  const current=session.pos+1,total=session.entries.length;
  const title=focusWork?workTitle(focusWork):songTitle(gigItem?.song??0);
  const target=[title,focusWork?.section,focusWork?.part_label].filter(Boolean).join(' · ');
  return `<div class="prSession prProgress" aria-live="polite">
    <span><b>${msg('learn.progress',{position:current, total})}</b> · ${esc(target)}</span>
    <div class="row"><button id="prBack" class="sm" aria-label="${esc(msg('learn.previous'))}" ${current===1?'disabled':''}>${icon('left')}</button>
      <button id="prPause" class="sm">${msg('learn.pause')}</button>
      <button id="prSkip" class="sm">${current===total?msg('learn.finish'):msg('tour.next')} ${icon('right')}</button></div>
    <progress max="${total}" value="${current}"></progress></div>`;
}

// ---------- view ----------
type Tab = 'lijst' | 'wissels';
let tab: Tab = 'lijst';

export function initPractice() {
  const st = document.createElement('style');
  installStaffCss();
  st.textContent = CSS + METER_CSS;
  meterSize.addEventListener('change', drawMeter);
  document.head.append(st);
  const v = $('vPrac');
  v.innerHTML = `<div class="prwrap"><div class="prhead"><h2 data-i18n="rail.oefenen">${msg('rail.oefenen')}</h2><div class="seg" role="tablist" aria-label="${esc(msg('rail.oefenen'))}" data-i18n-label="rail.oefenen">
    <button role="tab" data-tab="lijst" data-tour="practise" data-i18n="learn.list" data-i18n-tip="learn.listHint" data-tip="${esc(msg('learn.listHint'))}">${msg('learn.list')}</button>
    <button role="tab" data-tab="wissels" data-i18n="learn.trainer" data-i18n-tip="learn.trainerHint" data-tip="${esc(msg('learn.trainerHint'))}">${msg('learn.trainer')}</button></div>
    <span class="prtools"><a class="btn sm" id="prGrips" data-i18n="rail.grepen" data-i18n-tip="learn.findShape" href="/grepen" data-tip="${esc(msg('learn.findShape'))}">${icon('chords')} ${msg('rail.grepen')}</a>
    <button class="sm" id="prTune" data-i18n="set.tune" data-i18n-tip="learn.tuneHint" data-tip="${esc(msg('learn.tuneHint'))}">${icon('note')} ${msg('set.tune')}</button></span></div>
    <section id="prLijst"></section><section id="prWissel" hidden></section></div>`;
  v.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const chosen=t.closest<HTMLElement>('[data-pr-position]');
    if(chosen)rememberDate(Number(chosen.dataset.prPosition));
    if(t.closest('#prDateRetry')){void showPractice();return}
    if(t.closest('#prDateAll')){filterDate('');return}
    if(t.closest('#prRetry,#prDiscard')){void syncWork(!!t.closest('#prDiscard')).then(()=>showPractice());return}
    if(t.closest('#prTune')){openTuner();return}
    if(t.closest('[data-om-start]')) { document.querySelector<HTMLElement>('#prStart,#prResume')?.click(); return }
    const log=t.closest<HTMLElement>('[data-om-log]');
    if(log) { openLog(log.dataset.omLog!); return }
    if(t.closest('[data-om-gig]')) { openNextGig(); return }
    if(sessionClick(t))return;
    if(t.closest('[data-spotify-werk]')){void openSpotifyPlaylist('werklijst');return}
    const rg=t.closest<HTMLElement>('#prReady button[data-ring]');
    if(rg){const k=rg.dataset.ring!,o=!openRings.has(k);if(o)openRings.add(k);else openRings.delete(k);rg.setAttribute('aria-expanded',String(o));document.getElementById(rg.getAttribute('aria-controls')!)?.toggleAttribute('hidden',!o);return}
    const ts=t.closest<HTMLElement>('[data-train-set]');
    if(ts){focusWork=undefined;gigItem=undefined;bronSel='setlist:'+ts.dataset.trainSet;bronSec=undefined;setTab('wissels');$('vPrac').scrollTop=0;return}
    const rd=t.closest<HTMLButtonElement>('#prReady button[data-tickready]');
    if(rd){void tickReady(rd);return}
    const pk=t.closest<HTMLElement>('#prAddRes [data-addpick]');
    if(pk){pick(pk.dataset.addpick!);return}
    if(t.closest('#prAddX')){unpick();return}
    const tb = t.closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined;
    if (tb) { setTab(tb); return }
    const w = t.closest<HTMLElement>('[data-wissel]')?.dataset.wissel;
    if(w){
      const target=data.work.find(x=>x.id===+(t.closest<HTMLElement>('li[data-id]')?.dataset.id||0));
      if(target) {trainerTarget(target);return}
    }
    if (w) { bronSel = 'song:' + w; bronSec = t.closest<HTMLElement>('[data-wissel]')!.dataset.sec || undefined; setTab('wissels'); return }
    if (!$('prWissel').hidden && trainerClick(t)) return;
    listClick(t);
  });
  v.addEventListener('change', e => {
    const t = e.target as HTMLSelectElement;
    if (t.id === 'prLearnShare') { void shareLearn(t as unknown as HTMLInputElement); return }
    if(t.id==='prFilter'){if(dated){filterDate(t.value);return}filter=t.value;drawList();$('prFilter')?.focus();return}
    if (t.id === 'prBron') { focusWork=undefined; gigItem=undefined; bronSel = t.value; bronSec = undefined; stopDrill(false); drawWissel() }
  });
  v.addEventListener('submit', e => { e.preventDefault(); if ((e.target as HTMLElement).id === 'prAdd' && addPick) submitAdd() });
  v.addEventListener('input', e => { if ((e.target as HTMLElement).id === 'prAddQ') { if (addPick) { addPick = ''; $('prAdd').classList.remove('picked'); $('prAdd').querySelector<HTMLElement>('.prAddMore')!.hidden = true; document.getElementById('prAddX')?.remove() } drawPicks() } });
  v.addEventListener('focusin', e => { if ((e.target as HTMLElement).id === 'prAddQ' && !addPick) drawPicks() });
  v.addEventListener('focusout', e => { if ((e.target as HTMLElement).id === 'prAddQ') setTimeout(() => { const b = document.getElementById('prAddRes'); if (b && !b.contains(document.activeElement) && document.activeElement?.id !== 'prAddQ') b.hidden = true }, 150) });
  v.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('#prAddRes')) e.preventDefault() });
  v.addEventListener('keydown', e => {
    if ((e.target as HTMLElement).id !== 'prAddQ' || addPick) return;
    const bs = [...document.querySelectorAll<HTMLElement>('#prAddRes [data-addpick]')], i = bs.findIndex(b => b.classList.contains('on'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const j = (i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length; bs.forEach((b, k) => b.classList.toggle('on', k === j)); bs[j]?.scrollIntoView({ block: 'nearest' }) }
    if (e.key === 'Enter') { e.preventDefault(); if (bs[i]) pick(bs[i].dataset.addpick!) }
    if (e.key === 'Escape') $('prAddRes').hidden = true;
  });
  let loadedFor='';
  onLive(e=>{
    if(!dated || e.type!=='changed'||!['planner','setlists','songroles','members','songs'].includes(e.topic??'')||!v.classList.contains('active'))return;
    // Keep unsaved worklist fields intact until an explicit refresh.
    dated={error:'retry'};
    const el=document.getElementById('prDate');
    if(el)el.outerHTML=dateHtml(dated);
  });
  on('route',()=>{if(!$('vPrac').classList.contains('active')){practiceSeq++;dated=undefined;stopDrill(false);inSession=false;gigItem=undefined;focusWork=undefined}});
  on('me', () => {
    if(owner()!==loadedFor){
      stopDrill(false);
      document.getElementById('prBar')?.remove();
      barSong=null;
      loadedFor=owner(); data={work:[],drills:[],gig:null}; docs.clear();rekeyed.clear();
      practiceSeq++;dated=undefined;parts.clear();filter='';songs=[];setlists=[];addPick='';openRings.clear();session=null; inSession=false;gigItem=undefined;focusWork=undefined;bronSel='';bron=null;
      $('prLijst').replaceChildren();$('prWissel').replaceChildren();
    }
    pending = app.me ? load<Pending[]>(pendingKey(), []).filter(p => p.path === '/api/practice/drills') : []; if ($('vPrac').classList.contains('active')) showPractice() });
  const resume=async()=>{
    if(!app.me)return;
    void flushPending();
    if(workState().count) {
      await syncWork();
      if($('vPrac').classList.contains('active')&&tab==='lijst'&&!$('prLijst').contains(document.activeElement))void showPractice();
    }
  };
  on('me',()=>void resume());
  addEventListener('online',()=>void resume());
  addEventListener('keydown', drillKey, true);
}

function setTab(t: Tab) {
  tab = t;
  for (const b of $('vPrac').querySelectorAll<HTMLElement>('[data-tab]')) { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', String(b.dataset.tab === t)) }
  $('prLijst').hidden = t !== 'lijst'; $('prWissel').hidden = t !== 'wissels';
  if (t !== 'wissels') {stopDrill(false);inSession=false;gigItem=undefined;focusWork=undefined}
  if (t === 'lijst') drawList();
  if (t === 'wissels') drawWissel();
}

export async function showPractice() {
  const ticket=++practiceSeq;
  if(dated)$('prLijst').replaceChildren();
  dated=undefined;
  document.title = msg('rail.oefenen')+' · Akkoord';
  const q = new URLSearchParams(location.search);
  // A direct list link wins over a prior exercise on this tab.
  tab = q.get('tab') === 'wissels' ? 'wissels' : 'lijst';
  // ?bron=song:N|setlist:N|gig|lijst|coll:<id> [&sectie=…] [&oefening=wissels|reeks|mix]; old ?wissel=N|lijst still works.
  if (q.has('wissel')) { const w = q.get('wissel')!; bronSel = w === 'lijst' || w === 'rij' ? 'lijst' : 'song:' + w; bronSec = undefined; tab = 'wissels' }
  if (q.has('lijst')) tab = 'lijst';
  if (q.has('bron')) { bronSel = q.get('bron')!; bronSec = q.has('sectie') ? q.get('sectie')! : undefined; tab = 'wissels' }
  const om = q.get('oefening');
  if (om === 'wissels' || om === 'reeks' || om === 'mix') mode = om;
  if (!app.me) {
    $('prLijst').innerHTML = `<div class="empty"><akkoord-mascot></akkoord-mascot><p>${msg('learn.signIn')}</p></div>`;
    setTab('lijst'); return;
  }
  const who = owner();
  if(q.has('voor')&&q.has('event'))$('prLijst').textContent=msg('common.loading');
  await flushPending();
  if (ticket!==practiceSeq || who !== owner()) return;
  await fetchAll(ticket);
  if (ticket!==practiceSeq || who !== owner()) return;
  const selection=await loadDate(q);
  if (ticket!==practiceSeq || who !== owner() || !$('vPrac').classList.contains('active')) return;
  dated=selection;
  learnSet=undefined;
  if(dated)tab='lijst';
  session=readSession();inSession=false;gigItem=undefined;focusWork=undefined;docs.clear();
  if(q.has('item')) {
    const item=data.work.find(x=>x.id===Number(q.get('item')));
    if(item&&linked(item)){trainerTarget(item); return}
    tab='lijst';toast(msg('learn.missing'));
  }
  if (q.has('voor')&&!dated&&!q.has('bron')) openFor(q.get('voor')!);
  else if (location.hash === '#prLearnG') focusTarget = '#prLearnG';
  setTab(tab);
  if(dated && !('error' in dated)){
    $('prDate').classList.add('fresh');
    const saved=history.state?.practiceDate;
    if(saved?.owner===owner()&&saved.event===dated.event&&saved.set===dated.set&&saved.rev===dated.rev){
      document.querySelector<HTMLElement>(`#prDate [data-pr-position="${Number(saved.position)}"]`)?.focus({preventScroll:true});
    }else $('vPrac').scrollTop=0;
  }
  const at = focusTarget && document.querySelector<HTMLElement>(focusTarget);
  focusTarget = '';
  if (at) { at.scrollIntoView({ block: 'start' }); at.classList.add('fresh') }
}

// ---------- Van de band: the Leerlijst group ----------
/** The songs the band gave this member (the Leerlijst), as the first group
 *  of the one list (UX §4ap): ticked with the same tick as their own items,
 *  stored once. Here too the member decides whether the band sees the count. */
function learnHtml(open: WorkItem[]): string {
  const l = data.learn, all = data.work.filter(w => w.learn);
  if (!l || !all.length) return '';
  beginMark('learn'); // Begin hier: an invaller opened the leerlijst (startbegin.go)
  const done = all.filter(w => w.done).length, day = l.event_day && l.event_day >= dayKey(now()) ? gigDay(l.event_day) : '';
  const title = [day ? msg('learn.forDay', {day}) : msg('learn.band'), l.made_by ? msg('learn.by', {name:l.made_by}) : ''].filter(Boolean).join(' · ');
  return `<section class="prGroup" id="prLearnG" aria-labelledby="prLearnH">
    <div class="jhead"><h3 id="prLearnH">${icon('flag')} ${esc(title)}</h3>${dated?'':trainSet(learnSet ?? learnGig()?.setlist)}<span class="small" id="prLearnLeft">${done < all.length ? msg('learn.checked', {done, total:all.length}) : msg('learn.allChecked')}</span></div>
    ${open.length ? `<ol class="prq" id="prLearnL">${open.map((w, i) => itemHtml(w, i, open.length)).join('')}</ol>` : `<p class="small">${done < all.length ? msg('learn.noPart') : msg('learn.doneBand')}</p>`}
    <label class="chk small"><input type="checkbox" id="prLearnShare"${l.share ? ' checked' : ''}> ${msg('learn.share')} <span class="small">${msg('learn.shareHint',{count:msg('learn.checked',{done, total:all.length})})}</span></label></section>`;
}
// An explicit Leerlijst link can point beyond the three readiness rings.
let learnSet: number | undefined;
/** The upcoming gig the Leerlijst was made for (its day), else the first
 *  upcoming gig whose set holds one of its songs. */
const learnGig = () => {
  const gigs = data.gigs ?? [], songs = data.work.filter(w => w.learn).map(w => w.song);
  return (data.learn?.event_day ? gigs.find(g => g.day === data.learn!.event_day) : undefined) ?? gigs.find(g => g.songs.some(x => songs.includes(x)));
};
/** The trainer one tap from the group: the grips of that gig's set. */
const trainSet = (setlist?: number) => setlist ? `<button class="sm" data-train-set="${setlist}" data-tip="${esc(msg('learn.trainHint'))}">${icon('repeat')} ${msg('learn.train')}</button>` : '';
/** "Oefen het optreden" from anywhere (the setlist, the session page, the gig
 *  sheet) lands here (UX §4ap): the band's group when the member's Leerlijst
 *  is for that gig or holds its songs, else that gig's ring opened with its
 *  songs and their state. A set with no
 *  upcoming gig has no group: the trainer opens on it, as before. */
function openFor(voor: string): boolean {
  const sid = +(/^setlist:(\d+)$/.exec(voor)?.[1] ?? 0);
  if (location.hash === '#prLearnG' && data.work.some(w => w.learn)) {
    learnSet = setlists.find(s => s.id === sid)?.id;
    tab = 'lijst';
    focusTarget = '#prLearnG';
    return true;
  }
  const gig = (data.gigs ?? []).find(g => g.setlist === sid && daysBetween(dayKey(now()), g.day) >= 0);
  if (!gig) { if (sid) { bronSel = 'setlist:' + sid; bronSec = undefined; tab = 'wissels' } return false }
  tab = 'lijst';
  const mine = data.work.filter(w => w.learn);
  if (mine.length && (learnGig()?.setlist === sid || mine.some(w => gig.songs.includes(w.song)))) { focusTarget = '#prLearnG'; return true }
  openRings.add(gig.day + ':' + gig.setlist);
  focusTarget = `#prReady [data-gig="${gig.day}:${gig.setlist}"]`;
  return true;
}
let focusTarget = '';
async function shareLearn(t: HTMLInputElement) {
  t.disabled = true;
  const r = await api('PUT', '/api/leerlijst/share', { on: t.checked });
  t.disabled = false;
  if (!r.ok) { t.checked = !t.checked; toast(msg('learn.saveFail')); return }
  if (data.learn) data.learn.share = t.checked;
}

// ---------- Werklijst ----------
// Klaar voor het optreden: one ring per upcoming gig, counting only this
// member's own ticks for it (the Leerlijst for that day when there is one,
// else every song on its setlist); never compared with anyone.
const READY: Record<Ready, string> = { klaar: 'learn.ready', leren: 'learn.learning', werk: 'learn.working', open: 'learn.open' };
const whenGig = (days: number) => days <= 0 ? msg('learn.today') : days === 1 ? msg('learn.tomorrow') : msg('learn.days', { n: days });
const gigDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
const openRings = new Set<string>();
function gigReady(g: Gig) {
  // One store: the ring counts the ticks of the one list (UX §4ap).
  const mine = data.work.filter(w => w.learn);
  const forDay = !!mine.length && data.learn?.event_day === g.day;
  return { forDay, rows: readiness(forDay ? mine.map(w => w.song) : g.songs, data.work) };
}
function ring(done: number, total: number, size: number) {
  const r = size / 2 - 4, c = 2 * Math.PI * r, f = total ? done / total : 0;
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="rt"/>${f ? `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="rf" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>` : ''}</svg>`;
}
const upcomingGigs = () => (data.gigs?.length ? data.gigs : data.gig ? [data.gig] : []).filter(g => daysBetween(dayKey(now()), g.day) >= 0);
function readyHtml(open: WorkItem[]): string {
  const gigs = upcomingGigs();
  if (!gigs.length) return sessionHtml(open);
  return `<section id="prReady" class="prReady" aria-label="${esc(msg('learn.prep'))}">${gigs.map((g, n) => {
    const { forDay, rows } = gigReady(g), done = rows.filter(r => r.state === 'klaar').length, key = g.day + ':' + g.setlist;
    const d = daysBetween(dayKey(now()), g.day), opened = openRings.has(key), id = 'prRing' + n;
    const label = rows.length ? msg('learn.forGig',{done,total:rows.length,day:gigDay(g.day)}) : msg('learn.gig',{day:gigDay(g.day)});
    const sub = [g.place, g.setlist_name ? msg('learn.set',{name:g.setlist_name}) : '', whenGig(d)].filter(Boolean).join(' · ');
    const list = !forDay && rows.length ? `<ul class="prReadyL" id="${id}"${opened ? '' : ' hidden'}>${rows.map(r => `<li data-state="${r.state}">
        <span class="prst" aria-hidden="true">${icon(r.state === 'klaar' ? 'check' : r.state === 'open' ? 'maybe' : 'list')}</span>
        <a href="${esc(songHref(r.song,'',undefined,g))}" data-tip="${esc(msg('lesson.open'))}">${esc(songTitle(r.song))}</a><span class="small">${msg(READY[r.state])}</span>
        ${r.state === 'open' || r.state === 'leren' ? `<button class="sm" data-tickready="${r.song}" data-state="${r.state}" aria-label="${msg('context.done')}: ${esc(songTitle(r.song))}">${icon('check')} ${msg('context.done')}</button>` : ''}</li>`).join('')}
        <li class="prTrainRow">${trainSet(g.setlist)}</li></ul>` : '';
    const ringEl = `<span class="prRingN">${ring(done, rows.length, n ? 40 : 60)}<b>${done}/${rows.length}</b></span>`;
    return `<div class="prGig${n ? '' : ' first'}" data-gig="${esc(key)}">
      ${list ? `<button class="prRing" data-ring="${key}" aria-expanded="${opened}" aria-controls="${id}">${ringEl}<span class="prGigT"><b>${esc(label)}</b><span class="small">${esc(sub)}</span></span></button>`
        : `<div class="prRing">${ringEl}<span class="prGigT"><b>${esc(label)}</b><span class="small">${esc(sub)}${forDay ? ` · <a href="#prLearnG">${msg('learn.assigned')}</a>` : ''}</span></span></div>`}
      ${n ? '' : sessionHtml(open, true)}${list}</div>`;
  }).join('')}</section>`;
}
function drawReady() {
  const el = document.getElementById('prReady');
  if (el) el.outerHTML = readyHtml(splitWork(data.work).open.filter(visible));
}
/** Afvinken in the ring is the tick of the one list: the song's Leerlijst
 *  row, or (not on the list yet) a new row for the whole song, ticked at once
 *  and said out loud, so it can be found and reopened under Klaar. */
async function tickReady(b: HTMLButtonElement) {
  const song = +b.dataset.tickready!;
  b.disabled = true;
  const row = data.work.find(w => w.learn && w.song === song && !w.done);
  if (row) {
    if (!await setDone(row.id, true)) { b.disabled = false; return }
  } else {
    const it = await addWork(song, '', '');
    if (!it || !await setDone(it.id, true)) { b.disabled = false; return }
    toast(msg('learn.moved', {title:songTitle(song)}), 4000, 'nod');
  }
  drawList();
  if (row && !data.work.some(w => w.learn && !w.done)) toast(msg('learn.allDone'), 4000, 'nod');
}
const day = (t: number) => new Date(t * 1000).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
/** The slot under a song of the band's list (E91): "Set 2 · A · capo 2 · Akoestisch",
 *  or that it left the set, so a stale list never reads as the gig's. */
function slotLine(li: LearnRow): string {
  if (data.learn?.setlist && li.in_set === false) return ` <span class="prslot gone" data-slot>${esc(msg('learn.leftSet'))}</span>`;
  const bits = [li.set_no ? msg('learn.setNo', { n: li.set_no }) : '', li.slot_key ?? '', li.capo ? msg('learn.capo', { n: li.capo }) : '', li.version_name ?? ''].filter(Boolean);
  return bits.length ? ` <span class="prslot" data-slot>${esc(bits.join(' · '))}</span>` : '';
}
function itemHtml(w: WorkItem, i: number, n: number): string {
  const title = workTitle(w), days = data.gig?.songs.includes(w.song) ? daysBetween(dayKey(now()), data.gig.day) : -1;
  const cue = days < 0 ? '' : msg('learn.cue', {when:whenGig(days)});
  // A song from the band: its reference take and the predecessor's part next to it; ticked, never removed.
  const li = w.learn ? data.learn?.items?.find(x => x.song === w.song) : undefined;
  const slot = li ? slotLine(li) : '';
  const extra = w.learn ? `${li?.part ? `<a class="btn sm" href="/liedjes/${w.song}" data-tip="${esc(msg('learn.layer'))}">${icon('layers')} ${esc(li.part_label ?? '')}</a>` : ''}
      <span class="small">${msg('learn.assignedHint')}</span>`
    : `<button class="sm" data-move="-1"${i === 0 ? ' disabled' : ''}>${icon('up')} ${msg('setlist.up')}</button>
      <button class="sm" data-move="1"${i === n - 1 ? ' disabled' : ''}>${icon('down')} ${msg('setlist.down')}</button>
      <button class="sm" data-del="${w.id}">${msg('setlist.remove')}</button>`;
  return `<li data-id="${w.id}"${w.learn ? ' data-learn' : ''}><button class="sm prtick" data-done="${w.id}" aria-label="${msg('context.done')}: ${esc(title)}${w.section ? ' ' + esc(w.section) : ''}" data-tip="${esc(msg('learn.tick'))}">${icon('check')}</button>
    <a ${linked(w)?`href="${esc(workHref(w))}"`:""} class="prq-a"${w.song && !w.change ? ` data-lesson data-tip="${esc(msg('lesson.open'))}"` : ''}><span class="t">${w.song && !w.change ? icon('play') : ''}<b>${esc(title)}</b>${w.section ? ` <span class="prsec">${esc(w.section)}</span>` : ''}${cue ? ` <span class="prcue">${icon('flag')} ${esc(cue)}</span>` : ''}
      ${targetText(w)?`<span class="prsec">${esc(targetText(w))}</span>`:''}${slot}
      <span class="small prnote">${esc(w.note)}</span></span></a>
    <span class="prbtns">${w.take && w.end ? `<button class="sm prmoment" data-moment="${w.id}" aria-label="${esc(msg('moment.playLabel', { title, span: momentSpan(w.start ?? 0, w.end) }))}" data-tip="${esc(msg('moment.tip'))}">${icon('play')} ${msg('moment.play')} · <span class="prmt">${momentSpan(w.start ?? 0, w.end)}</span></button>` : ''}${li?.reference ? `<a class="btn sm" href="/opnames/${li.reference}" aria-label="${msg('learn.reference')}: ${esc(title)}" data-tip="${esc(msg('learn.referenceHint'))}">${icon('listen')} ${msg('learn.reference')}</a>` : ''}<button class="sm" data-note="${w.id}" aria-label="${esc(msg('setlist.note'))}" data-tip="${esc(msg('context.editNote'))}">${icon('pencil')}</button>
      ${w.song&&!w.change?`<button class="sm" data-wissel="${w.song}" data-sec="${esc(w.section)}" aria-label="${msg('songs.train')}: ${esc(title)}" data-tip="${esc(msg(w.section ? 'learn.partDrill' : 'learn.songDrill'))}">${icon('repeat')}</button>`:''}
      <button class="sm" data-more aria-controls="prExtra${w.id}" aria-expanded="false" aria-label="${esc(msg('learn.more',{title}))}">${icon('dots')}</button></span>
    <div class="prExtra" id="prExtra${w.id}" hidden>
      ${extra}</div></li>`;
}
const meterSize = matchMedia(WIDE);
function drawMeter() {
  const el = document.getElementById('prMaten');
  if (!el || !app.me) return;
  const start = document.getElementById('prStart') ? msg('learn.start') : document.getElementById('prResume') ? msg('learn.continue') : '';
  el.innerHTML = practiceStaff(data.work.filter(visible), dayKey(now()), dated?undefined:upcomingGigs()[0]?.day, meterSize.matches ? 5 : 3, start);
}
function openNextGig() {
  const ring = document.querySelector<HTMLElement>('#prReady .prGig.first');
  if (!ring) return;
  const b = ring.querySelector<HTMLButtonElement>('[data-ring]');
  if (b?.getAttribute('aria-expanded') === 'false') b.click();
  const dest = b ?? ring.querySelector<HTMLElement>('a[href="#prLearnG"]') ?? ring;
  if (dest === ring) dest.tabIndex = -1;
  dest.focus({preventScroll:true});
  ring.scrollIntoView({block:'start'});
}
function openLog(day: string) {
  const log = $<HTMLDetailsElement>('prDone'), heading = log.querySelector('summary')!;
  const items = [...log.querySelectorAll<HTMLElement>('.prlog li')];
  for (const item of items) item.hidden = !!day && item.dataset.day !== day;
  const count = items.filter(item => !item.hidden).length;
  heading.textContent = `${msg('learn.marked')} (${count})${day ? ' · ' + gigDay(day) : ''}`;
  log.querySelector<HTMLElement>('[data-om-log]')!.hidden = !day;
  log.open = true;
  heading.focus({preventScroll:true});
  log.scrollIntoView({block:'start'});
}
function drawList() {
  if (!app.me) return;
  const available=[...parts.values()].flat().concat(data.work.flatMap(partOf));
  if(!available.length || (filter!=='mine'&&!matches(available,filter,0)))filter='';
  const { open, done } = splitWork(data.work.filter(visible));
  const own = open.filter(w => !w.learn), fromBand = open.filter(w => w.learn), group = learnHtml(fromBand);
  // The part filter only over a werklijst with items of one's own: over an empty list it filters nothing (J12).
  const ownAll=splitWork(data.work).open.some(w=>!w.learn);
  const options=dated||!ownAll?'':filterHtml(available,'prFilter',filter);
  // Naar Spotify (spotify.ts): only while the admin offers a member's own Spotify.
  const spot=app.me.spotify&&own.length?`<button class="sm" data-spotify-werk data-tip="${esc(msg('learn.personalSpotify'))}">${icon('listen')} ${msg('setlist.spotify')}</button>`:'';
  const sheets=collecties().filter(c=>c.sid&&!c.loc&&c.chords.length);
  const sync=workState();
  $('prLijst').innerHTML = `${sync.count?`<div class="prSession" role="status">${sync.conflict?`
    <span>${msg('learn.conflict')} ${sync.draft?msg('learn.yourNote')+' · '+esc(sync.draft):''}</span>
    <button class="sm" id="prDiscard">${msg('learn.discard')}</button>`:`<span>${msg('learn.pending',{count:sync.count})}</span>`}
    <button class="sm" id="prRetry">${msg('learn.retry')}</button></div>`:''}${dated?dateHtml(dated):nextHtml()+readyHtml(open)}
    <section id="prMaten" aria-label="${esc(msg('learn.meter'))}"></section>
    ${group}${group ? `<h3 class="prGroupH">${icon('list')} ${msg('learn.mine')}</h3>` : ''}
    <form id="prAdd" class="pradd${addPick ? ' picked' : ''}" role="search"><div class="prAddQ">${icon('search')}<input id="prAddQ" autocomplete="off" placeholder="${esc(msg('learn.find'))}" aria-label="${esc(msg('learn.search'))}" aria-controls="prAddRes" value="${esc(addPick ? pickTitle(addPick) : '')}"${songs.length||sheets.length ? '' : ' disabled'}>
      ${addPick ? `<button type="button" class="sm" id="prAddX" aria-label="${esc(msg('learn.other'))}">${icon('x')}</button>` : ''}</div>
      <div id="prAddRes" class="prAddRes" role="listbox" hidden></div>
      <div class="prAddMore"${addPick ? '' : ' hidden'}><select id="prAddPart" hidden aria-label="${esc(msg('learn.part'))}"></select>
      <select id="prAddSec" aria-label="${esc(msg('learn.which'))}"><option value="">${msg('learn.whole')}</option></select>
      <input id="prAddNote" maxlength="200" placeholder="${esc(msg('learn.example'))}" aria-label="${esc(msg('setlist.note'))}">
      <button id="prAddGo" class="pri">${icon('plus')} ${msg('learn.add')}</button></div></form>
    ${options||spot?`<div class="jhead"><span class="small">${msg('learn.left',{count:own.length})}</span>${options}${spot}</div>`:''}
    ${own.length ? `<ol class="prq" id="prWork">${own.map((w, i) => itemHtml(w, i, own.length)).join('')}</ol>`
    : filter&&!dated?`<p class="small">${msg('learn.noWorkPart')}</p>`: group ? `<p class="small">${msg('learn.noPersonal')}</p>` : `<div class="empty"><akkoord-mascot></akkoord-mascot><p>${msg('learn.empty')}</p><p class="small">${msg('learn.emptyHint',{icon:icon('list'),action:byPointer(msg('learn.click'),msg('learn.tap'))})}</p></div>`}
    ${done.length ? `<details id="prDone"><summary>${msg('learn.marked')} (${done.length})</summary><button class="sm" data-om-log="" hidden>${msg('learn.allDays')}</button><ul class="prlog">${done.map(w => `<li data-id="${w.id}" data-day="${dayKey(w.done!)}"><span class="small">${esc(day(w.done!))}</span>
      <a ${linked(w)?`href="${esc(workHref(w))}"`:""}>${esc(workTitle(w))}</a>${targetText(w)?` <span class="prsec">${esc(targetText(w))}</span>`:""}${w.section ? ` <span class="prsec">${esc(w.section)}</span>` : ''}${w.note ? ` <span class="small">${esc(w.note)}</span>` : ''}
      ${w.learn ? ` <span class="small">${msg('learn.band').toLocaleLowerCase(locale())}</span>` : ''}<span class="sp"></span><button class="sm" data-reopen="${w.id}">${icon('undo')} ${msg('learn.reopen')}</button>${w.learn ? '' : `<button class="sm" data-del="${w.id}" aria-label="${esc(msg('setlist.delete'))}">${icon('x')}</button>`}</li>`).join('')}</ul></details>` : ''}
    <p class="small">${group ? msg('learn.private') : msg('learn.privateOwn')}</p>`;
  drawMeter();
  if (addPick) fillTarget();
  // The tab's badge (tiers.ts) counts the band's songs still open: keep it current while ticking.
  const badge = document.getElementById('learnBadge'), left = data.work.filter(w => w.learn && !w.done).length;
  if (badge && data.learn) { badge.hidden = !left; badge.textContent = String(left) }
}
// Adding: one search field over the songs and collecties; picking one opens
// its part, section and note, and Op werklijst.
let addPick = '';
const sheetList = () => collecties().filter(c => c.sid && !c.loc && c.chords.length);
const pickTitle = (v: string) => v.startsWith('c') ? sheetList().find(c => 'c' + c.sid === v)?.name || msg('learn.collection') : songTitle(+v);
const fold = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function drawPicks() {
  const q = fold($<HTMLInputElement>('prAddQ').value.trim()), box = $('prAddRes');
  const all = [...songs.map(s => ({ v: String(s.id), t: s.title, k: msg('songs.add') })), ...sheetList().map(c => ({ v: 'c' + c.sid, t: c.name || msg('songs.untitled'), k: msg('learn.collection') }))];
  const hits = q ? all.filter(x => fold(x.t).includes(q)).slice(0, 12) : all.slice(0, 8);
  box.hidden = !hits.length || addPick !== '';
  box.innerHTML = hits.map((x, i) => `<button type="button" role="option" data-addpick="${x.v}" class="${i ? '' : 'on'}"><b>${esc(x.t)}</b><span class="small">${x.k}</span></button>`).join('');
}
function pick(v: string) {
  addPick = v;
  const form = $('prAdd');
  form.classList.add('picked');
  $<HTMLInputElement>('prAddQ').value = pickTitle(v);
  $('prAddRes').hidden = true;
  form.querySelector<HTMLElement>('.prAddMore')!.hidden = false;
  if (!document.getElementById('prAddX')) form.querySelector('.prAddQ')!.insertAdjacentHTML('beforeend', `<button type="button" class="sm" id="prAddX" aria-label="${esc(msg('learn.other'))}">${icon('x')}</button>`);
  fillTarget();
  $('prAddNote').focus();
}
function unpick() {
  addPick = '';
  const form = $('prAdd');
  form.classList.remove('picked');
  form.querySelector<HTMLElement>('.prAddMore')!.hidden = true;
  document.getElementById('prAddX')?.remove();
  const q = $<HTMLInputElement>('prAddQ'); q.value = ''; q.focus(); drawPicks();
}
function fillTarget() {
  const song=addPick.startsWith('c')?0:+addPick;
  const sec=$<HTMLSelectElement>('prAddSec');
  partSelect($('prAddPart'),parts.get(song)??[],app.me!.id);
  sec.hidden=!song;sec.value='';
  if(song) fillSections(sec,song,'');
}

/** Fill a section select with a song's sections. */
async function fillSections(sel: HTMLSelectElement, song: number, want: string) {
  const d = await songDoc(song);
  if(!sel.isConnected||+addPick!==song)return;
  const secs = [...new Set((d?.song.sections ?? []).map(s => s.name).filter(Boolean))];
  if (want && !secs.includes(want)) secs.push(want);
  sel.innerHTML = `<option value="">${msg('learn.whole')}</option>${secs.map(s => `<option${s === want ? ' selected' : ''}>${esc(s)}</option>`).join('')}`;
}

async function submitAdd() {
  const song = addPick.startsWith('c') ? 0 : +addPick, section = $<HTMLSelectElement>('prAddSec').value, note = $<HTMLInputElement>('prAddNote').value.trim();
  const sheet=addPick.startsWith('c')?Number(addPick.slice(1)):0;
  if(!song&&!sheet)return;
  const part=parts.get(song)?.find(p=>p.key===$<HTMLSelectElement>('prAddPart').value);
  const it=await addWork(song||0,song?section:'',note,song?partSnapshot(part):{sheet});
  if(it&&!visible(it)) filter='';
  if (!it) return;
  addPick = '';
  drawList();
  $('prWork')?.querySelector(`[data-id="${it.id}"]`)?.classList.add('fresh');
}

function expandRow(li:HTMLElement, open:boolean) {
  li.querySelector('[data-more]')?.setAttribute('aria-expanded',String(open));
  li.querySelector<HTMLElement>('.prExtra')!.hidden=!open;
}
async function listClick(t: HTMLElement) {
  const li = t.closest<HTMLElement>('li[data-id]'), id = li ? +li.dataset.id! : 0;
  if (!id) return;
  const more=t.closest('[data-more]');
  if (more) {
    expandRow(li!,more.getAttribute('aria-expanded')!=='true');
    return;
  }
  if (t.closest('[data-done]')) {
    li!.classList.add('ticking');
    const ok = await setDone(id, true);
    drawList();
    if (ok && li!.hasAttribute('data-learn') && !data.work.some(w => w.learn && !w.done)) toast(msg('learn.allDone'), 4000, 'nod');
    return;
  }
  if (t.closest('[data-reopen]')) { await setDone(id, false); drawList(); return }
  const mv = t.closest<HTMLElement>('[data-move]')?.dataset.move;
  if (mv) {
    const all=splitWork(data.work).open.filter(w=>!w.learn);
    const ids=reorderWork(all,all.filter(visible),id,+mv);
    if(!await work('PUT','/order',{ids}))return;
    ids.forEach((x, i) => { const w = data.work.find(y => y.id === x); if (w) w.pos = i + 1 });
    drawList();
    const row=$('prWork')?.querySelector<HTMLElement>(`[data-id="${id}"]`);
    if(row){
      expandRow(row,true);
      (row.querySelector<HTMLElement>(`[data-move="${mv}"]:not(:disabled)`)??row.querySelector<HTMLElement>('[data-more]'))?.focus();
    }

    return;
  }
  const del = t.closest<HTMLButtonElement>('[data-del]');
  if (del) {
    if (!del.classList.contains('armed')) { del.classList.add('armed'); del.innerHTML = msg('learn.remove'); setTimeout(() => { if (del.isConnected) { del.classList.remove('armed'); del.textContent = msg('setlist.remove') } }, 4000); return }
    if (await work('DELETE', `/${id}`)) { data.work = data.work.filter(w => w.id !== id); drawList() }
    return;
  }
  if (t.closest('[data-note]')) editNote(li!, id);
  // Speel dat moment (M45): the take from where it went wrong, on repeat.
  if (t.closest('[data-moment]')) {
    const w = data.work.find(x => x.id === id);
    if (w?.take && w.end && !await playMoment(w.take, w.start ?? 0, w.end)) toast(msg('moment.gone'), 5000, 'sad');
  }
}

function editNote(li: HTMLElement, id: number) {
  const w = data.work.find(x => x.id === id), span = li.querySelector<HTMLElement>('.prnote');
  if (!w || !span) return;
  const inp = document.createElement('input');
  inp.className = 'prnote-in'; inp.maxLength = 200; inp.value = w.note; inp.setAttribute('aria-label', msg('setlist.note'));
  inp.placeholder = msg('learn.noteGoal');
  const link = li.querySelector('.prq-a')!;
  link.replaceWith(inp);
  inp.focus();
  let done = false;
  const save = async (keep: boolean) => {
    if (done) return; done = true;
    if (keep && inp.value.trim() !== w.note) { const it = await work('PATCH', `/${id}`, { note: inp.value }); if (it && it !== true) upsert(it) }
    // Keep sibling controls alive through blur so Tab and a tap still reach them.
    const restore = document.activeElement === inp;
    span.textContent = data.work.find(x => x.id === id)?.note ?? w.note;
    inp.replaceWith(link);
    if (restore) li.querySelector<HTMLButtonElement>('[data-note]')?.focus({ preventScroll: true });
  };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); save(true) } if (e.key === 'Escape') save(false) };
  inp.onblur = () => save(true);
}

// ---------- Trainer (Wisseltrainer) ----------
// One trainer for any bron (music/bron.ts): a song or one of its sections, a
// setlist or the next gig (with the gig's transpose and capo), the werklijst,
// or a collectie. Three drills over the same chords: Wissels (A <-> B),
// Reeks (a loop as played) and Door elkaar (random wissels from the bron).
// No scores: a drill only remembers its tempo, per vorm, across songs.
type Mode = 'wissels' | 'reeks' | 'mix';
let bronSel = '', bronSec: string | undefined, mode: Mode = 'wissels';
let bron: Bron<Grip> | null = null;
/** What a drill from this bron is stored against: one song, or a synced collectie. */
type SourceRef = { song: number; sheet: number; snap?: { kind: string; id: number } };
let bronRef:SourceRef = { song: 0, sheet: 0 };
let setlists:SetSource[]=[];

const docs = new Map<number, { song: Song; sheet: Grip[]; body: string; versionOf?: number; versionName?: string }>();
async function songDoc(id: number) {
  const who=owner();
  if (docs.has(id)) return docs.get(id)!;
  const r = await api<any>('GET', `/api/songs/${id}`);
  if (!r.ok || who!==owner()) return null;
  const d = { song: parseSong(r.j.body), sheet: (r.j.sheet?.chords ?? []) as Grip[], body: r.j.body as string, versionOf: r.j.version_of, versionName: r.j.version_name };
  docs.set(id, d);
  return d;
}
/** The player's grips for a parsed song (its tuning applies to the library defaults). */
function resolver(song: Song, sheet: Grip[]) {
  useTuning(parseTuning(song.meta.tuning));
  return (sym: string, sec: string) => resolve(sym, sec || null, sheet, song).grip;
}
async function songPart(id: number, section?: string, item?: SetItem): Promise<Bron<Grip> | null> {
  // Read the pinned chart while keeping the parent song as the source.
  const version = item?.version;
  const d = await songDoc(version || id);
  if (!d || version && d.versionOf !== id) return null;
  const transpose = item?.transpose ?? 0, capo = item?.capo ?? null;
  const g = transpose || capo !== null ? gigSong(d.body, d.sheet, transpose, capo) : { song: d.song, sheet: d.sheet };
  const title = version && d.versionName ? songTitle(id) + ' · ' + d.versionName : songTitle(id);
  // mergeBronnen keys a series by chart and section name. Two versions
  // of the same verse can have different changes and different tempos.
  return songBron(g.song, resolver(g.song, g.sheet), { id: version || id, title }, section);
}

/** Old drill rows (no shapes yet) get their shapes from the song as it is now. */
const rekeyed = new Map<number, string>();
async function rekey() {
  for (const d of data.drills) {
    if (d.shapes || !d.song || !d.id || rekeyed.has(d.id)) continue;
    const doc = await songDoc(d.song);
    rekeyed.set(d.id, doc ? oldShapes(d.change, d.section, resolver(doc.song, doc.sheet)) : '');
  }
}
const drillsNow = () => allDrills().map(d => ({ ...d, shapes: d.shapes || (d.id ? rekeyed.get(d.id) ?? '' : '') }));
const tempoOf = (shapes: string, label: string) => rememberedTempo(drillsNow(), shapes, label, bronRef.song);

function bronOptions(): string {
  const o = (v: string, l: string) => `<option value="${esc(v)}"${v === bronSel ? ' selected' : ''}>${esc(l)}</option>`;
  const open = splitWork(data.work).open, colls = collecties().filter(c => c.chords.length);
  const inOef = songs.filter(s => s.status === 'oefenen');
  return (data.gig ? o('gig', `${msg('learn.nextGig')}: ${data.gig.setlist_name ?? msg('agenda.setlist').toLocaleLowerCase(locale())}`) : '')
    + (open.length ? o('lijst', msg('learn.allWork')) : '')
    + (colls.length ? `<optgroup label="${msg('search.collections')}">${colls.map(c => o('coll:' + c.id, c.name || msg('songs.untitled'))).join('')}</optgroup>` : '')
    + (setlists.length ? `<optgroup label="${msg('rail.setlijsten')}">${setlists.map(s => o('setlist:' + s.id, s.name || msg('agenda.setlist'))).join('')}</optgroup>` : '')
    + (inOef.length ? `<optgroup label="${msg('learn.practising')}">${inOef.map(s => o('song:' + s.id, s.title)).join('')}</optgroup>` : '')
    + `<optgroup label="${msg('learn.allSongs')}">${songs.filter(s => s.status !== 'oefenen').map(s => o('song:' + s.id, s.title)).join('')}</optgroup>`;
}

/** Build the chosen bron. */
const namesMatch=(pair:Wissel<Grip>, target:WorkItem)=>[pair.a.sym+'>'+pair.b.sym,pair.b.sym+'>'+pair.a.sym].includes(target.change||'');
function pairMatches(pair:Wissel<Grip>, target:WorkItem) {
  return target.shapes ? target.shapes===pair.key : namesMatch(pair,target);
}
/** The saved change in this source: its own grips, else the same chords on the instrument played now
 *  (J57: the Bezetting part, the band profile or the roles may pick another instrument than the one it was saved on). */
const findPair=(wissels:Wissel<Grip>[], target:WorkItem)=>wissels.find(x=>pairMatches(x,target))??(target.shapes?wissels.find(x=>namesMatch(x,target)):undefined);
async function fromWork(w:WorkItem) {
  const c=w.sheet?collecties().find(s=>!s.loc&&s.sid===w.sheet):null;
  const source=w.song?await songPart(w.song,w.section||undefined)
    :c?collectieBron(c.name,c.chords.filter(g=>instOf(g)===instrument().id),c.id):null;
  if(!w.change||!source)return source;
  const pair=findPair(source.wissels,w);
  return pair?{title:source.title,grips:[pair.a,pair.b],wissels:[pair],reeksen:[]}:null;
}
async function loadBron() {
  let bron: Bron<Grip> | null;
  const [kind, idS] = bronSel.split(':'), id = +idS;
  let bronRef:SourceRef = { song: 0, sheet: 0 };
  let note = '';
  if (kind === 'song') {
    bron = await songPart(id, bronSec, gigItem);
    if(gigItem?.transpose||gigItem?.capo!=null) note=msg('learn.gigKey');
    bronRef = { song: id, sheet: 0, snap: { kind: 'song', id } };
  } else if (kind === 'setlist' || kind === 'gig') {
    const sid = kind === 'gig' ? data.gig?.setlist ?? 0 : id;
    const sl = setlists.find(s => s.id === sid);
    const parts: Bron<Grip>[] = [];
    let moved = 0;
    for (const it of sl?.items ?? []) {
      if (!it.song) continue;
      if (it.transpose || it.capo != null) moved++;
      const b = await songPart(it.song, undefined, it);
      if (b) parts.push(b);
    }
    bron = sl ? mergeBronnen(kind === 'gig' ? `${msg('learn.show')}: ${sl.name}` : sl.name, parts) : null;
    bronRef = { song: 0, sheet: 0, snap: { kind, id: sid } };
    if (moved) note = tn('learn.movedForGig', moved);
  } else if (kind === 'lijst') {
    const parts: Bron<Grip>[] = [];
    for (const w of splitWork(data.work).open) { const b = await fromWork(w); if (b) parts.push(b) }
    bron = mergeBronnen(msg('learn.mine'), parts);
  } else if (kind === 'coll') {
    const c = collecties().find(x => x.id === idS);
    useTuning(TUNINGS[0]);
    const mine = (c?.chords ?? []).filter(g => instOf(g) === instrument().id);
    bron = c ? collectieBron(c.name, mine as Grip[], c.id) : null;
    bronRef = { song: 0, sheet: c && !c.loc && c.sid ? c.sid : 0 };
    if (c && mine.length < c.chords.length) note = msg('learn.otherInstrument',{n:c.chords.length-mine.length});
  } else bron = null;
  await rekey();
  return {note,bron,bronRef};
}

const small = (g: Grip | null, n: string) => g ? dia({ ...g, n }, { ...look(), title: false }) : `<span class="prq-unk">${esc(n)}</span>`;
const whereText = (w: Wissel<Grip>) => {
  const names = w.where.map(x => (bronSel.startsWith('song:') ? '' : (x.title ?? '') + (x.section ? ' ' : '')) + (x.section || '')).filter(Boolean);
  return [...new Set(names)].slice(0, 4).join(', ') + (names.length > 4 ? ' …' : '');
};

let generation=0;
async function drawWissel() {
  const render=++generation, who=owner();
  stopDrill(false);
  const el = $('prWissel');
  if (!app.me) return;
  if (!bronSel) {
    const q = splitWork(data.work).open;
    bronSel = q.length ? 'lijst' : songs[0] ? 'song:' + songs[0].id : '';
  }
  const origin = /^(song|setlist):(\d+)$/.exec(bronSel);
  const event = dated && !('error' in dated) && dated.set === Number(origin?.[2]) ? dated.event : undefined;
  const back = origin?.[1] === 'song' ? `<a class="btn sm" href="/liedjes/${origin[2]}${bronSec ? '?sectie='+encodeURIComponent(bronSec) : ''}">${msg('learn.sheet')}</a>`
    : origin ? `<a class="btn sm" href="/setlijsten/${origin[2]}${event ? '?event=' + event : ''}">${msg('agenda.setlist')}</a>` : '';
  el.innerHTML = `${progressHtml()}<div class="row prbron"><label for="prBron">${msg('learn.source')}</label><select id="prBron" ${inSession?'disabled':''}>${bronOptions()}</select>${back}
    ${bronSec !== undefined ? `<span class="prsec">${esc(bronSec || msg('learn.unnamed'))}</span><button class="sm" data-a="whole" data-tip="${esc(msg('learn.wholeSong'))}" aria-label="${esc(msg('learn.wholeSong'))}">${icon('x')}</button>` : ''}
    <span class="sp"></span><button class="sm" id="prAddColl" hidden>${icon('list')} ${msg('learn.add')}</button><button class="sm" id="prFind" hidden data-tip="${esc(msg('learn.whereHint'))}">${msg('learn.where')}</button><button class="sm" id="prSnap" hidden data-tip="${esc(msg('learn.saveHint'))}">${icon('plus')} ${msg('learn.save')}</button></div>
    <p class="small" id="prBronNote">${msg('learn.lookup')}</p>
    <div class="seg prmodes" role="tablist" aria-label="${esc(msg('learn.type'))}">
      <button role="tab" data-mode="wissels" data-tip="${esc(msg('learn.changesHint'))}">${msg('learn.changes')}</button>
      <button role="tab" data-mode="reeks" data-tip="${esc(msg('learn.sequenceHelp'))}">${msg('learn.series')}</button>
      <button role="tab" data-mode="mix" data-tip="${esc(msg('learn.shuffleHint'))}">${msg('learn.shuffle')}</button></div>
    <div id="prDrillBox"></div><div id="prList"></div>`;
  if (!bronSel) { $('prBronNote').textContent = msg('learn.noSources'); return }
  const want = bronSel + '|' + bronSec;
  const source = await loadBron();
  if (who!==owner()||render!==generation||tab!=='wissels'||want !== bronSel + '|' + bronSec || !$('prBronNote')) return;
  const {note}=source;
  bron=source.bron;bronRef=source.bronRef;
  const b = bron;
  $('prSnap').hidden = !b || bronSel.startsWith('coll:') || !b.grips.some(g => g.grip);
  $('prAddColl').hidden=!bronRef.sheet||data.work.some(w=>w.sheet===bronRef.sheet&&!w.change&&!w.done);
  $('prAddColl').onclick=async()=>{
    if(!bronRef.sheet)return;
    const it=await addWork(0,'','',{sheet:bronRef.sheet});
    if(it&&render===generation){$('prAddColl').hidden=true;toast(msg('learn.collectionAdded'))}
  };
  $('prFind').hidden = !b || !bronSel.startsWith('coll:');
  $('prBronNote').textContent = b ? `${tn('learn.grips',b.grips.length)} · ${tn('learn.changes',b.wissels.length)} · ${tn('learn.series',b.reeksen.length)}${note ? '. ' + note : ''}` : msg('learn.notFound');
  drawMode();
  if(!b) return;
  if(focusWork?.change) {
    const target=focusWork;
    const pair=findPair(b.wissels,target);
    if(pair)openDrill(wisselSpec(pair));
    else $('prBronNote').textContent=msg('learn.stale');
  } else if (inSession) {
    if(b.reeksen.length) openDrill(reeksSpec(b.reeksen[0]));
    else if(b.wissels.length)openDrill(wisselSpec(b.wissels[0]));
    else $('prBronNote').textContent=msg('learn.noExercise');
  }
}

function drawMode() {
  for (const x of $('prWissel').querySelectorAll<HTMLElement>('[data-mode]')) { x.classList.toggle('on', x.dataset.mode === mode); x.setAttribute('aria-selected', String(x.dataset.mode === mode)) }
  const el = $('prList'), b = bron;
  if (!b) { el.innerHTML = ''; return }
  const tempo = (t: number | null) => t ? `<span class="small prtempo">${icon('metro')} ${t} BPM</span>` : '';
  if (mode === 'wissels') {
    el.innerHTML = b.wissels.length ? `<ol class="prch" id="prChanges">${b.wissels.map((w, i) => `<li data-key="${esc(w.key)}">
      <span class="prpair"><span class="dg">${small(w.a.grip, w.a.sym)}</span><b>${esc(w.a.sym)}</b>${icon('repeat')}<b>${esc(w.b.sym)}</b><span class="dg">${small(w.b.grip, w.b.sym)}</span></span>
      <span class="t"><span><span class="lv lv-${w.cost.level}">${msg(levelKey[w.cost.level])}</span> ${w.count}×${whereText(w) ? ' · ' + esc(whereText(w)) : ''}</span>
        <span class="small">${w.cost.hints.map(changeHint).map(esc).join(' · ')}</span>${tempo(tempoOf(shapesOf([w.a, w.b], false), `${w.a.sym}>${w.b.sym}`))}</span>
      <button class="sm pri" data-drill="${i}">${icon('play')} ${msg('rail.oefenen')}</button></li>`).join('')}</ol>`
      : `<p class="small">${msg('learn.noChanges')}</p>`;
  } else if (mode === 'reeks') {
    el.innerHTML = b.reeksen.length ? `<ol class="prch prreeks" id="prReeksen">${b.reeksen.map((r, i) => `<li data-reeks="${esc(r.id)}">
      <span class="t"><b>${esc(r.name)}</b> <span class="small">${r.steps.map(s => esc(s.sym)).join(' ')}</span>${tempo(tempoOf(shapesOf(r.steps, true), r.steps.map(s => s.sym).join(' ')))}</span>
      <span class="prchain">${r.steps.slice(0, 8).map(s => `<span class="dg">${small(s.grip, s.sym)}</span>`).join('')}</span>
      <button class="sm pri" data-reeks-go="${i}">${icon('play')} ${msg('rail.oefenen')}</button></li>`).join('')}</ol>`
      : `<p class="small">${msg('learn.noSeries')}</p>`;
  } else {
    const t = tempoOf(mixShapes(b), 'mix:' + b.title);
    el.innerHTML = b.wissels.length ? `<div class="prmix"><p>${msg('learn.shuffleHelp',{name:esc(b.title)})}</p>
      <p class="small">${tn('learn.grips',b.grips.length)}, ${tn('learn.changes',b.wissels.length)}.${t ? ` ${msg('learn.lastTempo',{bpm:t})}` : ''}</p>
      <button class="pri" id="prMixGo">${icon('play')} ${msg('rail.oefenen')}</button></div>` : `<p class="small">${msg('learn.noChanges')}</p>`;
  }
}
/** Door elkaar remembers its tempo for this set of shapes. */
const mixShapes = (b: Bron<Grip>) => b.grips.every(g => g.key) ? b.grips.map(g => g.key).sort().join('>') : '';

// ---------- drill ----------
// One engine for all three: a sequence of steps on the click, `beats` beats
// per chord, the current grip big and the next one beside it.
interface DrillSpec { kind: 'drill' | 'reeks' | 'mix'; label: string; shapes: string; steps: () => Step<Grip>[]; song: number; chart?: number; section: string }
// Read the tempo and meter from the chart. The practice log and work list
// still refer to the parent song, even for a pinned arrangement.
const drillSource = (chart: number) => ({ chart, song: docs.get(chart)?.versionOf || chart });
const drillDoc = (spec: DrillSpec) => docs.get(spec.chart || spec.song);
let drill: { spec: DrillSpec; seq: Step<Grip>[]; start: number; secs: number; timer: number; click: Run | null; running: boolean; bpm: number; shown: number } | null = null;

function defaultBpm(spec: DrillSpec): number {
  const remembered = tempoOf(spec.shapes, spec.label);
  const d = drillDoc(spec);
  const tempo = d ? parseTempo(d.song.meta.tempo) : null;
  return clampBpm(remembered || tempo || pref.bpm || 60);
}

function openDrill(spec: DrillSpec, bpm = defaultBpm(spec)) {
  stopDrill(false);
  drill = { spec, seq: spec.steps(), start: 0, secs: pref.seconds, timer: 0, click: null, running: false, bpm, shown: -1 };
  const box = $('prDrillBox');
  box.innerHTML = `<div class="prdrill" id="prDrill">
    <p class="prdtitle"><b>${esc(spec.kind === 'mix' ? msg('learn.shuffle') : spec.kind === 'reeks' ? msg('learn.series') : msg('learn.change'))}</b> <span class="small">${esc(spec.label)}</span></p>
    <div class="prbig" id="prBig"></div>
    <div class="prbeat" id="prBeat" aria-hidden="true"></div>
    <div class="row prctl">
      <span class="dk-grp"><button class="sm" data-b="-4" aria-label="${esc(msg('learn.slower'))}">−</button><b id="prBpm">${bpm}</b> BPM<button class="sm" data-b="4" aria-label="${esc(msg('learn.faster'))}">+</button></span>
      <select id="prBeats" aria-label="${esc(msg('learn.beats'))}">${[1, 2, 4, 8].map(n => `<option value="${n}"${n === pref.beats ? ' selected' : ''}>${tn('learn.beatCount',n)}</option>`).join('')}</select>
      <label class="chk"><input type="checkbox" id="prClick"${pref.click ? ' checked' : ''}> ${msg('learn.clickTrack')}</label>
      <select id="prSecs" aria-label="${esc(msg('setlist.duration'))}">${[30, 60, 120, 300].map(s => `<option value="${s}"${s === pref.seconds ? ' selected' : ''}>${s===30 ? tn('learn.seconds',s) : tn('learn.minutes',s/60)}</option>`).join('')}</select>
    </div>
    <div class="row prgo"><button class="pri" id="prGo">${icon('play')} ${msg('learn.begin')}</button><button id="prStop" hidden>${msg('learn.stop')}</button><span class="sp"></span><button id="prClose" aria-label="${inSession?msg('learn.otherExercises'):msg('common.close')}">${inSession?msg('learn.otherExercises'):icon('x')}</button></div>
    <p id="prLeft" class="small prleft">${msg('learn.switchHint')}</p>
    <p id="prRes" class="prres" hidden></p></div>`;
  showStep(0);
  box.querySelector<HTMLElement>('#prDrill')!.onclick = e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-b]')?.dataset.b;
    if (b && drill && !drill.running) { drill.bpm = clampBpm(drill.bpm + +b); $('prBpm').textContent = String(drill.bpm) }
    if (t.closest('#prGo')) startDrill();
    if (t.closest('#prStop')) stopDrill(true);
    if (t.closest('#prClose')) { stopDrill(false); box.innerHTML = '' }
    const again = t.closest<HTMLElement>('[data-again]')?.dataset.again;
    if (again && drill) { drill.bpm = clampBpm(+again); $('prBpm').textContent = String(drill.bpm); $('prRes').hidden = true; startDrill() }
    if (t.closest('[data-addchange]') && drill) addChange(drill.spec, t.closest<HTMLButtonElement>('button')!);
  };
  $<HTMLInputElement>('prClick').onchange = e => { pref.click = (e.target as HTMLInputElement).checked; savePref() };
  $<HTMLSelectElement>('prSecs').onchange = e => { pref.seconds = +(e.target as HTMLSelectElement).value; savePref(); if (drill) drill.secs = pref.seconds };
  $<HTMLSelectElement>('prBeats').onchange = e => { pref.beats = +(e.target as HTMLSelectElement).value; savePref() };
  if(inSession)$('vPrac').scrollTop=0;
  else box.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

/** Show step i of the sequence (and the next one, smaller). */
function showStep(i: number) {
  if (!drill) return;
  const seq = drill.seq, cur = seq[i % seq.length], next = seq[(i + 1) % seq.length];
  drill.shown = i;
  const big = (s: Step<Grip>) => s.grip ? dia({ ...s.grip, n: s.sym }, look()) : `<div class="prq-unk big">${esc(s.sym)}<span class="small">${msg('learn.noGrip')}</span></div>`;
  $('prBig').innerHTML = `<div class="prnow" data-sym="${esc(cur.sym)}">${big(cur)}</div><span class="arr">${icon('right')}</span><div class="prnext" data-sym="${esc(next.sym)}">${big(next)}</div>`;
}

let releaseClick:(()=>void)|undefined;
function startDrill() {
  if (!drill) return;
  const d = drill, meta = drillDoc(d.spec)?.song.meta;
  const m = parseMeter(meta?.time, meta?.tempo);
  const lead = pref.click ? barLen(d.bpm, m) : 0; // one bar to count in
  if (d.spec.kind === 'mix') d.seq = d.spec.steps(); // a fresh walk every time
  setDoing('practice', true);
  d.running = true; d.secs = pref.seconds; d.start = performance.now() + lead * 1000;
  if(pref.click)releaseClick=claimPlayback('click',()=>void stopDrill(false));
  try { d.click = pref.click ? run(0, d.bpm, m, { countIn: true, clicks: true }) : null } catch { d.click = null }
  $('prGo').hidden = true; $('prStop').hidden = false; $('prRes').hidden = true;
  for (const x of $('prDrill').querySelectorAll<HTMLButtonElement>('[data-b], #prBeats')) x.disabled = true;
  showStep(0);
  const beatS = 60 / d.bpm, per = Math.max(1, pref.beats);
  const tick = () => {
    if (!drill?.running) return;
    const t = (performance.now() - d.start) / 1000;
    if (t < 0) $('prLeft').textContent = msg('learn.countdown',{n:Math.ceil(-t / beatS)});
    else {
      const beat = Math.floor(t / beatS), i = Math.floor(beat / per);
      if (i !== d.shown) showStep(i);
      $('prBeat').innerHTML = Array.from({ length: per }, (_, k) => `<i class="${k === beat % per ? 'on' : ''}"></i>`).join('');
      $('prLeft').textContent = msg('learn.remaining',{n:Math.max(0,Math.ceil(d.secs-t))});
    }
    if (t >= d.secs) { stopDrill(true); return }
    d.timer = window.setTimeout(tick, 40);
  };
  tick();
}

async function stopDrill(keep: boolean) {
  if (!drill || !drill.running) return;
  const d = drill;
  releaseClick?.();releaseClick=undefined;
  setDoing('practice', false);
  d.running = false; clearTimeout(d.timer); d.click?.stop(); d.click = null;
  const secs = Math.min(d.secs, Math.round((performance.now() - d.start) / 1000));
  if (!$('prDrill')) return;
  for (const x of $('prDrill').querySelectorAll<HTMLButtonElement>('[data-b], #prBeats')) x.disabled = false;
  $('prGo').hidden = false; $('prStop').hidden = true; $('prBeat').innerHTML = '';
  if (!keep || secs < 5) { $('prLeft').textContent = msg('learn.tooShort'); return }
  $('prLeft').textContent = msg('learn.done');
  const body: Drill = { song: d.spec.song, sheet: bronRef.sheet || undefined, section: d.spec.section, kind: d.spec.kind, change: d.spec.label.slice(0, 200), shapes: d.spec.shapes, bpm: d.bpm, seconds: secs, at: now() };
  if (!await sendDrill(body)) return;
  if(drill!==d||!$('prRes'))return;
  drawMode(); // the remembered tempo shows in the list
  const step = d.bpm < 100 ? 4 : 5, res = $('prRes');
  res.hidden = false;
  res.innerHTML = `${msg('learn.repeatAt',{duration:secs >= 60 && secs % 60 === 0 ? tn('learn.minutes',secs/60) : tn('learn.seconds',secs), bpm:d.bpm})}
    <button class="sm" data-again="${d.bpm - step}">${d.bpm - step}</button><button class="sm" data-again="${d.bpm}">${d.bpm}</button><button class="sm pri" data-again="${d.bpm + step}">${d.bpm + step} BPM</button>
    ${d.spec.kind === 'drill' && (d.spec.song||bronRef.sheet) ? addChangeBtn(d.spec) : ''}`;
  mascot('nod');
}

const onList = (spec: DrillSpec) => data.work.some(w => !w.done && (w.part||'')===(focusWork?.part||'') && w.song === spec.song && w.section === spec.section && (w.sheet||0)===bronRef.sheet && (spec.shapes?w.shapes===spec.shapes:w.change===spec.label));
const addChangeBtn = (spec: DrillSpec) => onList(spec) ? `<span class="small">${msg('learn.working')}</span>`
  : `<button class="sm" data-addchange data-tip="${esc(msg('learn.addChange'))}">${icon('list')} ${msg('learn.add')}</button>`;
/** A wissel from the trainer onto the work list, independent of the source note. */
async function addChange(spec: DrillSpec, btn: HTMLButtonElement) {
  btn.disabled = true;
  const it = await addWork(spec.song,spec.section,'',{
    sheet:bronRef.sheet||undefined, change:spec.label,shapes:spec.shapes,
    ...(focusWork?.part?partSnapshot(partOf(focusWork)[0]):{}),
  });
  if (it) btn.outerHTML = `<span class="small">${msg('learn.working')}</span>`; else btn.disabled = false;
}

function wisselSpec(w: Wissel<Grip>): DrillSpec {
  const src = w.where.find(x => x.song) ?? w.where[0];
  return { kind: 'drill', label: `${w.a.sym}>${w.b.sym}`, shapes: shapesOf([w.a, w.b], false), steps: () => [w.a, w.b], ...drillSource(src?.song ?? bronRef.song), section: w.where.length === 1 || bronSec !== undefined ? src?.section ?? '' : '' };
}
function reeksSpec(r: Reeks<Grip>): DrillSpec {
  return { kind: 'reeks', label: r.steps.map(s => s.sym).join(' '), shapes: shapesOf(r.steps, true), steps: () => r.steps, ...drillSource(r.song ?? 0), section: r.section ?? '' };
}
function mixSpec(b: Bron<Grip>): DrillSpec {
  return { kind: 'mix', label: 'mix:' + b.title, shapes: mixShapes(b), steps: () => mixWalk(b.wissels, 400), song: bronRef.song, section: bronSec ?? '' };
}

/**
 * "Bewaar als collectie": the bron's grips, in order of first use, as a
 * personal collectie. A snapshot: later edits to the song do not change it.
 */
function snapshot() {
  const b = bron;
  if (!b) return;
  const name = msg('learn.shapesFrom',{name:b.title}).slice(0, 60);
  const id = saveSnapshot(name, b.grips.filter(g => g.grip).map(g => ({ ...g.grip!, n: g.sym })), bronRef.snap ?? { kind: 'song', id: 0 });
  $('prSnap').hidden = true;
  $('prBronNote').insertAdjacentHTML('beforeend', ` <span class="prsaved">${icon('check')} ${esc(msg('learn.saved',{name}))} <a href="/oefenen?bron=coll:${esc(id)}">${msg('learn.trainCollection')}</a> · <a href="/grepen">${msg('learn.toShapes')}</a></span>`);
  mascot('nod');
}

function trainerClick(t: HTMLElement): boolean {
  const md = t.closest<HTMLElement>('[data-mode]')?.dataset.mode as Mode | undefined;
  if (md) { mode = md; stopDrill(false); $('prDrillBox').innerHTML = ''; drawMode(); return true }
  if (t.closest('[data-a="whole"]')) { bronSec = undefined; drawWissel(); return true }
  if (t.closest('#prSnap')) { snapshot(); return true }
  if (t.closest('#prFind')) { const c = collecties().find(x => 'coll:' + x.id === bronSel); if (c) findPanel(c); return true }
  if (t.closest('#prMixGo') && bron) { openDrill(mixSpec(bron)); return true }
  const dr = t.closest<HTMLElement>('[data-drill]')?.dataset.drill;
  if (dr && bron?.wissels[+dr]) { openDrill(wisselSpec(bron.wissels[+dr])); return true }
  const rg = t.closest<HTMLElement>('[data-reeks-go]')?.dataset.reeksGo;
  if (rg && bron?.reeksen[+rg]) { openDrill(reeksSpec(bron.reeksen[+rg])); return true }
  return false;
}

/** Space or Enter (or a foot pedal sending PageDown/arrows) starts and stops a drill. */
function drillKey(e: KeyboardEvent) {
  if (tab!=='wissels'||!$('vPrac').classList.contains('active')||!drill || !$('prDrill') || e.repeat || (e.target as HTMLElement).closest?.('input,select,textarea,button:not(#prGo):not(#prStop)')) return;
  if (![' ', 'Enter', 'PageDown', 'ArrowRight', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault(); e.stopPropagation();
  if (drill.running) stopDrill(true); else startDrill();
}

// ---------- work-list bar in the song view ----------
let barSong: number | null = null, sectionsOf: () => string[] = () => [];

/**
 * Called by the song view whenever a song is shown (songs.ts). A button in the
 * song bar opens a small bar to put the song or a section on the work list.
 * With ?oefen=<section> in the URL (from the list) the bar opens on that
 * section and the sheet scrolls to it.
 */
export function practiceSong(id: number | null, sections: () => string[]) {
  sectionsOf = sections;
  // W30: Werklijst and Oefen grepen are study verbs on the page, in the row under the head
  // (#sPrepare, after Bronnen), not hidden proxies for ⋯.
  const row = document.getElementById('sPrepare');
  let btn = document.getElementById('sPractice');
  if (!btn && row) {
    btn = document.createElement('button');
    btn.id = 'sPractice'; btn.className = 'sm'; btn.innerHTML = icon('list') + `<span>${esc(msg('songs.work'))}</span>`; btn.setAttribute('aria-label', msg('songs.workLabel'));
    btn.dataset.tip = msg('learn.myListHint');
    btn.onclick = () => { const b = document.getElementById('prBar'); if (b && !b.hidden) b.hidden = true; else if (barSong) openBar('') };
    (document.getElementById('sRecBtn') ?? row.lastElementChild)!.after(btn);
  }
  let tr = document.getElementById('sTrain');
  if (!tr && row) {
    tr = document.createElement('button');
    tr.id = 'sTrain'; tr.className = 'sm'; tr.innerHTML = icon('chords') + `<span>${esc(msg('songs.train'))}</span>`; tr.setAttribute('aria-label', msg('songs.train'));
    tr.dataset.tip = msg('learn.trainSong');
    tr.onclick = () => { if (barSong) nav(`/oefenen?bron=song:${barSong}`) };
    btn!.after(tr);
  }
  // Werklijst writes my own list (not for a read-only band); Oefen grepen only for who plays chords
  // or has no instrument known yet: for the others it waits in ⋯ under Meer (songactions.ts folded).
  if (btn) btn.hidden = !id || !app.me || bandReadonly();
  if (tr) tr.hidden = !id || !app.me || folded({ needs: 'chords' }, playsFrom([...(app.me?.roles ?? []), ...(app.me?.usual ?? [])]));
  if (id !== barSong) { const b = document.getElementById('prBar'); if (b) b.hidden = true }
  barSong = app.me ? id : null;
  const q = new URLSearchParams(location.search);
  if (barSong && q.get('sectie')) scrollTo(q.get('sectie')!);
  if (barSong && q.has('oefen')) {
    const sec = q.get('oefen') ?? '';
    openBar(sec);
    if (sec) scrollTo(sec);
  }
}

/** Context-menu entry for a section of the open song (songs.ts). */
export function practiceCtx(section: string): CtxItem[] {
  if (!barSong || !app.me) return [];
  const song = barSong;
  return [{ label: msg('context.myList'), icon: 'list', hint: msg('learn.sectionHint'), run: () => openBar(section) },
    { label: msg('learn.sequence'), icon: 'repeat', hint: msg('learn.sequenceHint'), run: () => nav(`/oefenen?bron=song:${song}&sectie=${encodeURIComponent(section)}&oefening=reeks`) }];
}

// The section panel asks for my list only when opened. Do not feed this
// read into the editor's mutable data: its save may already be in flight.
export function practiceTile(section: string, roles: readonly PracticePart[]) {
  const song = barSong, who = owner(), me = app.me?.id;
  const valid = () => !!song && song === barSong && !!who && who === owner() && full();
  const want = new URLSearchParams(location.search).get('partij') ?? undefined;
  let selected: string | undefined;
  return {
    privateHint: async () => {
      if (!song || !me || !valid()) return;
      const r = await api<Data>('GET', '/api/practice', undefined, true);
      if (!valid() || (!r.ok && r.status !== 0)) return;
      const item = sectionWork(overlay(r.ok ? r.j.work : data.work), song, section, roles, me, want);
      if (item) selected = item.part || '';
      return item?.note;
    },
    run: () => { if (valid()) void openBar(section, true, selected) },
  };
}

function scrollTo(sec: string, tries = 12) {
  const el = [...document.querySelectorAll<HTMLElement>('#pages [data-sec]')].find(x => x.dataset.sec === sec);
  if (!el) { if (tries) setTimeout(() => scrollTo(sec, tries - 1), 150); return }
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center', inline: 'center' });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) el.animate([{ background: 'rgba(230,80,40,.18)' }, { background: 'transparent' }], { duration: 1600 });
}

async function openBar(section: string, fromTile = false, selected?: string) {
  let bar = document.getElementById('prBar');
  if (!bar) {
    bar = document.createElement('form');
    bar.id = 'prBar'; bar.setAttribute('aria-label', msg('learn.bar'));
    $('vSongs').querySelector('.song')!.append(bar);
    bar.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-x]')) bar!.hidden = true;
      if (t.closest('[data-bdone]')) void saveBar(true);
    });
    bar.addEventListener('change', e => { if (['prBarSec','prBarPart'].includes((e.target as HTMLElement).id)) barState() });
    bar.addEventListener('submit', e => { e.preventDefault(); void saveBar(false) });
  }
  const secs = [...new Set(sectionsOf().filter(Boolean))];
  if (section && !secs.includes(section)) secs.push(section);
  bar.innerHTML = `<span class="lbl">${icon('list')} ${msg('learn.list')}</span><select id="prBarSec" aria-label="${esc(msg('learn.which'))}"><option value="">${msg('learn.whole')}</option>${secs.map(s => `<option${s === section ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <select id="prBarPart" aria-label="${esc(msg('learn.part'))}" hidden></select>
    <span id="prBarPrivacy" class="small">${msg('firstchannel.private')}</span>
    <input id="prBarNote" aria-describedby="prBarPrivacy" autocomplete="off" maxlength="200" placeholder="${esc(msg('learn.optional'))}" aria-label="${esc(msg('setlist.note'))}">
    <button class="pri" id="prBarAdd" disabled>${msg('common.loading')}</button>
    <span class="small" role="status" id="prBarMsg"></span>
    <button type="button" class="sm" data-x aria-label="${esc(msg('common.close'))}">${icon('x')}</button>`;
  bar.hidden = false;
  const id=barSong, who=owner(), add=$<HTMLButtonElement>('prBarAdd');
  if (fromTile) $('prBarNote').focus();
  // A fast submit could otherwise miss the selected part and a late GET
  // could replace the saved item. Reopening the bar replaces its controls.
  await fetchAll();
  if(!app.me||!id||barSong!==id||who!==owner()||bar.hidden||!add.isConnected)return;
  const roles = parts.get(id) ?? [];
  const want = new URLSearchParams(location.search).get('partij') ?? undefined;
  const item = fromTile && $<HTMLSelectElement>('prBarSec').value === section
    ? sectionWork(data.work, id, section, roles, app.me.id, selected ?? want) : undefined;
  // A saved part remains editable after a line-up change.
  const choices = item?.part && !roles.some(p => p.key === item.part) ? [...roles, ...partOf(item)] : roles;
  partSelect($('prBarPart'), choices, app.me.id, item ? item.part || '' : want);
  add.disabled=false;
  barState(true);
}
/** Show whether the chosen part is already on the list. soft: keep what was typed meanwhile. */
function barState(soft = false) {
  if (!barSong || $<HTMLButtonElement>('prBarAdd').disabled) return;
  const it = openItem(barSong, $<HTMLSelectElement>('prBarSec').value), note = $<HTMLInputElement>('prBarNote');
  if (!soft || !note.value) note.value = it?.note ?? '';
  $('prBarAdd').textContent = it ? msg('learn.saveNote') : msg('learn.add');
  $('prBarMsg').innerHTML = it ? `${msg('learn.inList')} <button type="button" class="sm" data-bdone>${icon('check')} ${msg('context.done')}</button>` : '';
}
async function saveBar(done: boolean) {
  const add = $<HTMLButtonElement>('prBarAdd');
  if (!barSong || add.disabled) return;
  const id = barSong, who = owner(), section = $<HTMLSelectElement>('prBarSec');
  const choice = $<HTMLSelectElement>('prBarPart'), note = $<HTMLInputElement>('prBarNote');
  const part = parts.get(id)?.find(p => p.key === choice.value);
  const controls = [add, section, choice, note];
  for (const control of controls) control.disabled = true;
  try {
    const item = openItem(id, section.value);
    if (done) {
      if (!item || !await setDone(item.id, true)) return;
    } else if (item) {
      // Updating by id also lets a musician clear the existing note.
      const saved = await work('PATCH', `/${item.id}`, { note: note.value.trim() });
      if (!saved || saved === true || who !== owner()) return;
      upsert(saved);
    } else if (!await addWork(id, section.value, note.value.trim(), partSnapshot(part))) return;
  } finally {
    for (const control of controls) control.disabled = false;
  }
  if (who !== owner() || barSong !== id || !add.isConnected) return;
  barState();
  $('prBarMsg').innerHTML = `<b>${done ? msg('learn.checkedOff') : msg('learn.added')}</b> <a href="/oefenen" class="prnext">${msg('learn.goList')} ${icon('right')}</a>`;
}

const CSS = `
.prGroup{display:grid;gap:8px;padding:12px;border:1px solid var(--line);border-left:3px solid var(--acc);border-radius:12px;background:var(--card)}
.prGroup h3,.prGroupH{margin:0;font-size:1rem;display:flex;align-items:center;gap:6px}
.prGroupH{margin-top:8px}
.prGroup .jhead [data-train-set]{margin-left:auto}
.prReadyL .prTrainRow{justify-content:flex-end}
.prGroup.fresh,.prGig.fresh{animation:prFresh 1.6s ease-out}
@keyframes prFresh{from{box-shadow:0 0 0 3px var(--acc)}to{box-shadow:0 0 0 0 transparent}}
.prGroup .chk.small{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap}
.prSession{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:12px;background:var(--card);border:1px solid var(--line);border-radius:12px}
.prSession span,.prSession label{margin-right:auto;overflow-wrap:anywhere}
.prSession progress{width:100%;height:6px;accent-color:var(--acc)}
.prSession select,.pradd select,#prBar select,#prBron,.prwrap section,.prwrap .jhead,.prq-a .t{min-width:0;max-width:100%}
.prq-a .t,.prlog{overflow-wrap:anywhere}
#prWissel>.prSession{margin-bottom:10px}
@media(max-width:700px){
 .prSession .row{width:100%;justify-content:space-between}
 .prSession select{flex:1 1 45%}
 .prSession label{flex:1 0 100%}
 #prBar{width:calc(100% - 20px);box-sizing:border-box}
 #prBar .lbl{display:none!important}
 #prBar select,#prBar input{flex:1 1 38%}
 #prBar select,.prSession button,.prSession select,.pradd select,.pradd button,.pradd input,.prbtns button{min-height:44px!important}
 .prbtns button{min-width:42px}
 .prbtns{flex-wrap:wrap}
}
@media (pointer:coarse){#prBar select,.prSession button,.prSession select,.pradd select,.pradd button,.pradd input,.prbtns button{min-height:44px!important}} /* COH-12: the same targets for a finger at any width */

#vPrac{overflow:auto;width:100%}
.prwrap{padding:14px 18px 40px;max-width:920px;width:100%;margin-inline:auto;display:grid;gap:14px;align-content:start}
#prLijst{display:grid;gap:14px;align-content:start}#prLijst>p.small{margin:0}
.prhead{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}
.prtools{display:inline-flex;gap:6px}#prGrips{display:inline-flex;align-items:center;gap:4px}
.prReady{display:grid;gap:8px}
.prNext{display:flex;align-items:center;gap:8px;min-height:48px;padding:8px 10px;margin:0 0 10px;border:1px solid var(--line);border-radius:10px;color:var(--accent-text);font-weight:600;text-decoration:none;overflow-wrap:anywhere}
.prNext>span{flex:1;min-width:0}
.prNext:is(:hover,:focus-visible){background:var(--card)}
#prDate .jhead{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
#prDate h3{margin:0;overflow-wrap:anywhere}
#prDate button{min-height:44px}
#prDate select{margin-top:8px;min-height:44px;font-size:16px}
#prDate ol{padding:0;margin:10px 0 0;list-style:none}
#prDate li{border-top:1px solid var(--line)}
#prDate a{display:grid;align-items:center;grid-template-columns:3ch minmax(0,1fr) minmax(0,34%);gap:10px;padding:8px 4px;min-height:46px;color:var(--ink);text-decoration:none;overflow-wrap:anywhere}
#prDate a:is(:hover,:focus-visible){background:var(--card);color:var(--accent-text)}
.prDatePart{color:var(--accent-text);font-weight:600}
@media(max-width:700px){#prDate a{grid-template-columns:3ch minmax(0,1fr);row-gap:2px}.prDatePart{grid-column:2;font-size:14px}.prDatePart:empty{display:none}#prDate b{display:block}}
.prGig{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px;align-items:center;background:color-mix(in srgb,#2f9e44 6%,var(--card));border:1px solid color-mix(in srgb,#2f9e44 22%,var(--line));border-radius:14px;padding:10px 12px}
.prGig:not(.first){background:var(--card);border-color:var(--line);padding:6px 12px}
.prRing{display:flex;align-items:center;gap:12px;min-width:0;max-width:100%;white-space:normal;justify-content:flex-start;min-height:0;text-align:left;background:none;border:0;padding:0;color:inherit;font:inherit}
button.prRing{cursor:pointer}button.prRing:hover .prGigT>b{text-decoration:underline}
.prRingN{position:relative;display:grid;place-items:center;flex:none}.prRingN svg{display:block}
.prRingN b{position:absolute;font-size:13px;font-variant-numeric:tabular-nums}.prGig:not(.first) .prRingN b{font-size:11px}
.prRingN .rt{fill:none;stroke:color-mix(in srgb,var(--ink) 12%,transparent);stroke-width:5}.prRingN .rf{fill:none;stroke:#2f9e44;stroke-width:5;stroke-linecap:round}
.prGigT{display:grid;gap:1px;min-width:0}.prGigT>b{font-size:16px}.prGig:not(.first) .prGigT>b{font-size:14px;font-weight:600}.prGigT .small{overflow-wrap:anywhere}
.prSession.inline{padding:0;background:none;border:0;justify-content:flex-end}.prSession.inline label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.prReadyL{grid-column:1/-1;list-style:none;margin:0;padding:6px 0 0;border-top:1px solid var(--line);display:grid}
.prReadyL li{display:flex;align-items:center;gap:8px;padding:4px 0;min-height:36px}.prReadyL li a{color:inherit;font-weight:600}.prReadyL li .small{margin-right:auto}
.prReadyL .prst{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--mut)}.prReadyL .prst .ic{width:13px;height:13px}
.prReadyL [data-state=klaar] .prst{background:var(--ok-fill);color:#fff}
.prAddQ{display:flex;align-items:center;gap:6px;flex:1 1 100%;min-width:0}.prAddQ>.ic{color:var(--mut);flex:none;margin-left:4px}.prAddQ input{flex:1;min-width:0;border:0;background:none;min-height:38px;font-size:15px}.prAddQ input:focus{outline:none}
.pradd:focus-within{border-color:var(--mut)}.pradd.picked .prAddQ input{font-weight:650}
.prAddRes[hidden]{display:none}.prAddRes{flex:1 0 100%;display:grid;max-height:280px;overflow:auto;border-top:1px solid var(--line);padding-top:4px}
.prAddRes button{display:flex;justify-content:space-between;gap:10px;border:0;background:none;text-align:left;min-height:38px;padding:4px 8px;border-radius:8px}.prAddRes button.on,.prAddRes button:hover{background:var(--bg)}
.prAddMore{display:flex;flex-wrap:wrap;gap:6px;flex:1 0 100%;border-top:1px solid var(--line);padding-top:8px}.prAddMore[hidden]{display:none}.prAddMore select{flex:1 1 124px}.prAddMore input{flex:1 1 200px;min-width:0}
.prq{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.prq li{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px 8px 6px 6px}
.prq li:hover{border-color:var(--mut)}
.prq-a{flex:1;min-width:0;display:flex;gap:10px;align-items:center;padding:4px 2px;color:inherit;text-decoration:none}
.prq-a:hover b{text-decoration:underline}
.prq-a .t{flex:1;display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}.prq-a .t .small{flex-basis:100%}
.pradd{display:flex;flex-wrap:wrap;gap:6px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px}.pradd input{flex:1 1 200px;min-width:0}
.prq li.fresh{border-color:var(--acc)}.prq li.ticking{opacity:.4}
.prtick{flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;padding:0}
.prtick .ic{opacity:.25}.prtick:focus-visible .ic{opacity:1;color:#2f9e44}@media not all and (hover:none) and (pointer:coarse){.prtick:hover .ic{opacity:1;color:#2f9e44}}
.prbtns{display:inline-flex;gap:2px;flex:none}.prbtns button{background:transparent;border-color:transparent}.prbtns button:hover:not(:disabled){border-color:var(--line);background:var(--bg)}
.prExtra{display:flex;gap:6px;flex:1 0 100%;justify-content:flex-end;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:6px}
.prExtra [data-del]{margin-left:auto}
.prbtns [aria-expanded=true]{background:var(--bg);border-color:var(--line)}
#prWissel:has(>.prProgress):has(#prDrill) :is(.prbron,#prBronNote,.prmodes,#prList){display:none}
@media(max-width:700px){
 .prq li{gap:4px}
 .prq-a{flex:1 1 0}
 .prbtns button,.prtick,.prExtra button{min-width:44px;min-height:44px}
 .prAddMore{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 .prAddMore select,.prAddMore input,.prAddMore button{width:100%;min-width:0}
 .prAddMore input,.prAddMore button{grid-column:1/-1}
 .prGig{grid-template-columns:minmax(0,1fr)}.prSession.inline{justify-content:stretch}.prSession.inline select,.prSession.inline button{flex:1 1 45%}
 #prWissel:has(>.prProgress) .prbig .prnow{width:min(185px,36vw)}
}
@media (pointer:coarse){.prbtns button,.prtick,.prExtra button{min-width:44px;min-height:44px}} /* COH-12: the same targets for a finger at any width */
#prLijst,.prq,.prq li{min-width:0}.prwrap{box-sizing:border-box}.prbtns .armed,.prlog .armed{color:var(--accent-text);border-color:var(--acc)}
.prnote:empty{display:none}.prnote-in{flex:1;min-width:0}
.prcue{font-size:12px;color:var(--accent-text);display:inline-flex;align-items:center;gap:3px}.prcue .ic{width:13px;height:13px}
#prDone summary{cursor:pointer;font-weight:600;margin-bottom:6px}.prlog .sp{flex:1}
.prsec{font-size:12px;font-weight:700;background:var(--ink);color:var(--bg);border-radius:6px;padding:1px 6px}
.prslot{display:block;font-size:12px;font-weight:600;color:var(--mut);overflow-wrap:anywhere}.prslot.gone{color:var(--accent-text)}
.prlog{list-style:none;padding:0;margin:8px 0 0;display:grid;gap:6px;font-size:14px}.prlog li{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline}
.prlog a{color:inherit;font-weight:600}
.prch{list-style:none;padding:0;margin:8px 0 0;display:grid;gap:6px}
.prch li{display:flex;flex-wrap:wrap;gap:10px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px 10px}
.prpair{display:flex;align-items:center;gap:6px;flex:none}.prpair .dg{width:58px;display:block}.prpair .dg svg{display:block;width:100%;height:auto}
.prpair b{font-family:Archivo,Inter,sans-serif}
.prch .t{flex:1 1 220px;display:grid;gap:2px}
.lv{font-size:12px;font-weight:700;border-radius:6px;padding:1px 6px;background:var(--bg);border:1px solid var(--line)}
.lv-lastig{background:var(--action);border-color:var(--action);color:#fff}.lv-gemiddeld{background:#d9a400;border-color:#d9a400;color:#1d1a17}
.prq-unk{display:grid;place-items:center;min-height:50px;color:var(--mut);font-weight:700}.prq-unk.big{min-height:160px;font-size:22px}
.prbron{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.prbron select{max-width:min(420px,100%)}.prbron .sp{flex:1}
#prBronNote{margin:4px 0}.prsaved{color:var(--ink)}.prsaved a{color:var(--sup);font-weight:600}
.prmodes{margin:2px 0 6px}.prtempo{display:inline-flex;gap:3px;align-items:center}.prtempo .ic{width:13px;height:13px}
.prchain{display:flex;gap:3px;flex-wrap:wrap}.prchain .dg{width:44px;display:block}.prchain .dg svg{display:block;width:100%;height:auto}
.prmix{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px}.prmix p{margin:0 0 6px}
.prdtitle{margin:0;text-align:center}.prbig .prnow{width:min(240px,42vw)}.prbig .prnext{width:min(150px,26vw);opacity:.55}
.prbig .prnow svg,.prbig .prnext svg{display:block;width:100%;height:auto}
.prbeat{display:flex;gap:8px;justify-content:center;min-height:14px}.prbeat i{width:12px;height:12px;border-radius:50%;background:var(--line)}.prbeat i.on{background:var(--acc)}
.prgo{position:sticky;bottom:0;background:var(--card);padding:6px 0}.prleft{text-align:center;margin:0;overflow-wrap:anywhere}
.prdrill{background:var(--card);border:2px solid var(--acc);border-radius:16px;padding:12px;display:grid;gap:10px;margin-top:8px}
.prbig{display:flex;align-items:center;justify-content:center;gap:8px}
.prbig .arr .ic{width:30px;height:30px;color:var(--mut)}
.prhint{text-align:center;margin:0}
.prctl .dk-grp{display:inline-flex;gap:4px;align-items:center}.prctl b{min-width:2.2em;text-align:center;font-variant-numeric:tabular-nums}
.prres{margin:0;text-align:center}
#prBar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:30;display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:center;
  background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:8px 10px;box-shadow:0 8px 28px #0003;max-width:calc(100% - 20px)}
#prBar .lbl{font-weight:600;display:inline-flex;align-items:center;gap:4px}#prBar select,#prBar input{min-height:34px}#prBar input{width:min(190px,40vw)}
#prBar .prnext{color:var(--sup);font-weight:600;display:inline-flex;align-items:center;gap:2px;text-decoration:none}
.song{position:relative}
@media (max-width:700px){.prwrap{padding:10px 8px 30px}.prpair .dg{width:44px}#prBar{bottom:6px}
  .prdrill{padding:8px;gap:6px}.prctl{gap:6px}.prctl select{flex:1 1 140px;min-width:0}.prgo .pri,.prgo #prStop{flex:1;min-height:48px}}
`;
