// Public viewing is isolated from the signed-in app, its caches and member controls.
import { premiereVideo } from './app/premierevideo.ts';
import { premiereAt, serverOffset } from './app/premiereclock.ts';
import {playCMAF,UnsupportedMedia} from './app/watchhls.ts';
import {nativeHLS} from './app/fwhls.ts';
import {connectPeer} from './app/broadcastrtc.ts';

const main=document.querySelector('main')!;
const labels:Record<string,string>=JSON.parse(main.dataset.text!);
const video=document.querySelector('video')!;
const form=document.querySelector('form')!;
const message=document.querySelector<HTMLElement>('[role=status]')!;
const tag=document.querySelector<HTMLElement>('.tag')!;
const sound=document.querySelector<HTMLButtonElement>('#sound')!;
const watch=document.querySelector<HTMLButtonElement>('#watch')!;
const partField=form.querySelector<HTMLInputElement>('[name=part]')!;
const premiereStart=Number(main.dataset.start), premiereUntil=Number(main.dataset.until);
let offset=Number(main.dataset.now)-((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.responseStart || performance.now());
if (!Number.isFinite(offset)) offset=Number(main.dataset.now)-performance.now();
const restart=document.querySelector<HTMLButtonElement>('#restart');
const catchUp=document.querySelector<HTMLButtonElement>('#catchUp');
const position=()=>{
  const pos=premiereAt(premiereStart,premiereUntil,performance.now()+offset);
  return pos.phase==='live'?pos.seconds:null;
};
const premiere=premiereStart?premiereVideo(video,position):null;
function premiereButtons(enabled:boolean){
  if (!premiere || !restart || !catchUp) return;
  restart.hidden=catchUp.hidden=!enabled||position()===null;
  if (position()===null) tag.textContent=labels.recording;
}
if (premiere && restart && catchUp) {
  catchUp.onclick=()=>void premiere.start().catch(()=>failed());
  restart.onclick=()=>void premiere.start(true).catch(()=>failed());
}
const protocol=form.querySelector<HTMLInputElement>('[name=protocol]')!;
const parts=document.querySelector<HTMLSelectElement>('select:not([data-quality])');
const replay=main.dataset.replay==='true';
const count=Number(main.dataset.parts);
// A night's or card's watch link plays its current stream under that
// stream's own key; the page's address stays the link people shared.
const endpoint=main.dataset.key?'/api/kijken/'+main.dataset.key:'/api'+location.pathname;
const still=!!document.querySelector('[data-still]');
let hls=nativeHLS(video);
const source=video.dataset.source!;
const origin=source?new URL(source).origin:'';
let controller=new AbortController();
let current=Number(partField.value);
let timer=0, renewal=0, validUntil=0, active=false;
const mse=typeof MediaSource!=='undefined'&&typeof MediaSource.isTypeSupported==='function';
protocol.value=main.dataset.protocol||(hls||replay||typeof RTCPeerConnection==='undefined'?'HLS':'WHEP');
video.removeAttribute('data-source');

const planned=document.querySelector<HTMLElement>('[data-countdown]');
const details=document.querySelector<HTMLElement>('#details');
const lang=document.documentElement.lang==='en'?'en-GB':document.documentElement.lang;
const shortTime=(seconds:number)=>new Date(seconds*1000).toLocaleTimeString(lang,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function term(stopped:number,until:number,now:number){
  const remaining=Math.ceil((until*1000-now)/86400000);
  const duration=!until?labels.forever:remaining<=1?labels.lastDay:labels.days.replace('{n}',String(remaining));
  return labels.endedAt.replace('{time}',shortTime(stopped))+' · '+duration;
}
if(details){
  const end=Number(main.dataset.ended);
  details.textContent=end?term(end,Number(main.dataset.expiry),Number(main.dataset.now)):
    labels.since.replace('{time}',shortTime(Number(main.dataset.began)))+' · '+(main.dataset.record==='true'?labels.record:labels.noRecord);
}

const follow=document.querySelector<HTMLButtonElement>('[data-follow]');
const remind=document.querySelector<HTMLButtonElement>('[data-live-remind]');
const hint=document.querySelector<HTMLElement>('[data-hint]');
if(follow){
  const update=async()=>{
    if(follow.disabled)return;
    const on=follow.getAttribute('aria-pressed')!=='true';
    const {kind,id}=follow.dataset;
    const path=kind==='band'?'/api/scene/follow/'+id:'/api/muzikanten/'+id+'/follow';
    follow.disabled=true;
    try{
      const response=await fetch(path,{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({on})});
      if(!response.ok)throw Error();
      follow.setAttribute('aria-pressed',String(on));
      follow.textContent=on?labels.following:labels.follow;
      if(remind)remind.hidden=on;
      if(hint)hint.textContent=on?labels.subscribed:labels.explain;
    }catch{(hint??message).textContent=labels.failed}
    finally{follow.disabled=false}
  };
  follow.onclick=update;
  if(remind)remind.onclick=update;
}
if(planned){
  const at=Number(planned.dataset.at);
  const day=new Date(planned.dataset.day+'T12:00:00').toLocaleDateString(lang,{weekday:'short',day:'numeric',month:'short'});
  const time=planned.dataset.clock||(planned.dataset.part==='middag'?labels.afternoon:labels.evening);
  const life=new AbortController();
  let posterTimer=0;
  window.addEventListener('pagehide',()=>{life.abort();clearTimeout(posterTimer)});
  const refresh=async()=>{
    const minutes=Math.ceil((at-offset-performance.now())/60000);
    const left=minutes>0?new Intl.NumberFormat(lang,{style:'unit',unit:'minute'}).format(minutes):'';
    const hours=Math.floor(minutes/60);
    const countdown=hours>0?new Intl.NumberFormat(lang,{style:'unit',unit:'hour'}).format(hours)+' '+new Intl.NumberFormat(lang,{style:'unit',unit:'minute'}).format(minutes%60):left;
    planned.textContent=[day,time,countdown&&labels.starts.replace('{time}',countdown)].filter(Boolean).join(' · ');
    try{
      const r=await fetch(endpoint+'/status',{cache:'no-store',signal:life.signal});
      if(r.status===404||r.status===403){
        planned.textContent=labels.denied;
        document.querySelector('.social')?.remove();
        return;
      }
      if(!r.ok)throw Error();
      const {path,state}=await r.json();
      if(state?state!=='upcoming':/^\/kijken\/[0-9a-f]{32}$/.test(path)){location.replace(path);return}
    }catch{if(life.signal.aborted)return;planned.textContent=navigator.onLine?labels.down:labels.offline}
    posterTimer=window.setTimeout(refresh,minutes>5?10000:4000);
  };
  void refresh();
}

const quality=document.querySelector<HTMLSelectElement>('[data-quality]');
let playback='';
if(quality){
  video.onloadedmetadata=()=>{
    if(video.videoHeight)quality.options[0].textContent=labels.auto+' · '+video.videoHeight+'p';
    quality.closest('label')!.hidden=false;
  };
  quality.onchange=()=>{
    if(active)void play(playback,validUntil/1000,current,replay?video.currentTime:0);
  };
}

function stop(){
  active=false;
  controller.abort();
  clearTimeout(timer);
  clearTimeout(renewal);
  video.onerror=null;
  video.onended=video.onwaiting=video.onplaying=null;
  if(quality)quality.closest('label')!.hidden=true;
  video.pause();
  video.srcObject=null;
  video.removeAttribute('src');
  video.load();
  sound.hidden=true;
  premiereButtons(false);
}
function failed(){
  stop();
  form.hidden=false;
  watch.textContent=labels.retry;
  message.textContent=navigator.onLine?labels.down:labels.offline;
  timer=window.setTimeout(()=>form.requestSubmit(),60000);
}
type Replay={replay:boolean,stopped:number,until?:number,server_now:number};
function ended(data?:Replay){
  stop();
  if(parts)parts.closest('label')!.hidden=true;
  tag.textContent=replay?labels.unavailable:labels.ended;
  form.hidden=true;
  // An empty media element can show native loading controls indefinitely.
  video.hidden=true;
  video.parentElement!.append(message);
  window.clearTimeout(timer);
  document.querySelector('[data-talk]')?.remove();
  message.textContent=replay?labels.withdrawn:data?.replay?labels.over:labels.none;
  if(details)details.textContent='';
  const releases=document.querySelector<HTMLElement>('[data-releases]');
  if(releases)releases.hidden=!!data||replay;
  if(data?.replay){
    message.textContent=term(data.stopped,data.until||0,data.server_now);
    const a=document.createElement('a');
    a.dataset.replay='';a.href=location.pathname;a.textContent=labels.replay;
    message.append(' ',a);
  }else if(!replay&&main.dataset.record==='true'){
    // Finalizing the recording may temporarily leave no public grant.
    let attempts=0;
    const checkReplay=async()=>{
      try{
        const r=await fetch(endpoint,{cache:'no-store'});
        if(r.ok){const row=await r.json();if(row.replay){ended(row);return}}
      }catch{}
      if(++attempts<10)timer=window.setTimeout(checkReplay,3000);
    };
    timer=window.setTimeout(checkReplay,3000);
  }
}
async function status(){
  if(!active)return;
  const signal=controller.signal;
  try{
    const sent=performance.now();
    const r=await fetch(endpoint,{cache:'no-store',signal});
    if(r.status===404||r.status===403){ended();return}
    if(!r.ok)throw Error();
    const data=await r.json();
    if(signal.aborted)return;
    if(data.replay!==replay){ended(data);return}
    if (premiere) {
      if (data.server_now) offset=serverOffset(sent,performance.now(),data.server_now);
      premiereButtons(data.premiere_start===premiereStart);
    }
  }catch{
    if(signal.aborted)return;
    if(Date.now()>=validUntil){failed();return}
  }
  timer=window.setTimeout(status,10000);
}
async function renew(part:number,position=0,advance=false){
  const signal=controller.signal;
  try{
    const r=await fetch(endpoint+'/play?protocol='+protocol.value+'&part='+part,{
      method:'POST',headers:{'X-Akkoord':'1'},cache:'no-store',signal});
    if(r.status===404||r.status===403){ended();return}
    if(!r.ok)throw Error();
    const data=await r.json();
    if(signal.aborted)return;
    if(data.replay!==replay){void status();return}
    if(new URL(data.url).origin!==origin){
      // A new edge needs a new page policy. Keep the old one narrow.
      partField.value=String(part);form.requestSubmit();return;
    }
    void play(data.url,data.expires,part,position,!advance&&video.paused);
  }catch{if(!signal.aborted)failed()}
}
function retryLive(){
  if(!mse){failed();return}
  stop();
  // HLS needs a new, explicit edge policy allowing the local MediaSource.
  protocol.value='HLS';
  form.requestSubmit();
}
async function play(url:string,expires:number,part:number,position=0,paused=false){
  stop();
  active=true;
  playback=url;
  const audio=quality?.value==='audio';
  if(audio){
    const edge=new URL(url);
    edge.searchParams.set('video','none');
    url=edge.href;
  }
  controller=new AbortController();
  const signal=controller.signal;
  validUntil=expires*1000;
  current=part;
  partField.value=String(part);
  if(parts)parts.value=String(part);
  form.hidden=true;
  const playbackError=()=>{
    if(signal.aborted)return;
    // Some browsers advertise native HLS but reject this rendition.
    if(protocol.value==='HLS'&&hls&&mse){
      hls=false;
      void play(playback,expires,part,video.currentTime||position,paused);
    }else failed();
  };
  try{
    if(protocol.value==='WHEP'){
      const {remote,pc}=await connectPeer(url,signal,undefined,audio);
      if(signal.aborted)return;
      video.srcObject=remote;
      pc.onconnectionstatechange=()=>{if(!signal.aborted&&pc.connectionState==='failed')retryLive()};
    }else{
      video.onerror=playbackError;
      if(hls){
        video.src=url;
        if(position>0)video.currentTime=position;
      }else{
        void playCMAF(video,url,signal,position).catch(e=>{
          if(signal.aborted)return;
          if(e instanceof UnsupportedMedia)unsupported();
          else failed();
        });
      }
    }
    const playing=()=>audio?labels.audio:premiere&&position()!==null?labels.premiering:replay?labels.recording:labels.watching;
    video.onwaiting=()=>{if(quality&&!audio)message.textContent=labels.weak};
    video.onplaying=()=>{message.textContent=playing()};
    video.onended=()=>{
      if(part+1<count)void renew(part+1,0,true);
      else if(!replay)void status();
    };
    timer=window.setTimeout(status,10000);
    renewal=window.setTimeout(()=>void renew(current,replay?video.currentTime:0),Math.max(1000,validUntil-Date.now()-30000));
    premiereButtons(true);
    message.textContent=playing();
    if(!paused)await video.play();
    if(!signal.aborted)sound.hidden=!video.muted;
  }catch(e){
    if(signal.aborted)return;
    if(e instanceof DOMException&&e.name==='NotAllowedError'){
      video.muted=true;
      sound.hidden=false;
      try{await video.play()}catch{if(!signal.aborted)message.textContent=labels.resume}
    }else if(protocol.value==='WHEP')retryLive();
    else playbackError();
  }
}
sound.onclick=()=>{video.muted=false;void video.play().catch(()=>{});sound.hidden=true};
video.onvolumechange=()=>sound.hidden=!video.muted;
if(parts){
  for(let n=0;n<count;n++)parts.add(new Option(String(n+1),String(n),false,n===current));
  parts.onchange=()=>{
    partField.value=parts.value;
    if(active)void renew(Number(parts.value));
  };
}
window.addEventListener('pagehide',stop);
window.addEventListener('pageshow',e=>{if(e.persisted)location.replace(location.pathname)});
function unsupported(){
  stop();
  watch.disabled=true;
  form.closest<HTMLElement>('.screen')!.hidden=true;
  if(parts)parts.closest('label')!.hidden=true;
  message.textContent=premiere?labels.listen:labels.unsupported;
}
// Not live now, or over: the watch link reloads when that changes.
if(main.dataset.link&&(main.dataset.state==='idle'||main.dataset.state==='ended')){
  const life=new AbortController();
  let idleTimer=0;
  window.addEventListener('pagehide',()=>{life.abort();clearTimeout(idleTimer)});
  const check=async()=>{
    try{
      const r=await fetch('/api/kijken/'+main.dataset.link+'/status',{cache:'no-store',signal:life.signal});
      if(r.ok){const {state,path}=await r.json();if(state!==main.dataset.state){location.replace(path);return}}
    }catch{if(life.signal.aborted)return}
    idleTimer=window.setTimeout(check,main.dataset.state==='idle'?15000:60000);
  };
  idleTimer=window.setTimeout(check,15000);
}
const share=document.querySelector<HTMLButtonElement>('[data-share]');
if(share){
  const url=main.dataset.url||location.href;
  share.onclick=async()=>{
    const shared=document.querySelector<HTMLElement>('[data-shared]')!;
    if(navigator.share){try{await navigator.share({title:document.title,url});return}catch(e){if((e as Error).name==='AbortError')return}}
    try{await navigator.clipboard.writeText(url);shared.textContent=labels.copied}
    catch{shared.textContent=url}
  };
}
// A replay opened from a press-kit clip starts at its second (?t=, M63).
const from=Math.max(0,Math.floor(Number(new URLSearchParams(location.search).get('t'))||0));
if(still){/* nothing to play */}
else if(!planned&&!hls&&!mse&&protocol.value==='HLS')unsupported();
else if(source)void play(source,Number(video.dataset.exp),current,premiere ? (position() ?? 0) : (replay&&current===0?from:0));

// A public stream can be read before pressing play. There are no provider
// requests, member controls or stored transcripts on this path. On a
// kijklink a signed-in viewer also writes here (E79): the form posts the
// line and the reply is the chat itself.
const chat=document.querySelector('aside');
if(chat){
  const log=chat.querySelector<HTMLElement>('[role=log]')!;
  const notice=chat.querySelector('p')!;
  const write=chat.querySelector<HTMLFormElement>('[data-chat-form]');
  const life=new AbortController();
  const signal=life.signal;
  let poll=0,sending=false;
  type ChatData={closed:boolean,enabled:boolean,write?:boolean,muted?:boolean,wait?:number,messages:{name:string,body:string}[]};
  window.addEventListener('pagehide',()=>{
    life.abort();clearTimeout(poll);
    log.replaceChildren();
  });
  function render(data:ChatData){
    const follow=log.scrollHeight-log.scrollTop-log.clientHeight<32;
    // Preserve selection and scroll on a quiet poll. Never interpret markup
    // or turn a message into an outbound link.
    for(const [i,x] of data.messages.entries()){
      const old=log.children[i];
      if(old?.firstChild?.textContent===x.name&&old.lastChild?.textContent===x.body)continue;
      const row=document.createElement('p'),name=document.createElement('b');
      name.textContent=x.name;
      row.append(name,x.body);
      if(old)old.replaceWith(row);else log.append(row);
    }
    while(log.childElementCount>data.messages.length)log.lastElementChild!.remove();
    if(!data.messages.length)log.textContent=labels.empty;
    else if(log.firstChild?.nodeType===Node.TEXT_NODE)log.firstChild.remove();
    const open=!data.closed&&data.enabled;
    if(write){
      write.hidden=!open||!data.write;
      write.querySelector('button')!.disabled=sending||!!data.muted;
    }
    notice.textContent=data.closed?labels.closed:!data.enabled?labels.off:write&&data.write?(data.muted?labels.muted:labels.kijkWrite):'viewer' in main.dataset&&document.querySelector('[data-talk]')?labels.readIn:labels.read;
    chat!.hidden=false;
    if(follow)log.scrollTop=log.scrollHeight;
  }
  async function readChat(){
    try{
      const response=await fetch(endpoint+'/chat',{cache:'no-store',signal});
      if(response.status===429){ // busy (W92): keep the lines, wait as the server asks
        poll=window.setTimeout(readChat,Math.min(60,Number(response.headers.get('Retry-After'))||10)*1000+Math.random()*3000);
        return;
      }
      if(response.status===403||response.status===404){
        log.replaceChildren();chat!.hidden=true;
        return;
      }
      if(!response.ok)throw Error();
      const data:ChatData=await response.json();
      if(signal.aborted)return;
      render(data);
    } catch {
      if(signal.aborted)return;
      log.replaceChildren();notice.textContent=labels.wait;chat!.hidden=false;
    }
    poll=window.setTimeout(readChat,replay?10000:3000);
  }
  if(write){
    const text=write.querySelector('textarea')!,send=write.querySelector('button')!;
    text.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();write.requestSubmit()}});
    write.addEventListener('submit',async e=>{
      e.preventDefault();
      const body=text.value.trim();
      if(!body||sending)return;
      sending=true;send.disabled=true;
      try{
        const r=await fetch(endpoint+'/chat',{method:'POST',cache:'no-store',signal,headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body})});
        if(r.ok){text.value='';render(await r.json())}
        else notice.textContent=r.status===429?labels.slow:r.status===403?labels.muted:labels.sendFailed;
      }catch{if(!signal.aborted)notice.textContent=labels.sendFailed}
      finally{sending=false;send.disabled=false}
    });
  }
  void readChat();
}
