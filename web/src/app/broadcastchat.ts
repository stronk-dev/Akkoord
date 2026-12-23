// Only speakers appear here. The stream and listening-party APIs share the
// same room controls, without embedding a provider chat or a viewer list.
import {api, esc, onCtx, openMenu, modal, owner as identity, toast, type CtxItem} from './core.ts';
import {icon} from './icons.ts';
import {bindDraft,dropDraft,sceneOwner} from './drafts.ts';
import {t,locale} from './i18n.ts';
import {openReport} from './report.ts';

interface Line {id:number; name:string; body:string; at:number; mine?:boolean; host?:boolean; moderator?:boolean; candidate?:boolean}
interface Chat {
  enabled:boolean; slow:boolean; closed:boolean; public:boolean; kijk?:boolean; manager:boolean; moderate:boolean;
  blocked:boolean; muted:boolean; wait:number; messages:Line[]; moderators?:{id:number;name:string}[]; ahead?:{id:number;name:string}[];
}

const style=`
.liveChat{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;padding:0 12px 12px;border:1px solid var(--line);border-radius:16px;background:var(--card);color:var(--ink);font-size:16px}
.liveChat[hidden],.liveChat [hidden]{display:none!important}
.liveChat :is(header,form,.lc-line){display:flex;align-items:center;gap:8px;min-width:0}
.liveChat header{min-height:48px;border-bottom:1px solid var(--line)}
.liveChat header b{flex:1}
.liveChat .lc-log{flex:1 1 11em;overflow:auto;overscroll-behavior:contain;min-height:48px;outline-offset:-2px}
.liveChat .lc-line{align-items:flex-start;padding:7px 0;line-height:1.45}
.liveChat .lc-line+.lc-line{border-top:1px solid var(--line)}
.liveChat .lc-line>div{flex:1;min-width:0;overflow-wrap:anywhere;white-space:pre-wrap}
.liveChat .lc-line b{margin-right:6px}
.liveChat .lc-line time{margin-left:6px;color:var(--mut);font-size:12px}
.liveChat p{margin:6px 0;overflow-wrap:anywhere}
.liveChat button{width:44px;min-width:44px;height:44px;min-height:44px;padding:0;justify-content:center}
.liveChat form{margin-top:6px}
.liveChat form input{flex:1;width:0;min-width:0;min-height:44px;font-size:16px}
.liveChat button.lc-last{height:auto;min-height:36px;width:100%;padding:5px}
.liveChat .lc-notice:empty{display:none}
`;

export function mountBroadcastChat(el:HTMLElement,id:number,owner:boolean,enabled:boolean,kind:'stream'|'release'='stream'):()=>void {
  const who=identity();
  const url=kind==='stream'?`/api/live/streams/${id}/chat`:`/api/releases/${id}/chat`;
  const dialog=el.closest('dialog')??undefined;
  const life=new AbortController(), {signal}=life;
  let timer=0,dead=false,sending=false,serial=0,chat:Chat|undefined,until=0;
  el.hidden=false;
  el.classList.add('liveChat');
  el.setAttribute('aria-label',t('live.chat'));
  el.innerHTML=`<style>${style}</style>
    <header><b>${t('live.chat')}</b><span class="small" data-slow></span>
      <button type="button" aria-label="${t('livechat.controls')}" data-controls-chat aria-haspopup="menu" hidden>${icon('dots')}</button></header>
    <div class="lc-log" role="log" tabindex="0" aria-label="${t('live.chat')}" aria-live="polite" aria-relevant="additions"></div>
    <button class="lc-last" type="button" hidden>${t('livechat.new')}</button>
    <p class="lc-notice small" role="status">${t(enabled?'livechat.loading':'livechat.off')}</p>
    <p class="lc-public small" hidden>${t(kind==='stream'?'livechat.public':'livechat.premiere')}</p>
    <form hidden><input aria-label="${t('livechat.write')}" placeholder="${t('livechat.write')}" maxlength="500" autocomplete="off">
      <button class="pri" aria-label="${t('livechat.send')}" type="submit">${icon('send')}</button></form>`;
  const get=(sel:string)=>el.querySelector<HTMLElement>(sel)!;
  const log=get('.lc-log'), last=get('.lc-last'), controls=get('[data-controls-chat]');
  const form=el.querySelector('form')!, input=form.querySelector('input')!, send=form.querySelector('button')!;
  const notice=get('.lc-notice');
  const current=()=>!dead&&identity()===who;
  const atEnd=()=>log.scrollTop+log.clientHeight>=log.scrollHeight-32;
  const latest=()=>{log.scrollTop=log.scrollHeight;last.hidden=true};
  last.onclick=latest;
  log.onscroll=()=>{if(atEnd())last.hidden=true};
  function status(){
    if(!chat)return;
    const wait=Math.max(0,Math.ceil((until-Date.now())/1000));
    const text=chat.closed?t('livechat.closed'):!chat.enabled?t('livechat.off'):chat.blocked?t('livechat.blocked'):
      wait?t(chat.muted?'livechat.muted':'livechat.wait',{n:wait}):chat.messages.length?'':t('livechat.first');
    if(notice.textContent!==text)notice.textContent=text;
    form.hidden=chat.closed||!chat.enabled||chat.blocked;
    send.disabled=sending||wait>0||!input.value.trim();
    // Kijklink holders read along too (E79): the writer sees it first.
    get('.lc-public').hidden=!(chat.public||chat.kijk)||form.hidden;
    if(kind==='stream')get('.lc-public').textContent=t(chat.public?'livechat.public':chat.kijk?'livechat.kijk':'livechat.public');
  }
  // A menu may live outside the log (on the document or a host dialog).
  // A new poll can retract a message or revoke its actions while it is open.
  let closeMenu:(()=>void)|undefined, menuFor=0;
  function dismissMenu(){closeMenu?.();closeMenu=undefined;menuFor=0}
  function draw(v:Chat) {
    if(closeMenu&&chat){
      const before=chat.messages.find(x=>x.id===menuFor),after=v.messages.find(x=>x.id===menuFor);
      if(chat.moderate!==v.moderate||chat.manager!==v.manager||chat.closed!==v.closed||
        menuFor&&(!after||after.moderator!==before?.moderator||after.host!==before?.host))dismissMenu();
    }
    chat=v;
    until=Date.now()+v.wait*1000;
    controls.hidden=!v.moderate||v.closed;
    get('[data-slow]').textContent=v.slow?t('livechat.slow'):'';
    const bottom=atEnd(), old=new Map([...log.querySelectorAll<HTMLElement>('[data-line]')].map(e=>[Number(e.dataset.line),e]));
    let added=false;
    for(const x of [...v.messages].reverse()){
      const node=old.get(x.id)??document.createElement('div');
      if(!old.delete(x.id)){
        node.className='lc-line';node.dataset.line=String(x.id);
        const clock=new Date(x.at*1000).toLocaleTimeString(locale(), {hour:'2-digit',minute:'2-digit'});
        node.innerHTML=`<div><b>${esc(x.name)}</b>${esc(x.body)}<time>${clock}</time></div>`;
        log.append(node);added=true;
      }
      const show=!x.mine||v.moderate;
      if(!show)node.querySelector('button')?.remove();
      else if(!node.querySelector('button')){
        const btn=document.createElement('button');
        btn.type='button';btn.setAttribute('aria-haspopup','menu');btn.setAttribute('aria-label',t('livechat.options',{name:x.name}));
        btn.innerHTML=icon('dots');btn.onclick=()=>messageMenu(btn,x.id);node.append(btn);
      }
    }
    for(const node of old.values())node.remove();
    status();
    if(bottom)latest();else if(added)last.hidden=false;
  }
  // Use the rendered overflow button as the source of availability. Keep
  // keyboard focus on that same button when the context menu is dismissed.
  const trigger=(t:HTMLElement)=>t.closest('[data-line]')?.querySelector<HTMLButtonElement>('button');
  onCtx(log,(target,point)=>{
    const btn=trigger(target);
    if(!btn)return null;
    return messageMenu(btn,Number(btn.closest<HTMLElement>('[data-line]')!.dataset.line),point);
  },undefined,{pressWhen:target=>!!trigger(target)});
  function messageMenu(btn:HTMLElement,id:number,point?:{x:number;y:number}):true|null {
    const c=chat,x=c?.messages.find(m=>m.id===id);
    if(!current()||!c||!x)return null;
    const items:CtxItem[]=[{label:x.name,icon:'chat',hint:x.body.slice(0,130)}];
    if(c.moderate){
      items.push({action:'remove',label:t('livechat.remove'),icon:'x',run:()=>void update('remove',id)});
      if(!x.mine&&!x.host&&!x.moderator&&!c.closed){
        items.push({action:'mute',label:t('livechat.mute'),run:()=>void update('mute',id)},
          {action:'block',danger:true,label:t('livechat.block'),run:async()=>{
            const ok=await modal({title:t('livechat.blockWho',{name:x.name}),note:t('livechat.blockNote'),ok:t('livechat.block')});
            if(ok&&current())void update('block',id);
          }});
      }
    }
    if(!x.mine)items.push({action:'report',label:t('livechat.report'),icon:'flag',run:()=>void openReport('live_chat',id,{label:x.name})});
    if(items.length===1)return null;
    if(point)btn.focus({preventScroll:true});
    menuFor=id;
    closeMenu=openMenu(items,point??{anchor:btn,align:'end'},t('livechat.options',{name:x.name}),{dialog});
    return true;
  }
  controls.onclick=()=>{
    const c=chat;
    if(!c?.moderate||c.closed)return;
    const items:CtxItem[]=[{action:'slow',label:t('livechat.slow'),hint:t('livechat.slowNote'),on:c.slow,run:()=>void update(c.slow?'normal':'slow')}];
    if(c.manager){
      const mods=c.moderators??[],ahead=c.ahead??[],total=mods.length+ahead.length;
      // Picked before the show: shown, changed in the night's Live settings.
      const people:CtxItem[]=[...ahead.map(x=>({label:x.name,hint:t('livechat.ahead'),icon:'users'})),
        ...mods.map(x=>({action:'unassign',label:x.name,hint:t('livechat.unassign'),run:()=>void update('unassign',x.id)}))];
      let candidates=0;
      if(total<3){
        people.push({label:t('livechat.choose')});
        for(const x of c.messages){
          if(!x.candidate)continue;
          candidates++;
          people.push({action:'assign',label:x.name,hint:x.body.slice(0,60),run:()=>void update('assign',x.id)});
        }
        if(!candidates)people.push({label:t('livechat.ask'),icon:'chat'});
      }
      items.push({action:'moderators',label:t('livechat.moderators'),badge:total+'/3',icon:'users',sub:people},
        {action:'switch',label:t(c.enabled?'livechat.disable':'livechat.enable'),run:()=>void update(c.enabled?'disable':'enable')});
    }
    menuFor=0;
    closeMenu=openMenu(items,{anchor:controls,align:'end'},t('livechat.controls'),{dialog});
  };
  async function update(action='',target=0,body=''){
    if(!current()||sending)return;
    clearTimeout(timer);
    if(!action&&(document.hidden||!el.getClientRects().length)){timer=window.setTimeout(()=>void update(),3000);return}
    const seq=++serial;
    sending=!!action;
    status();
    const res=await api<Chat>(action?'POST':'GET',url,action?{action,id:target,body}:undefined,true);
    if(!current()||seq!==serial)return;
    sending=false;
    if(res.ok){
      if(action==='post'&&input.value===body){input.value='';dropDraft('livechat',draftId,writer)}
      draw(res.j);
      if(action==='post')latest();
      else if(action==='mute'||action==='remove'||action==='block'||action==='assign'||action==='unassign')
        toast(t('livechat.done'));
    }else if(!action||res.status===401||res.status===404){
      dismissMenu();chat=undefined;log.replaceChildren();controls.hidden=form.hidden=last.hidden=get('.lc-public').hidden=true;
      get('[data-slow]').textContent='';
      notice.textContent=t(owner&&res.status===404?'livechat.loading':'livechat.unavailable');
    }else{
      toast(t(res.status===429?'livechat.rate':res.status===409?'livechat.limit':'livechat.failed'));
      status();
    }
    timer=window.setTimeout(()=>void update(),action&&!res.ok?200:res.ok?chat?.closed?12000:2500:5000);
  }
  input.oninput=status;
  // A half line stays on this device under the signed-in account (W54).
  const draftId=kind+id, writer=sceneOwner();
  bindDraft(input,'livechat',draftId,writer);
  form.onsubmit=e=>{e.preventDefault();if(!send.disabled&&!form.hidden)void update('post',0,input.value)};
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void update()},{signal});
  const tick=window.setInterval(status,1000);
  void update();
  return ()=>{dead=true;dismissMenu();life.abort();clearTimeout(timer);clearInterval(tick);el.replaceChildren();el.classList.remove('liveChat')};
}
