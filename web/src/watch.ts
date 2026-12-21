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
const parts=document.querySelector('select');
const replay=main.dataset.replay==='true';
const count=Number(main.dataset.parts);
const endpoint='/api'+location.pathname;
let hls=nativeHLS(video);
const source=video.dataset.source!;
const origin=source?new URL(source).origin:'';
let controller=new AbortController();
let current=Number(partField.value);
let timer=0, renewal=0, validUntil=0, active=false;
const mse=typeof MediaSource!=='undefined'&&typeof MediaSource.isTypeSupported==='function';
protocol.value=main.dataset.protocol||(hls||replay||typeof RTCPeerConnection==='undefined'?'HLS':'WHEP');
video.removeAttribute('data-source');

function stop(){
  active=false;
  controller.abort();
  clearTimeout(timer);
  clearTimeout(renewal);
  video.onerror=null;
  video.onended=null;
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
  message.textContent=labels.failed;
}
function ended(hasReplay=false){
  stop();
  if(parts)parts.closest('label')!.hidden=true;
  tag.textContent=replay?labels.unavailable:labels.ended;
  form.hidden=true;
  message.textContent=replay?labels.withdrawn:labels.over;
  if(hasReplay){
    const a=document.createElement('a');
    a.href=location.pathname;a.textContent=labels.replay;
    message.append(' ',a);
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
    if(data.replay!==replay){ended(data.replay);return}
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
    if(data.replay!==replay){ended(data.replay);return}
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
      void play(url,expires,part,video.currentTime||position,paused);
    }else failed();
  };
  try{
    if(protocol.value==='WHEP'){
      const {remote,pc}=await connectPeer(url,signal);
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
    video.onended=()=>{
      if(part+1<count)void renew(part+1,0,true);
      else if(!replay)void status();
    };
    timer=window.setTimeout(status,10000);
    renewal=window.setTimeout(()=>void renew(current,replay?video.currentTime:0),Math.max(1000,validUntil-Date.now()-30000));
    premiereButtons(true);
    message.textContent=premiere && position()!==null ? labels.premiering : replay?labels.recording:labels.watching;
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
if(!hls&&!mse&&protocol.value==='HLS')unsupported();
else if(source)void play(source,Number(video.dataset.exp),current,premiere ? (position() ?? 0) : 0);

// A public stream can be read before pressing play. There are no provider
// requests, member controls or stored transcripts on this path.
const chat=document.querySelector('aside');
if(chat){
  const log=chat.querySelector<HTMLElement>('[role=log]')!;
  const notice=chat.querySelector('p')!;
  const life=new AbortController();
  const signal=life.signal;
  let poll=0;
  window.addEventListener('pagehide',()=>{
    life.abort();clearTimeout(poll);
    log.replaceChildren();
  });
  async function readChat(){
    try{
      const response=await fetch(endpoint+'/chat',{cache:'no-store',signal});
      if(response.status===403||response.status===404){
        log.replaceChildren();chat!.hidden=true;
        return;
      }
      if(!response.ok)throw Error();
      const data:{closed:boolean,enabled:boolean,messages:{name:string,body:string}[]}=await response.json();
      if(signal.aborted)return;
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
      notice.textContent=data.closed?labels.closed:data.enabled?labels.read:labels.off;
      chat!.hidden=false;
      if(follow)log.scrollTop=log.scrollHeight;
    } catch {
      if(signal.aborted)return;
      log.replaceChildren();notice.textContent=labels.wait;chat!.hidden=false;
    }
    poll=window.setTimeout(readChat,replay?10000:3000);
  }
  void readChat();
}
