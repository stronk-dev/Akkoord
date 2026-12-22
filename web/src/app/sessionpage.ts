import { t as uiText, uiAttribute } from './i18n.ts';
// A section URL is a read destination. It never submits an edit or starts media.
import { t as labelText } from './i18n.ts';
import { $, api, app, esc, full, modal, on, owner, setSetting, tier, toast } from './core.ts';
import { afspraakPath } from './afspraakpure.ts';
import { nightKey, parseNight } from './mediapure.ts';
import { icon } from './icons.ts';
import { discuss } from './overleg.ts';
import { showRehearsal, rehearsalPanel, rehearsalWrap } from './repetitie.ts';
import { roleSummary } from './songroles.ts';
import { markPlayed, playedAsSet, type EventLike, onPlayed } from './played.ts';
import { isoLocal } from './quorum.ts';
import { costsSlot, fillCosts } from './wbw.ts';
import { eveningTasks, makeAppointment, reviewed, sessionRow, type SessionRow } from './sessies.ts';
import { pending, type WrapTask } from './wrapup.ts';
import { onLive } from './live.ts';
import { pickFiles } from './media.ts';
import { practiceLater } from './prepare.ts';
import { settingsReady } from './prefs.ts';
import { needsSlot, showNeeds } from './needs.ts';
import { performanceText, type Played } from './playlog.ts';
import { mountPad } from './kladblok.ts';

export interface Appointment extends EventLike {
  part:string; start:string; state:string; note?:string; setlist_name?:string;
}
export function sectionOf(){
  const part = new URLSearchParams(location.search).get('deel');
  return part && ['plan','agenda','notities','afronden','kosten','gespeeld','opnames'].includes(part) ? part : '';
}
export async function appointment(id:number) {
  if(!id || !app.me || !full()) return;
  const r = await api<Appointment>('GET','/api/planner/events/'+id,undefined,true);
  if(r.ok) return r.j;
  if(!r.status || !navigator.onLine || r.status===503){
    // The offline text library stores upcoming agendas and their event.
    const a=await api<{event:Appointment}>('GET','/api/agenda/'+id,undefined,true);
    if(a.ok)return a.j.event;
  }
}
export async function eventSession(id:number){
  const ev=await appointment(id);
  if(!ev)return;
  return {key:nightKey(ev.day,ev.part,ev.id),section:sectionOf() || (ev.kind==='repetitie'?'agenda':'plan'),ev};
}
export function sessionHref(key:string,section:string) {
  // An evening with an appointment has one page (K47, K27): its plan, notes, Gespeeld and costs are there;
  // the night page is only "Alle opnames van de avond".
  const ev=parseNight(key)?.event;
  if(ev&&(section==='afronden'||section==='gespeeld'||section==='kosten'))return afspraakPath(ev,'erna')+'#afronden';
  if(ev&&(section==='notities'||section==='agenda'))return afspraakPath(ev,'erna');
  if(ev&&section==='plan')return afspraakPath(ev);
  return '/opnames/sessie/'+key+'?deel='+(section==='gespeeld'?'afronden':section);
}
export interface SessionGroups { key:string; plan?:string; groups?:string[] }
// Plan tabs use the appointment. Album, recording edits, archive and review
// always use the physical group, even when two groups share one plan.
export async function sessionGroups(key:string):Promise<SessionGroups> {
  if(!full() || !parseNight(key))return {key};
  const r=await api<SessionGroups>('GET','/api/sessions/resolve?groups=1&key='+encodeURIComponent(key),undefined,true);
  return r.ok && parseNight(r.j.key) ? r.j : {key};
}
export async function resolveNight(key:string){
  const night=parseNight(key);
  if(!night || night.event || !app.me) return key;
  const r=await api<{key:string}>('GET','/api/sessions/resolve?key='+encodeURIComponent(key),undefined,true);
  return r.ok && parseNight(r.j.key) ? r.j.key : key;
}

let asSet:Appointment|null=null;
async function playedSummary(){
  const el=document.querySelector<HTMLElement>('#rnPlayed');
  if(!el)return;
  const who=owner(), id=el.dataset.event;
  const r=await api<Played[]>('GET','/api/played?event='+id,undefined,true);
  if(!el.isConnected||owner()!==who)return;
  const rows=r.ok?r.j[0]?.items:undefined;
  // Without a recording or an entry: the set as played in one tap (K27, journey C).
  const ev=asSet&&String(asSet.id)===id?asSet:null;
  if(r.ok&&!rows&&ev?.setlist&&ev.day<=isoLocal(new Date())){
    el.innerHTML=`<span>${uiText('uiAgenda.nogNietVastgelegd')}</span> <button class="sm pri" data-a="asset">${icon('list')} ${uiText('uiAgenda.zoalsDeSetlijst')}</button>`;
    el.querySelector('[data-a=asset]')!.addEventListener('click',e=>{(e.currentTarget as HTMLButtonElement).disabled=true;void playedAsSet(ev).then(ok=>{if(!ok)void playedSummary()})});
    return;
  }
  el.innerHTML=!r.ok?uiText('uiAgenda.logboekNietBereikbaar'):!rows?uiText('uiAgenda.nogNietVastgelegd'):!rows.length?uiText('uiAgenda.geenLiedjesGespeeld'):
    `<ol>${rows.map((i,k)=>`<li>${i.song?`<a href="/liedjes/${i.song}">${esc(i.title)}</a>`:esc(i.title)}${i.take?` · <a href="/opnames/${i.take}">${uiText('context.take')}</a>`:''}${i.song && ev?.kind==='repetitie'?` <button class="sm" data-practice="${i.song}" aria-label="${uiAttribute('uiAgenda.opMijnWerklijst')} ${esc(i.title)}">${icon('plus')} ${uiText('uiOpnames.werklijst')}</button>`:''}${i.performance?`<div class="pfObservation">${esc(performanceText(i,rows[k+1]))}</div>`:''}</li>`).join('')}</ol>`;
}
export function initSessionPage(){
  onPlayed(()=>{ if(document.querySelector('#vRec.active #rnPlayed, #vAfspraak.active #rnPlayed')) void playedSummary(); refillChecklist() });
  addEventListener('judgechange',refillChecklist);
  addEventListener('nightuploads',e=>{
    const night=document.querySelector<HTMLElement>('#vAfspraak.active #rnCheck')?.dataset.night;
    if(night && (e as CustomEvent<string[]>).detail.includes(night))refillChecklist();
  });
  onLive(e=>{
    if(e.type==='changed' && ['wbw','pot','media'].includes(e.topic??''))refillChecklist();
  });
  on('settings',()=> {
    const el = document.querySelector<HTMLElement>('#vAfspraak.active #rnCheck');
    const row = el && checklistRows.get(el);
    if(el && row && row.kind==='repetitie')drawChecklist(el,el.dataset.key!,el.dataset.night!,row);
  });
  addEventListener('rehearsalwrap', () => {
    const el = document.querySelector<HTMLElement>('#vAfspraak.active #rnCheck');
    const row = el && checklistRows.get(el);
    if (el && row) drawChecklist(el, el.dataset.key!, el.dataset.night!, row);
  });
}
function refillChecklist(){
  const el=document.querySelector<HTMLElement>('#vRec.active #rnCheck, #vAfspraak.active #rnCheck');
  if(el)void fillChecklist(el,el.dataset.key!,el.dataset.night!);
}

// Live changes update only these rows so that entering an expense or
// navigating the song log keeps its context.
const checklistRows = new WeakMap<HTMLElement, SessionRow>();
let checkSeq=0;
async function fillChecklist(el:HTMLElement,key:string,night:string){
  const who=owner(), seq=++checkSeq;
  const [found]=await Promise.all([sessionRow(key),settingsReady()]);
  if(!el.isConnected||owner()!==who||seq!==checkSeq)return;
  if(!found || (found.upcoming && found.row.day>isoLocal(new Date()))) {
    el.hidden=false;
    el.innerHTML=`<div class="rnCheckH"><h3 id="rnCheckH">${labelText('runband.wrap')}</h3></div><p class="small">${found?uiText('uiAgenda.deChecklistVerschijntOpDe'):uiText('uiAgenda.deChecklistKonNietWorden')}</p>`;
    checklistRows.delete(el);
    return;
  }
  // Erna can be opened as soon as the band finishes, even before midnight.
  // Vandaag only starts reminding the next day.
  if(found.upcoming && !found.row.played)found.row.open=['gespeeld'];
  checklistRows.set(el, found.row);
  drawChecklist(el, key, night, found.row);
}
function drawChecklist(el: HTMLElement, key: string, night: string, r: SessionRow) {
  const agenda = r.kind === 'repetitie' && r.event ? rehearsalWrap(r.event) : undefined;
  const open = new Set(r.open);
  if (agenda) {
    if (agenda.count) open.add('notities'); else open.delete('notities');
  }
  const action = agenda?.next
    ? `<button class="sm pri" data-check-carry>${esc(agenda.next)}</button>`
    : agenda?.plan ? `<a class="btn sm" href="${esc(agenda.plan)}">${uiText('uiAgenda.planDeVolgendeRepetitie')}</a>` : '';
  const review = r.event && reviewed().includes(r.event);
  const act:Partial<Record<WrapTask,string>>={
    takes:`<button class="sm" data-judge-night="${esc(night)}">${uiText('uiAgenda.beoordelen')}</button>`,
    gespeeld:`<button class="sm" data-check-play>${uiText('uiAgenda.invullen')}</button>`,
    opnames:`<a class="btn sm" href="${sessionHref(key,'opnames')}">${uiText('set.open')}</a>`,
    werklijst:`<div class="row"><a class="btn sm" href="/oefenen?lijst=1">${uiText('set.view')}</a><button class="sm" data-reviewed aria-pressed="${!!review}">${review?uiText('learn.reopen'):labelText('context.done')}</button></div>`,
    notities:action||`<button class="sm" data-check-agenda>${uiText('set.view')}</button>`,
    kosten:`<button class="sm" data-check-cost>${r.costs||r.pot_costs?uiText('set.view'):uiText('firstbook.add')}</button>`,
    gage:`<a class="btn sm" href="/band/pot?gage=${r.event}&amp;jaar=${r.day.slice(0,4)}">${r.fee?uiText('set.view'):'Invoeren'}</a>`,
    media: r.photos||r.videos?`<a class="btn sm" href="/opnames/album/${esc(night)}">${uiText('uiAgenda.album')}</a>`:`<button class="sm" data-check-media data-tip="${uiAttribute('uiAgenda.kiesBestandenVoorJeEigen')}">${uiText('firstbook.add')}</button>`
  };
  const items=eveningTasks({...r,open:[...open],agenda_open:agenda?.count??r.agenda_open});
  const total=items.filter(i=>!i.optional).length, left=items.filter(pending).length;
  el.innerHTML=`<div class="rnCheckH"><h3 id="rnCheckH">${labelText('runband.wrap')}</h3><span class="small">${left?labelText('firstday.done',{done:total-left,total}):labelText('runband.all')}</span></div>
    <ul>${items.map(i=>`<li data-wrap="${i.task}" class="${i.optional?'opt':i.done?'done':'open'}">
      ${icon(i.done?'check':i.task==='media'?'camera':i.task==='gage'?'euro':'right')}<span>${esc(i.text)}</span>${i.done && (i.task==='takes'||i.task==='gespeeld')?'':act[i.task]??''}
    </li>`).join('')}</ul>`;
  el.classList.toggle('allDone',!left);
  el.hidden=false;
  el.querySelector<HTMLButtonElement>('[data-check-carry]')?.addEventListener('click', async e => {
    const button = e.currentTarget as HTMLButtonElement;
    button.disabled = true;
    try { await agenda?.move() } finally { button.disabled = false }
  });
  const scope=el.closest('#vAfspraak')!;
  el.querySelector('[data-check-play]')?.addEventListener('click',()=>scope.querySelector<HTMLButtonElement>('[data-a=played]')?.click());
  el.querySelector('[data-check-agenda]')?.addEventListener('click',()=>scope.querySelector('[data-b=agenda]')?.scrollIntoView({block:'start'}));
  el.querySelector('[data-check-cost]')?.addEventListener('click',()=>{
    const slot=scope.querySelector<HTMLElement>('[data-wbw]');
    if(!slot || slot.hidden){toast(uiText('uiAgenda.kostenZijnNogNietBeschikbaar'));return}
    if(!r.costs&&!r.pot_costs)slot.querySelector<HTMLButtonElement>('[data-w=new]')?.click();
    (slot.querySelector('.wbwform')??slot).scrollIntoView({block:'nearest'});
  });
  el.querySelector('[data-check-media]')?.addEventListener('click',()=>pickFiles(night));
  el.querySelector('[data-reviewed]')?.addEventListener('click',()=>{
    if(!r.event)return;
    const ids=reviewed().filter(id=>id!==r.event);
    if(!review)ids.unshift(r.event);
    setSetting('reviewedRehearsals',ids.slice(0,256));
    el.querySelector<HTMLButtonElement>('[data-reviewed]')?.focus({preventScroll:true});
  });
}

export function mountChecklist(host:HTMLElement,key:string){
  host.innerHTML=`<section class="rnCheck" id="rnCheck" data-key="${esc(key)}" data-night="${esc(key)}" aria-labelledby="rnCheckH" hidden></section>`;
  const el=host.querySelector<HTMLElement>('#rnCheck')!;
  void fillChecklist(el,key,key);
}

// Keep editors mounted through playback ticks, live library updates and resizing.
const mounted=new WeakMap<HTMLElement,{token:string;event?:Appointment;panel?:boolean}>();
export function mountSession(box:HTMLElement,raw:string,section:string,ev?:Appointment,match?:SessionGroups) {
  const key=raw && (match?.plan || raw);
  const panel=rehearsalPanel();
  const token=[owner(),tier(),key,raw,section,...(match?.groups??[])].join('/');
  const prev=mounted.get(box);
  // The agenda panel is shared with the afspraak page: mount again when it was taken there.
  if(prev?.token===token&&prev.event===ev&&(!prev.panel||box.contains(panel)))return;
  mounted.set(box,{token,event:ev});
  panel.classList.remove('active');
  box.replaceChildren();
  if(!key||!app.me||!full())return;
  const night=parseNight(key);
  if(!night)return;
  const back=`<a class="small sessBack" href="/agenda/geweest">${icon('back')} ${uiText('agenda.past')}</a>`;
  if(!night.event){
    box.innerHTML=`<div class="sessionLinks">${back}${app.me.band_status?.state!=='readonly'?` <button class="sm" data-link-night>${uiText('context.newEvent')}</button>`:''}</div><section class="sessPad" id="kladblok"></section>`;
    box.querySelector<HTMLButtonElement>('[data-link-night]')?.addEventListener('click',()=>makeAppointment(key));
    // A loose evening's kladblok (a jam outside the agenda): Band and Mijn kladblok, apart.
    mountPad(box.querySelector<HTMLElement>('#kladblok')!,key);
    return;
  }
  // The evening's own parts (plan, notes, Afronden) are on its page (K47, K27): an old URL goes there.
  if(section&&section!=='opnames'){
    history.replaceState(history.state,'',sessionHref(key,section));
    dispatchEvent(new PopStateEvent('popstate'));
    return;
  }
  box.innerHTML=`<div class="sessionLinks"><a class="small sessBack" href="${afspraakPath(night.event,'erna')}">${icon('back')} De avond</a>
    <h3 class="sessAll">${uiText('firstday.allEvening')}</h3></div>`;
  if(match?.groups?.length){
    const choices=match.groups.map(group=>{
      const part=parseNight(group)?.part;
      const label=group===key?uiText('uiAgenda.bijAfspraak'):part?`${uiText('uiAgenda.los')} `+part:uiText('uiAgenda.losHeleDag');
      return group===raw?`<strong>${label}</strong>`:`<a class="btn sm" href="${sessionHref(group,'opnames')}">${label}</a>`;
    });
    box.insertAdjacentHTML('beforeend',choices.length>1
      ? `<div class="sessionActions" aria-label="${uiAttribute('uiAgenda.opnamesEnAlbums')}">${choices.join('')}</div>`
      : `<p class="small">${uiText('uiAgenda.losGeuploadOpDatumGekoppeld')}</p>`);
  }
  if(!ev)return;
  // Adding a recording has three places (K27): Toevoegen in Opnames, Opnemen on the evening's page, Ik → Mijn opnames.
  box.insertAdjacentHTML('beforeend',`<div class="sessionActions sessUpload"><a class="btn sm" href="/opnames?dag=${ev.day}&amp;event=${ev.id}" data-tip="${uiAttribute('uiAgenda.toevoegenInOpnamesBijDeze')}">${icon('upload')} ${uiText('firstbook.add')}</a></div>`);
}

/** Afronden on the evening's page (K27 step 2: the one Afronden): what was played and the costs, inline. */
export function mountWrapUp(host:HTMLElement,ev:Appointment){
  const played=`<section class="rnLog"><div class="sessionInfo"><h3>${uiText('setlist.played')}</h3><button class="sm" data-a="played" data-id="${ev.id}">${icon('pencil')} ${uiText('uiAgenda.gespeeldBijwerken')}</button></div><div class="small" id="rnPlayed" data-event="${ev.id}">${uiText('firstguide.loading')}</div></section>`;
  asSet=ev;
  const review=host.querySelector<HTMLElement>('.afreview')!;
  review.insertAdjacentHTML('beforeend',played);
  if(ev.state!=='geschrapt')host.insertAdjacentHTML('beforeend',costsSlot(ev.id,'h3'));
  review.addEventListener('click',e=>{
    const song=(e.target as Element).closest<HTMLElement>('[data-practice]')?.dataset.practice;
    if(song)void practiceLater(+song);
  });
  host.querySelector('[data-a=played]')!.addEventListener('click',()=>void markPlayed({event:ev}));
  host.addEventListener('expensechange',refillChecklist);
  fillCosts(host);void playedSummary();
}

interface ProcessPlan {
  source: number; name: string; rev: number; batch: number; bytes: number;
  comments: number; chapters: number; unpublished: number; shorts: number; shared: boolean;
  takes: { id: number; name: string; private: boolean; faved: boolean; reference: boolean }[];
  blocked?: string; token?: string;
}

/** One source at a time, never an evening's other recordings or albums. */
export async function processSource(id: number, current: () => boolean, bytes: (n: number) => string) {
  const url = `/api/recordings/${id}/process`;
  const r = await api<ProcessPlan>('GET', url, undefined, true);
  if (!current()) return;
  if (!r.ok) { toast(uiText('uiAgenda.deBronKonNietWorden'), 6000, 'shake'); return }
  const p = r.j;
  const unavailable: Record<string, string> = {
    unpublished: uiText('uiAgenda.publiceerEerstEenOfMeer'),
    busy: uiText('uiAgenda.erWordtNogAanDeze'),
    in_use: uiText('uiAgenda.dezeBronIsNogIn'),
    incomplete: uiText('uiAgenda.nietAlleTakesHebbenEen'),
  };
  if (!p.token || p.blocked) { toast(unavailable[p.blocked ?? ''] || unavailable.incomplete, 9000, 'shake'); return }
  const kept = p.takes.map(t => [esc(t.name || uiText('firstday.untitled')), t.faved && 'favoriet', t.reference && 'referentie', t.private && 'eigen ronde'].filter(Boolean).join(' · '));
  const loss = [p.shorts && 'de ingekorte versie', p.comments && (p.comments === 1 ? '1 reactie' : `${p.comments} reacties`), uiText('uiAgenda.deBewerkingenEnAlleOngepubliceerde')].filter(Boolean).join(', ');
  const missing = p.unpublished === 1 ? ` ${uiText('uiAgenda.eenHoofdstukHeeftGeenTake')}`
    : p.unpublished ? ` ${p.unpublished} ${uiText('uiAgenda.vanDe')} ${p.chapters} ${uiText('uiAgenda.hoofdstukkenHebbenGeenTakeVoor')}` : '';
  const accepted = await modal({
    title: uiText('uiAgenda.sessieVerwerken'), icon: 'warn', ok: uiText('uiAgenda.bronDefinitiefWissen'), cancel: uiText('firstsub.cancel'),
    note: `<b>${esc(p.name || uiText('uiOpnames.heleOpname'))}</b> · ${bytes(p.bytes)}${p.shared ? ' · gedeeld met de band' : ' · eigen ronde'}<br><br>
      <b id="keptTakes">${uiText('uiAgenda.blijftBewaard')}</b><br><span role="list" aria-labelledby="keptTakes">${kept.map(name => `<span role="listitem">${name}</span>`).join('<br>')}</span><br>
      De losse takes houden hun eigen audio, reacties, favorieten en referenties.<br><br>
      <strong>${uiText('uiAgenda.gaatDefinitiefWeg')}</strong><br>${uiText('uiAgenda.deHeleBronopname')} ${loss}.${missing} ${uiText('uiAgenda.ookLuisterkopieenEnSporenVan')}<br><br>
      Je kunt daarna geen knip meer aanpassen of opnieuw publiceren uit deze bron.`,
  });
  if (!accepted || !current()) return;
  const result = await api('POST', url, { token: p.token, confirm: true }, true);
  if (!result.ok) {
    toast(result.j?.error === 'take unavailable' ? uiText('uiAgenda.eenTakeIsNietLeesbaar')
      : result.status === 409 ? uiText('uiAgenda.deSessieIsVeranderdControleer')
      : uiText('uiAgenda.verwerkenKonNietWordenBevestigd'), 7000, 'shake');
    return;
  }
  return p.takes.find(t => !t.private)?.id;
}
