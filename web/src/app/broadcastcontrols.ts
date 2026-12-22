import {api,copy,esc,overlay,toast} from './core.ts';
import {icon} from './icons.ts';
import {t} from './i18n.ts';
import {clock,clipDefaults,type Moment} from './broadcastpure.ts';

const names:Record<string,string>={
  '30d':'live.30d',
  'aanhang':'live.aanhang',
  'always':'live.always',
  'band':'live.band',
  'chat':'live.chat',
  'device':'live.device',
  'enabled':'live.enabled',
  'followers':'live.followers',
  'from':'live.from',
  'hub':'live.hub',
  'key':'live.key',
  'none':'live.none',
  'notice':'live.notice',
  'public':'live.public',
  'record':'live.record',
  'rights':'live.rights',
  'server':'live.server',
  'session':'live.session',
  'to':'live.to',
  'mic':'live.mic',
  'camera':'live.camera'
};
export const txt=(key:string,params?:Record<string,string|number>)=>t(names[key]??key,params);
export const base='/api/live/streams';
export const path=(id:number)=>base+'/'+id;
// Terugkijken for the band (P0-34): derived on every request.
export type Archive={
  stream:number; state:'ready'|'pending'|'off'|'none'; started:number; stopped:number;
  duration?:number; poster?:boolean; low?:boolean; members?:boolean; audience?:string;
};
export type Status={
  id:number; state:string; record:boolean; chat:boolean; started:number; event:number;
  title:string; card?:number; owner?:boolean; link?:string; can_stop?:boolean; now:number; audience:string; trial?:boolean; viewers?:number;
  moments?:Moment[]; signal?:boolean; budget?:{hours:number;seconds:number};
};
// Link delen (P0-32): the night's or card's one watch link, the same before,
// during and after the stream. The share sheet where the phone has one,
// otherwise the clipboard.
export const shareButton=(link?:string)=>link?`<button type="button" class="sm" data-watch-share="${esc(link)}">${icon('share')} ${txt('live.share')}</button>`:'';
export function wireShare(root:ParentNode,title:string){
  root.querySelectorAll<HTMLButtonElement>('[data-watch-share]').forEach(b=>b.onclick=async()=>{
    const url=new URL(b.dataset.watchShare!,location.origin).href;
    if(navigator.share){
      try{await navigator.share({title,url});return}
      catch(e){if((e as DOMException).name==='AbortError')return}
    }
    if(await copy(url))toast(txt('live.shared'));
    else toast(url);
  });
}
export function sheet(title:string,kind:'page'|'panel',markup:string,busy=()=>false){
  const d=document.createElement('dialog');
  d.className='bc';d.innerHTML=markup;
  document.body.append(d);
  overlay({kind,root:d,title,busy,focusHeading:true,dirty:()=>false});
  d.addEventListener('close',()=>d.remove(),{once:true});
  return d;
}
export function hold(b:HTMLButtonElement,stop:()=>void){
  let timer=0;
  const down=()=>{
    if(timer||b.disabled)return;
    b.classList.add('holding');
    timer=window.setTimeout(()=>{timer=0;b.classList.remove('holding');stop()},1000);
  };
  const cancel=()=>{
    if(!timer)return;
    clearTimeout(timer);timer=0;b.classList.remove('holding');
    const line=b.closest('.bc-stage')?.querySelector('[data-info]');
    if(line)line.textContent=txt('live.hold');
    else toast(txt('live.hold'));
  };
  b.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    if(e.isTrusted)b.setPointerCapture(e.pointerId);
    down();
  };
  b.onkeydown=e=>{
    if(e.key===' '||e.key==='Enter'){e.preventDefault();if(!e.repeat)down()}
    if(e.key==='Escape')cancel();
  };
  b.onkeyup=e=>{if(e.key===' '||e.key==='Enter')cancel()};
  b.onpointerup=b.onpointercancel=b.onlostpointercapture=b.onblur=cancel;
}
export async function mark(status:Status,at:number,b:HTMLButtonElement){
  if(!status.moments||b.disabled)return;
  b.disabled=true;
  const m={from:Math.round(at),to:Math.round(at)};
  const res=await api('POST',path(status.id)+'/moments',m,true);
  b.disabled=false;
  if(res.ok)status.moments.push(m);
  const message=txt(res.ok?'live.marked':'live.notSaved');
  const line=b.closest('.bc-stage')?.querySelector('[data-info]');
  if(line)line.textContent=message;
  else toast(message);
}
export function clip(s:Status,at:number){
  if(!s.moments)return;
  const start=s.started*1000,end=Math.floor(at),duration=end-start;
  if(duration<1){toast(txt('live.wait'));return}
  const when=(ms:number)=>clock((ms-start)/1000);
  const a=clipDefaults(start,end,s.moments);
  const range=(key:'from'|'to')=>`<label>${txt(key)} <output>${when(a[key])}</output>
    <input type="range" min="${start}" max="${end}" step="1" value="${a[key]}" list="bcChapters" data-range="${key}"></label>`;
  const d=sheet(txt('live.clip'),'panel',`<div class="bc-fields">
    <datalist id="bcChapters">${s.moments.filter(m=>m.from===m.to).map(m=>`<option value="${m.from}">${when(m.from)}</option>`).join('')}</datalist>
    ${range('from')}${range('to')}<p class="small">${txt('live.clipHint')}</p>
    <button class="pri" data-save>${txt('live.save')}</button></div>`);
  const save=d.querySelector<HTMLButtonElement>('[data-save]')!;
  d.querySelectorAll<HTMLInputElement>('[data-range]').forEach(i=>i.oninput=()=>{
    a[i.dataset.range as 'from'|'to']=+i.value;
    i.parentElement!.querySelector('output')!.textContent=when(+i.value);
    save.disabled=a.from>=a.to;
  });
  save.onclick=async()=>{
    save.disabled=true;
    const r=await api('POST',path(s.id)+'/moments',a,true);
    if(r.ok){d.close();toast(txt('live.saved'))}else{save.disabled=false;toast(txt('live.notSaved'))}
  };
}
export const audience=(value:string)=>esc(txt(value));
