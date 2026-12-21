// A section URL is a read destination. It never submits an edit or starts media.
import { $, api, app, esc, full, modal, owner, tier, toast } from './core.ts';
import { afspraakPath } from './afspraakpure.ts';
import { nightKey, parseNight } from './mediapure.ts';
import { icon } from './icons.ts';
import { discuss } from './overleg.ts';
import { showRehearsal, rehearsalPanel, rehearsalWrap } from './repetitie.ts';
import { roleSummary } from './songroles.ts';
import { markPlayed, playedAsSet, type EventLike, onPlayed } from './played.ts';
import { isoLocal } from './quorum.ts';
import { costsSlot, fillCosts } from './wbw.ts';
import { makeAppointment, sessionRow, type SessionRow } from './sessies.ts';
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
  // An evening with an appointment has one page (K47, K27): its plan, notes, Gespeeld and costs are there;
  // the night page is only "Alle opnames van de avond".
  const ev=parseNight(key)?.event;
  if(ev&&(section==='gespeeld'||section==='kosten'))return afspraakPath(ev,'erna')+'#afronden';
  if(ev&&(section==='notities'||section==='agenda'))return afspraakPath(ev,'erna');
  if(ev&&section==='plan')return afspraakPath(ev);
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
    el.innerHTML=`<span>Nog niet vastgelegd.</span> <button class="sm pri" data-a="asset">${icon('list')} Zoals de setlijst</button>`;
    el.querySelector('[data-a=asset]')!.addEventListener('click',e=>{(e.currentTarget as HTMLButtonElement).disabled=true;void playedAsSet(ev).then(ok=>{if(!ok)void playedSummary()})});
    return;
  }
  el.innerHTML=!r.ok?'Logboek niet bereikbaar.':!rows?'Nog niet vastgelegd.':!rows.length?'Geen liedjes gespeeld.':
    `<ol>${rows.map((i,k)=>`<li>${i.song?`<a href="/liedjes/${i.song}">${esc(i.title)}</a>`:esc(i.title)}${i.take?` · <a href="/opnames/${i.take}">Take</a>`:''}${i.performance?`<div class="pfObservation">${esc(performanceText(i,rows[k+1]))}</div>`:''}</li>`).join('')}</ol>`;
}
export function initSessionPage(){
  onPlayed(()=>{ if(document.querySelector('#vRec.active #rnPlayed, #vAfspraak.active #rnPlayed')) void playedSummary(); refillChecklist() });
  addEventListener('judgechange',refillChecklist);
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

// Afronden (U56 #15): what is left to do for a past session, the same at 390
// and 1440 and the same list as Vandaag's Afronden box (wrapup.ts): takes
// rated, Gespeeld, a recording in progress, open agenda points, costs.
// Photos never keep it open. Each open item links to where it is done;
// the open agenda points carry over from here when the next rehearsal is
// confirmed (J40: the same button as the summary's, which sits far below the
// agenda). On a phone (U72) the plan and Opnames parts
// fold it to one line ('Nog 3 dingen · Afronden', or 'Afgerond') so the
// takes stay on the first screen; the Afronden part keeps it open. Since K27
// step 2 it is one list, on the evening's page (K47, Erna), with Gespeeld and
// the costs below it.
const checklistSlot=(key:string,night:string,fold=true)=>`<section class="rnCheck" id="rnCheck" data-key="${esc(key)}" data-night="${esc(night)}"${fold?' data-fold':''} aria-labelledby="rnCheckH" hidden></section>`;
const phone=()=>matchMedia('(max-width:700px)').matches;
const checklistRows = new WeakMap<HTMLElement, SessionRow>();
let checkSeq=0;
async function fillChecklist(el:HTMLElement,key:string,night:string){
  const who=owner(), seq=++checkSeq;
  const found=await sessionRow(key);
  if(!el.isConnected||owner()!==who||seq!==checkSeq)return;
  if(!found||found.upcoming){el.hidden=true;el.replaceChildren();return}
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
    : agenda?.plan ? `<a class="btn sm" href="${esc(agenda.plan)}">Plan de volgende repetitie</a>` : '';
  const go=(part:string,label:string)=>`<a class="btn sm" href="${sessionHref(key,part)}">${label}</a>`;
  const n=(v:number,one:string,many:string)=>`${v} ${v===1?one:many}`;
  const act:Partial<Record<WrapTask,string>>={takes:`<button class="sm" data-judge-night="${esc(night)}">Beoordelen</button>`,
    gespeeld:go('gespeeld','Invullen'),opnames:go('opnames','Openen'),notities:action||go('notities','Bekijken'),kosten:go('kosten','Bekijken'),
    media:'<button class="sm" data-check-media>Toevoegen</button>'};
  const items = wrapItems({ ...r, open: [...open] }).map(i => ({
    ...i, act: i.done ? '' : act[i.task] ?? '',
    text: i.task === 'notities' && agenda ? `Agenda · ${n(agenda.count,'open punt','open punten')}` : i.text,
  }));
  const counted=items.filter(i=>!i.optional), done=counted.filter(i=>i.done).length, left=counted.length-done;
  const list=`<ul>${items.map(i=>`<li data-wrap="${i.task}" class="${i.optional?'opt':i.done?'done':'open'}">${icon(i.optional?'camera':i.done?'check':'right')}<span>${esc(i.text)}</span>${i.act??''}</li>`).join('')}</ul>`;
  if(el.dataset.fold!==undefined&&phone()){
    // Keep the member's own open/closed choice through live refills.
    const open=el.querySelector('details')?.open??false;
    el.innerHTML=`<details class="rnCheckFold"${open?' open':''}><summary class="rnCheckH">${icon('right')}<h3 id="rnCheckH">${left?`Nog ${n(left,'ding','dingen')} · Afronden`:'Afgerond'}</h3></summary>${list}</details>`;
  }else el.innerHTML=`<div class="rnCheckH"><h3 id="rnCheckH">Afronden</h3><span class="small">${left?`${done} van ${counted.length} klaar`:'Alles klaar'}</span></div>${list}`;
  el.classList.toggle('allDone',!left);
  el.hidden=false;
  el.querySelector<HTMLButtonElement>('[data-check-carry]')?.addEventListener('click', async e => {
    const button = e.currentTarget as HTMLButtonElement;
    button.disabled = true;
    try { await agenda?.move() } finally { button.disabled = false }
  });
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
  const back=`<a class="small sessBack" href="/agenda/geweest">${icon('back')} Geweest</a>`;
  if(!night.event){
    box.innerHTML=`<div class="sessionLinks">${back}${app.me.band_status?.state!=='readonly'?' <button class="sm" data-link-night>Afspraak van maken</button>':''}</div>`;
    box.querySelector<HTMLButtonElement>('[data-link-night]')?.addEventListener('click',()=>makeAppointment(key));
    return;
  }
  // The evening's own parts (plan, notes, Afronden) are on its page (K47, K27): an old URL goes there.
  if(section&&section!=='opnames'){
    history.replaceState(history.state,'',sessionHref(key,section));
    dispatchEvent(new PopStateEvent('popstate'));
    return;
  }
  box.innerHTML=`<div class="sessionLinks"><a class="small sessBack" href="${afspraakPath(night.event,'erna')}">${icon('back')} De avond</a>
    <h3 class="sessAll">Alle opnames van de avond</h3></div>`;
  if(match?.groups?.length){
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
  box.insertAdjacentHTML('beforeend',`<div class="sessionActions sessUpload"><a class="btn sm" href="/opnames?dag=${ev.day}&amp;event=${ev.id}" data-tip="Toevoegen in Opnames, bij deze avond">${icon('upload')} Toevoegen</a></div>`);
}

/** Afronden on the evening's page (K27 step 2: the one Afronden): what was played and the costs, inline. */
export function mountWrapUp(host:HTMLElement,ev:Appointment){
  const played=`<section class="rnLog"><div class="sessionInfo"><h3>Gespeeld</h3><button class="sm" data-a="played" data-id="${ev.id}">${icon('pencil')} Gespeeld bijwerken</button></div><div class="small" id="rnPlayed" data-event="${ev.id}">Laden…</div></section>`;
  asSet=ev;
  host.insertAdjacentHTML('beforeend',played+(ev.state==='geschrapt'?'':costsSlot(ev.id,'h3')));
  host.querySelector('[data-a=played]')!.addEventListener('click',()=>void markPlayed({event:ev}));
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
  if (!r.ok) { toast('De bron kon niet worden gecontroleerd. Open de opname opnieuw.', 6000, 'shake'); return }
  const p = r.j;
  const unavailable: Record<string, string> = {
    unpublished: 'Publiceer eerst een of meer takes voor de band.',
    busy: 'Er wordt nog aan deze opname gewerkt. Probeer het opnieuw als alle taken klaar zijn.',
    in_use: 'Deze bron is nog in gebruik. Controleer of ze is gemarkeerd als bewaard, favoriet, referentie of master, of ergens anders aan gekoppeld.',
    incomplete: 'Niet alle takes hebben een eigen bestand. De bron blijft bewaard.',
  };
  if (!p.token || p.blocked) { toast(unavailable[p.blocked ?? ''] || unavailable.incomplete, 9000, 'shake'); return }
  const kept = p.takes.map(t => [esc(t.name || 'Naamloos'), t.faved && 'favoriet', t.reference && 'referentie', t.private && 'eigen ronde'].filter(Boolean).join(' · '));
  const loss = [p.shorts && 'de ingekorte versie', p.comments && (p.comments === 1 ? '1 reactie' : `${p.comments} reacties`), 'de bewerkingen en alle ongepubliceerde stukken'].filter(Boolean).join(', ');
  const missing = p.unpublished === 1 ? ' Eén hoofdstuk heeft geen take voor de band.'
    : p.unpublished ? ` ${p.unpublished} van de ${p.chapters} hoofdstukken hebben geen take voor de band.` : '';
  const accepted = await modal({
    title: 'Sessie verwerken?', icon: 'warn', ok: 'Bron definitief wissen', cancel: 'Annuleren',
    note: `<b>${esc(p.name || 'Hele opname')}</b> · ${bytes(p.bytes)}${p.shared ? ' · gedeeld met de band' : ' · eigen ronde'}<br><br>
      <b>Blijft bewaard</b><br>${kept.join('<br>')}<br>
      De losse takes houden hun eigen audio, reacties, favorieten en referenties.<br><br>
      <b>Gaat definitief weg</b><br>De hele bronopname, ${loss}.${missing} Ook luisterkopieën en partijen van de bron verdwijnen.<br><br>
      Je kunt daarna geen knip meer aanpassen of opnieuw publiceren uit deze bron.`,
  });
  if (!accepted || !current()) return;
  const result = await api('POST', url, { token: p.token, confirm: true }, true);
  if (!result.ok) {
    toast(result.j?.error === 'take unavailable' ? 'Een take is niet leesbaar. De bron blijft bewaard.'
      : result.status === 409 ? 'De sessie is veranderd. Controleer de opnames opnieuw.'
      : 'Verwerken kon niet worden bevestigd. Open de sessie opnieuw.', 7000, 'shake');
    return;
  }
  return p.takes.find(t => !t.private)?.id;
}
