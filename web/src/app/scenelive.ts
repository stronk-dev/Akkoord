// A single authorized feed per visible surface, including the whole agenda.
// Broadcast controls and player grants remain in their original modules.
import {api,app,esc,owner} from './core.ts';
import {icon} from './icons.ts';
import {clock} from './broadcastpure.ts';
import {t,locale} from './i18n.ts';
import {followButton,setFollow} from './volgen.ts';
import {archivePath,performances,type Performance,type LiveFeed,type Channel} from './scenelivepure.ts';

const now=()=>Math.floor(Date.now()/1000);
const playing=(p:Performance)=>'/live/'+p.id;
const mounted=new WeakMap<HTMLElement,AbortController>();
function watch(slot:HTMLElement,query:string,paint:(feed:LiveFeed)=>void){
  mounted.get(slot)?.abort();
  const scope=new AbortController(),who=owner(),account=app.me?.account;
  mounted.set(slot,scope);
  let timer=0,turn=0;
  const current=()=>!scope.signal.aborted&&slot.isConnected&&owner()===who&&account===app.me?.account;
  const refresh=async(first=false)=>{
    if(!current()){scope.abort();return}
    const request=++turn;
    clearTimeout(timer);
    if(first||!document.hidden&&slot.closest('.view.active')){
      const r=await api<LiveFeed>('GET','/api/scene/live'+query,undefined,true);
      if(!current()){scope.abort();return}
      if(request!==turn)return;
      const feed=r.ok?r.j:undefined;
      paint({live:feed?.live||[],upcoming:feed?.upcoming||[],earlier:feed?.earlier||[]});
      if(r.status===404||r.status===401){scope.abort();return}
    }
    timer=window.setTimeout(()=>void refresh(),30000);
  };
  document.addEventListener('ak-follow',()=>void refresh(true),{signal:scope.signal});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()},{signal:scope.signal});
  scope.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  void refresh(true);
}
function when(p:Performance){
  const date=p.day?new Date(p.day+'T12:00:00'):p.started?new Date(p.started*1000):null;
  if(!date||!Number.isFinite(date.getTime()))return '';
  const day=date.toLocaleDateString(locale(),{weekday:'short',day:'numeric',month:'short'});
  return [day,p.start?.slice(0,5)||(!p.day&&date.toLocaleTimeString(locale(),{hour:'2-digit',minute:'2-digit'}))].filter(Boolean).join(' · ');
}
function row(p:Performance,replay=false){
  const href=replay?archivePath(p,now()):playing(p);
  if(!href)return '';
  const expires=p.until&&replay?t('livefeed.until',{date:new Date(p.until*1000).toLocaleDateString(locale(),{day:'numeric',month:'short'})}):'';
  const meta=[when(p),replay&&p.seconds&&clock(p.seconds),expires].filter(Boolean).join(' · ');
  const title=p.title||t('live.watch');
  const label=t(!replay?'live.look':p.audio?'livefeed.audio':'livefeed.replay');
  return `<a class="bc-link" href="${esc(href)}"${replay?' data-replay':''}>
    <span class="bc-play">${icon('play')}</span>
    <span class="bc-label"><b>${esc(title)}</b>${meta?`<span class="small">${esc(meta)}</span>`:''}</span>
    <span class="bc-act">${esc(label)} ›</span></a>`;
}
// Avoid replacing focused links on an unchanged poll.
const rendered=new WeakMap<HTMLElement,string>();
function update(slot:HTMLElement,html:string){
  if(rendered.get(slot)!==html){slot.innerHTML=html;rendered.set(slot,html)}
  slot.hidden=!html;
}
export function mountSceneLive(slot:HTMLElement,shared?:HTMLElement){
  watch(slot,'?now=1',feed=>{
    const {followed,others}=performances(feed,now());
    const heading=shared?`<h3>${esc(t('livefeed.followed'))}</h3>`:`<h2>${esc(t('livefeed.followedLive'))}</h2>`;
    const first=followed.length?heading+followed.map(p=>row(p)).join(''):'';
    const more=shared&&others.length?`<h3>${esc(t('livefeed.server'))}</h3>${others.map(p=>row(p)).join('')}`:'';
    update(slot,first+more);
    if(shared)shared.hidden=slot.hidden&&!shared.querySelector('.lsbody li');
  });
}
function upcoming(p:Performance){
  const note=p.followed?t('livefeed.subscribed'):p.can_follow?t('livefeed.why'):'';
  return `<div class="bc-next">
    <span><a href="/scene/${p.event}">${esc(when(p)||p.title)} ›</a>${note?`<span class="small">${esc(note)}</span>`:''}</span>
    ${p.path?.startsWith('/kijken/agenda/')?`<a class="btn" href="${esc(p.path)}">${esc(t('livefeed.next'))}</a>`:''}
    ${p.can_follow&&!p.followed?`<button type="button" data-live-remind>${icon('bell')} ${esc(t('livefeed.remind'))}</button>`:''}
  </div>`;
}
const block=(title:string,html:string)=>html?`<div><h3>${esc(t(title))}</h3>${html}</div>`:'';
export function mountChannelLive(slot:HTMLElement,channel:Channel,ownButton=false){
  const {kind,id}=channel;
  slot.classList.add('bc-channel');
  let more=false,latest:LiveFeed;
  function paint(feed:LiveFeed){
    latest=feed;
    const {upcoming:next,earlier}=performances(feed,now());
    const head=feed.live.length?(ownButton?'':block('live.watch',feed.live.map(p=>row(p)).join('')))
      :next.length?block('livefeed.next',upcoming(next[0])):'';
    const hidden=earlier.length>3&&!more;
    const history=earlier.slice(0,hidden?3:undefined).map(p=>row(p,true)).join('')+
      (hidden?`<button type="button" data-live-more>${esc(t('livefeed.more'))}</button>`:'');
    update(slot,head+block('livefeed.earlier',history));
  }
  slot.onclick=async ev=>{
    const button=(ev.target as HTMLElement).closest<HTMLButtonElement>('button');
    if(!button||!latest)return;
    if(button.hasAttribute('data-live-more')){
      more=true;paint(latest);slot.querySelectorAll<HTMLElement>('[data-replay]')[3]?.focus();return;
    }
    if(!button.hasAttribute('data-live-remind'))return;
    const next=performances(latest,now()).upcoming[0];
    if(!next?.can_follow||next.followed||button.disabled)return;
    button.disabled=true;
    if(!await setFollow(kind,id,true,next.title)){button.disabled=false;return}
    if(!slot.isConnected)return;
    // Keep the ordinary follow button in sync, also when the reminder
    // and the follow action appear on different parts of a long card.
    const follow=slot.closest('.view')?.querySelector<HTMLButtonElement>(`[data-volg="${kind}"][data-volg-id="${id}"]`);
    if(follow)follow.outerHTML=followButton(kind,id,true,follow.dataset.volgName||next.title,follow.className);
  };
  watch(slot,`?${kind}=${id}`,paint);
}
function chip(p:Performance,live:boolean){
  const href=live?playing(p):archivePath(p,now());
  if(!href)return '';
  return `<a class="btn sm${live?' pri':''}" data-live-chip href="${esc(href)}">${icon('play')} ${esc(t(live?'live.watch':p.audio?'livefeed.audio':'livefeed.replay'))}</a>`;
}
export function mountAgendaLive(root:HTMLElement){
  let links=new Map<number,string>();
  const draw=()=>{
    for(const slot of root.querySelectorAll<HTMLElement>('[data-event-live]'))update(slot,links.get(Number(slot.dataset.eventLive))||'');
  };
  watch(root,'',feed=>{
    links=new Map();
    for(const p of feed.earlier)if(p.event&&!links.has(p.event))links.set(p.event,chip(p,false));
    for(const p of feed.live)if(p.event)links.set(p.event,chip(p,true));
    draw();
  });
  return draw;
}
export function mountEventLive(slot:HTMLElement,event:number,controls:boolean){
  watch(slot,'?event='+event,feed=>{
    const live=!controls&&feed.live.length?chip(feed.live[0],true):'';
    const earlier=feed.earlier.map(p=>chip(p,false)).join('');
    update(slot,live+earlier);
  });
}
