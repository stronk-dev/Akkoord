import {api,esc,nav,owner,toast} from './core.ts';
import {eventName} from './firstday.ts';
import type {Appointment} from './sessionpage.ts';
import {meterHtml,watchMeter} from './miccheck.ts';
import {recordBroadcast} from './recrecord.ts';
import {icon} from './icons.ts';
import {txt,base,path,sheet,audience,type Status} from './broadcastcontrols.ts';
import {encoderFields} from './broadcastpure.ts';
import {onAir,type Publisher} from './broadcastonair.ts';

type Options={
  settings:{enabled:boolean;audience:string;rev:number;record:boolean;session:boolean;chat:boolean;replay:string};
  budget:{live:boolean;video:boolean;hours:number;seconds:number};
  audiences:Record<string,string>; probation_until?:number; window:boolean;
  dvr_days:number;always:boolean;notice_required:boolean;
};
const tick=(key:string,checked=false)=>`<label class="bc-tick"><input type="checkbox" name="${key}"${checked?' checked':''}>${txt(key)}</label>`;
const option=(key:string)=>`<option value="${key}">${txt(key)}</option>`;
const stopTracks=(s?:MediaStream)=>s?.getTracks().forEach(t=>t.stop());
const recPath=(e:Appointment)=>'/opnames?dag='+e.day+'&event='+e.id+'&microfoon=1';

export async function mountLive(el:HTMLElement,e:Appointment){
  if(e.state!=='bevestigd')return;
  const [all,opt]=await Promise.all([api<Status[]>('GET',base,undefined,true),api<Options>('GET','/api/live/options?event='+e.id,undefined,true)]);
  if(!el.isConnected)return;
  const active=all.ok&&all.j.find(s=>s.event===e.id);
  if(active){
    el.innerHTML=`<a class="btn pri" href="/live/${active.id}">${icon('play')} ${txt('live.watch')}</a>`;
    el.hidden=false;
    return;
  }
  if(!opt.ok||!opt.j.budget.live)return;
  const o=opt.j,enabled=o.settings.enabled;
  el.hidden=false;
  el.innerHTML=`${o.window&&enabled?`<button class="pri" data-bc="open">${icon('video')} ${txt('live.go')}</button>`:enabled?`<span>${txt('live.upcoming')}</span>`:''}
    <button class="sm" data-bc="settings">${txt('live.settings')}</button>`;
  el.querySelector<HTMLButtonElement>('[data-bc=settings]')!.onclick=()=>setup(e,o,true,()=>void mountLive(el,e));
  const open=el.querySelector<HTMLButtonElement>('[data-bc=open]');
  if(open)open.onclick=()=>setup(e,o,false,()=>void mountLive(el,e));
}

function setup(e:Appointment,o:Options,edit:boolean,refresh:()=>void){
  const who=owner(),s=o.settings,limit=o.budget.hours>0&&o.budget.seconds>=o.budget.hours*3600;
  let busy=false,stream:MediaStream|undefined,meter:(()=>void)|undefined,generation=0,encoder=false,front=false,audioOnly=false,prepared:Publisher|undefined;
  const order=['band','aanhang','hub','public'];
  const choices=order.filter(v=>v in o.audiences).map(v=>{
    const reason=o.audiences[v]||(!edit&&order.indexOf(v)>order.indexOf(s.audience)?txt('live.narrow'):'');
    return `<option value="${v}"${reason?' disabled':''}${v===s.audience&&!reason?' selected':''}>${audience(v)}${reason?' · '+esc(reason):''}</option>`;
  }).join('');
  const title=(edit?txt('live.settings'):txt('live.go'))+' · '+(e.place||eventName(e.kind))+' · '+e.day;
  const d=sheet(title,'page',`<div class="bc-layout">
    <div class="bc-preview" ${edit?'hidden':''}>
      <section data-camera>
        <video playsinline muted autoplay></video>
        <p data-turn class="small">${txt('live.turn')}</p>
        <div class="row"><button data-switch>${txt('live.switch')}</button><button data-audio>${txt('live.audio')}</button></div>
        ${meterHtml()}
        <label>${txt('live.camera')}<select name="camera"></select></label>
        <label>${txt('live.mic')}<select name="mic"></select></label>
        ${tick('device',true)}<p class="small">${txt('live.deviceNote')}</p>
      </section>
      <section data-encoder hidden>
        <label>${txt('live.protocol')}<select name="protocol"><option>RTMP</option><option>SRT</option></select></label>
        <p>${txt('live.encoderNote')}</p><div data-secret></div><p data-signal></p>
      </section>
    </div>
    <div class="bc-fields">
      ${edit?tick('enabled',s.enabled):''}
      <fieldset>
        <label>${txt('live.who')}<select name="audience">${choices}</select></label>
        ${o.probation_until?`<small>${txt('live.probation',{date:new Date(o.probation_until*1000).toLocaleDateString()})}</small>`:''}
        ${tick('rights')}${tick('record',s.record&&o.budget.video)}<p class="small">${txt('live.recordNote')}</p>
        <p data-off class="small">${txt('live.off')}</p>
        ${tick('session',s.session)}
        <label>${txt('live.replay')}<select name="replay">${option('none')}${o.dvr_days===0||o.dvr_days>=30?option('30d'):''}${o.always?option('always'):''}</select></label>
        ${tick('chat',s.chat)}<p class="small">${txt('live.chatNote')}</p>
        ${!edit&&o.notice_required?tick('notice'):''}
      </fieldset>
      ${edit?'':`<button data-mode>${txt('live.encoder')}</button><p class="small">${txt('live.stay')}</p>`}
    </div>
  </div>
  <div class="bc-footer">
    <span data-summary></span><strong role="status"></strong>
    <div class="row">
      ${edit?'':`<button data-trial>${txt('live.trial')}</button><button data-rec hidden>${txt('live.local')}</button>`}
      <button class="pri" data-start></button>
    </div>
  </div>`,()=>busy);
  d.classList.toggle('bc-edit',edit);
  const el=<T extends HTMLElement=HTMLElement>(sel:string)=>d.querySelector<T>(sel)!;
  const field=(k:string)=>el<HTMLInputElement>('[name='+k+']');
  const start=el<HTMLButtonElement>('[data-start]'),trial=el<HTMLButtonElement>('[data-trial]');
  const msg=(v:string,local=false)=>{el('[role=status]').textContent=v;if(!edit)el('[data-rec]').hidden=!local};
  const release=()=>{generation++;meter?.();meter=undefined;stopTracks(stream);stream=undefined;el<HTMLVideoElement>('video').srcObject=null};
  let polling=0;
  const cancel=()=>{
    clearTimeout(polling);
    if(prepared)void api('POST',path(prepared.id)+'/stop',undefined,true);
    prepared=undefined;release();
  };
  const session=new AbortController();
  d.addEventListener('close',()=>{session.abort();cancel();refresh()},{once:true});
  field('replay').value=s.replay;
  field('record').disabled=!o.budget.video;
  const update=()=>{
    const rec=field('record').checked,pub=field('audience').value==='public';
    el('[data-camera]').inert=busy;
    el<HTMLFieldSetElement>('fieldset').disabled=busy||!!prepared||edit&&!field('enabled').checked;
    field('session').parentElement!.hidden=!rec;
    field('rights').parentElement!.hidden=!pub||edit;
    field('replay').parentElement!.hidden=!rec||!pub;
    el('[data-off]').hidden=rec;
    el('[data-summary]').textContent=[field('audience').selectedOptions[0]?.textContent,txt(rec?'live.recording':'live.offShort'),txt(field('chat').checked?'live.chatOn':'live.chatOff')].join(' · ');
    start.textContent=txt(edit?'live.save':encoder&&!prepared?'live.prepare':'live.start');
    if(edit){start.disabled=busy;return}
    const noMedia=!encoder&&!stream;
    if(limit)msg(txt('live.limit'),true);
    if(!navigator.onLine)msg(txt('live.offline'),true);
    start.disabled=busy||limit||noMedia||!navigator.onLine||(pub&&!field('rights').checked)||(o.notice_required&&!field('notice').checked)||!!prepared&&!prepared.signal;
    trial.hidden=encoder;trial.disabled=busy||limit||noMedia||(o.notice_required&&!field('notice').checked);
    el<HTMLButtonElement>('[data-mode]').disabled=!!prepared||busy;
    field('protocol').disabled=!!prepared||busy;
  };
  async function camera(){
    release();const gen=generation;update();msg('');
    const video=el<HTMLVideoElement>('video');
    try{
      const mic=field('mic').value,cam=field('camera').value;
      const source=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,autoGainControl:false,noiseSuppression:false,...(mic?{deviceId:{exact:mic}}:{})},
        video:audioOnly?false:{width:{ideal:1280,max:1280},height:{ideal:720,max:720},frameRate:{ideal:25,max:30},...(cam?{deviceId:{exact:cam}}:{facingMode:{ideal:front?'user':'environment'}})}});
      if(gen!==generation||!d.open){stopTracks(source);return}
      stream=source;video.srcObject=source;video.hidden=audioOnly;
      const ctx=new AudioContext(),audio=source.getAudioTracks()[0];
      const stop=watchMeter(d,ctx.createMediaStreamSource(source),audio.getSettings().channelCount);
      meter=()=>{stop();void ctx.close()};
      const devices=await navigator.mediaDevices.enumerateDevices();
      if(gen!==generation)return;
      for(const [key,kind,track] of [['mic','audioinput',audio],['camera','videoinput',source.getVideoTracks()[0]]] as const){
        field(key).innerHTML=devices.filter(i=>i.kind===kind).map(i=>`<option value="${esc(i.deviceId)}"${i.deviceId===track?.getSettings().deviceId?' selected':''}>${esc(i.label||txt(key))}</option>`).join('');
      }
    }catch{if(gen===generation)msg(txt('live.denied'),true)}
    if(gen===generation)update();
  }
  window.addEventListener('offline',update,{signal:session.signal});
  window.addEventListener('online',()=>{msg('');update()},{signal:session.signal});
  d.onchange=ev=>{
    const key=(ev.target as HTMLInputElement).name;
    if(key==='record')field('session').checked=field('record').checked&&e.kind==='repetitie';
    if(key==='mic'||key==='camera')void camera();
    update();
  };
  if(!edit){
    el('[data-rec]').onclick=()=>{d.close();nav(recPath(e))};
    el('[data-switch]').onclick=()=>{front=!front;audioOnly=false;field('camera').value='';void camera()};
    el('[data-audio]').onclick=()=>{audioOnly=!audioOnly;el('[data-audio]').textContent=txt(audioOnly?'live.picture':'live.audio');void camera()};
    el('[data-mode]').onclick=()=>{
      encoder=!encoder;el('[data-mode]').textContent=txt(encoder?'live.phone':'live.encoder');
      el('[data-camera]').hidden=encoder;el('[data-encoder]').hidden=!encoder;
      if(encoder){release();msg('');update()}else void camera();
    };
    void camera();
    trial.onclick=()=>void send(true);
  }
  start.onclick=()=>void send(false);
  update();

  async function pollSignal(){
    if(!prepared||!d.open)return;
    const generationAtPoll=generation;
    const r=await api<Status>('GET',path(prepared.id),undefined,true);
    if(!prepared||!d.open||generationAtPoll!==generation)return;
    prepared.signal=r.ok&&r.j.signal;
    el('[data-signal]').textContent=txt(prepared.signal?'live.signal':'live.waiting');
    update();
    polling=window.setTimeout(pollSignal,3000);
  }
  async function showKey(){
    if(!prepared)return;
    const protocol=field('protocol').value;
    const edge=await api('POST',path(prepared.id)+'/ingest',{key:prepared.key,protocol},true);
    if(!prepared||!d.open)return;
    if(!edge.ok){cancel();msg(txt('live.down'),true);return}
    const {server,key}=encoderFields(edge.j.url,protocol);
    const box=el('[data-secret]');box.replaceChildren();
    for(const [label,value] of [['server',server],['key',key]]){
      if(!value)continue;
      const row=document.createElement('label');
      row.innerHTML=`${txt(label)}<input readonly autocomplete="off"><button>${txt('live.copy')}</button>`;
      const input=row.querySelector('input')!;input.value=value;
      row.querySelector('button')!.onclick=async()=>{
        try{await navigator.clipboard.writeText(value);toast(txt('live.copied'))}catch{input.select()}
      };
      box.append(row);
    }
    const reset=document.createElement('button');reset.textContent=txt('live.rotate');box.append(reset);
    reset.onclick=async()=>{
      if(!prepared||busy)return;
      busy=true;generation++;clearTimeout(polling);update();reset.disabled=true;
      const res=await api('POST',path(prepared.id)+'/key',undefined,true);
      if(res.ok&&prepared){prepared.key=res.j.key;prepared.signal=false;await showKey()}else{msg(txt('live.down'));void pollSignal()}
      busy=false;reset.disabled=false;update();
    };
    clearTimeout(polling);void pollSignal();
  }
  async function send(trialRun:boolean){
    if(busy||owner()!==who)return;
    const record=field('record').checked&&!trialRun,aud=field('audience').value;
    const settings={enabled:edit?field('enabled').checked:true,rev:s.rev,audience:aud,record,chat:field('chat').checked,session:record&&field('session').checked,replay:record&&aud==='public'?field('replay').value:'none'};
    busy=true;update();
    try{
      if(edit){
        const res=await api('PUT','/api/live/events/'+e.id,settings,true);
        if(res.ok)d.close();else msg(txt(res.status===409?'live.changed':'live.down'));
        return;
      }
      const old=prepared;
      const {rev,enabled,...values}=settings;
      const res=old?await api('POST',path(old.id)+'/start',undefined,true):await api<Publisher>('POST',base,{
        ...values,event:e.id,trial:trialRun,encoder,device:!!stream&&field('device').checked,preview:encoder,rights:field('rights').checked,notice:!!field('notice')?.checked,
        ...(trialRun?{audience:'band'}:{})},true);
      if(!res.ok){msg(txt(res.status===409?'live.busy':res.status===507?'live.space':res.status===403?'live.restricted':'live.down'),true);return}
      const pub:Publisher=old||res.j;
      if(!d.open||owner()!==who){void api('POST',path(pub.id)+'/stop',undefined,true);return}
      if(encoder&&!old){prepared=pub;await showKey();return}
      prepared=undefined;
      const own=stream;
      stream=undefined;meter?.();meter=undefined;
      const device=own&&field('device').checked&&!trialRun?await recordBroadcast({name:title,broadcast:record?pub.id:undefined,day:e.day,part:e.part,event:e.id,setlist:e.setlist||0},own):undefined;
      if(own&&field('device').checked&&!trialRun&&!device){
        await api('POST',path(pub.id)+'/stop',undefined,true);
        stopTracks(own);void camera();msg(txt('live.deviceFailed'));return;
      }
      d.close();
      pub.event=e.id;
      onAir(pub,own,device,refresh,!!res.j.reconnect);
    }finally{busy=false;if(d.open)update()}
  }
}
