import {api,app,band,esc,nav,owner,toast} from './core.ts';
import {locale,fmtTime} from './i18n.ts';
import {nightKey} from './mediapure.ts';
import {eventName} from './firstday.ts';
import {meterHtml,watchMeter} from './miccheck.ts';
import {recordBroadcast} from './recrecord.ts';
import {icon} from './icons.ts';
import {txt,base,path,sheet,audience,shareButton,wireShare,type Status,type Archive} from './broadcastcontrols.ts';
import {personalAudio} from './broadcastpersonal.ts';
import {encoderFields,liveScope,liveBand} from './broadcastpure.ts';
import {onAir,type Publisher} from './broadcastonair.ts';
import {mountCameras} from './broadcastcamera.ts';
import {kijkButton,kijkLine,wireKijk} from './kijklinks.ts';

type Target={id:number;kind:string;day:string;part:string;place:string;band?:string;slug?:string;setlist?:number};
type Destination={events:Target[];choose:(id:number)=>void};
type Options={
  bands?:number[];events?:Target[];
  settings:{enabled:boolean;audience:string;rev:number;record:boolean;session:boolean;chat:boolean;replay:string};
  budget:{live:boolean;video:boolean;hours:number;seconds:number};
  audiences:Record<string,string>; probation_until?:number; window:boolean;
  dvr_days:number;always:boolean;notice_required:boolean;
  // A night hosted by a person: the host names a co-host among who is going
  // (by answer id); the co-host only starts the stream.
  cohosts?:{id:number;name:string}[];cohost?:number;is_cohost?:boolean;
  watch?:string;
  kijk?:number; // kijklinks of the night that work now (E79), when this person may make them
  moderators?:Candidate[];
};
type Candidate={member:number;name:string;band?:string;role:string;sees:string;picked?:boolean;self?:boolean};
const rank=(a:string)=>({band:1,aanhang:2,hub:3,public:4} as Record<string,number>)[a]||3;
const roles:Record<string,string>={lid:'live.roleLid',invaller:'live.roleInvaller',aanhang:'live.roleAanhang',komt:'live.roleKomt'};
const tick=(key:string,checked=false)=>`<label class="bc-tick"><input type="checkbox" name="${key}"${checked?' checked':''}>${txt(key)}</label>`;
const option=(key:string)=>`<option value="${key}">${txt(key)}</option>`;
const stopTracks=(s?:MediaStream)=>s?.getTracks().forEach(t=>t.stop());
const recPath=(e:Target)=>'/opnames?dag='+e.day+'&event='+e.id+'&microfoon=1';

// Terugkijken on the night (P0-34): each recorded stream the viewer could
// watch, as soon as its video is ready; while it is on its way, a line.
const replayLinks=(list:Archive[])=>{
  const ready=list.filter(a=>a.state==='ready'),more=ready.length>1;
  return ready.map(a=>`<a class="btn pri" data-replay-night href="/live/${a.stream}">${icon('play')} ${txt('livefeed.replay')}${more?' · '+fmtTime(a.started):''}</a>`).join('')+
    (list.some(a=>a.state==='pending')?`<span class="small" data-replay-pending>${txt('live.replayPending')}</span>`:'');
};

export async function mountLive(el:HTMLElement,e:Target&{state:string},host=true){
  if(e.state!=='bevestigd'||app.me?.live_off)return;
  const [all,opt,past]=await Promise.all([api<Status[]>('GET',base,undefined,true),host?api<Options>('GET','/api/live/options?event='+e.id,undefined,true):undefined,
    api<Archive[]>('GET','/api/live/events/'+e.id+'/replays',undefined,true)]);
  if(!el.isConnected)return;
  const replays=past.ok?replayLinks(past.j):'';
  // The night's camera lines (camera link) sit under the block, for whoever may go live.
  const cams=()=>{
    if(!host||!opt?.ok||!opt.j.budget.live)return;
    let slot=el.nextElementSibling as HTMLElement|null;
    if(!slot?.classList.contains('bc-camblock')){slot=Object.assign(document.createElement('div'),{className:'bc-camblock',hidden:true});el.after(slot)}
    void mountCameras(slot,e);
  };
  const active=all.ok&&all.j.find(s=>s.event===e.id);
  // Kijklinks (E79): who watches besides the audience, and where to make one.
  const kijk=(o?:Options)=>o?.kijk===undefined?'':`<p class="small" data-kijk-line>${esc(kijkLine(txt(o.settings.audience),o.kijk))}</p>${kijkButton()}`;
  const scope={scope:'events' as const,id:e.id,day:e.day,title:eventName(e.kind)};
  if(active){
    el.innerHTML=`<a class="btn pri" href="/live/${active.id}">${icon('play')} ${txt('live.watch')}</a>${shareButton(opt?.ok?opt.j.watch:undefined)}${kijk(opt?.ok?opt.j:undefined)}`;
    wireShare(el,eventName(e.kind));
    wireKijk(el,scope,()=>void mountLive(el,e,host));
    el.hidden=false;
    cams();
    return;
  }
  if(!opt?.ok||!opt.j.budget.live){
    if(replays){el.innerHTML=replays;el.hidden=false}
    return;
  }
  cams();
  const o=opt.j,enabled=o.settings.enabled;
  el.hidden=false;
  // A co-host starts the stream the host set up; only the host changes it.
  if(o.is_cohost&&!enabled){el.hidden=true;return}
  el.innerHTML=`${replays}${o.window&&enabled?`<button class="pri" data-bc="open">${icon('video')} ${txt('live.go')}</button>`:enabled?`<span>${txt('live.upcoming')}</span>`:''}
    ${o.is_cohost?`<span class="small" data-cohost-note>${txt('live.cohostYou')}</span>`:`<button class="sm" data-bc="settings">${txt('live.settings')}</button>`}
    ${enabled?shareButton(o.watch):''}${enabled?kijk(o):''}`;
  wireShare(el,eventName(e.kind));
  wireKijk(el,scope,()=>void mountLive(el,e,host));
  const settings=el.querySelector<HTMLButtonElement>('[data-bc=settings]');
  if(settings)settings.onclick=()=>setup(e,o,true,()=>void mountLive(el,e));
  const open=el.querySelector<HTMLButtonElement>('[data-bc=open]');
  if(open)open.onclick=()=>setup(e,o,false,()=>void mountLive(el,e));
}

function setup(e:Target,o:Options,edit:boolean,refresh:()=>void,dest?:Destination){
  const {home,bandEvent,local:localBand,audiences:order}=liveScope(e.id,o.audiences,band(),dest?e.slug||'':undefined);
  const bands=(app.me?.bands||[]).filter(b=>o.bands?.includes(b.id));
  const who=owner(),s=o.settings,limit=o.budget.hours>0&&o.budget.seconds>=o.budget.hours*3600;
  let busy=false,stream:MediaStream|undefined,meter:(()=>void)|undefined,generation=0,encoder=false,front=false,audioOnly=false,prepared:Publisher|undefined;
  const choices=order.map(v=>{
    const reason=o.audiences[v]||(!home&&!edit&&order.indexOf(v)>order.indexOf(s.audience)?txt('live.narrow'):'');
    return `<option value="${v}"${reason?' disabled':''}${v===s.audience&&!reason?' selected':''}>${audience(v)}${reason?' · '+esc(reason):''}</option>`;
  }).join('');
  const destination=home?txt('live.myCard'):[new Date(e.day+'T12:00').toLocaleDateString(locale(),{weekday:'short',day:'numeric',month:'short'}),e.place||eventName(e.kind)].join(' · ');
  const title=(edit?txt('live.settings'):txt('live.go'))+' · '+destination;
  const d=sheet(title,'page',`${dest?`<label class="bc-target">${txt('live.belongs')}<select name="target">
    <option value="0">${txt('live.myCard')}</option>
    ${dest.events.map(v=>`<option value="${v.id}"${v.id===e.id?' selected':''}>${esc([v.band,eventName(v.kind),v.place,txt(v.part==='middag'?'agenda.afternoon':'agenda.evening')].filter(Boolean).join(' · '))}</option>`).join('')}
  </select></label>`:''}<div class="bc-layout">
    <div class="bc-preview" ${edit?'hidden':''}>
      <section data-camera>
        <video playsinline muted autoplay></video>
        <p data-turn class="small">${txt('live.turn')}</p>
        <div class="row"><button data-switch>${txt('live.switch')}</button><button data-audio>${txt('live.audio')}</button></div>
        ${meterHtml()}
        <label>${txt('live.camera')}<select name="camera"></select></label>
        <label>${txt('live.mic')}<select name="mic"></select></label>
        ${tick('device',true)}<p class="small">${txt(localBand?'live.deviceNote':'live.personalAudio')}</p>
      </section>
      <section data-encoder hidden>
        <label>${txt('live.protocol')}<select name="protocol"><option>RTMP</option><option>SRT</option></select></label>
        <p>${txt(home?'live.homeEncoder':'live.encoderNote')}</p><div data-secret></div><p data-signal></p>
      </section>
    </div>
    <div class="bc-fields">
      ${edit?tick('enabled',s.enabled):''}
      <fieldset>
        <label>${txt('live.who')}<select name="audience">${choices}</select></label>
        ${home?`<label hidden>${txt('live.whichBand')}<select name="band"><option value="">${txt('live.pickBand')}</option>
          ${bands.map(b=>`<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>`:''}
        ${o.probation_until?`<small>${txt('live.probation',{date:new Date(o.probation_until*1000).toLocaleDateString(locale())})}</small>`:''}
        ${tick('rights')}${tick('record',s.record&&o.budget.video)}<p class="small">${txt(home?'live.homeRecord':'live.recordNote')}</p>
        <p data-off class="small">${txt('live.off')}</p>
        ${bandEvent?tick('session',s.session):''}
        <label>${txt('live.replay')}<select name="replay">${option('none')}${o.dvr_days===0||o.dvr_days>=30?option('30d'):''}${o.always?option('always'):''}</select></label>
        ${tick('chat',s.chat)}<p class="small">${txt('live.chatNote')}</p>
        ${edit&&o.cohosts?`<label>${txt('live.cohost')}<select name="cohost"${o.cohosts.length?'':' disabled'}><option value="0">${txt(o.cohosts.length?'live.cohostNone':'live.cohostEmpty')}</option>
          ${o.cohosts.map(c=>`<option value="${c.id}"${c.id===o.cohost?' selected':''}>${esc(c.name)}</option>`).join('')}</select></label><p class="small">${txt('live.cohostNote')}</p>`:''}
        ${!edit&&o.notice_required?tick('notice'):''}
      </fieldset>
      ${home&&!edit?`<div class="bc-kijk-home" data-kijk-home-slot>${kijkButton()}</div>`:''}
      ${o.moderators?`<fieldset data-mods><legend>${txt('live.mods')}</legend>
        <p class="small">${txt('live.modsNote')}</p><div data-mod-list></div>
        <p class="small">${txt(bandEvent?'live.modsBand':'live.modsNight')}</p><p class="small" data-mod-status role="status"></p>
      </fieldset>`:''}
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
  const msg=(v:string,local=false)=>{el('[role=status]').textContent=v;if(!edit)el('[data-rec]').hidden=!local||!localBand};
  const release=()=>{generation++;meter?.();meter=undefined;stopTracks(stream);stream=undefined;el<HTMLVideoElement>('video').srcObject=null};
  let polling=0;
  const cancel=()=>{
    clearTimeout(polling);
    if(prepared)void api('POST',path(prepared.id)+'/stop',undefined,true);
    prepared=undefined;release();
  };
  const session=new AbortController();
  let next:number|undefined,onStage=false;
  d.addEventListener('close',()=>{session.abort();cancel();if(dest&&next!==undefined)dest.choose(next);else if(!onStage)refresh()},{once:true});
  field('replay').value=s.replay;
  field('record').disabled=!o.budget.video;
  const update=()=>{
    const rec=field('record').checked,pub=field('audience').value==='public';
    el('[data-camera]').inert=busy;
    el<HTMLFieldSetElement>('fieldset').disabled=busy||!!prepared||edit&&!field('enabled').checked;
    const specific=home&&field('audience').value==='band';
    if(dest)field('target').disabled=busy||!!prepared;
    if(home)field('band').parentElement!.hidden=!specific;
    if(bandEvent)field('session').parentElement!.hidden=!rec;
    field('rights').parentElement!.hidden=!pub||edit;
    field('replay').parentElement!.hidden=!rec||!pub;
    // Kijklinks for the home stream to come (E79): not for Openbaar.
    const kijkSlot=d.querySelector<HTMLElement>('[data-kijk-home-slot]');
    if(kijkSlot)kijkSlot.hidden=pub;
    el('[data-off]').hidden=rec;
    el('[data-summary]').textContent=[el<HTMLSelectElement>(specific?'[name=band]':'[name=audience]').selectedOptions[0]?.textContent,txt(rec?'live.recording':'live.offShort'),txt(field('chat').checked?'live.chatOn':'live.chatOff')].join(' · ');
    start.textContent=txt(edit?'live.save':encoder&&!prepared?'live.prepare':'live.start');
    if(edit){start.disabled=busy;return}
    const noMedia=!encoder&&!stream;
    if(limit)msg(txt('live.limit'),true);
    if(!navigator.onLine)msg(txt('live.offline'),true);
    start.disabled=busy||limit||noMedia||!field('audience').value||specific&&!liveBand(o.bands||[],field('band').value)||!navigator.onLine||(pub&&!field('rights').checked)||(o.notice_required&&!field('notice').checked)||!!prepared&&!prepared.signal;
    trial.hidden=encoder;trial.disabled=busy||limit||noMedia||!field('audience').value||specific&&!liveBand(o.bands||[],field('band').value)||(o.notice_required&&!field('notice').checked);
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
    if(key==='target'&&dest&&!busy&&!prepared){next=Number(field('target').value);d.close();return}
    if(key==='record'&&bandEvent)field('session').checked=field('record').checked&&e.kind==='repetitie';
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
  const kijkSlot=d.querySelector<HTMLElement>('[data-kijk-home-slot]');
  if(kijkSlot)wireKijk(kijkSlot,{scope:'home',id:0,title:txt('live.myCard')});
  moderators();
  update();

  // Picked moderators are saved at once, apart from the settings: a change
  // never stops a running stream and holds from the stream's first second.
  function moderators(){
    const box=d.querySelector<HTMLFieldSetElement>('[data-mods]');
    if(!box||!o.moderators)return;
    let list=o.moderators,saving=false;
    const out=el('[data-mod-status]');
    const draw=()=>{
      const aud=field('audience').value||s.audience,picked=list.filter(c=>c.picked).length;
      el('[data-mod-list]').innerHTML=list.length?list.map(c=>{
        const blind=rank(aud)<rank(c.sees);
        const note=[c.band,txt(roles[c.role]||c.role),c.self?txt('live.modsYou'):'',blind?txt('live.modsCant',{audience:audience(aud)}):''].filter(Boolean).join(' · ');
        return `<label class="bc-tick" data-mod="${c.member}"><input type="checkbox" value="${c.member}"${c.picked?' checked':''}${saving||!c.picked&&(picked>=3||blind)?' disabled':''}>
          <span>${esc(c.name)} <small class="small">${esc(note)}</small></span></label>`;
      }).join(''):`<p class="small">${txt('live.modsEmpty')}</p>`;
      if(!saving)out.textContent=picked>=3?txt('live.modsFull'):picked?txt('live.modsList',{names:list.filter(c=>c.picked).map(c=>c.name).join(', ')}):txt('live.modsNone');
    };
    box.addEventListener('change',async ev=>{
      ev.stopPropagation();
      const input=ev.target as HTMLInputElement;
      if(saving||!input.value)return;
      const want=list.filter(c=>c.picked&&c.member!==+input.value).map(c=>c.member);
      if(input.checked)want.push(+input.value);
      saving=true;out.textContent=txt('live.connecting');draw();
      const res=await api<{moderators:Candidate[]}>('PUT','/api/live/events/'+e.id+'/moderators',{members:want},true);
      saving=false;
      if(res.ok){list=o.moderators=res.j.moderators;draw()}
      else{draw();out.textContent=txt(res.status===409?'live.modsFull':'live.down')}
    });
    field('audience').addEventListener('change',draw,{signal:session.signal});
    draw();
  }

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
    const record=field('record').checked,aud=field('audience').value;
    const settings={enabled:edit?field('enabled').checked:true,rev:s.rev,audience:aud,record,chat:field('chat').checked,session:bandEvent&&record&&field('session').checked,replay:record&&aud==='public'?field('replay').value:'none'};
    busy=true;update();
    try{
      if(edit){
        const cohost=d.querySelector<HTMLSelectElement>('[name=cohost]');
        const res=await api('PUT','/api/live/events/'+e.id,cohost?{...settings,cohost:Number(cohost.value)}:settings,true);
        if(res.ok){if(dest&&settings.enabled)next=e.id;d.close()}else msg(txt(res.status===409?'live.changed':'live.down'));
        return;
      }
      const old=prepared;
      const {rev,enabled,...values}=settings;
      const request={...values,event:e.id,band:home&&aud==='band'?liveBand(o.bands||[],field('band').value):0,
        encoder,device:localBand&&!!stream&&field('device').checked,preview:encoder,rights:field('rights').checked,notice:!!field('notice')?.checked};
      const res=old?await api('POST',path(old.id)+'/start',undefined,true):await api<Publisher>('POST',base,trialRun?
        {trial:true,event:e.id,audience:bandEvent?'band':'hub',notice:request.notice}:request,true);
      if(!res.ok){msg(txt(res.status===409?'live.busy':res.status===507?'live.space':res.status===403?'live.restricted':'live.down'),true);return}
      const pub:Publisher=old||res.j;
      if(!d.open||owner()!==who){void api('POST',path(pub.id)+'/stop',undefined,true);return}
      if(encoder&&!old){prepared=pub;await showKey();return}
      prepared=undefined;
      const own=stream;
      stream=undefined;meter?.();meter=undefined;
      const capture=own&&field('device').checked?()=>localBand
        ?recordBroadcast({name:title,broadcast:record?pub.id:undefined,day:e.day,part:e.part,event:e.id,setlist:e.setlist||0},own)
        :personalAudio(own,title):undefined;
      const device=trialRun?undefined:await capture?.();
      if(!trialRun&&capture&&!device){
        await api('POST',path(pub.id)+'/stop',undefined,true);
        stopTracks(own);void camera();msg(txt('live.deviceFailed'));return;
      }
      onStage=true;d.close();
      pub.event=e.id;
      onAir(pub,own,device,refresh,!!res.j.reconnect,{
        title:destination,night:bandEvent?nightKey(e.day,e.part,e.id):'',slug:bandEvent&&!localBand?e.slug:'',session:settings.session,replay:settings.replay
      },trialRun?{request,capture,summary:el('[data-summary]').textContent||''}:undefined);
    }finally{busy=false;if(d.open)update()}
  }
}

// The same start sheet serves a musician and today's events. Reload the
// event limits on every switch, including immediately after enabling one.
function chooseTarget(o:Options,refresh:()=>void){
  const who=owner();
  const events=o.events||[];
  const dest:Destination={events,choose:async id=>{
    if(owner()!==who)return;
    if(!id){
      setup({id:0,day:'',kind:'',place:'',part:''},o,false,refresh,dest);
      return;
    }
    const e=events.find(v=>v.id===id);
    if(!e)return;
    const r=await api<Options>('GET','/api/live/options?event='+id,undefined,true);
    if(owner()!==who)return;
    if(!r.ok||!r.j.window||!r.j.budget.live){toast(txt('live.restricted'));refresh();return}
    setup(e,r.j,!r.j.settings.enabled,refresh,dest);
  }};
  dest.choose(0);
}

// Card and Scene entries are projections of the same access-checked list.
// Never guess visibility from membership, a follow switch or cached notices.
const mounts=new WeakMap<HTMLElement,object>();
function watchLive(slot:HTMLElement,render:(streams:Status[])=>void){
  const token={},who=owner(),account=app.me?.account;
  mounts.set(slot,token);
  const current=()=>mounts.get(slot)===token&&slot.isConnected&&owner()===who&&account===app.me?.account;
  const poll=async(first=false)=>{
    if(!current())return;
    if(first||!document.hidden&&slot.closest('.view')?.classList.contains('active')){
      const res=await api<Status[]>('GET',base,undefined,true);
      if(!current())return;
      render(res.ok?res.j.filter(s=>s.card&&!s.event&&s.state==='live'):[]);
      if(res.status===404)return;
    }
    window.setTimeout(()=>void poll(),30000);
  };
  void poll(true);
}
export function mountCardLive(slot:HTMLElement,mine:boolean,card?:number,visible=true){
  mounts.delete(slot);
  slot.hidden=true;slot.replaceChildren();
  if(!visible||app.me?.live_off)return;
  const refresh=()=>{if(slot.isConnected&&mounts.get(slot)===token)mountCardLive(slot,mine,card)};
  let button:HTMLButtonElement|undefined,current=0;
  if(mine){
    button=document.createElement('button');
    button.type='button';button.className='pri';button.dataset.bc='open';
    button.innerHTML=icon('video')+' '+txt('live.go');
    button.disabled=true;
    const open=button;
    void api<Options>('GET','/api/live/options',undefined,true).then(r=>{
      if(!r.ok||!r.j.budget.live||!slot.isConnected)return;
      open.disabled=false;
      open.onclick=()=>chooseTarget(r.j,refresh);
      if(!current&&slot.contains(open))slot.hidden=false;
    });
  }
  watchLive(slot,streams=>{
    const live=streams.find(s=>mine?s.owner:s.card===card);
    if(live){
      if(current===live.id)return;
      current=live.id;
      slot.innerHTML=`<a class="btn pri" href="/live/${live.id}">${icon('play')} ${txt('live.watch')} · ${txt('live.look')}</a>`;
      slot.hidden=false;
    }else{
      current=0;
      if(button){if(!slot.contains(button))slot.replaceChildren(button);slot.hidden=button.disabled}
      else{slot.replaceChildren();slot.hidden=true}
    }
  });
  const token=mounts.get(slot);
}
