// A section URL is a read destination. It never submits an edit or starts media.
import { $, api, app, esc, full, owner, tier } from './core.ts';
import { eventPath } from './destinations.ts';
import { nightKey, parseNight } from './mediapure.ts';
import { icon } from './icons.ts';
import { discuss } from './overleg.ts';
import { showRehearsal, rehearsalPanel } from './repetitie.ts';
import { roleSummary } from './songroles.ts';
import { markPlayed, type EventLike, onPlayed } from './played.ts';
import { costsSlot, fillCosts } from './wbw.ts';
import { makeAppointment } from './sessies.ts';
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
  onPlayed(()=>{ if($('vRec').classList.contains('active')) void playedSummary() });
}

// Keep editors mounted through playback ticks, live library updates and resizing.
const mounted=new WeakMap<HTMLElement,{token:string;event?:Appointment}>();
export function mountSession(box:HTMLElement,raw:string,section:string,ev?:Appointment,match?:SessionGroups) {
  const key=raw && (match?.plan || raw);
  const panel=rehearsalPanel();
  const token=[owner(),tier(),key,raw,section,...(match?.groups??[])].join('/');
  const prev=mounted.get(box);
  if(prev?.token===token&&prev.event===ev)return;
  mounted.set(box,{token,event:ev});
  panel.classList.remove('active');
  box.replaceChildren();
  if(!key||!app.me||!full())return;
  const night=parseNight(key);
  if(!night)return;
  const back=`<a class="small" href="/sessies">${icon('back')} Sessies</a>`;
  if(!night.event){
    box.innerHTML=`<div class="sessionLinks">${back}${app.me.band_status?.state!=='readonly'?' <button class="sm" data-link-night>Afspraak maken</button>':''}</div>`;
    box.querySelector<HTMLButtonElement>('[data-link-night]')?.addEventListener('click',()=>makeAppointment(key));
    return;
  }
  const plan=!['kosten','gespeeld','opnames',''].includes(section);
  const wrap=section==='kosten'||section==='gespeeld';
  const tab=(part:string,label:string,selected:boolean)=>`<a class="btn sm" href="${sessionHref(key,part)}"${selected?' aria-current="page"':''}>${label}</a>`;
  box.innerHTML=`<div class="sessionLinks">${back}<div role="group" aria-label="Onderdelen van de sessie">
    ${tab('plan',ev?.kind==='repetitie'?'Repetitie':'Afspraak',plan)}
    ${tab('opnames','Opnames',!plan&&!wrap)}
    ${tab('gespeeld','Afronden',wrap)}</div></div>`;
  if(!plan&&!wrap&&match?.groups?.length){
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
  const upload=`<a class="btn sm" href="/opnames?dag=${ev.day}&amp;event=${ev.id}">${icon('upload')} Opname toevoegen</a>`;
  if(!plan&&!wrap){
    if(section==='opnames')box.insertAdjacentHTML('beforeend',`<div class="sessionActions">${upload}</div>`);
    return;
  }
  const set=ev.setlist?`<a href="/setlijsten/${ev.setlist}?event=${ev.id}">${esc(ev.setlist_name||'Setlijst')}</a>`:'';
  const info=`<div class="sessionInfo"><div>${[ev.start,ev.place,ev.state==='bevestigd'?'':ev.state].filter(Boolean).map(esc).concat(set||[]).join(' · ')}</div>
    <a class="small" href="${eventPath(ev.day,ev.id)}">${icon('calendar')} In Planner</a></div>`;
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
      box.append(panel); panel.classList.add('active');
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
  const played=`<section class="rnLog"><div class="sessionInfo"><h3>Gespeeld</h3><button class="sm" data-a="played" data-id="${ev.id}">${icon('pencil')} Gespeeld bijwerken</button></div><div class="small" id="rnPlayed" data-event="${ev.id}">Laden…</div></section>`;
  const costs=ev.state==='geschrapt'?'':costsSlot(ev.id,'h3');
  box.insertAdjacentHTML('beforeend',section==='kosten'?costs+played:played+costs);
  box.querySelector('[data-a=played]')!.addEventListener('click',()=>void markPlayed({event:ev}));
  fillCosts(box);void playedSummary();
}
