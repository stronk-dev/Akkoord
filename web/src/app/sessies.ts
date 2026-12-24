import { dateFormatter, t as uiText, uiAttribute } from './i18n.ts';
// The band's evenings (GET /api/sessions): Agenda → Geweest, the past half of
// the agenda (band leader's decision of 20 Dec 2026, after the K27 journeys);
// Vandaag's Afronden reminder; and the dialog that logs an evening the planner
// did not have. Every past rehearsal, gig, jam or studio day is a row, with or
// without a recording; a recording without an appointment is a "Losse opname"
// row with Afspraak van maken. A row opens the evening's page on Erna. Search
// text stays in this member's tab, outside the route and shared navigation.
import { t as labelText } from './i18n.ts';
import { formDialog, $, api, app, esc, full, here, may, nav, on, owner, settings, setSetting, toast, undoToast } from './core.ts';
import { positionMaat } from './demaat.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { nightKey, parseNight, sessionDay } from './mediapure.ts';
import { isoLocal } from './quorum.ts';
import { afspraakPath } from './afspraakpure.ts';
import { avatarStack } from './avatar.ts';
import { thumbSvg } from './thumbwave.ts';
import { wrapSummary, wrapRecent, type WrapLine, type WrapOptions } from './wrapup.ts';
import { settingsReady, pull } from './prefs.ts';

type Task = 'takes'|'gespeeld'|'opnames'|'notities'|'kosten';
interface Row {
  /** The evening's night (S96): a losse opname's page is /afspraak/los/{night}; rev its base for Afspraak van maken. */
  night?:number; rev?:number; archived_at?:number; archived_by?:string;
  key:string; day:string; part?:string; event?:number; kind?:string; state?:string;
  title?:string; place?:string; time?:string;
  played:number; takes:number; recordings:number; photos:number; videos:number;
  agenda_open?:number; pot_costs?:number; fee?:boolean;
  costs:number; costs_open:boolean; open?:Task[]; judge?:number; rated?:number;
  faces?:{id:number;name:string}[]; songs?:{song?:number;title:string}[]; thumb?:number[];
  /** Kladblok lines this member may read (kladblok.ts): a small mark, never a task. */
  pad?:number;
}
interface Page { next: Row[]; past: Row[]; more:boolean; archived?:number }

const when = dateFormatter({weekday:'short',day:'numeric',month:'short',year:'numeric'});
const date = (day:string) => when.format(new Date(day+'T12:00'));
// Afronden is one list, on the evening's page (K47, Erna; K27 step 2).
const path = (key:string, section:string) => '/opnames/sessie/'+encodeURIComponent(key)+'?deel='+section;
// A logged evening opens its page (K47).
const page0 = (key:string) => { const ev=parseNight(key)?.event; return ev?afspraakPath(ev):path(key,'opnames') };
// Every evening opens the afspraak page (S96 B4): a losse opname its own, /afspraak/los/{night}.
const href = (r:Row) => r.event?afspraakPath(r.event,'erna'):r.night?'/afspraak/los/'+r.night:path(r.key,'opnames');
// A loose evening with only kladblok lines (a jam outside the agenda) is a Losse avond, not a recording.
const kind = (r:Row) => !r.event?(r.pad&&!r.recordings&&!r.takes&&!r.photos&&!r.videos?uiText('pad.looseNight'):uiText('uiAgenda.losseOpname')):r.kind==='optreden'?uiText('firstsub.gig'):r.kind==='studio'?uiText('agenda.studio'):uiText('uiOpnames.repetitie');
const heading = (r:Row) => [kind(r),r.title,r.place].filter(Boolean).join(' · ');
const timing = (r:Row) => [date(r.day), r.time || r.part].filter(Boolean).join(' · ');
function page(filters:URLSearchParams, offset:number, size:number) {
  const now=new Date();
  const params=new URLSearchParams(filters);
  params.set('today',isoLocal(now));
  params.set('hour',String(now.getHours()));
  params.set('offset',String(offset));
  params.set('limit',String(size));
  return api<Page>('GET','/api/nights?'+params,undefined,true);
}

/** One night's row of the index (the session page's Afronden checklist); undefined offline or unknown. */
export async function sessionRow(key:string):Promise<{row:Row;upcoming:boolean}|undefined> {
  const r=await page(new URLSearchParams({key}),0,1);
  if(!r.ok)return;
  const past=r.j.past[0], next=r.j.next[0];
  return past?{row:past,upcoming:false}:next?{row:next,upcoming:true}:undefined;
}
export type SessionRow=Row;

function facts(r:Row) {
  const n = (value:number,singular:string,plural:string) => value ? value+' '+(value===1 ? singular : plural) : '';
  return [n(r.played,uiText('uiAgenda.liedjeGespeeld'),uiText('uiAgenda.liedjesGespeeld')),n(r.takes,'take','takes'),
    n(r.recordings,'opname','opnames'),n(r.photos,'foto',"foto’s"),n(r.videos,'video',"video’s"),
    r.costs ? (r.costs_open?n(r.costs,'uitgave','uitgaven'):'Kosten verrekend') : ''].filter(Boolean).join(' · ') || uiText('uiAgenda.nietsVastgelegd');
}
// A past session on the timeline (U56 #16): who said "kan" as faces, what
// was played as chips, and a small waveform when it was recorded. Upcoming
// sessions show their faces too ("kunnen"). Everything here is also said in
// words; the faces and the waveform are extra.
function faces(r:Row, upcoming:boolean) {
  const f=r.faces??[];
  if(!f.length)return '';
  const label=`${upcoming?'Kunnen':uiText('uiAgenda.zeidenKan')}: ${f.map(x=>x.name).join(', ')}`;
  return `<span class="snFaces" role="img" aria-label="${esc(label)}" title="${esc(label)}">${avatarStack(f,22,5)}<small>${f.length} ${upcoming?(f.length===1?'kan':'kunnen'):uiText('uiAgenda.zeidenKan2')}</small></span>`;
}
function songChips(r:Row) {
  const s=r.songs??[];
  if(!s.length)return '';
  const rest=r.played-s.length;
  return `<span class="snSongs">${s.map(x=>`<span class="snChip">${esc(x.title)}</span>`).join('')}${rest>0?`<span class="snChip more">+${rest}</span>`:''}</span>`;
}
function line(r:Row, upcoming=false, archived=false) {
  const info=facts(r);
  const state=r.state==='voorstel'?uiText('firstday.proposal'):r.state==='optie'?uiText('firstday.option'):r.state==='geschrapt'?uiText('firstday.cancelled'):'';
  // Only the date's own state; what is left to do is no label here (C16,
  // leader 22 Dec): the facts say what came out of the evening.
  const flag=state;
  const extra=faces(r,upcoming)+(upcoming?'':songChips(r));
  const wave=upcoming?'':thumbSvg(r.thumb,'snWave');
  const a = `<a class="snLine${wave?' has-wave':''}" href="${href(r)}">
    <time datetime="${esc(r.day)}">${esc(timing(r))}</time>
    <span class="snBody"><b>${esc(heading(r))}${r.pad?` <span class="snPad" role="img" aria-label="${uiAttribute('pad.hasLines')}" data-tip="${uiAttribute('pad.hasLines')}">${icon('pad')}</span>`:''}</b>${info?`<small>${esc(info)}</small>`:''}${extra?`<span class="snExtra">${extra}</span>`:''}</span>
    ${wave}
    ${flag?`<span class="snFlag">${esc(flag)}</span>`:''}
    ${icon('right')}</a>`;
  // Gearchiveerd (S96 M4): who archived it, and Terughalen (a lid's call, like archiving).
  if(archived)return `<div class="snLoose snArch">${a}<span class="small">${esc(uiText('geweest.archivedBy',{who:r.archived_by||'—'}))}</span>${r.night&&may('beheer')&&app.me?.band_status?.state!=='readonly'?`<button class="sm" data-restore-night="${r.night}">${icon('undo')} ${uiText('context.restore')}</button>`:''}</div>`;
  // A recording without an appointment: one tap makes it an evening in the agenda.
  return !r.event&&!upcoming&&app.me?.band_status?.state!=='readonly'
    ? `<div class="snLoose">${a}<button class="sm lidonly" data-link-night="${esc(r.key)}"${r.night?` data-night="${r.night}" data-rev="${r.rev??0}"`:''}>${icon('calendar')} ${uiText('context.newEvent')}</button></div>` : a;
}
const monthName=dateFormatter({month:'long',year:'numeric'});
/** The past as a timeline: a month heading whenever the month changes. */
function timeline(rows:Row[], archived=false) {
  let month='';
  return rows.map(r=>{
    const m=r.day.slice(0,7), head=m!==month?`<h4 class="snMonth">${esc(monthName.format(new Date(r.day+'T12:00')))}</h4>`:'';
    month=m;
    return head+line(r,false,archived);
  }).join('');
}


let identity='';
let dialog: HTMLDialogElement | undefined;

export function initSessies() {
  const style=document.createElement('style');
  style.textContent=styles;
  document.head.append(style);
  on('route',()=>dialog?.close());
  addEventListener('popstate',()=>dialog?.close());
  on('me',()=>{
    if(app.me&&identity===owner()&&full())return;
    dialog?.close();
    identity=owner();
    filter=blank();offset=0;expanded=false;refresh=undefined;
    $('vToday').querySelector('#jdWrapUp')?.remove();
  });
  const update=()=>{
    if(document.querySelector('#vAgenda.active #gw'))refresh?.();
    const box=document.querySelector<HTMLElement>('#vToday.active #jdWrapUp');
    if(box)void wrapUp(box);
  };
  let dismiss = settings.hiddenNight;
  on('settings',()=>{
    if(dismiss===settings.hiddenNight)return;
    dismiss=settings.hiddenNight;
    const box=document.querySelector<HTMLElement>('#vToday.active #jdWrapUp');
    if(box)void wrapUp(box);
  });
  let timer=0;
  onLive(e=>{
    if(e.type!=='changed'||!['planner','agenda','recordings','media','wbw','pot','played','songs','setlists','members','pad'].includes(e.topic??''))return;
    clearTimeout(timer);
    timer=window.setTimeout(update,350);
  });
  addEventListener('online',update);
}

const limit = 20;
const blank = () => ({q:'',song:'',place:'',who:''});
// archived: Geweest lists the archived evenings instead (Gearchiveerd (n), S96 M4).
let filter=blank(), offset=0, expanded=false, filterOwner='', archived=false;
let refresh: (()=>void)|undefined;
/** Agenda → Geweest: the past evenings, newest first, by month, with search and filters. */
export async function showGeweest(box:HTMLElement, tabs:string, rhythm:()=>Promise<string>) {
  const who=owner();
  if(filterOwner!==who){filterOwner=who;filter=blank();offset=0;expanded=false;archived=false}
  const ro=app.me?.band_status?.state==='readonly';
  box.innerHTML=`${tabs}<div id="gw" class="jdwrap">
    <div class="jhead"><h2 id="agTitle">${uiText('agenda.past')}</h2>
      ${ro?'':`<button class="sm lidonly" id="snNew" data-tip="${uiAttribute('uiAgenda.eenAvondVastleggenDieNiet')}">${icon('plus')} ${uiText('firstday.session')}</button>`}</div>
    <div id="snRhythm" hidden></div>
    <form role="search" id="snForm" autocomplete="off">
      <div class="snSearch">
        <input type="search" name="q" maxlength="100" placeholder="${uiAttribute('uiAgenda.zoekInWatGeweestIs')}" aria-label="${uiAttribute('uiAgenda.zoekInWatGeweestIs')}">
        <button type="button" aria-controls="snFilters" aria-expanded="${expanded}" id="snToggle">${icon('sliders')} ${uiText('uiOpnames.filters')}</button>
        <button type="button" id="snArch" aria-pressed="${archived}" hidden>${icon('archive')} <span></span></button>
        <button type="button" class="lnk" id="snReset">${uiText('firstday.erase')}</button>
      </div>
      <div id="snFilters" ${expanded?'':'hidden'}>
        <label class="dlgf">${uiText('uiLiedjes.liedje')}<input name="song" maxlength="100" placeholder="${uiAttribute('firstbook.title')}"></label>
        <label class="dlgf">${uiText('uiAgenda.locatie')}<input name="place" maxlength="100" placeholder="${uiAttribute('firstday.room')}"></label>
        <label class="dlgf">${uiText('uiAgenda.wieZeiKan')}<input name="who" maxlength="100" placeholder="${uiAttribute('set.name')}"></label>
      </div>
    </form>
    <div id="snStatus" role="status" class="small"></div>
    <div id="snResults"></div>
  </div>`;
  const form=$<HTMLFormElement>('snForm'), result=$('snResults'), status=$('snStatus');
  const current=()=>who===owner()&&full()&&$('vAgenda').classList.contains('active')&&/^\/agenda\/geweest\/?$/.test(here())&&form.isConnected;
  const field=(key:keyof typeof filter)=>form.elements.namedItem(key) as HTMLInputElement;
  const names=['q','song','place','who'] as const;
  const filters=()=>{ for(const k of names)field(k).value=filter[k] };
  filters();
  const toggle=$('snToggle');
  toggle.onclick=()=>{
    expanded=!expanded;
    toggle.setAttribute('aria-expanded',String(expanded));
    $('snFilters').hidden=!expanded;
    if(expanded)field('song').focus();
  };
  box.querySelector<HTMLButtonElement>('#snNew')?.addEventListener('click',()=>makeAppointment());
  result.onclick=e=>{
    const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-link-night]');
    if(b){e.preventDefault();makeAppointment(b.dataset.linkNight!,b.dataset.night?{id:+b.dataset.night,rev:+(b.dataset.rev??0)}:undefined);return}
    const back=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-restore-night]');
    if(back){e.preventDefault();void restore(back)}
  };
  const arch=$<HTMLButtonElement>('snArch');
  arch.onclick=()=>{archived=!archived;offset=0;void draw(true)};
  async function restore(b:HTMLButtonElement){
    b.disabled=true;
    const r=await api('PUT','/api/nights/'+b.dataset.restoreNight+'/archive',{archived:false},true);
    if(!current())return;
    if(!r.ok){b.disabled=false;toast(uiText('geweest.restoreFailed'),5000,'shake');return}
    toast(uiText('geweest.restored'),4000,'nod');
    dispatchEvent(new Event('akkoord-library-changed'));
    void draw();
  }
  let serial=0,timer=0;
  async function draw(focus=false) {
    clearTimeout(timer);
    if(!current())return;
    const seq=++serial;
    const params=new URLSearchParams();
    for(const k of names)if(filter[k].trim())params.set(k,filter[k].trim());
    $('snReset').hidden=!params.size;
    if(archived)params.set('archived','1');
    const active=['song','place','who'].filter(k=>params.has(k)).length;
    toggle.innerHTML=icon('sliders')+' '+uiText('uiOpnames.filters')+(active?' ('+active+')':'');
    result.setAttribute('aria-busy','true');
    if(!result.childElementCount)status.textContent=uiText('firstguide.loading');
    const response=await page(params,offset,limit);
    if(!current()||seq!==serial)return;
    result.removeAttribute('aria-busy');
    if(!response.ok){
      status.textContent=response.status===0?uiText('uiAgenda.geenVerbindingEerderBewaardeAfspraken'):uiText('uiAgenda.ophalenIsNietGelukt');
      result.innerHTML=`<div class="row"><button id="snRetry">${uiText('uiOpnames.opnieuw')}</button></div>`;
      $('snRetry').onclick=()=>void draw();
      return;
    }
    const {past,more}=response.j, stored=response.j.archived??0;
    if(offset&&!past.length){offset=0;void draw(focus);return}
    if(archived&&!stored&&!past.length){archived=false;void draw(focus);return}
    // Gearchiveerd (n): only when there is something archived; pressed, it shows those evenings, each with Terughalen.
    arch.hidden=!stored&&!archived;
    arch.setAttribute('aria-pressed',String(archived));
    arch.querySelector('span')!.textContent=archived?uiText('geweest.timeline'):uiText('geweest.archived',{n:stored});
    status.textContent=past.length?'':params.size>(archived?1:0)?uiText('uiAgenda.nietsGevondenProbeerEenAndere'):uiText('uiAgenda.hierKomenDeRepetitiesOptredens');
    result.innerHTML=`${past.length?`<section><div class="snPast${archived?' snArchived':''}" id="snPast" tabindex="-1">${timeline(past,archived)}</div></section>`:''}
      ${offset||more?`<div class="snPager">
        <button id="snPrev" ${offset?'':'disabled'}>${uiText('uiAgenda.nieuwer')}</button><span>${uiText('places.page')} ${1+offset/limit}</span>
        <button id="snMore" ${more?'':'disabled'}>${uiText('uiAgenda.ouder')}</button></div>`:''}`;
    result.querySelector<HTMLButtonElement>('#snPrev')?.addEventListener('click',()=>{offset=Math.max(0,offset-limit);void draw(true)});
    result.querySelector<HTMLButtonElement>('#snMore')?.addEventListener('click',()=>{offset+=limit;void draw(true)});
    if(focus){
      box.closest<HTMLElement>('.view')?.scrollTo(0,0);
      result.querySelector<HTMLElement>('#snPast')?.focus({preventScroll:true});
    }
  }
  const search=(delay=0)=>{
    serial++;
    clearTimeout(timer);
    for(const name of names)filter[name]=field(name).value;
    offset=0;
    timer=window.setTimeout(()=>void draw(),delay);
  };
  form.oninput=()=>search(250);
  form.onsubmit=e=>{e.preventDefault();search()};
  $('snReset').onclick=()=>{filter=blank();filters();search();field('q').focus()};
  const strip = $('snRhythm');
  let score = 0;
  async function overview() {
    const id = ++score, html = await rhythm();
    if (!current() || id !== score) return;
    const offset = strip.querySelector('.deMaat')?.scrollLeft;
    strip.hidden = !html;
    strip.innerHTML = html;
    if (html) positionMaat(strip, offset);
  }
  refresh=()=>{void overview();void draw()};
  void overview();
  await draw();
}

/** The evening's Afronden lines (C16): the same on the date page and on Vandaag. */
export function eveningSummary(row:Row, o:WrapOptions={}) {
  return wrapSummary(row,{ledger:may('beheer'),...o});
}

// Vandaag keeps a quiet summary of the latest evening for three days (C16,
// P0-24), and after a gig as long as its balance is open: what came out,
// never a count of what is left. Hidden per account with Verbergen.
let wrapSeq=0;
export async function wrapUp(box:HTMLElement) {
  const who=owner(),seq=++wrapSeq;
  const active=()=>box.isConnected&&!!box.closest('#vToday.active')&&who===owner()&&full()&&seq===wrapSeq;
  if(!who||!active())return;
  box.setAttribute('aria-busy','true');
  const [response]=await Promise.all([page(new URLSearchParams(),0,1),settingsReady()]);
  if(!active())return;
  const row=response.ok&&response.j.past[0];
  box.setAttribute('aria-busy','false');
  const hide=()=>{box.hidden=true;box.replaceChildren()};
  if(!row||row.state==='geschrapt'||settings.hiddenNight[who]===row.key){hide();return}
  const gig=row.kind==='optreden';
  if(!wrapRecent(row.day,isoLocal(new Date()))&&!(gig&&row.costs_open)){hide();return}
  // A loose recording has no appointment, agenda, ledger or played log.
  const lines=eveningSummary(row).filter(l=>(row.event||l.task==='takes'||l.task==='opnames')&&!(l.settle&&!row.costs&&!row.pot_costs&&!row.fee));
  if(!lines.length){hide();return}
  const dest=row.event ? afspraakPath(row.event,'erna')+'#afronden' : href(row);
  const target=(l:WrapLine)=>l.task==='takes'||l.task==='opnames' ? path(row.key,'opnames') : dest;
  box.dataset.key=row.key;
  box.innerHTML=`<div class="jhead"><h3>${labelText('runband.wrap')}</h3>
      <button class="sm" data-dismiss title="${uiAttribute('uiAgenda.opAlJeApparatenVerbergen')}">${uiText('uiAgenda.verbergen')}</button></div>
    <a class="snLatest" href="${dest}">${esc(timing(row))} · ${esc(heading(row))}</a>
    <div class="snTasks">${lines.map(l=>`<a class="jdrow" data-task="${l.task}" href="${target(l)}"><span>${esc(l.text)}</span></a>`).join('')}</div>
    ${gig&&row.costs_open&&row.event?`<div class="row"><a class="btn sm pri" data-settle href="${dest}">${uiText('wrap.settle')}</a></div>`:''}`;
  box.hidden=false;
  box.querySelector<HTMLButtonElement>('[data-dismiss]')!.onclick=()=>{
    if(!active())return;
    const previous=settings.hiddenNight[who];
    hide();
    setSetting('hiddenNight',{...settings.hiddenNight,[who]:row.key});
    void pull();
    undoToast(uiText('uiAgenda.dezeAvondIsVoorJou'),()=>{
      if(owner()!==who||settings.hiddenNight[who]!==row.key)return;
      const hidden={...settings.hiddenNight};
      if(previous)hidden[who]=previous;else delete hidden[who];
      setSetting('hiddenNight',hidden);
      void pull();
    });
  };
}

// A spontaneous jam is a confirmed rehearsal in Planner. Only the explicit
// action on a loose night can attach existing recordings and media to it.
export function makeAppointment(key='', night?:{id:number;rev:number}) {
  const who=owner(),fixed=parseNight(key);
  if(!who||!full()||app.me?.band_status?.state==='readonly'||dialog?.open||fixed?.event||(key&&!fixed))return;
  const now=new Date(),day=fixed?.day||sessionDay(now);
  const part=fixed?.part||(now.getHours()>=4&&now.getHours()<18?'middag':'avond');
  const label=key?uiText('context.newEvent'):uiText('firstday.session');
  const { dialog: d, show: showForm } = formDialog('ask');
  dialog=d;
  d.className='dlg';
  d.setAttribute('aria-labelledby','sessionTitle');
  d.innerHTML=`<form id="sessionForm">
    <h2 id="sessionTitle">${icon('calendar')} ${label}</h2>
    <p class="small">${key?uiText('uiAgenda.maakVoorDezeSessieEen'):uiText('uiAgenda.legEenSpontaneJamVast')}</p>
    <div class="snPair">
      <label class="dlgf">${uiText('setlist.date')}<input type="date" name="day" min="2000-01-01" max="2100-12-31" required value="${day}" ${fixed?'disabled':''}></label>
      <label class="dlgf">${uiText('firstday.part')}<select name="part" ${fixed?.part?'disabled':''}>
        <option value="middag" ${part==='middag'?'selected':''}>${uiText('firstday.afternoon')}</option>
        <option value="avond" ${part==='avond'?'selected':''}>${uiText('firstday.evening')}</option></select></label>
      <label class="dlgf">${uiText('firstday.type')}<select name="kind">
        <option value="repetitie">${uiText('uiOpnames.repetitie')}</option><option value="optreden">${uiText('firstsub.gig')}</option><option value="studio">${uiText('agenda.studio')}</option></select></label>
      <label class="dlgf">${uiText('uiAgenda.aanvangOptioneel')}<input type="time" name="time"></label>
    </div>
    <label class="dlgf">${uiText('uiAgenda.locatieOptioneel')}<input name="place" maxlength="120" placeholder="${uiAttribute('firstday.room')}"></label>
    <label class="dlgf">${uiText('uiAgenda.notitieVoorDeBandOptioneel')}<input name="title" maxlength="120"></label>
    <p class="small" role="alert"></p>
    <div class="dlga"><button type="button">${uiText('firstsub.cancel')}</button><button type="submit" class="pri">${label}</button></div>
  </form>`;
  document.body.append(d);
  const form=d.querySelector('form')!;
  const alert=form.querySelector<HTMLElement>('[role=alert]')!;
  d.onclose=()=>{d.remove();if(dialog===d)dialog=undefined};
  form.querySelector<HTMLButtonElement>('[type=button]')!.onclick=()=>{void surface.dismiss()};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(who!==owner()||!full()||form.hasAttribute('aria-busy'))return;
    const values=new FormData(form);
    const value=(k:string)=>String(values.get(k)||'').trim();
    const day=fixed?.day||value('day'),part=fixed?.part||value('part');
    const kind=value('kind'),time=value('time'),place=value('place'),title=value('title');
    const fields=form.querySelectorAll<HTMLInputElement|HTMLButtonElement|HTMLSelectElement>('input:enabled,select:enabled,button:enabled');
    form.setAttribute('aria-busy','true');
    d.oncancel=e=>e.preventDefault();
    fields.forEach(f=>f.disabled=true);
    alert.textContent=uiText('setlist.saving');
    // By night id (S96 B3) when the evening has one: only that losse opname becomes the afspraak's.
    const response=night?.id
      ?await api<{key:string;event:number}>('POST','/api/nights/'+night.id+'/afspraak',{base:night.rev,part,kind,time,place,title})
      :key
      ?await api<{key:string;event:number}>('POST','/api/sessions/link',{key,part,kind,time,place,title})
      :await api<{id:number}>('POST','/api/planner/events',{day,part,kind,start:time,place,note:title,state:'bevestigd'});
    if(who!==owner()||!full()||!d.open)return;
    d.oncancel=null;
    fields.forEach(f=>f.disabled=false);
    form.removeAttribute('aria-busy');
    if(!response.ok){
      if(response.status===409&&key){
        alert.textContent=`${uiText('uiAgenda.dezeSessieIsAlGekoppeld')} `;
        const a=document.createElement('a');
        a.href=page0(response.j&&'key' in response.j?response.j.key:key);a.textContent='Avond openen';a.onclick=()=>d.close();
        alert.append(a);
      }else alert.textContent=response.status===404?uiText('uiAgenda.dezeSessieIsNietMeer'):
        response.status===403?uiText('uiAgenda.jeMagHierGeenAfspraak'):
        response.status===0?uiText('uiAgenda.geenVerbindingControleerInDe'):
        uiText('uiAgenda.opslaanIsNietGeluktControleer');
      return;
    }
    const result=response.j;
    const target='key' in result?result.key:nightKey(day,part,result.id);
    d.close();
    if(key){dispatchEvent(new Event('akkoord-library-changed'));dispatchEvent(new Event('akkoord-nights-changed'))}
    nav(page0(target));
  };
  const surface = showForm({busy:()=>form.hasAttribute('aria-busy')});
}

const styles=`
.snPad{display:inline-flex;vertical-align:-2px;color:var(--mut)}.snPad .ic{width:15px;height:15px}
#gw{width:100%;container:sessies / inline-size;margin-top:4px}
#gw .jhead{display:flex;justify-content:space-between;align-items:center;gap:10px}
.snArch>.small{margin:-6px 0 4px 6px}.snArch>[data-restore-night]{justify-self:start;margin:0 0 12px 6px;min-height:40px}
#snArch[aria-pressed=true]{background:var(--ink);color:var(--bg)}
.snLoose{display:grid;grid-template-columns:minmax(0,1fr);border-bottom:1px solid var(--line)}.snLoose .snLine{border-bottom:0;min-width:0}.snLoose>[data-link-night]{justify-self:start;margin:-6px 0 12px 6px;min-height:40px}
/* Inside the Agenda's column (app.html, J68): its padding and width are the column's, not a second frame. */
#gw.jdwrap{grid-template-columns:minmax(0,1fr);padding:0;max-width:none}
@media(max-width:700px){#gw.jdwrap{gap:6px}}
@media(min-width:1100px){
  #gw.jdwrap{grid-template-columns:auto minmax(0,1fr);column-gap:28px;row-gap:12px}
  #gw .jhead{grid-area:1/1;align-self:start;gap:16px}
  #snForm{grid-area:1/2}
  #snRhythm,#snStatus,#snResults{grid-column:1/-1;min-width:0}
  #snFilters label,#snFilters input{min-width:0;max-width:100%}
}
#gw h3{margin:0;font-size:17px}
#gw button,#sessionForm button{display:inline-flex;align-items:center;justify-content:center;gap:6px}
#snForm{display:grid;gap:12px}
.snSearch{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.snSearch input[type=search]{flex:1 1 190px}
.snSearch label{display:flex;align-items:center;gap:6px;min-height:40px;padding-inline:4px;cursor:pointer}
.snSearch input[type=checkbox]{width:19px;height:19px;min-height:0;margin:0;accent-color:var(--action)}
#snReset{margin-left:auto}
#snFilters{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
#snStatus:empty,#snResults:empty,#sessionForm [role=alert]:empty{display:none}
#snResults{display:grid;gap:22px}
#snResults section{display:grid;gap:10px}
.snNext,.snTasks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.snLine{display:grid;grid-template-columns:minmax(0,185px) minmax(0,1fr) auto 18px;align-items:center;gap:4px 14px;padding:14px 6px;text-decoration:none;color:var(--ink);border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.snLine>.ic{grid-column:-2;color:var(--mut);width:18px}
.snLine time,.snLine small{font-size:13px;color:var(--mut)}
.snLine small{display:block;margin-top:3px}
.snLine b{font-weight:620}
.snLine:hover,.snLine:focus-visible{color:var(--accent-text);background:var(--card)}
.snFlag{max-width:180px;font-size:12px;font-weight:600;color:var(--accent-text);justify-self:start}
.snNext .snLine{background:var(--card);border-radius:12px;border:1px solid var(--line);padding:14px;grid-template-columns:minmax(0,1fr) 18px}
.snNext .snLine:hover{border-color:var(--mut)}
.snNext .snLine>.ic{grid-row:1/4}
.snNext .snLine>span{grid-column:1}
.snPager{display:flex;gap:10px;justify-content:space-between;align-items:center}
/* The past as a timeline: a rail with a dot per session, month headings, faces, song chips, a small waveform. */
.snPast{position:relative;padding-left:18px}
.snPast::before{content:'';position:absolute;left:5px;top:8px;bottom:8px;width:2px;background:var(--line);border-radius:1px}
.snPast .snLine{position:relative;grid-template-columns:minmax(0,150px) minmax(0,1fr) auto auto 18px}
.snPast .snLine::before{content:'';position:absolute;left:-17px;top:20px;width:10px;height:10px;border-radius:50%;background:var(--bg);border:2px solid var(--mut)}
.snPast .snLine.has-wave::before{border-color:var(--ink);background:var(--ink)}
.snMonth{margin:14px 0 2px;font-size:13px;font-weight:650;color:var(--mut);text-transform:capitalize}
.snMonth:first-child{margin-top:0}
.snBody{min-width:0}
.snExtra{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin-top:6px}
.snFaces{display:inline-flex;align-items:center;gap:6px}.snFaces small{margin:0}
.snSongs{display:flex;flex-wrap:wrap;gap:4px}
.snChip{font-size:12px;line-height:1.2;padding:3px 8px;border:1px solid var(--line);border-radius:20px;color:var(--ink);background:var(--bg);max-width:22ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.snChip.more{color:var(--mut)}
.snWave{width:120px;height:28px;fill:color-mix(in srgb,var(--mut) 55%,transparent)}
.snLine:hover .snWave{fill:var(--ink)}
#jdWrapUp :is(summary,button,.jdrow){min-height:44px}
#jdWrapUp .jdrow{justify-content:flex-start}
#jdWrapUp summary{cursor:pointer;padding-block:10px;font-weight:600}
#jdWrapUp .snLatest{display:flex;align-items:center;min-height:44px;color:var(--accent-text);text-decoration:underline;text-underline-offset:3px}
.snTasks{gap:0 20px}
.snTasks .jdrow>.ic{flex:none}
.snPair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
#sessionForm :is(input,select){width:100%;font-size:16px;font-weight:400;color:var(--ink)}
#sessionForm .dlga button{white-space:normal;min-height:42px}
@container sessies (max-width:680px){
  /* The rhythm strip already reserves room for labels and a scrollbar.
     Keep the search, filters and first evenings together on a phone. */
  #snRhythm .dmRow{margin-bottom:0}
  .snSearch{row-gap:2px}
  #gw :is(button,input:not([type=checkbox])){min-height:42px;font-size:14px}
  #gw input:not([type=checkbox]){font-size:16px}
  .snNext,#snFilters{grid-template-columns:1fr}
  .snLine{grid-template-columns:minmax(0,1fr) auto 18px;gap:4px 8px;padding:12px 0}
  .snPast .snLine{grid-template-columns:minmax(0,1fr) auto 18px}
  .snPast .snLine>time{grid-column:1/3}
  .snPast .snLine>.snBody{grid-column:1/3;grid-row:2}
  .snPast .snLine>.snWave{grid-column:1/3;grid-row:3;width:100%;max-width:260px}
  .snPast .snLine>.snFlag{max-width:none;grid-column:1/3;grid-row:4}
  .snPast .snLine>.ic{grid-row:1/5}
  .snPast .snLine::before{top:16px}
}
@media(max-width:700px){.snTasks{grid-template-columns:1fr}}
`;
