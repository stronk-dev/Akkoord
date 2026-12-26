import { PHONE } from './widths.ts';
import {$,api,app,esc,on,owner,modal,toast} from './core.ts';
import {icon} from './icons.ts';
import {txt,path,mark,clip,shareButton,wireShare,type Status,type Archive} from './broadcastcontrols.ts';
import {mountBroadcastChat} from './broadcastchat.ts';
import {clock,mediaPositionURL,partAt,type Part} from './broadcastpure.ts';
import {connectPeer} from './broadcastrtc.ts';
import {nativeHLS,fwMediaURL} from './fwhls.ts';
import {beginFollow,closePlayer,following,tickFollow,updateFollow,type PlayAlong} from './recplayer.ts';
import {fmtTime} from './i18n.ts';
import {followButton} from './volgen.ts';
import {BROADCAST_CSS} from './broadcaststyle.ts';
import {cameraStrip} from './broadcastcamera.ts';

type ViewerStatus=Status&{
  archive?:Archive;
  camera?:string; can_hint?:boolean;
  follow?:{kind:'card'|'band',id:number,following:boolean};
  watch?:string; stopped?:number; until?:number;
  set_paused?:string; // a shared evening: this band's set is not streamed to you
};
type Grant=Status&{parts?:Part[];url:string;token:string;expires:number};
let viewing:ReturnType<typeof viewer>|undefined;
export function initBroadcasts(){
  $('vAfspraak').after(Object.assign(document.createElement('div'),{id:'vLive',className:'view'}));
  document.head.append(Object.assign(document.createElement('style'),{textContent:BROADCAST_CSS}));
  on('me',()=>{if(viewing?.who!==owner())viewing?.destroy()});
}
export function broadcastRoute(id:number|null){
  if(viewing&&(viewing.who!==owner()||id&&id!==viewing.id||!app.me))viewing.destroy();
  if(!id||!app.me){viewing?.dock(true);return}
  document.title=txt('live.watch')+' · Akkoord';
  if(!viewing)viewing=viewer(id);
  viewing.dock(false);
}

function viewer(id:number){
  const root=$('vLive'),url=path(id),who=owner();
  root.innerHTML=`<div class="bc-stage">
    <article class="bc-main">
      <div class="row"><h2></h2><span data-channel hidden></span><span data-share></span><button data-emergency hidden>${txt('livepub.stop')}</button></div>
      <div class="bc-screen"><video playsinline></video><span data-cover role="status"></span></div>
      <div data-controls hidden>
        <div class="row"><button data-play></button><button data-unmute>${txt('live.sound')}</button>
          <label>${txt('live.quality')} <select data-quality><option value="auto">${txt('live.automatic')}</option><option value="audio">${txt('live.audio')}</option></select></label>
          <button data-audio>${txt('live.audio')}</button><button data-full>${txt('live.full')}</button>
        </div>
        <div data-seek>
          <input type="range" min="0" step="1" value="0" aria-label="${txt('live.position')}">
          <div class="row"><button data-back>−30 s</button><button data-first>${txt('live.first')}</button>
            <button data-edge>${txt('live.edge')}</button><span data-distance></span></div>
        </div>
        <p data-off class="small">${txt('live.cannotSeek')}</p>
        <div data-moments class="row"><button data-mark>${txt('live.mark')}</button><button data-clip>${txt('live.clip')}</button></div>
      </div>
      <div><p data-title class="small"></p><div data-camera hidden></div><span data-after class="row"></span><p data-members class="small" hidden></p></div>
    </article>
    <aside class="bc-chat"></aside>
  </div>`;
  const get=(sel:string)=>root.querySelector<HTMLElement>(sel)!;
  const btn=(name:string)=>root.querySelector<HTMLButtonElement>('[data-'+name+']')!;
  const video=root.querySelector('video')!,slider=root.querySelector('input')!;
  const quality=root.querySelector<HTMLSelectElement>('[data-quality]')!;
  const channel=get('[data-channel]');
  let finishing=0;
  video.muted=true;
  const emergency=btn('emergency');
  emergency.onclick=async()=>{
    if(emergency.disabled||!status?.can_stop||dead)return;
    emergency.disabled=true;
    try{
      if(!await modal({title:txt('livepub.stopAsk'),ok:txt('livepub.stop'),icon:'warn'})||dead||ended||who!==owner())return;
      const r=await api('POST',path(id)+'/stop',undefined,true);
      if(!r.ok){toast(txt('live.stopFailed'));return}
      emergency.hidden=true;stopMedia();message('live.ended');
    }finally{emergency.disabled=false}
  };
  const message=(key:string,params?:Record<string,string|number>)=>{get('[data-cover]').textContent=key?txt(key,params):''};
  let sawLive=false,hidden=false,ended=false,dead=false,audio=false,paused=false,drag=false,connecting=false,live=false;
  let status:Status|undefined,grant:Grant|undefined,chat:(()=>void)|undefined;
  let offset=0,anchor=0,startTime=0,part=0,pausedAt=0,retryAt=0,timer=0,current=new AbortController();
  let deadline=0;
  const edge=()=>Math.floor((Date.now()+offset)/1000);
  const position=()=>Math.min(edge(),paused?pausedAt:anchor+Math.max(0,video.currentTime-startTime));
  const elapsed=()=>Math.max(0,position()-(status?.started||edge()));
  const title=()=>status?.title||txt('live.live');
  const stopMedia=()=>{
    current.abort();clearTimeout(deadline);connecting=false;video.onended=video.onerror=video.onplaying=video.onwaiting=video.onloadedmetadata=null;
    video.pause();video.srcObject=null;video.removeAttribute('src');video.load();
    grant=undefined;live=false;
  };
  const dispose=()=>{
    if(dead)return;
    dead=true;clearTimeout(timer);clearInterval(tick);stopMedia();chat?.();root.replaceChildren();viewing=undefined;
  };
  const destroy=()=>{if(following()===control)closePlayer();else dispose()};
  const dock=(value:boolean)=>{
    if(hidden===value)return;
    if(value&&(ended||!live||paused||video.muted)){destroy();return}
    hidden=value;
    if(following()===control)updateFollow(title(),0,[]);
    if(!audio&&live)void tune(position());
  };
  const control:PlayAlong={
    livePage:()=>({id,hidden:!hidden,returnLabel:txt('live.return')}),
    bandSlot:()=>undefined,clickContext:()=>null,waveforms:()=>[],time:elapsed,
    playing:()=>!paused&&!video.paused,play:()=>void resume(),pause:()=>pause(),
    seek:t=>{if(status?.record)void tune(status.started+t)},setLoop:()=>{},loop:()=>null,
    speed:()=>1,volume:()=>'',source:()=>txt('live.live'),destroy:dispose,
  };
  const pause=()=>{if(paused)return;pausedAt=position();paused=true;video.pause();draw()};
  const resume=async()=>{
    if(!paused)return;
    paused=false;
    if(status?.record)await tune(pausedAt);else await video.play().catch(()=>{paused=true});
    draw();
  };
  function draw(){
    if(!status||dead||ended)return;
    const pos=position(),len=Math.max(0,edge()-status.started),behind=Math.max(0,Math.floor(edge()-pos));
    if(!drag){slider.max=String(len);slider.value=String(elapsed())}
    get('[data-distance]').textContent=behind>2?txt('live.behind',{time:clock(behind)}):txt('live.live');
    btn('edge').hidden=behind<=2;
    btn('play').textContent=txt(paused?'live.play':'live.pause');
    quality.value=audio?'audio':'auto';
    if(video.videoHeight)quality.options[0].textContent=txt('live.automatic')+' · '+video.videoHeight+'p';
    btn('audio').textContent=txt(audio?'live.picture':'live.audio');
    btn('unmute').hidden=!video.muted;
    get('[data-seek]').hidden=!status.record;get('[data-off]').hidden=status.record;
    get('[data-moments]').hidden=!status.moments;
    if(following()===control)tickFollow();
  }
  async function tune(target?:number,forcePart?:Part|null,useHLS=nativeHLS(video),hideOnly=false):Promise<void>{
    if(!status||dead||ended||status.state!=='live')return;
    const when=status.record&&target!==undefined?Math.max(status.started,Math.min(edge(),target)):edge();
    const piece=forcePart===undefined?partAt(grant?.parts||[],when,edge()):forcePart;
    // How far behind live the viewer asked to be, measured at the tap: the grant below takes a
    // moment, and the live edge moving on meanwhile must not turn "live" into a second behind it.
    const behind=Math.max(0,edge()-when);
    const selectedAudio=(audio||hidden)&&!hideOnly;
    const protocol=useHLS?'HLS':'WHEP';
    stopMedia();
    if(!useHLS&&typeof RTCPeerConnection==='undefined'){
      retryAt=Infinity;message('live.unsupported');return;
    }
    current=new AbortController();const signal=current.signal;
    connecting=true;message('live.connecting');
    deadline=window.setTimeout(failed,25000);
    const r=await api<Grant>('POST',url+'/play?protocol='+protocol+(piece?'&part='+piece.id:''),undefined,true);
    if(signal.aborted)return;
    if(!r.ok){
      if(r.status===404&&piece)return tune(when,null,useHLS,hideOnly);
      if(r.status===404||r.status===401){
        stopMedia();message('live.deniedWatch');retryAt=Date.now()+5000;return;
      }
      if(useHLS)return tune(when,piece,false,hideOnly);
      return failed();
    }
    // A recording may become playable between joining and the first seek.
    // Use the fresh manifest to request its own grant before opening the
    // media edge. A forced part or an explicit fallback never recurses.
    if(target!==undefined && forcePart===undefined && behind>1){
      const ready=partAt(r.j.parts||[],when,edge());
      if(ready && ready.id!==piece?.id)return tune(when,ready,useHLS,hideOnly);
    }
    const signed=fwMediaURL(r.j.url,r.j.token);
    if(!signed)return failed();
    grant=r.j;part=piece?.id||0;
    const src=mediaPositionURL(signed,piece?Math.max(0,when-piece.at):behind,!!piece,selectedAudio);
    const fallback=()=>{
      if(signal.aborted)return;
      if(useHLS)void tune(when,piece,false,hideOnly);
      else if(selectedAudio)void tune(when,piece,false,true);
      else failed();
    };
    video.onerror=fallback;
    video.onwaiting=()=>message('live.weak');
    video.onplaying=()=>{
      if(signal.aborted)return;
      clearTimeout(deadline);connecting=false;live=true;retryAt=0;
      message(hideOnly?'live.hidden':selectedAudio?'live.audio':'');
    };
    video.onended=()=>{
      if(!part)return failed();
      const parts=grant?.parts||[],next=parts[parts.findIndex(p=>p.id===part)+1];
      void tune(next?.at??position(),next??null);
    };
    video.classList.toggle('bc-hidden',audio||hidden);
    try{
      if(useHLS)video.src=src;
      else{
        const {pc,remote}=await connectPeer(src,signal,undefined,selectedAudio);
        if(signal.aborted)return;
        pc.onconnectionstatechange=()=>{if(pc.connectionState==='failed'||pc.connectionState==='disconnected')fallback()};
        video.srcObject=remote;
      }
      anchor=when;startTime=0;
      video.onloadedmetadata=()=>{
        if(signal.aborted||!useHLS||!video.seekable.length)return;
        const end=video.seekable.end(video.seekable.length-1);
        const point=piece?when-piece.at:end-behind;
        if(point>=video.seekable.start(0)&&point<end)video.currentTime=point;
        startTime=video.currentTime;
      };
      if(!paused){
        try{await video.play()}catch{if(!signal.aborted){video.muted=true;await video.play()}}
      }else{clearTimeout(deadline);live=true;connecting=false;message('live.pause')}
    }catch{fallback()}
    if(!signal.aborted)draw();
  }
  function failed(){
    stopMedia();retryAt=Date.now()+60000;message(navigator.onLine?'live.watchDown':'live.offline');
  }
  function jump(at:number){
    if(!status?.record)return;
    paused=false;void tune(at);
  }
  btn('back').onclick=()=>jump(position()-30);
  btn('first').onclick=()=>jump(status!.started);
  btn('edge').onclick=()=>jump(edge());
  slider.oninput=()=>drag=true;
  slider.onchange=()=>{drag=false;jump(status!.started+Number(slider.value))};
  slider.onblur=()=>drag=false;
  btn('unmute').onclick=()=>{video.muted=false;void video.play().catch(()=>{paused=true});paused=false;draw()};
  btn('play').onclick=()=>paused?void resume():pause();
  quality.onchange=()=>{audio=quality.value==='audio';void tune(position())};
  btn('audio').onclick=()=>{audio=!audio;void tune(position())};
  btn('full').onclick=()=>void get('.bc-screen').requestFullscreen?.().catch(()=>{});
  btn('mark').onclick=()=>{if(status?.moments)void mark(status,position()*1000,btn('mark'))};
  btn('clip').onclick=()=>{if(status?.moments)clip(status,position()*1000)};
  const tick=window.setInterval(draw,1000);
  // Terugkijken (P0-34): the night's recorded stream for whoever could watch
  // it within the band, played from the streamer's tray through the stream's
  // own route while the video stays there. The streamer can withdraw it.
  function archive(a:Archive){
    const after=get('[data-after]'),line=get('[data-members]');
    if(a.state==='ready'){
      get('[data-cover]').textContent=(a.stopped?txt('live.endedAt',{time:fmtTime(a.stopped)})+' · ':'')+txt('live.replayReady');
      if(a.poster&&!video.src)video.poster=url+'/archive/file?v=p';
      if(!after.querySelector('[data-archive]')){
        // Opened to watch back: load it at once and try to start it; where
        // the browser holds back sound, the Terugkijken button starts it.
        // A viewer who watched it live is not surprised by a restart: the
        // button waits for them.
        const b=document.createElement('button');
        b.className='pri';b.dataset.archive='';b.innerHTML=icon('play')+' '+esc(txt('livefeed.replay'));
        const start=()=>{
          b.hidden=true;
          if(!video.getAttribute('src')){
            stopMedia();
            video.controls=true;video.muted=false;video.classList.remove('bc-hidden');
            video.src=url+'/archive/file?v='+(a.low&&matchMedia(PHONE).matches?'z':'s');
            video.onplaying=()=>{b.hidden=true;message('')};
          }
          void video.play().catch(()=>{b.hidden=false});
        };
        b.onclick=start;
        after.prepend(b);
        if(!sawLive)start();
      }
    }
    if(a.members===undefined){line.hidden=true;return}
    // The streamer's own switch; the video stays in their tray either way.
    line.hidden=false;
    line.innerHTML=`${esc(txt(a.members?(a.audience==='band'?'live.replayBand':'live.replayAanhang'):'live.replayWithdrawn'))} <button type="button" class="sm" data-members-switch>${esc(txt(a.members?'live.replayWithdraw':'live.replayRestore'))}</button>`;
    const b=line.querySelector<HTMLButtonElement>('button')!;
    b.onclick=async()=>{
      b.disabled=true;
      const r=await api<Archive>('PUT',url+'/archive',{members:!a.members},true);
      if(dead)return;
      if(!r.ok){b.disabled=false;toast(txt('live.replaySwitchFailed'));return}
      toast(txt(r.j.members?'live.replayRestored':'live.replayWithdrawnToast'));
      archive(r.j);
    };
  }
  // A finished stream: public replay, the band's Terugkijken, still on its
  // way, withdrawn or nothing. Derived from the server on every poll.
  function finished(s:ViewerStatus|undefined,a:Archive|undefined){
    const replay=s?.watch&&/^\/kijken\/[0-9a-f]{32}$/.test(s.watch);
    if(s&&replay&&s.stopped){
      const days=Math.ceil(((s.until||0)-s.now/1000)/86400);
      const term=!s.until?txt('live.kept'):days<=1?txt('live.lastDay'):txt('live.untilDays',{n:days});
      get('[data-cover]').textContent=txt('live.endedAt',{time:fmtTime(s.stopped)})+' · '+term;
      const link=document.createElement('a');
      link.href=s.watch!;link.dataset.replay='';link.className='btn pri';link.textContent=txt('livefeed.replay');
      get('[data-after]').replaceChildren(link);
      if(a)archive({...a,state:'none'});
      return true;
    }
    if(a?.state==='ready'){archive(a);return true}
    if(a)archive(a);
    if(a?.state==='pending'){message('live.endedRecorded');timer=window.setTimeout(poll,10000);return false}
    if(a?.state==='off'){message('live.replayOff');return true}
    if(a?.state==='none'&&!s?.watch){message('live.ended');if(s?.state!=='stopping')return true}
    else message(s?.record&&!replay?'live.endedRecorded':'live.ended');
    if(s&&(s.state==='stopping'||s.audience==='public'&&s.record)&&finishing++<10){
      timer=window.setTimeout(poll,3000);return false;
    }
    return true;
  }
  async function poll(){
    clearTimeout(timer);
    if(dead||ended)return;
    if(who!==owner()){destroy();return}
    const r=await api<ViewerStatus>('GET',url,undefined,true);
    if(dead||ended)return;
    if(!r.ok){
      stopMedia();get('[data-controls]').hidden=true;
      if([401,403,404].includes(r.status)){
        // The live connector may be off by now: a local archive still plays.
        const a=r.status===404?await api<Archive>('GET',url+'/archive',undefined,true):undefined;
        if(dead)return;
        if(a?.ok&&!hidden){
          get('h2').textContent=txt('livefeed.replay');
          if(finished(undefined,a.j))ended=true;
          return;
        }
        ended=true;chat?.();message('live.deniedWatch');if(hidden)destroy();return;
      }
      message(navigator.onLine?'live.watchDown':'live.offline');timer=window.setTimeout(poll,60000);return;
    }
    const s=status=r.j;offset=s.now-Date.now();
    get('h2').textContent=title();
    // Link delen (P0-32): the night's or card's one watch link, also here.
    const share=get('[data-share]');
    if(s.link&&!s.trial&&!share.firstChild){share.innerHTML=shareButton(s.link);wireShare(share,title())}
    channel.hidden=!s.follow;
    const activeFollow=channel.querySelector('button');
    if(s.follow&&!activeFollow?.disabled&&activeFollow?.getAttribute('aria-pressed')!==String(s.follow.following)){
      channel.innerHTML=followButton(s.follow.kind,s.follow.id,s.follow.following,title());
    }
    emergency.hidden=!s.can_stop||s.state==='ended'||s.state==='stopping';
    const over=['ended','stopping'].includes(s.state)&&!!s.stopped;
    get('[data-title]').textContent=[txt(s.audience),txt(s.record?(over?'live.recorded':'live.recording'):'live.offShort'),over?txt('live.endedAt',{time:fmtTime(s.stopped!)}):s.started?txt('live.since',{time:fmtTime(s.started)}):''].join(' · ');
    cameraStrip(get('[data-camera]'),id,s.camera,!!s.can_hint&&s.state==='live');
    chat??=mountBroadcastChat(get('.bc-chat'),id,!!s.owner,s.chat);
    get('[data-controls]').hidden=s.state!=='live';
    if(!['ended','stopping'].includes(s.state))sawLive=true;
    if(['ended','stopping'].includes(s.state)){
      stopMedia();
      if(hidden){destroy();return}
      if(finished(s,s.archive))ended=true;
      return;
    }
    if(s.set_paused){stopMedia();grant=undefined;get('[data-controls]').hidden=true;message('live.setPaused',{band:s.set_paused==='-'?txt('live.otherBand'):s.set_paused})}
    else if(s.state!=='live'){stopMedia();message(s.state==='interrupted'?'live.interrupted':'live.upcoming')}
    else if(!connecting&&Date.now()>=retryAt&&(!grant||grant.expires<=edge()+25)){
      if(following()!==control){beginFollow(control);updateFollow(title(),0,[])}
      void tune(grant&&s.record?position():undefined);
    }
    draw();timer=window.setTimeout(poll,5000);
  }
  message('live.connecting');void poll();
  return {id,who,dock,destroy};
}
