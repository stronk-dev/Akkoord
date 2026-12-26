import { keepThrough } from './keepview.ts';
import { t as uiText } from './i18n.ts';
// The band shell owns the lease and the opt-in. Podium only supplies
// position and rendering callbacks while this device is reading there.
import { $, api, app, modal, esc, bp, clientId, full, here, menu, nav, on, owner, toast, actToast, stageToast, type CtxItem } from './core.ts';
import { onLive, onLiveOpen, relay, liveConnected, presenceItems, presence, memberName, onPresence, watchLocation, withholdPresence } from './live.ts';
import { withPanes, followLayout, followPositions, resetPanes, watchPanes } from './sessionpanes.ts';
import { destination, describe, readPath, type Destination } from './sessionroute.ts';
import { liveEntries, liveSong, setBusy, setPoint, showSetPoint } from './setlists.ts';
import { playSet, songBusy, closeStage, presentSong, stageChoice, stageToSong, stageHasSong, offerShare, followGig, sheetPoint, sheetSelection, positionSheet, podiumScreen, lookAtInk, visibleUnits, screensChanged, stageRoleChanged, overlapOn, toggleOverlap, chunkMisfit, regroupChunks, type SetEntry } from './songs.ts';
import { recordingBusy,recordingPoint,showRecordingPoint,clearRecordingPoint } from './recordings.ts';
import { clockAnchor, stageLocked } from './stagepack.ts';
import { sharedCollection } from './grepen.ts';
import { plannerBusy, plannerDay } from './planner.ts';
import { rehearsalBusy } from './repetitie.ts';
import { pickRequest, type RequestSong } from './tussendoor.ts';
import { playbackOwner } from './playback.ts';
import { localSources, sessionPlayback, soundToPause } from './follow.ts';
import { recorderBusy } from './recrecord.ts';
import { objectSession } from './objectpage.ts';
import { t, locale } from './i18n.ts';
import { inkSession, inkDrawing, showsInkSong } from './ink.ts';
import { samenPadItem } from './kladblok.ts';

/** A joined screen as the server keeps it for the leader (song/chunks.ts Screen). */
export interface SessionScreen {member:number; w:number; h:number; k:number; m:number; cw:number; d:number; seq?:number; visible?:string}
interface Session {session:number; leader:number; seq:number; followers?:number[]; screens?:SessionScreen[]; target?:Destination; return?:Destination; review?:number; resumed?:number}
interface Point {index:number; page:number; section:number;scroll?:number;chunk?:number;chunks?:string;skip?:string}
interface Stage {id?:number; rev?:number; next:()=>string|undefined; song?:{id:number;version?:number}; position:()=>Point; jump:(p:Point)=>void}
type Mode='watch'|'lead'|'follow'|'paused';
const url='/api/live/sessions', bookmark='akkoord.samen';
let sessions:Session[]=[], selected=0, mode:Mode='watch', privateLook=false, unavailable=false;
let identity='', epoch=0, generation=0, applied=0, applying=0, navigating=false, joining=false;
// Follow the presenter's reader until this device explicitly picks one.
let presentation:'auto'|'podium'|'sheet'='auto';
let reading:Stage|undefined, route:(current:()=>boolean)=>Promise<void>;
let anchor:number|undefined, returning=false;
let ready:RequestSong|undefined;
let nextSlot:string|undefined;
let pending=0, writing=false, again=false, stopRequested=false, refreshing=0;
let cache:{id:number;rev:number;entries:SetEntry[]}|undefined;
// After a server restart (M33): the leader's next beat carries the session
// over; a follower waits for it, then follows again. `told` is the carry-over
// this device already announced (-1: announced while waiting for the leader).
let told=0, leaderOf=0, waitUntil=0, waitT=0;
const WAIT=120000;
const name=(id:number)=>memberName(id)||presence().find(x=>x.member===id)?.name||uiText('uiBand.bandlid');
const current=()=>sessions.find(x=>x.session===selected);
const online=()=>navigator.onLine&&liveConnected();
const active=()=>!!identity&&owner()===identity&&full();
const button=()=>$<HTMLButtonElement>('samen');

function choose(s?:Session, role:Mode='watch'){
  ++generation;
  if(role==='watch'||role==='lead'||selected!==s?.session)followGig();
  if(role==='watch'||role==='lead')presentation='auto';
  if(selected!==s?.session || role!=='lead'){
    ready=undefined;nextSlot=undefined;
    document.querySelector<HTMLDialogElement>('#tussendoor')?.close();
  }
  if(mode==='follow' && role!=='follow'){clearRecordingPoint();showSetPoint();resetPanes(role==='paused')}
  const was=mode;
  mode=role;sessionPlayback(role); selected=s?.session||0; privateLook=false; unavailable=false;
  told=s?.resumed??0; leaderOf=s?.leader??0; waitUntil=0; clearTimeout(waitT); waitT=0;
  applied=applying=0; cache=undefined; joining=returning=false; anchor=undefined;
  try {
    if(role==='follow'||role==='paused') sessionStorage.setItem(bookmark,JSON.stringify({owner:identity,session:selected}));
    else sessionStorage.removeItem(bookmark);
  }catch{ /* storage disabled */ }
  paint();
  if(was!==role)stageRoleChanged();
}
function local(){return withPanes(localView())}
function localView():Destination|undefined {
  const d=destination(here(),location.search);
  if(!reading){
    if(d?.view==='song'||d?.view==='liedjes'){
      const song=sheetSelection();
      if(songBusy())return;
      if(song && (!d.id||song.id===d.id))return {view:'song',...song,...sheetPoint()};
    }
    if(d?.view==='set')return {...d,...setPoint(d.id)};
    if(d?.view==='recording')return {...d,offset:recordingPoint(d.id)??d.offset};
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
  const {index,page,section,scroll,chunk,chunks,skip}=reading.position();
  // Chunks (song/chunks.ts): the shared breaks and the current chunk travel with the cue.
  const c=chunks?{chunk:chunk||undefined,chunks}:{};
  if(reading.id) return {view:'slot',id:reading.id,rev:reading.rev,index,page,section,scroll,...c,...(skip?{skip}:{})};
  if(reading.song)return {view:'song',...reading.song,podium:true,page,section,scroll,...c};
}
function blocked(d?:Destination){
  return plannerBusy() || rehearsalBusy() || recorderBusy() || recordingBusy() || songBusy(d?.view==='song'?d.version||d.id:undefined) ||
    setBusy(d?.view==='set'?d.id:undefined) || !!document.querySelector('dialog[open],.pop.ctx, #inkBar:not([hidden]), #vRec.active .wbwform, #insp:not([hidden]) #pfForm') ||
    !!document.activeElement?.matches('input:not([type=button]):not([type=range]),textarea,select,[contenteditable=true]');
}

function paint(){
  const b=button(), s=current();
  b.hidden=!active();
  if(b.hidden)paintShare();
  const group=$('samenGroup');
  if(!$('stage').hidden){
    const row=mode==='watch'&&!sessions.length?$('stageExtras'):$('stageStatus');
    if(group.parentElement!==row){
      if(row.id==='stageExtras')row.append(group);else row.prepend(group);
    }
  }else if(group.parentElement!==$('here').parentElement)$('here').before(group);
  // A member-specific object (for example a Scene invitation) must
  // never also go out over the unfiltered presence channel.
  const path=here();
  withholdPresence(!b.hidden && mode==='lead' && (privateLook||!local()||unavailable||
    /^\/(?:opnames|scene|overleg)\//.test(path)));
  if(b.hidden){objectSession();return}
  const leader=s||sessions[0];
  const subject=leader?name(leader.leader):'';
  const detail=mode==='lead'&&(privateLook||!local()||unavailable);
  const label=!online()?uiText('shell.offline'):joining?uiText('object.joining'):startHere()?uiText('object.leadTogether'):
    mode==='lead'?(detail?uiText('object.private'):`${uiText('uiBand.jijLeidt')} `+describe(s?.target)):
    mode==='paused'?uiText('object.resume'):
    mode==='follow'?(unavailable?uiText('object.missing'):uiText('object.following',{name:subject})):
    sessions.length>1?uiText('object.leaders',{n:sessions.length}):leader?uiText('object.leads',{name:subject}):uiText('setlist.together');
  const resume=mode==='paused'&&online();
  if(mode==='watch'||!online())objectSession();
  else objectSession({
    label:resume?t('object.resume'):joining?t('object.joining'):
      mode==='lead'?t(detail?'object.private':'object.leading'):
      unavailable?t('object.missing'):t('object.following',{name:subject}),
    resume,
    run:resume?()=>$('samenResume').click():openControl,
  });
  b.textContent=label;
  b.setAttribute('aria-label',uiText('setlist.together')+' · '+label);
  b.dataset.mode=mode==='watch'&&leader?'invite':startHere()?'start':mode;
  if(startHere())b.dataset.tip=uiText('uiBand.deBandVolgtJouwBlad');else delete b.dataset.tip;
  b.dataset.private=String(!!detail);
  $('samenResume').hidden=!resume;
  paintShare();
  if(mode==='paused'&&online()){b.textContent='▾';b.setAttribute('aria-label',uiText('uiBand.samenMeerOpties'))}
}
/** On Podium, with nobody leading: the first tap on Samen starts leading this page (P54b), no menu in between. */
function startHere(){return !!reading&&mode==='watch'&&!sessions.length&&online()&&!joining&&!!local()}
function openControl(anchor:HTMLElement){
  if(startHere()){
    void send('start').then(()=>{if(mode==='lead')toast(uiText('uiBand.jeLeidtWieSamenVolgt'),4000,'nod')});
    return;
  }
  const s=current(), d=local();
  const items:CtxItem[]=[];
  // The evening's kladblok first, for who leads and who follows: following goes on while typing.
  const pad=samenPadItem();
  if(pad)items.push(pad,'-');
  if(!online()) items.push({label:uiText('uiBand.geenVerbinding')});
  if(s&&mode==='lead'){
    items.push({label:`${uiText('uiBand.jijLeidt')} `+describe(s.target)});
    if(privateLook||!d||unavailable)items.push({label:uiText('uiBand.jeKijktPriveDeBand')});
    const prepared=ready;
    if(prepared)items.push({label:uiText('uiBand.nuSpelen'),hint:prepared.title,icon:'play',off:!online(),run:()=>void callSong(s.session,prepared.id)});
    items.push({label: uiText('uiShell.tussendoor'),hint:ready?uiText('uiBand.anderLiedjeKiezen'):uiText('uiBand.liedjeKiezenOfImporteren'),icon:'search',off:!online(),run:()=>requests(s.session)});
    if(s.return&&nextSlot)items.push({label:`${uiText('uiBand.verderMet')} `+((s.return.index??0)+2),hint:nextSlot,off:!online()||returning,run:()=>void resumeSet(s,true)});
    if(s.return)items.push({label:uiText('uiBand.terugNaarDeSet'),hint:`${uiText('uiBand.verderBijNummer')} `+((s.return.index??0)+1),off:!online()||returning,run:()=>void resumeSet(s)});
    if(s.review)items.push({label:uiText('uiBand.gewijzigdeSetBekijken'),hint:uiText('uiBand.bekijkDeNieuweVolgordeEerst'),run:()=>{
      if(mode!=='lead'||selected!==s.session||blocked())return;
      privateLook=true;paint();
      if(reading)closeStage();
      nav('/setlijsten/'+s.review);
    }});
    if(reading)items.push({label:overlapOn()?uiText('uiBand.overlapregelUit'):uiText('uiBand.overlapregelAan'),hint:uiText('uiBand.deLaatsteRegelVanEen'),icon:'repeat',run:toggleOverlap});
    const misfit=reading?chunkMisfit():undefined;
    if(misfit)items.push({label:uiText('uiBand.stukkenOpnieuwIndelen'),hint:misfit,run:regroupChunks});
    items.push({label:privateLook?uiText('uiBand.verderLeiden'):uiText('uiBand.priveKijken'),hint:privateLook?uiText('uiBand.deelWeerDeVolgendeBandpagina'):uiText('uiBand.houdDeGedeeldePaginaVast'),run:()=>{privateLook=!privateLook;paint();screensChanged();schedule()}},
      {label:uiText('learn.stop'),danger:true,run:()=>void send('stop')});
  }else if(s){
    items.push({label:name(s.leader)+' leidt · '+describe(s.target)});
    if(mode==='follow'){
      items.push({label:uiText('learn.pause'),run:pause});
      if(presentation!=='auto')items.push({label:uiText('uiBand.weergaveWeerVolgen'),run:()=>{
        presentation='auto';applied=0;void refresh();
      }});
    }
    else items.push({label:uiText('object.resume'),run:()=>join(s),off:!online()});
    items.push({label: uiText('copy.release'),run:leave});
  }
  if(s&&mode!=='paused'&&(reading?.song||(reading?.id && !$('stage').querySelector('.ak-pause'))||d?.view==='song')){
    items.push({label:uiText('uiBand.meespelenHier'),hint:uiText('uiBand.geluidsbronKiezenOpDitApparaat'),icon:'listen',run:localSources});
  }
  const choice=shareable();
  if(choice)items.push({label:uiText('uiBand.deelDitNummer'),hint:uiText('uiBand.deelDitNummerHint'),icon:'share',off:!online(),run:()=>void shareSong(choice)});
  if(s)items.push({label:s.followers?.length?`${uiText('uiBand.volgen')} `+s.followers.map(name).join(', '):uiText('uiBand.nogGeenVolgers')});
  if(mode!=='lead'&&online()){
    for(const l of sessions){
      const who=name(l.leader);
      if(l!==s)items.push({label:uiText('object.leads',{name:who})},{label:uiText('roomPlay.silent'),hint: uiText('copy.follow') + ' '+who,run:()=>join(l)});
      if(d)items.push({label:uiText('songKey.use'),hint:uiText('bandSession.takeOverHint',{name:who,what:describe(d)}),run:()=>void takeOver(l,d)});
    }
    if(!sessions.some(x=>x.leader===app.me?.id))items.push(d?
      {label:uiText('uiBand.samenStarten'),hint:describe(d)+` ${uiText('uiBand.ledenEnInvallersKunnenVolgen')}`,run:()=>void send('start')}:
      {label:uiText('uiBand.startVanafEenGedeeldeBandpagina')});
  }
  const people=presenceItems();
  if(people.length)items.push('-',...people);
  menu(anchor,items,uiText('setlist.together'),'end');
}
// ---------- Deel dit nummer (docs/UX.md, "Samen"; P0-64) ----------
// One light action: the band's song on screen opens on every other device of
// the band with Akkoord open, and nobody follows afterwards. Leading or
// following a session already shares the song; there it is not offered.
interface Choice {id:number; version?:number; title?:string}
function shareable():Choice|undefined{
  if(!active()||mode==='lead'||mode==='follow')return;
  const podium=stageChoice();
  if(podium)return podium;
  if(!$('stage').hidden)return;
  const d=destination(here(),location.search), sheet=sheetSelection();
  if((d?.view==='song'||d?.view==='liedjes')&&sheet&&!songBusy())return sheet;
}
function paintShare(){
  const b=document.getElementById('stageShare') as HTMLButtonElement|null;
  if(!b)return;
  b.hidden=!active()||mode==='lead'||mode==='follow'||$('stage').hidden;
  b.disabled=!online();
}
// On Podium a notice goes to its status row at once (an ordinary toast waits until Podium closes).
const say=(msg:string,ms:number,mood?:'nod'|'shake')=>$('stage').hidden?toast(msg,ms,mood):stageToast(msg,ms,mood);
const offer=(msg:string,acts:{label:string;icon?:string;run:()=>unknown}[],ms:number)=>actToast(msg,acts,ms,undefined,!$('stage').hidden);
let sharing=false;
async function shareSong(c:Choice){
  if(sharing)return;
  if(!online()){say(uiText('uiBand.geenVerbinding'),3000);return}
  sharing=true;
  try{
    const r=await api<{members:string[];devices:number;title:string}>('POST','/api/live',{data:{kind:'song-share',song:c.id,version:c.version||undefined}},true);
    if(!r.ok){say(uiText('uiBand.delenLuktNiet'),5000,'shake');return}
    const title=r.j.title||c.title||'';
    const who=[...r.j.members,...(r.j.devices?[uiText('uiBand.jeAndereScherm')]:[])];
    if(!who.length){say(t('uiBand.niemandOnline',{title}),6000);return}
    say(t('uiBand.staatOpenBij',{title,names:new Intl.ListFormat(locale(),{type:'conjunction'}).format(who)}),5000,'nod');
  }finally{sharing=false}
}
// Received: open the song unless this device is busy with something of its
// own (editing, recording, a dialog, its own player) or in a session or set
// that would lose its place; then one tap opens it. Nothing follows after.
function received(by:string,c:Choice&{song?:number}){
  const id=Number(c?.song), version=Number(c?.version)||undefined, title=String(c?.title||'');
  if(!(id>0))return;
  const same=(x?:Choice)=>!!x&&x.id===id&&(x.version||undefined)===version;
  const podium=stageChoice();
  if(same(podium)||(!podium&&$('stage').hidden&&same(sheetSelection()))){say(t('uiBand.deeltNummer',{name:by,title}),4000);return}
  const open=async()=>{
    if(!$('stage').hidden){
      if(stageToSong(id,version))return;
      const entry=await liveSong(id,version);
      if(entry)presentSong(entry,true);else say(uiText('uiBand.delenLuktNiet'),4000);
      return;
    }
    nav(readPath({view:'song',id,version})!);
  };
  const busy=mode==='lead'||mode==='follow'||blocked()||!!playbackOwner()||(!!podium&&stageLocked())||(!!podium?.set&&!stageHasSong(id,version));
  if(busy){offer(t('uiBand.deeltNummer',{name:by,title}),[{label:uiText('set.open'),icon:'right',run:open}],12000);return}
  const from=here()+location.search;
  void open().then(()=>{
    const back=$('stage').hidden&&here()+location.search!==from;
    if(back)offer(t('uiBand.deeltNummer',{name:by,title}),[{label:uiText('context.back'),icon:'left',run:()=>history.back()}],8000);
    else say(t('uiBand.deeltNummer',{name:by,title}),5000);
  });
}
function controls(id:number){
  return active()&&online()&&mode==='lead'&&selected===id&&current()?.leader===app.me?.id;
}
function requests(id:number){
  if(!controls(id))return;
  void pickRequest({
    valid:()=>controls(id),
    prepare:song=>{ready=song;toast(song.title+` ${uiText('uiBand.staatKlaarKiesNuSpelen')}`)},
    call:song=>callSong(id,song),
  },ready);
}

// Prepare the local document first. Only the controlling tab can commit
// the call against the observed session sequence. A failed or delayed save
// may add a song to the library, never call it under a successor's lease.
async function callSong(id:number,song:number):Promise<boolean>{
  const s=current();
  if(!s||!controls(id)||returning||blocked()){toast(uiText('uiBand.rondJeBewerkingAfEn'));return false}
  const token=++generation;
  const valid=()=>token===generation&&controls(id)&&current()?.seq===s.seq&&!blocked();
  returning=true;
  try{
    const entry=await liveSong(song);
    if(!valid()||!entry||writing){toast(uiText('uiBand.hetLiedjeOfWieLeidt'));return false}
    const requestEpoch=epoch;
    const target:Destination={view:'song',id:song,podium:true};
    writing=true;
    const r=await api<Session[]>('POST',url,{action:'beat',base:s.seq,session:id,target},true);
    if(epoch!==requestEpoch)return false;
    writing=false;
    if(!controls(id))return false;
    const now=r.ok&&r.j.find(x=>x.session===id);
    if(!now||now.target?.id!==song||!now.target.podium){
      toast(uiText('uiBand.hetLiedjeOfSamenGestopt'));void refresh();return false;
    }
    ++refreshing;sessions=r.j;
    if(token!==generation||blocked()){schedule();return false}
    if(reading?.id){anchor=clockAnchor();nextSlot=reading.next()}
    privateLook=false;ready=undefined;unavailable=false;
    presentSong(entry,false);
    paint();return true;
  }finally{
    if(token===generation)returning=false;
    if(controls(id)&&stopRequested&&!writing){stopRequested=false;void send('stop')}
  }
}

// The leader can close the reader, show another page and resume at the
// exact saved occurrence. Recheck both the lease and revision after I/O.
async function resumeSet(s:Session,next=false){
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
    const i=(d.index??0)+(next?1:0);
    if(!latest||latest.seq!==s.seq||latest.return?.rev!==d.rev||!entries?.[i]){
      toast(uiText('uiBand.deSetOfWieLeidt'));void refresh();return;
    }
    privateLook=false;
    playSet(entries,i,anchor,{id:d.id!,rev:d.rev!});
    if(!next)reading?.jump({index:i,page:d.page??0,section:d.section??0,scroll:d.scroll});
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
async function takeOver(l:Session, target:Destination){
  if(playbackOwner()==='click'){toast(uiText('uiBand.rondEerstJeBewerkingOf'));return}
  const before=generation, playing=soundToPause();
  const ok=await modal({title:uiText('roomPlay.takeOver',{name:name(l.leader)}),
    note:esc(describe(target))+'<br>'+esc(uiText('roomPlay.checkSpeaker'))+
      (playing?'<br>'+esc(uiText('roomPlay.pauseHere')):''),
    ok:playing?uiText('roomPlay.pauseLead'):uiText('songKey.use')});
  if(!ok||before!==generation||!active()||!online())return;
  const valid=()=>before===generation&&active()&&online()&&
    sessions.some(x=>x.session===l.session&&x.seq===l.seq)&&
    JSON.stringify(local())===JSON.stringify(target);
  if(!valid()){toast(uiText('uiBand.samenIsVeranderdKijk'));return}
  if(playing&&!await playing()){toast(uiText('roomPlay.check'));return}
  if(!valid()||soundToPause()){toast(uiText('uiBand.samenIsVeranderdKijk'));return}
  await send('take',l);
}

async function join(l:Session){
  const before=generation;
  const valid=()=>before===generation&&active()&&online()&&mode!=='lead'&&sessions.some(x=>x.session===l.session);
  if(!valid())return;
  if(blocked()||playbackOwner()==='click'){toast(uiText('uiBand.rondEerstJeBewerkingOf'));return}
  const playing=soundToPause();
  if(playing){
    const ok=await modal({title:uiText('roomPlay.join',{name:name(l.leader)}),
      note:esc(uiText('roomPlay.pauseHere')),ok:uiText('roomPlay.pauseFollow')});
    if(!ok||!valid())return;
    if(!await playing()){toast(uiText('roomPlay.check'));return}
    if(!valid()||blocked()||soundToPause())return;
  }
  const previous=selected===l.session?presentation:'auto';
  leave();choose(l,'follow');presentation=previous;joining=true;paint();
  void refresh(true);
}
// The session came back after a restart: one line on every device that was in it.
function carried(){
  const s=current();
  if(!s||mode==='watch')return;
  if(waitUntil){waitUntil=0;clearTimeout(waitT);waitT=0}
  // Said once the live stream is back too, so the line never sits beside "Offline".
  if(s.resumed&&s.resumed!==told&&online()){
    if(told!==-1)say(uiText('bandSession.restarted'),6000,'nod');
    told=s.resumed;
  }
}
// A follower's session is not back yet: say why once, keep following and look
// again until the leader's device carries it over, or give up after two minutes.
function waitForLeader(){
  if(!waitUntil){
    waitUntil=Date.now()+WAIT;
    if(told!==-1)say(uiText('bandSession.restarted'),6000);
    told=-1;
  }else if(Date.now()>waitUntil){
    const who=leaderOf;
    choose();
    say(t('bandSession.restartGone',{name:name(who)}),8000);
    return;
  }
  clearTimeout(waitT);
  waitT=window.setTimeout(()=>{waitT=0;if(waitUntil)void refresh()},3000);
  paint();
}
function schedule(){
  if(mode!=='lead'||pending)return;
  pending=window.setTimeout(()=>{pending=0;if(mode==='lead')void send('beat')},100);
}
async function send(action:'start'|'beat'|'take'|'stop',previous=current()){
  if(!active())return;
  if(action==='beat'&&returning)return;
  if(writing){if(action==='stop')stopRequested=true;else if(action==='beat')again=true;return}
  const target=privateLook||action==='stop'?undefined:local();
  if((action==='start'||action==='take')&&!target)return;
  const ticket=epoch;
  writing=true;
  // A beat also carries this leader's return point into the set: after a
  // restart the server knows only what the leader's device still holds.
  const body={action,session:previous?.session,base:previous?.seq,target,...(action==='beat'&&previous?.return?{return:previous.return}:{})};
  const r=await api<Session[]>('POST',url,body,true);
  if(ticket!==epoch)return;
  writing=false;
  if(r.ok){
    ++refreshing;
    const old=current();
    sessions=r.j;
    if(mode==='lead')screensChanged();
    if(action==='start'||action==='take'){
      if(old&&mode==='follow')release(old,'leave');
      choose(sessions.find(x=>x.leader===app.me?.id),'lead');
      if(JSON.stringify(target)!==JSON.stringify(local()))again=true;
    }else if(action==='stop')choose();
    else carried();
    unavailable=false;
  }else if(r.status===404){
    // A personal sheet, private recording or stale set cannot replace the
    // last shared target. Keep the existing lease alive without that id.
    unavailable=true;
    if(action==='beat'&&previous&&target){
      void api('POST',url,{...body,target:undefined},true);
      if(target.view==='slot')toast(uiText('uiBand.setlijstGewijzigdOpenDeSetlijst'));
    }else toast(uiText('uiBand.dezePaginaKanNietGedeeld'));
  }else if(r.status===409){
    if(mode==='lead')choose();
    toast(uiText('uiBand.samenIsVeranderdKijk'));void refresh();
  }else if(action==='stop') {choose();toast(uiText('uiBand.geenVerbindingSamenStopt'))}
  paint();
  if(stopRequested&&mode==='lead'){stopRequested=false;void send('stop')}
  else if(again&&mode==='lead'){again=false;schedule()}
  else {stopRequested=false;again=false}
}

// A stale load cannot jump after another cue, local navigation or a change
// of account. Recheck the authorized position after prefetching a set.
async function apply(s:Session){
  // Presence updates can repeat a cue while the first sheet is still
  // opening. Keep that load alive. A different sequence supersedes it.
  if(joining && applying===s.seq && s.target)return;
  applying=s.seq;
  const d=s.target;
  const token=++generation;
  const valid=()=>token===generation&&active()&&online()&&mode==='follow'&&current()?.session===s.session&&current()?.seq===s.seq;
  if(!d){resetPanes();followGig();showSetPoint();clearRecordingPoint();unavailable=true;applied=0;joining=false;paint();return}
  if(blocked(d)){pause();return}
  if(d.view!=='recording')clearRecordingPoint();
  joining=true;
  try{
    let dest=d;
    const point={index:d.index??0,page:d.page??0,section:d.section??0,scroll:d.scroll,chunk:d.chunk??0,chunks:d.chunks,skip:d.skip};
    const podium=presentation==='auto'?d.view==='slot'||!!d.podium:presentation==='podium';
    if(podium && (d.view==='song'||d.view==='slot'))resetPanes();
    if(d.view==='song'&&podium){
      if(reading?.song?.id!==d.id||reading?.song?.version!==d.version){
        const entry=await liveSong(d.id!,d.version);
        if(!valid())return;
        if(!entry){unavailable=true;return}
        if(blocked(d)){pause();return}
        navigating=true;
        try{presentSong(entry,true)}finally{navigating=false}
      }
      reading?.jump(point);applied=s.seq;unavailable=false;return;
    }
    if(d.view==='slot'){
      if(podium&&reading?.id===d.id&&reading.rev===d.rev){reading.jump(point);applied=s.seq;unavailable=false;return}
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
      if(podium){
        if(blocked()){pause();return}
        navigating=true;
        try{playSet(cache.entries,point.index,undefined,{id:d.id!,rev:d.rev!},true);reading?.jump(point)}
        finally{navigating=false}
        applied=s.seq;unavailable=false;return;
      }
      dest=entry.kind==='break'?{view:'set',id:d.id,rev:d.rev,index:point.index}:{view:'song',id:entry.id,version:entry.version};
    }
    const path=readPath(dest);
    if(!path||!valid())return;
    if(blocked(dest)){pause();return}
    // Keep the open recording, scroll position and player while the
    // leader cues another instant in that same take.
    const currentPage=destination(here(),location.search);
    const same=here()+location.search+location.hash===path ||
      (dest.view==='repetitie' && currentPage?.view==='repetitie' && currentPage.id===dest.id && (!dest.part || dest.part===currentPage.part)) ||
      (dest.view==='recording' && !!applied && here()==='/opnames/'+dest.id);
    navigating=true;
    try{
      if(reading)closeStage();
      followLayout(dest);
      if(!same)history.replaceState(null,'',path);
    }finally{navigating=false}
    const mounted=()=>{
      if(dest.view!=='song')return true;
      const selection=sheetSelection();
      return $('vSongs').classList.contains('active') && selection?.id===dest.id && selection?.version===dest.version;
    };
    if(!same||!applied||!mounted()){
      // A URL is visible before the async reader has loaded. If another
      // cue supersedes this one, it must finish opening the destination
      // even when it targets the exact same URL.
      applied=0;
      await route(valid);
    }
    if(!valid())return;
    if(!mounted()){unavailable=true;applied=0;return}
    followGig(d.view==='slot'?cache?.entries[point.index]:undefined, point.index);
    followPositions(dest);
    if(dest.view==='set')showSetPoint(dest.rev?{id:dest.id!,rev:dest.rev,index:point.index}:undefined);
    if(dest.view==='song')positionSheet(point);
    if(dest.view==='recording')showRecordingPoint(dest.id!,dest.offset??0);
    applied=s.seq;unavailable=false;
  }finally{if(token===generation){
    applying=0;joining=false;paint();
    if ((d.chunks || d.view==='song') && applied===s.seq) reportScreen();
  }}
}
async function refresh(renew=false){
  if(!active()||!online()||document.hidden){paint();return}
  const ticket=++refreshing, id=selected;
  const watching=(renew||!!waitUntil)&&mode==='follow'&&!!id;
  const r=watching?await api<Session[]>('POST',url,{action:'follow',session:id,screen:screenReport()},true):
    await api<Session[]>('GET',url+(id?'?session='+id:''),undefined,true);
  if(ticket!==refreshing||id!==selected||!active()||!online())return;
  if(!r.ok){
    if(r.status===409&&(r.j as unknown as {error?:string}|null)?.error==='restarted'&&id){
      // The server restarted under this session. The leader's next beat
      // carries it over; followers wait for that.
      if(mode==='lead')schedule();else waitForLeader();
      return;
    }
    if(r.status===409){choose();void refresh()}
    else if(r.status===401||r.status===403){sessions=[];choose()}
    else if(joining)pause();
    return;
  }
  const old=current(), candidate=r.j.find(x=>x.session===selected);
  if(candidate&&old&&candidate.seq<old.seq)return;
  sessions=r.j;
  if(selected&&!candidate)choose();
  else if(candidate&&leaderOf&&candidate.leader!==leaderOf){choose();toast(uiText('uiBand.samenIsVeranderdKijk'))}
  else carried();
  paint();
  if(mode==='lead')screensChanged();
  if(mode==='follow'&&candidate&&(candidate.seq!==applied||!candidate.target))await apply(candidate);
}

/** Podium changes the set it plays (E90): no cue goes out while the new revision is saved, then the next one carries it. */
export async function holdCues<T>(work:Promise<T>):Promise<T>{
  const was=returning;returning=true;
  try{return await work}finally{returning=was;schedule()}
}
export function stopStageSession(){
  if(mode==='lead')void send('stop');
}
export function stageView(stage?:Stage){
  // The host can switch readers mid-song. Keep the musical position
  // in both directions, even when the preview uses different pagination.
  if(mode==='lead'&&!returning&&!navigating){
    const sheet=sheetSelection();
    const same=(reader:Stage)=>sheet && reader.song?.id===sheet.id && reader.song.version===sheet.version;
    if(!reading && stage && same(stage))stage.jump({index:0,...sheetPoint()});
    if(!stage && reading && same(reading))positionSheet(reading.position());
  }
  if(!stage&&reading?.id&&mode==='lead'){anchor=clockAnchor();nextSlot=reading.next()}
  reading=stage;
  paint();
  if(navigating)return;
  if(mode==='follow'){
    presentation=stage?'podium':'sheet';
    if(stage?.id&&(current()?.target?.view!=='slot'||current()?.target?.id!==stage.id))pause();
    else {applied=0;void refresh()}
  }
  schedule();
}
export function sheetRendered(){
  if(navigating||reading)return;
  if(mode==='lead'){screensChanged();schedule();return}
  const d=current()?.target;
  if(mode==='follow'&&d&&applied===current()?.seq&&(d.view==='song'||d.view==='slot')){
    positionSheet({page:d.page??0,section:d.section??0,scroll:d.scroll});
    reportScreen();
  }
}
/** This device's part in the selected session: watch, lead, follow or paused. */
export const samenRole=():Mode=>active()?mode:'watch';
/** The screens of the members following my session (leader only; the server sends them to the leader's tab). */
export function sessionScreens():SessionScreen[]{
  const s=current();
  return mode==='lead'&&s?.leader===app.me?.id?s.screens??[]:[];
}
function screenReport() {
  const size=podiumScreen(), s=current();
  if (!s?.target || (!s.target.chunks && s.target.view!=='song') || applied!==s.seq) return size;
  if (!reading) {
    const sheet=sheetSelection(), target=s.target;
    const entry=target.view==='slot' ? cache?.entries[target.index??0] : target;
    if (!sheet || !entry || ('kind' in entry && entry.kind!=='song') || !('id' in entry) || entry.id!==sheet.id || (entry.version??0)!==(sheet.version??0)) return size;
  }
  const visible=visibleUnits();
  if (visible===undefined) return size;
  return {...size,seq:applied,visible};
}
// Never infer the common frame from just the smallest screen. Two tabs
// of one follower may have the same size but be on different pages.
export function sharedViews(): string[] | null | undefined {
  const s=current(), screens=sessionScreens();
  if (!s?.followers?.length || mode!=='lead' || !s.target || (!s.target.chunks && s.target.view!=='song') || privateLook || unavailable) return;
  const d=local();
  if (!d || d.view!==s.target.view || d.id!==s.target.id || (d.index??0)!==(s.target.index??0) || (d.rev??0)!==(s.target.rev??0) || (d.version??0)!==(s.target.version??0) || d.chunks!==s.target.chunks || (d.chunk??0)!==(s.target.chunk??0)) return;
  if (!online() || s.followers.some(m=>!screens.some(x=>x.member===m)) || screens.some(x=>x.seq!==s.seq)) return null;
  return screens.map(x=>x.visible??'');
}
export const screenOwner=(id:number)=>name(id);
// Report this screen again soon (rotation, a resized window): the leader fits it in.
let reportT=0;
export function reportScreen(){
  if(mode!=='follow'||reportT)return;
  reportT=window.setTimeout(()=>{reportT=0;if(mode==='follow')void refresh(true)},600);
}
export function stageMoved(manual=true){
  if(manual)pause();
  schedule();
}
export function stageReflow(){
  if(navigating)return;
  const d=current()?.target;
  if(mode==='follow'&&reading&&d&&applied)reading.jump({index:reading.id?d.index||0:0,page:d.page||0,section:d.section??0,scroll:d.scroll,chunk:d.chunk??0,chunks:d.chunks,skip:d.skip});
  else schedule();
}
function moved(){
  if(navigating)return;
  followGig();
  if(returning){++generation;returning=false}
  pause();schedule();paint();
}
function reset(){
  const key=app.me&&full()?owner():'';
  if(key===identity){paint();return}
  ++epoch;++refreshing;++generation;
  resetPanes();followGig();clearRecordingPoint();identity=key;sessions=[];selected=0;mode='watch';cache=undefined;
  ready=undefined;nextSlot=undefined;sessionPlayback('watch');
  document.querySelector<HTMLDialogElement>('#tussendoor')?.close();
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
  // In a session (leading, following or paused) the pen palette puts Aanwijzen first (P58 B9).
  const leadsSheet=()=>samenRole()==='lead' && !privateLook && !unavailable && ['song','slot'].includes(current()?.target?.view??'');
  inkSession(()=>samenRole()!=='watch', leadsSheet, (song,unit)=>{
    const s=current();
    if(!s || !leadsSheet() || !online() || !s.followers?.length)return toast(uiText('uiBand.erVolgtNuNiemand'));
    relay({kind:'ink-look',session:s.session,seq:s.seq,song,unit});
  });
  const b=button();
  b.onclick=()=>openControl(b);
  $('samenResume').onclick=()=>{const s=current();if(s)join(s)};
  offerShare(()=>{const c=shareable();return c?{action:'samenShare',label:uiText('uiBand.deelDitNummer'),hint:uiText('uiBand.deelDitNummerHint'),icon:'share',off:!online(),run:()=>void shareSong(c)}:undefined});
  $('stageShare').onclick=()=>{const c=shareable();if(c)void shareSong(c);else stageToast(uiText('uiBand.geenNummerInBeeld'),3000)};
  new MutationObserver(paint).observe($('stage'),{attributes:true,attributeFilter:['hidden']});
  watchPanes(schedule,pause);
  on('me',reset);
  onLive(e=>{
    if(e.type==='relay' && e.topic==='song-share'){
      if(e.client!==clientId && active())received(e.by||name(e.member||0),e.data);
      return;
    }
    if(e.type==='relay' && e.topic==='ink-look'){
      // An invitation to this line is transient. Never queue a jump for
      // someone editing, drawing, paused or still opening the score.
      const s=current(), cue=e.data;
      if(samenRole()==='follow' && s?.target && s.leader===e.member && cue?.session===s.session &&
        cue.seq===s.seq && applied===s.seq && !joining && !unavailable && !inkDrawing() &&
        !blocked(s.target) && showsInkSong(cue.song)) lookAtInk(cue.unit);
      return;
    }
    if(e.type==='session'||(selected&&e.type==='changed'&&['members','setlists','recordings','songs','planner'].includes(e.topic||'')))void refresh();
  });
  onLiveOpen(()=>{paint();void refresh(true);if(mode==='lead')schedule()});
  onPresence(paint);
  on('setcue',()=>{if(mode==='lead'&&!reading)schedule()});
  on('destination',()=>{if(!joining)moved()});
  watchLocation(push=>{if(push||!joining)moved()});
  for(const event of ['pointerdown','keydown','input'])addEventListener(event,e=>{
    if(returning){++generation;returning=false}
    if(mode!=='follow')return;
    const target=e.target as Element;
    if(target?.closest?.('#recNow,#recMini,#stageSrc'))return;
    if(joining||event==='input'||target?.closest?.('textarea,[contenteditable=true]'))pause();
  },true);
  addEventListener('offline',()=>{if(mode==='follow')pause();if(mode==='lead')screensChanged();paint()});
  addEventListener('pagehide',()=>{
    const s=current();
    if(s&&(mode==='lead'||mode==='follow'))release(s,mode==='lead'?'stop':'leave',true);
    if(mode==='lead')choose();else if(mode==='follow')choose(s,'paused');
  });
  setInterval(()=>{
    if(!active()||document.hidden)return;
    keepThrough();
    if(mode==='lead')schedule();else if(sessions.length||selected)void refresh(true);
    paint();
  },20000);
  reset();
}
