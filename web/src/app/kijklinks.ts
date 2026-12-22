// Kijklinks (I12, E79): an unlisted audience for one night or one home
// stream. A lid makes one with a name only the band sees and a term; the
// link is shown once in full, then only its name stays in the list. Whoever
// has it watches without an account and reads the chat along; signed in,
// they write along. In a home stream's start panel ('home') the link waits
// for the stream and works once it starts.
import {api,copy,esc,toast} from './core.ts';
import {locale,tn} from './i18n.ts';
import {icon} from './icons.ts';
import {txt,sheet} from './broadcastcontrols.ts';

export type KijkScope={scope:'events'|'streams'|'home';id:number;day?:string;title:string};
type Link={id:number;label:string;by:string;term:string;until:number;path?:string};

const base=(k:KijkScope)=>k.scope==='home'?'/api/live/home/kijklinks':`/api/live/${k.scope}/${k.id}/kijklinks`;
const dayOf=(k:KijkScope)=>k.day||new Date().toLocaleDateString('sv');
const date=(d:Date,long=false)=>d.toLocaleDateString(locale(),{weekday:long?'long':'short',day:'numeric',month:'short'});
const time=(d:Date)=>d.toLocaleTimeString(locale(),{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

// The end of a link as the band reads it: "za 21 feb", or "zo 15 feb, 06:00".
export function kijkUntil(until:number,term:string,long=false){
  const end=new Date(until*1000);
  if(term==='night')return date(end,long)+', '+time(end);
  return date(new Date(until*1000-1000),long);
}
// The same, before the link exists (from the night's date).
function preview(day:string,term:string){
  const d=new Date(day+'T12:00:00');
  if(term==='night'){d.setDate(d.getDate()+1);d.setHours(6,0,0,0);return txt('kijk.untilNight',{date:date(d,true)+', '+time(d)})}
  d.setDate(d.getDate()+(term==='30d'?30:7));
  return txt('kijk.until',{date:date(d,true)});
}

// The line on the Live block: "Band en aanhang + 2 kijklinks".
export const kijkLine=(audience:string,count:number)=>count?tn('kijk.plus',count,{audience}):audience;

export const kijkButton=()=>`<button type="button" class="sm" data-kijk-open>${icon('link')} ${txt('kijk.open')}</button>`;

export function wireKijk(root:ParentNode,k:KijkScope,changed?:()=>void){
  root.querySelectorAll<HTMLButtonElement>('[data-kijk-open]').forEach(b=>b.onclick=()=>openKijklinks(k,changed));
}

export function openKijklinks(k:KijkScope,changed?:()=>void){
  const d=sheet(txt('kijk.title'),'panel',`<div class="bc-kijk">
    <p class="small">${txt('kijk.intro')}</p>
    ${k.scope==='home'?`<p class="small" data-kijk-home>${txt('kijk.home')}</p>`:''}
    <ul class="bc-kijk-list" data-kijk-list></ul>
    <p class="small" role="status" data-kijk-status></p>
    <button type="button" data-kijk-new>${icon('plus')} ${txt('kijk.new')}</button>
    <form data-kijk-form hidden>
      <label>${txt('kijk.for')}<input name="label" maxlength="60" required autocomplete="off" placeholder="${esc(txt('kijk.forHint'))}"></label>
      <p class="small">${txt('kijk.forNote')}</p>
      <fieldset class="bc-kijk-term"><legend>${txt('kijk.term')}</legend>
        ${([['night','kijk.termNight'],['7d','kijk.term7d'],['30d','kijk.term30d']] as const).map(([v,key])=>`<label><input type="radio" name="term" value="${v}"${v==='7d'?' checked':''}>${txt(key)}</label>`).join('')}
      </fieldset>
      <p class="small" data-kijk-until></p>
      <p class="small" data-kijk-kept>${txt('kijk.kept')}</p>
      <p class="small">${txt('kijk.note')}</p>
      <div class="row"><button class="pri" type="submit">${txt('kijk.make')}</button><button type="button" data-kijk-cancel>${txt('kijk.cancel')}</button></div>
    </form>
    <section data-kijk-made hidden>
      <h3 data-kijk-made-title></h3>
      <input readonly data-kijk-url aria-label="${esc(txt('kijk.link'))}">
      <p class="small">${txt('kijk.once')}</p>
      <div class="row"><button type="button" class="pri" data-kijk-share>${icon('share')} ${txt('kijk.share')}</button><button type="button" data-kijk-copy>${txt('kijk.copy')}</button><button type="button" data-kijk-done>${txt('kijk.done')}</button></div>
    </section>
  </div>`);
  const get=<T extends HTMLElement>(s:string)=>d.querySelector<T>(s)!;
  const list=get('[data-kijk-list]'),status=get('[data-kijk-status]'),form=get<HTMLFormElement>('[data-kijk-form]');
  const made=get('[data-kijk-made]'),add=get<HTMLButtonElement>('[data-kijk-new]'),until=get('[data-kijk-until]'),kept=get('[data-kijk-kept]');
  let url='';
  const term=()=>(form.querySelector<HTMLInputElement>('[name=term]:checked')?.value)||'7d';
  const draw=(links:Link[])=>{
    list.innerHTML=links.map(l=>`<li data-kijk="${l.id}"><span><b>${esc(l.label)}</b><span class="small">${esc([l.by,txt('kijk.listUntil',{date:kijkUntil(l.until,l.term)})].filter(Boolean).join(' · '))}</span></span>
      <button type="button" class="sm" data-kijk-revoke="${l.id}">${txt('kijk.revoke')}</button></li>`).join('');
    list.hidden=!links.length;
    list.querySelectorAll<HTMLButtonElement>('[data-kijk-revoke]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;
      const r=await api('DELETE',base(k)+'/'+b.dataset.kijkRevoke);
      if(!r.ok){b.disabled=false;status.textContent=txt('kijk.failed');return}
      status.textContent=txt('kijk.revoked');
      await load();changed?.();
    });
  };
  const load=async()=>{
    const r=await api<{links:Link[]}>('GET',base(k),undefined,true);
    if(!d.isConnected)return;
    if(!r.ok){status.textContent=txt('kijk.failed');add.hidden=true;return}
    draw(r.j.links);
  };
  // Na de avond keeps nothing; 7 and 30 days keep a recording at Frameworks.
  const show=()=>{until.textContent=preview(dayOf(k),term());kept.hidden=term()==='night'};
  form.addEventListener('change',show);
  add.onclick=()=>{add.hidden=true;made.hidden=true;form.hidden=false;status.textContent='';show();form.querySelector('input')!.focus()};
  get('[data-kijk-cancel]').onclick=()=>{form.hidden=true;add.hidden=false;add.focus()};
  form.onsubmit=async e=>{
    e.preventDefault();
    const label=(form.elements.namedItem('label') as HTMLInputElement).value.trim();
    if(!label)return;
    const submit=form.querySelector<HTMLButtonElement>('[type=submit]')!;
    submit.disabled=true;
    const r=await api<Link>('POST',base(k),{label,term:term()});
    submit.disabled=false;
    if(!r.ok||!r.j.path){status.textContent=txt('kijk.failed');return}
    url=new URL(r.j.path,location.origin).href;
    form.reset();form.hidden=true;
    get('[data-kijk-made-title]').textContent=txt('kijk.madeFor',{name:r.j.label});
    get<HTMLInputElement>('[data-kijk-url]').value=url;
    made.hidden=false;
    get<HTMLButtonElement>('[data-kijk-share]').focus();
    await load();changed?.();
  };
  get('[data-kijk-copy]').onclick=async()=>{
    if(await copy(url)){get('[data-kijk-copy]').textContent=txt('kijk.copied')}
    else get<HTMLInputElement>('[data-kijk-url]').select();
  };
  get('[data-kijk-share]').onclick=async()=>{
    if(navigator.share){
      try{await navigator.share({title:k.title,url});return}
      catch(e){if((e as DOMException).name==='AbortError')return}
    }
    if(await copy(url))toast(txt('kijk.copied'));
    else get<HTMLInputElement>('[data-kijk-url]').select();
  };
  get('[data-kijk-done]').onclick=()=>{made.hidden=true;add.hidden=false;url='';add.focus()};
  void load();
  return d;
}
