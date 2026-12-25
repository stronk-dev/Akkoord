// The helper's camera page (camera link, DESIGN §13): no account, no app
// bundle. It talks only to this server and to the one ingest edge the
// server resolves for the key it handed to this device.
import {connectPeer,health} from './app/broadcastrtc.ts';
import {clock,encoderFields,retryDelay} from './app/broadcastpure.ts';

type Status={phase:string;device:string;state?:string;stream?:number;started?:number;now:number;viewers?:number;signal?:boolean;
  encoder?:boolean;hints:{kind:string;at:number}[];record:boolean;chat:boolean;audience?:string};

const main=document.querySelector('main')!;
const L:Record<string,string>=JSON.parse(main.dataset.text!);
const say=(key:string,p:Record<string,string|number>={})=>(L[key]??key).replace(/\{(\w+)\}/g,(_,k)=>String(p[k]??''));
const base=location.pathname.replace(/\/+$/,'')+'/camera';
const $=<T extends HTMLElement=HTMLElement>(sel:string)=>document.querySelector<T>(sel)!;
const brief=$('#brief'),cam=$('#cam'),state=$('#state'),line=$('[role=status]');
const band=main.dataset.band||'',maker=main.dataset.maker||'';
// Every dead end names whom to ask: the maker, and the contact when ticked.
// Withdrawn says only "the band": any lid may withdraw, and the page never says who did.
const ask=[main.dataset.ask||say('ask'),main.dataset.askContact||''].filter(Boolean).join(' ');
const askBand=[say('ask'),main.dataset.askContact||''].filter(Boolean).join(' ');
const I={
  cam:'<path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
  check:'<path d="M20 6L9 17l-5-5"/>',lock:'<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  phone:'<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',clock:'<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  stop:'<rect x="6" y="6" width="12" height="12" rx="1"/>',bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  users:'<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>',rec:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/>',
  link:'<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  flip:'<path d="M1 4v6h6"/><path d="M23 20v-6h-6"/><path d="M20.5 9A9 9 0 0 0 5.6 5.6L1 10m22 4l-4.6 4.4A9 9 0 0 1 3.5 15"/>',
};
const ic=(n:keyof typeof I)=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);

async function call(method:string,url:string,body?:unknown){
  try{
    const r=await fetch(url,{method,credentials:'same-origin',cache:'no-store',headers:method==='GET'?{}:{'X-Akkoord':'1','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    let j:any={};try{j=await r.json()}catch{}
    return {ok:r.ok,status:r.status,j};
  }catch{return {ok:false,status:0,j:{}}}
}

let status:Status|undefined,offset=0,media:MediaStream|undefined,front=false,mode:'phone'|'encoder'='phone';
let key='',protocol='RTMP',pc:RTCPeerConnection|undefined,rtc=new AbortController(),attempt=0,retry=0,inspect:ReturnType<typeof health>|undefined;
let streamed=false,finished=false,stopping=false,wake:any,battery:any,view='',pollTimer=0,lastHint=0;

const stopMedia=()=>{media?.getTracks().forEach(t=>t.stop());media=undefined};
const show=(which:'brief'|'cam'|'state')=>{brief.hidden=which!=='brief';cam.hidden=which!=='cam';state.hidden=which!=='state'};
function stateView(icon:keyof typeof I,title:string,text:string,buttons=''){
  show('state');view='state:'+title;line.textContent='';
  state.innerHTML=`<div class="state"><div class="big">${ic(icon)}</div><h2>${esc(title)}</h2><p>${esc(text)}</p>${buttons}</div>`;
}
const fixed=()=>`<div class="fixed">${status?.audience?`<span class="pill">${ic('users')} ${esc(say('aud.'+status.audience))}</span>`:''}
  <span class="pill">${ic('rec')} ${esc(say(status?.record?'record':'noRecord'))}</span></div>`;

async function getMedia(video:HTMLVideoElement,mic?:string,camera?:string){
  stopMedia();
  try{
    media=await navigator.mediaDevices.getUserMedia({
      audio:{echoCancellation:false,autoGainControl:false,noiseSuppression:false,...(mic?{deviceId:{exact:mic}}:{})},
      video:{width:{ideal:1280,max:1280},height:{ideal:720,max:720},frameRate:{ideal:25,max:30},...(camera?{deviceId:{exact:camera}}:{facingMode:{ideal:front?'user':'environment'}})}});
    video.srcObject=media;
    return true;
  }catch{line.textContent=say('denied');return false}
}

// Before the day: a look at the camera on this screen only.
$('#try').onclick=async()=>{
  const box=$('#trybox'),video=box.querySelector('video')!;
  if(!box.hidden){box.hidden=true;stopMedia();video.srcObject=null;$('#try').textContent=say('try');return}
  if(await getMedia(video)){box.hidden=false;$('#try').textContent=say('tryStop')}
};
$('#arm').onclick=async()=>{
  const r=await call('POST',base+'/pair');
  if(r.status===409&&r.j.error==='other device'){render(true);return}
  if(!r.ok){line.textContent=say('down');return}
  $('#trybox').hidden=true;stopMedia();
  await poll();armView();
};

function armView(){
  show('cam');view='arm';line.textContent='';
  cam.innerHTML=`<video playsinline muted autoplay></video>
    <div class="ov t"><span class="pill">${esc(say('preview'))}</span></div>
    <div class="ov b">${fixed()}
      <div data-phone class="row" ${mode==='encoder'?'hidden':''}><button class="btn" data-flip>${ic('flip')} ${esc(say('switch'))}</button>
        <label hidden>${esc(say('mic'))} <select data-mic></select></label></div>
      <div data-enc class="secret" ${mode==='encoder'?'':'hidden'}><label>${esc(say('protocol'))} <select data-proto><option>RTMP</option><option>SRT</option></select></label><div data-fields></div><p class="note" style="color:#fffc">${esc(say('keyNote'))}</p></div>
      <button class="go" data-go>${ic('cam')} ${esc(say(mode==='encoder'?'prepare':'go'))}</button>
      <button class="btn" data-mode>${ic('link')} ${esc(say(mode==='encoder'?'phone':'encoder'))}</button>
    </div>`;
  const video=cam.querySelector('video')!;
  const mics=async()=>{
    const list=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput');
    const now=media?.getAudioTracks()[0]?.getSettings().deviceId;
    const sel=cam.querySelector<HTMLSelectElement>('[data-mic]')!;
    sel.closest('label')!.hidden=list.length<2; // nothing to choose
    sel.innerHTML=list.map(d=>`<option value="${esc(d.deviceId)}"${d.deviceId===now?' selected':''}>${esc(d.label||say('mic'))}</option>`).join('');
  };
  if(mode==='phone')void getMedia(video).then(ok=>{if(ok)void mics()});
  cam.querySelector<HTMLButtonElement>('[data-flip]')!.onclick=()=>{front=!front;void getMedia(video,cam.querySelector<HTMLSelectElement>('[data-mic]')!.value)};
  cam.querySelector<HTMLSelectElement>('[data-mic]')!.onchange=e=>void getMedia(video,(e.target as HTMLSelectElement).value);
  cam.querySelector<HTMLButtonElement>('[data-mode]')!.onclick=()=>{mode=mode==='phone'?'encoder':'phone';stopMedia();armView()};
  cam.querySelector<HTMLSelectElement>('[data-proto]')!.onchange=e=>{protocol=(e.target as HTMLSelectElement).value};
  cam.querySelector<HTMLButtonElement>('[data-go]')!.onclick=()=>void start();
}

async function start(){
  const go=cam.querySelector<HTMLButtonElement>('[data-go]')!;
  if(mode==='phone'&&!media){line.textContent=say('denied');return}
  go.disabled=true;line.textContent=say('connecting');
  const r=await call('POST',base+'/start',{encoder:mode==='encoder'});
  if(!r.ok){
    go.disabled=false;
    line.textContent=say(r.status===409&&r.j.error==='already live'?'busy':r.status===409?'otherText':r.status===429?'wait':r.status===404?'closed':'down',{band});
    if(r.status===404||r.status===409&&r.j.error!=='already live')void poll();
    return;
  }
  key=r.j.key||'';streamed=true;finished=false;
  if(mode==='encoder'){
    const edge=await call('POST',base+'/ingest',{key,protocol});
    if(!edge.ok){line.textContent=say('down');go.disabled=false;return}
    const f=encoderFields(edge.j.url,protocol),box=cam.querySelector('[data-fields]')!;
    box.replaceChildren();
    for(const [label,value] of [[say('server'),f.server],[say('key'),f.key]]){
      if(!value)continue;
      const row=document.createElement('label');
      row.innerHTML=`${esc(label)} <input readonly autocomplete="off"><button class="btn" type="button">${esc(say('copy'))}</button>`;
      const input=row.querySelector('input')!;input.value=value;
      row.querySelector('button')!.onclick=async()=>{try{await navigator.clipboard.writeText(value);line.textContent=say('copied')}catch{input.select()}};
      box.append(row);
    }
    cam.querySelector<HTMLSelectElement>('[data-proto]')!.disabled=true;
    cam.querySelector<HTMLButtonElement>('[data-mode]')!.hidden=true;
    go.textContent=say('waiting');view='prepared';line.textContent='';
    void poll();
    return;
  }
  void publish();
  airView();
}

async function goLive(){
  const go=cam.querySelector<HTMLButtonElement>('[data-go]');
  if(go)go.disabled=true;
  const r=await call('POST',base+'/live');
  if(!r.ok){if(go)go.disabled=false;line.textContent=say('down');return}
  airView();
}

async function publish(){
  if(!media||stopping)return;
  rtc.abort();rtc=new AbortController();const signal=rtc.signal;pc=undefined;inspect=undefined;
  try{
    const r=await call('POST',base+'/ingest',{key,protocol:'WHIP'});
    if(signal.aborted)return;
    if(!r.ok)throw Error();
    const s=await connectPeer(r.j.url,signal,media);
    if(signal.aborted)return;
    pc=s.pc;inspect=health(pc);
    pc.onconnectionstatechange=()=>{
      if(signal.aborted)return;
      if(pc?.connectionState==='connected'){attempt=0;line.textContent=''}
      if(pc?.connectionState==='failed'||pc?.connectionState==='disconnected')again();
    };
  }catch{if(!signal.aborted)again()}
}
function again(){
  if(stopping||retry||!media)return;
  rtc.abort();
  const wait=retryDelay(attempt++);
  line.textContent=say('retry');
  retry=window.setTimeout(()=>{retry=0;void publish()},wait*1000);
}

function airView(){
  show('cam');view='air';
  const video=media?`<video playsinline muted autoplay></video>`:'<video playsinline muted></video>';
  cam.innerHTML=`${video}
    <div class="ov t"><span class="livep" data-live>${esc(say('connectingShort'))}</span><span class="pill" data-time>${ic('clock')} 0:00:00</span><span style="flex:1"></span>
      <span class="pill" data-count hidden>${ic('users')} <b></b></span><span class="pill" data-net><span class="bars"><i style="height:5px"></i><i style="height:8px"></i><i style="height:11px"></i><i style="height:14px"></i></span></span></div>
    <div class="ov b"><div data-hints></div>${fixed()}<div class="row" data-battery style="font-size:14px;opacity:.9">${esc(say('charge'))}</div>
      <button class="hold" data-stop><i></i>${ic('stop')} ${esc(say('hold'))}</button></div>`;
  const v=cam.querySelector('video')!;
  if(media)v.srcObject=media;
  const stop=cam.querySelector<HTMLButtonElement>('[data-stop]')!;
  let timer=0;
  const down=(e?:Event)=>{e?.preventDefault();if(timer)return;stop.classList.add('on');timer=window.setTimeout(()=>{timer=0;void finish()},1000)};
  const up=()=>{if(!timer)return;clearTimeout(timer);timer=0;stop.classList.remove('on');line.textContent=say('holdHint')};
  stop.onpointerdown=e=>{if(e.isPrimary&&e.button===0){if(e.isTrusted)stop.setPointerCapture(e.pointerId);down()}};
  stop.onpointerup=stop.onpointercancel=up;
  stop.onkeydown=e=>{if(e.key===' '||e.key==='Enter'){if(!e.repeat)down(e)}};
  stop.onkeyup=e=>{if(e.key===' '||e.key==='Enter')up()};
  void lock();
  drawAir();
}

function drawAir(){
  if(view!=='air'||!status)return;
  const live=status.state==='live';
  const tag=cam.querySelector('[data-live]');if(!tag)return;
  tag.textContent=say(live?'live':status.state==='interrupted'?'gone':'connectingShort');
  cam.querySelector('[data-time]')!.innerHTML=`${ic('clock')} ${clock(status.started?(Date.now()+offset)/1000-status.started:0)}`;
  const count=cam.querySelector<HTMLElement>('[data-count]')!;
  count.hidden=!live||status.viewers===undefined;count.querySelector('b')!.textContent=String(status.viewers??0);
  const h=status.hints.at(-1),box=cam.querySelector('[data-hints]')!;
  if(h&&h.at!==lastHint){
    lastHint=h.at;
    box.innerHTML=`<div class="hint" role="alert">${ic('bell')}<div>${esc(say('hint.'+h.kind))}<small>${esc(say('fromBand'))}</small></div></div>`;
    navigator.vibrate?.(200);
  }else if(!h)box.replaceChildren();
  const bat=cam.querySelector<HTMLElement>('[data-battery]')!;
  bat.textContent=battery&&!battery.charging&&battery.level<.25?say('battery',{n:Math.round(battery.level*100)}):say('charge');
}

async function finish(){
  if(stopping)return;
  stopping=true;
  clearTimeout(retry);retry=0;rtc.abort();stopMedia();key='';
  line.textContent=say('stopping');
  const r=await call('POST',base+'/stop');
  stopping=false;
  if(!r.ok&&r.status!==404&&r.status!==409){line.textContent=say('down');return}
  void wake?.release?.();wake=undefined;
  pausedView();
  void poll();
}

function pausedView(){
  stateView('check',say('stopped'),say('again',{time:'06:00'}),
    `<button class="go" style="max-width:360px" data-again>${ic('cam')} ${esc(say('goAgain'))}</button><button class="btn" data-finish>${esc(say('finish'))}</button>`);
  view='paused';
  state.querySelector<HTMLButtonElement>('[data-again]')!.onclick=()=>{armView()};
  state.querySelector<HTMLButtonElement>('[data-finish]')!.onclick=()=>{finished=true;doneView()};
}
function doneView(){
  stateView('check',say('done'),status?.record?say('doneText',{maker,band}):say('doneNoRec'));
  view='done';
}

async function lock(){
  if(document.hidden||wake&&!wake.released)return;
  try{wake=await (navigator as any).wakeLock?.request('screen')}catch{}
}
document.addEventListener('visibilitychange',()=>{if(view==='air')void lock()});
void (navigator as any).getBattery?.().then((b:any)=>battery=b).catch(()=>{});

function render(other=false){
  const s=status;
  if(!s)return;
  const dead:Record<string,[keyof typeof I,string,string]>={ingetrokken:['lock','revoked',askBand],afgezegd:['clock','cancelled',say('cancelledText')+' '+ask],liveuit:['lock','liveOff',say('liveOffText')+' '+ask]};
  if(dead[s.phase]){const [icon,title,text]=dead[s.phase];stopMedia();rtc.abort();if(view!=='state:'+say(title))stateView(icon,say(title),text);return}
  if(s.phase==='verlopen'||s.phase==='after'&&!['air','paused','done'].includes(view)){
    stopMedia();if(view!=='state:'+say('expired'))stateView('clock',say('expired'),say('expiredText'));return;
  }
  if(s.phase==='after'&&view!=='done'){stopMedia();rtc.abort();doneView();return}
  if(other||s.phase==='window'&&s.device==='other'){
    stopMedia();rtc.abort();
    if(view!=='state:'+say('other'))stateView('phone',say('other'),say('otherText')+' '+ask);
    return;
  }
  if(s.phase==='before'){show('brief');$('#arm').hidden=true;$('#when').hidden=false;view='brief';return}
  // In the window.
  if(s.device==='none'){
    if(['air','arm','prepared','paused'].includes(view)||view.startsWith('state:')){
      // Released to another device while this one had it.
      if(view!=='brief'&&streamed){stopMedia();rtc.abort();stateView('phone',say('other'),say('otherText')+' '+ask);return}
    }
    show('brief');$('#arm').hidden=false;$('#when').hidden=true;$('#try').hidden=true;view='brief';return;
  }
  // Paired on this device.
  const running=['starting','live','interrupted'].includes(s.state||'');
  if(view==='brief'||view===''||view.startsWith('state:')&&!['paused','done'].includes(view)){
    if(running&&!key){airView();line.textContent=say('reopened');return}
    if(!running&&!finished)armView();
  }
  if(view==='prepared'){
    const go=cam.querySelector<HTMLButtonElement>('[data-go]')!;
    go.disabled=!s.signal;go.textContent=say(s.signal?'signal':'waiting');go.onclick=()=>void goLive();
  }
  if(view==='air'){
    if(s.state==='ended'||s.state==='stopping'){if(!stopping){stopMedia();rtc.abort();key='';pausedView()}return}
    drawAir();
    if(s.state==='interrupted'&&!retry&&media)again();
    if(inspect&&!retry)void inspect(false).then(weak=>{const n=cam.querySelector<HTMLElement>('[data-net]');if(n)n.style.opacity=weak?'.5':'1'}).catch(()=>{});
  }
}

async function poll(){
  clearTimeout(pollTimer);
  const r=await call('GET',base+'/status');
  if(r.ok){status=r.j;offset=status!.now-Date.now();render()}
  else if(r.status===404){status={phase:'ingetrokken',device:'none',now:Date.now(),hints:[],record:false,chat:false};render()}
  else line.textContent=say(navigator.onLine?'down':'offline');
  pollTimer=window.setTimeout(()=>void poll(),view==='air'||view==='prepared'?3000:document.hidden?30000:8000);
}
window.setInterval(()=>{if(view==='air')drawAir()},1000);
window.addEventListener('pagehide',()=>{if(view==='air'&&key)void fetch(base+'/stop',{method:'POST',headers:{'X-Akkoord':'1'},keepalive:true}).catch(()=>{})});
const initial=main.dataset.phase||'';
status={phase:initial,device:'none',now:Date.now(),hints:[],record:false,chat:false};
if(initial==='ingetrokken'||initial==='verlopen')render();
void poll();
