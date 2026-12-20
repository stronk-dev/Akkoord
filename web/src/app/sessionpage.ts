// A section URL is a read destination. It never submits an edit or starts media.
import { $, api, app, esc, full, owner, tier } from './core.ts';
import { afspraakPath } from './afspraakpure.ts';
import { nightKey, parseNight } from './mediapure.ts';
import { icon } from './icons.ts';
import { discuss } from './overleg.ts';
import { showRehearsal, rehearsalPanel } from './repetitie.ts';
import { roleSummary } from './songroles.ts';
import { markPlayed, type EventLike, onPlayed } from './played.ts';
import { costsSlot, fillCosts } from './wbw.ts';
import { makeAppointment, sessionRow } from './sessies.ts';
import { wrapItems, type WrapTask } from './wrapup.ts';
import { needsSlot, showNeeds } from './needs.ts';
import { performanceText, type Played } from './playlog.ts';

export interface Appointment extends EventLike {
  part:string; start:string; state:string; note?:string; setlist_name?:string;
}
export function sectionOf(){
  const part = new URLSearchParams(location.search).get('deel');
  return part && ['plan','agenda','notities','kosten','gespeeld','opnames'].includes(part) ? part : '';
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
  // K27 step 2: the one Afronden is on the evening's page (K47, Erna).
  const ev=parseNight(key)?.event;
  if(ev&&(section==='gespeeld'||section==='kosten'))return afspraakPath(ev,'erna')+'#afronden';
  return '/opnames/sessie/'+key+'?deel='+section;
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

async function playedSummary(){
  const el=document.querySelector<HTMLElement>('#rnPlayed');
  if(!el)return;
  const who=owner(), id=el.dataset.event;
  const r=await api<Played[]>('GET','/api/played?event='+id,undefined,true);
  if(!el.isConnected||owner()!==who)return;
  const rows=r.ok?r.j[0]?.items:undefined;
  el.innerHTML=!r.ok?'Logboek niet bereikbaar.':!rows?'Nog niet vastgelegd.':!rows.length?'Geen liedjes gespeeld.':
    `<ol>${rows.map((i,k)=>`<li>${i.song?`<a href="/liedjes/${i.song}">${esc(i.title)}</a>`:esc(i.title)}${i.take?` · <a href="/opnames/${i.take}">Take</a>`:''}${i.performance?`<div class="pfObservation">${esc(performanceText(i,rows[k+1]))}</div>`:''}</li>`).join('')}</ol>`;
}
export function initSessionPage(){
  onPlayed(()=>{ if(document.querySelector('#vRec.active #rnPlayed, #vAfspraak.active #rnPlayed')) void playedSummary(); refillChecklist() });
  addEventListener('judgechange',refillChecklist);
}
function refillChecklist(){
  const el=document.querySelector<HTMLElement>('#vRec.active #rnCheck, #vAfspraak.active #rnCheck');
  if(el)void fillChecklist(el,el.dataset.key!,el.dataset.night!);
}

// Afronden (U56 #15): what is left to do for a past session, the same at 390
// and 1440 and the same list as Vandaag's Afronden box (wrapup.ts): takes
// rated, Gespeeld, a recording in progress, open agenda points, costs.
// Photos never keep it open. Each open item links to where it is done;
// nothing is done from here. On a phone (U72) the plan and Opnames parts
// fold it to one line ('Nog 3 dingen · Afronden', or 'Afgerond') so the
// takes stay on the first screen; the Afronden part keeps it open. Since K27
// step 2 it is one list, on the evening's page (K47, Erna), with Gespeeld and
// the costs below it.
const checklistSlot=(key:string,night:string,fold=true)=>`<section class="rnCheck" id="rnCheck" data-key="${esc(key)}" data-night="${esc(night)}"${fold?' data-fold':''} aria-labelledby="rnCheckH" hidden></section>`;
const phone=()=>matchMedia('(max-width:700px)').matches;
let checkSeq=0;
async function fillChecklist(el:HTMLElement,key:string,night:string){
  const who=owner(), seq=++checkSeq;
  const found=await sessionRow(key);
  if(!el.isConnected||owner()!==who||seq!==checkSeq)return;
  if(!found||found.upcoming){el.hidden=true;el.replaceChildren();return}
  const r=found.row;
  const go=(part:string,label:string)=>`<a class="btn sm" href="${sessionHref(key,part)}">${label}</a>`;
  const n=(v:number,one:string,many:string)=>`${v} ${v===1?one:many}`;
  const act:Partial<Record<WrapTask,string>>={takes:`<button class="sm" data-judge-night="${esc(night)}">Beoordelen</button>`,
    gespeeld:go('gespeeld','Invullen'),opnames:go('opnames','Openen'),notities:go('notities','Bekijken'),kosten:go('kosten','Bekijken'),
    media:'<button class="sm" data-check-media>Toevoegen</button>'};
  const items=wrapItems(r).map(i=>({...i,act:i.done?'':act[i.task]??''}));
  const counted=items.filter(i=>!i.optional), done=counted.filter(i=>i.done).length, left=counted.length-done;
  const list=`<ul>${items.map(i=>`<li class="${i.optional?'opt':i.done?'done':'open'}">${icon(i.optional?'camera':i.done?'check':'right')}<span>${esc(i.text)}</span>${i.act??''}</li>`).join('')}</ul>`;
  if(el.dataset.fold!==undefined&&phone()){
    // Keep the member's own open/closed choice through live refills.
    const open=el.querySelector('details')?.open??false;
    el.innerHTML=`<details class="rnCheckFold"${open?' open':''}><summary class="rnCheckH">${icon('right')}<h3 id="rnCheckH">${left?`Nog ${n(left,'ding','dingen')} · Afronden`:'Afgerond'}</h3></summary>${list}</details>`;
  }else el.innerHTML=`<div class="rnCheckH"><h3 id="rnCheckH">Afronden</h3><span class="small">${left?`${done} van ${counted.length} klaar`:'Alles klaar'}</span></div>${list}`;
  el.classList.toggle('allDone',!left);
  el.hidden=false;
  el.querySelector<HTMLButtonElement>('[data-check-media]')?.addEventListener('click',()=>{
    const m=document.getElementById('rnMedia');
    m?.scrollIntoView({block:'start',behavior:'smooth'});
    m?.querySelector<HTMLElement>('[data-m=add]')?.focus({preventScroll:true});
  });
}

/** Afronden on the afspraak page (K47, Erna): the same list, open, each item linking to where it is done. */
export function mountChecklist(host:HTMLElement,key:string){
  host.innerHTML=checklistSlot(key,key,false);
  const el=host.querySelector<HTMLElement>('#rnCheck')!;
  void fillChecklist(el,key,key).then(()=>{ if(el.hidden&&el.isConnected){el.hidden=false;el.innerHTML='<div class="rnCheckH"><h3 id="rnCheckH">Afronden</h3></div><p class="small">Na de avond: takes beoordelen, foto’s, kosten en wat er gespeeld is.</p>'} });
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
  const back=`<a class="small sessBack" href="/opnames?tab=momenten">${icon('back')} Momenten</a>`;
  if(!night.event){
    box.innerHTML=`<div class="sessionLinks">${back}${app.me.band_status?.state!=='readonly'?' <button class="sm" data-link-night>Afspraak van maken</button>':''}</div>`;
    box.querySelector<HTMLButtonElement>('[data-link-night]')?.addEventListener('click',()=>makeAppointment(key));
    return;
  }
  // K27 step 2: Afronden is one list, on the evening's page (K47, Erna); an old Afronden URL goes there.
  if(section==='gespeeld'||section==='kosten'){
    history.replaceState(history.state,'',sessionHref(key,section));
    dispatchEvent(new PopStateEvent('popstate'));
    return;
  }
  const plan=!['kosten','gespeeld','opnames',''].includes(section);
  const tab=(part:string,label:string,selected:boolean)=>`<a class="btn sm" href="${sessionHref(key,part)}"${selected?' aria-current="page"':''}>${label}</a>`;
  box.innerHTML=`<div class="sessionLinks">${back}<div role="group" aria-label="Onderdelen van de sessie">
    ${tab('plan',ev?.kind==='repetitie'?'Repetitie':'Afspraak',plan)}
    ${tab('opnames','Opnames',!plan)}
    <a class="btn sm" href="${afspraakPath(night.event,'erna')}" data-tip="De avond: de strook, de takes en Afronden">${icon('calendar')} De avond</a></div></div>`;
  if(!plan&&match?.groups?.length){
    const choices=match.groups.map(group=>{
      const part=parseNight(group)?.part;
      const label=group===key?'Bij afspraak':part?'Los · '+part:'Los · hele dag';
      return group===raw?`<strong>${label}</strong>`:`<a class="btn sm" href="${sessionHref(group,'opnames')}">${label}</a>`;
    });
    box.insertAdjacentHTML('beforeend',choices.length>1
      ? `<div class="sessionActions" aria-label="Opnames en albums">${choices.join('')}</div>`
      : '<p class="small">Los geüpload · op datum gekoppeld aan deze afspraak.</p>');
  }
  if(!ev)return;
  // Adding a recording has three places (K27): Toevoegen in Opnames, Opnemen on the evening's page, Ik → Mijn opnames.
  const upload=`<a class="btn sm" href="/opnames?dag=${ev.day}&amp;event=${ev.id}" data-tip="Toevoegen in Opnames, bij deze avond">${icon('upload')} Toevoegen</a>`;
  if(!plan){
    if(section==='opnames')box.insertAdjacentHTML('beforeend',`<div class="sessionActions sessUpload">${upload}</div>`);
    return;
  }
  const set=ev.setlist?`<a href="/setlijsten/${ev.setlist}?event=${ev.id}">${esc(ev.setlist_name||'Setlijst')}</a>`:'';
  const info=`<div class="sessionInfo"><div>${[ev.start,ev.place,ev.state==='bevestigd'?'':ev.state].filter(Boolean).map(esc).concat(set||[]).join(' · ')}</div>
    <a class="small" href="${afspraakPath(ev.id)}">${icon('calendar')} Afspraakpagina</a></div>`;
  box.insertAdjacentHTML('beforeend',info);
  if(plan){
    box.insertAdjacentHTML('beforeend',`<div class="sessionActions">${upload}<button class="sm" data-discuss>${icon('chat')} Overleg</button>
      ${ev.setlist?`<a class="btn sm" href="/oefenen?bron=setlist:${ev.setlist}">Setlijst oefenen</a>`:''}</div>
      ${ev.note?`<p class="small plnote">${esc(ev.note)}</p>`:''}`);
    box.querySelector('[data-discuss]')!.addEventListener('click',()=>void discuss('event',ev.id,(ev.kind==='repetitie'?'Repetitie':'Optreden')+' · '+ev.day));
    if(ev.kind==='repetitie'){
      // What the band needs from the room sits with place and time (G15).
      box.insertAdjacentHTML('beforeend',needsSlot(ev.id));
      void showNeeds(box.querySelector<HTMLElement>('#needs')!);
      box.append(panel); panel.classList.add('active'); mounted.get(box)!.panel=true;
      void showRehearsal(ev.id).then(()=>{
        if(section!=='notities'||mounted.get(box)?.event!==ev||!panel.closest('#vRec.active'))return;
        const summary=panel.querySelector<HTMLDetailsElement>('#rSum');
        if(summary){summary.open=true;summary.scrollIntoView({block:'start'})}
      });
    }else if(ev.setlist){
      const roles=document.createElement('div');box.append(roles);roleSummary(roles,ev.setlist,ev.id);
    }
    return;
  }
}

/** Afronden on the evening's page (K27 step 2: the one Afronden): what was played and the costs, inline. */
export function mountWrapUp(host:HTMLElement,ev:Appointment){
  const played=`<section class="rnLog"><div class="sessionInfo"><h3>Gespeeld</h3><button class="sm" data-a="played" data-id="${ev.id}">${icon('pencil')} Gespeeld bijwerken</button></div><div class="small" id="rnPlayed" data-event="${ev.id}">Laden…</div></section>`;
  host.insertAdjacentHTML('beforeend',played+(ev.state==='geschrapt'?'':costsSlot(ev.id,'h3')));
  host.querySelector('[data-a=played]')!.addEventListener('click',()=>void markPlayed({event:ev}));
  fillCosts(host);void playedSummary();
}
