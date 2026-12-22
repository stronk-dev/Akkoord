import {api,owner,toast} from './core.ts';
import {afterBroadcast,type Destination,type Recorder} from './broadcastafter.ts';
import {icon} from './icons.ts';
import {mountBroadcastChat} from './broadcastchat.ts';
import {txt,path,sheet,mark,clip,hold,shareButton,wireShare,type Status} from './broadcastcontrols.ts';
import {kijkButton,wireKijk} from './kijklinks.ts';
import {clock,retryDelay} from './broadcastpure.ts';
import {connectPeer,health} from './broadcastrtc.ts';

export interface Publisher {event?:number;id:number;key:string;audience:string;record:boolean;trial:boolean;chat:boolean;signal?:boolean}

type Trial = {
  request:{audience:string;rights:boolean};
  summary:string;
  capture?:()=>Promise<Recorder|undefined>;
};

export function onAir(pub:Publisher,source:MediaStream|undefined,device:Recorder|undefined,refresh:()=>void,reconnect:boolean,destination:Destination,trial?:Trial){
  const who=owner(),url=path(pub.id);
  let stopped=false,closing=false,promoting=false,attempt=0,offset=0,status:Status|undefined,pc:RTCPeerConnection|undefined;
  let wake:any,battery:any,retry=0,pollTimer=0,rtc=new AbortController(),inspect:ReturnType<typeof health>|undefined;
  const lifecycle=new AbortController(),signal=lifecycle.signal;
  const d=sheet(txt(pub.trial?'live.trial':'live.go'),'page',`<div class="bc-stage">
    <div class="bc-main">
      <div class="bc-stat"><b data-live></b><time></time><span data-count></span><span data-quality></span>
        <span data-recording hidden>${txt('live.recording')}</span><span data-local></span></div>
      <div class="bc-screen"><video autoplay muted playsinline></video><span data-cover></span></div>
      <div><div data-trial-plan hidden><b></b>
        <label class="bc-tick" hidden><input type="checkbox">${txt('live.rights')}</label></div>
        <div role="status" data-info></div></div><div data-battery></div><div data-budget></div>
    </div>
    <aside class="bc-chat"></aside>
    <div class="bc-keys">
      <button data-promote class="pri" hidden disabled>${txt('live.promote')}</button>
      <button data-mark>${icon('flag')} ${txt('live.mark')}</button>
      <button data-clip>${txt('live.clip')}</button>
      <button data-audio>${txt('live.audio')}</button>
      <span data-share-slot></span>
      <button data-stop>${txt('live.stop')}</button>
    </div></div>`,()=>true);
  d.classList.add('bc-air');
  const get=(sel:string)=>d.querySelector<HTMLElement>(sel)!;
  const btn=(name:string)=>d.querySelector<HTMLButtonElement>('[data-'+name+']')!;
  const info=(key:string,params?:Record<string,string|number>)=>get('[data-info]').textContent=key?txt(key,params):'';
  let chat=pub.trial?()=>{}:mountBroadcastChat(get('.bc-chat'),pub.id,true,pub.chat);
  const plan=get('[data-trial-plan]'),rights=plan.querySelector('input')!;
  if(trial){
    get('.bc-chat').hidden=true;
    plan.hidden=false;
    plan.querySelector('b')!.textContent=txt('live.promoteTo')+' '+trial.summary;
    rights.checked=trial.request.rights;
    rights.parentElement!.hidden=trial.request.audience!=='public';
    rights.onchange=()=>draw();
  }
  const video=d.querySelector('video')!;
  video.srcObject=source??null;
  const localMessage=get('[data-info]');
  localMessage.textContent=txt('live.hold');
  const audio=()=>!source?.getVideoTracks().some(t=>t.readyState==='live');
  const audioState=()=>{
    btn('audio').hidden=!source;
    btn('audio').textContent=txt(audio()?'live.picture':'live.audio');
    get('[data-cover]').textContent=source?audio()?txt('live.audio'):'':txt(reconnect?'live.encoderReconnect':'live.encoderRunning');
  };
  audioState();
  const now=()=>Date.now()+offset;
  const draw=()=>{
    const active=status?.state==='live';
    get('[data-live]').textContent=txt(promoting?'live.connecting':pub.trial?'live.trial':active?'live.live':'live.connecting');
    get('[data-recording]').hidden=!pub.record;
    btn('promote').hidden=!pub.trial;
    btn('promote').disabled=promoting||closing||!active||pc?.connectionState!=='connected'||trial?.request.audience==='public'&&!rights.checked;
    rights.disabled=promoting;
    get('time').textContent=clock(status?.started?now()/1000-status.started:0);
    get('[data-count]').textContent=active&&status?.viewers!==undefined?txt('live.count',{n:status.viewers}):'';
    get('[data-local]').textContent=device?txt(device.active()?'live.localOn':'live.localOff'):'';
    btn('clip').hidden=!pub.record;btn('clip').disabled=!status?.moments;
    btn('mark').hidden=!pub.record&&!device?.mark;btn('mark').disabled=pub.record?!status?.moments:!device?.active();
    if(battery)get('[data-battery]').textContent=battery.level<.2&&!battery.charging?txt('live.battery',{n:Math.round(battery.level*100)}):'';
    const b=status?.budget;
    if(b?.hours)get('[data-budget]').textContent=b.hours*3600-b.seconds<=600?txt('live.remaining',{n:Math.max(0,Math.ceil((b.hours*3600-b.seconds)/60))}):'';
  };
  const clean=()=>{
    if(stopped)return;
    stopped=true;clearTimeout(retry);clearTimeout(pollTimer);clearInterval(tick);
    lifecycle.abort();rtc.abort();chat();void wake?.release();
    device?.stop();source?.getTracks().forEach(t=>t.stop());video.srcObject=null;
    pub.key='';d.close();refresh();
  };
  const ended=()=>{
    if(stopped)return;
    clean();
    if(owner()!==who||pub.trial){toast(txt('live.ended'));return}
    afterBroadcast(pub,destination,device,status,now());
  };
  const finish=async()=>{
    if(closing||stopped)return;
    closing=true;
    // Stop sending immediately. If offline, keep the stop control available
    // until the service confirms closure. Never reconnect in the meantime.
    clearTimeout(retry);rtc.abort();source?.getTracks().forEach(t=>t.stop());device?.stop();
    info('live.stopping');
    const r=await api('POST',url+'/stop',undefined,true);
    if(!r.ok&&r.status!==404){closing=false;info('live.stopFailed');return}
    ended();
  };
  const promoted=async(live:Status)=>{
    if(!trial||!pub.trial||closing||stopped)return;
    promoting=false;
    pub.trial=false;pub.audience=live.audience;pub.record=live.record;pub.chat=live.chat;
    status=live;offset=live.now-Date.now();
    plan.hidden=true;
    chat=mountBroadcastChat(get('.bc-chat'),pub.id,true,pub.chat);
    info('live.hold');draw();
    if(trial.capture){
      device=await trial.capture();
      if(stopped||closing){device?.stop();return}
      if(!device){toast(txt('live.deviceFailed'));void finish();return}
      draw();
    }
  };
  btn('promote').onclick=async()=>{
    if(!trial||!pub.trial||promoting||closing||stopped||owner()!==who)return;
    promoting=true;draw();
    const res=await api<Status>('POST',url+'/start',{...trial.request,rights:rights.checked},true);
    if(stopped||closing||!pub.trial)return;
    if(res.ok){await promoted(res.j);return}
    // An ambiguous response may mean the audience is already watching.
    // The owner poll will confirm the transition or the durable stop.
    if(!res.status||res.status>=500){info('live.down');void finish();return}
    promoting=false;info(res.status===403?'live.restricted':'live.changed');draw();
  };
  const tick=window.setInterval(draw,1000);
  draw();
  hold(btn('stop'),()=>void finish());
  btn('mark').onclick=()=>{
    if(status?.moments)void mark(status,now(),btn('mark'));else device?.mark?.(btn('mark'));
  };
  btn('clip').onclick=()=>{if(status?.moments)clip(status,now())};
  btn('audio').onclick=async()=>{
    if(!source||closing||stopped)return;
    const track=source.getVideoTracks()[0];
    const sender=pc?.getSenders().find(s=>s.track?.kind==='video');
    if(track&&track.readyState==='live'){
      source.removeTrack(track);track.stop();
      await sender?.replaceTrack(null).catch(()=>{});
    }else{
      try{
        const stream=await navigator.mediaDevices.getUserMedia({video:{width:{max:1280},height:{max:720},frameRate:{max:30}}});
        const cam=stream.getVideoTracks()[0];
        if(stopped||closing){cam.stop();return}
        source.addTrack(cam);
        const idle=pc?.getSenders().find(s=>!s.track);
        if(idle)await idle.replaceTrack(cam);else void publish();
      }catch{info('live.denied')}
    }
    audioState();
  };
  d.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.repeat||(e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable],[role=menu]'))return;
    const name=({m:'mark',f:'clip',a:'audio'} as Record<string,string>)[e.key.toLowerCase()];
    if(name&&!btn(name).hidden){e.preventDefault();btn(name).click()}
  });
  const schedule=()=>{
    if(stopped||closing||retry||rtc.signal.aborted)return;
    rtc.abort();
    const wait=retryDelay(attempt++);
    get('[data-quality]').textContent=txt('live.lost');
    info('live.retry',{n:wait});
    retry=window.setTimeout(()=>{retry=0;void publish()},wait*1000);
  };
  async function publish(){
    if(!source||closing||stopped)return;
    rtc.abort();rtc=new AbortController();const current=rtc.signal;
    pc=undefined;inspect=undefined;
    try{
      const r=await api('POST',url+'/ingest',{protocol:'WHIP',key:pub.key},true);
      if(current.aborted)return;
      if(!r.ok)throw Error();
      const session=await connectPeer(r.j.url,current,source);
      if(current.aborted)return;
      pc=session.pc;inspect=health(pc);
      pc.onconnectionstatechange=()=>{
        if(current.aborted)return;
        if(pc?.connectionState==='connected'){attempt=0;info('')}
        if(pc?.connectionState==='failed'||pc?.connectionState==='disconnected')schedule();
      };
    }catch{if(!current.aborted)schedule()}
  }
  async function poll(){
    if(stopped)return;
    if(owner()!==who){clean();return}
    const r=await api<Status>('GET',url,undefined,true);
    if(stopped||closing)return;
    if(r.status===404||r.status===401){clean();toast(txt('live.ended'));return}
    if(r.ok&&['stopping','ended'].includes(r.j.state)){ended();return}
    if(!r.ok){info(navigator.onLine?'live.down':'live.offline')}
    else if(r.j.trial!==true||pub.trial){
      if(r.j.trial===false&&pub.trial)await promoted(r.j);
      if(stopped||closing)return;
      status=r.j;offset=r.j.now-Date.now();
      // Link delen: the night's or card's watch link, once the server has it.
      const slot=get('[data-share-slot]');
      if(!pub.trial&&!r.j.trial&&r.j.link&&!slot.firstChild){
        // Kijklinks (E79) for a stream that is not Openbaar.
        slot.innerHTML=shareButton(r.j.link)+(r.j.audience!=='public'?kijkButton():'');
        wireShare(slot,destination.title);
        wireKijk(slot,r.j.event?{scope:'events',id:r.j.event,title:destination.title}:{scope:'streams',id:r.j.id,title:destination.title});
      }
      if(status.state==='interrupted'&&!retry&&source)schedule();
      if(status.state==='live'&&reconnect&&!source){reconnect=false;audioState()}
      if(inspect&&!retry){
        const weak=await inspect(audio()).catch(()=>true);
        get('[data-quality]').textContent=txt(weak?'live.weak':'live.good');
      }
      draw();
    }
    if(!stopped)pollTimer=window.setTimeout(poll,5000);
  }
  async function lock(){
    if(stopped||document.hidden||wake&&!wake.released)return;
    try{
      const w=await (navigator as any).wakeLock?.request('screen');
      if(stopped)void w?.release();else wake=w;
    }catch{}
  }
  document.addEventListener('visibilitychange',()=>{
    void lock();
    if(!document.hidden&&source?.getVideoTracks()[0]?.readyState==='ended'){audioState();info('live.cameraLost')}
  },{signal});
  window.addEventListener('pagehide',()=>{
    if(stopped)return;
    void fetch(url+'/stop',{method:'POST',headers:{'X-Akkoord':'1','X-Akkoord-Owner':who},keepalive:true}).catch(()=>{});
    clean();
  },{signal});
  void (navigator as any).getBattery?.().then((b:any)=>battery=b).catch(()=>{});
  void lock();void publish();void poll();
}
