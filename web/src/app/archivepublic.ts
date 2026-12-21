// Public replay follows the original performance. A permanent listing on
// the band page is a separate, revisioned choice for the selected video.
import {api,esc,overlay,owner} from './core.ts';
import {t} from './i18n.ts';
import type {MItem} from './media.ts';

interface Access {
  on:boolean; ready:boolean; path?:string; rev:number;
  can_publish:boolean; reason?:string; replay?:boolean; replay_path?:string;
}

export function publicArchive(it:MItem,refresh:()=>void){
  const who=owner(),personal=!!it.card_video;
  const url=(personal?'/api/me/videos/':'/api/media/')+it.id+'/public';
  const d=document.createElement('dialog');
  d.id='archivePublic';d.className='dlg';d.setAttribute('aria-labelledby','archivePublicTitle');
  d.innerHTML=`<h2 id="archivePublicTitle">${esc(t(personal?'livepub.replay':'livepub.page'))}</h2>
    <form method="dialog"><p>${esc(it.name)}</p><div data-access></div><p role="status"></p>
    <div class="dlga"><button type="button" data-close>${esc(t('livepub.close'))}</button></div></form>`;
  const body=d.querySelector<HTMLElement>('[data-access]')!,status=d.querySelector<HTMLElement>('[role=status]')!;
  const close=d.querySelector<HTMLButtonElement>('[data-close]')!;
  let busy=false,timer=0,turn=0,changed=false;
  let retries=0;
  const current=(n:number)=>d.open&&owner()===who&&n===turn;
  const link=(href?:string)=>href&&/^\/(?![\\/])/.test(href)
    ?`<a class="btn sm" href="${esc(href)}" data-view target="_blank" rel="noopener noreferrer">${esc(t('livepub.view'))}</a>`:'';
  const stopTimer=()=>{clearTimeout(timer);turn++};
  function show(a:Access){
    stopTimer();
    const publish=!personal&&!a.on&&a.can_publish;
    body.innerHTML=`${!personal?`<section>
      ${a.on?`<p data-listed>${esc(t(a.ready?'livepub.on':'livepub.pending'))}</p>
        <div class="dlga">${a.ready?link(a.path):''}<button type="button" data-unpublish>${esc(t('livepub.remove'))}</button></div>`
        :publish?`<p>${esc(t('livepub.explain'))}</p>
          <label class="check"><input type="checkbox" name="rights"> ${esc(t('livepub.rights'))}</label>
          <div class="dlga"><button type="button" data-publish class="pri" disabled>${esc(t('livepub.page'))}</button></div>`
        :`<p>${esc(a.reason||t('livepub.unavailable'))}</p>`}
      </section>`:''}
      ${a.replay?`<section><p>${esc(t('livepub.still'))}</p>
        <div class="dlga">${link(a.replay_path)}<button type="button" data-revoke>${esc(t('livepub.revoke'))}</button></div></section>`:''}`;
    const rights=body.querySelector<HTMLInputElement>('[name=rights]');
    const add=body.querySelector<HTMLButtonElement>('[data-publish]');
    if(rights&&add){
      rights.onchange=()=>{add.disabled=!rights.checked};
      add.onclick=()=>{if(rights.checked)void change(a,'publish')};
    }
    body.querySelector('[data-unpublish]')?.addEventListener('click',()=>void change(a,'withdraw'));
    body.querySelector('[data-revoke]')?.addEventListener('click',()=>void change(a,'revoke'));
    if((!personal&&a.on&&!a.ready||a.replay&&!a.replay_path)&&++retries<30)timer=window.setTimeout(()=>void load(),4000);
  }
  async function load(){
    if(!d.open||who!==owner()||busy)return;
    const n=++turn;
    const r=await api<Access>('GET',url,undefined,true);
    if(!current(n))return;
    if(!r.ok){
      body.replaceChildren();status.textContent=t('livepub.unavailable');return;
    }
    show(r.j);
  }
  async function change(a:Access,action:'publish'|'withdraw'|'revoke'){
    if(busy||who!==owner()||!d.open)return;
    stopTimer();
    const n=turn,on=action==='publish';
    busy=close.disabled=body.inert=true;
    status.textContent='';
    const r=action==='revoke'
      ?await api('DELETE',personal?'/api/live/streams/'+it.source_stream+'/replay':url+'/replay',undefined,true)
      :await api<Access>('PUT',url,{on,rights:on,rev:a.rev},true);
    busy=close.disabled=body.inert=false;
    if(!current(n))return;
    if(!r.ok){
      status.textContent=t(r.status===409?'live.changed':'live.notSaved');
      await load();return;
    }
    changed=true;retries=0;
    status.textContent=t(on?'livepub.saved':action==='revoke'?'livepub.revoked':'livepub.removed');
    if(action==='revoke')show({...a,replay:false});
    else show(r.j);
    close.focus();
  }
  close.onclick=()=>{if(!busy)d.close()};
  d.addEventListener('close',()=>{
    stopTimer();d.remove();
    if(changed&&who===owner())refresh();
  },{once:true});
  document.body.append(d);
  overlay({root:d,kind:'ask',dirty:()=>false,busy:()=>busy});
  void load();
}
