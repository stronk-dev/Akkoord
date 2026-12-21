// Public viewing is isolated from the signed-in app, its caches and chat.
import { premiereVideo } from './app/premierevideo.ts';
import { premiereAt, serverOffset } from './app/premiereclock.ts';
import {nativeHLS} from './app/fwhls.ts';
import {connectPeer} from './app/broadcastrtc.ts';

const main=document.querySelector('main')!;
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
  if (position()===null) tag.textContent='Opname';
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
const hls=nativeHLS(video);
const source=video.dataset.source!;
const origin=source?new URL(source).origin:'';
let controller=new AbortController();
let current=Number(partField.value);
let timer=0, renewal=0, validUntil=0, active=false;
protocol.value=hls||replay?'HLS':'WHEP';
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
  watch.textContent='Opnieuw proberen';
  message.textContent='De verbinding is verbroken. Probeer het opnieuw.';
}
function ended(hasReplay=false){
  stop();
  if(parts)parts.closest('label')!.hidden=true;
  tag.textContent=replay?'Niet beschikbaar':'Afgelopen';
  form.hidden=true;
  message.textContent=replay?'Deze opname is niet meer openbaar.':'Deze uitzending is afgelopen.';
  if(hasReplay){
    const a=document.createElement('a');
    a.href=location.pathname;a.textContent='Terugkijken';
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
  try{
    if(protocol.value==='WHEP'){
      const {remote,pc}=await connectPeer(url,signal);
      if(signal.aborted)return;
      video.srcObject=remote;
      pc.onconnectionstatechange=()=>{if(!signal.aborted&&pc.connectionState==='failed')failed()};
    }else{
      video.onerror=failed;
      video.src=url;
      if(position>0)video.currentTime=position;
    }
    video.onended=()=>{
      if(part+1<count)void renew(part+1,0,true);
      else if(!replay)void status();
    };
    timer=window.setTimeout(status,10000);
    renewal=window.setTimeout(()=>void renew(current,replay?video.currentTime:0),Math.max(1000,validUntil-Date.now()-30000));
    premiereButtons(true);
    message.textContent=premiere && position()!==null ? 'Nu in première' : replay?'Opname':'Je kijkt live mee.';
    if(!paused)await video.play();
    if(!signal.aborted)sound.hidden=!video.muted;
  }catch(e){
    if(signal.aborted)return;
    if(e instanceof DOMException&&e.name==='NotAllowedError'){
      video.muted=true;
      sound.hidden=false;
      try{await video.play()}catch{if(!signal.aborted)message.textContent='Druk op afspelen om te kijken.'}
    }else failed();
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
if(!hls&&(replay||typeof RTCPeerConnection==='undefined')){
  watch.disabled=true;
  watch.textContent='Afspelen niet ondersteund';
  form.closest<HTMLElement>('.screen')!.hidden=true;
  if(parts)parts.closest('label')!.hidden=true;
  message.textContent=premiere
    ? 'Luister naar de première op de releasepagina of kijk mee in Safari.'
    : replay?'Open deze opname in Safari om terug te kijken.':'Open deze uitzending in Safari om live mee te kijken.';
}else if(source)void play(source,Number(video.dataset.exp),current,premiere ? (position() ?? 0) : 0);
