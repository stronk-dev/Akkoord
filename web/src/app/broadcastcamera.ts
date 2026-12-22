import {api,arm,copy,esc,toast} from './core.ts';
import {t,locale} from './i18n.ts';
import {icon} from './icons.ts';
import {txt,path,sheet,hold,audience} from './broadcastcontrols.ts';
import {clock} from './broadcastpure.ts';

// The camera link (DESIGN §13 Camera link): a lid hands one night's camera
// to a helper without an account. The Live block of the event carries the
// night's camera lines; the player shows the band whose camera it is and
// the fixed hints a watching lid may send to it.

type Line={id:number;person:string;by:string;mine:boolean;state:'shared'|'paired'|'live'|'stopped'|'revoked';
  device?:string;acted?:string;acted_by?:string;stream?:number;started?:number;record?:boolean;viewers?:number;brief:boolean};
type Cameras={cameras:Line[];can?:boolean;brief:boolean;until:string;window?:boolean;notice_required?:boolean;public_reason?:string;probation_until?:number;
  settings?:{audience:string;record:boolean;chat:boolean;enabled:boolean}};
type Event={id:number;day:string;state:string};

export const HINTS=['geluid','scheef','dichterbij','ver','goed'];
// Links made in this tab: Opnieuw delen needs the address, which the server never keeps.
const made=new Map<number,string>();
const base=(e:number)=>`/api/live/events/${e}/cameras`;
const day=(d:string)=>new Date(d+'T12:00').toLocaleDateString(locale(),{weekday:'short',day:'numeric',month:'short'});

async function share(url:string,who:string,d:string){
  const text=t('live.camShareText',{name:who,day:day(d)});
  if('share' in navigator){try{await navigator.share({text,url});return}catch{/* cancelled: copy below */}}
  if(await copy(url))toast(t('live.camCopied'),2500,'nod');
}

function lineText(l:Line,now:number){
  const extra=l.acted==='vrijgegeven'&&l.acted_by?' · '+t('live.camReleasedBy',{name:l.acted_by}):'';
  const by=l.mine?'':' · '+t('live.camFrom',{name:l.by});
  switch(l.state){
    case 'revoked':return [t('live.camLine',{name:l.person}),t('live.camRevokedBy',{name:l.acted_by||l.by})];
    case 'live':return [t('live.camLive',{name:l.person})+(l.started?' · '+clock(now/1000-l.started):''),
      [l.device,l.viewers!==undefined?t('live.camViewers',{n:l.viewers}):''].filter(Boolean).join(' · ')+by];
    case 'paired':return [t('live.camLine',{name:l.person}),[l.device,t('live.camOn')].filter(Boolean).join(' · ')+by+extra];
    case 'stopped':return [t('live.camLine',{name:l.person}),t('live.camStopped')+(l.record&&l.mine?' · '+t('live.camTray'):'')+by+extra];
  }
  return [t('live.camLine',{name:l.person}),t('live.camShared')+by+extra];
}

/** The night's camera lines and Camera geven aan… inside an event's Live block. */
export async function mountCameras(slot:HTMLElement,e:Event){
  if(e.state!=='bevestigd'||!slot.isConnected)return;
  const r=await api<Cameras>('GET',base(e.id),undefined,true);
  if(!r.ok||!slot.isConnected)return;
  let data=r.j,timer=0;
  if(!data.can&&!data.cameras.length){slot.hidden=true;return}
  slot.hidden=false;
  const draw=()=>{
    const now=Date.now();
    slot.innerHTML=`<p class="bc-who"><b>${t('live.camWho')}</b><small>${t('live.camWhoNote')}</small></p>
      <ul class="bc-cams">${data.cameras.map(l=>{
        const [head,sub]=lineText(l,now),dead=l.state==='revoked';
        return `<li data-cam="${l.id}" data-state="${l.state}"><span class="bc-dot ${l.state==='live'?'on':''}"></span><div><b>${esc(head)}</b><small>${esc(sub)}</small></div>
          ${dead?'':`<div class="row">
            ${l.state==='live'&&l.stream?`<button data-c="stop">${icon('stop')} ${t('live.camStop')}</button>`:''}
            ${l.state==='shared'&&made.has(l.id)?`<button data-c="again">${icon('share')} ${t('live.camAgain')}</button>`:''}
            ${l.state!=='shared'?`<button data-c="device">${icon('device')} ${t('live.camDevice')}</button>`:''}
            <button data-c="revoke">${icon('x')} ${t('live.camRevoke')}</button></div>`}</li>`;
      }).join('')}</ul>
      ${data.can?`<button data-c="give">${icon('link')} ${t('live.camGive')}</button>`:''}
      <p class="small">${icon('lock')} ${t('live.camNote')}</p>`;
    for(const b of slot.querySelectorAll<HTMLButtonElement>('[data-c=stop]')){
      const id=+b.closest<HTMLElement>('[data-cam]')!.dataset.cam!,l=data.cameras.find(x=>x.id===id)!;
      hold(b,async()=>{const x=await api('POST',path(l.stream!)+'/stop',undefined,true);toast(t(x.ok?'live.camStopped':'live.stopFailed'));void refresh()});
    }
  };
  const refresh=async()=>{
    clearTimeout(timer);
    if(!slot.isConnected)return;
    const x=await api<Cameras>('GET',base(e.id),undefined,true);
    if(!slot.isConnected)return;
    if(x.ok){data=x.j;if(!slot.contains(document.activeElement)||!document.activeElement?.matches('[data-c]'))draw()}
    timer=window.setTimeout(()=>void refresh(),document.hidden?60000:8000);
  };
  slot.onclick=async ev=>{
    const b=(ev.target as HTMLElement).closest<HTMLButtonElement>('[data-c]');
    if(!b||b.dataset.c==='stop')return;
    const id=+(b.closest<HTMLElement>('[data-cam]')?.dataset.cam??0),l=data.cameras.find(x=>x.id===id);
    if(b.dataset.c==='give'){give(e,data,()=>void refresh());return}
    if(b.dataset.c==='again'&&l&&made.has(id)){await share(made.get(id)!,l.person,e.day);return}
    if(b.dataset.c==='device'&&l){
      arm(b,t('live.camDeviceAsk'),async()=>{
        const x=await api('POST',`${base(e.id)}/${id}/device`);
        toast(t(x.ok?'live.camDeviceDone':'live.down'),3000,x.ok?'nod':'shake');void refresh();
      });
      return;
    }
    if(b.dataset.c==='revoke'&&l){
      arm(b,t('live.camRevokeAsk'),async()=>{
        const x=await api('DELETE',`${base(e.id)}/${id}`);
        made.delete(id);
        toast(t(x.ok||x.status===404?'live.camRevoked':'live.down'),3000,x.ok?'nod':'shake');void refresh();
      });
    }
  };
  draw();
  timer=window.setTimeout(()=>void refresh(),8000);
}

function give(e:Event,data:Cameras,done:()=>void){
  const s=data.settings!,pub=s.audience==='public',locked=pub&&!!data.public_reason;
  const d=sheet(t('live.camGive'),'panel',`<form class="bc-camgive" method="dialog">
    <label class="field"><span>${t('live.camFor')}</span><input name="person" maxlength="60" autocomplete="off" required placeholder="${esc(t('live.camForPh'))}"></label>
    <ul class="bc-ro">
      <li>${icon('people')} ${esc(t('live.camAudience',{audience:audience(s.audience)}))}</li>
      <li>${icon('rec')} ${esc(t(s.record?'live.camRecord':'live.camNoRecord'))}</li>
      <li>${icon('chat')} ${esc(t(s.chat?'live.camChat':'live.camNoChat'))}</li>
      <li>${icon('calendar')} ${esc(t('live.camWhen',{day:day(e.day)}))}</li>
    </ul>
    <p class="small">${t('live.camFollows')}</p>
    ${data.brief?`<label class="bc-tick"><input type="checkbox" name="contact" checked>${t('live.camContact')}</label>`:''}
    ${pub?`<label class="bc-tick"><input type="checkbox" name="rights"${locked?' disabled':''}>${txt('rights')}</label>
      ${data.probation_until?`<small>${esc(t('live.probation',{date:new Date(data.probation_until*1000).toLocaleDateString(locale())}))}</small>`:locked?`<small>${esc(data.public_reason!)}</small>`:''}`:''}
    ${data.notice_required?`<label class="bc-tick"><input type="checkbox" name="notice">${txt('notice')}</label>`:''}
    <div role="status" data-result></div>
    <div class="row"><button type="button" class="pri" data-make>${icon('link')} ${t('live.camMake')}</button></div>
  </form>`);
  const f=d.querySelector('form')!,field=(n:string)=>f.querySelector<HTMLInputElement>(`[name=${n}]`);
  const make=f.querySelector<HTMLButtonElement>('[data-make]')!,result=f.querySelector<HTMLElement>('[data-result]')!;
  const update=()=>{make.disabled=locked||pub&&!field('rights')?.checked||!!data.notice_required&&!field('notice')?.checked};
  f.onchange=update;update();
  d.addEventListener('close',done,{once:true});
  make.onclick=async()=>{
    const person=field('person')!.value.trim();
    if(!person){field('person')!.reportValidity();return}
    make.disabled=true;
    const x=await api<{id:number;url:string}>('POST',base(e.id),{person,contact:!!field('contact')?.checked,rights:!!field('rights')?.checked,notice:!!field('notice')?.checked});
    if(!x.ok){make.disabled=false;result.textContent=t(x.status===403?'live.restricted':x.status===409?'live.camOff':'live.down');return}
    made.set(x.j.id,x.j.url);
    field('person')!.readOnly=true;
    result.innerHTML=`<label class="field"><span>${esc(t('live.camLink',{name:person}))}</span><input readonly data-url value="${esc(x.j.url)}"></label>
      <div class="row"><button type="button" class="pri" data-share>${icon('share')} ${t('live.camShare')}</button><button type="button" data-copy>${icon('copy')} ${t('live.copy')}</button></div>`;
    make.hidden=true;
    result.querySelector<HTMLButtonElement>('[data-share]')!.onclick=()=>void share(x.j.url,person,e.day);
    result.querySelector<HTMLButtonElement>('[data-copy]')!.onclick=async()=>{if(await copy(x.j.url))toast(t('live.camCopied'),2500,'nod')};
    await share(x.j.url,person,e.day);
  };
  field('person')!.focus();
}

/** In the band's player: whose camera it is, and the fixed hints to it. */
export function cameraStrip(slot:HTMLElement,stream:number,person:string|undefined,canHint:boolean){
  slot.hidden=!person;
  if(!person){slot.replaceChildren();return}
  if(slot.dataset.person===person&&slot.dataset.hint===String(canHint))return;
  slot.dataset.person=person;slot.dataset.hint=String(canHint);
  slot.innerHTML=`<p class="small">${icon('video')} ${esc(t('live.camOf',{name:person}))}</p>
    ${canHint?`<p class="small">${esc(t('live.camHintTo',{name:person}))}</p><div class="row bc-hints">${HINTS.map(k=>`<button type="button" data-hint="${k}">${t('cameralink.hint.'+k)}</button>`).join('')}</div>`:''}`;
  slot.onclick=async ev=>{
    const b=(ev.target as HTMLElement).closest<HTMLButtonElement>('[data-hint]');
    if(!b||b.disabled)return;
    b.disabled=true;
    const x=await api('POST',path(stream)+'/hint',{kind:b.dataset.hint},true);
    toast(x.ok?t('live.camHintSent',{hint:b.textContent||''}):t(x.status===429?'live.camHintWait':'live.down'),2500,x.ok?'nod':'shake');
    window.setTimeout(()=>{b.disabled=false},x.status===429?4000:1500);
  };
}
