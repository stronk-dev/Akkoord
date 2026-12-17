// The band shell owns the lease and the opt-in. Podium only supplies
// position and rendering callbacks while this device is reading there.
import { $, api, app, bp, clientId, full, here, menu, nav, on, owner, toast, type CtxItem } from './core.ts';
import { onLive, onLiveOpen, liveConnected, presenceItems, presence, memberName, onPresence, watchLocation, withholdPresence } from './live.ts';
import { destination, describe, readPath, type Destination } from './sessionroute.ts';
import { liveEntries, setBusy } from './setlists.ts';
import { playSet, songBusy, closeStage, openStage, type SetEntry } from './songs.ts';
import { recordingBusy } from './recordings.ts';
import { clockAnchor } from './stagepack.ts';
import { sharedCollection } from './grepen.ts';
import { plannerBusy, plannerDay } from './planner.ts';
import { rehearsalBusy } from './repetitie.ts';
import { recorderBusy } from './recrecord.ts';

interface Session {session:number; leader:number; seq:number; followers?:number[]; target?:Destination; return?:Destination; review?:number}
interface Point {index:number; page:number; section:number}
interface Stage {id?:number; rev?:number; position:()=>Point; jump:(p:Point)=>void}
type Mode='watch'|'lead'|'follow'|'paused';
const url='/api/live/sessions', bookmark='akkoord.samen';
let sessions:Session[]=[], selected=0, mode:Mode='watch', privateLook=false, unavailable=false;
let identity='', epoch=0, generation=0, applied=0, navigating=false, joining=false;
let reading:Stage|undefined, route:(current:()=>boolean)=>Promise<void>;
let anchor:number|undefined, returning=false;
let pending=0, writing=false, again=false, stopRequested=false, refreshing=0;
let cache:{id:number;rev:number;entries:SetEntry[]}|undefined;
const name=(id:number)=>memberName(id)||presence().find(x=>x.member===id)?.name||'Bandlid';
const current=()=>sessions.find(x=>x.session===selected);
const online=()=>navigator.onLine&&liveConnected();
const active=()=>!!identity&&owner()===identity&&full();
const button=()=>$<HTMLButtonElement>('samen');

function choose(s?:Session, role:Mode='watch'){
  ++generation;
  mode=role; selected=s?.session||0; privateLook=false; unavailable=false;
  applied=0; cache=undefined; joining=returning=false; anchor=undefined;
  try {
    if(role==='follow'||role==='paused') sessionStorage.setItem(bookmark,JSON.stringify({owner:identity,session:selected}));
    else sessionStorage.removeItem(bookmark);
  }catch{ /* storage disabled */ }
  paint();
}
function local():Destination|undefined {
  const d=destination(here(),location.search);
  if(!reading){
    if(d?.view==='planner'){
      const day=plannerDay();
      if(day&&!d.id)return {...d,month:day.slice(0,7),day};
    }
    if(d?.view==='grepen'){
      const id=sharedCollection();
      return id===undefined?undefined:{view:d.view,id:id||undefined};
    }
    return d;
  }
  const {index,page,section}=reading.position();
  if(reading.id) return {view:'slot',id:reading.id,rev:reading.rev,index,page,section};
  if(d?.view==='song') return {...d,page,section};
}
function blocked(d?:Destination){
  return plannerBusy() || rehearsalBusy() || recorderBusy() || recordingBusy() || songBusy(d?.view==='song'?d.version||d.id:undefined) ||
    setBusy(d?.view==='set'?d.id:undefined) || !!document.querySelector('dialog[open],.pop.ctx, #inkBar:not([hidden])') ||
    !!document.activeElement?.matches('input:not([type=button]):not([type=range]),textarea,select,[contenteditable=true]');
}

function paint(){
  const b=button(), s=current();
  b.hidden=!active();
  // A member-specific object (for example a Scene invitation) must
  // never also go out over the unfiltered presence channel.
  const path=here();
  withholdPresence(!b.hidden && mode==='lead' && (privateLook||!local()||unavailable||
    /^\/(?:opnames|scene|overleg)\//.test(path)));
  if(b.hidden)return;
  const leader=s||sessions[0];
  const subject=leader?name(leader.leader):'';
  const detail=mode==='lead'&&(privateLook||!local()||unavailable);
  const label=!online()?'Offline':joining?'Verbinden…':
    mode==='lead'?(detail?'Privé · Jij leidt':'Jij leidt · '+describe(s?.target)):
    mode==='paused'?'Weer volgen':
    mode==='follow'?(unavailable?'Niet beschikbaar':'Volgt '+subject):
    sessions.length>1?sessions.length+' sessies':leader?subject+' leidt':'Samen';
  b.textContent=label;
  b.setAttribute('aria-label','Samen · '+label);
  b.dataset.mode=mode==='watch'&&leader?'invite':mode;
  b.dataset.private=String(!!detail);
  $('samenResume').hidden=mode!=='paused'||!online();
  if(mode==='paused'&&online()){b.textContent='▾';b.setAttribute('aria-label','Samen · Meer opties')}
}
function openControl(anchor:HTMLElement){
  const s=current(), d=local();
  const items:CtxItem[]=[];
  if(!online()) items.push({label:'Geen verbinding'});
  if(s&&mode==='lead'){
    items.push({label:'Jij leidt · '+describe(s.target)});
    if(privateLook||!d||unavailable)items.push({label:'Je kijkt privé. De band blijft hier.'});
    if(s.return)items.push({label:'Terug naar de set',hint:'Verder bij nummer '+((s.return.index??0)+1),off:!online()||returning,run:()=>void resumeSet(s)});
    if(s.review)items.push({label:'Gewijzigde set bekijken',hint:'Bekijk de nieuwe volgorde eerst privé',run:()=>{
      if(mode!=='lead'||selected!==s.session||blocked())return;
      privateLook=true;paint();
      if(reading)closeStage();
      nav('/setlijsten/'+s.review);
    }});
    items.push({label:privateLook?'Verder leiden':'Privé kijken',hint:privateLook?'Deel weer de volgende bandpagina':'Houd de gedeelde pagina vast',run:()=>{privateLook=!privateLook;paint();schedule()}},
      {label:'Stoppen',danger:true,run:()=>void send('stop')});
  }else if(s){
    items.push({label:name(s.leader)+' leidt · '+describe(s.target)});
    if(mode==='follow')items.push({label:'Pauzeren',run:pause});
    else items.push({label:'Weer volgen',run:()=>join(s),off:!online()});
    items.push({label:'Loslaten',run:leave});
  }
  if(s)items.push({label:s.followers?.length?'Volgen · '+s.followers.map(name).join(', '):'Nog geen volgers'});
  if(mode!=='lead'&&online()){
    for(const l of sessions){
      const who=name(l.leader);
      if(l!==s)items.push({label:who+' leidt'},{label:'Volgen',hint:'Ga mee met '+who,run:()=>join(l)});
      if(d)items.push({label:'Overnemen',hint:'Neem het over van '+who+' bij '+describe(d),run:()=>void send('take',l)});
    }
    if(!sessions.some(x=>x.leader===app.me?.id))items.push(d?
      {label:'Sessie starten',hint:describe(d)+' · Leden en invallers kunnen volgen',run:()=>void send('start')}:
      {label:'Start vanaf een gedeelde bandpagina'});
  }
  const people=presenceItems();
  if(people.length)items.push('-',...people);
  menu(anchor,items,'Samen','end');
}
// The leader can close the reader, show another page and resume at the
// exact saved occurrence. Recheck both the lease and revision after I/O.
async function resumeSet(s:Session){
  const d=s.return;
  if(!d||mode!=='lead'||returning||blocked()||!online())return;
  const token=++generation;
  const valid=()=>token===generation&&active()&&online()&&mode==='lead'&&
    selected===s.session&&current()?.seq===s.seq&&!blocked();
  returning=true;
  try{
    const entries=await liveEntries(d.id!,d.rev!,valid);
    if(!valid())return;
    const r=await api<Session[]>('GET',url+'?session='+selected,undefined,true);
    if(!valid())return;
    const latest=r.ok&&r.j.find(x=>x.session===selected);
    const i=d.index??0;
    if(!latest||latest.seq!==s.seq||latest.return?.rev!==d.rev||!entries?.[i]){
      toast('De set of sessie is veranderd. Controleer de set in Samen.');void refresh();return;
    }
    privateLook=false;
    if(reading)closeStage();
    playSet(entries,i,anchor,{id:d.id!,rev:d.rev!});
    reading?.jump({index:i,page:d.page??0,section:d.section??-1});
    schedule();
  }finally{if(generation===token)returning=false}
}
function release(l:Session,action:'leave'|'stop',keepalive=false){
  if(!active())return;
  const body={action,session:l.session,base:l.seq};
  if(!keepalive){void api('POST',url,body,true);return}
  void fetch(bp(url),{method:'POST',keepalive:true,headers:{'X-Akkoord':'1','X-Akkoord-Client':clientId,'X-Akkoord-Owner':identity,'Content-Type':'application/json'},body:JSON.stringify(body)}).catch(()=>{});
}
function pause(){
  if(mode!=='follow')return;
  const s=current();
  if(s)release(s,'leave');
  choose(s,'paused');
}
function leave(){
  const s=current();
  if(s&&mode==='follow')release(s,'leave');
  choose();
}
function join(l:Session){
  if(!active()||!online()||mode==='lead'||!sessions.some(x=>x.session===l.session))return;
  if(blocked()){toast('Rond eerst je bewerking of opname af.');return}
  leave();choose(l,'follow');joining=true;paint();
  void refresh(true);
}
function schedule(){
  if(mode!=='lead'||pending)return;
  pending=window.setTimeout(()=>{pending=0;if(mode==='lead')void send('beat')},100);
}
async function send(action:'start'|'beat'|'take'|'stop',previous=current()){
  if(!active())return;
  if(writing){if(action==='stop')stopRequested=true;else if(action==='beat')again=true;return}
  const target=privateLook||action==='stop'?undefined:local();
  if((action==='start'||action==='take')&&!target)return;
  const ticket=epoch;
  writing=true;
  const body={action,session:previous?.session,base:previous?.seq,target};
  const r=await api<Session[]>('POST',url,body,true);
  if(ticket!==epoch)return;
  writing=false;
  if(r.ok){
    ++refreshing;
    const old=current();
    sessions=r.j;
    if(action==='start'||action==='take'){
      if(old&&mode==='follow')release(old,'leave');
      choose(sessions.find(x=>x.leader===app.me?.id),'lead');
      if(JSON.stringify(target)!==JSON.stringify(local()))again=true;
    }else if(action==='stop')choose();
    unavailable=false;
  }else if(r.status===404){
    // A personal sheet, private recording or stale set cannot replace the
    // last shared target. Keep the existing lease alive without that id.
    unavailable=true;
    if(action==='beat'&&previous&&target){
      void api('POST',url,{...body,target:undefined},true);
      if(target.view==='slot')toast('Setlijst gewijzigd. Open de setlijst opnieuw.');
    }else toast('Deze pagina kan niet gedeeld worden.');
  }else if(r.status===409){
    if(mode==='lead')choose();
    toast('De sessie is veranderd. Kijk wie er leidt.');void refresh();
  }else if(action==='stop') {choose();toast('Geen verbinding. De sessie verloopt vanzelf.')}
  paint();
  if(stopRequested&&mode==='lead'){stopRequested=false;void send('stop')}
  else if(again&&mode==='lead'){again=false;schedule()}
  else {stopRequested=false;again=false}
}

// A stale load cannot jump after another cue, local navigation or a change
// of account. Recheck the authorized position after prefetching a set.
async function apply(s:Session){
  const d=s.target;
  const token=++generation;
  const valid=()=>token===generation&&active()&&online()&&mode==='follow'&&current()?.session===s.session&&current()?.seq===s.seq;
  if(!d){unavailable=true;applied=0;joining=false;paint();return}
  if(blocked(d)){pause();return}
  joining=true;
  try{
    let dest=d;
    const point={index:d.index??0,page:d.page??0,section:d.section??-1};
    if(d.view==='slot'){
      if(reading?.id===d.id&&reading.rev===d.rev){reading.jump(point);applied=s.seq;unavailable=false;return}
      if(cache?.id!==d.id||cache?.rev!==d.rev){
        const entries=await liveEntries(d.id!,d.rev!,valid);
        if(!valid())return;
        if(!entries?.length){unavailable=true;return}
        const fresh=await api<Session[]>('GET',url+'?session='+selected,undefined,true);
        if(!valid())return;
        const latest=fresh.ok&&fresh.j.find(x=>x.session===selected);
        if(!latest||!latest.target||latest.seq!==s.seq){void refresh();return}
        cache={id:d.id!,rev:d.rev!,entries};
      }
      const entry=cache.entries[point.index];
      if(!entry){unavailable=true;return}
      if(reading){
        if(blocked()){pause();return}
        navigating=true;
        try{closeStage();playSet(cache.entries,point.index,undefined,{id:d.id!,rev:d.rev!});reading?.jump(point)}
        finally{navigating=false}
        applied=s.seq;unavailable=false;return;
      }
      dest=entry.kind==='break'?{view:'set',id:d.id}:{view:'song',id:entry.id,version:entry.version};
    }
    const path=readPath(dest);
    if(!path||!valid())return;
    if(blocked(dest)){pause();return}
    const same=here()+location.search+location.hash===path;
    const stayOnStage=!!reading&&dest.view==='song';
    navigating=true;
    try{
      if(reading&&(!same||reading.id))closeStage();
      if(!same)history.replaceState(null,'',path);
    }finally{navigating=false}
    if(!same||(!applied&&!reading))await route(valid);
    if(!valid())return;
    if(stayOnStage&&!reading&&!blocked()){
      navigating=true;
      try{openStage()}finally{navigating=false}
    }
    if(reading&&dest.view==='song')reading.jump({...point,index:0});
    applied=s.seq;unavailable=false;
  }finally{if(token===generation){joining=false;paint()}}
}
async function refresh(renew=false){
  if(!active()||!online()||document.hidden){paint();return}
  const ticket=++refreshing, id=selected;
  const watching=renew&&mode==='follow'&&!!id;
  const r=watching?await api<Session[]>('POST',url,{action:'follow',session:id},true):
    await api<Session[]>('GET',url+(id?'?session='+id:''),undefined,true);
  if(ticket!==refreshing||id!==selected||!active()||!online())return;
  if(!r.ok){
    if(r.status===409){choose();void refresh()}
    else if(r.status===401||r.status===403){sessions=[];choose()}
    else if(joining)pause();
    return;
  }
  const old=current(), candidate=r.j.find(x=>x.session===selected);
  if(candidate&&old&&candidate.seq<old.seq)return;
  sessions=r.j;
  if(selected&&!candidate)choose();
  paint();
  if(mode==='follow'&&candidate&&(candidate.seq!==applied||!candidate.target))await apply(candidate);
}

export function stageView(stage?:Stage){
  if(!stage&&reading?.id&&mode==='lead')anchor=clockAnchor();
  reading=stage;
  if(navigating)return;
  if(mode==='follow'){
    if(stage?.id&&(current()?.target?.view!=='slot'||current()?.target?.id!==stage.id))pause();
    else {applied=0;void refresh()}
  }
  schedule();
}
export function stageMoved(manual=true){
  if(manual)pause();
  schedule();
}
export function stageReflow(){
  if(navigating)return;
  const d=current()?.target;
  if(mode==='follow'&&reading&&d&&applied)reading.jump({index:reading.id?d.index||0:0,page:d.page||0,section:d.section??-1});
  else schedule();
}
function moved(){
  if(navigating)return;
  if(returning){++generation;returning=false}
  pause();schedule();paint();
}
function reset(){
  const key=app.me&&full()?owner():'';
  if(key===identity){paint();return}
  ++epoch;++refreshing;++generation;
  identity=key;sessions=[];selected=0;mode='watch';cache=undefined;
  anchor=undefined;writing=again=stopRequested=privateLook=joining=returning=unavailable=false;
  if(!key){choose();return}
  try{
    const c=JSON.parse(sessionStorage.getItem(bookmark)||'null');
    if(c?.owner===key){selected=c.session;mode='paused'}
  }catch{ /* storage disabled */ }
  paint();void refresh();
}
export function initSamen(render:(current:()=>boolean)=>Promise<void>){
  route=render;
  const b=button(), group=$('samenGroup');
  b.onclick=()=>openControl(b);
  $('samenResume').onclick=()=>{const s=current();if(s)join(s)};
  const place=()=>{
    if($('stage').hidden)$('here').before(group);else $('stageNav').prepend(group);
    paint();
  };
  new MutationObserver(place).observe($('stage'),{attributes:true,attributeFilter:['hidden']});
  on('me',reset);
  onLive(e=>{
    if(e.type==='session'||(selected&&e.type==='changed'&&['members','setlists','recordings','songs','planner'].includes(e.topic||'')))void refresh();
  });
  onLiveOpen(()=>{paint();void refresh(true);if(mode==='lead')schedule()});
  onPresence(paint);
  on('destination',()=>{if(!joining)moved()});
  watchLocation(push=>{if(push||!joining)moved()});
  for(const event of ['pointerdown','keydown','input'])addEventListener(event,e=>{
    if(returning){++generation;returning=false}
    if(mode!=='follow')return;
    if(joining||event==='input'||(e.target as Element)?.closest?.('textarea,[contenteditable=true]'))pause();
  },true);
  addEventListener('offline',()=>{if(mode==='follow')pause();paint()});
  addEventListener('pagehide',()=>{
    const s=current();
    if(s&&(mode==='lead'||mode==='follow'))release(s,mode==='lead'?'stop':'leave',true);
    if(mode==='lead')choose();else if(mode==='follow')choose(s,'paused');
  });
  setInterval(()=>{
    if(!active()||document.hidden)return;
    if(mode==='lead')schedule();else if(sessions.length||selected)void refresh(true);
    paint();
  },20000);
  reset();
}
