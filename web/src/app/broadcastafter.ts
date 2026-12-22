// The publisher's last count stays in this dialog. Media and the read-only
// conversation use the same permission checks as their ordinary destinations.
import {api,esc,owner} from './core.ts';
import {icon} from './icons.ts';
import {openLightbox,type MItem} from './media.ts';
import {publicArchive} from './archivepublic.ts';
import {mountBroadcastChat} from './broadcastchat.ts';
import {txt,path,sheet,audience,shareButton,wireShare,type Status,type Archive} from './broadcastcontrols.ts';
import {clock} from './broadcastpure.ts';
import type {Publisher} from './broadcastonair.ts';

export interface Destination {title:string; night:string; slug?:string; session:boolean; replay:string}
export interface Recorder {
  active():boolean; stop():void; mark?:(btn:HTMLElement)=>void;
  receipt():{id:number; seconds:number; error:string; progress?:number};
}
type End=Status&{stopped:number; replay:string; archive_failed?:boolean; clips_pending?:boolean; archive?:Archive};
const style=`
.bc-after .bc-result{width:min(100%,760px);box-sizing:border-box;margin-inline:auto;overflow:auto;min-height:0;padding:16px;display:grid;gap:12px;align-content:start;overflow-wrap:anywhere}
.bc-result section{display:flex;align-items:center;gap:12px;flex-wrap:wrap;border:1px solid var(--line);border-radius:14px;background:var(--card);padding:14px}
.bc-result section>.ic{width:24px;height:24px}
.bc-result section>div{flex:1 1 11em;min-width:0}
.bc-result .small{line-height:1.45;font-size:15px}
.bc-result progress{display:block;width:100%;margin-top:8px;accent-color:var(--acc)}
.bc-result .btn{min-height:44px;white-space:normal;box-sizing:border-box}
.bc-result .row>*{flex:1 1 7em}
.bc-result .liveChat{min-height:180px;max-height:46vh}
.bc-result .warn{color:var(--warn)}
`;

export function afterBroadcast(pub:Publisher,dest:Destination,device:Recorder|undefined,status:Status|undefined,now:number){
  const who=owner(),personal=!dest.night,other=!!dest.slug;
  const prefix=other?'/b/'+dest.slug:'';
  const night=personal?'/ik/opnames':prefix+'/opnames/sessie/'+dest.night+'?deel=opnames';
  const headline=(seconds:number)=>txt('after.title',{time:clock(seconds)});
  const viewers=status?.viewers;
  const d=sheet(headline(status?.started?now/1000-status.started:0),'page',`
    <style>${style}</style><div class="bc-result">
    <p>${esc(dest.title)} · ${audience(pub.audience)}${viewers===undefined?'':' · '+txt('after.viewers',{n:viewers})}</p>
    <section>${icon('video')}<div><b>${txt('uiLiedjes.video')}</b>
      <p class="small" data-video-state role="status"></p></div><span data-open></span></section>
    <section data-audio hidden>${icon('mic')}<div><b>${txt(device?'after.device':'rail.opnames')}</b>
      <p class="small" data-audio-state role="status"></p></div><span data-take></span></section>
    <section data-clips hidden>${icon('flag')}<div><b></b><p class="small">${txt('after.private')}</p></div></section>
    <section data-link hidden>${icon('share')}<div><b>${txt('live.share')}</b><p class="small">${txt('live.shareNote')}</p></div><span data-link-share></span></section>
    <section data-members hidden>${icon('users')}<div><b>${txt('live.replayTitle')}</b>
      <p class="small" data-members-state role="status"></p></div><span data-members-switch></span></section>
    <section data-replay hidden>${icon('globe')}<div><b>${txt('livepub.replay')}</b><p></p></div>
      <button data-after="replay" hidden>${txt('set.change')}</button></section>
    <div class="row"><p class="small" data-chat-state></p><button data-after="chat" aria-expanded="false">${txt('live.chat')}</button></div>
    <aside hidden></aside>
    <div class="row"><button data-after="done">${txt('uiOpnames.klaar')}</button>
      ${pub.record||device?`<a data-after="night" class="btn pri" href="${esc(night)}">${txt(personal?'after.own':'after.night')}</a>`:''}</div></div>`);
  d.classList.add('bc-after');
  const get=(sel:string)=>d.querySelector<HTMLElement>(sel)!;
  const current=()=>d.open&&owner()===who;
  let timer=0,local=0,chat:(()=>void)|undefined;
  const chatButton=get('[data-after=chat]');
  chatButton.onclick=()=>{
    const el=get('aside');
    if(chat){chat();chat=undefined;el.hidden=true}
    else {chat=mountBroadcastChat(el,pub.id,true,true);el.scrollIntoView({block:'nearest'})}
    chatButton.setAttribute('aria-expanded',String(!!chat));
  };
  get('[data-after=done]').onclick=()=>d.close();
  d.addEventListener('click',e=>{if((e.target as Element).closest('a[data-after]'))d.close()});
  d.addEventListener('close',()=>{clearTimeout(timer);clearTimeout(local);chat?.()},{once:true});

  // Link delen: the same watch link now shows Afgelopen or Terugkijken.
  const linkShare=(link?:string)=>{
    const slot=get('[data-link-share]');
    if(!link||pub.trial||slot.firstChild)return;
    slot.innerHTML=shareButton(link);wireShare(slot,dest.title);
    get('[data-link]').hidden=false;
  };
  linkShare(status?.link);
  // Terugkijken for the band (P0-34): on by default, the video stays in the
  // streamer's tray; only the streamer withdraws or restores it.
  let membersOn:boolean|undefined;
  function members(a?:Archive){
    if(!a||a.members===undefined||personal||a.members===membersOn)return;
    membersOn=a.members;
    get('[data-members]').hidden=false;
    get('[data-members-state]').textContent=txt(a.members?(a.audience==='band'?'live.replayBand':'live.replayAanhang'):'live.replayWithdrawn');
    const slot=get('[data-members-switch]');
    slot.innerHTML=`<button type="button" data-after="members">${txt(a.members?'live.replayWithdraw':'live.replayRestore')}</button>`;
    const b=slot.querySelector<HTMLButtonElement>('button')!;
    b.onclick=async()=>{
      b.disabled=true;
      const r=await api<Archive>('PUT',path(pub.id)+'/archive',{members:!a.members},true);
      if(!current())return;
      if(!r.ok){b.disabled=false;get('[data-members-state]').textContent=txt('live.replaySwitchFailed');return}
      members(r.j);
    };
  }
  let replay=dest.replay,enabled=status?.chat??pub.chat;
  function showReplay(item?:MItem){
    const show=pub.record&&pub.audience==='public';
    get('[data-replay]').hidden=!show;
    get('[data-replay] p').textContent=txt(replay);
    const edit=get('[data-after=replay]');
    edit.hidden=!item?.can_public||replay==='none';
    if(item)edit.onclick=()=>publicArchive(item,()=>void poll());
    chatButton.hidden=!enabled;
    get('[data-chat-state]').textContent=txt(!enabled?'live.chatOff':show&&replay!=='none'?'after.chatReplay':'after.chatWeek');
  }
  showReplay();

  function sound(id=0,failed=false){
    if(!current())return;
    if(!device&&!dest.session)return;
    const r=device?.receipt();
    const ownSound=personal||other&&!!device;
    const saved=r?.id||id;
    const state=get('[data-audio-state]');
    get('[data-audio]').hidden=false;
    const duration=r?.seconds?clock(r.seconds)+' · ':'';
    const error=r?.error||(failed?txt('after.audioFailed'):'');
    state.classList.toggle('warn',!!error);
    state.textContent=duration+(saved?txt(ownSound?'after.ownSaved':'after.saved'):error||txt(!navigator.onLine&&device?'after.offline':ownSound?'after.ownSending':'after.sending'));
    if(saved){
      const href=ownSound?'/ik/opnames#upload-'+saved:prefix+'/opnames/'+saved;
      get('[data-take]').innerHTML=`<a class="btn" data-after="audio" href="${esc(href)}">${txt('set.open')}</a>`;
    }else if(device){
      if(r?.progress!==undefined&&!error)state.textContent+=' · '+Math.floor(100*r.progress)+' %';
      local=window.setTimeout(()=>sound(),1000);
    }
  }
  sound();

  const state=get('[data-video-state]');
  const pending=()=>{
    state.classList.remove('warn');
    state.innerHTML=`${txt(personal?'after.card':'after.tray')}<progress aria-label="${esc(txt('after.fetch'))}"></progress>${txt('after.fetch')}`;
  };
  if(pub.record)pending();
  else state.textContent=txt('after.noVideo');
  const unavailable=()=>{
    state.classList.add('warn');
    state.textContent=txt(navigator.onLine?'after.failed':'after.offlineVideo');
  };
  const retry=(failed:boolean)=>{
    if(!current())return;
    if(failed)unavailable();
    timer=window.setTimeout(()=>void poll(),failed?10000:1800);
  };
  async function poll(){
    clearTimeout(timer);
    if(!current())return;
    const r=await api<End>('GET',path(pub.id),undefined,true);
    if(!current())return;
    if(r.ok){linkShare(r.j.link);members(r.j.archive)}
    if(r.ok&&r.j.owner){
      if(r.j.started&&r.j.stopped)get('h2').textContent=headline(r.j.stopped-r.j.started);
      enabled=r.j.chat;replay=r.j.replay;
      showReplay();
    }
    if(!pub.record)return;
    if(!r.ok||r.j.archive_failed)unavailable();
    const url=personal?'/api/me/videos':'/api'+prefix+'/media?night='+encodeURIComponent(dest.night);
    const media=await api<{items:MItem[];tray?:MItem[]}>('GET',url,undefined,true);
    if(!current())return;
    if(!media.ok){retry(true);return}
    const mine=[...(media.j.items||[]),...(media.j.tray||[])].filter(it=>it.source_stream===pub.id&&it.mine);
    const videos=mine.filter(it=>!it.source_moment);
    const clips=mine.filter(it=>it.source_moment&&it.state==='ready');
    const waiting=r.ok&&r.j.clips_pending;
    get('[data-clips]').hidden=!clips.length&&!waiting;
    get('[data-clips] b').textContent=clips.length?txt('after.clips',{n:clips.length}):txt('after.clipping');
    const item=videos[0];
    if(!item||videos.some(it=>it.state!=='ready')){
      const failed=!r.ok||!!r.j.archive_failed||videos.some(it=>it.state==='failed');
      if(!failed)pending();
      retry(failed);return;
    }
    state.classList.remove('warn');
    state.textContent=videos.length>1?txt('after.parts',{n:videos.length}):txt(personal?'after.hidden':'after.ready');
    showReplay(item);
    const slot=get('[data-open]');
    if(!slot.firstChild){
      if(personal||other){
        const href=personal?night+'#video-'+item.id:night;
        slot.innerHTML=`<a class="btn" data-after="video" href="${esc(href)}">${txt('set.open')}</a>`;
      }else{
        slot.innerHTML=`<button data-after="video">${txt('set.open')}</button>`;
        get('[data-after=video]').onclick=()=>openLightbox(videos,0,dest.night);
      }
    }
    if(!other && !slot.querySelector('[data-after=release]')){
      const button=document.createElement('button');
      button.dataset.after='release';button.textContent=txt('publish.action');
      button.onclick=async()=>{if(current())await (await import('./releases.ts')).releaseVideo(item)};
      slot.append(button);
    }
    let audioPending=false;
    if(dest.session&&!device){
      const session=await api<{status:string;recording:number}>('GET','/api'+prefix+'/media/'+item.id+'/session',undefined,true);
      if(!current())return;
      const failed=!session.ok||session.j.status==='failed';
      sound(session.ok?session.j.recording:0,failed);
      audioPending=!failed&&session.ok&&!session.j.recording;
    }
    if(audioPending||waiting||mine.some(it=>it.state==='processing'))retry(false);
  }
  void poll();
}
